// R2-0：媒体探测元数据模型与 ffprobe JSON 归一化纯函数。
// 对应第 1 大块设计 §3.2 / §4.1；后续 schema v12 复用这些类型/解析结果。

export type MediaKind = 'audio' | 'video' | 'image'

export interface VideoMediaInfo {
  width: number
  height: number
  rotation?: 0 | 90 | 180 | 270
  pixelAspectRatio?: number
  frameRate?: number
  variableFrameRate?: boolean
  container?: string
  videoCodec?: string
  audioCodec?: string
  hasAudio: boolean
  durationSec: number
  bitDepth?: number
  colorPrimaries?: string
  colorTransfer?: string
  colorMatrix?: string
}

export interface ImageMediaInfo {
  width: number
  height: number
  format?: string
  hasAlpha?: boolean
}

export interface MediaProbeInfo {
  kind: MediaKind
  durationSec: number
  name?: string
  container?: string
  sampleRate: number
  channels: number
  bitDepth?: number
  video?: VideoMediaInfo
  image?: ImageMediaInfo
}

interface FfprobeStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  pix_fmt?: string
  sample_rate?: string | number
  channels?: number
  bits_per_sample?: number
  bits_per_raw_sample?: string
  duration?: string
  r_frame_rate?: string
  avg_frame_rate?: string
  bit_rate?: string
  color_space?: string
  color_transfer?: string
  color_primaries?: string
  tags?: Record<string, unknown>
  side_data_list?: Array<Record<string, unknown>>
  disposition?: Record<string, unknown>
}

interface FfprobeFormat {
  filename?: string
  format_name?: string
  duration?: string
  size?: string
  bit_rate?: string
}

export interface FfprobeJson {
  streams?: FfprobeStream[]
  format?: FfprobeFormat
}

function finitePositive(value: unknown): number | undefined {
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(num) && num > 0 ? num : undefined
}

function parseFraction(value: unknown): number | undefined {
  if (typeof value === 'number') return finitePositive(value)
  if (typeof value !== 'string' || !value.trim()) return undefined
  const match = /^(\d+)\s*\/\s*(\d+)$/.exec(value.trim())
  if (match) {
    const num = Number(match[1])
    const den = Number(match[2])
    if (num > 0 && den > 0) return num / den
    return undefined
  }
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function normalizeRotation(stream: FfprobeStream): 0 | 90 | 180 | 270 | undefined {
  const rawTags = stream.tags && typeof stream.tags === 'object' ? stream.tags.rotate : undefined
  let raw = rawTags
  if (raw === undefined && Array.isArray(stream.side_data_list)) {
    const rotationSideData = stream.side_data_list.find((item) =>
      Object.prototype.hasOwnProperty.call(item, 'rotation'),
    )
    raw = rotationSideData?.rotation
  }
  if (raw === undefined || raw === null || raw === '') return undefined
  const num = Number(raw)
  if (!Number.isFinite(num)) return undefined
  const normalized = ((Math.round(num / 90) * 90) % 360 + 360) % 360
  if (normalized === 90 || normalized === 180 || normalized === 270) {
    return normalized
  }
  return 0
}

function parseBitDepth(stream: FfprobeStream): number | undefined {
  const bits = finitePositive(stream.bits_per_sample) ?? finitePositive(stream.bits_per_raw_sample)
  if (bits) return Math.round(bits)
  const fmt = (stream.pix_fmt ?? '').toLowerCase()
  if (fmt.includes('16')) return 16
  if (fmt.includes('12')) return 12
  if (fmt.includes('10')) return 10
  if (fmt.includes('8') || /^(yuv|rgb|bgr|gray|gbr|pal|nv|uyv|yuy)/.test(fmt)) return 8
  return undefined
}

function isImageStream(stream: FfprobeStream, formatName: string, fileName: string): boolean {
  const codec = (stream.codec_name ?? '').toLowerCase()
  const container = formatName.toLowerCase()
  if (container.includes('image2')) return true
  if (['png', 'mjpeg', 'jpeg', 'bmp', 'webp', 'tiff', 'gif'].includes(codec)) return true
  return /\.(png|jpe?g|webp|bmp|tiff?|gif)$/i.test(fileName)
}

export function parseFfprobeJson(
  raw: unknown,
  options: { fileName?: string; kindHint?: MediaKind } = {},
): MediaProbeInfo {
  const json = (raw && typeof raw === 'object' ? raw : {}) as FfprobeJson
  const streams = Array.isArray(json.streams) ? json.streams : []
  const format = json.format && typeof json.format === 'object' ? json.format : {}
  const container = typeof format.format_name === 'string' ? format.format_name : undefined
  const fileName = options.fileName ?? format.filename ?? container ?? 'media'
  const formatDuration = finitePositive(format.duration)

  const videoStream = streams.find((s) => s.codec_type === 'video')
  const audioStream = streams.find((s) => s.codec_type === 'audio')
  if (!videoStream && !audioStream) {
    throw new Error('媒体文件不包含可识别的视频或音频流')
  }

  const isImage =
    options.kindHint === 'image' ||
    (!!videoStream &&
      options.kindHint !== 'video' &&
      isImageStream(videoStream, container ?? '', fileName))

  if (isImage && videoStream) {
    const width = finitePositive(videoStream.width)
    const height = finitePositive(videoStream.height)
    if (!width || !height) throw new Error('图片尺寸无效，无法解析')
    return {
      kind: 'image',
      durationSec: 0,
      name: fileName,
      container,
      sampleRate: 0,
      channels: 0,
      image: {
        width: Math.round(width),
        height: Math.round(height),
        format: videoStream.codec_name ?? container,
        hasAlpha:
          typeof videoStream.pix_fmt === 'string' &&
          /(a|rgba|bgra|yuva|pal8)/i.test(videoStream.pix_fmt),
      },
    }
  }

  if (videoStream) {
    const width = finitePositive(videoStream.width)
    const height = finitePositive(videoStream.height)
    if (!width || !height) throw new Error('视频尺寸无效，无法解析')
    const avg = parseFraction(videoStream.avg_frame_rate)
    const r = parseFraction(videoStream.r_frame_rate)
    const frameRate = avg ?? r
    const durationSec =
      finitePositive(videoStream.duration) ?? formatDuration ?? finitePositive(audioStream?.duration) ?? 0
    const sampleRate = finitePositive(audioStream?.sample_rate) ?? 0
    const channels = Math.round(finitePositive(audioStream?.channels) ?? 0)
    const rotation = normalizeRotation(videoStream)
    const variableFrameRate =
      avg !== undefined && r !== undefined && Math.abs(avg - r) > Math.max(0.01, r * 0.01)
    const video: VideoMediaInfo = {
      width: Math.round(width),
      height: Math.round(height),
      ...(rotation !== undefined ? { rotation } : {}),
      pixelAspectRatio: finitePositive((videoStream as { sample_aspect_ratio?: string }).sample_aspect_ratio),
      ...(frameRate !== undefined ? { frameRate } : {}),
      ...(variableFrameRate ? { variableFrameRate: true } : {}),
      container,
      videoCodec: videoStream.codec_name,
      ...(audioStream?.codec_name ? { audioCodec: audioStream.codec_name } : {}),
      hasAudio: Boolean(audioStream),
      durationSec,
      bitDepth: parseBitDepth(videoStream),
      colorPrimaries: videoStream.color_primaries,
      colorTransfer: videoStream.color_transfer,
      colorMatrix: videoStream.color_space,
    }
    return {
      kind: 'video',
      durationSec,
      name: fileName,
      container,
      sampleRate,
      channels,
      bitDepth: video.bitDepth,
      video,
    }
  }

  const sampleRate = finitePositive(audioStream?.sample_rate) ?? 0
  const channels = Math.round(finitePositive(audioStream?.channels) ?? 0)
  if (audioStream && (sampleRate <= 0 || channels <= 0)) {
    throw new Error('音频流缺少采样率或声道信息')
  }
  const durationSec =
    finitePositive(audioStream?.duration) ?? formatDuration ?? 0
  return {
    kind: 'audio',
    durationSec,
    name: fileName,
    container,
    sampleRate,
    channels,
    bitDepth: parseBitDepth(audioStream ?? {}),
  }
}

export function formatMediaProbeSummary(probe: MediaProbeInfo): string {
  if (probe.kind === 'video' && probe.video) {
    const codecs = [probe.video.videoCodec, probe.video.audioCodec].filter(Boolean).join('+')
    return `${probe.video.width}x${probe.video.height} ${probe.video.frameRate?.toFixed(2) ?? '?'}fps ${probe.durationSec.toFixed(2)}s${codecs ? ` ${codecs}` : ''}`
  }
  if (probe.kind === 'image' && probe.image) {
    return `${probe.image.width}x${probe.image.height} ${probe.image.format ?? 'image'}`
  }
  return `${probe.sampleRate}Hz ${probe.channels}ch ${probe.durationSec.toFixed(2)}s`
}
