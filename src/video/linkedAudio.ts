// R2-B：视频片段与提取音频片段的映射/联动纯函数（提取速度·倒放映射、trim/split 同步）
import type { AudioClip } from '../audio/Clip'
import { genId } from '../audio/Clip'
import type { VisualAudioSettings, VisualClip } from './model'
import { averageSpeedOfClip } from './speedCurve'

export interface ExtractedAudioMapping {
  offset: number
  duration: number
  playbackRate?: number
  reverse?: boolean
  preservePitch?: boolean
  /** 定格视频提取时音频静音基础（保持时间线对齐） */
  silent: boolean
  warning?: string
}

function clampRate(speed: unknown): number {
  const raw = typeof speed === 'number' && Number.isFinite(speed) && speed > 0 ? speed : 1
  return Math.round(Math.max(0.25, Math.min(4, raw)) * 1000) / 1000
}

export function mapVisualToExtractedAudio(visualClip: VisualClip): ExtractedAudioMapping {
  const hasSpeedCurve = Boolean(visualClip.speedCurve && visualClip.speedCurve.length > 0)
  const rate = clampRate(hasSpeedCurve ? averageSpeedOfClip(visualClip) : visualClip.speed)
  const freeze = visualClip.freezeFrame === true
  const mapping: ExtractedAudioMapping = {
    offset: Math.max(0, visualClip.sourceIn ?? 0),
    duration: Math.max(0, visualClip.duration),
    silent: freeze,
    ...(freeze ? { warning: '定格片段提取音频已按基础静音处理以保持时间线对齐' } : {}),
  }
  if (!freeze && rate !== 1) mapping.playbackRate = rate
  if (!freeze && visualClip.reverse === true) mapping.reverse = true
  if (!freeze && visualClip.preservePitch === true) mapping.preservePitch = true
  if (!freeze && hasSpeedCurve) {
    mapping.warning = '速度曲线提取音频按平均速度映射（基础）'
  }
  return mapping
}

export function buildExtractedAudioClip(params: {
  id?: string
  trackId: string
  name: string
  filePath: string
  buffer?: AudioBuffer
  visualClip: VisualClip
  audioSettings?: VisualAudioSettings
}): { clip: AudioClip; warning?: string } {
  const { visualClip, audioSettings } = params
  const mapping = mapVisualToExtractedAudio(visualClip)
  const gainRaw =
    typeof audioSettings?.gain === 'number' && Number.isFinite(audioSettings.gain)
      ? Math.max(0, Math.min(8, audioSettings.gain))
      : 1
  const clip: AudioClip = {
    kind: 'audio',
    id: params.id ?? genId('clip'),
    trackId: params.trackId,
    name: params.name,
    filePath: params.filePath,
    startTime: visualClip.startTime,
    duration: mapping.duration,
    offset: mapping.offset,
    gain: mapping.silent ? 0 : gainRaw,
    ...(params.buffer ? { buffer: params.buffer } : {}),
    ...(audioSettings?.fadeIn !== undefined ? { fadeIn: audioSettings.fadeIn } : {}),
    ...(audioSettings?.fadeOut !== undefined ? { fadeOut: audioSettings.fadeOut } : {}),
    ...(mapping.playbackRate !== undefined ? { playbackRate: mapping.playbackRate } : {}),
    ...(mapping.reverse ? { reverse: true } : {}),
    ...(mapping.preservePitch ? { preservePitch: true } : {}),
    ...(visualClip.color ? { color: visualClip.color } : {}),
  }
  return { clip, ...(mapping.warning ? { warning: mapping.warning } : {}) }
}

/** 将关联 AudioClip 的窗口/速度/倒放同步为视频片段的当前映射（保留用户音频增益/淡变） */
export function syncLinkedAudioClipFromVisual(
  audioClip: AudioClip,
  visualClip: VisualClip,
): AudioClip {
  const mapping = mapVisualToExtractedAudio(visualClip)
  const next: AudioClip = {
    ...audioClip,
    startTime: visualClip.startTime,
    duration: mapping.duration,
    offset: mapping.offset,
  }
  if (mapping.playbackRate !== undefined) next.playbackRate = mapping.playbackRate
  else delete next.playbackRate
  if (mapping.reverse) next.reverse = true
  else delete next.reverse
  if (mapping.preservePitch) next.preservePitch = true
  else delete next.preservePitch
  return next
}

export interface SplitLinkedAudioResult {
  left: AudioClip
  right: AudioClip
}

/** 在时间线 splitAtSec 处拆分关联音频片段（兼容 playbackRate/reverse 映射与 offset） */
export function splitLinkedAudioClip(
  audioClip: AudioClip,
  splitAtSec: number,
  rightId = genId('clip'),
): SplitLinkedAudioResult | null {
  const start = audioClip.startTime
  const end = start + audioClip.duration
  if (!Number.isFinite(splitAtSec) || splitAtSec <= start + 0.001 || splitAtSec >= end - 0.001) {
    return null
  }
  const leftDuration = splitAtSec - start
  const rightDuration = end - splitAtSec
  const left: AudioClip = { ...audioClip, duration: leftDuration }
  const right: AudioClip = {
    ...audioClip,
    id: rightId,
    startTime: splitAtSec,
    duration: rightDuration,
  }
  if (audioClip.reverse === true) {
    // 倒放：offset 表示片段终点源位置；左段终点 = 原 offset + 右段源跨度
    const rate = clampRate(audioClip.playbackRate)
    left.offset = Math.max(0, audioClip.offset + rightDuration * rate)
    right.offset = audioClip.offset
  } else {
    const rate = clampRate(audioClip.playbackRate)
    right.offset = Math.max(0, audioClip.offset + leftDuration * rate)
  }
  return { left, right }
}

type AnyClipLike = { id: string; kind: string }

/** 在一次视觉编辑后同步关联音频：split 时拆分并回填右片段链接；trim/变速/倒放后更新音频窗口 */
export function syncLinkedAudioAfterVisualEdit<TClip extends AnyClipLike>(
  prevVisualClips: readonly VisualClip[],
  nextVisualClips: VisualClip[],
  clipsInput: TClip[],
  splitInfo?: { audioClipId: string; sourceClipId: string; splitAtTimeSec: number },
): {
  clips: TClip[]
  visualClips: VisualClip[]
  synced: boolean
} {
  let clips = [...clipsInput]
  let visualClips = nextVisualClips.map((clip) => ({ ...clip }))
  let synced = false

  const findAudioIndex = (id: string): number =>
    clips.findIndex((clip) => clip.id === id && clip.kind === 'audio')

  // 1) split 联动：拆分关联音频并回填右视频片段链接
  if (splitInfo) {
    const audioIndex = findAudioIndex(splitInfo.audioClipId)
    const prevVisual = prevVisualClips.find((clip) => clip.id === splitInfo.sourceClipId)
    if (audioIndex >= 0 && prevVisual) {
      const audioClip = clips[audioIndex] as unknown as AudioClip
      const split = splitLinkedAudioClip(audioClip, splitInfo.splitAtTimeSec)
      if (split) {
        clips.splice(audioIndex, 1, split.left as unknown as TClip, split.right as unknown as TClip)
        const prevIds = new Set(prevVisualClips.map((clip) => clip.id))
        const rightVisual = visualClips.find(
          (clip) => !prevIds.has(clip.id) && clip.mediaId === prevVisual.mediaId,
        )
        if (rightVisual) {
          rightVisual.linkedAudioClipId = split.right.id
          if (prevVisual.linkedAudioGroupId) {
            rightVisual.linkedAudioGroupId = prevVisual.linkedAudioGroupId
          }
          synced = true
        }
      }
    }
  }

  // 2) 同 id 视觉片段 trim/变速/倒放后同步关联音频映射
  const prevById = new Map(prevVisualClips.map((clip) => [clip.id, clip]))
  for (const nextVisual of visualClips) {
    const prevVisual = prevById.get(nextVisual.id)
    if (!prevVisual?.linkedAudioClipId) continue
    const audioIndex = findAudioIndex(prevVisual.linkedAudioClipId)
    if (audioIndex < 0) continue
    const audioClip = clips[audioIndex] as unknown as AudioClip
    const mapped = syncLinkedAudioClipFromVisual(audioClip, nextVisual)
    if (
      mapped.startTime !== audioClip.startTime ||
      mapped.duration !== audioClip.duration ||
      mapped.offset !== audioClip.offset ||
      mapped.playbackRate !== audioClip.playbackRate ||
      mapped.reverse !== audioClip.reverse
    ) {
      clips[audioIndex] = mapped as unknown as TClip
      synced = true
    }
  }

  return { clips, visualClips, synced }
}
