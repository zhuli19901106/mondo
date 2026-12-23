// R2-A：视觉时间线纯函数操作（不可变状态、帧网格、同轨不重叠、锁定/隐藏、撤销友好）。
// 仅操作视觉域 canvas/tracks/clips；旧音频/MIDI tracks/clips 不在此修改。
// 所有失败/被钳制的情况返回 changed=false + warning 或调整后的状态 + warning；绝不原地变异输入。

import type { MediaKind } from './mediaInfo'
import {
  DEFAULT_IMAGE_DURATION_SEC,
  DEFAULT_TEXT_DURATION_SEC,
  cloneVisualClip,
  createDefaultClipTransform,
  createVisualClip,
  createVisualTrack,
  genVisualId,
  normalizeClipTransform,
  normalizeVisualAudio,
  type CanvasSettings,
  type ClipTransform,
  type CropRect,
  type VisualAudioSettings,
  type VisualClip,
  type VisualClipKind,
  type VisualTrack,
  type VisualTrackKind,
} from './model'
import {
  applyTextStylePreset,
  createDefaultTextClipData,
  getTextStylePreset,
  normalizeTextClipData,
  normalizeTextStyle,
  type TextAnimation,
  type TextStyle,
  type TextClipData,
  type TextStyleTemplate,
} from './textModel'
import { normalizeSubtitleCues, type SubtitleCue } from './subtitles'
import {
  applyVisualFilterPreset,
  createDefaultVisualFilters,
  isAnimatableProperty,
  isDefaultVisualFilters,
  normalizeAnimations,
  normalizeAnimationTrack,
  normalizeSpeedCurve,
  normalizeVisualAudioDucking,
  normalizeVisualChromaKey,
  normalizeVisualFilters,
  normalizeVisualMask,
  normalizeVisualTransition,
  type AnimationTrack,
  type BezierHandle,
  type BlendMode,
  type Keyframe,
  type KeyframeInterpolation,
  type VisualAudioDucking,
  type VisualChromaKey,
  type VisualFilters,
  type VisualMask,
  type VisualTransition,
} from './editingModel'
import {
  isDefaultColorGrading,
  normalizeColorGrading,
  type ColorGrading,
} from './colorGrading'
import { clipFrameSpan, secOf } from './timebase'
import {
  averageSpeedOfClip,
  clampSpeedValue,
  integrateClipSpeed,
  sliceSpeedCurve,
} from './speedCurve'

export interface VisualTimelineState {
  canvas: CanvasSettings
  tracks: VisualTrack[]
  clips: VisualClip[]
}

export interface VisualMediaMeta {
  kind?: MediaKind
  duration?: number
  name?: string
}

export type VisualMediaLookup = Record<string, VisualMediaMeta | undefined> | undefined

export interface FrameInterval {
  startFrame: number
  endFrame: number
}

export interface VisualEditResult {
  state: VisualTimelineState
  changed: boolean
  affectedClipIds: string[]
  affectedTrackIds: string[]
  label: string
  warning?: string
  createdClipIds?: string[]
  removedClipIds?: string[]
  createdTrackId?: string
  /** split 时若原视频片段已链接独立提取音频，告知调用方需要在事务内同步拆分该 AudioClip */
  linkedAudioSplit?: {
    audioClipId: string
    sourceClipId: string
    splitAtTimeSec: number
  }
  /** Store 事务内已同步拆分/更新关联提取音频 */
  linkedAudioSynced?: boolean
}

export interface VisualClipClipboard {
  clips: VisualClip[]
  /** 复制时选区最早片段起点（帧）；粘贴在播放头时以播放头为基准，缺省按锚点原处粘贴 */
  anchorFrame: number
}

function okResult(
  state: VisualTimelineState,
  label: string,
  partial: Partial<VisualEditResult> = {},
): VisualEditResult {
  return {
    state,
    changed: true,
    affectedClipIds: partial.affectedClipIds ?? [],
    affectedTrackIds: partial.affectedTrackIds ?? [],
    label,
    ...partial,
  }
}

function failResult(
  state: VisualTimelineState,
  label: string,
  warning: string,
  partial: Partial<VisualEditResult> = {},
): VisualEditResult {
  return {
    state,
    changed: false,
    affectedClipIds: [],
    affectedTrackIds: [],
    label,
    warning,
    ...partial,
  }
}

function uniqueStrings(values: Iterable<string>): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    if (!value || seen.has(value)) continue
    seen.add(value)
    out.push(value)
  }
  return out
}

function cloneClip(clip: VisualClip): VisualClip {
  return cloneVisualClip(clip)
}

function findClip(state: VisualTimelineState, clipId: string): VisualClip | undefined {
  return state.clips.find((clip) => clip.id === clipId)
}

function findTrack(state: VisualTimelineState, trackId: string): VisualTrack | undefined {
  return state.tracks.find((track) => track.id === trackId)
}

function isClipEditable(state: VisualTimelineState, clip: VisualClip): string | null {
  if (clip.locked === true) return '片段已锁定'
  const track = findTrack(state, clip.trackId)
  if (!track) return '片段所在轨道不存在'
  if (track.locked === true) return '轨道已锁定'
  return null
}

function trackIntervals(
  state: VisualTimelineState,
  trackId: string,
  excludeClipIds: ReadonlySet<string> = new Set(),
): FrameInterval[] {
  const fps = state.canvas.frameRate
  return state.clips
    .filter((clip) => clip.trackId === trackId && !excludeClipIds.has(clip.id))
    .map((clip) => {
      const span = clipFrameSpan(clip, fps)
      return { startFrame: span.startFrame, endFrame: span.endFrame }
    })
}

function overlapsInterval(
  startFrame: number,
  durationFrames: number,
  existing: ReadonlyArray<FrameInterval>,
): boolean {
  const endFrame = startFrame + durationFrames
  return existing.some((slot) => startFrame < slot.endFrame && slot.startFrame < endFrame)
}

/** 在已有片段区间中为 [desiredStart, desiredStart+durationFrames) 找最近的不重叠位置。 */
export function resolveTrackOverlap(
  existing: ReadonlyArray<FrameInterval>,
  desiredStart: number,
  durationFrames: number,
): { startFrame: number; adjusted: boolean } | null {
  const desired = Number.isFinite(desiredStart) ? Math.max(0, Math.round(desiredStart)) : 0
  const duration = Math.max(1, Math.round(durationFrames))
  if (!overlapsInterval(desired, duration, existing)) {
    return { startFrame: desired, adjusted: false }
  }
  const candidates = new Set<number>([0])
  for (const slot of existing) {
    candidates.add(slot.endFrame)
    candidates.add(Math.max(0, slot.startFrame - duration))
  }
  let best: number | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const raw of candidates) {
    const candidate = Math.max(0, Math.round(raw))
    if (overlapsInterval(candidate, duration, existing)) continue
    const distance = Math.abs(candidate - desired)
    if (
      distance < bestDistance - 1e-9 ||
      (Math.abs(distance - bestDistance) <= 1e-9 && best !== null && candidate < best)
    ) {
      best = candidate
      bestDistance = distance
    }
  }
  return best === null ? null : { startFrame: best, adjusted: true }
}

interface GroupPlacement {
  trackId: string
  offsetFrames: number
  durationFrames: number
}

function findNearestFreeGroupBase(
  existingByTrack: Map<string, FrameInterval[]>,
  placements: readonly GroupPlacement[],
  desiredBase: number,
): number | null {
  if (placements.length === 0) return null
  const desired = Math.max(0, Math.round(desiredBase))
  const byTrack = new Map<string, GroupPlacement[]>()
  for (const placement of placements) {
    const list = byTrack.get(placement.trackId) ?? []
    list.push(placement)
    byTrack.set(placement.trackId, list)
  }
  // 同轨粘贴组内部不能相互重叠（例如跨轨片段被强制粘贴到同一轨）
  for (const list of byTrack.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!
        const b = list[j]!
        if (a.offsetFrames < b.offsetFrames + b.durationFrames && b.offsetFrames < a.offsetFrames + a.durationFrames) {
          return null
        }
      }
    }
  }
  const isValid = (base: number): boolean => {
    if (base < 0) return false
    for (const placement of placements) {
      const existing = existingByTrack.get(placement.trackId) ?? []
      if (overlapsInterval(base + placement.offsetFrames, placement.durationFrames, existing)) {
        return false
      }
    }
    return true
  }
  if (isValid(desired)) return desired
  const candidates = new Set<number>([0])
  for (const placement of placements) {
    const existing = existingByTrack.get(placement.trackId) ?? []
    for (const slot of existing) {
      candidates.add(slot.endFrame - placement.offsetFrames)
      candidates.add(slot.startFrame - placement.durationFrames - placement.offsetFrames)
    }
  }
  let best: number | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const raw of candidates) {
    const candidate = Math.max(0, Math.round(raw))
    if (!isValid(candidate)) continue
    const distance = Math.abs(candidate - desired)
    if (
      distance < bestDistance - 1e-9 ||
      (Math.abs(distance - bestDistance) <= 1e-9 && best !== null && candidate < best)
    ) {
      best = candidate
      bestDistance = distance
    }
  }
  return best
}

function mediaDurationSec(
  media: VisualMediaLookup,
  mediaId: string,
): number | null {
  const duration = media?.[mediaId]?.duration
  return typeof duration === 'number' && Number.isFinite(duration) && duration > 0
    ? duration
    : null
}

function maxFramesFromSource(sourceSec: number, fps: number): number {
  if (!Number.isFinite(sourceSec) || sourceSec <= 0) return 0
  return Math.floor(sourceSec * fps + 1e-6)
}

export interface AddVisualClipInput {
  trackId: string
  mediaId: string
  kind: VisualClipKind
  name?: string
  startFrame: number
  durationFrames?: number
  sourceInFrame?: number
  transform?: Partial<ClipTransform>
  audio?: Partial<VisualAudioSettings>
  color?: string
}

export function addVisualClip(
  state: VisualTimelineState,
  input: AddVisualClipInput,
  media?: VisualMediaLookup,
): VisualEditResult {
  const label = input.kind === 'image' ? '添加图片片段' : '添加视频片段'
  const fps = state.canvas.frameRate
  if (input.kind === 'text') {
    return failResult(state, label, '文本/字幕片段请使用字幕操作添加')
  }
  const track = findTrack(state, input.trackId)
  if (!track) return failResult(state, label, '目标视频轨不存在')
  if (track.kind !== 'video') {
    return failResult(state, label, '字幕轨只能添加文本片段')
  }
  if (track.locked === true) return failResult(state, label, '轨道已锁定')
  if (!input.mediaId.trim()) return failResult(state, label, '缺少媒体 ID')
  const meta = media?.[input.mediaId]
  if (meta?.kind === 'audio') return failResult(state, label, '音频媒体不能添加到视频轨')
  if (meta?.kind && meta.kind !== input.kind) {
    return failResult(state, label, '媒体类型与片段类型不匹配')
  }
  const startFrame = Math.max(0, Math.round(Number.isFinite(input.startFrame) ? input.startFrame : 0))
  const sourceInFrame = Math.max(
    0,
    Math.round(Number.isFinite(input.sourceInFrame) ? input.sourceInFrame! : 0),
  )
  const sourceInSec = secOf(sourceInFrame, fps)
  const sourceDuration = meta?.kind === 'video' ? mediaDurationSec(media, input.mediaId) : null
  let availableFrames: number | null = null
  if (input.kind === 'video' && sourceDuration !== null) {
    availableFrames = maxFramesFromSource(sourceDuration - sourceInSec, fps)
    if (availableFrames <= 0) {
      return failResult(state, label, '视频源入点超出媒体时长')
    }
  }
  let durationFrames: number
  if (typeof input.durationFrames === 'number' && Number.isFinite(input.durationFrames)) {
    durationFrames = Math.round(input.durationFrames)
  } else if (input.kind === 'image') {
    durationFrames = Math.max(1, Math.round(DEFAULT_IMAGE_DURATION_SEC * fps))
  } else if (availableFrames !== null) {
    durationFrames = availableFrames
  } else {
    return failResult(state, label, '无法确定视频片段时长（缺少媒体时长或未指定时长）')
  }
  let warning: string | undefined
  if (durationFrames < 1) {
    warning = '片段至少 1 帧，已调整为 1 帧'
    durationFrames = 1
  }
  if (availableFrames !== null && durationFrames > availableFrames) {
    durationFrames = availableFrames
    warning = '已限制为源媒体剩余可用长度'
  }
  const existing = trackIntervals(state, track.id)
  if (overlapsInterval(startFrame, durationFrames, existing)) {
    return failResult(state, label, '目标位置与同轨片段重叠')
  }
  const name =
    input.name?.trim() ||
    meta?.name?.trim() ||
    (input.kind === 'image' ? '图片' : '视频')
  const clip = createVisualClip({
    trackId: track.id,
    kind: input.kind,
    name,
    mediaId: input.mediaId.trim(),
    startTime: secOf(startFrame, fps),
    duration: secOf(durationFrames, fps),
    sourceIn: input.kind === 'image' ? 0 : sourceInSec,
    transform: input.transform,
    audio: input.kind === 'video' ? input.audio : undefined,
    color: input.color,
  })
  return okResult(
    { ...state, clips: [...state.clips, clip] },
    label,
    {
      affectedClipIds: [clip.id],
      affectedTrackIds: [track.id],
      createdClipIds: [clip.id],
      ...(warning ? { warning } : {}),
    },
  )
}

export function addAdjustmentClip(
  state: VisualTimelineState,
  input: { trackId?: string; startFrame?: number; durationFrames?: number; name?: string } = {},
): VisualEditResult {
  const label = '添加调整层'
  const fps = state.canvas.frameRate
  let tracks = state.tracks
  let track: VisualTrack
  if (input.trackId) {
    const found = findTrack(state, input.trackId)
    if (!found) return failResult(state, label, '目标视频轨不存在')
    if (found.kind !== 'video') return failResult(state, label, '调整层只能添加到视频轨')
    if (found.locked === true) return failResult(state, label, '目标轨道已锁定')
    track = found
  } else {
    track = createVisualTrack(0, `调整层轨 ${tracks.length + 1}`, 'video')
    // 调整层轨道放在最上层（索�?0 最后绘制），作用于下方全部画面
    tracks = [track, ...tracks]
  }
  const desiredStart = Math.max(
    0,
    Math.round(Number.isFinite(input.startFrame) ? input.startFrame! : 0),
  )
  const durationFrames = Math.max(
    1,
    Math.round(
      Number.isFinite(input.durationFrames) ? input.durationFrames! : 5 * fps,
    ),
  )
  const existing = trackIntervals(state, track.id)
  const placement = resolveTrackOverlap(existing, desiredStart, durationFrames)
  if (!placement) return failResult(state, label, '目标轨道没有空间放置调整层')
  const clip = createVisualClip({
    trackId: track.id,
    kind: 'adjustment',
    name: input.name?.trim() || '调整层',
    mediaId: '',
    startTime: secOf(placement.startFrame, fps),
    duration: secOf(durationFrames, fps),
    sourceIn: 0,
  })
  return okResult(
    { ...state, tracks, clips: [...state.clips, clip] },
    label,
    {
      affectedClipIds: [clip.id],
      affectedTrackIds: [track.id],
      createdClipIds: [clip.id],
      ...(track.id !== input.trackId && !input.trackId ? { createdTrackId: track.id } : {}),
      ...(placement.adjusted ? { warning: '已避开同轨重叠片段' } : {}),
    },
  )
}

export function applyVisualEffectPreset(
  state: VisualTimelineState,
  clipId: string,
  preset: {
    filters?: Partial<VisualFilters>
    colorGrading?: ColorGrading
    transition?: VisualTransition
    mask?: VisualMask
    extraMasks?: VisualMask[]
  },
): VisualEditResult {
  const label = '应用视频效果预设'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  if (clip.kind === 'text') return failResult(state, label, '文本片段不支持视频效果预设')
  const next = cloneVisualClip(clip)
  if (preset.filters !== undefined) {
    const filters = normalizeVisualFilters(preset.filters)
    if (isDefaultVisualFilters(filters)) delete next.filters
    else next.filters = filters
  }
  if (preset.colorGrading !== undefined) {
    const grading = normalizeColorGrading(preset.colorGrading)
    if (isDefaultColorGrading(grading)) delete next.colorGrading
    else next.colorGrading = grading
  }
  if (preset.transition !== undefined) {
    const transition = normalizeVisualTransition(preset.transition)
    if (transition) next.transition = transition
    else delete next.transition
  }
  if (preset.mask !== undefined) {
    const mask = normalizeVisualMask(preset.mask)
    if (mask) next.mask = mask
    else delete next.mask
  }
  if (preset.extraMasks !== undefined) {
    const extra = preset.extraMasks
      .map((item) => normalizeVisualMask(item))
      .filter((item): item is VisualMask => Boolean(item))
      .slice(0, 8)
    if (extra.length > 0) next.extraMasks = extra
    else delete next.extraMasks
  }
  if (JSON.stringify(next) === JSON.stringify(clip)) {
    return failResult(state, label, '视频效果预设内容未变化')
  }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? next : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function setVisualClipColorGrading(
  state: VisualTimelineState,
  clipId: string,
  grading: ColorGrading | null,
): VisualEditResult {
  const label = '调整完整调色'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  if (clip.kind === 'text') return failResult(state, label, '文本片段不支持完整调色')
  const normalized =
    grading === null || isDefaultColorGrading(grading) ? null : normalizeColorGrading(grading)
  const current = clip.colorGrading ? normalizeColorGrading(clip.colorGrading) : null
  if (JSON.stringify(normalized) === JSON.stringify(current)) {
    return failResult(state, label, '调色参数未变化')
  }
  const nextClip = cloneVisualClip(clip)
  if (normalized) nextClip.colorGrading = normalized
  else delete nextClip.colorGrading
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export interface AddSubtitleClipInput {
  trackId?: string
  startFrame?: number
  durationFrames?: number
  content?: string
  style?: Partial<TextStyle>
  role?: 'text' | 'subtitle'
  transform?: Partial<ClipTransform>
  name?: string
  color?: string
}

function resolveSubtitleTrack(
  state: VisualTimelineState,
  input: { trackId?: string; trackName?: string },
): { tracks: VisualTrack[]; track?: VisualTrack; createdTrackId?: string; error?: string } {
  if (input.trackId) {
    const track = findTrack(state, input.trackId)
    if (!track) return { tracks: state.tracks, error: '目标字幕轨不存在' }
    if (track.kind !== 'subtitle') return { tracks: state.tracks, error: '目标轨道不是字幕轨' }
    if (track.locked === true) return { tracks: state.tracks, error: '目标字幕轨已锁定' }
    return { tracks: state.tracks, track }
  }
  const existing = state.tracks.find((track) => track.kind === 'subtitle')
  if (existing) {
    if (existing.locked === true) return { tracks: state.tracks, error: '目标字幕轨已锁定' }
    return { tracks: state.tracks, track: existing }
  }
  const created = createVisualTrack(
    state.tracks.length,
    input.trackName?.trim() || '字幕轨 1',
    'subtitle',
  )
  const tracks = [created, ...state.tracks]
  return { tracks, track: created, createdTrackId: created.id }
}

export function addSubtitleClip(
  state: VisualTimelineState,
  input: AddSubtitleClipInput = {},
): VisualEditResult {
  const label = '添加文本片段'
  const fps = state.canvas.frameRate
  const resolved = resolveSubtitleTrack(state, input)
  if (resolved.error || !resolved.track) {
    return failResult(state, label, resolved.error ?? '目标字幕轨不存在')
  }
  const track = resolved.track
  const desiredStart = Math.max(
    0,
    Math.round(Number.isFinite(input.startFrame) ? input.startFrame! : 0),
  )
  let durationFrames =
    typeof input.durationFrames === 'number' && Number.isFinite(input.durationFrames)
      ? Math.round(input.durationFrames)
      : Math.round(DEFAULT_TEXT_DURATION_SEC * fps)
  durationFrames = Math.max(1, durationFrames)
  const existing = trackIntervals(state, track.id)
  const placement = resolveTrackOverlap(existing, desiredStart, durationFrames)
  if (!placement) return failResult(state, label, '目标位置没有可用空间放置文本片段')
  const startFrame = placement.startFrame
  const content = (input.content ?? '新文本').replace(/\r\n?/g, '\n').slice(0, 20000)
  const text = createDefaultTextClipData(content, {
    style: input.style,
    role: input.role ?? 'subtitle',
  })
  const fallbackName = content.split('\n')[0]?.trim().slice(0, 24) || '文本'
  const clip = createVisualClip({
    trackId: track.id,
    kind: 'text',
    name: input.name?.trim() || fallbackName,
    mediaId: '',
    startTime: secOf(startFrame, fps),
    duration: secOf(durationFrames, fps),
    sourceIn: 0,
    transform: input.transform,
    text,
    color: input.color,
  })
  const warning = placement.adjusted ? '已避开同轨字幕片段' : undefined
  return okResult(
    { ...state, tracks: resolved.tracks, clips: [...state.clips, clip] },
    label,
    {
      affectedClipIds: [clip.id],
      affectedTrackIds: [track.id],
      createdClipIds: [clip.id],
      ...(resolved.createdTrackId ? { createdTrackId: resolved.createdTrackId } : {}),
      ...(warning ? { warning } : {}),
    },
  )
}

export function setTextClipContent(
  state: VisualTimelineState,
  clipId: string,
  content: string,
): VisualEditResult {
  const label = '编辑字幕文本'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  if (clip.kind !== 'text') return failResult(state, label, '只有文本/字幕片段可以编辑内容')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const normalized = content.replace(/\r\n?/g, '\n').slice(0, 20000)
  const current = clip.text ?? createDefaultTextClipData('')
  if (current.content === normalized) return failResult(state, label, '文本内容未变化')
  const nextClip = {
    ...cloneVisualClip(clip),
    text: { ...current, content: normalized },
  }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function setTextClipStyle(
  state: VisualTimelineState,
  clipId: string,
  patch: Partial<TextStyle>,
): VisualEditResult {
  const label = '调整字幕样式'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  if (clip.kind !== 'text') return failResult(state, label, '只有文本/字幕片段可以设置样式')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const currentText = clip.text ?? createDefaultTextClipData('')
  const nextStyle = normalizeTextStyle({ ...currentText.style, ...patch })
  if (JSON.stringify(nextStyle) === JSON.stringify(currentText.style)) {
    return failResult(state, label, '字幕样式未变化')
  }
  const nextClip = {
    ...cloneVisualClip(clip),
    text: { ...currentText, style: nextStyle },
  }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function setTextClipMeta(
  state: VisualTimelineState,
  clipId: string,
  patch: {
    translation?: string
    showTranslation?: boolean
    keywords?: string
    keywordColor?: string
    animation?: Partial<TextAnimation>
  },
): VisualEditResult {
  const label = '调整字幕动画/译文'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  if (clip.kind !== 'text') return failResult(state, label, '只有文本/字幕片段可以设置动画/译文')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const current = normalizeTextClipData(clip.text)
  const nextData = normalizeTextClipData({
    ...current,
    ...(patch.translation !== undefined ? { translation: patch.translation } : {}),
    ...(patch.showTranslation !== undefined ? { showTranslation: patch.showTranslation } : {}),
    ...(patch.keywords !== undefined ? { keywords: patch.keywords } : {}),
    ...(patch.keywordColor !== undefined ? { keywordColor: patch.keywordColor } : {}),
    animation: { ...current.animation, ...(patch.animation ?? {}) },
  })
  if (JSON.stringify(nextData) === JSON.stringify(current)) {
    return failResult(state, label, '字幕动画/译文未变化')
  }
  const nextClip = { ...cloneVisualClip(clip), text: nextData }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function applyTextTemplateToClip(
  state: VisualTimelineState,
  clipId: string,
  template: TextStyleTemplate,
): VisualEditResult {
  const label = '应用字幕样式模板'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  if (clip.kind !== 'text') return failResult(state, label, '只有文本/字幕片段可以应用样式模板')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const current = normalizeTextClipData(clip.text)
  const nextData = normalizeTextClipData({
    ...current,
    style: { ...current.style, ...(template.style ?? {}) },
    ...(template.animation ? { animation: { ...current.animation, ...template.animation } } : {}),
    ...(template.keywords !== undefined ? { keywords: template.keywords } : {}),
    ...(template.keywordColor !== undefined ? { keywordColor: template.keywordColor } : {}),
  })
  if (JSON.stringify(nextData) === JSON.stringify(current)) {
    return failResult(state, label, '字幕样式模板内容未变化')
  }
  const nextClip = { ...cloneVisualClip(clip), text: nextData }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function applyTextStylePresetToClip(
  state: VisualTimelineState,
  clipId: string,
  presetId: string,
): VisualEditResult {
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, '应用字幕样式预设', '片段不存在')
  if (clip.kind !== 'text') {
    return failResult(state, '应用字幕样式预设', '只有文本/字幕片段可以应用样式预设')
  }
  if (!getTextStylePreset(presetId)) {
    return failResult(state, '应用字幕样式预设', '未知的字幕样式预设')
  }
  return setTextClipStyle(state, clipId, applyTextStylePreset(clip.text?.style, presetId))
}

export function applyTextStyleToAllTextClips(
  state: VisualTimelineState,
  sourceClipId: string,
): VisualEditResult {
  const label = '批量应用字幕样式'
  const source = findClip(state, sourceClipId)
  if (!source) return failResult(state, label, '片段不存在')
  if (source.kind !== 'text' || !source.text) {
    return failResult(state, label, '只有文本/字幕片段可以作为样式来源')
  }
  const style = normalizeTextStyle(source.text.style)
  const affected: string[] = []
  const clips = state.clips.map((clip) => {
    if (clip.kind !== 'text') return clip
    const current = clip.text ?? createDefaultTextClipData('')
    if (JSON.stringify(current.style) === JSON.stringify(style)) return clip
    affected.push(clip.id)
    return { ...cloneVisualClip(clip), text: { ...current, style } }
  })
  if (affected.length === 0) return failResult(state, label, '没有需要应用样式的文本片段')
  return okResult(
    { ...state, clips },
    label,
    { affectedClipIds: affected, affectedTrackIds: uniqueStrings(affected.map((id) => findClip(state, id)?.trackId ?? '')) },
  )
}

export interface ImportSubtitleCuesOptions {
  trackId?: string
  trackName?: string
  style?: Partial<TextStyle>
}

export interface MergeTextClipsResult extends VisualEditResult {}

/** R2-C1：合并多个同轨文本/字幕片段（按时间排序，文本换行拼接，单事务可撤销） */
export function mergeTextClips(
  state: VisualTimelineState,
  clipIds: readonly string[],
): VisualEditResult {
  const label = '合并字幕片段'
  const ids = uniqueStrings(clipIds)
  if (ids.length < 2) return failResult(state, label, '请选择至少两个文本/字幕片段进行合并')
  const fps = state.canvas.frameRate
  const clips = ids.map((id) => findClip(state, id))
  if (clips.some((clip) => !clip)) return failResult(state, label, '部分字幕片段不存在')
  const textClips = clips as VisualClip[]
  if (textClips.some((clip) => clip.kind !== 'text')) {
    return failResult(state, label, '只有文本/字幕片段可以合并')
  }
  const trackId = textClips[0]!.trackId
  if (textClips.some((clip) => clip.trackId !== trackId)) {
    return failResult(state, label, '只能合并同一字幕轨上的片段')
  }
  for (const clip of textClips) {
    const reason = isClipEditable(state, clip)
    if (reason) return failResult(state, label, reason)
  }
  const sorted = [...textClips].sort(
    (a, b) => a.startTime - b.startTime || a.duration - b.duration,
  )
  const spans = sorted.map((clip) => clipFrameSpan(clip, fps))
  const startFrame = Math.min(...spans.map((span) => span.startFrame))
  const endFrame = Math.max(...spans.map((span) => span.endFrame))
  const durationFrames = Math.max(1, endFrame - startFrame)
  const others = trackIntervals(state, trackId, new Set(ids))
  if (overlapsInterval(startFrame, durationFrames, others)) {
    return failResult(state, label, '合并范围与字幕轨上其他片段重叠')
  }
  const content = sorted
    .map((clip) => clip.text?.content.trim() ?? '')
    .filter(Boolean)
    .join('\n')
    .slice(0, 20000)
  if (!content) return failResult(state, label, '所选字幕片段都没有文本内容')
  const first = sorted[0]!
  const base = cloneClip(first)
  base.id = genVisualId('vclip')
  base.name = content.split('\n')[0]?.trim().slice(0, 24) || '合并字幕'
  base.startTime = secOf(startFrame, fps)
  base.duration = secOf(durationFrames, fps)
  base.sourceIn = 0
  base.text = {
    ...createDefaultTextClipData(content, {
      style: first.text?.style,
      role: first.text?.role ?? 'subtitle',
    }),
  }
  delete base.linkedAudioClipId
  const removedSet = new Set(ids)
  return okResult(
    { ...state, clips: [...state.clips.filter((clip) => !removedSet.has(clip.id)), base] },
    label,
    {
      affectedClipIds: [base.id],
      affectedTrackIds: [trackId],
      createdClipIds: [base.id],
      removedClipIds: ids,
    },
  )
}

/** R2-C1：批量查找替换全部文本/字幕内容（跳过锁定片段；单事务可撤销） */
export function replaceTextClipContents(
  state: VisualTimelineState,
  query: string,
  replacement: string,
  options: { caseSensitive?: boolean } = {},
): VisualEditResult {
  const label = '查找替换字幕文本'
  if (!query) return failResult(state, label, '查找内容不能为空')
  const replacementText = replacement.replace(/\r\n?/g, '\n')
  const caseSensitive = options.caseSensitive !== false
  const needle = caseSensitive ? query : query.toLowerCase()
  const haystackTransform = (text: string): string => (caseSensitive ? text : text.toLowerCase())
  const affected: string[] = []
  let skippedLocked = 0
  const nextClips = state.clips.map((clip) => {
    if (clip.kind !== 'text' || !clip.text) return clip
    const reason = isClipEditable(state, clip)
    if (reason) {
      skippedLocked += 1
      return clip
    }
    const source = clip.text.content
    const transform = haystackTransform(source)
    if (!transform.includes(needle)) return clip
    let nextText = ''
    let cursor = 0
    while (true) {
      const found = transform.indexOf(needle, cursor)
      if (found < 0) break
      nextText += source.slice(cursor, found) + replacementText
      cursor = found + needle.length
    }
    nextText += source.slice(cursor)
    const content = nextText.slice(0, 20000)
    if (content === source) return clip
    const next = cloneClip(clip)
    next.text = { ...clip.text, content }
    affected.push(clip.id)
    return next
  })
  if (affected.length === 0) {
    return failResult(state, label, skippedLocked > 0 ? '匹配项位于锁定片段中' : '未找到匹配的字幕文本')
  }
  return okResult(
    { ...state, clips: nextClips },
    label,
    {
      affectedClipIds: affected,
      affectedTrackIds: uniqueStrings(
        state.clips.filter((clip) => affected.includes(clip.id)).map((clip) => clip.trackId),
      ),
      ...(skippedLocked > 0 ? { warning: `已跳过 ${skippedLocked} 个锁定片段` } : {}),
    },
  )
}

/** R2-C1：按帧微调所选片段时间（单/多选复用 moveVisualClip(s)） */
export function nudgeVisualClips(
  state: VisualTimelineState,
  clipIds: readonly string[],
  deltaFrames: number,
): VisualEditResult {
  const ids = uniqueStrings(clipIds)
  if (ids.length === 0) return failResult(state, '微调片段位置', '未选择片段')
  if (ids.length === 1) {
    return moveVisualClip(state, { clipId: ids[0]!, deltaFrames })
  }
  return moveVisualClips(state, { clipIds: ids, deltaFrames })
}

export function importSubtitleCues(
  state: VisualTimelineState,
  cues: readonly SubtitleCue[],
  options: ImportSubtitleCuesOptions = {},
): VisualEditResult {
  const label = '导入字幕'
  const normalizedCues = normalizeSubtitleCues(cues)
  if (normalizedCues.length === 0) {
    return failResult(state, label, '没有可导入的字幕条目')
  }
  const resolved = resolveSubtitleTrack(state, options)
  if (resolved.error || !resolved.track) {
    return failResult(state, label, resolved.error ?? '目标字幕轨不存在')
  }
  const track = resolved.track
  const fps = state.canvas.frameRate
  const minDuration = 1 / (fps > 0 ? fps : 30)
  const createdClips = normalizedCues.map((cue, index) => {
    const firstLine = cue.text.split('\n')[0]?.trim().slice(0, 24) || `字幕 ${index + 1}`
    return createVisualClip({
      trackId: track.id,
      kind: 'text',
      name: firstLine,
      mediaId: '',
      startTime: Math.max(0, cue.startSec),
      duration: Math.max(minDuration, cue.endSec - cue.startSec),
      sourceIn: 0,
      text: createDefaultTextClipData(cue.text, {
        style: options.style,
        role: 'subtitle',
      }),
    })
  })
  return okResult(
    { ...state, tracks: resolved.tracks, clips: [...state.clips, ...createdClips] },
    label,
    {
      affectedClipIds: createdClips.map((clip) => clip.id),
      affectedTrackIds: [track.id],
      createdClipIds: createdClips.map((clip) => clip.id),
      ...(resolved.createdTrackId ? { createdTrackId: resolved.createdTrackId } : {}),
    },
  )
}

export interface MoveVisualClipInput {
  clipId: string
  startFrame?: number
  deltaFrames?: number
  targetTrackId?: string
}

export function moveVisualClip(
  state: VisualTimelineState,
  input: MoveVisualClipInput,
): VisualEditResult {
  const label = '移动片段'
  const fps = state.canvas.frameRate
  const clip = findClip(state, input.clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const lockReason = isClipEditable(state, clip)
  if (lockReason) return failResult(state, label, lockReason)
  const targetTrackId = input.targetTrackId ?? clip.trackId
  const targetTrack = findTrack(state, targetTrackId)
  if (!targetTrack) return failResult(state, label, '目标视频轨不存在')
  if (targetTrack.locked === true) return failResult(state, label, '目标轨道已锁定')
  if (clip.kind === 'text' && targetTrack.kind !== 'subtitle') {
    return failResult(state, label, '文本/字幕片段只能移动到字幕轨')
  }
  if (clip.kind !== 'text' && targetTrack.kind === 'subtitle') {
    return failResult(state, label, '视频/图片片段不能移动到字幕轨')
  }

  const span = clipFrameSpan(clip, fps)
  const desiredStart =
    typeof input.startFrame === 'number' && Number.isFinite(input.startFrame)
      ? Math.round(input.startFrame)
      : span.startFrame + Math.round(Number.isFinite(input.deltaFrames) ? input.deltaFrames! : 0)
  const excludeIds = new Set<string>([clip.id])
  const existing = trackIntervals(state, targetTrackId, excludeIds)
  const placement = resolveTrackOverlap(existing, desiredStart, span.durationFrames)
  if (!placement) return failResult(state, label, '目标轨道没有可用空间放置片段')
  const clampedStart = Math.max(0, placement.startFrame)
  const sameTrack = targetTrackId === clip.trackId
  if (sameTrack && clampedStart === span.startFrame) {
    return failResult(state, label, '片段位置未变化')
  }
  const warning = placement.adjusted || clampedStart !== desiredStart ? '已避开同轨重叠片段' : undefined
  const nextClip: VisualClip = {
    ...clip,
    trackId: targetTrackId,
    startTime: secOf(clampedStart, fps),
    duration: secOf(span.durationFrames, fps),
  }
  const nextClips = state.clips.map((item) => (item.id === clip.id ? nextClip : item))
  return okResult(
    { ...state, clips: nextClips },
    label,
    {
      affectedClipIds: [clip.id],
      affectedTrackIds: uniqueStrings([clip.trackId, targetTrackId]),
      ...(warning ? { warning } : {}),
    },
  )
}

export interface MoveVisualClipsInput {
  clipIds: string[]
  deltaFrames: number
  targetTrackId?: string
}

/** 多选移动：R2-A 要求所选片段位于同一源轨道，整体平移/跨轨，保持相对位置。 */
export function moveVisualClips(
  state: VisualTimelineState,
  input: MoveVisualClipsInput,
): VisualEditResult {
  const label = '移动片段'
  const ids = uniqueStrings(input.clipIds)
  if (ids.length === 0) return failResult(state, label, '未选择片段')
  if (ids.length === 1) {
    return moveVisualClip(state, {
      clipId: ids[0]!,
      deltaFrames: input.deltaFrames,
      targetTrackId: input.targetTrackId,
    })
  }
  const fps = state.canvas.frameRate
  const selected = ids
    .map((id) => findClip(state, id))
    .filter((clip): clip is VisualClip => Boolean(clip))
  if (selected.length !== ids.length) return failResult(state, label, '部分片段不存在')
  for (const clip of selected) {
    const reason = isClipEditable(state, clip)
    if (reason) return failResult(state, label, reason)
  }
  const sourceTrackIds = new Set(selected.map((clip) => clip.trackId))
  if (sourceTrackIds.size > 1) {
    return failResult(state, label, '多选移动仅支持同一轨道上的片段')
  }
  const sourceTrackId = selected[0]!.trackId
  const targetTrackId = input.targetTrackId ?? sourceTrackId
  const targetTrack = findTrack(state, targetTrackId)
  if (!targetTrack) return failResult(state, label, '目标视频轨不存在')
  if (targetTrack.locked === true) return failResult(state, label, '目标轨道已锁定')
  const delta = Math.round(Number.isFinite(input.deltaFrames) ? input.deltaFrames : 0)
  const spans = selected.map((clip) => ({ clip, span: clipFrameSpan(clip, fps) }))
  const minStart = Math.min(...spans.map((item) => item.span.startFrame))
  const maxEnd = Math.max(...spans.map((item) => item.span.endFrame))
  const desiredBase = Math.max(0, minStart + delta)
  const placementList: GroupPlacement[] = spans.map((item) => ({
    trackId: targetTrackId,
    offsetFrames: item.span.startFrame - minStart,
    durationFrames: item.span.durationFrames,
  }))
  const excludeIds = new Set(ids)
  const existingByTrack = new Map<string, FrameInterval[]>([
    [targetTrackId, trackIntervals(state, targetTrackId, excludeIds)],
  ])
  const base = findNearestFreeGroupBase(existingByTrack, placementList, desiredBase)
  if (base === null) return failResult(state, label, '目标轨道没有可用空间放置所选片段')
  const sameTrack = targetTrackId === sourceTrackId
  if (sameTrack && base === minStart) {
    return failResult(state, label, '片段位置未变化')
  }
  const spanById = new Map(spans.map((item) => [item.clip.id, item.span]))
  const nextClips = state.clips.map((clip) => {
    const span = spanById.get(clip.id)
    if (!span) return clip
    const offset = span.startFrame - minStart
    return {
      ...clip,
      trackId: targetTrackId,
      startTime: secOf(base + offset, fps),
      duration: secOf(span.durationFrames, fps),
    }
  })
  return okResult(
    { ...state, clips: nextClips },
    label,
    {
      affectedClipIds: ids,
      affectedTrackIds: uniqueStrings([sourceTrackId, targetTrackId]),
      ...(base !== desiredBase ? { warning: '已避开同轨重叠片段' } : {}),
    },
  )
}

function trimStartResult(
  state: VisualTimelineState,
  clip: VisualClip,
  targetFrame: number,
): VisualEditResult {
  const label = '裁剪片段起点'
  const fps = state.canvas.frameRate
  const span = clipFrameSpan(clip, fps)
  const others = trackIntervals(state, clip.trackId, new Set([clip.id]))
  const previousEnd = others
    .filter((slot) => slot.endFrame <= span.startFrame)
    .reduce((max, slot) => Math.max(max, slot.endFrame), 0)
  let minStart = Math.max(0, previousEnd)
  if ((clip.kind === 'video' || clip.kind === 'compound') && clip.sourceIn > 0) {
    const earlierFrames = Math.floor(clip.sourceIn * fps + 1e-6)
    minStart = Math.max(minStart, Math.max(0, span.startFrame - earlierFrames))
  }
  const maxStart = span.endFrame - 1
  if (minStart > maxStart) {
    return failResult(state, label, '受源入点或相邻片段限制，无法裁剪片段起点')
  }
  const desired = Number.isFinite(targetFrame) ? Math.round(targetFrame) : span.startFrame
  const newStart = Math.min(maxStart, Math.max(minStart, desired))
  if (newStart === span.startFrame) {
    return failResult(state, label, '片段起点未变化')
  }
  const newDurationFrames = span.endFrame - newStart
  const deltaFrames = newStart - span.startFrame
  const speed = averageSpeedOfClip(clip)
  const deltaSec = secOf(deltaFrames, fps)
  const oldDurationSec = secOf(span.endFrame - span.startFrame, fps)
  const newDurationSec = secOf(newDurationFrames, fps)
  const hasSpeedCurve = Boolean(clip.speedCurve && clip.speedCurve.length > 0)
  const newSourceIn =
    clip.kind !== 'video' && clip.kind !== 'compound'
      ? 0
      : clip.reverse === true
        ? clip.sourceIn
        : Math.max(
            0,
            clip.sourceIn +
              (hasSpeedCurve
                ? integrateClipSpeed(clip, 0, deltaSec)
                : deltaSec * speed),
          )
  const nextClip: VisualClip = {
    ...cloneClip(clip),
    startTime: secOf(newStart, fps),
    duration: newDurationSec,
    sourceIn: newSourceIn,
  }
  if (hasSpeedCurve) {
    const nextCurve = sliceSpeedCurve(clip.speedCurve, deltaSec, oldDurationSec, speed)
    if (nextCurve) nextClip.speedCurve = nextCurve
    else delete nextClip.speedCurve
  }
  let warning: string | undefined
  if (desired < minStart) warning = '已限制到源入点起点或相邻片段边界'
  else if (desired > maxStart) warning = '片段至少保留 1 帧'
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    {
      affectedClipIds: [clip.id],
      affectedTrackIds: [clip.trackId],
      ...(warning ? { warning } : {}),
    },
  )
}

function trimEndResult(
  state: VisualTimelineState,
  clip: VisualClip,
  targetFrame: number,
  media?: VisualMediaLookup,
): VisualEditResult {
  const label = '裁剪片段终点'
  const fps = state.canvas.frameRate
  const span = clipFrameSpan(clip, fps)
  const others = trackIntervals(state, clip.trackId, new Set([clip.id]))
  let maxEnd = Number.POSITIVE_INFINITY
  const nextStart = others
    .filter((slot) => slot.startFrame >= span.endFrame)
    .reduce((min, slot) => Math.min(min, slot.startFrame), Number.POSITIVE_INFINITY)
  if (Number.isFinite(nextStart)) maxEnd = Math.min(maxEnd, nextStart)
  if (clip.kind === 'video') {
    const durationSec = mediaDurationSec(media, clip.mediaId)
    if (durationSec !== null) {
      const speed = averageSpeedOfClip(clip)
      const availableFrames = Math.floor(((durationSec - clip.sourceIn) / speed) * fps + 1e-6)
      if (availableFrames < 1) {
        return failResult(state, label, '源媒体剩余长度不足')
      }
      maxEnd = Math.min(maxEnd, span.startFrame + availableFrames)
    }
  }
  const minEnd = span.startFrame + 1
  if (maxEnd < minEnd) return failResult(state, label, '源媒体剩余长度不足')
  const desired = Number.isFinite(targetFrame) ? Math.round(targetFrame) : span.endFrame
  const newEnd = Math.min(maxEnd, Math.max(minEnd, desired))
  if (newEnd === span.endFrame) {
    return failResult(state, label, '片段终点未变化')
  }
  const oldDurationSec = secOf(span.endFrame - span.startFrame, fps)
  const newDurationSec = secOf(newEnd - span.startFrame, fps)
  const speed = averageSpeedOfClip(clip)
  const hasSpeedCurve = Boolean(clip.speedCurve && clip.speedCurve.length > 0)
  const nextClip: VisualClip = {
    ...cloneClip(clip),
    startTime: secOf(span.startFrame, fps),
    duration: newDurationSec,
    ...(clip.kind === 'video' && clip.reverse === true
      ? {
          sourceIn: Math.max(
            0,
            clip.sourceIn +
              (hasSpeedCurve
                ? integrateClipSpeed(clip, newDurationSec, oldDurationSec)
                : Math.max(0, oldDurationSec - newDurationSec) * speed),
          ),
        }
      : {}),
  }
  if (hasSpeedCurve) {
    const nextCurve = sliceSpeedCurve(clip.speedCurve, 0, newDurationSec, speed)
    if (nextCurve) nextClip.speedCurve = nextCurve
    else delete nextClip.speedCurve
  }
  let warning: string | undefined
  if (desired > maxEnd && Number.isFinite(maxEnd)) {
    warning =
      maxEnd === nextStart
        ? '已裁剪到相邻片段边界'
        : '已限制为源媒体可用长度'
  } else if (desired < minEnd) {
    warning = '片段至少保留 1 帧'
  }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    {
      affectedClipIds: [clip.id],
      affectedTrackIds: [clip.trackId],
      ...(warning ? { warning } : {}),
    },
  )
}

export function trimVisualClipStart(
  state: VisualTimelineState,
  clipId: string,
  targetFrame: number,
): VisualEditResult {
  const label = '裁剪片段起点'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  return trimStartResult(state, clip, targetFrame)
}

export function trimVisualClipEnd(
  state: VisualTimelineState,
  clipId: string,
  targetFrame: number,
  media?: VisualMediaLookup,
): VisualEditResult {
  const label = '裁剪片段终点'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  return trimEndResult(state, clip, targetFrame, media)
}

export function splitVisualClip(
  state: VisualTimelineState,
  clipId: string,
  atFrame: number,
): VisualEditResult {
  const label = '分割片段'
  const fps = state.canvas.frameRate
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const span = clipFrameSpan(clip, fps)
  const splitFrame = Math.round(atFrame)
  if (!Number.isFinite(splitFrame) || splitFrame <= span.startFrame || splitFrame >= span.endFrame) {
    return failResult(state, label, '分割点必须在片段内部')
  }
  const leftFrames = splitFrame - span.startFrame
  const rightFrames = span.endFrame - splitFrame
  const speed = averageSpeedOfClip(clip)
  const splitAtSec = secOf(splitFrame, fps)
  const leftDurationSec = secOf(leftFrames, fps)
  const rightDurationSec = secOf(rightFrames, fps)
  const hasSpeedCurve = Boolean(clip.speedCurve && clip.speedCurve.length > 0)
  const leftSourceSpan = hasSpeedCurve
    ? integrateClipSpeed(clip, 0, leftDurationSec)
    : leftDurationSec * speed
  const rightSourceSpan = hasSpeedCurve
    ? integrateClipSpeed(clip, leftDurationSec, clip.duration)
    : rightDurationSec * speed
  const leftSourceIn =
    clip.kind !== 'video' && clip.kind !== 'compound'
      ? 0
      : clip.reverse === true && clip.kind === 'video'
        ? Math.max(0, clip.sourceIn + rightSourceSpan)
        : clip.sourceIn
  const rightSourceIn =
    clip.kind !== 'video' && clip.kind !== 'compound'
      ? 0
      : clip.reverse === true && clip.kind === 'video'
        ? clip.sourceIn
        : Math.max(0, clip.sourceIn + leftSourceSpan)
  const leftClip: VisualClip = {
    ...cloneClip(clip),
    startTime: secOf(span.startFrame, fps),
    duration: leftDurationSec,
    sourceIn: leftSourceIn,
  }
  const rightClip: VisualClip = {
    ...cloneClip(clip),
    id: genVisualId('vclip'),
    startTime: secOf(splitFrame, fps),
    duration: rightDurationSec,
    sourceIn: rightSourceIn,
  }
  if (hasSpeedCurve) {
    const leftCurve = sliceSpeedCurve(clip.speedCurve, 0, leftDurationSec, speed)
    const rightCurve = sliceSpeedCurve(clip.speedCurve, leftDurationSec, clip.duration, speed)
    if (leftCurve) leftClip.speedCurve = leftCurve
    else delete leftClip.speedCurve
    if (rightCurve) rightClip.speedCurve = rightCurve
    else delete rightClip.speedCurve
  }
  delete rightClip.linkedAudioClipId
  const nextClips: VisualClip[] = []
  for (const item of state.clips) {
    if (item.id !== clip.id) {
      nextClips.push(item)
      continue
    }
    nextClips.push(leftClip, rightClip)
  }
  return okResult(
    { ...state, clips: nextClips },
    label,
    {
      affectedClipIds: [leftClip.id, rightClip.id],
      affectedTrackIds: [clip.trackId],
      createdClipIds: [rightClip.id],
      ...(clip.linkedAudioClipId && clip.kind === 'video'
        ? {
            linkedAudioSplit: {
              audioClipId: clip.linkedAudioClipId,
              sourceClipId: clip.id,
              splitAtTimeSec: splitAtSec,
            },
          }
        : {}),
    },
  )
}

export function deleteVisualClips(
  state: VisualTimelineState,
  clipIds: ReadonlyArray<string>,
  mode: 'delete' | 'ripple' = 'delete',
): VisualEditResult {
  const label = mode === 'ripple' ? '波纹删除片段' : '删除片段'
  const fps = state.canvas.frameRate
  const ids = uniqueStrings(clipIds)
  if (ids.length === 0) return failResult(state, label, '未选择片段')
  const selected: VisualClip[] = []
  let warning: string | undefined
  for (const id of ids) {
    const clip = findClip(state, id)
    if (!clip) continue
    const reason = isClipEditable(state, clip)
    if (reason) {
      warning = `${reason}，未删除片段 ${clip.name || clip.id}`
      continue
    }
    selected.push(clip)
  }
  if (selected.length === 0) {
    return failResult(state, label, warning ?? '没有可删除的片段')
  }
  const deletedIds = new Set(selected.map((clip) => clip.id))
  const affectedTrackIds = uniqueStrings(selected.map((clip) => clip.trackId))
  if (mode === 'delete') {
    const nextClips = state.clips.filter((clip) => !deletedIds.has(clip.id))
    return okResult(
      { ...state, clips: nextClips },
      label,
      {
        affectedClipIds: selected.map((clip) => clip.id),
        affectedTrackIds,
        removedClipIds: selected.map((clip) => clip.id),
        ...(warning ? { warning } : {}),
      },
    )
  }
  // Ripple 仅作用于选中片段所在轨：剩余片段向左补位，其他轨（含音频/MIDI）不动
  const shiftedIds: string[] = []
  const nextClips: VisualClip[] = []
  for (const clip of state.clips) {
    if (deletedIds.has(clip.id)) continue
    if (!affectedTrackIds.includes(clip.trackId)) {
      nextClips.push(clip)
      continue
    }
    const clipSpan = clipFrameSpan(clip, fps)
    let shiftFrames = 0
    for (const deleted of selected) {
      if (deleted.trackId !== clip.trackId) continue
      const deletedSpan = clipFrameSpan(deleted, fps)
      if (deletedSpan.startFrame < clipSpan.startFrame) {
        shiftFrames += deletedSpan.durationFrames
      }
    }
    if (shiftFrames <= 0) {
      nextClips.push(clip)
      continue
    }
    shiftedIds.push(clip.id)
    nextClips.push({
      ...clip,
      startTime: secOf(Math.max(0, clipSpan.startFrame - shiftFrames), fps),
      duration: secOf(clipSpan.durationFrames, fps),
    })
  }
  return okResult(
    { ...state, clips: nextClips },
    label,
    {
      affectedClipIds: uniqueStrings([...selected.map((clip) => clip.id), ...shiftedIds]),
      affectedTrackIds,
      removedClipIds: selected.map((clip) => clip.id),
      ...(warning ? { warning } : {}),
    },
  )
}

export interface CopyVisualClipsResult {
  clipboard: VisualClipClipboard | null
  clipIds: string[]
}

export function copyVisualClips(
  state: VisualTimelineState,
  clipIds: ReadonlyArray<string>,
): CopyVisualClipsResult {
  const fps = state.canvas.frameRate
  const clips: VisualClip[] = []
  const seen = new Set<string>()
  for (const id of clipIds) {
    if (seen.has(id)) continue
    const clip = findClip(state, id)
    if (!clip) continue
    seen.add(id)
    clips.push(cloneClip(clip))
  }
  if (clips.length === 0) return { clipboard: null, clipIds: [] }
  const anchorFrame = Math.min(...clips.map((clip) => clipFrameSpan(clip, fps).startFrame))
  return { clipboard: { clips, anchorFrame }, clipIds: clips.map((clip) => clip.id) }
}

export interface PasteVisualClipsOptions {
  atFrame?: number
  targetTrackId?: string
}

export function pasteVisualClips(
  state: VisualTimelineState,
  clipboard: VisualClipClipboard | null,
  options: PasteVisualClipsOptions = {},
): VisualEditResult {
  const label = '粘贴片段'
  if (!clipboard || clipboard.clips.length === 0) {
    return failResult(state, label, '剪贴板没有可粘贴的片段')
  }
  const fps = state.canvas.frameRate
  const sourceTrackIds = uniqueStrings(clipboard.clips.map((clip) => clip.trackId))
  const placements: GroupPlacement[] = []
  const trackIdsToCheck: string[] = []
  if (options.targetTrackId) {
    if (sourceTrackIds.length > 1) {
      return failResult(state, label, '多轨片段不能粘贴到同一轨道，请选择单轨片段')
    }
    const track = findTrack(state, options.targetTrackId)
    if (!track) return failResult(state, label, '目标视频轨不存在')
    if (track.locked === true) return failResult(state, label, '目标轨道已锁定')
    trackIdsToCheck.push(track.id)
    for (const clip of clipboard.clips) {
      const start = clipFrameSpan(clip, fps)
      placements.push({
        trackId: track.id,
        offsetFrames: start.startFrame - clipboard.anchorFrame,
        durationFrames: start.durationFrames,
      })
    }
  } else {
    for (const trackId of sourceTrackIds) {
      const track = findTrack(state, trackId)
      if (!track) return failResult(state, label, '原轨道不存在，无法按原轨粘贴')
      if (track.locked === true) return failResult(state, label, '原轨道已锁定')
      trackIdsToCheck.push(trackId)
    }
    for (const clip of clipboard.clips) {
      const start = clipFrameSpan(clip, fps)
      placements.push({
        trackId: clip.trackId,
        offsetFrames: start.startFrame - clipboard.anchorFrame,
        durationFrames: start.durationFrames,
      })
    }
  }
  const desiredBase =
    typeof options.atFrame === 'number' && Number.isFinite(options.atFrame)
      ? Math.max(0, Math.round(options.atFrame))
      : clipboard.anchorFrame
  const existingByTrack = new Map<string, FrameInterval[]>()
  for (const trackId of uniqueStrings(trackIdsToCheck)) {
    existingByTrack.set(trackId, trackIntervals(state, trackId))
  }
  const base = findNearestFreeGroupBase(existingByTrack, placements, desiredBase)
  if (base === null) {
    return failResult(state, label, '目标位置与已有片段重叠，未找到可用空间')
  }
  const created: VisualClip[] = []
  clipboard.clips.forEach((clip, index) => {
    const placement = placements[index]!
    const span = clipFrameSpan(clip, fps)
    const copy = cloneClip(clip)
    copy.id = genVisualId('vclip')
    copy.trackId = placement.trackId
    copy.startTime = secOf(base + placement.offsetFrames, fps)
    copy.duration = secOf(span.durationFrames, fps)
    delete copy.linkedAudioClipId
    created.push(copy)
  })
  const warning = base !== desiredBase ? '已避开同轨重叠片段' : undefined
  return okResult(
    { ...state, clips: [...state.clips, ...created] },
    label,
    {
      affectedClipIds: created.map((clip) => clip.id),
      affectedTrackIds: uniqueStrings(placements.map((placement) => placement.trackId)),
      createdClipIds: created.map((clip) => clip.id),
      ...(warning ? { warning } : {}),
    },
  )
}

export function duplicateVisualClips(
  state: VisualTimelineState,
  clipIds: ReadonlyArray<string>,
  offsetFrames?: number,
): VisualEditResult {
  const label = '复制片段'
  const fps = state.canvas.frameRate
  const ids = uniqueStrings(clipIds)
  if (ids.length === 0) return failResult(state, label, '未选择片段')
  const selected: VisualClip[] = []
  for (const id of ids) {
    const clip = findClip(state, id)
    if (!clip) return failResult(state, label, '部分片段不存在')
    const reason = isClipEditable(state, clip)
    if (reason) return failResult(state, label, reason)
    selected.push(clip)
  }
  const spans = selected.map((clip) => ({ clip, span: clipFrameSpan(clip, fps) }))
  const minStart = Math.min(...spans.map((item) => item.span.startFrame))
  const maxEnd = Math.max(...spans.map((item) => item.span.endFrame))
  const offset =
    typeof offsetFrames === 'number' && Number.isFinite(offsetFrames)
      ? Math.round(offsetFrames)
      : maxEnd - minStart
  const desiredBase = Math.max(0, minStart + offset)
  const placements: GroupPlacement[] = spans.map((item) => ({
    trackId: item.clip.trackId,
    offsetFrames: item.span.startFrame - minStart,
    durationFrames: item.span.durationFrames,
  }))
  const existingByTrack = new Map<string, FrameInterval[]>()
  for (const trackId of uniqueStrings(selected.map((clip) => clip.trackId))) {
    existingByTrack.set(trackId, trackIntervals(state, trackId))
  }
  const base = findNearestFreeGroupBase(existingByTrack, placements, desiredBase)
  if (base === null) return failResult(state, label, '目标轨道没有可用空间放置副本')
  const created: VisualClip[] = spans.map(({ clip, span }) => {
    const copy = cloneClip(clip)
    copy.id = genVisualId('vclip')
    copy.startTime = secOf(base + (span.startFrame - minStart), fps)
    copy.duration = secOf(span.durationFrames, fps)
    delete copy.linkedAudioClipId
    return copy
  })
  const warning = base !== desiredBase ? '已避开同轨重叠片段' : undefined
  return okResult(
    { ...state, clips: [...state.clips, ...created] },
    label,
    {
      affectedClipIds: created.map((clip) => clip.id),
      affectedTrackIds: uniqueStrings(created.map((clip) => clip.trackId)),
      createdClipIds: created.map((clip) => clip.id),
      ...(warning ? { warning } : {}),
    },
  )
}

export function replaceVisualClipMedia(
  state: VisualTimelineState,
  clipId: string,
  newMediaId: string,
  media?: VisualMediaLookup,
): VisualEditResult {
  const label = '替换片段媒体'
  const fps = state.canvas.frameRate
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const mediaId = newMediaId.trim()
  if (!mediaId) return failResult(state, label, '缺少新媒体 ID')
  const meta = media?.[mediaId]
  if (!meta) return failResult(state, label, '找不到替换媒体的元数据')
  if (meta.kind && meta.kind !== clip.kind) {
    return failResult(state, label, '只能替换为同类型媒体')
  }
  const span = clipFrameSpan(clip, fps)
  let durationFrames = span.durationFrames
  let sourceIn = clip.sourceIn
  let warning: string | undefined
  if (clip.kind === 'video') {
    if (typeof meta.duration !== 'number' || !Number.isFinite(meta.duration) || meta.duration <= 0) {
      return failResult(state, label, '替换视频缺少有效时长')
    }
    const availableFrames = maxFramesFromSource(meta.duration - sourceIn, fps)
    if (availableFrames < 1) {
      return failResult(state, label, '新媒体从当前源入点起没有可用时长')
    }
    if (durationFrames > availableFrames) {
      durationFrames = availableFrames
      warning = '新视频较短，片段时长已钳制到可用长度'
    }
  } else {
    sourceIn = 0
  }
  const nextClip: VisualClip = {
    ...cloneClip(clip),
    mediaId,
    startTime: secOf(span.startFrame, fps),
    duration: secOf(durationFrames, fps),
    sourceIn,
  }
  delete nextClip.linkedAudioClipId
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    {
      affectedClipIds: [clip.id],
      affectedTrackIds: [clip.trackId],
      ...(warning ? { warning } : {}),
    },
  )
}

export function slipVisualClip(
  state: VisualTimelineState,
  clipId: string,
  sourceInSec: number,
  media?: VisualMediaLookup,
): VisualEditResult {
  const label = '滑移源画面'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  if (clip.kind !== 'video') return failResult(state, label, '只有视频片段可以滑移源入点')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  if (!Number.isFinite(sourceInSec)) return failResult(state, label, '源入点无效')
  const sourceDuration = mediaDurationSec(media, clip.mediaId)
  if (sourceDuration === null) return failResult(state, label, '缺少源视频时长，无法滑移源画面')
  const speed = averageSpeedOfClip(clip)
  const consumed = clip.duration * speed
  const maxSourceIn = Math.max(0, sourceDuration - consumed)
  const nextSourceIn = Math.min(maxSourceIn, Math.max(0, Math.round(sourceInSec * 1000) / 1000))
  if (Math.abs(nextSourceIn - clip.sourceIn) < 0.0005) {
    return failResult(state, label, '源入点未变化')
  }
  const warning =
    nextSourceIn !== Math.round(sourceInSec * 1000) / 1000
      ? '已限制为源媒体可用范围'
      : undefined
  const nextClip = { ...cloneVisualClip(clip), sourceIn: nextSourceIn }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    {
      affectedClipIds: [clip.id],
      affectedTrackIds: [clip.trackId],
      ...(warning ? { warning } : {}),
    },
  )
}

export function copyVisualClipProperties(
  state: VisualTimelineState,
  targetClipIds: ReadonlyArray<string>,
  sourceClipId: string,
): VisualEditResult {
  const label = '复制片段属性'
  const source = findClip(state, sourceClipId)
  if (!source) return failResult(state, label, '源片段不存在')
  const targets = uniqueStrings(targetClipIds).filter((id) => id !== sourceClipId)
  if (targets.length === 0) return failResult(state, label, '未选择目标片段')
  const targetSet = new Set(targets)
  const affected: string[] = []
  const affectedTracks: string[] = []
  let warning: string | undefined
  const nextClips = state.clips.map((clip) => {
    if (!targetSet.has(clip.id)) return clip
    const reason = isClipEditable(state, clip)
    if (reason) {
      warning = `${reason}，已跳过 ${clip.name || clip.id}`
      return clip
    }
    const next: VisualClip = {
      ...clip,
      transform: { ...source.transform, crop: { ...source.transform.crop } },
      ...(clip.kind === 'video' && source.kind === 'video' && source.audio
        ? { audio: { ...source.audio } }
        : {}),
    }
    affected.push(clip.id)
    affectedTracks.push(clip.trackId)
    return next
  })
  if (affected.length === 0) {
    return failResult(state, label, warning ?? '没有可复制的目标片段')
  }
  return okResult(
    { ...state, clips: nextClips },
    label,
    {
      affectedClipIds: affected,
      affectedTrackIds: uniqueStrings(affectedTracks),
      ...(warning ? { warning } : {}),
    },
  )
}

export type VisualTransformPatch = Partial<Omit<ClipTransform, 'crop'>> & {
  crop?: Partial<CropRect>
}

function transformEquals(a: ClipTransform, b: ClipTransform): boolean {
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.scale === b.scale &&
    (a.scaleX ?? 1) === (b.scaleX ?? 1) &&
    (a.scaleY ?? 1) === (b.scaleY ?? 1) &&
    (a.blendMode ?? 'normal') === (b.blendMode ?? 'normal') &&
    a.rotation === b.rotation &&
    a.anchorX === b.anchorX &&
    a.anchorY === b.anchorY &&
    a.opacity === b.opacity &&
    a.flipX === b.flipX &&
    a.flipY === b.flipY &&
    a.fit === b.fit &&
    a.crop.left === b.crop.left &&
    a.crop.top === b.crop.top &&
    a.crop.right === b.crop.right &&
    a.crop.bottom === b.crop.bottom
  )
}

export function setVisualClipTransform(
  state: VisualTimelineState,
  clipId: string,
  patch: VisualTransformPatch,
): VisualEditResult {
  const label = '调整画面变换'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const merged: Record<string, unknown> = {
    ...clip.transform,
    ...patch,
    crop: patch.crop ? { ...clip.transform.crop, ...patch.crop } : { ...clip.transform.crop },
  }
  const nextTransform = normalizeClipTransform(merged)
  if (transformEquals(clip.transform, nextTransform)) {
    return failResult(state, label, '画面参数未变化')
  }
  const nextClip: VisualClip = { ...clip, transform: nextTransform }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function resetVisualClipTransform(
  state: VisualTimelineState,
  clipId: string,
): VisualEditResult {
  const label = '重置画面变换'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const defaults = createDefaultClipTransform()
  if (transformEquals(clip.transform, defaults)) {
    return failResult(state, label, '画面参数已是默认值')
  }
  const nextClip: VisualClip = { ...clip, transform: defaults }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function setVisualClipAudio(
  state: VisualTimelineState,
  clipId: string,
  patch: Partial<VisualAudioSettings>,
): VisualEditResult {
  const label = '调整片段音频'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  if (clip.kind !== 'video') return failResult(state, label, '图片片段没有内嵌音频参数')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const merged: Record<string, unknown> = { ...(clip.audio ?? {}), ...patch }
  if (merged.fadeIn === undefined) delete merged.fadeIn
  if (merged.fadeOut === undefined) delete merged.fadeOut
  const nextAudio = normalizeVisualAudio(merged)
  const currentAudio = normalizeVisualAudio(clip.audio)
  if (JSON.stringify(nextAudio) === JSON.stringify(currentAudio)) {
    return failResult(state, label, '片段音频参数未变化')
  }
  const nextClip: VisualClip = { ...cloneClip(clip), audio: nextAudio }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function setVisualClipFilters(
  state: VisualTimelineState,
  clipId: string,
  patch: Partial<VisualFilters>,
): VisualEditResult {
  const label = '调整画面滤镜'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const current = normalizeVisualFilters(clip.filters ?? createDefaultVisualFilters())
  const nextFilters = normalizeVisualFilters({ ...current, ...patch })
  if (JSON.stringify(nextFilters) === JSON.stringify(current)) {
    return failResult(state, label, '滤镜参数未变化')
  }
  const nextClip = cloneVisualClip(clip)
  if (isDefaultVisualFilters(nextFilters)) delete nextClip.filters
  else nextClip.filters = nextFilters
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function applyVisualClipFilterPreset(
  state: VisualTimelineState,
  clipId: string,
  presetId: string,
): VisualEditResult {
  return setVisualClipFilters(state, clipId, applyVisualFilterPreset(presetId))
}

export function setVisualClipBlendMode(
  state: VisualTimelineState,
  clipId: string,
  blendMode: BlendMode,
): VisualEditResult {
  const label = '调整混合模式'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const current = clip.transform.blendMode ?? 'normal'
  if (current === blendMode) return failResult(state, label, '混合模式未变化')
  const nextTransform = normalizeClipTransform({ ...clip.transform, blendMode })
  const nextClip: VisualClip = { ...cloneVisualClip(clip), transform: nextTransform }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export interface SetVisualClipSpeedInput {
  speed?: number
  reverse?: boolean
  freezeFrame?: boolean
  preservePitch?: boolean
}

export function setVisualClipSpeed(
  state: VisualTimelineState,
  clipId: string,
  input: SetVisualClipSpeedInput,
): VisualEditResult {
  const label = '调整片段速度'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  if (clip.kind !== 'video') return failResult(state, label, '只有视频片段可以设置变速/倒放/定格')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const fps = state.canvas.frameRate
  const oldSpeed = clip.speed && clip.speed > 0 ? clip.speed : 1
  const hasSpeedCurve = Boolean(clip.speedCurve && clip.speedCurve.length > 0)
  if (
    hasSpeedCurve &&
    input.speed !== undefined &&
    Math.abs(input.speed - oldSpeed) > 1e-9
  ) {
    return failResult(state, label, '已启用速度曲线，请先移除速度曲线再调整基础速度')
  }
  const oldFreeze = clip.freezeFrame === true
  const oldPreservePitch = clip.preservePitch === true
  const nextFreeze = input.freezeFrame === undefined ? oldFreeze : input.freezeFrame
  const nextPreservePitch =
    input.preservePitch === undefined ? oldPreservePitch : input.preservePitch
  const rawSpeed = input.speed ?? oldSpeed
  const nextSpeed = Math.round(Math.min(4, Math.max(0.25, rawSpeed)) * 1000) / 1000
  const nextReverse = input.reverse === undefined ? clip.reverse === true : input.reverse
  if (
    nextSpeed === oldSpeed &&
    nextReverse === (clip.reverse === true) &&
    nextFreeze === oldFreeze &&
    nextPreservePitch === oldPreservePitch
  ) {
    return failResult(state, label, '速度参数未变化')
  }
  const nextClip = cloneVisualClip(clip)
  if (nextSpeed === 1) delete nextClip.speed
  else nextClip.speed = nextSpeed
  if (nextReverse) nextClip.reverse = true
  else delete nextClip.reverse
  if (nextFreeze) nextClip.freezeFrame = true
  else delete nextClip.freezeFrame
  if (nextPreservePitch) nextClip.preservePitch = true
  else delete nextClip.preservePitch
  let warning: string | undefined
  if (input.speed !== undefined && Math.abs(rawSpeed - nextSpeed) > 1e-9) {
    warning = '速度已限制在 0.25×–4×'
  }
  if (!nextFreeze && Math.abs(nextSpeed - oldSpeed) > 1e-9) {
    const span = clipFrameSpan(clip, fps)
    const startSec = secOf(span.startFrame, fps)
    const sourceSpan = clip.duration * oldSpeed
    const desiredDuration = sourceSpan / nextSpeed
    const others = trackIntervals(state, clip.trackId, new Set([clip.id]))
    const nextStartSec = others
      .filter((slot) => slot.startFrame >= span.endFrame)
      .reduce((min, slot) => Math.min(min, secOf(slot.startFrame, fps)), Number.POSITIVE_INFINITY)
    const gapSec = Number.isFinite(nextStartSec) ? Math.max(0, nextStartSec - startSec) : desiredDuration
    const duration = Math.max(1 / fps, Math.min(desiredDuration, gapSec))
    if (duration < desiredDuration - 1e-6) warning = '已按相邻片段边界钳制变速后时长'
    nextClip.duration = Math.round(duration * fps) / fps
  }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    {
      affectedClipIds: [clip.id],
      affectedTrackIds: [clip.trackId],
      ...(warning ? { warning } : {}),
    },
  )
}

export function setVisualClipSpeedCurve(
  state: VisualTimelineState,
  clipId: string,
  keyframes: Keyframe[] | null,
): VisualEditResult {
  const label = keyframes === null ? '移除速度曲线' : '设置速度曲线'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  if (clip.kind !== 'video') return failResult(state, label, '只有视频片段可以设置速度曲线')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const nextCurve = keyframes === null ? undefined : normalizeSpeedCurve(keyframes)
  if (keyframes !== null && !nextCurve) {
    return failResult(state, label, '速度曲线至少需要一个有效关键帧')
  }
  if (JSON.stringify(clip.speedCurve ?? null) === JSON.stringify(nextCurve ?? null)) {
    return failResult(state, label, '速度曲线未变化')
  }
  const nextClip = cloneVisualClip(clip)
  if (nextCurve) nextClip.speedCurve = nextCurve
  else delete nextClip.speedCurve
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export interface UpsertVisualSpeedKeyframeInput {
  timeSec: number
  value: number
  interpolation?: KeyframeInterpolation
  bezier?: BezierHandle
  keyframeId?: string
}

export function upsertVisualSpeedKeyframe(
  state: VisualTimelineState,
  clipId: string,
  input: UpsertVisualSpeedKeyframeInput,
): VisualEditResult {
  const label = '设置速度关键帧'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  if (clip.kind !== 'video') return failResult(state, label, '只有视频片段可以设置速度关键帧')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  if (!Number.isFinite(input.timeSec) || !Number.isFinite(input.value)) {
    return failResult(state, label, '速度关键帧时间或数值无效')
  }
  const timeSec = Math.round(Math.max(0, Math.min(clip.duration, input.timeSec)) * 10000) / 10000
  const value = clampSpeedValue(input.value)
  const list = (clip.speedCurve ?? []).map((kf) => ({
    ...kf,
    ...(kf.bezier ? { bezier: [...kf.bezier] as BezierHandle } : {}),
  }))
  const existingIndex = list.findIndex((kf) =>
    input.keyframeId ? kf.id === input.keyframeId : Math.abs(kf.timeSec - timeSec) <= 0.0001,
  )
  const existing = existingIndex >= 0 ? list[existingIndex] : undefined
  const nextKeyframe: Keyframe = {
    ...(existing?.id ? { id: existing.id } : input.keyframeId ? { id: input.keyframeId } : {}),
    timeSec,
    value,
    interpolation: input.interpolation ?? existing?.interpolation ?? 'linear',
    ...((input.bezier ?? existing?.bezier)
      ? { bezier: (input.bezier ?? existing?.bezier) as BezierHandle }
      : {}),
  }
  if (existingIndex >= 0) list[existingIndex] = nextKeyframe
  else list.push(nextKeyframe)
  const nextCurve = normalizeSpeedCurve(list)
  if (!nextCurve) return failResult(state, label, '速度曲线至少需要一个有效关键帧')
  if (JSON.stringify(clip.speedCurve ?? null) === JSON.stringify(nextCurve)) {
    return failResult(state, label, '速度关键帧未变化')
  }
  const nextClip = { ...cloneVisualClip(clip), speedCurve: nextCurve }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function removeVisualSpeedKeyframe(
  state: VisualTimelineState,
  clipId: string,
  input: { timeSec?: number; keyframeId?: string },
): VisualEditResult {
  const label = '删除速度关键帧'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  if (clip.kind !== 'video') return failResult(state, label, '只有视频片段可以设置速度关键帧')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const current = clip.speedCurve ?? []
  const filtered = current.filter((kf) => {
    if (input.keyframeId) return kf.id !== input.keyframeId
    if (typeof input.timeSec !== 'number') return true
    return Math.abs(kf.timeSec - input.timeSec) > 0.0001
  })
  if (filtered.length === current.length) {
    return failResult(state, label, '未找到要删除的速度关键帧')
  }
  const nextClip = cloneVisualClip(clip)
  if (filtered.length > 0) {
    const normalized = normalizeSpeedCurve(filtered)
    if (normalized) nextClip.speedCurve = normalized
    else delete nextClip.speedCurve
  } else {
    delete nextClip.speedCurve
  }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function setVisualClipTransition(
  state: VisualTimelineState,
  clipId: string,
  patch: Partial<VisualTransition> | null,
): VisualEditResult {
  const label = patch === null ? '移除转场' : '设置转场'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  if (patch === null) {
    if (!clip.transition) return failResult(state, label, '片段没有转场')
    const nextClip = cloneVisualClip(clip)
    delete nextClip.transition
    return okResult(
      { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
      label,
      { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
    )
  }
  const base = clip.transition ?? {
    type: 'dissolve' as const,
    placement: 'in' as const,
    durationSec: Math.min(1, clip.duration),
    direction: 'left' as const,
    easing: 'linear' as const,
  }
  const merged = normalizeVisualTransition({ ...base, ...patch })
  if (!merged) return failResult(state, label, '转场时长无效（需 > 0）')
  const durationSec = Math.min(merged.durationSec, clip.duration)
  const nextTransition: VisualTransition = { ...merged, durationSec }
  if (clip.transition && JSON.stringify(clip.transition) === JSON.stringify(nextTransition)) {
    return failResult(state, label, '转场参数未变化')
  }
  const nextClip = { ...cloneVisualClip(clip), transition: nextTransition }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function setVisualClipMask(
  state: VisualTimelineState,
  clipId: string,
  patch: Partial<VisualMask> | null,
): VisualEditResult {
  const label = patch === null ? '移除蒙版' : '设置蒙版'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  if (patch === null) {
    if (!clip.mask) return failResult(state, label, '片段没有蒙版')
    const nextClip = cloneVisualClip(clip)
    delete nextClip.mask
    return okResult(
      { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
      label,
      { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
    )
  }
  const base: VisualMask = clip.mask ?? {
    shape: 'rect',
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    rotation: 0,
    feather: 0,
    expansion: 0,
    invert: false,
  }
  const nextMask = normalizeVisualMask({ ...base, ...patch })
  if (!nextMask) return failResult(state, label, '蒙版参数无效')
  if (clip.mask && JSON.stringify(clip.mask) === JSON.stringify(nextMask)) {
    return failResult(state, label, '蒙版参数未变化')
  }
  const nextClip = { ...cloneVisualClip(clip), mask: nextMask }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function setVisualClipExtraMasks(
  state: VisualTimelineState,
  clipId: string,
  masks: readonly (Partial<VisualMask> | VisualMask)[],
): VisualEditResult {
  const label = '设置组合蒙版'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const normalized = masks
    .map((item) => normalizeVisualMask(item))
    .filter((item): item is VisualMask => Boolean(item))
    .slice(0, 8)
  const current = clip.extraMasks ?? []
  if (JSON.stringify(normalized) === JSON.stringify(current)) {
    return failResult(state, label, '组合蒙版未变化')
  }
  const nextClip = cloneVisualClip(clip)
  if (normalized.length > 0) nextClip.extraMasks = normalized
  else delete nextClip.extraMasks
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function setVisualClipChromaKey(
  state: VisualTimelineState,
  clipId: string,
  patch: Partial<VisualChromaKey> | null,
): VisualEditResult {
  const label = patch === null ? '移除色度键' : '设置色度键'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  if (patch === null) {
    if (!clip.chromaKey) return failResult(state, label, '片段没有色度键')
    const nextClip = cloneVisualClip(clip)
    delete nextClip.chromaKey
    return okResult(
      { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
      label,
      { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
    )
  }
  const base: VisualChromaKey = clip.chromaKey ?? {
    enabled: true,
    color: '#00ff00',
    similarity: 0.35,
    smoothness: 0.15,
    spill: 0.25,
  }
  const nextKey = normalizeVisualChromaKey({ ...base, ...patch })
  if (!nextKey) return failResult(state, label, '色度键参数无效')
  if (clip.chromaKey && JSON.stringify(clip.chromaKey) === JSON.stringify(nextKey)) {
    return failResult(state, label, '色度键参数未变化')
  }
  const nextClip = { ...cloneVisualClip(clip), chromaKey: nextKey }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function setVisualClipAudioDucking(
  state: VisualTimelineState,
  clipId: string,
  patch: Partial<VisualAudioDucking> | null,
): VisualEditResult {
  const label = patch === null ? '移除自动闪避' : '设置自动闪避'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  if (patch === null) {
    if (!clip.audioDucking) return failResult(state, label, '片段没有自动闪避配置')
    const nextClip = cloneVisualClip(clip)
    delete nextClip.audioDucking
    return okResult(
      { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
      label,
      { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
    )
  }
  const base: VisualAudioDucking = clip.audioDucking ?? {
    enabled: true,
    amountDb: -12,
    attackSec: 0.08,
    releaseSec: 0.25,
  }
  const nextDuck = normalizeVisualAudioDucking({ ...base, ...patch })
  if (!nextDuck) return failResult(state, label, '自动闪避参数无效')
  if (clip.audioDucking && JSON.stringify(clip.audioDucking) === JSON.stringify(nextDuck)) {
    return failResult(state, label, '自动闪避参数未变化')
  }
  const nextClip = { ...cloneVisualClip(clip), audioDucking: nextDuck }
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export interface UpsertVisualKeyframeInput {
  property: string
  timeSec: number
  value: number
  interpolation?: KeyframeInterpolation
  bezier?: BezierHandle
  keyframeId?: string
}

function withAnimations(
  clip: VisualClip,
  animations: AnimationTrack[],
): VisualClip {
  const next = cloneVisualClip(clip)
  const normalized = normalizeAnimations(animations)
  if (normalized) next.animations = normalized
  else delete next.animations
  return next
}

export function upsertVisualKeyframe(
  state: VisualTimelineState,
  clipId: string,
  input: UpsertVisualKeyframeInput,
): VisualEditResult {
  const label = '设置关键帧'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  if (!isAnimatableProperty(input.property)) {
    return failResult(state, label, `属性 ${input.property} 不支持关键帧`)
  }
  if (!Number.isFinite(input.timeSec) || !Number.isFinite(input.value)) {
    return failResult(state, label, '关键帧时间/数值无效')
  }
  const timeSec = Math.min(clip.duration, Math.max(0, Math.round(input.timeSec * 10000) / 10000))
  const tracks = (clip.animations ?? []).map((track) => ({
    property: track.property,
    keyframes: track.keyframes.map((k) => ({ ...k, ...(k.bezier ? { bezier: [...k.bezier] as BezierHandle } : {}) })),
  }))
  let track = tracks.find((item) => item.property === input.property)
  if (!track) {
    track = { property: input.property, keyframes: [] }
    tracks.push(track)
  }
  const existingIndex = track.keyframes.findIndex((k) =>
    input.keyframeId ? k.id === input.keyframeId : Math.abs(k.timeSec - timeSec) <= 0.0001,
  )
  const existing = existingIndex >= 0 ? track.keyframes[existingIndex] : undefined
  const usedIds = new Set(track.keyframes.map((k) => k.id).filter((id): id is string => Boolean(id)))
  let keyframeId = existing?.id ?? input.keyframeId
  if (!keyframeId) {
    const base = `kf_${input.property.replace(/[^a-z0-9]/gi, '_')}_${Math.round(timeSec * 10000)}`
    keyframeId = base
    let suffix = 1
    while (usedIds.has(keyframeId)) {
      suffix += 1
      keyframeId = `${base}_${suffix}`
    }
  }
  if (existing?.id) keyframeId = existing.id
  const nextKeyframe: Keyframe = {
    id: keyframeId,
    timeSec,
    value: Math.round(input.value * 10000) / 10000,
    interpolation: input.interpolation ?? existing?.interpolation ?? 'linear',
    ...((input.bezier ?? existing?.bezier)
      ? { bezier: (input.bezier ?? existing?.bezier) as BezierHandle }
      : {}),
  }
  if (existing) track.keyframes[existingIndex] = nextKeyframe
  else track.keyframes.push(nextKeyframe)
  track.keyframes.sort((a, b) => a.timeSec - b.timeSec)
  const nextClip = withAnimations(clip, tracks)
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export interface RemoveVisualKeyframeInput {
  property: string
  timeSec?: number
  keyframeId?: string
}

export function removeVisualKeyframe(
  state: VisualTimelineState,
  clipId: string,
  input: RemoveVisualKeyframeInput,
): VisualEditResult {
  const label = '删除关键帧'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  const tracks = (clip.animations ?? []).map((track) => ({
    property: track.property,
    keyframes: track.keyframes.filter((k) => {
      if (track.property !== input.property) return true
      if (input.keyframeId) return k.id !== input.keyframeId
      if (typeof input.timeSec !== 'number') return false
      return Math.abs(k.timeSec - input.timeSec) > 0.0001
    }),
  })).filter((track) => track.keyframes.length > 0)
  if (JSON.stringify(tracks) === JSON.stringify(clip.animations ?? [])) {
    return failResult(state, label, '未找到要删除的关键帧')
  }
  const nextClip = withAnimations(clip, tracks)
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function setVisualAnimationKeyframes(
  state: VisualTimelineState,
  clipId: string,
  property: string,
  keyframes: readonly Keyframe[],
): VisualEditResult {
  const label = '设置关键帧'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  if (!isAnimatableProperty(property)) {
    return failResult(state, label, `属性 ${property} 不支持关键帧`)
  }
  const clamped = keyframes.map((kf) => ({
    ...kf,
    timeSec: Math.min(clip.duration, Math.max(0, kf.timeSec)),
  }))
  const normalized = normalizeAnimationTrack({ property, keyframes: clamped })
  const nextKeyframes = normalized?.keyframes ?? []
  const existingTrack = (clip.animations ?? []).find((track) => track.property === property)
  if (
    JSON.stringify(existingTrack?.keyframes ?? []) === JSON.stringify(nextKeyframes)
  ) {
    return failResult(state, label, '关键帧未变化')
  }
  const nextTracks = (clip.animations ?? [])
    .map((track) => ({
      property: track.property,
      keyframes: track.keyframes.map((kf) => ({
        ...kf,
        ...(kf.bezier ? { bezier: [...kf.bezier] as BezierHandle } : {}),
      })),
    }))
    .filter((track) => track.property !== property)
  if (nextKeyframes.length > 0) {
    nextTracks.push({ property, keyframes: nextKeyframes })
  }
  const nextClip = withAnimations(clip, nextTracks)
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export function clearVisualAnimations(
  state: VisualTimelineState,
  clipId: string,
  property?: string,
): VisualEditResult {
  const label = property ? `清空 ${property} 关键帧` : '清空全部关键帧'
  const clip = findClip(state, clipId)
  if (!clip) return failResult(state, label, '片段不存在')
  const reason = isClipEditable(state, clip)
  if (reason) return failResult(state, label, reason)
  if (!clip.animations || clip.animations.length === 0) {
    return failResult(state, label, '片段没有关键帧')
  }
  const tracks = property
    ? clip.animations.filter((track) => track.property !== property)
    : []
  if (JSON.stringify(tracks) === JSON.stringify(clip.animations)) {
    return failResult(state, label, '未找到对应关键帧轨道')
  }
  const nextClip = withAnimations(clip, tracks)
  return okResult(
    { ...state, clips: state.clips.map((item) => (item.id === clip.id ? nextClip : item)) },
    label,
    { affectedClipIds: [clip.id], affectedTrackIds: [clip.trackId] },
  )
}

export interface AddVisualTrackInput {
  name?: string
  /** R2-C：轨道类型（默认视频轨；subtitle 为文本/字幕轨） */
  kind?: VisualTrackKind
  /** 插入位置（0 最上层）；缺省追加到底部（最低层） */
  index?: number
}

export function addVisualTrack(
  state: VisualTimelineState,
  input: AddVisualTrackInput = {},
): VisualEditResult {
  const kind = input.kind === 'subtitle' ? 'subtitle' : 'video'
  const label = kind === 'subtitle' ? '新增字幕轨' : '新增视频轨'
  const rawIndex = typeof input.index === 'number' && Number.isFinite(input.index) ? Math.round(input.index) : state.tracks.length
  const index = Math.min(state.tracks.length, Math.max(0, rawIndex))
  const track = createVisualTrack(state.tracks.length, input.name, kind)
  const tracks = [...state.tracks.slice(0, index), track, ...state.tracks.slice(index)]
  return okResult(
    { ...state, tracks },
    label,
    {
      affectedTrackIds: [track.id],
      createdTrackId: track.id,
    },
  )
}

export function removeVisualTrack(
  state: VisualTimelineState,
  trackId: string,
  force = false,
): VisualEditResult {
  const label = '删除视频轨'
  const track = findTrack(state, trackId)
  if (!track) return failResult(state, label, '轨道不存在')
  if (track.locked === true && !force) return failResult(state, label, '轨道已锁定')
  const removedClipIds = state.clips.filter((clip) => clip.trackId === trackId).map((clip) => clip.id)
  const tracks = state.tracks.filter((item) => item.id !== trackId)
  const clips = state.clips.filter((clip) => clip.trackId !== trackId)
  return okResult(
    { ...state, tracks, clips },
    label,
    {
      affectedTrackIds: [trackId],
      affectedClipIds: removedClipIds,
      removedClipIds,
    },
  )
}

export function renameVisualTrack(
  state: VisualTimelineState,
  trackId: string,
  name: string,
): VisualEditResult {
  const label = '重命名视频轨'
  const track = findTrack(state, trackId)
  if (!track) return failResult(state, label, '轨道不存在')
  const nextName = name.trim()
  if (!nextName) return failResult(state, label, '轨道名称不能为空')
  if (nextName === track.name) return failResult(state, label, '轨道名称未变化')
  const tracks = state.tracks.map((item) =>
    item.id === trackId ? { ...item, name: nextName } : item,
  )
  return okResult(
    { ...state, tracks },
    label,
    { affectedTrackIds: [trackId] },
  )
}

export function setVisualTrackHidden(
  state: VisualTimelineState,
  trackId: string,
  hidden: boolean,
): VisualEditResult {
  const label = hidden ? '隐藏视频轨' : '显示视频轨'
  const track = findTrack(state, trackId)
  if (!track) return failResult(state, label, '轨道不存在')
  const current = track.hidden === true
  if (current === hidden) return failResult(state, label, '轨道显示状态未变化')
  const tracks = state.tracks.map((item) => {
    if (item.id !== trackId) return item
    if (hidden) return { ...item, hidden: true }
    const next = { ...item }
    delete next.hidden
    return next
  })
  return okResult(
    { ...state, tracks },
    label,
    { affectedTrackIds: [trackId] },
  )
}

export function setVisualTrackLocked(
  state: VisualTimelineState,
  trackId: string,
  locked: boolean,
): VisualEditResult {
  const label = locked ? '锁定视频轨' : '解锁视频轨'
  const track = findTrack(state, trackId)
  if (!track) return failResult(state, label, '轨道不存在')
  const current = track.locked === true
  if (current === locked) return failResult(state, label, '轨道锁定状态未变化')
  const tracks = state.tracks.map((item) => {
    if (item.id !== trackId) return item
    if (locked) return { ...item, locked: true }
    const next = { ...item }
    delete next.locked
    return next
  })
  return okResult(
    { ...state, tracks },
    label,
    { affectedTrackIds: [trackId] },
  )
}

export function moveVisualTrack(
  state: VisualTimelineState,
  trackId: string,
  toIndex: number,
): VisualEditResult {
  const label = '调整视频轨层级'
  const fromIndex = state.tracks.findIndex((track) => track.id === trackId)
  if (fromIndex < 0) return failResult(state, label, '轨道不存在')
  const targetIndex = Math.min(
    state.tracks.length - 1,
    Math.max(0, Math.round(Number.isFinite(toIndex) ? toIndex : fromIndex)),
  )
  if (targetIndex === fromIndex) return failResult(state, label, '轨道层级未变化')
  const tracks = [...state.tracks]
  const [moved] = tracks.splice(fromIndex, 1)
  tracks.splice(targetIndex, 0, moved!)
  return okResult(
    { ...state, tracks },
    label,
    { affectedTrackIds: [trackId] },
  )
}
