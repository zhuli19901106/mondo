// R0-BL / R0-BM / R0-BQ：SF2 pmod/imod 显式调制器 + Note-On 默认调制器求值（纯函数）。
// 源支持 general Velocity(2)/Key(3)/Channel Pressure(13) 与 MIDI CC；Linear/Concave/Convex/Switch 曲线、Direction/Polarity、amtSrc 缩放、Transform 0/2。
// 目标支持 48 initialAttenuation(cB)、17 pan、13 fineTune(cents)、14 coarseTune(semitones)、8 initialFilterFc(cents)、9 initialFilterQ(cB)、6 vibLfoToPitch(cents)。
// 链接调制器与其余目标暂不应用（ignored/unsupported 记录）；不声称完整实现全部 SF2 调制器。

export interface SoundFontModulator {
  /** sfModSrcOper 16-bit 位域 */
  src: number
  /** sfModDestOper：generator id；高位为链接（暂忽略） */
  dest: number
  /** modAmount（signed int16，单位随目标 generator） */
  amount: number
  /** sfModAmtSrcOper：0 表示无第二源（固定比例 1） */
  amtSrc: number
  /** sfModTransOper：0 线性 / 2 绝对值 */
  transform: number
}

export interface SoundFontModulationInput {
  velocity: number
  key: number
  /** MIDI CC 当前值（0..127）；未提供时 CC 源视为不参与求值 */
  cc?: Readonly<Record<number, number>>
  /** MIDI 通道压力（0..127） */
  channelPressure?: number
}

export interface SoundFontModulationBase {
  attenuationCb?: number
  pan?: number
  /** 绝对音高 cents（SF2 initialFilterFc，默认 13500 表示近似直通） */
  filterFcCents?: number
  /** initialFilterQ（centibels） */
  filterQCb?: number
  /** R0-BQ：vibLFOtoPitch 基础值（cents；默认调制器/区域调制器叠加） */
  vibLfoToPitchCents?: number
}

export interface SoundFontModulationResult {
  attenuationCb: number
  pan: number
  coarseTuneSemitones: number
  fineTuneCents: number
  filterFcCents: number
  filterQCb: number
  /** R0-BQ：additional vibLFOtoPitch（cents）from default/zone modulators */
  vibLfoToPitchCents: number
  applied: number
  ignored: number
  unsupportedDestinations: number[]
}

/**
 * SF2 规范 §8.4 默认调制器中本播放器可求值的子集（R0-BQ）：
 * - §8.4.1 velocity → initialAttenuation 960cB（negative concave）
 * - §8.4.2 velocity → initialFilterFc -2400c（negative linear）
 * - §8.4.3 channel pressure → vibLfoToPitch 50c
 * - §8.4.4 CC1 → vibLfoToPitch 50c
 * - §8.4.5 CC7 → initialAttenuation 960cB
 * - §8.4.6 CC10 → pan 500（双极线性，映射到 ±500 声像单位）
 * - §8.4.7 CC11 → initialAttenuation 960cB
 * §8.4.8/§8.4.9（CC91 reverb / CC93 chorus send）与 §8.4.10 pitch wheel → initialPitch
 * 暂不放入列表：发送目标暂不支持；弯音由 LiveInstrumentRuntime 的 ±2 半音弯音路径实现。
 * 缺少对应 CC/通道压力输入时 evaluator 返回 null，调制器被忽略。
 */
export const SF2_DEFAULT_MODULATORS: readonly SoundFontModulator[] = [
  { src: 0x0502, dest: 48, amount: 960, amtSrc: 0, transform: 0 },
  { src: 0x0102, dest: 8, amount: -2400, amtSrc: 0, transform: 0 },
  { src: 0x000d, dest: 6, amount: 50, amtSrc: 0, transform: 0 },
  { src: 0x0081, dest: 6, amount: 50, amtSrc: 0, transform: 0 },
  { src: 0x0587, dest: 48, amount: 960, amtSrc: 0, transform: 0 },
  { src: 0x028a, dest: 17, amount: 500, amtSrc: 0, transform: 0 },
  { src: 0x058b, dest: 48, amount: 960, amtSrc: 0, transform: 0 },
]

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/** SF2 concave 曲线（正向/0..1）：-(20/96)·log10((1-u)^2)，按规范/常见实现近似。 */
function concaveCurve(u: number): number {
  const x = clamp(u, 0, 1)
  if (x >= 1) return 1
  if (x <= 0) return 0
  return clamp((-(20 / 96) * Math.log10((1 - x) * (1 - x))), 0, 1)
}

/** SF2 convex 曲线：concave 的镜像。 */
function convexCurve(u: number): number {
  const x = clamp(u, 0, 1)
  return clamp(1 - concaveCurve(1 - x), 0, 1)
}

/** 求值单个 SF2 调制源；不支持的源/曲线返回 null（调用方忽略该调制器）。 */
export function evaluateSoundFontModulatorSource(
  raw: number,
  input: SoundFontModulationInput,
): number | null {
  if (!Number.isFinite(raw)) return null
  const unsigned = raw & 0xffff
  if (unsigned === 0) return 1
  const isCC = (unsigned & 0x0080) !== 0
  const index = unsigned & 0x007f
  let rawValue: number
  if (isCC) {
    const ccValue = input.cc?.[index]
    if (typeof ccValue !== 'number' || !Number.isFinite(ccValue)) return null
    rawValue = clamp(ccValue / 127, 0, 1)
  } else if (index === 2) rawValue = clamp(input.velocity / 127, 0, 1)
  else if (index === 3) rawValue = clamp(input.key / 127, 0, 1)
  else if (index === 13) {
    if (typeof input.channelPressure !== 'number' || !Number.isFinite(input.channelPressure)) {
      return null
    }
    rawValue = clamp(input.channelPressure / 127, 0, 1)
  } else return null
  const direction = (unsigned & 0x0100) !== 0
  const x = direction ? 1 - rawValue : rawValue
  const type = (unsigned >> 10) & 0x3f
  let y: number
  if (type === 0) y = x
  else if (type === 1) y = concaveCurve(x)
  else if (type === 2) y = convexCurve(x)
  else if (type === 3) y = x >= 0.5 ? 1 : 0
  else return null
  const bipolar = (unsigned & 0x0200) !== 0
  return bipolar ? y * 2 - 1 : y
}

function modulatorIdentity(mod: SoundFontModulator): string {
  return `${mod.src & 0xffff}:${mod.dest & 0xffff}:${mod.amtSrc & 0xffff}`
}

/**
 * 合并默认调制器与 preset/zone 调制器（简化版 §9.5.1）：
 * - 默认调制器先加入；
 * - preset 调制器与已有同 identity 项相加 amount（预设级叠加），否则追加；
 * - instrument zone 调制器同 identity 时替换（可取消/改写默认值），否则追加。
 */
export function mergeSoundFontModulators(
  presetMods?: readonly SoundFontModulator[] | null,
  zoneMods?: readonly SoundFontModulator[] | null,
): SoundFontModulator[] {
  const merged: SoundFontModulator[] = SF2_DEFAULT_MODULATORS.map((mod) => ({ ...mod }))
  const applyPreset = (mod: SoundFontModulator) => {
    const key = modulatorIdentity(mod)
    const index = merged.findIndex((item) => modulatorIdentity(item) === key)
    if (index >= 0) {
      merged[index] = { ...merged[index]!, amount: merged[index]!.amount + mod.amount }
    } else {
      merged.push({ ...mod })
    }
  }
  const applyZone = (mod: SoundFontModulator) => {
    const key = modulatorIdentity(mod)
    const index = merged.findIndex((item) => modulatorIdentity(item) === key)
    if (index >= 0) merged[index] = { ...mod }
    else merged.push({ ...mod })
  }
  for (const mod of presetMods ?? []) applyPreset(mod)
  for (const mod of zoneMods ?? []) applyZone(mod)
  return merged
}

/** SF2 initialFilterFc（绝对 cents）换算 Hz：8.176 × 2^(cents/1200)。 */
export function sf2FilterCutoffHz(cents: number): number {
  const safe = Number.isFinite(cents) ? cents : 13500
  return 8.176 * Math.pow(2, clamp(safe, 1500, 13500) / 1200)
}

/** SF2 时间单位 timecents → 秒（2^(timecents/1200)，钳制 -12000..8000）。 */
export function sf2TimecentsToSeconds(timecents: number): number {
  const safe = Number.isFinite(timecents) ? timecents : -12000
  return Math.pow(2, clamp(safe, -12000, 8000) / 1200)
}

/** SF2 绝对音高 cents（LFO frequency cents 等）→ Hz：8.176 × 2^(cents/1200)。 */
export function sf2AbsoluteCentsToHz(cents: number): number {
  const safe = Number.isFinite(cents) ? cents : 0
  return 8.176 * Math.pow(2, clamp(safe, -16000, 4500) / 1200)
}

/** SF2 initialFilterQ（centibels）近似映射到 Biquad Q（0cB→1，越大共振越强，上限 30）。 */
export function sf2FilterQ(filterQCb: number): number {
  const cb = Number.isFinite(filterQCb) ? filterQCb : 0
  return clamp(Math.pow(10, clamp(cb, 0, 960) / 200), 0.0001, 30)
}

export function applySoundFontModulators(
  modulators: readonly SoundFontModulator[] | null | undefined,
  input: SoundFontModulationInput,
  base: SoundFontModulationBase = {},
): SoundFontModulationResult {
  let attenuationCb = Math.max(0, base.attenuationCb ?? 0)
  let pan = clamp(base.pan ?? 0, -500, 500)
  let coarseTuneSemitones = 0
  let fineTuneCents = 0
  let filterFcCents = clamp(base.filterFcCents ?? 13500, 1500, 13500)
  let filterQCb = clamp(base.filterQCb ?? 0, 0, 960)
  let vibLfoToPitchCents = clamp(base.vibLfoToPitchCents ?? 0, -12000, 12000)
  let applied = 0
  let ignored = 0
  const unsupportedDestinations: number[] = []
  for (const mod of modulators ?? []) {
    if (!mod || mod.src === 0 || (mod.dest & 0x8000) !== 0) {
      ignored++
      continue
    }
    const primary = evaluateSoundFontModulatorSource(mod.src, input)
    if (primary === null) {
      ignored++
      continue
    }
    const amountScale =
      mod.amtSrc === 0 ? 1 : evaluateSoundFontModulatorSource(mod.amtSrc, input)
    if (amountScale === null) {
      ignored++
      continue
    }
    let value = primary * amountScale
    if (mod.transform === 2) value = Math.abs(value)
    else if (mod.transform !== 0) {
      ignored++
      continue
    }
    const delta = mod.amount * value
    if (mod.dest === 48) {
      attenuationCb += delta
      applied++
    } else if (mod.dest === 17) {
      pan += delta
      applied++
    } else if (mod.dest === 14) {
      coarseTuneSemitones += delta
      applied++
    } else if (mod.dest === 13) {
      fineTuneCents += delta
      applied++
    } else if (mod.dest === 8) {
      filterFcCents += delta
      applied++
    } else if (mod.dest === 9) {
      filterQCb += delta
      applied++
    } else if (mod.dest === 6) {
      vibLfoToPitchCents += delta
      applied++
    } else {
      unsupportedDestinations.push(mod.dest)
      ignored++
    }
  }
  return {
    attenuationCb: clamp(attenuationCb, 0, 1440),
    pan: clamp(pan, -500, 500),
    coarseTuneSemitones: clamp(coarseTuneSemitones, -48, 48),
    fineTuneCents: clamp(fineTuneCents, -1200, 1200),
    filterFcCents: clamp(filterFcCents, 1500, 13500),
    filterQCb: clamp(filterQCb, 0, 960),
    vibLfoToPitchCents: clamp(vibLfoToPitchCents, -12000, 12000),
    applied,
    ignored,
    unsupportedDestinations,
  }
}
