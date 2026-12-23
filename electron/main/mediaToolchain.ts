// R2-0：主进程媒体工具链（ffprobe/ffmpeg 探测、音频提取、基础转帧）。
// 约束：参数数组调用、不拼 shell；超时/取消/错误摘要/原子输出；不把大文件读入 renderer。

import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, promises as fs, renameSync, rmSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import {
  parseFfprobeJson,
  type MediaKind,
  type MediaProbeInfo,
} from '../../src/video/mediaInfo'

export interface MediaToolPaths {
  ffmpeg: string
  ffprobe: string
  source: 'env' | 'resources' | 'node_modules'
}

export interface MediaToolVersion {
  name: 'ffmpeg' | 'ffprobe'
  version: string
  path: string
}

export interface ProbeOptions {
  kindHint?: MediaKind
  timeoutMs?: number
  signal?: AbortSignal
}

export interface ExtractAudioOptions {
  outputPath: string
  sampleRate?: number
  channels?: 1 | 2
  startSec?: number
  durationSec?: number
  timeoutMs?: number
  signal?: AbortSignal
}

export interface ExtractThumbnailOptions {
  outputPath: string
  atSec?: number
  maxWidth?: number
  timeoutMs?: number
  signal?: AbortSignal
}

export interface MediaToolRunResult {
  stdout: Buffer
  stderr: string
  code: number
}

export interface GenerateProxyOptions {
  outputPath: string
  /** 输出视频高度（偶数；默认 720） */
  height?: number
  crf?: number
  preset?: string
  /** 源视频时长（用于进度百分比；未知时仅回报 processedSec） */
  durationSec?: number
  timeoutMs?: number
  signal?: AbortSignal
  onProgress?: (progress: { ratio?: number; processedSec?: number }) => void
}

export class MediaToolError extends Error {
  readonly tool: 'ffmpeg' | 'ffprobe' | 'media'
  readonly code: string
  readonly detail?: string

  constructor(tool: 'ffmpeg' | 'ffprobe' | 'media', code: string, message: string, detail?: string) {
    super(message)
    this.name = 'MediaToolError'
    this.tool = tool
    this.code = code
    this.detail = detail
  }
}

const VERSION_CACHE = new Map<string, string>()

function probeBundledInstaller(moduleName: string): string | null {
  try {
    const require = createRequire(__filename)
    const resolved = require(moduleName) as { path?: unknown } | null | undefined
    if (resolved && typeof resolved.path === 'string' && existsSync(resolved.path)) {
      return resolved.path
    }
  } catch {
    /* 未安装时回退其他路径 */
  }
  return null
}

function resolveOneTool(
  envVar: string,
  executable: string,
  moduleName: string,
): { path: string; source: MediaToolPaths['source'] } {
  const envPath = process.env[envVar]
  if (envPath && existsSync(envPath)) return { path: envPath, source: 'env' }
  const resourcesPath =
    typeof process.resourcesPath === 'string' ? process.resourcesPath : ''
  if (resourcesPath) {
    const packaged = join(resourcesPath, 'media-tools', 'win32-x64', executable)
    if (existsSync(packaged)) return { path: packaged, source: 'resources' }
  }
  const fromModule = probeBundledInstaller(moduleName)
  if (fromModule) return { path: fromModule, source: 'node_modules' }
  throw new MediaToolError(
    'media',
    'MEDIA_TOOLCHAIN_MISSING',
    `未找到媒体工具 ${executable}：请检查安装包 resources/media-tools 或开发依赖 ${moduleName}`,
  )
}

/** 解析媒体工具路径（环境变量优先，其次打包 resources，其次开发依赖）。 */
export function resolveMediaToolPaths(): MediaToolPaths {
  const ffmpeg = resolveOneTool(
    'MONDO_FFMPEG_PATH',
    'ffmpeg.exe',
    '@ffmpeg-installer/ffmpeg',
  )
  const ffprobe = resolveOneTool(
    'MONDO_FFPROBE_PATH',
    'ffprobe.exe',
    '@ffprobe-installer/ffprobe',
  )
  return {
    ffmpeg: ffmpeg.path,
    ffprobe: ffprobe.path,
    source:
      ffmpeg.source === 'env' || ffprobe.source === 'env'
        ? 'env'
        : ffmpeg.source === 'resources' || ffprobe.source === 'resources'
          ? 'resources'
          : 'node_modules',
  }
}

function abortError(): Error {
  const err = new Error('操作已取消')
  err.name = 'AbortError'
  return err
}

export function runMediaProcess(
  binary: string,
  args: string[],
  opts: {
    timeoutMs?: number
    signal?: AbortSignal
    maxStdoutBytes?: number
    maxStderrBytes?: number
    onStdoutChunk?: (chunk: Buffer) => void
  } = {},
): Promise<MediaToolRunResult> {
  const tool: 'ffmpeg' | 'ffprobe' = binary.toLowerCase().includes('ffprobe') ? 'ffprobe' : 'ffmpeg'
  if (opts.signal?.aborted) return Promise.reject(abortError())
  const timeoutMs = opts.timeoutMs ?? 30_000
  const maxStdout = opts.maxStdoutBytes ?? 8 * 1024 * 1024
  const maxStderr = opts.maxStderrBytes ?? 256 * 1024
  return new Promise((resolve, reject) => {
    let settled = false
    let stdoutBytes = 0
    let stderrBytes = 0
    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    const child = spawn(binary, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const cleanup = () => {
      if (timer) clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
    }
    const finishError = (err: Error) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    }
    const killChild = () => {
      try {
        child.kill()
      } catch {
        /* 进程可能已退出 */
      }
      // Windows 下 ffmpeg 的清理：不依赖 shell，尝试 taskkill 作为兜底。
      if (process.platform === 'win32' && child.pid) {
        try {
          const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
          })
          killer.on('error', () => {
            /* 系统缺少 taskkill 时仅保留 kill 结果 */
          })
        } catch {
          /* 忽略兜底失败 */
        }
      }
    }
    const onAbort = () => {
      killChild()
      finishError(abortError())
    }
    const timer = setTimeout(() => {
      killChild()
      finishError(
        new MediaToolError(tool, 'MEDIA_TIMEOUT', `媒体工具执行超时（${timeoutMs}ms）`),
      )
    }, timeoutMs)
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length
      if (stdoutBytes > maxStdout) {
        killChild()
        finishError(new MediaToolError(tool, 'MEDIA_OUTPUT_TOO_LARGE', '媒体工具输出超过大小限制'))
        return
      }
      stdoutChunks.push(chunk)
      opts.onStdoutChunk?.(chunk)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes >= maxStderr) return
      const remain = maxStderr - stderrBytes
      stderrChunks.push(chunk.subarray(0, remain))
      stderrBytes += Math.min(remain, chunk.length)
    })
    child.once('error', (err) => {
      finishError(
        new MediaToolError(tool, 'MEDIA_TOOL_SPAWN_FAILED', `无法启动媒体工具：${err.message}`),
      )
    })
    child.once('close', (code) => {
      if (settled) return
      settled = true
      cleanup()
      const stderr = Buffer.concat(stderrChunks).toString('utf8').trim()
      if (code !== 0) {
        const detail = stderr.split(/\r?\n/).slice(-8).join('\n')
        reject(
          new MediaToolError(
            tool,
            'MEDIA_TOOL_FAILED',
            tool === 'ffprobe' ? '无法读取媒体信息或文件已损坏' : '媒体处理失败',
            detail || undefined,
          ),
        )
        return
      }
      resolve({ stdout: Buffer.concat(stdoutChunks), stderr, code: code ?? 0 })
    })
  })
}

async function safeStat(filePath: string) {
  try {
    return await fs.stat(filePath)
  } catch {
    // 输出文件不存在/不可读时返回 null，由调用方转换为可读错误
    return null
  }
}

async function removeFileQuietly(filePath: string): Promise<void> {
  try {
    await fs.rm(filePath, { force: true })
  } catch {
    // 清理失败不覆盖主错误
  }
}

function withToolError<T>(tool: 'ffmpeg' | 'ffprobe', fn: () => Promise<T>): Promise<T> {
  return fn().catch((err: unknown) => {
    if (err instanceof MediaToolError) throw err
    if (err instanceof Error) throw err
    throw new MediaToolError(tool, 'MEDIA_UNKNOWN_ERROR', String(err))
  })
}

function errorDetailMessage(err: unknown): MediaToolError {
  if (err instanceof MediaToolError) return err
  if (err instanceof Error) return new MediaToolError('media', 'MEDIA_ERROR', err.message)
  return new MediaToolError('media', 'MEDIA_ERROR', String(err))
}

/** 使用 ffprobe 解析视频/图片/音频元数据。 */
export async function probeMedia(filePath: string, opts: ProbeOptions = {}): Promise<MediaProbeInfo> {
  let exists = false
  try {
    const stat = await fs.stat(filePath)
    exists = stat.isFile()
  } catch {
    // 不存在或不可访问统一返回 MEDIA_NOT_FOUND；真实探测错误在下方单独上报
    exists = false
  }
  if (!exists) {
    throw new MediaToolError('ffprobe', 'MEDIA_NOT_FOUND', `媒体文件不存在：${filePath}`)
  }
  const paths = resolveMediaToolPaths()
  return withToolError('ffprobe', async () => {
    const result = await runMediaProcess(
      paths.ffprobe,
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { timeoutMs: opts.timeoutMs ?? 15_000, signal: opts.signal },
    )
    let raw: unknown
    try {
      raw = JSON.parse(result.stdout.toString('utf8'))
    } catch {
      throw new MediaToolError('ffprobe', 'MEDIA_BAD_PROBE_OUTPUT', '媒体探测结果无法解析')
    }
    const ext = extname(filePath).toLowerCase()
    const imageExt = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff', '.gif']
    const kindHint =
      opts.kindHint ?? (imageExt.includes(ext) ? 'image' : undefined)
    try {
      return parseFfprobeJson(raw, { fileName: basename(filePath), kindHint })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      throw new MediaToolError('ffprobe', 'MEDIA_UNSUPPORTED', message)
    }
  })
}

/** 视频/音频提取为 PCM 16-bit WAV（48k 默认）；先写临时文件再原子替换。 */
export async function extractAudioToWav(
  inputPath: string,
  options: ExtractAudioOptions,
): Promise<{ outputPath: string; sampleRate: number; channels: number }> {
  const sampleRate = options.sampleRate ?? 48000
  const channels = options.channels ?? 2
  const paths = resolveMediaToolPaths()
  const outputPath = options.outputPath
  const tempPath = `${outputPath}.tmp.wav`
  mkdirSync(dirname(outputPath), { recursive: true })
  const args = ['-y', '-hide_banner', '-loglevel', 'error']
  if (typeof options.startSec === 'number' && options.startSec > 0) {
    args.push('-ss', String(options.startSec))
  }
  if (typeof options.durationSec === 'number' && options.durationSec > 0) {
    args.push('-t', String(options.durationSec))
  }
  args.push(
    '-i',
    inputPath,
    '-vn',
    '-map',
    '0:a:0?',
    '-acodec',
    'pcm_s16le',
    '-ar',
    String(sampleRate),
    '-ac',
    String(channels),
    '-f',
    'wav',
    tempPath,
  )
  try {
    await withToolError('ffmpeg', () =>
      runMediaProcess(paths.ffmpeg, args, {
        timeoutMs: options.timeoutMs ?? 120_000,
        signal: options.signal,
      }).then(() => undefined),
    )
    const stat = await safeStat(tempPath)
    if (!stat || stat.size <= 44) {
      throw new MediaToolError('ffmpeg', 'MEDIA_AUDIO_EMPTY', '未提取到可用音频轨（媒体可能没有音频流）')
    }
    await fs.rename(tempPath, outputPath)
    return { outputPath, sampleRate, channels }
  } catch (err) {
    await removeFileQuietly(tempPath)
    throw errorDetailMessage(err)
  }
}

/** 提取单帧缩略图（PNG/JPEG 由输出扩展决定；默认按宽度缩放）。 */
export async function extractThumbnail(
  inputPath: string,
  options: ExtractThumbnailOptions,
): Promise<{ outputPath: string }> {
  const paths = resolveMediaToolPaths()
  const outputPath = options.outputPath
  const tempPath = `${outputPath}.tmp${extname(outputPath) || '.png'}`
  mkdirSync(dirname(outputPath), { recursive: true })
  const args = ['-y', '-hide_banner', '-loglevel', 'error']
  if (typeof options.atSec === 'number' && options.atSec > 0) {
    args.push('-ss', String(options.atSec))
  }
  args.push('-i', inputPath, '-frames:v', '1')
  if (typeof options.maxWidth === 'number' && options.maxWidth > 0) {
    args.push('-vf', `scale=${Math.round(options.maxWidth)}:-2`)
  }
  args.push(tempPath)
  try {
    await withToolError('ffmpeg', () =>
      runMediaProcess(paths.ffmpeg, args, {
        timeoutMs: options.timeoutMs ?? 30_000,
        signal: options.signal,
      }).then(() => undefined),
    )
    const stat = await safeStat(tempPath)
    if (!stat || stat.size <= 0) {
      throw new MediaToolError('ffmpeg', 'MEDIA_THUMBNAIL_EMPTY', '无法提取视频缩略图')
    }
    await fs.rename(tempPath, outputPath)
    return { outputPath }
  } catch (err) {
    await removeFileQuietly(tempPath)
    throw errorDetailMessage(err)
  }
}

/** 生成预览代理视频（H.264/yuv420p、无音轨、默认高度 720；先临时文件再原子替换）。 */
export async function generateProxyVideo(
  inputPath: string,
  options: GenerateProxyOptions,
): Promise<{ outputPath: string; height: number }> {
  const paths = resolveMediaToolPaths()
  const outputPath = options.outputPath
  const heightRaw =
    typeof options.height === 'number' && Number.isFinite(options.height)
      ? options.height
      : 720
  const height = Math.max(16, Math.min(4320, Math.round(heightRaw / 2) * 2))
  const crfRaw = options.crf
  const crf =
    typeof crfRaw === 'number' && Number.isFinite(crfRaw)
      ? Math.max(0, Math.min(51, Math.round(crfRaw)))
      : 26
  const preset =
    typeof options.preset === 'string' && options.preset.trim()
      ? options.preset.trim()
      : 'veryfast'
  const tempPath = `${outputPath}.tmp.mp4`
  mkdirSync(dirname(outputPath), { recursive: true })
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    '-nostats',
    '-i',
    inputPath,
    '-map',
    '0:v:0',
    '-an',
    '-vf',
    `scale=-2:${height}`,
    '-c:v',
    'libx264',
    '-preset',
    preset,
    '-crf',
    String(crf),
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    tempPath,
  ]
  const durationSec =
    typeof options.durationSec === 'number' && Number.isFinite(options.durationSec) && options.durationSec > 0
      ? options.durationSec
      : undefined
  let lineBuffer = ''
  let lastRatio = -1
  const handleStdout = (chunk: Buffer): void => {
    if (!options.onProgress) return
    lineBuffer += chunk.toString('utf8')
    const lines = lineBuffer.split(/\r?\n/)
    lineBuffer = lines.pop() ?? ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (trimmed === 'progress=end') {
        lastRatio = 1
        options.onProgress({ ratio: 1, processedSec: durationSec })
        continue
      }
      const timeMatch = /^out_time_(?:us|ms)=(\d+)$/.exec(trimmed)
      if (!timeMatch) continue
      const processedSec = Number(timeMatch[1]) / 1_000_000
      if (!Number.isFinite(processedSec)) continue
      const ratio =
        durationSec !== undefined
          ? Math.max(0, Math.min(1, processedSec / durationSec))
          : undefined
      lastRatio = ratio ?? lastRatio
      options.onProgress({ ...(ratio !== undefined ? { ratio } : {}), processedSec })
    }
  }
  try {
    await withToolError('ffmpeg', () =>
      runMediaProcess(paths.ffmpeg, args, {
        timeoutMs: options.timeoutMs ?? 600_000,
        signal: options.signal,
        onStdoutChunk: handleStdout,
      }).then(() => undefined),
    )
    const stat = await safeStat(tempPath)
    if (!stat || stat.size <= 0) {
      throw new MediaToolError('ffmpeg', 'MEDIA_PROXY_EMPTY', '未能生成可用的代理视频')
    }
    try {
      await fs.rm(outputPath, { force: true })
    } catch {
      // 目标不存在或无法删除时由 rename 失败给出统一错误
    }
    await fs.rename(tempPath, outputPath)
    return { outputPath, height }
  } catch (err) {
    await removeFileQuietly(tempPath)
    throw errorDetailMessage(err)
  }
}

function parseToolVersion(tool: 'ffmpeg' | 'ffprobe', text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  const match = /version\s+(\S+)/i.exec(firstLine)
  if (match?.[1]) return match[1]
  return firstLine || `${tool} (unknown version)`
}

export async function getMediaToolVersions(): Promise<MediaToolVersion[]> {
  const paths = resolveMediaToolPaths()
  const results: MediaToolVersion[] = []
  for (const tool of ['ffmpeg', 'ffprobe'] as const) {
    const file = paths[tool]
    const cached = VERSION_CACHE.get(file)
    if (cached) {
      results.push({ name: tool, version: cached, path: file })
      continue
    }
    const result = await runMediaProcess(file, ['-version'], { timeoutMs: 10_000 })
    const version = parseToolVersion(tool, result.stdout.toString('utf8'))
    VERSION_CACHE.set(file, version)
    results.push({ name: tool, version, path: file })
  }
  return results
}

/** 清理临时 WAV 等产物（仅用于显式清理已失败/取消路径）。 */
export function removeTempOutput(path: string): void {
  try {
    rmSync(path, { force: true })
  } catch {
    /* 清理失败不阻断错误上报 */
  }
}

/** 测试/脚本辅助：同步重命名（留作主进程其他模块使用）。 */
export function safeRenameSync(from: string, to: string): void {
  renameSync(from, to)
}
