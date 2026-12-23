// R2-A：主进程媒体库服务（视觉媒体流式导入/staging/去重、链接受控路径、缩略图/代理/内嵌音频缓存与转正）。
// 约束：大媒体不读入 renderer；写入先临时文件再 rename；取消/失败清理；源文件只读不改写。

import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import * as path from 'node:path'
import type {
  AdoptExtractedAudioResult,
  ExtractEmbeddedAudioOptions,
  ExtractedAudioCacheResult,
  ImportVisualMediaRequest,
  ImportVisualMediaResult,
  MediaJobProgressEvent,
  MediaProxyOptions,
  MediaProxyResult,
  MediaThumbnailOptions,
  MediaThumbnailResult,
  MediaCacheBucketStats,
  MediaCacheClearResult,
  MediaCachePruneResult,
  MediaCacheStats,
  MediaCacheTarget,
  ProjectMediaAsset,
  ResolveProjectMediaResult,
  SaveProjectVisualMediaResult,
} from '../../src/api/mediaApi'
import type { MediaKind, SourceMedia } from '../../src/video/model'
import {
  MediaProtocolRegistry,
} from './mediaProtocol'
import {
  extractAudioToWav,
  extractThumbnail,
  generateProxyVideo,
  probeMedia,
} from './mediaToolchain'

export class MediaLibraryError extends Error {
  readonly code: string
  readonly detail?: string

  constructor(code: string, message: string, detail?: string) {
    super(message)
    this.name = 'MediaLibraryError'
    this.code = code
    this.detail = detail
  }
}

export interface MediaLibraryOptions {
  userDataDir: string
  getProjectDir?: () => string | null
  protocol?: MediaProtocolRegistry
  /** 复制/哈希分块大小（默认 512 KiB；测试可改小以覆盖取消） */
  chunkSize?: number
  now?: () => number
  /** 媒体缓存磁盘上限字节（默认 2 GiB；超出按最旧 mtime 清理，0 表示不自动清理） */
  cacheLimitBytes?: number
}

export interface MediaTaskOptions {
  jobId?: string
  signal?: AbortSignal
  onProgress?: (event: MediaJobProgressEvent) => void
}

export interface MediaLibraryPaths {
  stagingDir: string
  cacheDir: string
  thumbsDir: string
  proxiesDir: string
  audioExtractDir: string
}

export const MAX_EMBEDDED_AUDIO_EXTRACTION_SEC = 600
const DEFAULT_CHUNK_SIZE = 512 * 1024
const DEFAULT_CACHE_LIMIT_BYTES = 2 * 1024 * 1024 * 1024
const THUMB_MAX_WIDTH = 320
const PROXY_HEIGHT_DEFAULT = 720

function abortError(): Error {
  const err = new Error('操作已取消')
  err.name = 'AbortError'
  return err
}

export function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: unknown }).name === 'AbortError')
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}

function safeSegment(value: string, fallback = 'media'): string {
  const safe = value.replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '')
  return safe || fallback
}

function normalizeExtension(fileName: string, kind: MediaKind): string {
  const ext = path.extname(fileName).toLowerCase()
  if (/^\.[a-z0-9]{1,8}$/.test(ext)) return ext
  return kind === 'video' ? '.mp4' : '.png'
}

async function safeRemove(filePath: string): Promise<void> {
  try {
    await fs.rm(filePath, { force: true })
  } catch {
    // 清理临时文件失败不覆盖主错误
  }
}

async function isNonEmptyFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath)
    return stat.isFile() && stat.size > 0
  } catch {
    return false
  }
}

async function existingFileStems(dir: string): Promise<Set<string>> {
  const stems = new Set<string>()
  let entries: string[] = []
  try {
    entries = await fs.readdir(dir)
  } catch {
    return stems
  }
  for (const entry of entries) {
    if (entry.startsWith('.')) continue
    stems.add(entry.replace(/\.[^.]+$/, ''))
  }
  return stems
}

function allocateMediaId(baseStem: string, used: Set<string>, checksum: string): string {
  const safe = safeSegment(baseStem, 'media').slice(0, 40)
  const base = `m_${safe}`
  if (!used.has(base)) return base
  const withHash = `${base}_${checksum.slice(0, 8)}`
  if (!used.has(withHash)) return withHash
  let index = 2
  while (used.has(`${withHash}_${index}`)) index += 1
  return `${withHash}_${index}`
}

function clampRatio(processed: number, total: number): number {
  if (!Number.isFinite(total) || total <= 0) return 1
  return Math.max(0, Math.min(1, processed / total))
}

async function copyAndHashSha256(
  sourcePath: string,
  tempPath: string,
  totalBytes: number,
  options: {
    chunkSize: number
    signal?: AbortSignal
    onProgress?: (progress: { processedBytes: number; totalBytes: number; ratio: number }) => void
  },
): Promise<{ checksum: string; bytes: number }> {
  checkAborted(options.signal)
  const input = await fs.open(sourcePath, 'r')
  let output: Awaited<ReturnType<typeof fs.open>> | undefined
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(Math.max(16 * 1024, options.chunkSize))
  let processed = 0
  try {
    output = await fs.open(tempPath, 'w')
    while (true) {
      checkAborted(options.signal)
      const { bytesRead } = await input.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) break
      const chunk = buffer.subarray(0, bytesRead)
      hash.update(chunk)
      let written = 0
      while (written < bytesRead) {
        checkAborted(options.signal)
        const result = await output.write(chunk, written, bytesRead - written, null)
        if (!result.bytesWritten) {
          throw new MediaLibraryError('MEDIA_WRITE_FAILED', '写入媒体文件失败（磁盘空间不足或目标不可写）')
        }
        written += result.bytesWritten
      }
      processed += bytesRead
      options.onProgress?.({
        processedBytes: processed,
        totalBytes,
        ratio: clampRatio(processed, totalBytes),
      })
    }
  } finally {
    await input.close().catch(() => {
      // 关闭读取句柄失败不覆盖主错误
    })
    if (output) {
      await output.close().catch(() => {
        // 关闭写入句柄失败不覆盖主错误
      })
    }
  }
  return { checksum: hash.digest('hex'), bytes: processed }
}

async function hashFileSha256(
  filePath: string,
  totalBytes: number,
  options: {
    chunkSize: number
    signal?: AbortSignal
    onProgress?: (progress: { processedBytes: number; totalBytes: number; ratio: number }) => void
  },
): Promise<{ checksum: string; bytes: number }> {
  checkAborted(options.signal)
  const input = await fs.open(filePath, 'r')
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(Math.max(16 * 1024, options.chunkSize))
  let processed = 0
  try {
    while (true) {
      checkAborted(options.signal)
      const { bytesRead } = await input.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) break
      hash.update(buffer.subarray(0, bytesRead))
      processed += bytesRead
      options.onProgress?.({
        processedBytes: processed,
        totalBytes,
        ratio: clampRatio(processed, totalBytes),
      })
    }
  } finally {
    await input.close().catch(() => {
      // 关闭读取句柄失败不覆盖主错误
    })
  }
  return { checksum: hash.digest('hex'), bytes: processed }
}

async function hashFileFnv1a32x2(filePath: string): Promise<{ checksum: string; bytes: number }> {
  const input = await fs.open(filePath, 'r')
  const buffer = Buffer.allocUnsafe(256 * 1024)
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  let offset = 0
  let processed = 0
  try {
    while (true) {
      const { bytesRead } = await input.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) break
      for (let i = 0; i < bytesRead; i += 1) {
        const b = buffer[i]!
        h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0
        h2 = Math.imul(h2 ^ ((b + offset + i) >>> 0), 0x85ebca6b) >>> 0
      }
      offset += bytesRead
      processed += bytesRead
    }
  } finally {
    await input.close().catch(() => {
      // 关闭读取句柄失败不覆盖主错误
    })
  }
  return {
    checksum: `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`,
    bytes: processed,
  }
}

async function copyFileAtomic(
  sourcePath: string,
  targetPath: string,
  signal?: AbortSignal,
): Promise<void> {
  checkAborted(signal)
  const tempPath = `${targetPath}.tmp`
  try {
    await fs.copyFile(sourcePath, tempPath)
    checkAborted(signal)
    await fs.rm(targetPath, { force: true })
    await fs.rename(tempPath, targetPath)
  } catch (err) {
    await safeRemove(tempPath)
    throw err
  }
}

async function collectFilesRecursive(
  dir: string,
): Promise<{ path: string; size: number; mtimeMs: number }[]> {
  const out: { path: string; size: number; mtimeMs: number }[] = []
  const walk = async (current: string): Promise<void> => {
    let entries: import('node:fs').Dirent[] = []
    try {
      entries = await fs.readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
      } else if (entry.isFile()) {
        try {
          const stat = await fs.stat(full)
          out.push({ path: full, size: stat.size, mtimeMs: stat.mtimeMs })
        } catch {
          // 缓存文件在扫描期间被删除则跳过
        }
      }
    }
  }
  await walk(dir)
  return out
}

function sumBucket(files: { size: number }[]): MediaCacheBucketStats {
  return {
    files: files.length,
    bytes: files.reduce((sum, item) => sum + item.size, 0),
  }
}

function mediaFilenameFromFile(file: unknown): string | null {
  const rel = (typeof file === 'string' ? file : '').replace(/\\/g, '/')
  if (!rel.startsWith('media/')) return null
  const filename = rel.slice('media/'.length)
  if (
    !filename ||
    filename.includes('/') ||
    filename.includes('\\') ||
    filename.includes('..') ||
    filename.includes('\0')
  ) {
    return null
  }
  return filename
}

function mediaRelativeFilename(media: SourceMedia): string | null {
  return mediaFilenameFromFile(media.file)
}

export class MediaLibraryService {
  readonly protocol: MediaProtocolRegistry
  private readonly userDataDir: string
  private readonly getProjectDir: () => string | null
  private readonly chunkSize: number
  private readonly now: () => number
  private cacheLimitBytes: number
  private readonly inflightProxies = new Map<string, Promise<string>>()

  constructor(options: MediaLibraryOptions) {
    this.userDataDir = path.resolve(options.userDataDir)
    this.getProjectDir = options.getProjectDir ?? (() => null)
    this.protocol = options.protocol ?? new MediaProtocolRegistry()
    this.chunkSize =
      typeof options.chunkSize === 'number' && options.chunkSize > 0
        ? Math.max(16 * 1024, Math.floor(options.chunkSize))
        : DEFAULT_CHUNK_SIZE
    this.now = options.now ?? (() => Date.now())
    this.cacheLimitBytes =
      typeof options.cacheLimitBytes === 'number' && Number.isFinite(options.cacheLimitBytes) && options.cacheLimitBytes >= 0
        ? Math.floor(options.cacheLimitBytes)
        : DEFAULT_CACHE_LIMIT_BYTES
  }

  paths(): MediaLibraryPaths {
    const cacheDir = path.join(this.userDataDir, 'cache')
    return {
      stagingDir: path.join(this.userDataDir, 'media-staging'),
      cacheDir,
      thumbsDir: path.join(cacheDir, 'thumbs'),
      proxiesDir: path.join(cacheDir, 'proxies'),
      audioExtractDir: path.join(cacheDir, 'audio-extract'),
    }
  }

  private mediaTargetDir(): { dir: string; inProject: boolean } {
    const projectDir = this.getProjectDir()
    if (projectDir) return { dir: path.join(projectDir, 'media'), inProject: true }
    return { dir: this.paths().stagingDir, inProject: false }
  }

  private async resolveExistingRuntimePath(media: SourceMedia): Promise<string | null> {
    const linkedPath = typeof media.linkedPath === 'string' ? media.linkedPath.trim() : ''
    if (media.storage === 'linked' && linkedPath) return path.resolve(linkedPath)
    const filename = mediaRelativeFilename(media)
    if (!filename) return null
    const projectDir = this.getProjectDir()
    if (projectDir) return path.join(projectDir, 'media', filename)
    return path.join(this.paths().stagingDir, filename)
  }

  private async findReusableExisting(
    request: ImportVisualMediaRequest,
    kind: MediaKind,
    checksum: string,
  ): Promise<{ media: SourceMedia; runtimePath: string } | null> {
    const existing = request.existingMedia
    if (!existing) return null
    for (const media of Object.values(existing)) {
      if (!media || media.kind !== kind) continue
      if (media.checksum !== checksum) continue
      if ((media.checksumAlgo ?? 'fnv1a32x2') !== 'sha256') continue
      const runtimePath = await this.resolveExistingRuntimePath(media)
      if (!runtimePath) continue
      if (await isNonEmptyFile(runtimePath)) return { media, runtimePath }
    }
    return null
  }

  private emit(
    onProgress: ((event: MediaJobProgressEvent) => void) | undefined,
    event: MediaJobProgressEvent,
  ): void {
    if (!onProgress) return
    onProgress(event)
  }

  async importVisualMedia(
    request: ImportVisualMediaRequest,
    options: MediaTaskOptions = {},
  ): Promise<ImportVisualMediaResult> {
    if (!request || typeof request.filePath !== 'string' || !request.filePath.trim()) {
      throw new MediaLibraryError('MEDIA_BAD_REQUEST', '缺少媒体文件路径')
    }
    checkAborted(options.signal)
    const sourcePath = path.resolve(request.filePath)
    let stat: Awaited<ReturnType<typeof fs.stat>>
    try {
      stat = await fs.stat(sourcePath)
    } catch {
      throw new MediaLibraryError('MEDIA_NOT_FOUND', `媒体文件不存在：${sourcePath}`)
    }
    if (!stat.isFile()) throw new MediaLibraryError('MEDIA_NOT_FOUND', `不是有效的媒体文件：${sourcePath}`)
    const fileName = path.basename(sourcePath)
    const progressBase = { jobId: request.jobId ?? options.jobId, operation: 'import' as const }
    this.emit(options.onProgress, { ...progressBase, phase: 'probing' })

    const probe = await probeMedia(sourcePath, {
      signal: options.signal,
    })
    if (probe.kind === 'audio') {
      throw new MediaLibraryError('MEDIA_UNSUPPORTED_KIND', '仅支持导入视频或图片；音频请使用音频导入入口')
    }
    if (request.kindHint && probe.kind !== request.kindHint) {
      throw new MediaLibraryError(
        'MEDIA_KIND_MISMATCH',
        `媒体类型不匹配：期望${request.kindHint === 'video' ? '视频' : '图片'}，实际为${probe.kind === 'video' ? '视频' : '图片'}`,
      )
    }
    if (probe.kind === 'video' && (!probe.video || probe.video.width <= 0 || probe.video.height <= 0)) {
      throw new MediaLibraryError('MEDIA_BAD_PROBE_OUTPUT', '无法读取视频尺寸信息')
    }
    if (probe.kind === 'image' && (!probe.image || probe.image.width <= 0 || probe.image.height <= 0)) {
      throw new MediaLibraryError('MEDIA_BAD_PROBE_OUTPUT', '无法读取图片尺寸信息')
    }
    const kind: MediaKind = probe.kind
    const ext = normalizeExtension(fileName, kind)
    const policy = request.storagePolicy === 'linked' ? 'linked' : 'managed'
    const checksumAlgo = 'sha256' as const
    let checksum = ''
    let processedBytes = 0
    let tempPath: string | null = null
    let createdTargetPath: string | null = null

    try {
      if (policy === 'linked') {
        this.emit(options.onProgress, {
          ...progressBase,
          phase: 'hashing',
          processedBytes: 0,
          totalBytes: stat.size,
          ratio: 0,
        })
        const hashed = await hashFileSha256(sourcePath, stat.size, {
          chunkSize: this.chunkSize,
          signal: options.signal,
          onProgress: (p) =>
            this.emit(options.onProgress, { ...progressBase, phase: 'hashing', ...p }),
        })
        checksum = hashed.checksum
        processedBytes = hashed.bytes
      } else {
        const target = this.mediaTargetDir()
        await fs.mkdir(target.dir, { recursive: true })
        tempPath = path.join(target.dir, `.import-${randomUUID()}.tmp`)
        this.emit(options.onProgress, {
          ...progressBase,
          phase: 'copying',
          processedBytes: 0,
          totalBytes: stat.size,
          ratio: 0,
        })
        const copied = await copyAndHashSha256(sourcePath, tempPath, stat.size, {
          chunkSize: this.chunkSize,
          signal: options.signal,
          onProgress: (p) =>
            this.emit(options.onProgress, { ...progressBase, phase: 'copying', ...p }),
        })
        checksum = copied.checksum
        processedBytes = copied.bytes
      }

      // 相同内容（同类型 + sha256）且现有文件仍可读时复用，不重复复制
      const reusable = await this.findReusableExisting(request, kind, checksum)
      if (reusable) {
        if (tempPath) await safeRemove(tempPath)
        const token = this.protocol.registerFile(reusable.runtimePath)
        const result: ImportVisualMediaResult = {
          media: reusable.media,
          reused: true,
          runtimePath: reusable.runtimePath,
          token,
          url: this.protocol.mediaUrl(token),
        }
        if (request.generateThumbnail) {
          try {
            result.thumbnail = await this.generateThumbnail(reusable.media, reusable.runtimePath, {
              jobId: request.jobId,
            })
          } catch (err) {
            result.thumbnailWarning = `缩略图生成失败：${err instanceof Error ? err.message : String(err)}`
          }
        }
        this.emit(options.onProgress, {
          ...progressBase,
          phase: 'done',
          processedBytes,
          totalBytes: stat.size,
          ratio: 1,
          mediaId: reusable.media.id,
        })
        return result
      }

      let media: SourceMedia
      let runtimePath: string
      if (policy === 'linked') {
        const used = new Set(Object.keys(request.existingMedia ?? {}))
        const id = allocateMediaId(path.parse(fileName).name, used, checksum)
        runtimePath = sourcePath
        media = this.buildSourceMedia({
          id,
          fileName,
          ext,
          kind,
          probe,
          checksum,
          checksumAlgo,
          storage: 'linked',
          linkedPath: sourcePath,
        })
      } else {
        const target = this.mediaTargetDir()
        const used = new Set<string>(Object.keys(request.existingMedia ?? {}))
        for (const stem of await existingFileStems(target.dir)) used.add(stem)
        const id = allocateMediaId(path.parse(fileName).name, used, checksum)
        const targetPath = path.join(target.dir, `${id}${ext}`)
        if (await isNonEmptyFile(targetPath)) {
          throw new MediaLibraryError('MEDIA_TARGET_EXISTS', '目标媒体文件已存在，请重试导入')
        }
        if (!tempPath) throw new MediaLibraryError('MEDIA_BAD_REQUEST', '缺少导入临时文件')
        await fs.rename(tempPath, targetPath)
        tempPath = null
        createdTargetPath = targetPath
        runtimePath = targetPath
        media = this.buildSourceMedia({
          id,
          fileName,
          ext,
          kind,
          probe,
          checksum,
          checksumAlgo,
          storage: 'managed',
        })
      }

      const token = this.protocol.registerFile(runtimePath)
      const result: ImportVisualMediaResult = {
        media,
        reused: false,
        runtimePath,
        token,
        url: this.protocol.mediaUrl(token),
      }
      if (request.generateThumbnail) {
        try {
          result.thumbnail = await this.generateThumbnail(media, runtimePath, {
            jobId: request.jobId,
          })
        } catch (err) {
          result.thumbnailWarning = `缩略图生成失败：${err instanceof Error ? err.message : String(err)}`
        }
      }
      this.emit(options.onProgress, {
        ...progressBase,
        phase: 'done',
        processedBytes,
        totalBytes: stat.size,
        ratio: 1,
        mediaId: media.id,
      })
      return result
    } catch (err) {
      if (tempPath) await safeRemove(tempPath)
      if (createdTargetPath) await safeRemove(createdTargetPath)
      throw err
    }
  }

  private buildSourceMedia(input: {
    id: string
    fileName: string
    ext: string
    kind: MediaKind
    probe: Awaited<ReturnType<typeof probeMedia>>
    checksum: string
    checksumAlgo: 'sha256'
    storage: 'managed' | 'linked'
    linkedPath?: string
  }): SourceMedia {
    const { id, fileName, ext, kind, probe, checksum, checksumAlgo, storage } = input
    const createdAt = this.now()
    const media: SourceMedia = {
      id,
      name: fileName,
      file: `media/${id}${ext}`,
      kind,
      duration: kind === 'image' ? 0 : probe.durationSec,
      sampleRate: kind === 'video' ? probe.sampleRate : 0,
      channels: kind === 'video' ? probe.channels : 0,
      checksum,
      checksumAlgo,
      storage,
      origin: { kind: 'imported', createdAt },
    }
    if (kind === 'video') {
      if (probe.bitDepth !== undefined) media.bitDepth = probe.bitDepth
      if (probe.video) media.video = probe.video
    } else if (kind === 'image') {
      if (probe.image) media.image = probe.image
    }
    if (storage === 'linked' && input.linkedPath) media.linkedPath = input.linkedPath
    return media
  }

  async generateThumbnail(
    media: SourceMedia,
    runtimePath: string,
    options: MediaThumbnailOptions & MediaTaskOptions = {},
  ): Promise<MediaThumbnailResult> {
    if (media.kind !== 'video' && media.kind !== 'image') {
      throw new MediaLibraryError('MEDIA_UNSUPPORTED_KIND', '只有视频或图片可生成缩略图')
    }
    checkAborted(options.signal)
    const jobId = options.jobId
    const safeId = safeSegment(media.id)
    const checksumKey = safeSegment((media.checksum ?? 'nohash').slice(0, 16), 'nohash')
    const targetPath = path.join(this.paths().thumbsDir, safeId, `${checksumKey}.png`)
    const tokenFor = (cached: boolean): MediaThumbnailResult => {
      const token = this.protocol.registerFile(targetPath)
      return { path: targetPath, token, url: this.protocol.mediaUrl(token), cached }
    }
    if (await isNonEmptyFile(targetPath)) return tokenFor(true)
    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    this.emit(options.onProgress, { jobId, operation: 'thumbnail', phase: 'rendering', mediaId: media.id })
    const duration = media.video?.durationSec ?? media.duration
    const atSec =
      media.kind === 'video'
        ? typeof options.atSec === 'number' && Number.isFinite(options.atSec)
          ? Math.max(0, options.atSec)
          : Math.min(0.2, Math.max(0, duration * 0.1))
        : undefined
    const maxWidth =
      typeof options.maxWidth === 'number' && Number.isFinite(options.maxWidth)
        ? Math.max(32, Math.min(1280, Math.round(options.maxWidth)))
        : THUMB_MAX_WIDTH
    await extractThumbnail(runtimePath, {
      outputPath: targetPath,
      ...(atSec !== undefined && atSec > 0 ? { atSec } : {}),
      maxWidth,
      timeoutMs: 30_000,
      signal: options.signal,
    })
    if (!(await isNonEmptyFile(targetPath))) {
      throw new MediaLibraryError('MEDIA_THUMBNAIL_FAILED', '无法生成缩略图')
    }
    await this.pruneCache(this.cacheLimitBytes, { excludePaths: [targetPath] })
    this.emit(options.onProgress, {
      jobId,
      operation: 'thumbnail',
      phase: 'done',
      ratio: 1,
      mediaId: media.id,
    })
    return tokenFor(false)
  }

  async generateProxy(
    media: SourceMedia,
    runtimePath: string,
    options: MediaProxyOptions & MediaTaskOptions = {},
  ): Promise<MediaProxyResult> {
    if (media.kind !== 'video') {
      throw new MediaLibraryError('MEDIA_UNSUPPORTED_KIND', '只有视频媒体可生成代理')
    }
    checkAborted(options.signal)
    const rawHeight =
      typeof options.height === 'number' && Number.isFinite(options.height)
        ? options.height
        : PROXY_HEIGHT_DEFAULT
    const height = Math.max(120, Math.min(2160, Math.round(rawHeight / 2) * 2))
    const safeId = safeSegment(media.id)
    const checksumKey = safeSegment((media.checksum ?? 'nohash').slice(0, 16), 'nohash')
    const targetPath = path.join(this.paths().proxiesDir, safeId, `${checksumKey}-${height}p.mp4`)
    const resultFor = (cached: boolean): MediaProxyResult => {
      const token = this.protocol.registerFile(targetPath)
      return {
        path: targetPath,
        token,
        url: this.protocol.mediaUrl(token),
        height,
        cached,
      }
    }
    if (await isNonEmptyFile(targetPath)) return resultFor(true)
    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    const jobId = options.jobId
    const existing = this.inflightProxies.get(targetPath)
    if (existing) {
      await existing
      return resultFor(true)
    }
    const task = generateProxyVideo(runtimePath, {
      outputPath: targetPath,
      height,
      crf: options.crf,
      durationSec: media.video?.durationSec ?? media.duration,
      signal: options.signal,
      onProgress: (p) =>
        this.emit(options.onProgress, {
          jobId,
          operation: 'proxy',
          phase: 'encoding',
          ...(p.ratio !== undefined ? { ratio: p.ratio } : {}),
          mediaId: media.id,
        }),
    }).then((result) => result.outputPath)
    this.inflightProxies.set(targetPath, task)
    try {
      await task
    } finally {
      this.inflightProxies.delete(targetPath)
    }
    if (!(await isNonEmptyFile(targetPath))) {
      throw new MediaLibraryError('MEDIA_PROXY_FAILED', '未能生成可用的代理视频')
    }
    await this.pruneCache(this.cacheLimitBytes, { excludePaths: [targetPath] })
    this.emit(options.onProgress, {
      jobId,
      operation: 'proxy',
      phase: 'done',
      ratio: 1,
      mediaId: media.id,
    })
    return resultFor(false)
  }

  async extractEmbeddedAudio(
    media: SourceMedia,
    runtimePath: string,
    options: ExtractEmbeddedAudioOptions & MediaTaskOptions = {},
  ): Promise<ExtractedAudioCacheResult> {
    if (media.kind !== 'video') {
      throw new MediaLibraryError('MEDIA_UNSUPPORTED_KIND', '只有视频媒体可提取内嵌音频')
    }
    if (media.video && media.video.hasAudio === false) {
      throw new MediaLibraryError('MEDIA_NO_AUDIO', '该视频没有内嵌音频')
    }
    const duration = media.video?.durationSec ?? media.duration
    if (duration > MAX_EMBEDDED_AUDIO_EXTRACTION_SEC) {
      throw new MediaLibraryError(
        'MEDIA_AUDIO_EXTRACTION_TOO_LONG',
        '视频时长超过 10 分钟，R2-A 暂不支持完整音频提取/预览（长素材处理将在后续版本提供）',
      )
    }
    checkAborted(options.signal)
    const jobId = options.jobId
    const safeId = safeSegment(media.id)
    const checksumKey = safeSegment((media.checksum ?? 'nohash').slice(0, 16), 'nohash')
    const targetPath = path.join(this.paths().audioExtractDir, safeId, `${checksumKey}.wav`)
    const buildResult = async (cached: boolean): Promise<ExtractedAudioCacheResult> => {
      const stat = await fs.stat(targetPath)
      const info = await probeMedia(targetPath, { kindHint: 'audio' })
      const token = this.protocol.registerFile(targetPath)
      return {
        path: targetPath,
        token,
        url: this.protocol.mediaUrl(token),
        bytes: stat.size,
        durationSec: info.durationSec,
        sampleRate: info.sampleRate,
        channels: info.channels,
        bitDepth: info.bitDepth ?? 16,
        cached,
      }
    }
    if (await isNonEmptyFile(targetPath)) {
      const stat = await fs.stat(targetPath)
      if (stat.size > 44) {
        const cached = await buildResult(true)
        this.emit(options.onProgress, {
          jobId,
          operation: 'extract-audio',
          phase: 'done',
          ratio: 1,
          mediaId: media.id,
        })
        return cached
      }
    }
    await fs.mkdir(path.dirname(targetPath), { recursive: true })
    this.emit(options.onProgress, {
      jobId,
      operation: 'extract-audio',
      phase: 'extracting',
      ratio: 0,
      mediaId: media.id,
    })
    await extractAudioToWav(runtimePath, {
      outputPath: targetPath,
      sampleRate: 48000,
      channels: 2,
      timeoutMs: 120_000,
      signal: options.signal,
    })
    await this.pruneCache(this.cacheLimitBytes, { excludePaths: [targetPath] })
    const result = await buildResult(false)
    this.emit(options.onProgress, {
      jobId,
      operation: 'extract-audio',
      phase: 'done',
      ratio: 1,
      processedBytes: result.bytes,
      totalBytes: result.bytes,
      mediaId: media.id,
    })
    return result
  }

  async adoptExtractedAudio(
    videoMedia: SourceMedia,
    extracted: ExtractedAudioCacheResult,
    options: MediaTaskOptions = {},
  ): Promise<AdoptExtractedAudioResult> {
    if (videoMedia.kind !== 'video') {
      throw new MediaLibraryError('MEDIA_UNSUPPORTED_KIND', '只有视频媒体可转正提取音频')
    }
    checkAborted(options.signal)
    const cachePath = path.resolve(extracted.path)
    if (!(await isNonEmptyFile(cachePath))) {
      throw new MediaLibraryError('MEDIA_NOT_FOUND', '提取音频缓存文件不存在，请重新提取')
    }
    const jobId = options.jobId
    const target = this.mediaTargetDir()
    await fs.mkdir(target.dir, { recursive: true })
    const hashed = await hashFileFnv1a32x2(cachePath)
    const checksum = hashed.checksum
    const videoStem = safeSegment(videoMedia.id.replace(/^m_/, ''), 'video').slice(0, 32)
    const baseId = `m_${videoStem}_audio_${checksum.slice(0, 8)}`
    const used = await existingFileStems(target.dir)
    let id = baseId
    let targetPath = path.join(target.dir, `${id}.wav`)
    if (await isNonEmptyFile(targetPath)) {
      const existingHash = await hashFileFnv1a32x2(targetPath)
      if (existingHash.checksum !== checksum) {
        let index = 2
        while (used.has(`${baseId}_${index}`)) index += 1
        id = `${baseId}_${index}`
        targetPath = path.join(target.dir, `${id}.wav`)
      }
    }
    const reused = await isNonEmptyFile(targetPath)
    if (!reused) {
      this.emit(options.onProgress, {
        jobId,
        operation: 'extract-audio',
        phase: 'adopting',
        mediaId: videoMedia.id,
      })
      await copyFileAtomic(cachePath, targetPath, options.signal)
    }
    const media: SourceMedia = {
      id,
      name: `${path.parse(videoMedia.name || videoMedia.id).name}_audio_${checksum.slice(0, 8)}.wav`,
      file: `media/${id}.wav`,
      kind: 'audio',
      duration: extracted.durationSec,
      sampleRate: extracted.sampleRate || 48000,
      channels: extracted.channels || 2,
      bitDepth: extracted.bitDepth || 16,
      checksum,
      checksumAlgo: 'fnv1a32x2',
      storage: 'managed',
      origin: { kind: 'extracted', provider: 'ffmpeg', createdAt: this.now() },
    }
    const token = this.protocol.registerFile(targetPath)
    this.emit(options.onProgress, {
      jobId,
      operation: 'extract-audio',
      phase: 'done',
      ratio: 1,
      mediaId: id,
    })
    return {
      media,
      runtimePath: targetPath,
      token,
      url: this.protocol.mediaUrl(token),
      reused,
    }
  }

  /** R2-A：保存工程（含另存为）时把受管视觉媒体以原子方式复制到目标工程 media/；链接媒体/原地不复制 */
  async saveProjectVisualMedia(
    projectDir: string,
    assets: ProjectMediaAsset[] = [],
  ): Promise<SaveProjectVisualMediaResult> {
    const result: SaveProjectVisualMediaResult = { copied: [], skipped: [], missing: [] }
    const root = path.resolve(projectDir)
    const mediaDir = path.join(root, 'media')
    for (const asset of assets ?? []) {
      if (!asset || !asset.mediaId) continue
      if (asset.storage === 'linked') {
        result.skipped.push(asset.mediaId)
        continue
      }
      const filename = mediaFilenameFromFile(asset.file)
      if (!filename) {
        result.missing.push(asset.mediaId)
        continue
      }
      const targetPath = path.join(mediaDir, filename)
      const sourcePath = typeof asset.sourcePath === 'string' && asset.sourcePath.trim()
        ? path.resolve(asset.sourcePath)
        : null
      if (sourcePath && sourcePath.toLowerCase() === targetPath.toLowerCase()) {
        result.skipped.push(asset.mediaId)
        continue
      }
      if (await isNonEmptyFile(targetPath)) {
        result.skipped.push(asset.mediaId)
        continue
      }
      if (!sourcePath || !(await isNonEmptyFile(sourcePath))) {
        result.missing.push(asset.mediaId)
        continue
      }
      await fs.mkdir(mediaDir, { recursive: true })
      await copyFileAtomic(sourcePath, targetPath)
      result.copied.push(asset.mediaId)
    }
    return result
  }

  /** R2-A：加载/恢复工程时解析视觉媒体路径并注册媒体协议 token（按需生成/复用缩略图缓存） */
  async resolveProjectMedia(
    projectDir: string | null,
    mediaList: SourceMedia[] = [],
  ): Promise<ResolveProjectMediaResult> {
    const out: ResolveProjectMediaResult = []
    const root = typeof projectDir === 'string' && projectDir.trim() ? path.resolve(projectDir) : null
    for (const media of mediaList ?? []) {
      if (!media || !media.id) continue
      if (media.kind !== 'video' && media.kind !== 'image') continue
      const linkedPath = typeof media.linkedPath === 'string' ? media.linkedPath.trim() : ''
      let runtimePath: string | null = null
      let error: string | undefined
      if (media.storage === 'linked') {
        runtimePath = linkedPath ? path.resolve(linkedPath) : null
        if (!runtimePath) error = '链接媒体缺少源路径'
      } else {
        const filename = mediaFilenameFromFile(media.file)
        if (!filename) {
          error = '媒体相对路径无效'
        } else if (root) {
          runtimePath = path.join(root, 'media', filename)
        } else {
          runtimePath = path.join(this.paths().stagingDir, filename)
        }
      }
      if (!runtimePath || !(await isNonEmptyFile(runtimePath))) {
        out.push({
          mediaId: media.id,
          ok: false,
          error: error ?? '媒体文件缺失',
        })
        continue
      }
      const token = this.protocol.registerFile(runtimePath)
      const entry: ResolveProjectMediaResult[number] = {
        mediaId: media.id,
        ok: true,
        runtimePath,
        token,
        url: this.protocol.mediaUrl(token),
      }
      try {
        const thumb = await this.generateThumbnail(media, runtimePath)
        entry.thumbnailPath = thumb.path
        entry.thumbnailUrl = thumb.url
      } catch {
        // 缩略图失败不影响预览/导出可用性
      }
      out.push(entry)
    }
    return out
  }

  /** R2-A：媒体缓存占用统计（缩略图/代理/内嵌音频提取；不含 staging 与工程 media） */
  async cacheStats(): Promise<MediaCacheStats> {
    const paths = this.paths()
    const [thumbsFiles, proxyFiles, extractFiles] = await Promise.all([
      collectFilesRecursive(paths.thumbsDir),
      collectFilesRecursive(paths.proxiesDir),
      collectFilesRecursive(paths.audioExtractDir),
    ])
    const thumbs = sumBucket(thumbsFiles)
    const proxies = sumBucket(proxyFiles)
    const audioExtract = sumBucket(extractFiles)
    return {
      thumbs,
      proxies,
      audioExtract,
      total: {
        files: thumbs.files + proxies.files + audioExtract.files,
        bytes: thumbs.bytes + proxies.bytes + audioExtract.bytes,
      },
    }
  }

  /** R2-A：清理媒体缓存并释放对应协议 token（不删除 staging、工程 media 或源文件） */
  async clearCache(targets: MediaCacheTarget[]): Promise<MediaCacheClearResult> {
    const unique = new Set<MediaCacheTarget>()
    for (const target of targets ?? []) {
      if (target === 'thumbs' || target === 'proxies' || target === 'audioExtract') {
        unique.add(target)
      }
    }
    const paths = this.paths()
    const dirs: string[] = []
    if (unique.has('thumbs')) dirs.push(paths.thumbsDir)
    if (unique.has('proxies')) dirs.push(paths.proxiesDir)
    if (unique.has('audioExtract')) dirs.push(paths.audioExtractDir)
    let removedFiles = 0
    let removedBytes = 0
    for (const dir of dirs) {
      const files = await collectFilesRecursive(dir)
      for (const file of files) {
        this.protocol.unregisterPath(file.path)
        removedFiles += 1
        removedBytes += file.size
      }
      try {
        await fs.rm(dir, { recursive: true, force: true })
      } catch (err) {
        console.warn('[mondo] 清理媒体缓存目录失败:', dir, err)
      }
    }
    return {
      ok: true,
      removedFiles,
      removedBytes,
      stats: await this.cacheStats(),
    }
  }

  setCacheLimitBytes(bytes: number): void {
    if (Number.isFinite(bytes) && bytes >= 0) this.cacheLimitBytes = Math.floor(bytes)
  }

  /**
   * R2-A：按最近修改时间（LRU 近似）清理缓存，使总大小不超过 maxBytes。
   * excludePaths 用于保护本次刚生成的产物；清理前释放对应协议 token。
   */
  async pruneCache(
    maxBytes: number = this.cacheLimitBytes,
    options: { excludePaths?: string[] } = {},
  ): Promise<MediaCachePruneResult> {
    const paths = this.paths()
    const dirs = [paths.thumbsDir, paths.proxiesDir, paths.audioExtractDir]
    const excluded = new Set(
      (options.excludePaths ?? []).map((item) => path.resolve(item).toLowerCase()),
    )
    const files: { path: string; size: number; mtimeMs: number }[] = []
    for (const dir of dirs) {
      files.push(...(await collectFilesRecursive(dir)))
    }
    const stats = await this.cacheStats()
    if (!Number.isFinite(maxBytes) || maxBytes <= 0 || stats.total.bytes <= maxBytes) {
      return { removedFiles: 0, removedBytes: 0, stats }
    }
    let totalBytes = stats.total.bytes
    let removedFiles = 0
    let removedBytes = 0
    const candidates = files
      .filter((file) => !excluded.has(path.resolve(file.path).toLowerCase()))
      .sort((a, b) => a.mtimeMs - b.mtimeMs)
    for (const file of candidates) {
      if (totalBytes <= maxBytes) break
      try {
        await fs.rm(file.path, { force: true })
        this.protocol.unregisterPath(file.path)
        totalBytes -= file.size
        removedFiles += 1
        removedBytes += file.size
      } catch {
        // 清理单个缓存文件失败不阻断其余项
      }
    }
    return {
      removedFiles,
      removedBytes,
      stats: await this.cacheStats(),
    }
  }

  /**
   * R2-A：启动时清理过期媒体暂存/残留临时文件；不触碰工程目录 media、源文件或缓存有效项。
   * 清理 staging 中超过 maxAgeMs 的文件（含过期恢复快照引用的未保存导入素材由恢复界面提示缺失）。
   */
  async cleanupStaleFiles(
    maxAgeMs = 7 * 24 * 60 * 60 * 1000,
  ): Promise<{ removedFiles: number; removedBytes: number }> {
    const staging = this.paths().stagingDir
    const now = this.now()
    let removedFiles = 0
    let removedBytes = 0
    const walk = async (dir: string): Promise<void> => {
      let entries: import('node:fs').Dirent[] = []
      try {
        entries = await fs.readdir(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          await walk(full)
          continue
        }
        if (!entry.isFile()) continue
        try {
          const stat = await fs.stat(full)
          const isTemp = entry.name.startsWith('.import-') && entry.name.endsWith('.tmp')
          const threshold = isTemp ? Math.min(maxAgeMs, 60 * 60 * 1000) : maxAgeMs
          if (now - stat.mtimeMs >= threshold) {
            await fs.rm(full, { force: true })
            this.protocol.unregisterPath(full)
            removedFiles += 1
            removedBytes += stat.size
          }
        } catch {
          // 扫描期间被移除的文件跳过
        }
      }
    }
    await walk(staging)
    return { removedFiles, removedBytes }
  }
}
