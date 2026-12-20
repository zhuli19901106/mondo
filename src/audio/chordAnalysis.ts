// 音频和弦识别（A4-2b）：纯本地确定性 chroma/模板匹配，不做模型/网络。
// 对选区音频分帧 FFT → 12 音高类 chroma → 常见三/七/挂留/增减和弦模板余弦匹配
// → 时间平滑/短段吸收 → 输出和弦段建议（symbol 可被 theory.parseChordSymbol 解析）。
// 结果只是建议，由 UI 预览/编辑/忽略并由用户确认后写入和弦轨。

import { genId, type ChordEvent } from './Clip'
import { parseChordSymbol, pitchClassName } from './theory'

export interface ChordSegment {
  startSec: number
  durationSec: number
  symbol: string
  confidence: number
}

export interface ChordAnalysisOptions {
  offsetSec?: number
  durationSec?: number
  /** 帧匹配最低余弦相似度，默认 0.62 */
  minConfidence?: number
  /** 前 4 个音高类的 chroma 能量集中度下限（噪声/宽带音频约 0.33），默认 0.55 */
  minChromaConcentration?: number
  /** 频谱平坦度上限（白噪声功率谱约 0.56；清晰和弦/音高信号接近 0），默认 0.38 */
  maxSpectralFlatness?: number
  /** 最短稳定和弦段（秒），默认 0.32 */
  minSegmentSec?: number
  /** 帧大小（采样点数，内部至少 512 且会用于 FFT；默认按采样率约 0.16s 取 2 的幂） */
  frameSize?: number
  /** 帧移（采样点数）；默认 frameSize/4 */
  hopSize?: number
}

export interface ChordAnalysisResult {
  segments: ChordSegment[]
  durationSec: number
  frameCount: number
  voicedFrameCount: number
  averageConfidence: number | null
  warnings: string[]
}

interface ChordQualityDef {
  suffix: string
  intervals: number[]
}

const CHORD_QUALITIES: ChordQualityDef[] = [
  { suffix: '', intervals: [0, 4, 7] },
  { suffix: 'm', intervals: [0, 3, 7] },
  { suffix: '7', intervals: [0, 4, 7, 10] },
  { suffix: 'maj7', intervals: [0, 4, 7, 11] },
  { suffix: 'm7', intervals: [0, 3, 7, 10] },
  { suffix: 'dim', intervals: [0, 3, 6] },
  { suffix: 'aug', intervals: [0, 4, 8] },
  { suffix: 'sus4', intervals: [0, 5, 7] },
  { suffix: 'sus2', intervals: [0, 2, 7] },
  { suffix: 'm7b5', intervals: [0, 3, 6, 10] },
  { suffix: '6', intervals: [0, 4, 7, 9] },
  { suffix: 'm6', intervals: [0, 3, 7, 9] },
]

interface ChordTemplate {
  symbol: string
  rootPc: number
  vector: Float64Array
}

const TEMPLATES: ChordTemplate[] = (() => {
  const list: ChordTemplate[] = []
  for (let rootPc = 0; rootPc < 12; rootPc += 1) {
    for (const quality of CHORD_QUALITIES) {
      const vector = new Float64Array(12)
      for (const interval of quality.intervals) vector[(rootPc + interval) % 12] = 1
      let norm = 0
      for (let i = 0; i < 12; i += 1) norm += vector[i]! * vector[i]!
      norm = Math.sqrt(Math.max(1e-9, norm))
      for (let i = 0; i < 12; i += 1) vector[i] = vector[i]! / norm
      list.push({
        symbol: `${pitchClassName(rootPc)}${quality.suffix}`,
        rootPc,
        vector,
      })
    }
  }
  return list
})()

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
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

function sliceSamples(
  samples: Float32Array,
  sampleRate: number,
  offsetSec: number,
  durationSec: number | undefined,
): Float32Array {
  if (!(samples instanceof Float32Array) || samples.length === 0 || !(sampleRate > 0)) {
    return new Float32Array(0)
  }
  const start = Math.max(0, Math.min(samples.length, Math.floor(Math.max(0, offsetSec) * sampleRate)))
  const maxLen = Math.max(0, samples.length - start)
  const requested =
    durationSec !== undefined && Number.isFinite(durationSec) && durationSec > 0
      ? Math.floor(durationSec * sampleRate)
      : maxLen
  const end = Math.min(samples.length, start + Math.max(0, Math.min(maxLen, requested)))
  if (end <= start) return new Float32Array(0)
  return samples.subarray(start, end)
}

function detectFrameChord(
  samples: Float32Array,
  offset: number,
  frameSize: number,
  window: Float64Array,
  re: Float64Array,
  im: Float64Array,
  sampleRate: number,
  minConfidence: number,
  minChromaConcentration: number,
  maxSpectralFlatness: number,
): { symbol: string; confidence: number } | null {
  let sumSq = 0
  for (let i = 0; i < frameSize; i += 1) {
    const sample = offset + i < samples.length ? samples[offset + i]! : 0
    sumSq += sample * sample
    re[i] = sample * window[i]!
    im[i] = 0
  }
  const rms = Math.sqrt(sumSq / frameSize)
  if (!(rms > 1e-5)) return null
  fftInPlace(re, im)
  const binHz = sampleRate / frameSize
  const maxBin = Math.min(frameSize / 2 - 1, Math.floor(1100 / binHz))
  const minBin = Math.max(1, Math.ceil(60 / binHz))
  // 频谱平坦度：白噪声功率谱的几何/算术均值比约 0.56，清晰音高/和弦接近 0，
  // 用于拒绝宽带噪声被随机模板误判成和弦。
  let powerSum = 0
  let logPowerSum = 0
  let powerBinCount = 0
  const powers = new Float64Array(Math.max(0, maxBin - minBin + 1))
  for (let k = minBin; k <= maxBin; k += 1) {
    const power = re[k]! * re[k]! + im[k]! * im[k]!
    powers[k - minBin] = power
    powerSum += power
    logPowerSum += Math.log(power + 1e-20)
    powerBinCount += 1
  }
  if (powerBinCount > 0 && powerSum > 1e-20) {
    const arithmeticMean = powerSum / powerBinCount
    const geometricMean = Math.exp(logPowerSum / powerBinCount)
    const flatness = arithmeticMean > 1e-20 ? geometricMean / arithmeticMean : 1
    if (flatness > maxSpectralFlatness) return null
  }
  // 36..83 = C2..B5 共 48 个半音（4 个八度，每音高类恰好 4 个音）。
  // 以 1/freq 加权线性 bin 功率，使宽带噪声在各音高类上的期望能量均匀（对数频率能量），
  // 同时保留正弦/乐器各音的基频峰。
  const chroma = new Float64Array(12)
  for (let k = minBin; k <= maxBin; k += 1) {
    const freq = k * binHz
    const midi = 69 + 12 * Math.log2(freq / 440)
    const nearest = Math.round(midi)
    if (nearest < 36 || nearest > 83) continue
    const power = powers[k - minBin]!
    const pc = ((nearest % 12) + 12) % 12
    chroma[pc] = chroma[pc]! + power / freq
  }
  let norm = 0
  for (let i = 0; i < 12; i += 1) norm += chroma[i]! * chroma[i]!
  norm = Math.sqrt(norm)
  if (!(norm > 1e-12)) return null
  for (let i = 0; i < 12; i += 1) chroma[i] = chroma[i]! / norm
  let maxChroma = 0
  for (let i = 0; i < 12; i += 1) if (chroma[i]! > maxChroma) maxChroma = chroma[i]!
  let activePcs = 0
  for (let i = 0; i < 12; i += 1) {
    if (chroma[i]! >= maxChroma * 0.22) activePcs += 1
  }
  // 单音/正弦纯音只有一个激活音高类，不足以判断和弦，避免误报
  if (activePcs < 2) return null
  // 前 4 个音高类的能量集中度：白噪声接近 4/12≈0.33，清晰和弦接近 1
  const topChroma = Array.from(chroma).sort((a, b) => b - a).slice(0, 4)
  const concentration = topChroma.reduce((sum, value) => sum + value * value, 0)
  if (concentration < minChromaConcentration) return null
  let bestSymbol: string | null = null
  let bestScore = 0
  for (const template of TEMPLATES) {
    let score = 0
    for (let pc = 0; pc < 12; pc += 1) {
      if (template.vector[pc]! !== 0) score += chroma[pc]! * template.vector[pc]!
    }
    if (score > bestScore) {
      bestScore = score
      bestSymbol = template.symbol
    }
  }
  if (!bestSymbol || bestScore < minConfidence) return null
  return { symbol: bestSymbol, confidence: clamp(bestScore, 0, 1) }
}

interface RawRun {
  symbol: string | null
  startIdx: number
  endIdx: number
  confidenceSum: number
  voicedCount: number
}

function pushRun(
  runs: RawRun[],
  symbol: string | null,
  frameIndex: number,
  confidence: number,
): void {
  const last = runs[runs.length - 1]
  if (last && last.symbol === symbol) {
    last.endIdx = frameIndex
    if (symbol !== null) {
      last.confidenceSum += confidence
      last.voicedCount += 1
    }
    return
  }
  runs.push({
    symbol,
    startIdx: frameIndex,
    endIdx: frameIndex,
    confidenceSum: symbol !== null ? confidence : 0,
    voicedCount: symbol !== null ? 1 : 0,
  })
}

function mergeAdjacentRuns(runs: RawRun[]): RawRun[] {
  const merged: RawRun[] = []
  for (const run of runs) {
    const last = merged[merged.length - 1]
    if (last && last.symbol === run.symbol) {
      last.endIdx = run.endIdx
      last.confidenceSum += run.confidenceSum
      last.voicedCount += run.voicedCount
    } else {
      merged.push({ ...run })
    }
  }
  return merged
}

export function analyzeChordsPcm(
  inputSamples: Float32Array,
  sampleRate: number,
  options: ChordAnalysisOptions = {},
): ChordAnalysisResult {
  const slice = sliceSamples(
    inputSamples,
    sampleRate,
    options.offsetSec ?? 0,
    options.durationSec,
  )
  const durationSec = slice.length / Math.max(1, sampleRate)
  if (slice.length === 0) {
    return {
      segments: [],
      durationSec: 0,
      frameCount: 0,
      voicedFrameCount: 0,
      averageConfidence: null,
      warnings: ['音频为空，无法识别和弦。'],
    }
  }
  if (durationSec < 0.25) {
    return {
      segments: [],
      durationSec: round3(durationSec),
      frameCount: 0,
      voicedFrameCount: 0,
      averageConfidence: null,
      warnings: ['音频过短，无法可靠识别和弦。'],
    }
  }
  let maxRms = 0
  for (let i = 0; i < slice.length; i += 1) {
    const v = slice[i]!
    const sq = v * v
    if (sq > maxRms) maxRms = sq
  }
  maxRms = Math.sqrt(maxRms)
  if (maxRms < 1e-4) {
    return {
      segments: [],
      durationSec: round3(durationSec),
      frameCount: 0,
      voicedFrameCount: 0,
      averageConfidence: null,
      warnings: ['音频几乎是静音，未识别到和弦。'],
    }
  }
  const frameSize = Math.max(
    512,
    nextPow2(options.frameSize ?? Math.max(512, Math.round(sampleRate * 0.16))),
  )
  const hopSize = Math.max(1, Math.min(frameSize, Math.round(options.hopSize ?? frameSize / 4)))
  const minConfidence = clamp(options.minConfidence ?? 0.62, 0, 1)
  const minChromaConcentration = clamp(options.minChromaConcentration ?? 0.55, 0, 1)
  const maxSpectralFlatness = clamp(options.maxSpectralFlatness ?? 0.38, 0, 1)
  const minSegmentSec = Math.max(0.05, options.minSegmentSec ?? 0.32)
  const window = new Float64Array(frameSize)
  for (let i = 0; i < frameSize; i += 1) {
    window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / Math.max(1, frameSize - 1)))
  }
  const re = new Float64Array(frameSize)
  const im = new Float64Array(frameSize)
  const frameCount = Math.max(
    1,
    Math.ceil(Math.max(0, slice.length - frameSize) / hopSize) + 1,
  )
  // 计算每帧 RMS 以判定静音门限
  const frameRms: number[] = []
  for (let f = 0; f < frameCount; f += 1) {
    const offset = f * hopSize
    let sumSq = 0
    for (let i = 0; i < frameSize; i += 1) {
      const sample = offset + i < slice.length ? slice[offset + i]! : 0
      sumSq += sample * sample
    }
    frameRms.push(Math.sqrt(sumSq / frameSize))
  }
  const peakRms = frameRms.reduce((max, value) => Math.max(max, value), 0)
  const silenceGate = peakRms * 0.06
  const frameLabels: Array<{ symbol: string; confidence: number } | null> = []
  let voicedFrameCount = 0
  for (let f = 0; f < frameCount; f += 1) {
    if (frameRms[f]! < silenceGate) {
      frameLabels.push(null)
      continue
    }
    const label = detectFrameChord(
      slice,
      f * hopSize,
      frameSize,
      window,
      re,
      im,
      sampleRate,
      minConfidence,
      minChromaConcentration,
      maxSpectralFlatness,
    )
    if (label) voicedFrameCount += 1
    frameLabels.push(label)
  }
  const runs: RawRun[] = []
  frameLabels.forEach((label, index) => {
    pushRun(runs, label ? label.symbol : null, index, label ? label.confidence : 0)
  })
  const hopSec = hopSize / sampleRate
  const minFrames = Math.max(1, Math.round(minSegmentSec / Math.max(1e-6, hopSec)))
  // 吸收/丢弃过短的过渡段（例如相邻和弦交叠帧产生的伪和弦段）
  let smoothed = mergeAdjacentRuns(runs)
  let guard = 0
  while (guard < 64) {
    guard += 1
    let changed = false
    for (let i = 0; i < smoothed.length; i += 1) {
      const run = smoothed[i]!
      if (run.symbol === null) continue
      const length = run.endIdx - run.startIdx + 1
      if (length >= minFrames) continue
      const prev = i > 0 ? smoothed[i - 1] : undefined
      const next = i + 1 < smoothed.length ? smoothed[i + 1] : undefined
      const prevOk = prev && prev.symbol !== null
      const nextOk = next && next.symbol !== null
      if (prevOk && nextOk) {
        const target = prev.endIdx - prev.startIdx >= next.endIdx - next.startIdx ? prev : next
        run.symbol = target.symbol
        run.voicedCount = target.voicedCount > 0 ? target.voicedCount : 1
        run.confidenceSum = target.voicedCount > 0 ? target.confidenceSum : 0.3
      } else if (prevOk || nextOk) {
        const target = (prevOk ? prev : next)!
        run.symbol = target.symbol
        run.voicedCount = target.voicedCount > 0 ? target.voicedCount : 1
        run.confidenceSum = target.voicedCount > 0 ? target.confidenceSum : 0.3
      } else {
        run.symbol = null
        run.voicedCount = 0
        run.confidenceSum = 0
      }
      smoothed = mergeAdjacentRuns(smoothed)
      changed = true
      break
    }
    if (!changed) break
  }
  const centerTime = (frameIndex: number): number =>
    (frameIndex * hopSize + frameSize / 2) / sampleRate
  const segments: ChordSegment[] = []
  for (let i = 0; i < smoothed.length; i += 1) {
    const run = smoothed[i]!
    if (run.symbol === null) continue
    const prev = i > 0 ? smoothed[i - 1] : undefined
    const next = i + 1 < smoothed.length ? smoothed[i + 1] : undefined
    const firstCenter = centerTime(run.startIdx)
    const lastCenter = centerTime(run.endIdx)
    let startSec: number
    if (!prev || run.startIdx === 0) {
      startSec = 0
    } else {
      startSec = (centerTime(prev.endIdx) + firstCenter) / 2
    }
    let endSec: number
    if (!next || run.endIdx >= frameCount - 1) {
      endSec = durationSec
    } else {
      endSec = (lastCenter + centerTime(next.startIdx)) / 2
    }
    startSec = clamp(startSec, 0, durationSec)
    endSec = clamp(endSec, startSec, durationSec)
    const segmentDuration = endSec - startSec
    if (segmentDuration < minSegmentSec * 0.75) continue
    const confidence =
      run.voicedCount > 0 ? clamp(run.confidenceSum / run.voicedCount, 0, 1) : 0
    segments.push({
      startSec: round3(startSec),
      durationSec: round3(segmentDuration),
      symbol: run.symbol,
      confidence: Math.round(confidence * 100) / 100,
    })
  }
  // 如果吸收后仍出现相邻同符号段（例如被短静音隔开的同和弦），合并它们
  const merged: ChordSegment[] = []
  for (const segment of segments) {
    const last = merged[merged.length - 1]
    if (
      last &&
      last.symbol === segment.symbol &&
      Math.abs(last.startSec + last.durationSec - segment.startSec) < 0.08
    ) {
      const newEnd = Math.max(last.startSec + last.durationSec, segment.startSec + segment.durationSec)
      const totalWeight = last.durationSec + segment.durationSec
      last.confidence =
        totalWeight > 0
          ? Math.round(
              ((last.confidence * last.durationSec + segment.confidence * segment.durationSec) /
                totalWeight) *
                100,
            ) / 100
          : last.confidence
      last.durationSec = round3(newEnd - last.startSec)
    } else {
      merged.push({ ...segment })
    }
  }
  const warnings: string[] = []
  if (merged.length === 0) {
    warnings.push('没有识别到稳定的和弦；可调整分析范围，或换更清晰的和弦/伴奏音频。')
  }
  const averageConfidence =
    merged.length > 0
      ? Math.round(
          (merged.reduce((sum, segment) => sum + segment.confidence, 0) / merged.length) * 100,
        ) / 100
      : null
  return {
    segments: merged,
    durationSec: round3(durationSec),
    frameCount,
    voicedFrameCount,
    averageConfidence,
    warnings,
  }
}

export function analyzeChordsAudioBuffer(
  buffer: AudioBuffer,
  options: ChordAnalysisOptions = {},
): ChordAnalysisResult {
  const sr = buffer.sampleRate
  const channels = Math.max(1, buffer.numberOfChannels)
  const offset = Math.max(0, Math.min(buffer.duration, options.offsetSec ?? 0))
  const maxLen = Math.max(0, buffer.duration - offset)
  const dur = Math.max(0, Math.min(maxLen, options.durationSec ?? maxLen))
  const startSample = Math.floor(offset * sr)
  const endSample = Math.min(buffer.length, Math.floor((offset + dur) * sr))
  const len = Math.max(0, endSample - startSample)
  if (len === 0) {
    return {
      segments: [],
      durationSec: 0,
      frameCount: 0,
      voicedFrameCount: 0,
      averageConfidence: null,
      warnings: ['音频为空，无法识别和弦。'],
    }
  }
  const mono = new Float32Array(len)
  for (let ch = 0; ch < channels; ch += 1) {
    const data = buffer.getChannelData(ch)
    const gain = 1 / channels
    for (let i = 0; i < len; i += 1) {
      mono[i] = mono[i]! + (data[startSample + i] ?? 0) * gain
    }
  }
  const result = analyzeChordsPcm(mono, sr, {
    ...options,
    offsetSec: 0,
    durationSec: undefined,
  })
  return { ...result, durationSec: round3(len / Math.max(1, sr)) }
}

export function normalizeChordSymbolInput(value: string): string {
  const trimmed = String(value ?? '').trim()
  if (!trimmed) return ''
  return `${trimmed[0]!.toUpperCase()}${trimmed.slice(1)}`
}

export type ChordTrackSegmentInput = Pick<ChordSegment, 'startSec' | 'durationSec' | 'symbol'> & {
  ignored?: boolean
}

/** 把已确认（可带忽略标记）的和弦段转为工程和弦轨事件；无效符号/忽略段跳过。 */
export function buildChordTrackEvents(
  segments: ChordTrackSegmentInput[],
  rangeStartTime: number,
): ChordEvent[] {
  const safeRangeStart = Number.isFinite(rangeStartTime) ? Math.max(0, rangeStartTime) : 0
  const out: ChordEvent[] = []
  for (const segment of segments) {
    if (segment.ignored) continue
    const parsed = parseChordSymbol(normalizeChordSymbolInput(segment.symbol))
    if (!parsed) continue
    const duration = Math.max(0.05, Number.isFinite(segment.durationSec) ? segment.durationSec : 0.05)
    out.push({
      id: genId('chord'),
      startTime: safeRangeStart + Math.max(0, Number.isFinite(segment.startSec) ? segment.startSec : 0),
      duration,
      symbol: parsed.symbol,
    })
  }
  out.sort((a, b) => a.startTime - b.startTime)
  return out
}
