// 单声部音频转 MIDI（P0.5 MVP）：YIN 基频检测 + 能量门限 + 帧平滑 + 音符切分 + 可选量化。
// 纯本地、确定性计算；不依赖模型/网络。多声部与 Basic Pitch 留作后续。

import {
  genId,
  LOW_NOTE_CONFIDENCE,
  type MidiNote,
  type TimeSignature,
} from './Clip'

export type TranscribeQuantize = 'off' | '1/16' | '1/8' | '1/4'

export interface TranscribeOptions {
  tempo: number
  timeSignature?: TimeSignature
  quantize?: TranscribeQuantize
  minPitch?: number
  maxPitch?: number
  minDurationMs?: number
  /** 相对最大帧 RMS 的静音门限 */
  gateRatio?: number
  /** YIN 首次低谷阈值 */
  yinThreshold?: number
}

export interface TranscribeProgress {
  stage: 'resample' | 'pitch' | 'notes' | 'quantize'
  progress: number
}

export interface TranscriptionResult {
  notes: MidiNote[]
  /** 量化前的原始识别音符（A3 抓谱草稿重新量化与“原始/量化后”对比用） */
  rawNotes?: MidiNote[]
  duration: number
  frameCount: number
  voicedFrames: number
  voicedRatio: number
  detectedMinPitch: number | null
  detectedMaxPitch: number | null
  quantize: TranscribeQuantize
  minPitch: number
  maxPitch: number
  /** 置信度低于 LOW_NOTE_CONFIDENCE 的音符数量 */
  lowConfidenceCount: number
  averageConfidence: number | null
  lowConfidenceThreshold: number
  warnings: string[]
}

export interface AudioBufferTranscribeOptions extends TranscribeOptions {
  offsetSec?: number
  durationSec?: number
}

const TARGET_RATE = 11025
const EMPTY_RESULT = (opts: Required<Pick<TranscribeOptions, 'quantize' | 'minPitch' | 'maxPitch'>>, duration: number): TranscriptionResult => ({
  notes: [],
  rawNotes: [],
  duration,
  frameCount: 0,
  voicedFrames: 0,
  voicedRatio: 0,
  detectedMinPitch: null,
  detectedMaxPitch: null,
  quantize: opts.quantize,
  minPitch: opts.minPitch,
  maxPitch: opts.maxPitch,
  lowConfidenceCount: 0,
  averageConfidence: null,
  lowConfidenceThreshold: LOW_NOTE_CONFIDENCE,
  warnings: [],
})

function nextPow2(n: number): number {
  let p = 1
  while (p < n) p *= 2
  return p
}

function resampleLinear(input: Float32Array, inRate: number, outRate: number): Float32Array {
  if (inRate === outRate) return input
  const ratio = inRate / outRate
  const outLength = Math.max(1, Math.floor(input.length / ratio))
  const out = new Float32Array(outLength)
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio
    const idx = Math.floor(pos)
    const frac = pos - idx
    const a = input[idx] ?? 0
    const b = input[idx + 1] ?? a
    out[i] = a + (b - a) * frac
  }
  return out
}

function quantizeNotesForResult(
  notes: MidiNote[],
  opts: { quantize: TranscribeQuantize; tempo: number; duration: number },
): MidiNote[] {
  const { quantize, tempo, duration } = opts
  if (quantize === 'off') return notes
  const secPerBeat = 60 / Math.max(20, tempo)
  const step =
    quantize === '1/4'
      ? secPerBeat
      : quantize === '1/8'
        ? secPerBeat / 2
        : secPerBeat / 4
  if (!Number.isFinite(step) || step <= 0) return notes
  const out: MidiNote[] = []
  for (const n of notes) {
    let start = Math.round(n.startSec / step) * step
    if (start < 0) start = 0
    if (start >= duration) continue
    const roundedDur = Math.max(step * 0.5, Math.round(n.durationSec / step) * step)
    const dur = Math.max(step * 0.5, Math.min(roundedDur, duration - start))
    out.push({
      ...n,
      startSec: Math.round(start * 1000) / 1000,
      durationSec: Math.round(dur * 1000) / 1000,
    })
  }
  return out
}

/**
 * 同一音高长音内的重复起音切分：
 * 检测帧能量「深谷 → 回升」的位置作为新音符起点，解决同音高重复音被合成一个长音的问题。
 * 返回新音符的起始帧（不含首帧）；没有重复起音时返回空数组。
 */
function findRearticulationFrames(
  startFrame: number,
  lastFrame: number,
  frameRms: Float32Array,
  gate: number,
  hopSec: number,
): number[] {
  const minGapFrames = Math.max(4, Math.round(0.09 / Math.max(0.001, hopSec)))
  const splits: number[] = []
  let lastStart = startFrame
  let peak = frameRms[startFrame] ?? 0
  let valley = Infinity
  let valleyFrame = -1
  for (let f = startFrame; f <= lastFrame; f++) {
    const v = frameRms[f] ?? 0
    if (v > peak) peak = v
    if (f - lastStart < minGapFrames) continue
    if (v < valley) {
      valley = v
      valleyFrame = f
    }
    if (valleyFrame < 0) continue
    const rose = v >= valley * 1.45 && v >= gate
    if (!rose) continue
    if (
      valley <= peak * 0.58 &&
      valleyFrame - lastStart >= minGapFrames &&
      valleyFrame < f
    ) {
      splits.push(valleyFrame)
      lastStart = valleyFrame
      peak = v
    }
    valley = Infinity
    valleyFrame = -1
  }
  return splits
}

export async function transcribePcm(
  inputSamples: Float32Array,
  sampleRate: number,
  options: TranscribeOptions,
  onProgress?: (progress: TranscribeProgress) => void,
): Promise<TranscriptionResult> {
  const quantize = options.quantize ?? '1/16'
  const minPitch = Math.max(0, Math.min(127, Math.round(options.minPitch ?? 48)))
  const maxPitch = Math.max(minPitch, Math.min(127, Math.round(options.maxPitch ?? 84)))
  const minDurationMs = Math.max(20, options.minDurationMs ?? 70)
  const gateRatio = Math.max(0.01, Math.min(0.5, options.gateRatio ?? 0.08))
  const yinThreshold = Math.max(0.05, Math.min(0.35, options.yinThreshold ?? 0.15))
  const duration = inputSamples.length / Math.max(1, sampleRate)
  const resultBase = { quantize, minPitch, maxPitch }
  if (inputSamples.length === 0) {
    const r = EMPTY_RESULT(resultBase, 0)
    r.warnings.push('音频为空。')
    return r
  }
  onProgress?.({ stage: 'resample', progress: 0.02 })

  const procRate = Math.min(TARGET_RATE, sampleRate)
  const resampled = resampleLinear(inputSamples, sampleRate, procRate)
  // 去除直流
  let mean = 0
  for (let i = 0; i < resampled.length; i++) mean += resampled[i]!
  mean /= Math.max(1, resampled.length)
  if (Math.abs(mean) > 1e-5) {
    for (let i = 0; i < resampled.length; i++) resampled[i] = resampled[i]! - mean
  }

  const minFreq = 440 * Math.pow(2, (minPitch - 69) / 12)
  const maxFreq = 440 * Math.pow(2, (maxPitch - 69) / 12)
  let maxTau = Math.max(2, Math.ceil(procRate / Math.max(20, minFreq)))
  const frameSize = Math.min(
    4096,
    Math.max(512, nextPow2(maxTau + Math.max(128, Math.round(procRate / Math.max(20, maxFreq)) * 2))),
  )
  maxTau = Math.min(maxTau, frameSize - 64)
  const hop = Math.max(32, Math.floor(frameSize / 8))
  const frameCount = Math.max(0, Math.floor((resampled.length - frameSize) / hop) + 1)
  if (frameCount === 0) {
    const r = EMPTY_RESULT(resultBase, duration)
    r.warnings.push('音频太短，无法分析。')
    return r
  }
  onProgress?.({ stage: 'pitch', progress: 0.08 })

  const frameRms = new Float32Array(frameCount)
  let maxRms = 0
  for (let f = 0; f < frameCount; f++) {
    const start = f * hop
    let sum = 0
    for (let i = 0; i < frameSize; i++) {
      const v = resampled[start + i] ?? 0
      sum += v * v
    }
    const rms = Math.sqrt(sum / frameSize)
    frameRms[f] = rms
    if (rms > maxRms) maxRms = rms
  }
  if (maxRms < 0.0015) {
    const r = EMPTY_RESULT(resultBase, duration)
    r.warnings.push('音频几乎是静音，没有检测到旋律。')
    return r
  }
  const gate = maxRms * gateRatio

  const rawMidi: Array<number | null> = new Array(frameCount).fill(null)
  const frameConfidence = new Float32Array(frameCount)
  const frame = new Float32Array(frameSize)
  for (let f = 0; f < frameCount; f++) {
    if (frameRms[f]! < gate) {
      if (f % 96 === 95) onProgress?.({ stage: 'pitch', progress: 0.08 + 0.8 * (f / frameCount) })
      if (f % 96 === 95) await new Promise<void>((r) => setTimeout(r, 0))
      continue
    }
    const start = f * hop
    for (let i = 0; i < frameSize; i++) frame[i] = resampled[start + i] ?? 0
    // 内联 YIN 检测：对每帧计算差分函数与 CMND，不依赖外部模型。
    const window = frameSize - maxTau
    const diff = new Float32Array(maxTau + 1)
    for (let tau = 1; tau <= maxTau; tau++) {
      let sum = 0
      for (let j = 0; j < window; j++) {
        const d = frame[j]! - frame[j + tau]!
        sum += d * d
      }
      diff[tau] = sum
    }
    const cmnd = new Float32Array(maxTau + 1)
    cmnd[0] = 1
    let running = 0
    for (let tau = 1; tau <= maxTau; tau++) {
      running += diff[tau]!
      cmnd[tau] = running > 1e-12 ? (diff[tau]! * tau) / running : 1
    }
    let chosen = -1
    for (let tau = 2; tau < maxTau; tau++) {
      if (cmnd[tau]! < yinThreshold) {
        let t = tau
        while (t + 1 <= maxTau && cmnd[t + 1]! < cmnd[t]!) t++
        chosen = t
        break
      }
    }
    if (chosen < 0) {
      let best = 1
      for (let tau = 2; tau <= maxTau; tau++) {
        if (cmnd[tau]! < best) {
          best = cmnd[tau]!
          chosen = tau
        }
      }
      if (best > 0.35) {
        if (f % 96 === 95) await new Promise<void>((r) => setTimeout(r, 0))
        continue
      }
    }
    let refined = chosen
    if (chosen > 1 && chosen < maxTau) {
      const s0 = cmnd[chosen - 1]!
      const s1 = cmnd[chosen]!
      const s2 = cmnd[chosen + 1]!
      const denom = s0 - 2 * s1 + s2
      if (Math.abs(denom) > 1e-9) {
        const shift = (0.5 * (s0 - s2)) / denom
        if (Math.abs(shift) < 1) refined = chosen + shift
      }
    }
    const freq = procRate / Math.max(1, refined)
    if (freq >= minFreq * 0.96 && freq <= maxFreq * 1.04) {
      const midi = 69 + 12 * Math.log2(freq / 440)
      if (midi >= minPitch - 0.5 && midi <= maxPitch + 0.5) {
        rawMidi[f] = midi
        frameConfidence[f] = Math.max(0, Math.min(1, 1 - cmnd[chosen]!))
      }
    }
    if (f % 96 === 95) {
      onProgress?.({ stage: 'pitch', progress: 0.08 + 0.8 * (f / frameCount) })
      await new Promise<void>((r) => setTimeout(r, 0))
    }
  }

  // 中值平滑，减少半音抖动/瞬态毛刺
  const smoothed: Array<number | null> = rawMidi.map((v, i) => {
    if (v === null) return null
    const vals: number[] = []
    for (let k = Math.max(0, i - 2); k <= Math.min(frameCount - 1, i + 2); k++) {
      const p = rawMidi[k]
      if (p !== null) vals.push(p)
    }
    vals.sort((a, b) => a - b)
    return vals[Math.floor(vals.length / 2)] ?? v
  })

  interface RawNote {
    startFrame: number
    lastFrame: number
    pitch: number
    rmsSum: number
    confidenceSum: number
    count: number
  }
  const rawNotes: RawNote[] = []
  let current: RawNote | null = null
  const closeCurrent = () => {
    if (current) rawNotes.push(current)
    current = null
  }
  for (let f = 0; f < frameCount; f++) {
    const p = smoothed[f]
    if (p === null) {
      closeCurrent()
      continue
    }
    const pitch = Math.round(p)
    if (current && current.pitch === pitch) {
      current.lastFrame = f
      current.rmsSum += frameRms[f]!
      current.confidenceSum += frameConfidence[f]!
      current.count++
    } else {
      closeCurrent()
      current = {
        startFrame: f,
        lastFrame: f,
        pitch,
        rmsSum: frameRms[f]!,
        confidenceSum: frameConfidence[f]!,
        count: 1,
      }
    }
  }
  closeCurrent()

  const hopSec = hop / procRate
  const mergeGapSec = Math.max(0.012, hopSec * 2)
  const rawNoteTimes: Array<{
    startSec: number
    endSec: number
    pitch: number
    rms: number
    confidence: number
    count: number
    hardStart: boolean
    hardEnd: boolean
  }> = []
  for (const n of rawNotes) {
    const splits = findRearticulationFrames(n.startFrame, n.lastFrame, frameRms, gate, hopSec)
    const bounds = [n.startFrame, ...splits, n.lastFrame + 1]
    for (let i = 0; i < bounds.length - 1; i++) {
      const s = bounds[i]!
      const e = bounds[i + 1]! - 1
      if (e < s) continue
      let rmsSum = 0
      let confidenceSum = 0
      let count = 0
      for (let f = s; f <= e; f++) {
        rmsSum += frameRms[f] ?? 0
        confidenceSum += frameConfidence[f] ?? 0
        count++
      }
      rawNoteTimes.push({
        startSec: s * hopSec,
        endSec: (e + 1) * hopSec,
        pitch: n.pitch,
        rms: rmsSum / Math.max(1, count),
        confidence: confidenceSum / Math.max(1, count),
        count,
        hardStart: i > 0,
        hardEnd: i < bounds.length - 2,
      })
    }
  }
  const mergedTimes: typeof rawNoteTimes = []
  for (const n of rawNoteTimes) {
    const prev = mergedTimes[mergedTimes.length - 1]
    if (
      prev &&
      !prev.hardEnd &&
      !n.hardStart &&
      prev.pitch === n.pitch &&
      n.startSec - prev.endSec <= mergeGapSec
    ) {
      prev.endSec = Math.max(prev.endSec, n.endSec)
      const total = prev.count + n.count
      prev.rms = (prev.rms * prev.count + n.rms * n.count) / total
      prev.confidence = (prev.confidence * prev.count + n.confidence * n.count) / total
      prev.count = total
      prev.hardEnd = n.hardEnd
    } else {
      mergedTimes.push({ ...n })
    }
  }

  let voiceRmsMax = 0
  for (const n of mergedTimes) if (n.rms > voiceRmsMax) voiceRmsMax = n.rms
  voiceRmsMax = Math.max(voiceRmsMax, 1e-6)

  onProgress?.({ stage: 'notes', progress: 0.9 })
  const notes: MidiNote[] = []
  for (const n of mergedTimes) {
    const dur = Math.min(duration, n.endSec) - Math.max(0, n.startSec)
    if (dur * 1000 < minDurationMs) continue
    const startSec = Math.max(0, n.startSec)
    const clampedDur = Math.max(0.02, Math.min(dur, duration - startSec))
    const level = Math.sqrt(n.rms / voiceRmsMax)
    const velocity = Math.max(30, Math.min(120, Math.round(45 + 75 * level)))
    notes.push({
      id: genId('note'),
      pitch: n.pitch,
      velocity,
      startSec: Math.round(startSec * 1000) / 1000,
      durationSec: Math.round(clampedDur * 1000) / 1000,
      confidence: Math.round(Math.max(0, Math.min(1, n.confidence)) * 100) / 100,
    })
  }

  const unquantizedNotes = notes.map((note) => ({ ...note }))
  let finalNotes = notes
  if (quantize !== 'off' && notes.length > 0) {
    onProgress?.({ stage: 'quantize', progress: 0.96 })
    finalNotes = quantizeNotesForResult(notes, {
      quantize,
      tempo: options.tempo,
      duration,
    })
  }
  finalNotes.sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)

  let voicedFrames = 0
  for (const v of rawMidi) if (v !== null) voicedFrames++
  const pitches = finalNotes.map((n) => n.pitch)
  const confidenceValues = finalNotes.map((n) => n.confidence ?? 1)
  const averageConfidence =
    confidenceValues.length > 0
      ? Math.round((confidenceValues.reduce((s, v) => s + v, 0) / confidenceValues.length) * 100) /
        100
      : null
  const lowConfidenceCount = finalNotes.filter(
    (n) => (n.confidence ?? 1) < LOW_NOTE_CONFIDENCE,
  ).length
  const warnings: string[] = []
  if (finalNotes.length === 0) {
    warnings.push('没有检测到清晰的单声部旋律；可尝试调整音高范围、最短音符或换更干净的音频。')
  } else {
    if (voicedFrames / frameCount < 0.03) {
      warnings.push('有声帧很少，结果可能不稳定。')
    }
    if (lowConfidenceCount > 0) {
      warnings.push(
        `有 ${lowConfidenceCount} 个低置信度音符（结果卡和钢琴卷帘中以黄色标记），建议写入后核对或修改。`,
      )
    }
  }
  onProgress?.({ stage: 'quantize', progress: 1 })
  return {
    notes: finalNotes,
    rawNotes: unquantizedNotes,
    duration,
    frameCount,
    voicedFrames,
    voicedRatio: Math.round((voicedFrames / frameCount) * 1000) / 1000,
    detectedMinPitch: pitches.length > 0 ? Math.min(...pitches) : null,
    detectedMaxPitch: pitches.length > 0 ? Math.max(...pitches) : null,
    quantize,
    minPitch,
    maxPitch,
    lowConfidenceCount,
    averageConfidence,
    lowConfidenceThreshold: LOW_NOTE_CONFIDENCE,
    warnings,
  }
}

export async function transcribeAudioBuffer(
  buffer: AudioBuffer,
  options: AudioBufferTranscribeOptions,
  onProgress?: (progress: TranscribeProgress) => void,
): Promise<TranscriptionResult> {
  const sr = buffer.sampleRate
  const offset = Math.max(0, Math.min(buffer.duration, options.offsetSec ?? 0))
  const maxLen = Math.max(0, buffer.duration - offset)
  const dur = Math.max(0, Math.min(maxLen, options.durationSec ?? maxLen))
  const startSample = Math.floor(offset * sr)
  const endSample = Math.min(buffer.length, Math.floor((offset + dur) * sr))
  const len = Math.max(0, endSample - startSample)
  const mono = new Float32Array(len)
  if (len > 0) {
    const channels = buffer.numberOfChannels
    for (let ch = 0; ch < channels; ch++) {
      const data = buffer.getChannelData(ch)
      const gain = 1 / channels
      for (let i = 0; i < len; i++) {
        mono[i] = mono[i]! + (data[startSample + i] ?? 0) * gain
      }
    }
  }
  return transcribePcm(mono, sr, options, onProgress)
}
