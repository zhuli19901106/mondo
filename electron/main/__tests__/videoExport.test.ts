import { describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VideoExportManager } from '../videoExport'
import { probeMedia } from '../mediaToolchain'
import type { ExportFfmpegPlan } from '../../../src/video/exportContract'

function makePlan(
  width: number,
  height: number,
  frames: number,
  opts: { includeAudio?: boolean; fps?: number } = {},
): ExportFfmpegPlan {
  return {
    format: 'mp4',
    timing: { frameCount: frames },
    video: {
      width,
      height,
      fps: opts.fps ?? 10,
      preset: 'ultrafast',
      quality: { mode: 'crf', crf: 30 },
      pixelFormat: 'yuv420p',
    },
    audio: {
      mode: opts.includeAudio ? 'aac' : 'none',
      bitrateKbps: 128,
      sampleRate: 48000,
      channels: 2,
    },
    includeAudio: opts.includeAudio === true,
  }
}

function makeToneWav(seconds: number, sampleRate = 48000): Buffer {
  const frames = Math.round(seconds * sampleRate)
  const dataSize = frames * 2 * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(2, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 4, 28)
  buf.writeUInt16LE(4, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < frames; i += 1) {
    const v = Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.25 * 32767)
    buf.writeInt16LE(v, 44 + i * 4)
    buf.writeInt16LE(v, 46 + i * 4)
  }
  return buf
}

function solidFrame(width: number, height: number, rgba: [number, number, number, number]): Buffer {
  const buf = Buffer.alloc(width * height * 4)
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = rgba[0]
    buf[i + 1] = rgba[1]
    buf[i + 2] = rgba[2]
    buf[i + 3] = rgba[3]
  }
  return buf
}

describe('R2-A main video export manager (real ffmpeg)', () => {
  it('pipes rawvideo frames + offline WAV into a verified MP4 atomically', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mondo-export-test-'))
    try {
      const outputPath = join(dir, 'out.mp4')
      const manager = new VideoExportManager()
      const plan = makePlan(64, 36, 10, { includeAudio: true, fps: 20 })
      const audioWav = makeToneWav(0.5)
      await manager.start('job-ok', plan, {
        outputPath,
        audioWav: Buffer.from(audioWav),
      })
      const frame = solidFrame(64, 36, [255, 0, 0, 255])
      for (let i = 0; i < 10; i += 1) {
        await manager.pushFrame('job-ok', frame)
      }
      const finished = await manager.finish('job-ok')
      expect(finished.outputPath).toBe(outputPath)
      expect(existsSync(outputPath)).toBe(true)
      const probe = await probeMedia(outputPath, { kindHint: 'video' })
      expect(probe.kind).toBe('video')
      expect(probe.video?.width).toBe(64)
      expect(probe.video?.height).toBe(36)
      expect(probe.video?.videoCodec).toBe('h264')
      expect(probe.video?.hasAudio).toBe(true)
      expect(probe.video?.audioCodec).toBe('aac')
      expect(probe.durationSec).toBeGreaterThan(0.35)
      expect(probe.durationSec).toBeLessThan(0.65)
      expect(readdirSync(dir).filter((name) => name !== 'out.mp4')).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('cancels running job without touching existing output and cleans temporary files', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mondo-export-cancel-'))
    try {
      const outputPath = join(dir, 'existing.mp4')
      writeFileSync(outputPath, 'OLD')
      const manager = new VideoExportManager()
      const plan = makePlan(64, 36, 200, { fps: 30 })
      await manager.start('job-cancel', plan, { outputPath })
      const frame = solidFrame(64, 36, [0, 0, 255, 255])
      await manager.pushFrame('job-cancel', frame)
      const cancelled = await manager.cancel('job-cancel')
      expect(cancelled).toBe(true)
      expect(readFileSync(outputPath, 'utf8')).toBe('OLD')
      const leftovers = readdirSync(dir).filter((name) => name !== 'existing.mp4')
      expect(leftovers).toEqual([])
      await expect(manager.finish('job-cancel')).rejects.toMatchObject({
        code: 'EXPORT_JOB_MISSING',
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects bad frames / missing audio / invalid outputs and keeps the target untouched', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mondo-export-errors-'))
    try {
      const manager = new VideoExportManager()
      await expect(
        manager.start('bad-ext', makePlan(64, 36, 5), {
          outputPath: join(dir, 'x.avi'),
        }),
      ).rejects.toMatchObject({ code: 'EXPORT_BAD_OUTPUT' })
      await expect(
        manager.start('no-wav', makePlan(64, 36, 5, { includeAudio: true }), {
          outputPath: join(dir, 'a.mp4'),
        }),
      ).rejects.toMatchObject({ code: 'EXPORT_MISSING_AUDIO' })

      const outputPath = join(dir, 'target.mp4')
      await manager.start('bad-frame', makePlan(64, 36, 5), { outputPath })
      await expect(manager.pushFrame('bad-frame', Buffer.alloc(10))).rejects.toMatchObject({
        code: 'EXPORT_BAD_FRAME',
      })
      await expect(manager.finish('bad-frame')).rejects.toMatchObject({
        code: 'EXPORT_BAD_FRAME',
      })
      expect(existsSync(outputPath)).toBe(false)
      expect(readdirSync(dir)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
