// R2-B：基础曲线变速（速度关键帧积分 => 源时间映射；预览/导出/提取映射共用）
import { evaluateKeyframes } from './animation'
import type { CurveSample } from './keyframeEditor'
import {
  SPEED_CURVE_MAX,
  SPEED_CURVE_MIN,
  normalizeSpeedCurve,
  type Keyframe,
} from './editingModel'

export interface SpeedCurveClipLike {
  speed?: number
  speedCurve?: readonly Keyframe[]
  duration?: number
}

export function clampSpeedValue(value: unknown, fallback = 1): number {
  const num = typeof value === 'number' ? value : Number(value)
  const base = Number.isFinite(num) ? num : fallback
  const clamped = Math.max(SPEED_CURVE_MIN, Math.min(SPEED_CURVE_MAX, base))
  return Math.round(clamped * 1000) / 1000
}

export function baseSpeedOf(clip: Pick<SpeedCurveClipLike, 'speed'>): number {
  return clampSpeedValue(clip.speed ?? 1, 1)
}

export function speedAtLocalTime(
  clip: SpeedCurveClipLike,
  localTimeSec: number,
): number {
  const curve = clip.speedCurve
  if (curve && curve.length > 0) {
    const sampled = evaluateKeyframes(curve, Number.isFinite(localTimeSec) ? localTimeSec : 0)
    if (sampled !== undefined) return clampSpeedValue(sampled)
  }
  return baseSpeedOf(clip)
}

/**
 * 对 [fromSec, toSec] 片段内局部时间做速度积分（有效源时间跨度）。
 * 固定确定性数值积分（约 120Hz 采样 + 梯形），保证预览/导出/测试一致。
 */
export function integrateClipSpeed(
  clip: SpeedCurveClipLike,
  fromSec: number,
  toSec: number,
): number {
  const duration =
    typeof clip.duration === 'number' && Number.isFinite(clip.duration)
      ? Math.max(0, clip.duration)
      : 0
  const curve = clip.speedCurve
  const a = Math.min(toSec, fromSec)
  const b = Math.max(toSec, fromSec)
  const flipped = toSec < fromSec
  const lo = Number.isFinite(a) ? Math.max(0, a) : 0
  const hi = Number.isFinite(b) ? Math.min(duration > 0 ? duration : b, b) : lo
  if (hi <= lo) return 0
  if (!curve || curve.length === 0) {
    return (hi - lo) * baseSpeedOf(clip) * (flipped ? -1 : 1)
  }
  const steps = Math.max(8, Math.min(2048, Math.ceil((hi - lo) * 120)))
  const step = (hi - lo) / steps
  let sum = 0
  let prev = speedAtLocalTime(clip, lo)
  for (let i = 1; i <= steps; i += 1) {
    const t = lo + step * i
    const current = speedAtLocalTime(clip, t)
    sum += (prev + current) * 0.5 * step
    prev = current
  }
  return sum * (flipped ? -1 : 1)
}

/** 片段完整源跨度（用于提取音频平均速度映射/信息显示） */
export function clipSourceSpan(clip: SpeedCurveClipLike): number {
  const duration =
    typeof clip.duration === 'number' && Number.isFinite(clip.duration)
      ? Math.max(0, clip.duration)
      : 0
  if (duration <= 0) return 0
  return integrateClipSpeed(clip, 0, duration)
}

/** 曲线变速的平均倍率（无曲线则返回标量速度；提取音频跨度为平均映射） */
export function averageSpeedOfClip(clip: SpeedCurveClipLike): number {
  const duration =
    typeof clip.duration === 'number' && Number.isFinite(clip.duration)
      ? Math.max(0, clip.duration)
      : 0
  if (!clip.speedCurve || clip.speedCurve.length === 0 || duration <= 0) {
    return baseSpeedOf(clip)
  }
  return clampSpeedValue(clipSourceSpan(clip) / duration)
}

/** 裁剪速度曲线到 [startSec, endSec] 并平移起点到 0（trim/split 使用） */
export function sliceSpeedCurve(
  curve: readonly Keyframe[] | undefined,
  startSec: number,
  endSec: number,
  fallbackSpeed = 1,
  useReverse = false,
): Keyframe[] | undefined {
  if (!curve || curve.length === 0) return undefined
  const duration = Math.max(0, endSec - startSec)
  if (duration <= 0) return undefined
  const toLocal = (timeSec: number): number => {
    const raw = timeSec - startSec
    return useReverse ? duration - raw : raw
  }
  const mapped: Keyframe[] = curve.map((kf) => ({
    ...kf,
    ...(kf.bezier ? { bezier: [...kf.bezier] as [number, number, number, number] } : {}),
    timeSec: Math.round(toLocal(kf.timeSec) * 10000) / 10000,
  }))
  const startValue = speedAtLocalTime({ speed: fallbackSpeed, speedCurve: curve }, startSec)
  const endValue = speedAtLocalTime({ speed: fallbackSpeed, speedCurve: curve }, endSec)
  const inside = mapped.filter((kf) => kf.timeSec > 1e-6 && kf.timeSec < duration - 1e-6)
  const withStarts = [
    {
      timeSec: 0,
      value: useReverse ? endValue : startValue,
      interpolation: 'linear' as const,
    },
    ...inside,
    {
      timeSec: Math.round(duration * 10000) / 10000,
      value: useReverse ? startValue : endValue,
      interpolation: 'linear' as const,
    },
  ]
  return normalizeSpeedCurve(withStarts)
}

/** 速度曲线内插/替换采样点（UI 添加播放头关键帧值使用） */
export function sampleSpeedCurve(
  curve: readonly Keyframe[] | undefined,
  fallbackSpeed: number,
  durationSec: number,
  samples = 48,
): CurveSample[] {
  const duration = Number.isFinite(durationSec) ? Math.max(0, durationSec) : 0
  const count = Math.max(2, Math.floor(samples))
  const out: CurveSample[] = []
  for (let i = 0; i <= count; i += 1) {
    const timeSec = (duration * i) / count
    out.push({
      timeSec,
      value: speedAtLocalTime({ speed: fallbackSpeed, speedCurve: curve }, timeSec),
    })
  }
  return out
}

export function speedCurvePointAt(
  curve: readonly Keyframe[] | undefined,
  fallbackSpeed: number,
  timeSec: number,
): { timeSec: number; value: number } {
  const time = Math.max(0, Math.round(timeSec * 10000) / 10000)
  const value = speedAtLocalTime({ speed: fallbackSpeed, speedCurve: curve }, time)
  return { timeSec: time, value }
}

export { SPEED_CURVE_MIN, SPEED_CURVE_MAX }
