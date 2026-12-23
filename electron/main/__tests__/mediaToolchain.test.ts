import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MediaToolError,
  extractAudioToWav,
  extractThumbnail,
  getMediaToolVersions,
  probeMedia,
  resolveMediaToolPaths,
  runMediaProcess,
} from '../mediaToolchain'

let tempDir = ''

function runFfmpeg(args: string[]): void {
  const { ffmpeg } = resolveMediaToolPaths()
  const result = spawnSync(ffmpeg, args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`ffmpeg generate fixture failed: ${result.stderr}`)
}

describe('R2-0 media toolchain (real ffmpeg/ffprobe)', () => {
  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mondo-r2-toolchain-'))
  })

  afterAll(() => {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true })
  })

  it('resolves tool paths and versions', async () => {
    const paths = resolveMediaToolPaths()
    expect(existsSync(paths.ffmpeg)).toBe(true)
    expect(existsSync(paths.ffprobe)).toBe(true)
    const versions = await getMediaToolVersions()
    expect(versions.map((v) => v.name)).toEqual(['ffmpeg', 'ffprobe'])
    for (const version of versions) {
      expect(version.version.length).toBeGreaterThan(3)
      expect(version.path).toContain(version.name)
    }
  })

  it('probes generated video/audio/image and rejects broken/unsupported input', async () => {
    mkdirSync(tempDir, { recursive: true })
    const video = join(tempDir, 'tone-video.mp4')
    runFfmpeg([
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=red:s=160x90:r=10:d=1',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000:duration=1',
      '-af',
      'volume=0.25',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      video,
    ])
    const videoProbe = await probeMedia(video)
    expect(videoProbe.kind).toBe('video')
    expect(videoProbe.video).toMatchObject({
      width: 160,
      height: 90,
      frameRate: 10,
      hasAudio: true,
      videoCodec: 'h264',
      audioCodec: 'aac',
    })
    expect(videoProbe.durationSec).toBeGreaterThan(0.8)
    expect(videoProbe.durationSec).toBeLessThan(1.2)
    expect(videoProbe.sampleRate).toBe(48000)
    expect(videoProbe.channels).toBe(1)

    const image = join(tempDir, 'yellow.png')
    runFfmpeg([
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=yellow:s=64x48:d=1',
      '-frames:v',
      '1',
      image,
    ])
    const imageProbe = await probeMedia(image)
    expect(imageProbe.kind).toBe('image')
    expect(imageProbe.image).toMatchObject({ width: 64, height: 48, format: 'png' })

    const wav = join(tempDir, 'tone.wav')
    await extractAudioToWav(video, { outputPath: wav })
    const wavProbe = await probeMedia(wav)
    expect(wavProbe.kind).toBe('audio')
    expect(wavProbe).toMatchObject({ sampleRate: 48000, channels: 2, bitDepth: 16 })
    expect(wavProbe.durationSec).toBeGreaterThan(0.8)
    expect(wavProbe.durationSec).toBeLessThan(1.2)

    const bad = join(tempDir, 'broken.mp4')
    writeFileSync(bad, 'not a video file')
    await expect(probeMedia(bad)).rejects.toBeInstanceOf(MediaToolError)
    await expect(probeMedia(join(tempDir, 'missing.mp4'))).rejects.toMatchObject({
      code: 'MEDIA_NOT_FOUND',
    })
  })

  it('extracts PCM stereo WAV and thumbnail atomically, cancels/timeout safely', async () => {
    const video = join(tempDir, 'tone-video.mp4')
    const imagePath = join(tempDir, 'yellow.png')
    const outWav = join(tempDir, 'nested', 'extracted.wav')
    const result = await extractAudioToWav(video, {
      outputPath: outWav,
      sampleRate: 48000,
      channels: 2,
    })
    expect(result).toMatchObject({ outputPath: outWav, sampleRate: 48000, channels: 2 })
    const buf = readFileSync(outWav)
    expect(buf.toString('ascii', 0, 4)).toBe('RIFF')
    expect(buf.readUInt16LE(22)).toBe(2)
    expect(buf.readUInt32LE(24)).toBe(48000)
    expect(buf.readUInt16LE(34)).toBe(16)

    // 无音轨图片提取音频应返回可读错误且不留下临时文件
    const noAudio = join(tempDir, 'no-audio.wav')
    await expect(extractAudioToWav(imagePath, { outputPath: noAudio })).rejects.toBeInstanceOf(
      MediaToolError,
    )
    expect(existsSync(noAudio)).toBe(false)
    expect(existsSync(`${noAudio}.tmp.wav`)).toBe(false)

    const thumb = join(tempDir, 'thumbs', 'video.png')
    await extractThumbnail(video, { outputPath: thumb, atSec: 0.1, maxWidth: 80 })
    expect(existsSync(thumb)).toBe(true)
    const thumbProbe = await probeMedia(thumb)
    expect(thumbProbe.kind).toBe('image')
    expect(thumbProbe.image?.width).toBe(80)

    const controller = new AbortController()
    controller.abort()
    await expect(
      runMediaProcess(resolveMediaToolPaths().ffprobe, ['-version'], { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('handles Chinese/space paths and aborts a running ffmpeg process', async () => {
    const video = join(tempDir, 'tone-video.mp4')
    const cnDir = join(tempDir, '中文 目录', '含 空格')
    mkdirSync(cnDir, { recursive: true })
    const cnVideo = join(cnDir, '测试 视频.mp4')
    copyFileSync(video, cnVideo)
    const cnProbe = await probeMedia(cnVideo)
    expect(cnProbe.kind).toBe('video')
    expect(cnProbe.durationSec).toBeGreaterThan(0.8)

    const cnWav = join(cnDir, '提取 音频.wav')
    await extractAudioToWav(cnVideo, { outputPath: cnWav })
    expect(existsSync(cnWav)).toBe(true)
    const wav = readFileSync(cnWav)
    expect(wav.toString('ascii', 0, 4)).toBe('RIFF')

    // 运行中的长任务在 AbortSignal 触发后及时结束，不能等待进程自然跑完
    const { ffmpeg } = resolveMediaToolPaths()
    const abortController = new AbortController()
    const startedAt = Date.now()
    const running = runMediaProcess(
      ffmpeg,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-re',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=32x32:r=10:d=30',
        '-f',
        'null',
        '-',
      ],
      { signal: abortController.signal, timeoutMs: 20_000 },
    )
    setTimeout(() => abortController.abort(), 150)
    await expect(running).rejects.toMatchObject({ name: 'AbortError' })
    expect(Date.now() - startedAt).toBeLessThan(5_000)

    // 超时返回结构化可读错误
    await expect(
      runMediaProcess(
        ffmpeg,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-re',
          '-f',
          'lavfi',
          '-i',
          'color=c=blue:s=32x32:r=10:d=30',
          '-f',
          'null',
          '-',
        ],
        { timeoutMs: 200 },
      ),
    ).rejects.toMatchObject({ code: 'MEDIA_TIMEOUT' })
  })
})
