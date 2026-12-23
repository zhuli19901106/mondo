// R2-B：关键帧/曲线求值与片段动画解析（预览/导出共用纯函数）
import type { ClipTransform, VisualAudioSettings, VisualClip } from './model'
import { normalizeClipTransform, normalizeVisualAudio } from './model'
import {
  createDefaultVisualFilters,
  normalizeVisualFilters,
  normalizeVisualMask,
  type MaskPoint,
  type AnimationTrack,
  type BezierHandle,
  type BlendMode,
  type Keyframe,
  type KeyframeInterpolation,
  type TransitionDirection,
  type TransitionEasing,
  type TransitionPlacement,
  type TransitionType,
  type VisualFilters,
  type VisualMask,
} from './editingModel'

export interface ResolvedTransition {
  type: TransitionType
  placement: TransitionPlacement
  durationSec: number
  direction: TransitionDirection
  easing: TransitionEasing
  /** 0..1 在转场窗口内的线性进度（in: 0→1；out: 0→1） */
  progress: number
}

export interface ResolvedClipState {
  transform: ClipTransform & { scaleX: number; scaleY: number; blendMode: BlendMode }
  filters: VisualFilters
  audio: VisualAudioSettings
  transition?: ResolvedTransition
  mask?: VisualMask
}

export function easeProgress(easing: TransitionEasing | KeyframeInterpolation, t: number): number {
  const x = Math.max(0, Math.min(1, t))
  switch (easing) {
    case 'hold':
      return 0
    case 'easeIn':
      return x * x
    case 'easeOut':
      return 1 - (1 - x) * (1 - x)
    case 'easeInOut':
      return x < 0.5 ? 2 * x * x : 1 - ((-2 * x + 2) * (-2 * x + 2)) / 2
    default:
      return x
  }
}

/** cubic-bezier(x1,y1,x2,y2) 在 x 处求 y（二分法，确定性） */
export function evaluateBezier(t: number, bezier: BezierHandle | undefined): number {
  if (!bezier) return t
  const x = Math.max(0, Math.min(1, t))
  const [x1, y1, x2, y2] = bezier
  const bez = (u: number, p1: number, p2: number): number => {
    const v = 1 - u
    return 3 * v * v * u * p1 + 3 * v * u * u * p2 + u * u * u
  }
  let lo = 0
  let hi = 1
  for (let i = 0; i < 24; i += 1) {
    const mid = (lo + hi) / 2
    if (bez(mid, x1, x2) < x) lo = mid
    else hi = mid
  }
  return bez((lo + hi) / 2, y1, y2)
}

export function evaluateKeyframes(keyframes: readonly Keyframe[], timeSec: number): number | undefined {
  if (keyframes.length === 0) return undefined
  const t = Number.isFinite(timeSec) ? timeSec : 0
  if (t <= keyframes[0]!.timeSec) return keyframes[0]!.value
  const last = keyframes[keyframes.length - 1]!
  if (t >= last.timeSec) return last.value
  for (let i = 0; i < keyframes.length - 1; i += 1) {
    const a = keyframes[i]!
    const b = keyframes[i + 1]!
    if (t >= a.timeSec && t <= b.timeSec) {
      if (a.interpolation === 'hold') return a.value
      const span = b.timeSec - a.timeSec
      const raw = span <= 1e-9 ? 1 : (t - a.timeSec) / span
      const eased =
        a.interpolation === 'bezier' ? evaluateBezier(raw, a.bezier) : easeProgress(a.interpolation, raw)
      return a.value + (b.value - a.value) * Math.min(1, Math.max(0, eased))
    }
  }
  return last.value
}

export function sampleAnimationTrack(track: AnimationTrack, timeSec: number): number | undefined {
  return evaluateKeyframes(track.keyframes, timeSec)
}

function assignNumericProperty(
  target: {
    transform: Record<string, unknown>
    filters: VisualFilters
    audio: Record<string, unknown>
    mask?: Record<string, unknown>
  },
  property: string,
  value: number,
): void {
  if (property.startsWith('transform.')) {
    const key = property.slice('transform.'.length)
    target.transform[key] = value
  } else if (property.startsWith('filters.')) {
    const key = property.slice('filters.'.length) as keyof VisualFilters
    if (key in target.filters) target.filters[key] = value
  } else if (property.startsWith('audio.')) {
    const key = property.slice('audio.'.length)
    target.audio[key] = value
  } else if (property.startsWith('mask.') && target.mask) {
    const key = property.slice('mask.'.length)
    target.mask[key] = value
  }
}

export function resolveTransitionAtTime(
  clip: Pick<VisualClip, 'transition' | 'duration'>,
  localTimeSec: number,
): ResolvedTransition | undefined {
  const tr = clip.transition
  if (!tr || clip.duration <= 0) return undefined
  const dur = Math.min(tr.durationSec, clip.duration)
  if (dur <= 0) return undefined
  const t = Math.max(0, localTimeSec)
  if (tr.placement === 'in') {
    if (t >= dur) return undefined
    return { ...tr, durationSec: dur, progress: Math.max(0, Math.min(1, t / dur)) }
  }
  const start = clip.duration - dur
  if (t < start) return undefined
  return {
    ...tr,
    durationSec: dur,
    progress: Math.max(0, Math.min(1, (t - start) / dur)),
  }
}

/** 静态/关键帧解析片段在片段内局部时间（秒）的有效变换/滤镜/音频/转场 */
export function resolveMaskPathAtTime(
  mask: VisualMask,
  localTimeSec: number,
): VisualMask {
  const keyframes = mask.pathKeyframes
  if (!keyframes || keyframes.length === 0) return mask
  const t = Number.isFinite(localTimeSec) ? Math.max(0, localTimeSec) : 0
  if (t <= keyframes[0]!.timeSec) {
    return { ...mask, points: keyframes[0]!.points.map((p) => ({ ...p })) }
  }
  const last = keyframes[keyframes.length - 1]!
  if (t >= last.timeSec) {
    return { ...mask, points: last.points.map((p) => ({ ...p })) }
  }
  for (let i = 0; i < keyframes.length - 1; i += 1) {
    const a = keyframes[i]!
    const b = keyframes[i + 1]!
    if (t >= a.timeSec && t <= b.timeSec) {
      const span = b.timeSec - a.timeSec
      const p = span <= 1e-9 ? 0 : (t - a.timeSec) / span
      const count = Math.min(a.points.length, b.points.length)
      const points: MaskPoint[] = []
      for (let index = 0; index < count; index += 1) {
        const pa = a.points[index]!
        const pb = b.points[index]!
        points.push({
          x: Math.round((pa.x + (pb.x - pa.x) * p) * 10000) / 10000,
          y: Math.round((pa.y + (pb.y - pa.y) * p) * 10000) / 10000,
        })
      }
      return { ...mask, points }
    }
  }
  return mask
}

export function resolveVisualClipAtTime(
  clip: VisualClip,
  localTimeSec: number,
): ResolvedClipState {
  const transformRaw: Record<string, unknown> = { ...clip.transform, crop: { ...clip.transform.crop } }
  const filters = normalizeVisualFilters(clip.filters ?? createDefaultVisualFilters())
  const audioRaw: Record<string, unknown> =
    clip.kind === 'video' ? { ...normalizeVisualAudio(clip.audio) } : { muted: true, gain: 0 }
  const maskRaw: Record<string, unknown> | undefined = clip.mask
    ? { ...clip.mask, ...(clip.mask.points ? { points: clip.mask.points.map((point) => ({ ...point })) } : {}) }
    : undefined
  for (const track of clip.animations ?? []) {
    const value = sampleAnimationTrack(track, localTimeSec)
    if (value === undefined) continue
    assignNumericProperty(
      { transform: transformRaw, filters, audio: audioRaw, ...(maskRaw ? { mask: maskRaw } : {}) },
      track.property,
      value,
    )
  }
  const normalizedTransform = normalizeClipTransform(transformRaw)
  const transform = {
    ...normalizedTransform,
    scaleX: normalizedTransform.scaleX ?? 1,
    scaleY: normalizedTransform.scaleY ?? 1,
    blendMode: normalizedTransform.blendMode ?? 'normal',
  }
  const audio =
    clip.kind === 'video' ? normalizeVisualAudio(audioRaw) : { muted: true, gain: 0, }
  const resolvedMaskRaw = maskRaw ? normalizeVisualMask(maskRaw) : undefined
  const resolvedMask = resolvedMaskRaw ? resolveMaskPathAtTime(resolvedMaskRaw, localTimeSec) : undefined
  return {
    transform,
    filters: normalizeVisualFilters(filters),
    audio,
    ...(resolveTransitionAtTime(clip, localTimeSec)
      ? { transition: resolveTransitionAtTime(clip, localTimeSec)! }
      : {}),
    ...(resolvedMask ? { mask: resolvedMask } : {}),
  }
}

/** 读取某可动画属性在片段内局部时间的解析值（含关键帧曲线；UI 曲线编辑/播放头添加使用） */
export function getResolvedAnimatableValue(
  clip: VisualClip,
  property: string,
  localTimeSec: number,
): number {
  const resolved = resolveVisualClipAtTime(clip, localTimeSec)
  if (property.startsWith('transform.')) {
    const key = property.slice('transform.'.length)
    const value = (resolved.transform as unknown as Record<string, unknown>)[key]
    return typeof value === 'number' ? value : 0
  }
  if (property.startsWith('filters.')) {
    const key = property.slice('filters.'.length) as keyof VisualFilters
    return resolved.filters[key] ?? 0
  }
  if (property.startsWith('audio.')) {
    const key = property.slice('audio.'.length) as keyof VisualAudioSettings
    const value = resolved.audio[key]
    return typeof value === 'number' ? value : 0
  }
  if (property.startsWith('mask.')) {
    const key = property.slice('mask.'.length)
    const value = (resolved.mask as unknown as Record<string, unknown> | undefined)?.[key]
    return typeof value === 'number' ? value : 0
  }
  return 0
}

/** 读取某个可动画属性在片段上的静态值（UI/测试/关键帧面板使用） */
export function getClipAnimatableValue(clip: VisualClip, property: string): number {
  const resolved = resolveClipStateWithoutAnimations(clip)
  if (property.startsWith('transform.')) {
    const key = property.slice('transform.'.length)
    const value = (resolved.transform as unknown as Record<string, unknown>)[key]
    return typeof value === 'number' ? value : 0
  }
  if (property.startsWith('filters.')) {
    const key = property.slice('filters.'.length) as keyof VisualFilters
    return resolved.filters[key] ?? 0
  }
  if (property.startsWith('audio.')) {
    const key = property.slice('audio.'.length) as keyof VisualAudioSettings
    const value = resolved.audio[key]
    return typeof value === 'number' ? value : 0
  }
  if (property.startsWith('mask.')) {
    const key = property.slice('mask.'.length)
    const value = (resolved.mask as unknown as Record<string, unknown> | undefined)?.[key]
    return typeof value === 'number' ? value : 0
  }
  return 0
}

function resolveClipStateWithoutAnimations(clip: VisualClip): ResolvedClipState {
  const normalizedTransform = normalizeClipTransform(clip.transform)
  return {
    transform: {
      ...normalizedTransform,
      scaleX: normalizedTransform.scaleX ?? 1,
      scaleY: normalizedTransform.scaleY ?? 1,
      blendMode: normalizedTransform.blendMode ?? 'normal',
    },
    filters: normalizeVisualFilters(clip.filters ?? createDefaultVisualFilters()),
    audio: clip.kind === 'video' ? normalizeVisualAudio(clip.audio) : { muted: true, gain: 0 },
    ...(clip.mask ? { mask: normalizeVisualMask(clip.mask) } : {}),
  }
}
