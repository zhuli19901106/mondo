// 演奏输入纯数学辅助：音高映射、力度曲线、触点力度估算。

export function clampPerformancePitch(pitch: number): number {
  if (!Number.isFinite(pitch)) return 60
  return Math.max(0, Math.min(127, Math.round(pitch)))
}

export function mapPerformancePitch(
  rawPitch: number,
  options: { octave?: number; transpose?: number; applyTranspose?: boolean } = {},
): number {
  const base = Number.isFinite(rawPitch) ? rawPitch : 60
  if (options.applyTranspose === false) return clampPerformancePitch(base)
  const octave = Number.isFinite(options.octave) ? options.octave! : 0
  const transpose = Number.isFinite(options.transpose) ? options.transpose! : 0
  return clampPerformancePitch(base + octave * 12 + transpose)
}

/** 力度曲线：gamma < 1 更轻触即响，gamma > 1 需要更大原始力度。 */
export function applyVelocityCurve(rawVelocity: number, gamma = 1): number {
  const v = Math.max(0, Math.min(127, Number.isFinite(rawVelocity) ? rawVelocity : 96))
  const g = Number.isFinite(gamma) && gamma > 0 ? Math.max(0.2, Math.min(3, gamma)) : 1
  if (g === 1) return Math.max(1, Math.min(127, Math.round(v)))
  const normalized = Math.pow(v / 127, g)
  return Math.max(1, Math.min(127, Math.round(normalized * 127)))
}

/**
 * 触点/鼠标位置估算原始力度（0–127）：
 * - 以键面纵向位置为主（越靠下越响）；
 * - 触控笔/部分触屏提供 pressure 时混合压力；
 * - 鼠标默认 pressure 0.5，不参与压力项，避免固定过响。
 */
export function velocityFromPointer(options: {
  positionRatio?: number
  pressure?: number
  pressureEnabled?: boolean
  min?: number
  max?: number
}): number {
  const ratio = Math.max(0, Math.min(1, Number.isFinite(options.positionRatio) ? options.positionRatio! : 0.7))
  const positionVelocity = 0.42 + 0.58 * ratio
  let combined = positionVelocity
  if (options.pressureEnabled && Number.isFinite(options.pressure)) {
    const p = Math.max(0, Math.min(1, options.pressure!))
    combined = 0.62 * positionVelocity + 0.38 * Math.max(0.25, p)
  }
  const min = Number.isFinite(options.min) ? options.min! : 28
  const max = Number.isFinite(options.max) ? options.max! : 120
  const lo = Math.min(min, max)
  const hi = Math.max(min, max)
  return Math.max(1, Math.min(127, Math.round(lo + (hi - lo) * combined)))
}
