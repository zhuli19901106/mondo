// R2-B：关键帧曲线编辑器纯函数辅助（属性范围、帧吸附、曲线采样）
import { evaluateKeyframes } from './animation'
import {
  normalizeAnimationTrack,
  type Keyframe,
} from './editingModel'

export interface AnimatablePropertyMeta {
  label: string
  min: number
  max: number
  step: number
  /** fixed：固定范围；auto：按关键帧/静态值自适应 */
  range: 'fixed' | 'auto'
  unit?: string
}

const FIXED_RANGES: Record<string, AnimatablePropertyMeta> = {
  'transform.opacity': { label: '不透明度', min: 0, max: 1, step: 0.01, range: 'fixed' },
  'transform.scale': { label: '缩放', min: 0.01, max: 8, step: 0.01, range: 'fixed' },
  'transform.scaleX': { label: '缩放 X', min: 0.01, max: 8, step: 0.01, range: 'fixed' },
  'transform.scaleY': { label: '缩放 Y', min: 0.01, max: 8, step: 0.01, range: 'fixed' },
  'transform.anchorX': { label: '锚点 X', min: 0, max: 1, step: 0.01, range: 'fixed' },
  'transform.anchorY': { label: '锚点 Y', min: 0, max: 1, step: 0.01, range: 'fixed' },
  'transform.x': { label: '位置 X', min: -100000, max: 100000, step: 1, range: 'auto', unit: 'px' },
  'transform.y': { label: '位置 Y', min: -100000, max: 100000, step: 1, range: 'auto', unit: 'px' },
  'transform.rotation': { label: '旋转', min: -3600, max: 3600, step: 0.5, range: 'auto', unit: '°' },
  'audio.gain': { label: '音量', min: 0, max: 2, step: 0.01, range: 'fixed' },
  'audio.fadeIn': { label: '淡入', min: 0, max: 10, step: 0.05, range: 'fixed', unit: 's' },
  'audio.fadeOut': { label: '淡出', min: 0, max: 10, step: 0.05, range: 'fixed', unit: 's' },
  'filters.brightness': { label: '亮度', min: -1, max: 1, step: 0.01, range: 'fixed' },
  'filters.contrast': { label: '对比度', min: -1, max: 1, step: 0.01, range: 'fixed' },
  'filters.saturation': { label: '饱和度', min: -1, max: 1, step: 0.01, range: 'fixed' },
  'filters.temperature': { label: '色温', min: -1, max: 1, step: 0.01, range: 'fixed' },
  'filters.tint': { label: '色调', min: -1, max: 1, step: 0.01, range: 'fixed' },
  'filters.blur': { label: '模糊', min: 0, max: 50, step: 0.1, range: 'fixed', unit: 'px' },
  'filters.vignette': { label: '暗角', min: 0, max: 1, step: 0.01, range: 'fixed' },
  'filters.grain': { label: '噪点', min: 0, max: 1, step: 0.01, range: 'fixed' },
}

export function getAnimatablePropertyMeta(property: string): AnimatablePropertyMeta {
  return (
    FIXED_RANGES[property] ?? {
      label: property,
      min: -100000,
      max: 100000,
      step: 1,
      range: 'auto',
    }
  )
}

export function snapKeyframeTimeToFrame(timeSec: number, fps: number): number {
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30
  const safeTime = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0
  return Math.round(Math.round(safeTime * safeFps) / safeFps * 10000) / 10000
}

export function clampKeyframeValue(property: string, value: number): number {
  const meta = getAnimatablePropertyMeta(property)
  const safe = Number.isFinite(value) ? value : 0
  const clamped = Math.max(meta.min, Math.min(meta.max, safe))
  const stepDigits = meta.step >= 1 ? 0 : meta.step >= 0.1 ? 1 : 2
  const factor = 10 ** Math.max(stepDigits, 4)
  return Math.round(clamped * factor) / factor
}

export interface CurveRange {
  min: number
  max: number
}

export function resolveKeyframeCurveRange(
  property: string,
  values: readonly number[],
): CurveRange {
  const meta = getAnimatablePropertyMeta(property)
  if (meta.range === 'fixed') return { min: meta.min, max: meta.max }
  const finite = values.filter((value) => Number.isFinite(value))
  if (finite.length === 0) return { min: 0, max: 1 }
  let lo = Math.min(...finite)
  let hi = Math.max(...finite)
  // x/y/旋转围绕 0 对称更易读，且至少给 ±1 余量避免单点曲线贴边
  if (Math.abs(lo) > Math.abs(hi)) hi = Math.abs(lo)
  else lo = -Math.abs(hi)
  if (hi - lo < 1e-6) {
    lo -= 1
    hi += 1
  } else {
    const pad = (hi - lo) * 0.15
    lo -= pad
    hi += pad
  }
  return { min: lo, max: hi }
}

export interface CurveSample {
  timeSec: number
  value: number
}

export function sampleKeyframeCurve(
  keyframes: readonly Keyframe[],
  baseValue: number,
  durationSec: number,
  samples = 64,
): CurveSample[] {
  const duration = Number.isFinite(durationSec) ? Math.max(0, durationSec) : 0
  const count = Math.max(2, Math.floor(samples))
  const pts: CurveSample[] = []
  for (let i = 0; i <= count; i += 1) {
    const timeSec = (duration * i) / count
    const value = evaluateKeyframes(keyframes, timeSec) ?? baseValue
    pts.push({ timeSec, value })
  }
  return pts
}

export function withUpdatedKeyframe(
  keyframe: Keyframe,
  patch: Partial<Pick<Keyframe, 'timeSec' | 'value' | 'interpolation' | 'bezier'>>,
): Keyframe {
  return {
    ...keyframe,
    ...patch,
    ...(patch.bezier ? { bezier: [...patch.bezier] as Keyframe['bezier'] } : {}),
  }
}

export function cloneKeyframe(keyframe: Keyframe): Keyframe {
  return {
    ...keyframe,
    ...(keyframe.bezier ? { bezier: [...keyframe.bezier] as [number, number, number, number] } : {}),
  }
}

/** 为缺失/重复 id 的关键帧补齐稳定 id（拖拽/多选/复制粘贴使用） */
export function ensureKeyframeIds(
  keyframes: readonly Keyframe[],
  prefix = 'kf',
): Keyframe[] {
  const used = new Set<string>()
  const out: Keyframe[] = []
  keyframes.forEach((kf, index) => {
    const base =
      typeof kf.id === 'string' && kf.id.trim() && !used.has(kf.id)
        ? kf.id
        : `${prefix}_${index}_${Math.round(kf.timeSec * 10000)}_${Math.round(kf.value * 10000)}`
    let id = base
    let suffix = 1
    while (used.has(id)) {
      suffix += 1
      id = `${base}_${suffix}`
    }
    used.add(id)
    out.push({ ...cloneKeyframe(kf), id })
  })
  return out
}

export interface KeyframeClipboard {
  property: string
  keyframes: Keyframe[]
  anchorTimeSec: number
}

export function collectKeyframeClipboard(
  keyframes: readonly Keyframe[],
  selectedIds: readonly string[],
  property: string,
): KeyframeClipboard | null {
  const selectedSet = new Set(selectedIds)
  const picked = keyframes.filter((kf) => kf.id && selectedSet.has(kf.id))
  const source = picked.length > 0 ? picked : keyframes
  if (source.length === 0) return null
  const copied = source.map(cloneKeyframe)
  const anchorTimeSec = Math.min(...copied.map((kf) => kf.timeSec))
  return { property, keyframes: copied, anchorTimeSec }
}

export function pasteKeyframesAt(
  existing: readonly Keyframe[],
  clipboard: KeyframeClipboard,
  atTimeSec: number,
  options: { property: string; durationSec: number; fps: number },
): Keyframe[] {
  const duration = Math.max(0, options.durationSec)
  const anchor = snapKeyframeTimeToFrame(
    Math.max(0, Math.min(duration, atTimeSec)),
    options.fps,
  )
  const delta = anchor - clipboard.anchorTimeSec
  const pasted = clipboard.keyframes.map((kf, index) => {
    const timeSec = snapKeyframeTimeToFrame(
      Math.max(0, Math.min(duration, kf.timeSec + delta)),
      options.fps,
    )
    const value =
      clipboard.property === options.property
        ? kf.value
        : clampKeyframeValue(options.property, kf.value)
    const copied = cloneKeyframe(kf)
    return {
      ...copied,
      id: `paste_${index}_${Math.round(timeSec * 10000)}_${Math.round(value * 10000)}`,
      timeSec,
      value: clampKeyframeValue(options.property, value),
    }
  })
  const pastedTimes = pasted.map((kf) => kf.timeSec)
  const kept = existing.filter(
    (kf) => !pastedTimes.some((time) => Math.abs(time - kf.timeSec) < 0.0001),
  )
  const normalized = normalizeAnimationTrack({
    property: options.property,
    keyframes: [...kept.map(cloneKeyframe), ...pasted],
  })
  return normalized?.keyframes ?? []
}

export function dragKeyframes(
  original: readonly Keyframe[],
  selectedIds: readonly string[],
  deltaTimeSec: number,
  deltaValue: number,
  options: { property: string; durationSec: number; fps: number },
): Keyframe[] {
  const selected = new Set(selectedIds)
  const duration = Math.max(0, options.durationSec)
  const moved = original.map((kf) => {
    if (!kf.id || !selected.has(kf.id)) return cloneKeyframe(kf)
    const timeSec = snapKeyframeTimeToFrame(
      Math.max(0, Math.min(duration, kf.timeSec + deltaTimeSec)),
      options.fps,
    )
    const value = clampKeyframeValue(options.property, kf.value + deltaValue)
    return { ...cloneKeyframe(kf), timeSec, value }
  })
  const normalized = normalizeAnimationTrack({
    property: options.property,
    keyframes: moved,
  })
  return normalized?.keyframes ?? []
}
