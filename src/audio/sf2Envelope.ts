// R0-BQ：SF2 ModEnv 包络形状（纯函数，供离线 Bounce 曲线与实时/单测复用）。
export interface ModEnvelopeShape {
  delaySec: number
  attackSec: number
  holdSec: number
  decaySec: number
  /** 0..1 */
  sustain: number
  releaseSec: number
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function safeSec(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0
}

function envelopeBeforeRelease(env: ModEnvelopeShape, t: number): number {
  const delay = safeSec(env.delaySec)
  const attack = safeSec(env.attackSec)
  const hold = safeSec(env.holdSec)
  const decay = safeSec(env.decaySec)
  const sustain = clamp01(env.sustain)
  if (t <= delay) return 0
  let local = t - delay
  if (local < attack) return attack > 0 ? local / attack : 1
  local -= attack
  if (local < hold) return 1
  local -= hold
  if (local < decay) return decay > 0 ? 1 + (sustain - 1) * (local / decay) : sustain
  return sustain
}

/** 包络值：0..1；noteDurationSec 为 note-on 到 note-off 的时长，之后按 releaseSec 衰减到 0。 */
export function modEnvelopeValueAt(
  env: ModEnvelopeShape,
  t: number,
  noteDurationSec: number,
): number {
  const time = Math.max(0, Number.isFinite(t) ? t : 0)
  const noteDur = safeSec(noteDurationSec)
  const release = safeSec(env.releaseSec)
  if (time < noteDur) return envelopeBeforeRelease(env, time)
  const atRelease = envelopeBeforeRelease(env, noteDur)
  if (release <= 0) return 0
  const rel = (time - noteDur) / release
  if (rel >= 1) return 0
  return clamp01(atRelease * (1 - rel))
}

/** 生成离线 ConstantSource/Curve 采样（覆盖 noteDuration + release，末值 0）。 */
export function buildModEnvelopeCurve(
  env: ModEnvelopeShape,
  noteDurationSec: number,
  points = 128,
): Float32Array {
  const count = Math.max(2, Math.floor(points))
  const noteDur = safeSec(noteDurationSec)
  const total = Math.max(0.001, noteDur + safeSec(env.releaseSec))
  const curve = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const t = (i / (count - 1)) * total
    curve[i] = modEnvelopeValueAt(env, t, noteDur)
  }
  curve[count - 1] = 0
  return curve
}
