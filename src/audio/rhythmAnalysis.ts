// 音频速度 / 拍号自动估计（A4-2a 首切片）：纯本地确定性启发式，不依赖模型/网络。
// 基于能量起音包络自相关 + 拍点梳状评分估计 BPM；按小节起点重音对比估计候选拍号。
// 输出为“建议”，UI 需用户确认后手动应用，不自动修改工程。

import type { TimeSignature } from './Clip'

export interface RhythmCandidate {
  bpm: number
  confidence: number
}

export interface MeterCandidate {
  timeSignature: TimeSignature
  confidence: number
}

export interface RhythmEstimate {
  durationSec: number
  bpm: number | null
  bpmConfidence: number
  timeSignature: TimeSignature | null
  timeSignatureConfidence: number
  bpmCandidates: RhythmCandidate[]
  timeSignatureCandidates: MeterCandidate[]
  onsetCount: number
  warnings: string[]
}

export interface RhythmAnalysisOptions {
  offsetSec?: number
  durationSec?: number
  minBpm?: number
  maxBpm?: number
}

interface MeterDef {
  timeSignature: TimeSignature
  beats: number
  beatType: number
  /** 先验偏好（4/4 最常用，6/8 与 7/8 需要更强证据） */
  prior: number
}

const METER_DEFS: MeterDef[] = [
  { timeSignature: '4/4', beats: 4, beatType: 4, prior: 1 },
  { timeSignature: '3/4', beats: 3, beatType: 4, prior: 0.94 },
  { timeSignature: '6/8', beats: 6, beatType: 8, prior: 0.7 },
  { timeSignature: '7/8', beats: 7, beatType: 8, prior: 0.62 },
]

const HOP_SEC = 0.01
const WINDOW_SEC = 0.02

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function monoSlice(
  input: Float32Array,
  sampleRate: number,
  offsetSec: number,
  durationSec: number,
): Float32Array {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return new Float32Array(0)
  const total = input.length
  const start = Math.max(0, Math.min(total, Math.floor((Number.isFinite(offsetSec) ? offsetSec : 0) * sampleRate)))
  const maxLen = Math.max(0, total - start)
  const requested = Number.isFinite(durationSec) && durationSec > 0
    ? Math.floor(durationSec * sampleRate)
    : maxLen
  const end = Math.min(total, start + Math.max(0, Math.min(maxLen, requested)))
  if (end <= start) return new Float32Array(0)
  return input.subarray(start, end)
}

function emptyEstimate(durationSec: number, warnings: string[]): RhythmEstimate {
  return {
    durationSec: round3(Math.max(0, durationSec)),
    bpm: null,
    bpmConfidence: 0,
    timeSignature: null,
    timeSignatureConfidence: 0,
    bpmCandidates: [],
    timeSignatureCandidates: [],
    onsetCount: 0,
    warnings,
  }
}

interface OnsetFeatures {
  onset: Float32Array
  energy: Float64Array
  fps: number
  frameCount: number
  onsetCount: number
  transientRatio: number
}

function computeOnsetEnvelope(
  samples: Float32Array,
  sampleRate: number,
): OnsetFeatures {
  const hop = Math.max(1, Math.round(sampleRate * HOP_SEC))
  const window = Math.max(hop + 1, Math.round(sampleRate * WINDOW_SEC))
  if (samples.length < window + hop) {
    return {
      onset: new Float32Array(0),
      energy: new Float64Array(0),
      fps: sampleRate / hop,
      frameCount: 0,
      onsetCount: 0,
      transientRatio: 0,
    }
  }
  const frameCount = Math.floor((samples.length - window) / hop) + 1
  const energy = new Float64Array(frameCount)
  let meanEnergy = 0
  for (let f = 0; f < frameCount; f += 1) {
    const start = f * hop
    let sum = 0
    for (let i = 0; i < window; i += 1) {
      const v = samples[start + i] ?? 0
      sum += v * v
    }
    const rms = Math.sqrt(sum / window)
    energy[f] = rms
    meanEnergy += rms
  }
  meanEnergy /= Math.max(1, frameCount)
  const flux = new Float32Array(frameCount)
  let peakFlux = 0
  for (let f = 0; f < frameCount; f += 1) {
    const diff = f > 0 ? Math.max(0, energy[f]! - energy[f - 1]!) : energy[0] ?? 0
    flux[f] = diff
    if (diff > peakFlux) peakFlux = diff
  }
  const transientRatio = meanEnergy > 1e-9 ? peakFlux / meanEnergy : 0
  if (peakFlux <= 1e-9) {
    return {
      onset: new Float32Array(frameCount),
      energy: Float64Array.from(energy),
      fps: sampleRate / hop,
      frameCount,
      onsetCount: 0,
      transientRatio: 0,
    }
  }
  // 第一帧（常是开头重音）没有前序能量，按 85% 分位（排除单个离群最大值）归一化，
  // 避免开头重音把后续小节重音压得过低；3 点膨胀容许 10ms 帧网格与分数拍周期 ±1 帧抖动。
  const positive = Array.from(flux)
    .filter((v) => v > peakFlux * 0.05)
    .sort((a, b) => a - b)
  const refFlux =
    positive.length > 1
      ? positive[Math.min(positive.length - 2, Math.floor(positive.length * 0.85))]!
      : peakFlux
  const normalizeFlux = refFlux > 1e-9 ? refFlux : peakFlux
  const onset = new Float32Array(frameCount)
  for (let f = 0; f < frameCount; f += 1) {
    const left = f > 0 ? flux[f - 1]! * 0.65 : 0
    const center = flux[f]!
    const right = f + 1 < frameCount ? flux[f + 1]! * 0.65 : 0
    onset[f] = Math.min(1, Math.max(left, center, right) / normalizeFlux)
  }
  let onsetCount = 0
  let lastPeakFrame = -100
  for (let f = 0; f < frameCount; f += 1) {
    if (
      onset[f]! > 0.22 &&
      onset[f]! >= (f > 0 ? onset[f - 1]! : 0) &&
      onset[f]! >= (f + 1 < frameCount ? onset[f + 1]! : 0) &&
      f - lastPeakFrame >= 3
    ) {
      onsetCount += 1
      lastPeakFrame = f
    }
  }
  return {
    onset,
    energy: Float64Array.from(energy),
    fps: sampleRate / hop,
    frameCount,
    onsetCount,
    transientRatio,
  }
}

function sampleOnsetWindow(onset: Float32Array, frame: number): number {
  const center = Math.round(frame)
  let max = 0
  for (let d = -2; d <= 2; d += 1) {
    const i = center + d
    if (i >= 0 && i < onset.length) {
      const value = onset[i]!
      if (value > max) max = value
    }
  }
  return max
}

function sampleEnergyWindow(energy: Float64Array, frame: number): number {
  const center = Math.round(frame)
  let max = 0
  for (let d = -3; d <= 3; d += 1) {
    const i = center + d
    if (i >= 0 && i < energy.length) {
      const value = energy[i]!
      if (value > max) max = value
    }
  }
  return max
}

function estimateTempo(
  features: OnsetFeatures,
  minBpm: number,
  maxBpm: number,
): { bpm: number | null; confidence: number; candidates: RhythmCandidate[]; periodFrames: number; acf: Float64Array } {
  const { onset, fps } = features
  const n = onset.length
  const maxLag = Math.min(n - 2, Math.max(1, Math.ceil((60 / minBpm) * fps) + 1))
  const acf = new Float64Array(maxLag + 1)
  if (n < 8 || maxLag < 2) {
    return { bpm: null, confidence: 0, candidates: [], periodFrames: 0, acf }
  }
  let meanOnset = 0
  for (let i = 0; i < n; i += 1) meanOnset += onset[i]!
  meanOnset /= Math.max(1, n)
  const centered = new Float64Array(n)
  for (let i = 0; i < n; i += 1) centered[i] = onset[i]! - meanOnset
  for (let lag = 1; lag <= maxLag; lag += 1) {
    let dot = 0
    let e1 = 0
    let e2 = 0
    const limit = n - lag
    for (let t = 0; t < limit; t += 1) {
      const a = centered[t]!
      const b = centered[t + lag]!
      dot += a * b
      e1 += a * a
      e2 += b * b
    }
    const denom = Math.sqrt(e1 * e2)
    acf[lag] = denom > 1e-12 ? clamp(dot / denom, -1, 1) : 0
  }
  const acfAt = (lag: number): number => {
    if (lag < 1 || lag > maxLag) return 0
    const i0 = Math.floor(lag)
    const i1 = Math.min(maxLag, i0 + 1)
    const frac = lag - i0
    return Math.max(0, acf[i0]! + (acf[i1]! - acf[i0]!) * frac)
  }
  const combWeights = [1, 0.5, 0.33, 0.25]
  const bpmMin = Math.max(30, Math.round(minBpm))
  const bpmMax = Math.min(260, Math.round(maxBpm))
  const scores = new Float64Array(bpmMax - bpmMin + 1)
  for (let bpm = bpmMin; bpm <= bpmMax; bpm += 1) {
    const period = (60 / bpm) * fps
    let sum = 0
    let weightSum = 0
    for (let k = 1; k <= 4; k += 1) {
      const lag = period * k
      if (lag > maxLag) break
      const w = k <= combWeights.length ? combWeights[k - 1]! : 1 / k
      sum += w * acfAt(lag)
      weightSum += w
    }
    const comb = weightSum > 0 ? sum / weightSum : 0
    const prior = Math.exp(-0.5 * Math.pow(Math.log(bpm / 110) / 0.62, 2))
    scores[bpm - bpmMin] = comb * (0.75 + 0.25 * prior)
  }
  // 选取局部峰值并按分数排序
  const peaks: Array<{ bpm: number; score: number }> = []
  for (let i = 0; i < scores.length; i += 1) {
    const value = scores[i]!
    const prev = i > 0 ? scores[i - 1]! : -Infinity
    const next = i + 1 < scores.length ? scores[i + 1]! : -Infinity
    if (value >= prev && value >= next && value > 0) {
      peaks.push({ bpm: bpmMin + i, score: value })
    }
  }
  peaks.sort((a, b) => b.score - a.score || a.bpm - b.bpm)
  const picked: typeof peaks = []
  for (const peak of peaks) {
    if (picked.some((item) => Math.abs(item.bpm - peak.bpm) <= 3)) continue
    picked.push(peak)
    if (picked.length >= 3) break
  }
  if (picked.length === 0) {
    return { bpm: null, confidence: 0, candidates: [], periodFrames: 0, acf }
  }
  const top = picked[0]!
  const confidence = clamp((top.score - 0.12) / 0.62, 0, 1)
  if (top.score < 0.22) {
    return { bpm: null, confidence: 0, candidates: [], periodFrames: 0, acf }
  }
  // 抛物线插值细化峰值位置，避免整数 BPM 误差在数拍后累积成相位漂移
  const peakIndex = top.bpm - bpmMin
  const y0 = peakIndex > 0 ? scores[peakIndex - 1]! : top.score
  const y1 = scores[peakIndex]!
  const y2 = peakIndex + 1 < scores.length ? scores[peakIndex + 1]! : top.score
  const denom = y0 - 2 * y1 + y2
  const delta = Math.abs(denom) > 1e-9 ? clamp((0.5 * (y0 - y2)) / denom, -0.5, 0.5) : 0
  const refinedBpm = clamp(top.bpm + delta, bpmMin, bpmMax)
  const candidates: RhythmCandidate[] = picked.map((peak) => ({
    bpm: peak.bpm,
    confidence: clamp((peak.score - 0.12) / 0.62, 0, 1),
  }))
  return {
    bpm: Math.round(refinedBpm),
    confidence,
    candidates,
    periodFrames: (60 / refinedBpm) * fps,
    acf,
  }
}

function estimateMeters(
  features: OnsetFeatures,
  bpm: number,
  periodFrames: number,
): { timeSignature: TimeSignature | null; confidence: number; candidates: MeterCandidate[] } {
  const { onset, energy, fps } = features
  if (!Number.isFinite(bpm) || bpm <= 0 || periodFrames <= 0) {
    return { timeSignature: null, confidence: 0, candidates: [] }
  }
  // 先按估计拍周期采样每个拍点的起音强度序列（相位搜索 + ±2 帧窗容忍帧网格抖动），
  // 再比较各候选小节长度（拍数）下重音序列的自相关：强拍重音循环越吻合分数越高。
  const phaseSteps = Math.max(8, Math.round(periodFrames * 2))
  let bestPhase = 0
  let bestPhaseScore = -Infinity
  for (let step = 0; step < phaseSteps; step += 1) {
    const phase = (step / phaseSteps) * periodFrames
    let sum = 0
    let count = 0
    for (let t = phase; t < onset.length; t += periodFrames) {
      sum += sampleOnsetWindow(onset, t)
      count += 1
    }
    const score = count > 0 ? sum / count : 0
    if (score > bestPhaseScore) {
      bestPhaseScore = score
      bestPhase = phase
    }
  }
  const energies: number[] = []
  for (let t = bestPhase; t < onset.length; t += periodFrames) {
    energies.push(sampleEnergyWindow(energy, t))
  }
  if (energies.length < 4) {
    return { timeSignature: null, confidence: 0, candidates: [] }
  }
  const meanEnergy = energies.reduce((sum, value) => sum + value, 0) / energies.length
  const centered = energies.map((value) => value - meanEnergy)
  const centeredAt = (index: number): number => {
    const i0 = Math.floor(index)
    const i1 = Math.min(centered.length - 1, i0 + 1)
    const frac = index - i0
    return (centered[i0] ?? 0) * (1 - frac) + (centered[i1] ?? 0) * frac
  }
  const autocorrAtBeatLag = (lagBeats: number): number => {
    if (lagBeats <= 0 || lagBeats > centered.length - 2) return 0
    let dot = 0
    let e1 = 0
    let e2 = 0
    let count = 0
    for (let k = 0; k + lagBeats <= centered.length - 1; k += 1) {
      const a = centeredAt(k)
      const b = centeredAt(k + lagBeats)
      dot += a * b
      e1 += a * a
      e2 += b * b
      count += 1
    }
    if (count < 2) return 0
    const denom = Math.sqrt(e1 * e2)
    return denom > 1e-12 ? clamp(dot / denom, -1, 1) : 0
  }
  const raw = METER_DEFS.map((def) => {
    const barBeats = def.beats * (4 / def.beatType)
    const corr = Math.max(0, autocorrAtBeatLag(barBeats))
    const score = corr * def.prior
    return { def, score, base: corr }
  }).sort((a, b) => b.score - a.score || a.def.prior - b.def.prior)
  const top = raw[0]!
  const second = raw[1]
  const separation = second
    ? Math.max(0, (top.score - second.score) / Math.max(top.score, 1e-6))
    : 0.25
  const confidence = clamp(
    0.55 * clamp(top.base / 0.75, 0, 1) + 0.45 * separation,
    0,
    1,
  )
  const candidates: MeterCandidate[] = raw.slice(0, 3).map((item) => ({
    timeSignature: item.def.timeSignature,
    confidence: clamp(
      (item.score / Math.max(top.score, 1e-6)) * confidence,
      0,
      1,
    ),
  }))
  if (top.base < 0.16) {
    return { timeSignature: null, confidence: 0, candidates: [] }
  }
  return {
    timeSignature: top.def.timeSignature,
    confidence,
    candidates,
  }
}

export function analyzeRhythmPcm(
  inputSamples: Float32Array,
  sampleRate: number,
  options: RhythmAnalysisOptions = {},
): RhythmEstimate {
  if (!(inputSamples instanceof Float32Array) || inputSamples.length === 0) {
    return emptyEstimate(0, ['音频为空，无法估计速度/拍号。'])
  }
  const offsetSec = Math.max(0, options.offsetSec ?? 0)
  const durationSec = options.durationSec && options.durationSec > 0 ? options.durationSec : undefined
  const samples = monoSlice(inputSamples, sampleRate, offsetSec, durationSec ?? NaN)
  const effectiveDuration = samples.length / Math.max(1, sampleRate)
  if (effectiveDuration < 1.2) {
    return emptyEstimate(effectiveDuration, ['音频过短，无法可靠估计速度/拍号。'])
  }
  const features = computeOnsetEnvelope(samples, sampleRate)
  if (features.frameCount === 0 || features.onsetCount < 3) {
    return emptyEstimate(effectiveDuration, [
      '没有检测到足够的节奏起音，无法估计速度/拍号。',
    ])
  }
  if (features.transientRatio < 0.12) {
    return emptyEstimate(effectiveDuration, [
      '未检测到明显的节奏起音，无法可靠估计速度/拍号。',
    ])
  }
  const minBpm = clamp(options.minBpm ?? 50, 30, 200)
  const maxBpm = clamp(options.maxBpm ?? 200, minBpm, 260)
  const tempo = estimateTempo(features, minBpm, maxBpm)
  if (tempo.bpm === null || tempo.periodFrames <= 0) {
    return {
      ...emptyEstimate(effectiveDuration, [
        '未能从当前音频估计出稳定的速度/拍号，可手动输入 BPM 与拍号。',
      ]),
      onsetCount: features.onsetCount,
    }
  }
  const meter = estimateMeters(features, tempo.bpm, tempo.periodFrames)
  const warnings: string[] = []
  if (tempo.confidence < 0.35) {
    warnings.push('速度估计置信度较低，请手动确认 BPM。')
  }
  if (meter.timeSignature === null || meter.confidence < 0.35) {
    warnings.push('拍号估计置信度较低，请手动确认拍号。')
  }
  return {
    durationSec: round3(effectiveDuration),
    bpm: tempo.bpm,
    bpmConfidence: round3(tempo.confidence),
    timeSignature: meter.timeSignature,
    timeSignatureConfidence: round3(meter.confidence),
    bpmCandidates: tempo.candidates.map((candidate) => ({
      bpm: candidate.bpm,
      confidence: round3(candidate.confidence),
    })),
    timeSignatureCandidates: meter.candidates.map((candidate) => ({
      timeSignature: candidate.timeSignature,
      confidence: round3(candidate.confidence),
    })),
    onsetCount: features.onsetCount,
    warnings,
  }
}

export function analyzeRhythmAudioBuffer(
  buffer: AudioBuffer,
  options: RhythmAnalysisOptions = {},
): RhythmEstimate {
  const sr = buffer.sampleRate
  const channels = Math.max(1, buffer.numberOfChannels)
  const offset = Math.max(0, Math.min(buffer.duration, options.offsetSec ?? 0))
  const maxLen = Math.max(0, buffer.duration - offset)
  const dur = Math.max(0, Math.min(maxLen, options.durationSec ?? maxLen))
  const startSample = Math.floor(offset * sr)
  const endSample = Math.min(buffer.length, Math.floor((offset + dur) * sr))
  const len = Math.max(0, endSample - startSample)
  if (len === 0) {
    return emptyEstimate(0, ['音频为空，无法估计速度/拍号。'])
  }
  const mono = new Float32Array(len)
  for (let ch = 0; ch < channels; ch += 1) {
    const data = buffer.getChannelData(ch)
    const gain = 1 / channels
    for (let i = 0; i < len; i += 1) {
      mono[i] = mono[i]! + (data[startSample + i] ?? 0) * gain
    }
  }
  const result = analyzeRhythmPcm(mono, sr, { minBpm: options.minBpm, maxBpm: options.maxBpm })
  return { ...result, durationSec: round3(len / Math.max(1, sr)) }
}
