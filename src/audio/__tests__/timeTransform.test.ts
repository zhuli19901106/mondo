import { describe, expect, it } from 'vitest'
import {
  MAX_TIME_TRANSFORM_SEMITONES,
  processTimePitch,
  resampleToLength,
  timeStretchChannels,
  timeTransformDurations,
} from '../timeTransform'

function sine(freq: number, seconds: number, sampleRate = 48000, amp = 0.5): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate))
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.sin((2 * Math.PI * freq * i) / sampleRate) * amp
  }
  return out
}

function rms(data: Float32Array): number {
  let sum = 0
  for (let i = 0; i < data.length; i++) sum += data[i]! * data[i]!
  return Math.sqrt(sum / Math.max(1, data.length))
}

function estimateFrequency(data: Float32Array, sampleRate: number): number {
  // 中间窗口上升过零点线性插值估算平均频率（对纯音/WSOLA 后信号稳健，避免自相关倍频歧义）
  const start = Math.max(1, Math.floor(data.length * 0.2))
  const end = Math.min(data.length - 1, Math.floor(data.length * 0.8))
  let first = -1
  let last = -1
  let count = 0
  for (let i = start; i < end; i++) {
    const prev = data[i - 1] ?? 0
    const cur = data[i] ?? 0
    if (prev <= 0 && cur > 0) {
      const frac = cur - prev > 1e-9 ? -prev / (cur - prev) : 0
      const pos = i - 1 + frac
      if (first < 0) first = pos
      last = pos
      count++
    }
  }
  if (count < 2) return 0
  return ((count - 1) * sampleRate) / (last - first)
}

describe('R0-BN time/pitch transform', () => {
  it('normalizes options, clamps ranges and reports target duration/pitch ratio', () => {
    expect(timeTransformDurations(2, { semitones: 12, stretch: 1.5 })).toEqual({
      sourceSec: 2,
      targetSec: 3,
      pitchRatio: 2,
    })
    const clampedHigh = timeTransformDurations(2, { semitones: 99, stretch: 9 })
    expect(clampedHigh.targetSec).toBe(4)
    expect(clampedHigh.pitchRatio).toBeCloseTo(2, 6)
    const clampedLow = timeTransformDurations(2, { semitones: -99, stretch: 0.01 })
    expect(clampedLow.targetSec).toBe(1)
    expect(clampedLow.pitchRatio).toBeCloseTo(0.5, 6)
    expect(timeTransformDurations(2, { semitones: Number.NaN, stretch: Number.NaN })).toEqual({
      sourceSec: 2,
      targetSec: 2,
      pitchRatio: 1,
    })
    expect(MAX_TIME_TRANSFORM_SEMITONES).toBe(12)
  })

  it('WSOLA time stretch changes duration while preserving pitch and approximate level', () => {
    const source = sine(440, 0.5)
    const stretched = timeStretchChannels([source], 1.5)[0]!
    expect(stretched.length).toBe(Math.round(source.length * 1.5))
    expect(estimateFrequency(stretched, 48000)).toBeGreaterThan(430)
    expect(estimateFrequency(stretched, 48000)).toBeLessThan(450)
    expect(rms(stretched)).toBeGreaterThan(rms(source) * 0.75)
    expect(rms(stretched)).toBeLessThan(rms(source) * 1.25)
    expect(Array.from(stretched).every((v) => Number.isFinite(v))).toBe(true)

    const compressed = timeStretchChannels([source], 0.5)[0]!
    expect(compressed.length).toBe(Math.round(source.length * 0.5))
    expect(estimateFrequency(compressed, 48000)).toBeGreaterThan(430)
    expect(estimateFrequency(compressed, 48000)).toBeLessThan(450)
  })

  it('pitch shift preserves duration and moves frequency by semitones', () => {
    const source = sine(440, 0.5)
    const upOctave = processTimePitch([source], { semitones: 12, stretch: 1 })[0]!
    expect(upOctave.length).toBe(source.length)
    const fUp = estimateFrequency(upOctave, 48000)
    expect(fUp).toBeGreaterThan(860)
    expect(fUp).toBeLessThan(900)
    expect(rms(upOctave)).toBeGreaterThan(rms(source) * 0.7)
    expect(rms(upOctave)).toBeLessThan(rms(source) * 1.3)

    const downCombined = processTimePitch([source], { semitones: -12, stretch: 2 })[0]!
    expect(downCombined.length).toBe(source.length * 2)
    const fDown = estimateFrequency(downCombined, 48000)
    expect(fDown).toBeGreaterThan(210)
    expect(fDown).toBeLessThan(230)
    expect(Array.from(downCombined).every((v) => Number.isFinite(v))).toBe(true)
  })

  it('keeps stereo channels aligned and leaves identity/resample edge cases safe', () => {
    const left = sine(440, 0.25)
    const right = sine(440, 0.25).map((v) => v * 0.5)
    const stereo = processTimePitch([left, right], { semitones: 7, stretch: 1.25 })
    expect(stereo).toHaveLength(2)
    expect(stereo[0]!.length).toBe(Math.round(left.length * 1.25))
    expect(stereo[1]!.length).toBe(stereo[0]!.length)
    let ratioSum = 0
    let ratioCount = 0
    for (let i = Math.floor(left.length * 0.2); i < Math.floor(left.length * 0.6); i++) {
      if (Math.abs(stereo[0]![i]!) > 0.1) {
        ratioSum += stereo[1]![i]! / stereo[0]![i]!
        ratioCount++
      }
    }
    expect(ratioSum / Math.max(1, ratioCount)).toBeCloseTo(0.5, 1)

    const identity = processTimePitch([left], { semitones: 0, stretch: 1 })
    expect(Array.from(identity[0]!)).toEqual(Array.from(left))
    expect(resampleToLength([], 100)).toEqual([])
    expect(resampleToLength([new Float32Array(0)], 100)[0]!.length).toBe(100)
    expect(resampleToLength([new Float32Array([1, 2, 3])], 3)[0]).toEqual(new Float32Array([1, 2, 3]))
  })
})
