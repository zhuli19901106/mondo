import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { MediaJobProgressEvent } from '../../../src/api/mediaApi'
import { MediaLibraryError, MediaLibraryService } from '../mediaLibrary'
import { MediaProtocolRegistry } from '../mediaProtocol'
import { probeMedia, resolveMediaToolPaths } from '../mediaToolchain'

let tempRoot = ''
let clipPath = ''
let silentClipPath = ''
let imagePath = ''
let bigImagePath = ''
let tonePath = ''

function runFfmpeg(args: string[]): void {
  const { ffmpeg } = resolveMediaToolPaths()
  const result = spawnSync(ffmpeg, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`ffmpeg fixture failed: ${result.stderr}`)
}

function makeVideo(path: string, opts: { color: string; seconds: number; audio: boolean }): void {
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `color=c=${opts.color}:s=640x360:r=30:d=${opts.seconds}`,
  ]
  if (opts.audio) {
    args.push(
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:sample_rate=48000:duration=${opts.seconds}`,
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-ac',
      '2',
    )
  } else {
    args.push('-an')
  }
  args.push(
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-preset',
    'ultrafast',
    '-r',
    '30',
    path,
  )
  runFfmpeg(args)
}

function makeImage(path: string, size: string, color: string): void {
  runFfmpeg([
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=${size}:d=1`,
    '-frames:v',
    '1',
    path,
  ])
}

describe('R2-A media library service (real ffmpeg fixtures)', () => {
  beforeAll(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'mondo-r2-media-library-'))
    clipPath = join(tempRoot, 'clip.mp4')
    silentClipPath = join(tempRoot, 'clip-silent.mp4')
    imagePath = join(tempRoot, 'pic.png')
    bigImagePath = join(tempRoot, 'big.bmp')
    tonePath = join(tempRoot, 'tone.wav')
    makeVideo(clipPath, { color: 'red', seconds: 2, audio: true })
    makeVideo(silentClipPath, { color: 'blue', seconds: 1, audio: false })
    makeImage(imagePath, '160x90', 'yellow')
    makeImage(bigImagePath, '1280x720', 'blue')
    runFfmpeg([
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000:duration=0.5',
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      tonePath,
    ])
  })

  afterAll(() => {
    if (tempRoot) rmSync(tempRoot, { recursive: true, force: true })
  })

  it('imports visual media into staging with streaming hash/copy, reuses by checksum and cleans up on errors', async () => {
    const userData = join(tempRoot, 'svc-managed')
    const protocol = new MediaProtocolRegistry()
    const service = new MediaLibraryService({
      userDataDir: userData,
      getProjectDir: () => null,
      protocol,
      chunkSize: 64 * 1024,
      now: () => 1234,
    })
    const sourceBefore = readFileSync(clipPath)
    const events: MediaJobProgressEvent[] = []
    const controller = new AbortController()
    const result = await service.importVisualMedia(
      { filePath: clipPath, kindHint: 'video', jobId: 'job-1' },
      { signal: controller.signal, onProgress: (event) => events.push(event) },
    )
    expect(result.reused).toBe(false)
    expect(result.media).toMatchObject({
      id: 'm_clip',
      name: 'clip.mp4',
      file: 'media/m_clip.mp4',
      kind: 'video',
      sampleRate: 48000,
      channels: 2,
      checksumAlgo: 'sha256',
      storage: 'managed',
      origin: { kind: 'imported', createdAt: 1234 },
    })
    expect(result.media.checksum).toMatch(/^[0-9a-f]{64}$/)
    expect(result.media.duration).toBeGreaterThan(1.8)
    expect(result.media.duration).toBeLessThan(2.2)
    expect(result.media.video).toMatchObject({ width: 640, height: 360, frameRate: 30, hasAudio: true })
    const expectedRuntime = join(userData, 'media-staging', 'm_clip.mp4')
    expect(result.runtimePath).toBe(expectedRuntime)
    expect(existsSync(result.runtimePath)).toBe(true)
    expect(readFileSync(result.runtimePath).equals(sourceBefore)).toBe(true)
    expect(readFileSync(clipPath).equals(sourceBefore)).toBe(true)
    expect(protocol.resolveToken(result.token)).toBe(expectedRuntime)
    expect(result.url).toBe(`mondo-media://media/${result.token}`)

    expect(events.length).toBeGreaterThan(0)
    expect(events.every((event) => event.jobId === 'job-1' && event.operation === 'import')).toBe(true)
    expect(events.some((event) => event.phase === 'probing')).toBe(true)
    expect(events.some((event) => event.phase === 'copying' && (event.processedBytes ?? 0) > 0)).toBe(true)
    expect(events[events.length - 1]).toMatchObject({
      phase: 'done',
      ratio: 1,
      mediaId: 'm_clip',
      totalBytes: sourceBefore.length,
    })

    // 相同内容（改名）按 checksum 复用，不重复复制
    const copyPath = join(tempRoot, 'copy-of-clip.mp4')
    copyFileSync(clipPath, copyPath)
    const reusedEvents: MediaJobProgressEvent[] = []
    const reused = await service.importVisualMedia(
      {
        filePath: copyPath,
        kindHint: 'video',
        jobId: 'job-2',
        existingMedia: { [result.media.id]: result.media },
      },
      { onProgress: (event) => reusedEvents.push(event) },
    )
    expect(reused.reused).toBe(true)
    expect(reused.media).toEqual(result.media)
    expect(reused.runtimePath).toBe(result.runtimePath)
    expect(reused.token).toBe(result.token)
    expect(reusedEvents[reusedEvents.length - 1]?.phase).toBe('done')
    const stagingFiles = readdirSync(join(userData, 'media-staging')).filter((f) => f.endsWith('.mp4'))
    expect(stagingFiles).toEqual(['m_clip.mp4'])

    // 类型不匹配/不存在/音频媒体拒绝
    await expect(
      service.importVisualMedia({ filePath: clipPath, kindHint: 'image' }),
    ).rejects.toMatchObject({ name: 'MediaLibraryError', code: 'MEDIA_KIND_MISMATCH' })
    await expect(
      service.importVisualMedia({ filePath: join(tempRoot, 'missing.mp4') }),
    ).rejects.toMatchObject({ code: 'MEDIA_NOT_FOUND' })
    await expect(service.importVisualMedia({ filePath: tonePath })).rejects.toMatchObject({
      code: 'MEDIA_UNSUPPORTED_KIND',
    })
    expect(service.importVisualMedia).toBeTypeOf('function')
    expect(new MediaLibraryError('X', 'msg').message).toBe('msg')
  })

  it('imports into project media dir, generates cached thumbnails/proxies and supports linked storage', async () => {
    const projectDir = join(tempRoot, 'projectA')
    const userData = join(tempRoot, 'svc-project')
    const protocol = new MediaProtocolRegistry()
    const service = new MediaLibraryService({
      userDataDir: userData,
      getProjectDir: () => projectDir,
      protocol,
      chunkSize: 64 * 1024,
    })
    mkdirSync(projectDir, { recursive: true })

    const image = await service.importVisualMedia({ filePath: imagePath, kindHint: 'image' })
    expect(image.media).toMatchObject({
      id: 'm_pic',
      name: 'pic.png',
      file: 'media/m_pic.png',
      kind: 'image',
      duration: 0,
      sampleRate: 0,
      channels: 0,
      checksumAlgo: 'sha256',
      storage: 'managed',
      image: { width: 160, height: 90, format: 'png' },
    })
    expect(image.media.bitDepth).toBeUndefined()
    expect(image.runtimePath).toBe(join(projectDir, 'media', 'm_pic.png'))
    expect(existsSync(image.runtimePath)).toBe(true)

    const video = await service.importVisualMedia({ filePath: clipPath, kindHint: 'video' })
    expect(video.media.id).toBe('m_clip')
    expect(video.runtimePath).toBe(join(projectDir, 'media', 'm_clip.mp4'))

    // 缩略图（视频 + 图片）：真实 PNG 缓存、同路径复用 token、二次 cached
    const thumb = await service.generateThumbnail(video.media, video.runtimePath, { jobId: 'thumb-1' })
    const checksum16 = video.media.checksum!.slice(0, 16)
    expect(thumb.path).toBe(join(userData, 'cache', 'thumbs', 'm_clip', `${checksum16}.png`))
    expect(existsSync(thumb.path)).toBe(true)
    expect(thumb.cached).toBe(false)
    expect(protocol.resolveToken(thumb.token)).toBe(thumb.path)
    expect(readFileSync(thumb.path).subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    const thumbProbe = await probeMedia(thumb.path)
    expect(thumbProbe.image).toMatchObject({ width: 320, height: 180 })
    const thumbAgain = await service.generateThumbnail(video.media, video.runtimePath)
    expect(thumbAgain.cached).toBe(true)
    expect(thumbAgain.path).toBe(thumb.path)
    expect(thumbAgain.token).toBe(thumb.token)

    const imageThumb = await service.generateThumbnail(image.media, image.runtimePath, {
      maxWidth: 160,
    })
    expect(existsSync(imageThumb.path)).toBe(true)
    expect((await probeMedia(imageThumb.path)).kind).toBe('image')

    // 代理：输出 540p 无音轨 H.264，缓存复用
    const proxyEvents: MediaJobProgressEvent[] = []
    const proxy = await service.generateProxy(video.media, video.runtimePath, {
      height: 540,
      crf: 30,
      jobId: 'proxy-1',
      onProgress: (event) => proxyEvents.push(event),
    })
    expect(proxy.path).toBe(
      join(userData, 'cache', 'proxies', 'm_clip', `${checksum16}-540p.mp4`),
    )
    expect(proxy.height).toBe(540)
    expect(proxy.cached).toBe(false)
    expect(existsSync(proxy.path)).toBe(true)
    expect(protocol.resolveToken(proxy.token)).toBe(proxy.path)
    expect(proxyEvents.some((event) => event.operation === 'proxy')).toBe(true)
    const proxyProbe = await probeMedia(proxy.path)
    expect(proxyProbe.kind).toBe('video')
    expect(proxyProbe.video).toMatchObject({
      width: 960,
      height: 540,
      hasAudio: false,
    })
    expect(proxyProbe.video?.audioCodec).toBeUndefined()
    expect(proxyProbe.durationSec).toBeGreaterThan(1.8)
    expect(proxyProbe.durationSec).toBeLessThan(2.2)
    const proxyAgain = await service.generateProxy(video.media, video.runtimePath, { height: 540 })
    expect(proxyAgain.cached).toBe(true)
    expect(proxyAgain.path).toBe(proxy.path)
    expect(proxyAgain.token).toBe(proxy.token)

    // linked：不复制源文件
    const linkedUserData = join(tempRoot, 'svc-linked')
    const linkedService = new MediaLibraryService({
      userDataDir: linkedUserData,
      getProjectDir: () => null,
      protocol: new MediaProtocolRegistry(),
    })
    const silentBefore = readFileSync(silentClipPath)
    const linked = await linkedService.importVisualMedia({
      filePath: silentClipPath,
      kindHint: 'video',
      storagePolicy: 'linked',
    })
    expect(linked.media.storage).toBe('linked')
    expect(linked.media.linkedPath).toBe(silentClipPath)
    expect(linked.runtimePath).toBe(silentClipPath)
    expect(linked.media.file).toMatch(/^media\/m_clip-silent\.mp4$/)
    expect(linked.media.checksum).toMatch(/^[0-9a-f]{64}$/)
    expect(existsSync(join(linkedUserData, 'media-staging'))).toBe(false)
    expect(readFileSync(silentClipPath).equals(silentBefore)).toBe(true)
    expect(linkedService.protocol.resolveToken(linked.token)).toBe(silentClipPath)
  })

  it('cancels a running import, removes temporary files and leaves the source untouched', async () => {
    const userData = join(tempRoot, 'svc-cancel')
    const service = new MediaLibraryService({
      userDataDir: userData,
      getProjectDir: () => null,
      chunkSize: 64 * 1024,
    })
    const before = readFileSync(bigImagePath)
    expect(before.length).toBeGreaterThan(512 * 1024)
    const controller = new AbortController()
    let aborted = false
    await expect(
      service.importVisualMedia(
        { filePath: bigImagePath, kindHint: 'image', jobId: 'cancel-1' },
        {
          signal: controller.signal,
          onProgress: (event) => {
            if (!aborted && event.phase === 'copying' && (event.processedBytes ?? 0) > 0) {
              aborted = true
              controller.abort()
            }
          },
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(aborted).toBe(true)
    const stagingDir = join(userData, 'media-staging')
    const leftovers = existsSync(stagingDir) ? readdirSync(stagingDir) : []
    expect(leftovers).toEqual([])
    expect(readFileSync(bigImagePath).equals(before)).toBe(true)

    const preAborted = new AbortController()
    preAborted.abort()
    await expect(
      service.importVisualMedia({ filePath: clipPath }, { signal: preAborted.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('extracts embedded audio to cached PCM WAV, validates limits and adopts it as managed audio media', async () => {
    const projectDir = join(tempRoot, 'projectAudio')
    const userData = join(tempRoot, 'svc-audio')
    const protocol = new MediaProtocolRegistry()
    const service = new MediaLibraryService({
      userDataDir: userData,
      getProjectDir: () => projectDir,
      protocol,
    })
    mkdirSync(projectDir, { recursive: true })
    const video = await service.importVisualMedia({ filePath: clipPath, kindHint: 'video' })
    const events: MediaJobProgressEvent[] = []
    const extracted = await service.extractEmbeddedAudio(video.media, video.runtimePath, {
      jobId: 'extract-1',
      onProgress: (event) => events.push(event),
    })
    const checksum16 = video.media.checksum!.slice(0, 16)
    expect(extracted.path).toBe(
      join(userData, 'cache', 'audio-extract', 'm_clip', `${checksum16}.wav`),
    )
    expect(existsSync(extracted.path)).toBe(true)
    expect(extracted.bytes).toBe(statSync(extracted.path).size)
    expect(extracted).toMatchObject({
      sampleRate: 48000,
      channels: 2,
      bitDepth: 16,
      cached: false,
    })
    expect(extracted.durationSec).toBeGreaterThan(1.8)
    expect(extracted.durationSec).toBeLessThan(2.2)
    expect(protocol.resolveToken(extracted.token)).toBe(extracted.path)
    expect(events.some((event) => event.operation === 'extract-audio')).toBe(true)
    const wavBuf = readFileSync(extracted.path)
    expect(wavBuf.toString('ascii', 0, 4)).toBe('RIFF')
    expect(wavBuf.readUInt16LE(22)).toBe(2)
    expect(wavBuf.readUInt32LE(24)).toBe(48000)
    expect(wavBuf.readUInt16LE(34)).toBe(16)

    const cached = await service.extractEmbeddedAudio(video.media, video.runtimePath)
    expect(cached.cached).toBe(true)
    expect(cached.path).toBe(extracted.path)
    expect(cached.bytes).toBe(extracted.bytes)

    // 无音轨视频 / 超 10 分钟阈值
    const silent = await service.importVisualMedia({ filePath: silentClipPath, kindHint: 'video' })
    await expect(
      service.extractEmbeddedAudio(silent.media, silent.runtimePath),
    ).rejects.toMatchObject({ code: 'MEDIA_NO_AUDIO' })
    const longMedia = {
      ...video.media,
      duration: 601,
      video: { ...video.media.video!, durationSec: 601 },
    }
    await expect(
      service.extractEmbeddedAudio(longMedia, video.runtimePath),
    ).rejects.toMatchObject({ code: 'MEDIA_AUDIO_EXTRACTION_TOO_LONG' })

    // 转正为工程受管音频 SourceMedia（origin extracted），重复转正复用同一文件
    const adoptEvents: MediaJobProgressEvent[] = []
    const adopted = await service.adoptExtractedAudio(video.media, extracted, {
      jobId: 'adopt-1',
      onProgress: (event) => adoptEvents.push(event),
    })
    expect(adopted.reused).toBe(false)
    expect(adopted.media).toMatchObject({
      name: 'clip_audio_' + adopted.media.checksum!.slice(0, 8) + '.wav',
      file: `media/${adopted.media.id}.wav`,
      kind: 'audio',
      sampleRate: 48000,
      channels: 2,
      bitDepth: 16,
      checksumAlgo: 'fnv1a32x2',
      storage: 'managed',
      origin: { kind: 'extracted', provider: 'ffmpeg' },
    })
    expect(adopted.media.id).toMatch(/^m_clip_audio_[0-9a-f]{8}$/)
    expect(adopted.media.checksum).toMatch(/^[0-9a-f]{16}$/)
    expect(adopted.media.id.endsWith(adopted.media.checksum!.slice(0, 8))).toBe(true)
    expect(adopted.media.duration).toBeCloseTo(extracted.durationSec, 5)
    expect(adopted.runtimePath).toBe(join(projectDir, 'media', `${adopted.media.id}.wav`))
    expect(existsSync(adopted.runtimePath)).toBe(true)
    expect(statSync(adopted.runtimePath).size).toBe(extracted.bytes)
    expect(protocol.resolveToken(adopted.token)).toBe(adopted.runtimePath)
    expect(adoptEvents.some((event) => event.phase === 'done')).toBe(true)

    const adoptedAgain = await service.adoptExtractedAudio(video.media, extracted)
    expect(adoptedAgain.reused).toBe(true)
    expect(adoptedAgain.media.id).toBe(adopted.media.id)
    expect(adoptedAgain.runtimePath).toBe(adopted.runtimePath)
  })

  it('copies managed visual media into saved project dir, resolves tokens/thumbnails, and skips linked media', async () => {
    const userData = join(tempRoot, 'svc-save')
    const protocol = new MediaProtocolRegistry()
    const service = new MediaLibraryService({
      userDataDir: userData,
      getProjectDir: () => null,
      protocol,
    })
    const videoImported = await service.importVisualMedia({
      filePath: clipPath,
      kindHint: 'video',
      generateThumbnail: true,
    })
    const imageImported = await service.importVisualMedia({
      filePath: imagePath,
      kindHint: 'image',
      generateThumbnail: true,
    })
    const linkedImported = await service.importVisualMedia({
      filePath: silentClipPath,
      kindHint: 'video',
      storagePolicy: 'linked',
    })
    const saveDir = join(tempRoot, 'savedProject')
    const saved = await service.saveProjectVisualMedia(saveDir, [
      {
        mediaId: videoImported.media.id,
        file: videoImported.media.file,
        kind: 'video',
        storage: 'managed',
        sourcePath: videoImported.runtimePath,
      },
      {
        mediaId: imageImported.media.id,
        file: imageImported.media.file,
        kind: 'image',
        storage: 'managed',
        sourcePath: imageImported.runtimePath,
      },
      {
        mediaId: linkedImported.media.id,
        file: linkedImported.media.file,
        kind: 'video',
        storage: 'linked',
        sourcePath: linkedImported.runtimePath,
      },
      {
        mediaId: 'missing_media',
        file: 'media/m_missing.mp4',
        kind: 'video',
        storage: 'managed',
        sourcePath: join(tempRoot, 'does-not-exist.mp4'),
      },
      {
        mediaId: 'bad_path',
        file: '../escape.mp4',
        kind: 'video',
        storage: 'managed',
        sourcePath: clipPath,
      },
    ])
    expect(saved.copied).toEqual([videoImported.media.id, imageImported.media.id])
    expect(saved.skipped).toEqual([linkedImported.media.id])
    expect(saved.missing).toEqual(['missing_media', 'bad_path'])
    const savedVideo = join(saveDir, 'media', `${videoImported.media.id}.mp4`)
    const savedImage = join(saveDir, 'media', `${imageImported.media.id}.png`)
    expect(existsSync(savedVideo)).toBe(true)
    expect(existsSync(savedImage)).toBe(true)
    expect(readFileSync(savedVideo).equals(readFileSync(clipPath))).toBe(true)
    expect(existsSync(join(saveDir, 'media', `${linkedImported.media.id}.mp4`))).toBe(false)

    // 再次保存同目录：已存在目标文件则跳过复制（不覆盖）
    const again = await service.saveProjectVisualMedia(saveDir, [
      {
        mediaId: videoImported.media.id,
        file: videoImported.media.file,
        kind: 'video',
        storage: 'managed',
        sourcePath: videoImported.runtimePath,
      },
    ])
    expect(again.copied).toEqual([])
    expect(again.skipped).toEqual([videoImported.media.id])

    // 加载：解析相对 media/ 路径、注册协议 token、复用缩略图缓存
    const resolved = await service.resolveProjectMedia(saveDir, [
      videoImported.media,
      imageImported.media,
      linkedImported.media,
    ])
    expect(resolved).toHaveLength(3)
    const videoEntry = resolved.find((entry) => entry.mediaId === videoImported.media.id)!
    expect(videoEntry.ok).toBe(true)
    expect(videoEntry.runtimePath).toBe(savedVideo)
    expect(protocol.resolveToken(videoEntry.token!)).toBe(savedVideo)
    expect(videoEntry.url).toBe(`mondo-media://media/${videoEntry.token}`)
    expect(videoEntry.thumbnailUrl).toMatch(/^mondo-media:\/\/media\//)
    const thumbToken = videoEntry.thumbnailUrl!.slice('mondo-media://media/'.length)
    expect(existsSync(protocol.resolveToken(thumbToken)!)).toBe(true)
    const imageEntry = resolved.find((entry) => entry.mediaId === imageImported.media.id)!
    expect(imageEntry.ok).toBe(true)
    expect(imageEntry.runtimePath).toBe(savedImage)
    const linkedEntry = resolved.find((entry) => entry.mediaId === linkedImported.media.id)!
    expect(linkedEntry.ok).toBe(true)
    expect(linkedEntry.runtimePath).toBe(linkedImported.runtimePath)

    // Save As 到新目录：旧目录不变；缺失文件解析为不可用
    const saveAsDir = join(tempRoot, 'savedProjectCopy')
    const copied = await service.saveProjectVisualMedia(saveAsDir, [
      {
        mediaId: videoImported.media.id,
        file: videoImported.media.file,
        kind: 'video',
        storage: 'managed',
        sourcePath: savedVideo,
      },
    ])
    expect(copied.copied).toEqual([videoImported.media.id])
    expect(existsSync(join(saveAsDir, 'media', `${videoImported.media.id}.mp4`))).toBe(true)
    expect(existsSync(savedVideo)).toBe(true)

    rmSync(savedImage)
    const missingResolved = await service.resolveProjectMedia(saveDir, [imageImported.media])
    expect(missingResolved[0]).toMatchObject({
      mediaId: imageImported.media.id,
      ok: false,
      error: '媒体文件缺失',
    })
  })

  it('reports media cache usage and clears selected buckets while releasing protocol tokens', async () => {
    const userData = join(tempRoot, 'svc-cache')
    const protocol = new MediaProtocolRegistry()
    const service = new MediaLibraryService({
      userDataDir: userData,
      getProjectDir: () => null,
      protocol,
    })
    const imported = await service.importVisualMedia({
      filePath: clipPath,
      kindHint: 'video',
      generateThumbnail: true,
    })
    const thumbPath = imported.thumbnail!.path
    const thumbToken = imported.thumbnail!.token
    expect(protocol.resolveToken(thumbToken)).toBe(thumbPath)
    const proxy = await service.generateProxy(imported.media, imported.runtimePath, {
      height: 540,
      crf: 32,
    })
    const extracted = await service.extractEmbeddedAudio(imported.media, imported.runtimePath)
    expect(existsSync(proxy.path)).toBe(true)
    expect(existsSync(extracted.path)).toBe(true)

    const before = await service.cacheStats()
    expect(before.thumbs.files).toBeGreaterThanOrEqual(1)
    expect(before.proxies.files).toBeGreaterThanOrEqual(1)
    expect(before.audioExtract.files).toBeGreaterThanOrEqual(1)
    expect(before.total.files).toBe(
      before.thumbs.files + before.proxies.files + before.audioExtract.files,
    )
    expect(before.total.bytes).toBeGreaterThan(0)

    const clearedThumbs = await service.clearCache(['thumbs'])
    expect(clearedThumbs.removedFiles).toBe(before.thumbs.files)
    expect(clearedThumbs.stats.thumbs.files).toBe(0)
    expect(clearedThumbs.stats.proxies.files).toBe(before.proxies.files)
    expect(clearedThumbs.stats.audioExtract.files).toBe(before.audioExtract.files)
    expect(existsSync(thumbPath)).toBe(false)
    expect(protocol.resolveToken(thumbToken)).toBeNull()
    expect(protocol.resolveToken(proxy.token)).toBe(proxy.path)
    expect(existsSync(imported.runtimePath)).toBe(true)

    const clearedAll = await service.clearCache(['thumbs', 'proxies', 'audioExtract'])
    expect(clearedAll.stats.total).toEqual({ files: 0, bytes: 0 })
    expect(existsSync(proxy.path)).toBe(false)
    expect(existsSync(extracted.path)).toBe(false)
    expect(existsSync(imported.runtimePath)).toBe(true)
  })

  it('prunes cache by oldest mtime and cleans stale staging files without touching recent media', async () => {
    const userData = join(tempRoot, 'svc-lru')
    const protocol = new MediaProtocolRegistry()
    const service = new MediaLibraryService({
      userDataDir: userData,
      getProjectDir: () => null,
      protocol,
      cacheLimitBytes: 2 * 1024 * 1024 * 1024,
    })
    const imported = await service.importVisualMedia({
      filePath: clipPath,
      kindHint: 'video',
      generateThumbnail: true,
    })
    const oldThumb = imported.thumbnail!.path
    const oldThumbToken = imported.thumbnail!.token
    const cached = await service.extractEmbeddedAudio(imported.media, imported.runtimePath)
    // 将缩略图 mtime 设为更旧，prune 到 1 字节时按最旧优先清理
    const past = new Date(Date.now() - 60_000)
    utimesSync(oldThumb, past, past)
    const pruned = await service.pruneCache(1)
    expect(pruned.removedFiles).toBeGreaterThanOrEqual(2)
    expect(pruned.stats.total).toEqual({ files: 0, bytes: 0 })
    expect(existsSync(oldThumb)).toBe(false)
    expect(protocol.resolveToken(oldThumbToken)).toBeNull()
    expect(existsSync(cached.path)).toBe(false)
    expect(existsSync(imported.runtimePath)).toBe(true)

    // 过期 staging 文件清理：老文件删除，新文件/工程媒体保留
    const staging = join(userData, 'media-staging')
    const staleFile = join(staging, 'stale-old.png')
    const staleTmp = join(staging, '.import-old.tmp')
    writeFileSync(staleFile, 'old')
    writeFileSync(staleTmp, 'tmp')
    const veryOld = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000)
    utimesSync(staleFile, veryOld, veryOld)
    utimesSync(staleTmp, veryOld, veryOld)
    const cleaned = await service.cleanupStaleFiles(7 * 24 * 60 * 60 * 1000)
    expect(cleaned.removedFiles).toBeGreaterThanOrEqual(2)
    expect(existsSync(staleFile)).toBe(false)
    expect(existsSync(staleTmp)).toBe(false)
    expect(existsSync(imported.runtimePath)).toBe(true)
  })
})
