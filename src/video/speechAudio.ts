// R2-C3：ASR 音频准备纯函数/渲染端桥接（从视频内嵌音频或音频片段取 WAV，不修改工程）
import type { Project } from '../audio/Clip'
import { isAudioClip } from '../audio/Clip'
import { getAudioEngine } from '../audio/AudioEngine'
import { encodeWavFromBuffer } from '../audio/wavEncoder'
import { averageSpeedOfClip } from './speedCurve'

export interface SpeechAudioSourceOption {
  key: string
  kind: 'video' | 'audio'
  clipId: string
  name: string
  durationSec: number
  startOffsetSec: number
  hasEmbeddedAudio?: boolean
}

export interface PreparedSpeechAudio {
  wav: ArrayBuffer
  durationSec: number
  sampleRate: number
  channels: number
  fileName: string
  sourceKind: 'video' | 'audio'
  sourceClipId: string
  sourceName: string
  mediaId: string
  /** 识别结果时间映射到工程时间线的起点偏移（秒） */
  startOffsetSec: number
}

function readPcmWavHeader(wav: ArrayBuffer): {
  channels: number
  sampleRate: number
  bitsPerSample: number
  blockAlign: number
  dataOffset: number
  dataSize: number
} | null {
  if (wav.byteLength < 44) return null
  const bytes = new Uint8Array(wav)
  const view = new DataView(wav)
  const tag = (offset: number): string =>
    String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!)
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null
  let channels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let blockAlign = 0
  let format = 0
  let dataOffset = -1
  let dataSize = 0
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = tag(offset)
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (id === 'fmt ' && start + 16 <= bytes.length) {
      format = view.getUint16(start, true)
      channels = view.getUint16(start + 2, true)
      sampleRate = view.getUint32(start + 4, true)
      blockAlign = view.getUint16(start + 12, true)
      bitsPerSample = view.getUint16(start + 14, true)
    } else if (id === 'data') {
      dataOffset = start
      dataSize = Math.min(size, Math.max(0, bytes.length - start))
      break
    }
    offset = start + size + (size % 2)
  }
  if (
    format !== 1 ||
    channels <= 0 ||
    sampleRate <= 0 ||
    bitsPerSample <= 0 ||
    blockAlign <= 0 ||
    dataOffset < 0
  ) {
    return null
  }
  return { channels, sampleRate, bitsPerSample, blockAlign, dataOffset, dataSize }
}

/** 裁剪 PCM WAV 的 [startSec, startSec+durationSec) 为新的 16/24/32-bit WAV（输入非 PCM 时返回副本） */
export function slicePcmWav(
  wav: ArrayBuffer,
  startSec = 0,
  durationSec?: number,
): ArrayBuffer {
  const header = readPcmWavHeader(wav)
  if (!header) return wav.slice(0)
  const totalFrames = Math.floor(header.dataSize / header.blockAlign)
  const startFrame = Math.max(
    0,
    Math.min(totalFrames, Math.round(Math.max(0, startSec) * header.sampleRate)),
  )
  const requestedFrames =
    typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0
      ? Math.round(durationSec * header.sampleRate)
      : totalFrames - startFrame
  const frames = Math.max(0, Math.min(totalFrames - startFrame, requestedFrames))
  if (frames === totalFrames && startFrame === 0) return wav.slice(0)
  const dataBytes = frames * header.blockAlign
  const out = new ArrayBuffer(44 + dataBytes)
  const outView = new DataView(out)
  const outBytes = new Uint8Array(out)
  const writeTag = (offset: number, text: string): void => {
    for (let i = 0; i < 4; i += 1) outBytes[offset + i] = text.charCodeAt(i)
  }
  writeTag(0, 'RIFF')
  outView.setUint32(4, 36 + dataBytes, true)
  writeTag(8, 'WAVE')
  writeTag(12, 'fmt ')
  outView.setUint32(16, 16, true)
  outView.setUint16(20, 1, true)
  outView.setUint16(22, header.channels, true)
  outView.setUint32(24, header.sampleRate, true)
  outView.setUint32(28, header.sampleRate * header.blockAlign, true)
  outView.setUint16(32, header.blockAlign, true)
  outView.setUint16(34, header.bitsPerSample, true)
  writeTag(36, 'data')
  outView.setUint32(40, dataBytes, true)
  if (dataBytes > 0) {
    const src = new Uint8Array(wav, header.dataOffset + startFrame * header.blockAlign, dataBytes)
    outBytes.set(src, 44)
  }
  return out
}

export function getSpeechAudioSources(project: Project): SpeechAudioSourceOption[] {
  const options: SpeechAudioSourceOption[] = []
  for (const clip of project.visualClips ?? []) {
    if (clip.kind !== 'video') continue
    const media = project.media?.[clip.mediaId]
    if (media?.video?.hasAudio === false) continue
    options.push({
      key: `video:${clip.id}`,
      kind: 'video',
      clipId: clip.id,
      name: clip.name,
      durationSec: clip.duration,
      startOffsetSec: clip.startTime,
      hasEmbeddedAudio: true,
    })
  }
  for (const clip of project.clips) {
    if (!isAudioClip(clip)) continue
    options.push({
      key: `audio:${clip.id}`,
      kind: 'audio',
      clipId: clip.id,
      name: clip.name,
      durationSec: clip.duration,
      startOffsetSec: clip.startTime,
    })
  }
  return options
}

export async function prepareSpeechAudioSource(
  project: Project,
  sourceKey: string,
  options: { jobId?: string } = {},
): Promise<PreparedSpeechAudio> {
  const source = getSpeechAudioSources(project).find((item) => item.key === sourceKey)
  if (!source) throw new Error('请选择可识别的视频或音频片段')
  const jobId = options.jobId ?? `speech-prep-${Date.now().toString(36)}`
  if (source.kind === 'audio') {
    const clip = project.clips.find((item) => item.id === source.clipId)
    if (!clip || !isAudioClip(clip)) throw new Error('音频片段不存在')
    const engine = getAudioEngine()
    const buffer = clip.buffer ?? engine.getBuffer(clip.filePath)
    if (!buffer) throw new Error('音频缓冲区尚未加载，无法识别；请先重新加载该音频')
    const whole = encodeWavFromBuffer(buffer)
    const rate = clip.playbackRate && clip.playbackRate > 0 ? clip.playbackRate : 1
    const sourceSpan = Math.min(buffer.duration - (clip.offset ?? 0), clip.duration * rate)
    const wav = slicePcmWav(whole, clip.offset ?? 0, Math.max(0.05, sourceSpan))
    const header = readPcmWavHeader(wav)
    return {
      wav,
      durationSec: header
        ? (header.dataSize / header.blockAlign) / header.sampleRate
        : clip.duration,
      sampleRate: buffer.sampleRate,
      channels: buffer.numberOfChannels,
      fileName: `${clip.name.replace(/\.[^.]+$/, '') || 'audio'}.wav`,
      sourceKind: 'audio',
      sourceClipId: clip.id,
      sourceName: clip.name,
      mediaId: clip.filePath,
      startOffsetSec: clip.startTime,
    }
  }
  // 视频内嵌音频需要主进程运行时路径；页面入口使用 prepareSpeechAudioFromProject
  throw new Error('视频音频准备需要提供运行时路径')
}

/** 页面调用入口：注入工程与运行时路径映射，避免纯工具直接依赖 React store */
export async function prepareSpeechAudioFromProject(
  project: Project,
  runtimeByMediaId: Record<string, { runtimePath?: string } | undefined>,
  sourceKey: string,
  options: { jobId?: string } = {},
): Promise<PreparedSpeechAudio> {
  const source = getSpeechAudioSources(project).find((item) => item.key === sourceKey)
  if (!source) throw new Error('请选择可识别的视频或音频片段')
  if (source.kind === 'audio') {
    return prepareSpeechAudioSource(project, sourceKey, options)
  }
  const clip = project.visualClips.find((item) => item.id === source.clipId)
  if (!clip || clip.kind !== 'video') throw new Error('视频片段不存在')
  const media = project.media?.[clip.mediaId]
  if (!media || media.kind !== 'video') throw new Error('视频片段缺少媒体元数据')
  if (media.video?.hasAudio === false) throw new Error('该视频没有内嵌音频')
  const runtimePath = runtimeByMediaId[clip.mediaId]?.runtimePath
  if (!runtimePath) throw new Error('媒体运行时路径不可用，无法提取音频')
  const api = window.mondo
  if (!api?.extractEmbeddedAudio || !api.readFile) throw new Error('媒体服务不可用')
  const jobId = options.jobId ?? `speech-prep-${clip.id}-${Date.now().toString(36)}`
  const extracted = await api.extractEmbeddedAudio(media, runtimePath, { jobId })
  const raw = await api.readFile(extracted.path)
  const speed = averageSpeedOfClip(clip)
  const sourceSpan = Math.max(0.05, clip.duration * Math.max(0.25, speed))
  const wav = slicePcmWav(raw, clip.sourceIn ?? 0, sourceSpan)
  const header = readPcmWavHeader(wav)
  const durationSec = header
    ? header.dataSize / header.blockAlign / header.sampleRate
    : sourceSpan
  if (!(durationSec > 0.02)) throw new Error('视频内嵌音频范围为空，请先调整片段裁剪')
  return {
    wav,
    durationSec,
    sampleRate: header?.sampleRate ?? extracted.sampleRate,
    channels: header?.channels ?? extracted.channels,
    fileName: `${clip.name.replace(/\.[^.]+$/, '') || 'video'}.wav`,
    sourceKind: 'video',
    sourceClipId: clip.id,
    sourceName: clip.name,
    mediaId: clip.mediaId,
    startOffsetSec: clip.startTime,
  }
}
