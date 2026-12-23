// R2-0：视频/图片测试夹具与 ffprobe/抽帧断言 helper（真实 ffmpeg/ffprobe，不依赖临时脚本产物）。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, extname } from 'node:path'

const require = createRequire(import.meta.url)

function firstExisting(candidates) {
  return candidates.find((candidate) => typeof candidate === 'string' && candidate && existsSync(candidate))
}

export function videoToolPaths() {
  if (process.env.MONDO_FFMPEG_BIN && process.env.MONDO_FFPROBE_BIN) {
    return { ffmpeg: process.env.MONDO_FFMPEG_BIN, ffprobe: process.env.MONDO_FFPROBE_BIN, source: 'env' }
  }
  const resourcesPath = process.resourcesPath
  if (resourcesPath) {
    const ffmpeg = firstExisting([
      process.env.MONDO_FFMPEG_BIN,
      `${resourcesPath}/media-tools/win32-x64/ffmpeg.exe`,
    ])
    const ffprobe = firstExisting([
      process.env.MONDO_FFPROBE_BIN,
      `${resourcesPath}/media-tools/win32-x64/ffprobe.exe`,
    ])
    if (ffmpeg && ffprobe) return { ffmpeg, ffprobe, source: 'resources' }
  }
  let ffmpeg = process.env.MONDO_FFMPEG_BIN
  let ffprobe = process.env.MONDO_FFPROBE_BIN
  try {
    if (!ffmpeg) ffmpeg = require('@ffmpeg-installer/ffmpeg').path
  } catch {
    /* fallback below */
  }
  try {
    if (!ffprobe) ffprobe = require('@ffprobe-installer/ffprobe').path
  } catch {
    /* fallback below */
  }
  if (!ffmpeg || !ffprobe || !existsSync(ffmpeg) || !existsSync(ffprobe)) {
    throw new Error('测试视频工具链缺失：请安装 @ffmpeg-installer/ffmpeg 与 @ffprobe-installer/ffprobe')
  }
  return { ffmpeg, ffprobe, source: 'node_modules' }
}

export function runFfmpeg(args, options = {}) {
  const { ffmpeg } = videoToolPaths()
  const result = spawnSync(ffmpeg, args, {
    encoding: null,
    windowsHide: true,
    timeout: options.timeoutMs ?? 180_000,
    maxBuffer: options.maxBuffer ?? 128 * 1024 * 1024,
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    const stderr = Buffer.isBuffer(result.stderr) ? result.stderr.toString('utf8') : String(result.stderr ?? '')
    throw new Error(`ffmpeg exited ${result.status}: ${stderr.slice(-1200)}`)
  }
  return result
}

export function probeMediaFile(filePath) {
  const { ffprobe } = videoToolPaths()
  const result = spawnSync(
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { encoding: 'utf8', windowsHide: true, timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
  )
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`ffprobe exited ${result.status}: ${(result.stderr ?? '').slice(-1000)}`)
  }
  return JSON.parse(result.stdout)
}

function removeExisting(path) {
  try {
    rmSync(path, { force: true })
  } catch {
    /* ignore */
  }
}

export function writeSolidVideoFixture(
  path,
  {
    width = 320,
    height = 180,
    fps = 10,
    seconds = 1,
    color = 'red',
    audioFreq = null,
    audioSampleRate = 48000,
    audioAmplitude = 0.25,
    videoCodec = 'libx264',
    pixelFormat = 'yuv420p',
    extraArgs = [],
  } = {},
) {
  mkdirSync(dirname(path), { recursive: true })
  removeExisting(path)
  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=${width}x${height}:r=${fps}:d=${seconds}`,
  ]
  if (audioFreq) {
    args.push(
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=${audioFreq}:sample_rate=${audioSampleRate}:duration=${seconds}`,
      '-af',
      `volume=${audioAmplitude}`,
      '-c:a',
      'aac',
      '-b:a',
      '128k',
    )
  } else {
    args.push('-an')
  }
  args.push(
    '-c:v',
    videoCodec,
    '-pix_fmt',
    pixelFormat,
    '-preset',
    'ultrafast',
    '-r',
    String(fps),
    ...extraArgs,
    '-movflags',
    '+faststart',
    path,
  )
  runFfmpeg(args)
  return path
}

export function writeImageFixture(
  path,
  { width = 160, height = 90, color = 'yellow', formatArgs = [] } = {},
) {
  mkdirSync(dirname(path), { recursive: true })
  removeExisting(path)
  runFfmpeg([
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=${width}x${height}:d=1`,
    '-frames:v',
    '1',
    ...formatArgs,
    path,
  ])
  return path
}

/** 用 ffmpeg 解码指定时间的一帧为 RGBA（目标尺寸），用于像素/颜色断言。 */
export function extractFrameRgba(filePath, atSec, { width = 64, height = 36 } = {}) {
  const result = runFfmpeg(
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      filePath,
      '-ss',
      String(atSec),
      '-frames:v',
      '1',
      '-vf',
      `scale=${width}:${height}`,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      'pipe:1',
    ],
    { maxBuffer: Math.max(8 * 1024 * 1024, width * height * 4 + 1024 * 1024) },
  )
  const buffer = result.stdout
  if (!Buffer.isBuffer(buffer) || buffer.length < width * height * 4) {
    throw new Error(`抽帧数据不足：${buffer?.length ?? 0} bytes`)
  }
  return {
    width,
    height,
    buffer,
    pixel(x, y) {
      const offset = (Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))) * 4
      return [buffer[offset], buffer[offset + 1], buffer[offset + 2], buffer[offset + 3]]
    },
    averageRgb() {
      let r = 0
      let g = 0
      let b = 0
      let count = 0
      for (let i = 0; i < width * height * 4; i += 4) {
        r += buffer[i]
        g += buffer[i + 1]
        b += buffer[i + 2]
        count += 1
      }
      return [r / count, g / count, b / count]
    },
  }
}

export function dominantColorName(rgb) {
  const [r, g, b] = rgb
  if (r > 170 && g < 90 && b < 90) return 'red'
  if (r < 90 && g > 140 && b < 110) return 'green'
  if (r < 90 && g < 90 && b > 160) return 'blue'
  if (r > 170 && g > 170 && b < 100) return 'yellow'
  if (r > 170 && g > 170 && b > 170) return 'white'
  if (r < 70 && g < 70 && b < 70) return 'black'
  if (r > 170 && g > 100 && g < 180 && b < 90) return 'orange'
  return 'other'
}

export function sourceHasExtension(path, exts) {
  return exts.includes(extname(path).toLowerCase())
}
