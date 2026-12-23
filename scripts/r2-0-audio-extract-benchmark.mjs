// R2-0：视频内嵌音频→PCM WAV 提取原型基准（真实 ffmpeg/ffprobe，不接入产品 IPC）。
// 用法：node scripts/r2-0-audio-extract-benchmark.mjs [--seconds 10] [--freq 440] [--out file.json]

import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  probeMediaFile,
  runFfmpeg,
  videoToolPaths,
  writeSolidVideoFixture,
} from '../tests/e2e/helpers/video.mjs'

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue
    const key = argv[i].slice(2)
    const next = argv[i + 1]
    if (next && !next.startsWith('--')) {
      out[key] = next
      i++
    } else {
      out[key] = true
    }
  }
  return out
}

function readWavPcm16(filePath) {
  const buf = readFileSync(filePath)
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('WAV 头无效')
  }
  let offset = 12
  let fmt = null
  let data = null
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4)
    const size = buf.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bitsPerSample: buf.readUInt16LE(body + 14),
      }
    } else if (id === 'data') {
      data = buf.subarray(body, Math.min(buf.length, body + size))
    }
    offset = body + size + (size % 2)
  }
  if (!fmt || !data) throw new Error('WAV 缺少 fmt/data 块')
  const frameBytes = (fmt.bitsPerSample / 8) * fmt.channels
  const frames = Math.floor(data.length / frameBytes)
  return { fmt, data, frames }
}

function analyzeTone(wav) {
  const { fmt, data, frames } = wav
  const bytesPerSample = fmt.bitsPerSample / 8
  const channelStride = bytesPerSample * fmt.channels
  let sumSq = 0
  let peak = 0
  let crossings = 0
  let prev = 0
  let firstCrossAt = -1
  let lastCrossAt = -1
  for (let i = 0; i < frames; i++) {
    const sample = data.readInt16LE(i * channelStride) / 32768
    sumSq += sample * sample
    peak = Math.max(peak, Math.abs(sample))
    if (i > 0 && prev <= 0 && sample > 0) {
      crossings += 1
      if (firstCrossAt < 0) firstCrossAt = i
      lastCrossAt = i
    }
    prev = sample
  }
  const durationSec = frames / fmt.sampleRate
  const freqHz =
    crossings > 1 && lastCrossAt > firstCrossAt
      ? ((crossings - 1) * fmt.sampleRate) / (lastCrossAt - firstCrossAt)
      : 0
  return {
    sampleRate: fmt.sampleRate,
    channels: fmt.channels,
    bitsPerSample: fmt.bitsPerSample,
    frames,
    durationSec: Number(durationSec.toFixed(6)),
    rms: Number(Math.sqrt(sumSq / Math.max(1, frames)).toFixed(5)),
    peak: Number(peak.toFixed(5)),
    estimatedToneHz: Number(freqHz.toFixed(2)),
    positiveCrossings: crossings,
  }
}

function extractWithTiming(inputPath, outputPath) {
  const { ffmpeg } = videoToolPaths()
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    inputPath,
    '-vn',
    '-map',
    '0:a:0?',
    '-acodec',
    'pcm_s16le',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-f',
    'wav',
    outputPath,
  ]
  const startedAt = Date.now()
  const res = spawnSync(ffmpeg, args, {
    windowsHide: true,
    timeout: 180_000,
    encoding: 'utf8',
  })
  const elapsedMs = Date.now() - startedAt
  if (res.error) throw res.error
  if (res.status !== 0) throw new Error(`audio extract failed (${res.status}): ${String(res.stderr).slice(-1000)}`)
  return elapsedMs
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const seconds = Number(args.seconds ?? 10)
  const freq = Number(args.freq ?? 440)
  const tempDir = mkdtempSync(join(tmpdir(), 'mondo-r2-audio-extract-'))
  try {
    const videoPath = join(tempDir, 'source-1080p30-audio.mp4')
    const wavPath = join(tempDir, 'extracted-48k-stereo.wav')
    const generateStart = Date.now()
    writeSolidVideoFixture(videoPath, {
      width: 1920,
      height: 1080,
      fps: 30,
      seconds,
      color: 'green',
      audioFreq: freq,
      audioSampleRate: 48000,
      audioAmplitude: 0.2,
    })
    const generateMs = Date.now() - generateStart

    const probeStart = Date.now()
    const videoProbe = probeMediaFile(videoPath)
    const probeMs = Date.now() - probeStart
    const videoStream = (videoProbe.streams ?? []).find((s) => s.codec_type === 'video')
    const audioStream = (videoProbe.streams ?? []).find((s) => s.codec_type === 'audio')
    if (!audioStream) throw new Error('样片没有音轨，无法验证提取')

    const extractMs = extractWithTiming(videoPath, wavPath)
    const wavProbe = probeMediaFile(wavPath)
    const wavStream = (wavProbe.streams ?? []).find((s) => s.codec_type === 'audio')
    const wav = readWavPcm16(wavPath)
    const analysis = analyzeTone(wav)
    const wavBytes = statSync(wavPath).size
    const result = {
      kind: 'video-embedded-audio-extract-probe',
      timestamp: new Date().toISOString(),
      tool: videoToolPaths(),
      input: {
        width: videoStream?.width,
        height: videoStream?.height,
        fps: videoStream?.avg_frame_rate,
        durationSec: Number(Number(videoProbe.format?.duration ?? 0).toFixed(3)),
        audioCodec: audioStream.codec_name,
        audioSampleRate: Number(audioStream.sample_rate),
        audioChannels: audioStream.channels,
        sourceFreqHz: freq,
      },
      timing: {
        generateMs: generateMs,
        probeMs,
        extractWallMs: extractMs,
        realtimeFactor: Number((extractMs / 1000 / seconds).toFixed(3)),
      },
      output: {
        container: wavProbe.format?.format_name,
        codec: wavStream?.codec_name,
        bytes: wavBytes,
        ...analysis,
        deltaHz: Number((analysis.estimatedToneHz - freq).toFixed(2)),
      },
    }
    if (args.out) {
      const outPath = resolve(String(args.out))
      writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`)
    }
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    if (Math.abs(analysis.estimatedToneHz - freq) > 5) {
      throw new Error(`提取音频主频偏差过大：${analysis.estimatedToneHz}Hz`)
    }
    if (Math.abs(analysis.durationSec - seconds) > 0.15) {
      throw new Error(`提取音频时长偏差过大：${analysis.durationSec}s`)
    }
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
