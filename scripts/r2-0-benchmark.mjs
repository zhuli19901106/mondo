// R2-0：FFmpeg rawvideo 帧管线导出基准（真实本机 ffmpeg/ffprobe）。
// 用法：node scripts/r2-0-benchmark.mjs [--frames 300] [--width 1920] [--height 1080] [--fps 30] [--preset medium] [--out file.json]

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  extractFrameRgba,
  probeMediaFile,
  runFfmpeg,
  videoToolPaths,
} from '../tests/e2e/helpers/video.mjs'

function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (!key.startsWith('--')) continue
    const name = key.slice(2)
    const next = argv[i + 1]
    if (next && !next.startsWith('--')) {
      args[name] = next
      i++
    } else {
      args[name] = true
    }
  }
  return args
}

function writeToneWavStereo(filePath, { freq = 440, seconds = 10, sampleRate = 48000 } = {}) {
  const frames = Math.round(seconds * sampleRate)
  const channels = 2
  const dataSize = frames * channels * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(channels, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * channels * 2, 28)
  buf.writeUInt16LE(channels * 2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < frames; i++) {
    const sample = Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.25
    const v = Math.round(sample * 32767)
    buf.writeInt16LE(v, 44 + i * 4)
    buf.writeInt16LE(v, 46 + i * 4)
  }
  writeFileSync(filePath, buf)
}

function prepareCompositeFrames(width, height, frameCount) {
  const size = width * height * 4
  const base = Buffer.alloc(size)
  const base32 = new Uint32Array(base.buffer, base.byteOffset, width * height)
  // RGBA little-endian: R=20, G=30, B=60, A=255
  base32.fill(0xff3c1e14)
  const frame = Buffer.alloc(size)
  const blockW = Math.max(24, Math.round(width * 0.14))
  const blockH = Math.max(16, Math.round(height * 0.16))
  const blockY = Math.round(height * 0.24)
  return (index) => {
    base.copy(frame)
    const x = Math.round((width - blockW) * ((index % frameCount) / Math.max(1, frameCount - 1)))
    for (let y = blockY; y < Math.min(height, blockY + blockH); y++) {
      const rowStart = (y * width + x) * 4
      for (let px = 0; px < blockW; px++) {
        const p = rowStart + px * 4
        frame[p] = 245
        frame[p + 1] = 240
        frame[p + 2] = 230
        frame[p + 3] = 255
      }
    }
    return frame
  }
}

function writeChunk(stream, chunk) {
  return new Promise((resolveWrite, rejectWrite) => {
    const onError = (err) => {
      stream.off('drain', onDrain)
      rejectWrite(err)
    }
    const onDrain = () => {
      stream.off('error', onError)
      resolveWrite()
    }
    stream.once('error', onError)
    if (stream.write(chunk)) {
      stream.off('error', onError)
      resolveWrite()
    } else {
      stream.once('drain', onDrain)
    }
  })
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const width = Number(args.width ?? 1920)
  const height = Number(args.height ?? 1080)
  const fps = Number(args.fps ?? 30)
  const frameCount = Number(args.frames ?? 300)
  const preset = String(args.preset ?? 'medium')
  const crf = Number(args.crf ?? 18)
  const seconds = frameCount / fps
  const zlib = videoToolPaths()
  const tempDir = mkdtempSync(join(tmpdir(), 'mondo-r2-0-bench-'))
  const audioPath = join(tempDir, 'audio-440.wav')
  const outputPath = join(tempDir, 'benchmark.mp4')
  try {
    writeToneWavStereo(audioPath, { seconds, sampleRate: 48000, freq: 440 })
    const frameFactory = prepareCompositeFrames(width, height, frameCount)
    const argsFfmpeg = [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${width}x${height}`,
      '-r',
      String(fps),
      '-i',
      'pipe:0',
      '-i',
      audioPath,
      '-c:v',
      'libx264',
      '-preset',
      preset,
      '-crf',
      String(crf),
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(fps),
      '-frames:v',
      String(frameCount),
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-movflags',
      '+faststart',
      outputPath,
    ]
    const startedAt = Date.now()
    const cpuStart = process.cpuUsage()
    const child = spawn(zlib.ffmpeg, argsFfmpeg, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 16_000) stderr += chunk.toString('utf8')
    })
    const exitPromise = new Promise((resolveExit, rejectExit) => {
      child.once('error', rejectExit)
      child.once('close', (code) => {
        if (code === 0) resolveExit()
        else rejectExit(new Error(`ffmpeg benchmark exited ${code}: ${stderr.slice(-1500)}`))
      })
    })
    for (let i = 0; i < frameCount; i++) {
      const frame = frameFactory(i)
      await writeChunk(child.stdin, frame)
    }
    child.stdin.end()
    await exitPromise
    const elapsedMs = Date.now() - startedAt
    const cpu = process.cpuUsage(cpuStart)
    const fileBytes = statSync(outputPath).size
    const probeStart = Date.now()
    const probe = probeMediaFile(outputPath)
    const probeMs = Date.now() - probeStart
    const sample = extractFrameRgba(outputPath, Math.min(0.5, Math.max(0, seconds / 2)), {
      width: 192,
      height: 108,
    })
    const avg = sample.averageRgb()
    const format = probe.format ?? {}
    const videoStream = (probe.streams ?? []).find((s) => s.codec_type === 'video')
    const audioStream = (probe.streams ?? []).find((s) => s.codec_type === 'audio')
    const result = {
      kind: 'ffmpeg-frame-pipe',
      timestamp: new Date().toISOString(),
      node: process.version,
      platform: process.platform,
      tool: {
        ffmpeg: zlib.ffmpeg,
        ffprobe: zlib.ffprobe,
        source: zlib.source,
      },
      benchmark: {
        width,
        height,
        fps,
        frameCount,
        seconds,
        preset,
        crf,
        audio: { codec: 'aac', bitrateKbps: 192, sampleRate: 48000, channels: 2 },
      },
      timing: {
        exportWallMs: elapsedMs,
        realtimeFactor: Number((elapsedMs / 1000 / seconds).toFixed(3)),
        fpsWritten: Number((frameCount / (elapsedMs / 1000)).toFixed(2)),
        nodeCpuMs: Number(((cpu.user + cpu.system) / 1000).toFixed(1)),
        probeMs,
      },
      output: {
        bytes: fileBytes,
        sizeMB: Number((fileBytes / 1024 / 1024).toFixed(2)),
        container: format.format_name,
        durationSec: Number(Number(format.duration ?? 0).toFixed(3)),
        video: {
          codec: videoStream?.codec_name,
          width: videoStream?.width,
          height: videoStream?.height,
          fps: videoStream?.avg_frame_rate,
          pixFmt: videoStream?.pix_fmt,
          nbFrames: videoStream?.nb_frames,
        },
        audio: {
          codec: audioStream?.codec_name,
          sampleRate: Number(audioStream?.sample_rate),
          channels: audioStream?.channels,
        },
        midFrameAverageRgb: avg.map((v) => Math.round(v)),
      },
    }
    if (args.out) {
      const outPath = resolve(String(args.out))
      mkdirSync(resolve(outPath, '..'), { recursive: true })
      writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`)
    }
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } finally {
    if (args['keep-temp']) {
      process.stdout.write(`tempDir=${tempDir}\n`)
    } else {
      try {
        rmSync(tempDir, { recursive: true, force: true })
      } catch {
        /* ignore cleanup error */
      }
    }
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
