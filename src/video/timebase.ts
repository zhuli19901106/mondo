// R2-A：视觉时间线帧/时间基础纯函数与吸附（预览/导出/音频对齐共用）。
// 约定：时间线秒为输入（可能未对齐），视觉片段起止统一落在 canvas.frameRate 的帧网格。
import type { Keyframe } from './editingModel'
import { integrateClipSpeed, speedAtLocalTime } from './speedCurve'

export const FALLBACK_FPS = 30

function safeFps(fps: number): number {
  return Number.isFinite(fps) && fps > 0 ? fps : FALLBACK_FPS
}

/** 最近帧（clamp >= 0）；NaN/Infinity 视为 0。 */
export function frameOf(sec: number, fps: number): number {
  const f = safeFps(fps)
  if (!Number.isFinite(sec)) return 0
  return Math.max(0, Math.round(sec * f))
}

export function frameOfFloor(sec: number, fps: number): number {
  const f = safeFps(fps)
  if (!Number.isFinite(sec)) return 0
  return Math.max(0, Math.floor(sec * f))
}

export function frameOfCeil(sec: number, fps: number): number {
  const f = safeFps(fps)
  if (!Number.isFinite(sec)) return 0
  return Math.max(0, Math.ceil(sec * f))
}

export function secOf(frame: number, fps: number): number {
  const f = safeFps(fps)
  if (!Number.isFinite(frame)) return 0
  return Math.max(0, frame) / f
}

/** 将秒吸附到最近帧并返回秒。 */
export function snapToFrame(sec: number, fps: number): number {
  return secOf(frameOf(sec, fps), fps)
}

export function audioSampleCountForFrames(
  frames: number,
  fps: number,
  sampleRate: number,
): number {
  const f = safeFps(fps)
  const sr = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000
  if (!Number.isFinite(frames) || frames <= 0) return 0
  return Math.round((frames / f) * sr)
}

export function durationSecForFrames(frames: number, fps: number): number {
  return secOf(frames, fps)
}

export interface ClipFrameSpan {
  startFrame: number
  endFrame: number
  durationFrames: number
}

/** 片段帧跨度：时长至少 1 帧；输出 endFrame 由 startTime+duration 统一取整避免漂移。 */
export function clipFrameSpan(
  clip: Pick<{ startTime: number; duration: number }, 'startTime' | 'duration'>,
  fps: number,
): ClipFrameSpan {
  const startFrame = frameOf(clip.startTime, fps)
  const endRaw = frameOf(clip.startTime + clip.duration, fps)
  const endFrame = Math.max(startFrame + 1, endRaw)
  return { startFrame, endFrame, durationFrames: endFrame - startFrame }
}

/** 在给定帧上的时间线秒对齐后的片段起点/终点（用于移动/裁剪落盘）。 */
export function clipFrameTimes(
  clip: Pick<{ startTime: number; duration: number }, 'startTime' | 'duration'>,
  fps: number,
): { startTime: number; endTime: number; duration: number; span: ClipFrameSpan } {
  const span = clipFrameSpan(clip, fps)
  const startTime = secOf(span.startFrame, fps)
  const endTime = secOf(span.endFrame, fps)
  return { startTime, endTime, duration: endTime - startTime, span }
}

/** 时间线秒 → 片段源时间（R2-A speed 缺省 1；后续变速直接复用该映射）。 */
export function sourceTimeAt(
  clip: {
    startTime: number
    sourceIn: number
    speed?: number
    speedCurve?: readonly Keyframe[]
    freezeFrame?: boolean
    reverse?: boolean
    duration?: number
  },
  timelineSec: number,
): number {
  if (clip.freezeFrame === true) return Math.max(0, clip.sourceIn)
  const duration =
    typeof clip.duration === 'number' && Number.isFinite(clip.duration)
      ? Math.max(0, clip.duration)
      : 0
  const rawElapsed = timelineSec - clip.startTime
  const elapsed = Math.max(0, Math.min(duration > 0 ? duration : rawElapsed, rawElapsed))
  const integrationClip = {
    speed: clip.speed,
    speedCurve: clip.speedCurve,
    duration: Math.max(duration, elapsed),
  }
  if (clip.reverse === true && duration > 0) {
    if (rawElapsed < 0) {
      const span = integrateClipSpeed(integrationClip, 0, duration)
      return Math.max(0, clip.sourceIn + span + -rawElapsed * speedAtLocalTime(integrationClip, 0))
    }
    const remainSpan = integrateClipSpeed(integrationClip, elapsed, duration)
    return Math.max(0, clip.sourceIn + remainSpan)
  }
  if (rawElapsed <= 0) {
    return Math.max(0, clip.sourceIn + rawElapsed * speedAtLocalTime(integrationClip, 0))
  }
  const inside = integrateClipSpeed(
    integrationClip,
    0,
    duration > 0 ? Math.min(elapsed, duration) : elapsed,
  )
  if (elapsed > duration && duration > 0) {
    return Math.max(
      0,
      clip.sourceIn + inside + (elapsed - duration) * speedAtLocalTime(integrationClip, duration),
    )
  }
  return Math.max(0, clip.sourceIn + inside)
}

/** 导出/渲染帧范围 [startSec,endSec) → 帧数与起止帧（无时长时 frames=0）。 */
export function frameRangeForSeconds(
  startSec: number,
  endSec: number,
  fps: number,
): { startFrame: number; endFrame: number; frameCount: number } {
  const startFrame = frameOf(startSec, fps)
  const endFrame = Math.max(startFrame, frameOf(endSec, fps))
  return { startFrame, endFrame, frameCount: endFrame - startFrame }
}

/** 多个片段的结束时间（秒）；空集合为 0。 */
export function maxClipEndSec(
  clips: Iterable<{ startTime: number; duration: number }>,
): number {
  let maxEnd = 0
  for (const clip of clips) {
    const end = clip.startTime + clip.duration
    if (Number.isFinite(end) && end > maxEnd) maxEnd = end
  }
  return maxEnd
}

export function visualClipEdgeTimes(
  clips: Iterable<{ startTime: number; duration: number }>,
): number[] {
  const edges: number[] = []
  for (const clip of clips) {
    if (Number.isFinite(clip.startTime) && clip.startTime >= 0) edges.push(clip.startTime)
    const end = clip.startTime + clip.duration
    if (Number.isFinite(end) && end >= 0) edges.push(end)
  }
  return edges.sort((a, b) => a - b)
}

export type SnapEdgeKind =
  | 'clip-edge'
  | 'audio-edge'
  | 'midi-edge'
  | 'playhead'
  | 'marker'
  | 'zero'

export interface SnapCandidate {
  timeSec: number
  kind: SnapEdgeKind
  id?: string
  label?: string
}

export interface SnapCandidateInput {
  clipEdges?: ReadonlyArray<number | { timeSec: number; id?: string }>
  audioEdges?: ReadonlyArray<number>
  midiEdges?: ReadonlyArray<number>
  playheadSec?: number | null
  markers?: ReadonlyArray<{ timeSec: number; id?: string; label?: string }>
  includeZero?: boolean
}

/** 收集吸附候选点（片段边/音频边/MIDI 边/播放头/标记/零点）；过滤非有限/负时间。 */
export function buildSnapCandidates(input: SnapCandidateInput): SnapCandidate[] {
  const out: SnapCandidate[] = []
  const add = (
    timeSec: number | undefined | null,
    kind: SnapEdgeKind,
    id?: string,
    label?: string,
  ): void => {
    if (typeof timeSec !== 'number' || !Number.isFinite(timeSec) || timeSec < 0) return
    out.push({ timeSec, kind, ...(id ? { id } : {}), ...(label ? { label } : {}) })
  }
  if (input.includeZero) add(0, 'zero')
  for (const edge of input.clipEdges ?? []) {
    if (typeof edge === 'number') add(edge, 'clip-edge')
    else add(edge.timeSec, 'clip-edge', edge.id)
  }
  for (const edge of input.audioEdges ?? []) add(edge, 'audio-edge')
  for (const edge of input.midiEdges ?? []) add(edge, 'midi-edge')
  if (typeof input.playheadSec === 'number') add(input.playheadSec, 'playhead')
  for (const marker of input.markers ?? []) add(marker.timeSec, 'marker', marker.id, marker.label)
  return out
}

export const DEFAULT_SNAP_THRESHOLD_PX = 8
export const DEFAULT_PX_PER_SEC = 100

export function pixelsToSeconds(pixels: number, pxPerSec: number): number {
  if (!Number.isFinite(pixels) || !Number.isFinite(pxPerSec) || pxPerSec <= 0) return 0
  return pixels / pxPerSec
}

export function secondsToPixels(seconds: number, pxPerSec: number): number {
  if (!Number.isFinite(seconds) || !Number.isFinite(pxPerSec) || pxPerSec <= 0) return 0
  return seconds * pxPerSec
}

export interface SnapOptions {
  fps: number
  /** 像素阈值 → 秒（未给 thresholdSec 时使用；缺省 8px / 100px/s） */
  thresholdPx?: number
  pxPerSec?: number
  /** 直接指定秒阈值（优先于像素换算） */
  thresholdSec?: number
  clipEdges?: boolean
  audioEdges?: boolean
  midiEdges?: boolean
  playhead?: boolean
  markers?: boolean
  zero?: boolean
}

export interface SnapResult {
  /** 最终时间（帧网格对齐、clamp >= 0） */
  timeSec: number
  frame: number
  snapped: boolean
  candidate?: SnapCandidate
  /** 吸附指示线所在时间（秒）；未吸附为 null */
  lineSec: number | null
}

function isSnapKindEnabled(kind: SnapEdgeKind, opts: SnapOptions): boolean {
  switch (kind) {
    case 'clip-edge':
      return opts.clipEdges !== false
    case 'audio-edge':
      return opts.audioEdges !== false
    case 'midi-edge':
      return opts.midiEdges !== false
    case 'playhead':
      return opts.playhead !== false
    case 'marker':
      return opts.markers !== false
    case 'zero':
      return opts.zero !== false
  }
}

/**
 * 时间吸附纯函数：候选点距离 ≤ 阈值则吸附（结果再对齐到帧网格），否则对齐最近帧。
 * 视觉片段始终落帧网格；音频/MIDI 非整帧边吸附时量化到最近帧。
 */
export function snapVisualTime(
  rawSec: number,
  candidates: ReadonlyArray<SnapCandidate>,
  opts: SnapOptions,
): SnapResult {
  const raw = Number.isFinite(rawSec) ? Math.max(0, rawSec) : 0
  const pxPerSec =
    typeof opts.pxPerSec === 'number' && Number.isFinite(opts.pxPerSec) && opts.pxPerSec > 0
      ? opts.pxPerSec
      : DEFAULT_PX_PER_SEC
  const pxThreshold =
    typeof opts.thresholdPx === 'number' && Number.isFinite(opts.thresholdPx) && opts.thresholdPx >= 0
      ? opts.thresholdPx
      : DEFAULT_SNAP_THRESHOLD_PX
  const thresholdSec =
    typeof opts.thresholdSec === 'number' && Number.isFinite(opts.thresholdSec) && opts.thresholdSec >= 0
      ? opts.thresholdSec
      : pixelsToSeconds(pxThreshold, pxPerSec)

  let best: SnapCandidate | undefined
  let bestDistance = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    if (!isSnapKindEnabled(candidate.kind, opts)) continue
    if (!Number.isFinite(candidate.timeSec) || candidate.timeSec < 0) continue
    const distance = Math.abs(candidate.timeSec - raw)
    if (distance <= thresholdSec + 1e-9 && distance < bestDistance - 1e-9) {
      best = candidate
      bestDistance = distance
    }
  }
  if (best) {
    const frame = frameOf(best.timeSec, opts.fps)
    const timeSec = secOf(frame, opts.fps)
    return {
      timeSec,
      frame,
      snapped: true,
      candidate: best,
      lineSec: timeSec,
    }
  }
  const frame = frameOf(raw, opts.fps)
  return { timeSec: secOf(frame, opts.fps), frame, snapped: false, lineSec: null }
}
