// 谱面跟随（A5-1 首切片）：纯本地确定性 chroma + DTW 对齐，不做模型/网络/新增依赖。
// 输入音频选区（PCM / AudioBuffer）与 ScoreDocument，输出音频时间→谱面时间/置信度映射。
// 结果仅用于谱面光标/对齐预览/偏差提示，不修改工程数据、音符或调性。
// 首切片限制：对齐整段谱面与整段音频选区；单次分析音频与谱面有效时长上限默认 60 秒，
// 帧间隔默认 0.1s（最多约 600×600 DTW 单元），超出上限或匹配度过低时返回 success:false + 中文 warnings。

import { scoreToPerformance } from './performanceAdapter'
import { normalizePpq, normalizeTempoMap, secToTick, tickToSec } from './time'
import type { ScoreDocument } from './model'

export interface ScoreFollowOptions {
  /** 音频源时间轴偏移（秒），默认 0；结果 audioTimeSec 也使用该源时间轴。 */
  offsetSec?: number
  /** 分析时长（秒），省略则到源缓冲区末尾。 */
  durationSec?: number
  /** 帧间隔（秒），clamp 0.05..0.2，默认 0.1。 */
  frameSec?: number
  /** 最低平均匹配置信度，默认 0.68；低于该阈值返回 success:false。 */
  minConfidence?: number
  /** 音频与谱面有效时长上限（秒），默认 60；超过则拒绝分析并提示。 */
  maxDurationSec?: number
  /** 是否先展开 ScoreDocument.repeats（默认 false，对齐可见谱面原始时间线）。 */
  expandRepeats?: boolean
}

export interface ScoreFollowPoint {
  /** 音频源时间轴（已含 offsetSec）的帧中心时间，秒。 */
  audioTimeSec: number
  /** 谱面实现时间线上的帧中心时间，秒。 */
  scoreTimeSec: number
  scoreTick: number
  /** 该音频帧的本地匹配置信度 0..1。 */
  confidence: number
}

export interface ScoreFollowResult {
  success: boolean
  points: ScoreFollowPoint[]
  /** 实际分析选区在源音频时间轴上的起点（秒）。 */
  offsetSec: number
  /** 实际分析选区时长（秒）。 */
  durationSec: number
  /** 谱面有效时长（秒，来自 scoreToPerformance）。 */
  scoreDurationSec: number
  frameSec: number
  audioFrameCount: number
  scoreFrameCount: number
  averageConfidence: number | null
  minConfidence: number | null
  warnings: string[]
}

export interface ScoreFollowMapping {
  scoreTimeSec: number
  confidence: number
}

const DEFAULT_FRAME_SEC = 0.1
const DEFAULT_MIN_CONFIDENCE = 0.68
const DEFAULT_MAX_DURATION_SEC = 60
const MAX_FRAME_SEC = 0.2
const MIN_FRAME_SEC = 0.05

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function nextPow2(n: number): number {
  let p = 1
  while (p < n) p *= 2
  return p
}

function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]!
      re[i] = re[j]!
      re[j] = tr
      const ti = im[i]!
      im[i] = im[j]!
      im[j] = ti
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len
    const wRe = Math.cos(angle)
    const wIm = Math.sin(angle)
    const half = len >> 1
    for (let i = 0; i < n; i += len) {
      let curRe = 1
      let curIm = 0
      for (let j = 0; j < half; j += 1) {
        const evenIndex = i + j
        const oddIndex = evenIndex + half
        const uRe = re[evenIndex]!
        const uIm = im[evenIndex]!
        const vRe = re[oddIndex]! * curRe - im[oddIndex]! * curIm
        const vIm = re[oddIndex]! * curIm + im[oddIndex]! * curRe
        re[evenIndex] = uRe + vRe
        im[evenIndex] = uIm + vIm
        re[oddIndex] = uRe - vRe
        im[oddIndex] = uIm - vIm
        const nextRe = curRe * wRe - curIm * wIm
        curIm = curRe * wIm + curIm * wRe
        curRe = nextRe
      }
    }
  }
}

/** 去均值+L2 归一化 chroma；稀疏/无音高内容返回 null。 */
function centeredUnit(raw: Float64Array): Float64Array | null {
  let sum = 0
  for (let i = 0; i < 12; i += 1) sum += raw[i]!
  const mean = sum / 12
  let norm = 0
  for (let i = 0; i < 12; i += 1) {
    const v = raw[i]! - mean
    norm += v * v
  }
  if (!(norm > 1e-12)) return null
  const out = new Float64Array(12)
  const inv = 1 / Math.sqrt(norm)
  for (let i = 0; i < 12; i += 1) out[i] = (raw[i]! - mean) * inv
  return out
}

function makeFailure(
  warnings: string[],
  info: {
    offsetSec: number
    durationSec: number
    scoreDurationSec: number
    frameSec: number
    audioFrameCount: number
    scoreFrameCount: number
  },
): ScoreFollowResult {
  return {
    success: false,
    points: [],
    offsetSec: round3(info.offsetSec),
    durationSec: round3(info.durationSec),
    scoreDurationSec: round3(info.scoreDurationSec),
    frameSec: info.frameSec,
    audioFrameCount: info.audioFrameCount,
    scoreFrameCount: info.scoreFrameCount,
    averageConfidence: null,
    minConfidence: null,
    warnings,
  }
}

interface AudioFeatureFrame {
  rms: number
  chroma: Float64Array | null
  flatness: number
  voiced: boolean
}

function extractAudioFrames(
  samples: Float32Array,
  sampleRate: number,
  frameSec: number,
): { frames: AudioFeatureFrame[] } {
  const hopSize = Math.max(1, Math.round(sampleRate * frameSec))
  const windowSize = Math.max(256, nextPow2(Math.ceil(sampleRate * 0.085)))
  const window = new Float64Array(windowSize)
  for (let i = 0; i < windowSize; i += 1) {
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, windowSize - 1))
  }
  const frameCount = Math.max(1, Math.ceil(samples.length / hopSize))
  const frames: AudioFeatureFrame[] = []
  const re = new Float64Array(windowSize)
  const im = new Float64Array(windowSize)
  const binHz = sampleRate / windowSize
  const minBin = Math.max(1, Math.floor(50 / binHz))
  const maxBin = Math.min(windowSize / 2 - 1, Math.floor(2100 / binHz))
  const powers = new Float64Array(Math.max(0, maxBin - minBin + 1))
  for (let frame = 0; frame < frameCount; frame += 1) {
    const start = frame * hopSize
    let sumSq = 0
    for (let i = 0; i < windowSize; i += 1) {
      const sample = start + i < samples.length ? samples[start + i]! : 0
      sumSq += sample * sample
      re[i] = sample * window[i]!
      im[i] = 0
    }
    const rms = Math.sqrt(sumSq / windowSize)
    if (!(rms > 1e-6)) {
      frames.push({ rms, chroma: null, flatness: 1, voiced: false })
      continue
    }
    fftInPlace(re, im)
    // 频谱平坦度：白噪声约 0.56；清晰音高信号接近 0，用于拒绝宽带噪声。
    let powerSum = 0
    let logPowerSum = 0
    let powerCount = 0
    for (let k = minBin; k <= maxBin; k += 1) {
      const power = re[k]! * re[k]! + im[k]! * im[k]!
      powers[k - minBin] = power
      powerSum += power
      logPowerSum += Math.log(power + 1e-20)
      powerCount += 1
    }
    let flatness = 1
    if (powerCount > 0 && powerSum > 1e-20) {
      const arithmeticMean = powerSum / powerCount
      const geometricMean = Math.exp(logPowerSum / powerCount)
      flatness = arithmeticMean > 1e-20 ? geometricMean / arithmeticMean : 1
    }
    // 55..2000Hz 最近半音映射到 C2..B6（MIDI 36..95），1/freq 加权平衡各音高类期望能量
    const chroma = new Float64Array(12)
    for (let k = minBin; k <= maxBin; k += 1) {
      const freq = k * binHz
      if (freq < 55 || freq > 2000) continue
      const midi = 69 + 12 * Math.log2(freq / 440)
      const nearest = Math.round(midi)
      if (nearest < 36 || nearest > 95) continue
      const pc = ((nearest % 12) + 12) % 12
      chroma[pc] = chroma[pc]! + powers[k - minBin]! / freq
    }
    frames.push({ rms, chroma: centeredUnit(chroma), flatness, voiced: false })
  }
  return { frames }
}

function extractScoreFrames(
  score: ScoreDocument,
  frameSec: number,
  expandRepeats: boolean,
): {
  frames: Array<Float64Array | null>
  scoreDurationSec: number
  ppq: number
  tempoMap: ReturnType<typeof normalizeTempoMap>
} {
  const ppq = normalizePpq(score.ppq)
  const tempoMap = normalizeTempoMap(score.tempoMap, score.tempoMap[0]?.bpm ?? 120)
  const performance = scoreToPerformance(score, { expandRepeats })
  const scoreDurationSec = Math.max(0, performance.durationSec)
  if (performance.notes.length === 0 || scoreDurationSec <= 0) {
    return { frames: [], scoreDurationSec, ppq, tempoMap }
  }
  const frameCount = Math.max(1, Math.ceil(scoreDurationSec / frameSec))
  const rawFrames: Array<Float64Array | null> = new Array(frameCount).fill(null)
  for (const note of performance.notes) {
    const startSec = Math.max(0, note.startSec)
    const endSec = Math.max(startSec + 0.005, note.startSec + note.durationSec)
    const from = Math.max(0, Math.floor(startSec / frameSec) - 1)
    const to = Math.min(frameCount - 1, Math.ceil(endSec / frameSec) + 1)
    const pc = ((Math.round(note.pitch) % 12) + 12) % 12
    for (let j = from; j <= to; j += 1) {
      const center = j * frameSec + frameSec / 2
      if (center < startSec - 1e-6 || center >= endSec) continue
      let vec = rawFrames[j]
      if (!vec) {
        vec = new Float64Array(12)
        rawFrames[j] = vec
      }
      vec[pc] = vec[pc]! + 1
    }
  }
  const frames = rawFrames.map((raw) => (raw ? centeredUnit(raw) : null))
  return { frames, scoreDurationSec, ppq, tempoMap }
}

function frameScore(
  audio: Float64Array | null,
  score: Float64Array | null,
): { cost: number; confidence: number } {
  const audioActive = audio !== null
  const scoreActive = score !== null
  if (!scoreActive) {
    if (!audioActive) return { cost: 0.25, confidence: 0.85 }
    return { cost: 0.7, confidence: 0.3 }
  }
  if (!audioActive || !score) return { cost: 0.85, confidence: 0.2 }
  let dot = 0
  for (let k = 0; k < 12; k += 1) dot += audio![k]! * score[k]!
  dot = clamp(dot, -1, 1)
  return { cost: 1 - dot, confidence: clamp(0.5 + 0.5 * dot, 0, 1) }
}

function analyzeSamples(
  samples: Float32Array,
  sampleRate: number,
  score: ScoreDocument,
  requestedOffsetSec: number,
  options: ScoreFollowOptions,
): ScoreFollowResult {
  const frameSec = clamp(
    finiteOr(options.frameSec, DEFAULT_FRAME_SEC),
    MIN_FRAME_SEC,
    MAX_FRAME_SEC,
  )
  const minConfidence = clamp(finiteOr(options.minConfidence, DEFAULT_MIN_CONFIDENCE), 0.2, 0.98)
  const maxDurationSec = clamp(
    finiteOr(options.maxDurationSec, DEFAULT_MAX_DURATION_SEC),
    0.5,
    600,
  )
  const offsetSec = Math.max(0, requestedOffsetSec)
  const scoreInfo = extractScoreFrames(score, frameSec, options.expandRepeats === true)
  const scoreDurationSec = scoreInfo.scoreDurationSec
  const baseInfo = {
    offsetSec,
    durationSec: 0,
    scoreDurationSec,
    frameSec,
    audioFrameCount: 0,
    scoreFrameCount: 0,
  }
  if (!(sampleRate > 0) || !(samples instanceof Float32Array) || samples.length === 0) {
    return makeFailure(['音频为空或采样无效，无法对齐谱面。'], baseInfo)
  }
  const durationSec = samples.length / sampleRate
  baseInfo.durationSec = durationSec
  if (durationSec < 0.3) {
    return makeFailure(['音频选区过短（不足 4 帧），无法可靠对齐谱面。'], baseInfo)
  }
  if (durationSec > maxDurationSec + 1e-6) {
    return makeFailure(
      [
        `音频时长 ${durationSec.toFixed(2)}s 超过本切片上限 ${maxDurationSec.toFixed(0)}s，请截取较短片段或等待后续分窗口支持。`,
      ],
      baseInfo,
    )
  }
  if (scoreDurationSec <= 0 || scoreInfo.frames.length === 0) {
    return makeFailure(['当前谱面没有可对齐的音符，无法进行音频跟随。'], baseInfo)
  }
  if (scoreDurationSec > maxDurationSec + 1e-6) {
    return makeFailure(
      [
        `当前谱面时长 ${scoreDurationSec.toFixed(2)}s 超过本切片上限 ${maxDurationSec.toFixed(0)}s，请先使用较短片段。`,
      ],
      baseInfo,
    )
  }

  const { frames: audioFrames } = extractAudioFrames(samples, sampleRate, frameSec)
  baseInfo.audioFrameCount = audioFrames.length
  let maxRms = 0
  for (const frame of audioFrames) maxRms = Math.max(maxRms, frame.rms)
  if (maxRms < 1e-4) {
    return makeFailure(['音频几乎为静音，无法对齐谱面。'], baseInfo)
  }
  const voiceThreshold = Math.max(1e-5, maxRms * 0.05)
  for (const frame of audioFrames) {
    frame.voiced = frame.rms >= voiceThreshold && frame.chroma !== null
  }
  let firstVoiced = -1
  let lastVoiced = -1
  for (let i = 0; i < audioFrames.length; i += 1) {
    if (audioFrames[i]!.voiced) {
      if (firstVoiced < 0) firstVoiced = i
      lastVoiced = i
    }
  }
  if (firstVoiced < 0 || lastVoiced - firstVoiced + 1 < 3) {
    return makeFailure(['音频中有效有音高片段不足（少于 3 帧），无法对齐谱面。'], baseInfo)
  }
  const voicedFlatness: number[] = []
  for (const frame of audioFrames) {
    if (frame.voiced) voicedFlatness.push(frame.flatness)
  }
  voicedFlatness.sort((a, b) => a - b)
  const medianFlatness = voicedFlatness[Math.floor(voicedFlatness.length / 2)] ?? 1
  if (medianFlatness > 0.48) {
    return makeFailure(
      [
        `音频接近宽带噪声（频谱平坦度 ${medianFlatness.toFixed(2)}），无法可靠对齐谱面。`,
      ],
      baseInfo,
    )
  }
  const audioSpan = lastVoiced - firstVoiced + 1
  const audioTrimmed = audioFrames.slice(firstVoiced, lastVoiced + 1)
  let scoreFirst = -1
  let scoreLast = -1
  for (let j = 0; j < scoreInfo.frames.length; j += 1) {
    if (scoreInfo.frames[j]) {
      if (scoreFirst < 0) scoreFirst = j
      scoreLast = j
    }
  }
  if (scoreFirst < 0 || scoreLast < scoreFirst) {
    return makeFailure(['当前谱面没有可对齐的音符。'], baseInfo)
  }
  const scoreTrimmed = scoreInfo.frames.slice(scoreFirst, scoreLast + 1)
  const N = audioTrimmed.length
  const M = scoreTrimmed.length
  baseInfo.scoreFrameCount = M

  // DTW：diag / 垂直（音频帧推进）/ 水平（谱面帧推进）；偏好对角以减轻无谓拉伸
  const skipPenalty = 0.18
  const cols = M + 1
  const dirs = new Uint8Array((N + 1) * cols)
  let prev = new Float64Array(cols)
  let curr = new Float64Array(cols)
  for (let j = 1; j <= M; j += 1) {
    prev[j] = prev[j - 1]! + skipPenalty + 0.5
    dirs[j] = 3
  }
  for (let i = 1; i <= N; i += 1) {
    const a = audioTrimmed[i - 1]!.chroma
    curr[0] = prev[0]! + skipPenalty + 0.5
    dirs[i * cols] = 2
    for (let j = 1; j <= M; j += 1) {
      const s = scoreTrimmed[j - 1]!
      const local = frameScore(a, s).cost
      const diagCost = prev[j - 1]! + local
      const upCost = prev[j]! + local + skipPenalty
      const leftCost = curr[j - 1]! + local + skipPenalty
      let best = diagCost
      let dir = 1
      if (upCost < best) {
        best = upCost
        dir = 2
      }
      if (leftCost < best) {
        best = leftCost
        dir = 3
      }
      curr[j] = best
      dirs[i * cols + j] = dir
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }

  // 回溯并聚合：每个音频帧可能对应多个谱面帧，取平均谱面时间与平均置信度
  const scoreIndexSum = new Float64Array(N)
  const confidenceSum = new Float64Array(N)
  const pairCount = new Uint16Array(N)
  let i = N
  let j = M
  let guard = 0
  while ((i > 0 || j > 0) && guard < N + M + 4) {
    guard += 1
    const ai = Math.max(0, i - 1)
    const sj = Math.max(0, j - 1)
    if (i > 0 && j > 0) {
      const pair = frameScore(audioTrimmed[ai]!.chroma, scoreTrimmed[sj]!)
      scoreIndexSum[ai] = scoreIndexSum[ai]! + sj
      confidenceSum[ai] = confidenceSum[ai]! + pair.confidence
      pairCount[ai] = pairCount[ai]! + 1
    }
    if (i === 0) {
      dirs[0 * cols + j] = 3
    }
    const dir = dirs[i * cols + j] || (i > 0 && j > 0 ? 1 : i > 0 ? 2 : 3)
    if (dir === 1) {
      i -= 1
      j -= 1
    } else if (dir === 2) {
      i -= 1
    } else {
      j -= 1
    }
  }

  const points: ScoreFollowPoint[] = []
  let confidenceTotal = 0
  let confidenceCount = 0
  let minPointConfidence = 1
  for (let ai = 0; ai < N; ai += 1) {
    const count = pairCount[ai] || 1
    const scoreIdxAvg = pairCount[ai] ? scoreIndexSum[ai]! / count : 0
    const confidence = pairCount[ai] ? confidenceSum[ai]! / count : 0
    const audioAbsIndex = firstVoiced + ai
    const scoreAbsIndex = scoreFirst + scoreIdxAvg
    const audioTimeSec = offsetSec + audioAbsIndex * frameSec + frameSec / 2
    const scoreTimeSec = clamp(
      scoreAbsIndex * frameSec + frameSec / 2,
      0,
      Math.max(0, scoreDurationSec),
    )
    const scoreTick = Math.round(secToTick(scoreTimeSec, scoreInfo.ppq, scoreInfo.tempoMap))
    points.push({
      audioTimeSec: round3(audioTimeSec),
      scoreTimeSec: round3(scoreTimeSec),
      scoreTick,
      confidence: round3(clamp(confidence, 0, 1)),
    })
    confidenceTotal += confidence
    confidenceCount += 1
    minPointConfidence = Math.min(minPointConfidence, confidence)
  }
  const averageConfidence = confidenceCount > 0 ? confidenceTotal / confidenceCount : null
  const warnings: string[] = []
  const effectiveAudioSec = audioSpan * frameSec
  const ratio = scoreDurationSec > 0 ? effectiveAudioSec / scoreDurationSec : 1
  if (ratio > 1.6 || ratio < 0.6) {
    warnings.push(
      `音频有效时长 ${effectiveAudioSec.toFixed(2)}s 与谱面 ${scoreDurationSec.toFixed(2)}s 差异较大，DTW 可能产生明显拉伸，请核对对齐结果。`,
    )
  }
  if (averageConfidence === null || averageConfidence < minConfidence) {
    const pct = averageConfidence === null ? '0%' : `${Math.round(averageConfidence * 100)}%`
    return {
      success: false,
      points: [],
      offsetSec: round3(offsetSec),
      durationSec: round3(durationSec),
      scoreDurationSec: round3(scoreDurationSec),
      frameSec,
      audioFrameCount: audioFrames.length,
      scoreFrameCount: M,
      averageConfidence: averageConfidence === null ? null : round3(averageConfidence),
      minConfidence: round3(minPointConfidence),
      warnings: [
        ...warnings,
        `音频与当前谱面匹配度较低（平均置信 ${pct}，低于阈值 ${Math.round(minConfidence * 100)}%）。请确认选择了与当前谱面对应的演奏音频，或调整片段范围后重试。`,
      ],
    }
  }
  if (averageConfidence < minConfidence + 0.08) {
    warnings.push('匹配置信度一般，对齐结果仅供预览参考，请结合曲线与试听核对。')
  }
  return {
    success: true,
    points,
    offsetSec: round3(offsetSec),
    durationSec: round3(durationSec),
    scoreDurationSec: round3(scoreDurationSec),
    frameSec,
    audioFrameCount: audioFrames.length,
    scoreFrameCount: M,
    averageConfidence: round3(averageConfidence),
    minConfidence: round3(minPointConfidence),
    warnings,
  }
}

function slicePcm(
  samples: Float32Array,
  sampleRate: number,
  offsetSec: number,
  durationSec: number | undefined,
): { slice: Float32Array; startSec: number } {
  const start = Math.max(
    0,
    Math.min(samples.length, Math.floor(Math.max(0, offsetSec) * sampleRate)),
  )
  const remaining = samples.length - start
  const requested =
    durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0
      ? Math.floor(durationSec * sampleRate)
      : remaining
  const end = Math.min(samples.length, start + Math.max(0, Math.min(remaining, requested)))
  return { slice: samples.subarray(start, Math.max(start, end)), startSec: start / sampleRate }
}

export function analyzeScoreFollowingPcm(
  samples: Float32Array,
  sampleRate: number,
  score: ScoreDocument,
  options: ScoreFollowOptions = {},
): ScoreFollowResult {
  const offsetSec = Math.max(0, finiteOr(options.offsetSec, 0))
  if (!(samples instanceof Float32Array) || samples.length === 0 || !(sampleRate > 0)) {
    return makeFailure(
      ['音频为空或采样无效，无法对齐谱面。'],
      {
        offsetSec,
        durationSec: 0,
        scoreDurationSec: 0,
        frameSec: clamp(finiteOr(options.frameSec, DEFAULT_FRAME_SEC), MIN_FRAME_SEC, MAX_FRAME_SEC),
        audioFrameCount: 0,
        scoreFrameCount: 0,
      },
    )
  }
  const { slice, startSec } = slicePcm(samples, sampleRate, offsetSec, options.durationSec)
  if (slice.length === 0) {
    return makeFailure(
      ['音频选区为空，无法对齐谱面。'],
      {
        offsetSec,
        durationSec: 0,
        scoreDurationSec: 0,
        frameSec: clamp(finiteOr(options.frameSec, DEFAULT_FRAME_SEC), MIN_FRAME_SEC, MAX_FRAME_SEC),
        audioFrameCount: 0,
        scoreFrameCount: 0,
      },
    )
  }
  return analyzeSamples(slice, sampleRate, score, startSec, options)
}

export function analyzeScoreFollowingAudioBuffer(
  buffer: AudioBuffer,
  score: ScoreDocument,
  options: ScoreFollowOptions = {},
): ScoreFollowResult {
  const offsetSec = Math.max(0, finiteOr(options.offsetSec, 0))
  const frameSec = clamp(
    finiteOr(options.frameSec, DEFAULT_FRAME_SEC),
    MIN_FRAME_SEC,
    MAX_FRAME_SEC,
  )
  if (!buffer || !(buffer.sampleRate > 0) || buffer.length <= 0) {
    return makeFailure(
      ['音频缓冲区为空或采样无效，无法对齐谱面。'],
      {
        offsetSec,
        durationSec: 0,
        scoreDurationSec: 0,
        frameSec,
        audioFrameCount: 0,
        scoreFrameCount: 0,
      },
    )
  }
  const start = Math.max(
    0,
    Math.min(buffer.length, Math.floor(offsetSec * buffer.sampleRate)),
  )
  const remaining = buffer.length - start
  const requested =
    options.durationSec !== undefined &&
    Number.isFinite(options.durationSec) &&
    options.durationSec > 0
      ? Math.floor(options.durationSec * buffer.sampleRate)
      : remaining
  const length = Math.max(0, Math.min(remaining, requested))
  if (length <= 0) {
    return makeFailure(
      ['音频选区为空，无法对齐谱面。'],
      {
        offsetSec,
        durationSec: 0,
        scoreDurationSec: 0,
        frameSec,
        audioFrameCount: 0,
        scoreFrameCount: 0,
      },
    )
  }
  const channels = Math.max(1, buffer.numberOfChannels)
  const channelData: Float32Array[] = []
  for (let ch = 0; ch < channels; ch += 1) channelData.push(buffer.getChannelData(ch))
  const mixed = new Float32Array(length)
  for (let i = 0; i < length; i += 1) {
    let sum = 0
    for (let ch = 0; ch < channels; ch += 1) sum += channelData[ch]![start + i] ?? 0
    mixed[i] = sum / channels
  }
  return analyzeSamples(mixed, buffer.sampleRate, score, start / buffer.sampleRate, options)
}

/**
 * 将音频源时间轴上的时间映射为谱面时间（线性插值；超出对齐点范围时 clamp 到首/末点）。
 * 用于谱面光标/对齐预览，不修改任何工程数据。
 */
export function mapAudioTimeToScore(
  result: ScoreFollowResult | null | undefined,
  audioTimeSec: number,
): ScoreFollowMapping | null {
  if (!result || !result.success || result.points.length === 0) return null
  if (!Number.isFinite(audioTimeSec)) return null
  const points = result.points
  const first = points[0]!
  if (audioTimeSec <= first.audioTimeSec) {
    return { scoreTimeSec: first.scoreTimeSec, confidence: first.confidence }
  }
  const last = points[points.length - 1]!
  if (audioTimeSec >= last.audioTimeSec) {
    return { scoreTimeSec: last.scoreTimeSec, confidence: last.confidence }
  }
  // 二分查找所在区间（points 按 audioTimeSec 单调递增）
  let lo = 0
  let hi = points.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (points[mid]!.audioTimeSec <= audioTimeSec) lo = mid
    else hi = mid
  }
  const a = points[lo]!
  const b = points[hi]!
  const span = b.audioTimeSec - a.audioTimeSec
  if (!(span > 1e-9)) return { scoreTimeSec: a.scoreTimeSec, confidence: a.confidence }
  const t = clamp((audioTimeSec - a.audioTimeSec) / span, 0, 1)
  return {
    scoreTimeSec: a.scoreTimeSec + (b.scoreTimeSec - a.scoreTimeSec) * t,
    confidence: a.confidence + (b.confidence - a.confidence) * t,
  }
}

/** 测试/展示辅助：按 ppq/tempoMap 把秒换算为 tick（保持纯函数）。 */
export function scoreSecToTick(
  score: ScoreDocument,
  scoreTimeSec: number,
): number {
  const ppq = normalizePpq(score.ppq)
  const tempoMap = normalizeTempoMap(score.tempoMap, score.tempoMap[0]?.bpm ?? 120)
  return Math.round(secToTick(Math.max(0, scoreTimeSec), ppq, tempoMap))
}

/** 测试/展示辅助：把谱面时间按 tempoMap 转换回秒（用于对照）。 */
export function scoreTickToSec(score: ScoreDocument, tick: number): number {
  const ppq = normalizePpq(score.ppq)
  const tempoMap = normalizeTempoMap(score.tempoMap, score.tempoMap[0]?.bpm ?? 120)
  return tickToSec(Math.max(0, tick), ppq, tempoMap)
}


