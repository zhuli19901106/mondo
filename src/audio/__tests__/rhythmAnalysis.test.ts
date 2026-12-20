import { describe, expect, it } from 'vitest'
import {
  analyzeRhythmAudioBuffer,
  analyzeRhythmPcm,
} from '../rhythmAnalysis'

interface ClickPatternOptions {
  bpm: number
  beatsPerBar: number
  bars: number
  sampleRate?: number
  strong?: number
  weak?: number
}

function clickTrack(options: ClickPatternOptions): {
  samples: Float32Array
  sampleRate: number
} {
  const sampleRate = options.sampleRate ?? 22050
  const beatSec = 60 / options.bpm
  const duration = beatSec * options.beatsPerBar * options.bars + 0.3
  const samples = new Float32Array(Math.ceil(duration * sampleRate))
  const beatCount = options.beatsPerBar * options.bars
  const clickLen = Math.floor(sampleRate * 0.018)
  for (let b = 0; b < beatCount; b += 1) {
    const amp = b % options.beatsPerBar === 0 ? (options.strong ?? 1) : (options.weak ?? 0.45)
    const start = Math.round(b * beatSec * sampleRate)
    for (let i = 0; i < clickLen && start + i < samples.length; i += 1) {
      const t = i / sampleRate
      const env = Math.exp(-t * 220)
      const freq = b % options.beatsPerBar === 0 ? 180 : 120
      samples[start + i] = samples[start + i]! + amp * env * Math.sin(2 * Math.PI * freq * t)
    }
  }
  return { samples, sampleRate }
}

describe('audio rhythm analysis (tempo / time signature)', () => {
  it('estimates 120 BPM 4/4 from a strong-downbeat click pattern', () => {
    const { samples, sampleRate } = clickTrack({ bpm: 120, beatsPerBar: 4, bars: 5 })
    const result = analyzeRhythmPcm(samples, sampleRate)
    expect(result.bpm).not.toBeNull()
    expect(Math.abs(result.bpm! - 120)).toBeLessThanOrEqual(2)
    expect(result.timeSignature).toBe('4/4')
    expect(result.bpmConfidence).toBeGreaterThan(0.4)
    expect(result.timeSignatureConfidence).toBeGreaterThan(0.35)
    expect(result.bpmCandidates.length).toBeGreaterThanOrEqual(1)
    expect(result.timeSignatureCandidates[0]?.timeSignature).toBe('4/4')
    expect(result.onsetCount).toBeGreaterThanOrEqual(8)
    expect(result.warnings).toEqual([])
  })

  it('estimates 90 BPM 3/4 waltz pattern', () => {
    const { samples, sampleRate } = clickTrack({ bpm: 90, beatsPerBar: 3, bars: 5 })
    const result = analyzeRhythmPcm(samples, sampleRate)
    expect(result.bpm).not.toBeNull()
    expect(Math.abs(result.bpm! - 90)).toBeLessThanOrEqual(2)
    expect(result.timeSignature).toBe('3/4')
    expect(result.timeSignatureConfidence).toBeGreaterThan(0.3)
    expect(result.timeSignatureCandidates[0]?.timeSignature).toBe('3/4')
  })

  it('supports min/max BPM bounds and reports candidates consistently', () => {
    const { samples, sampleRate } = clickTrack({ bpm: 140, beatsPerBar: 4, bars: 5 })
    const result = analyzeRhythmPcm(samples, sampleRate, { minBpm: 100, maxBpm: 170 })
    expect(result.bpm).not.toBeNull()
    expect(Math.abs(result.bpm! - 140)).toBeLessThanOrEqual(2)
    for (const candidate of result.bpmCandidates) {
      expect(candidate.bpm).toBeGreaterThanOrEqual(100)
      expect(candidate.bpm).toBeLessThanOrEqual(170)
      expect(candidate.confidence).toBeGreaterThanOrEqual(0)
      expect(candidate.confidence).toBeLessThanOrEqual(1)
    }
  })

  it('returns warnings and null results for silence, empty input and short clips', () => {
    const empty = analyzeRhythmPcm(new Float32Array(0), 22050)
    expect(empty.bpm).toBeNull()
    expect(empty.timeSignature).toBeNull()
    expect(empty.warnings.length).toBeGreaterThan(0)

    const silent = analyzeRhythmPcm(new Float32Array(22050 * 4), 22050)
    expect(silent.bpm).toBeNull()
    expect(silent.timeSignature).toBeNull()
    expect(silent.warnings.length).toBeGreaterThan(0)

    const short = analyzeRhythmPcm(new Float32Array(22050), 22050)
    expect(short.bpm).toBeNull()
    expect(short.warnings.some((w) => w.includes('过短'))).toBe(true)
  })

  it('returns low/null confidence for noise without clear onsets', () => {
    const sampleRate = 22050
    const samples = new Float32Array(sampleRate * 3)
    let seed = 123456
    for (let i = 0; i < samples.length; i += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      samples[i] = ((seed / 0xffffffff) * 2 - 1) * 0.25
    }
    const result = analyzeRhythmPcm(samples, sampleRate)
    expect(result.bpm === null || result.bpmConfidence < 0.5).toBe(true)
    if (result.bpm === null) {
      expect(result.warnings.length).toBeGreaterThan(0)
    }
  })

  it.each([22050, 44100])('estimates a 132 BPM 4/4 pitched tone-burst groove at %d Hz', (sampleRate) => {
    const bpm = 132
    const beatsPerBar = 4
    const bars = 4
    const beatSec = 60 / bpm
    const duration = beatSec * beatsPerBar * bars + 0.3
    const samples = new Float32Array(Math.ceil(duration * sampleRate))
    const pitches = [60, 64, 67, 72]
    const beatCount = beatsPerBar * bars
    const toneLen = Math.floor(sampleRate * 0.24)
    for (let b = 0; b < beatCount; b += 1) {
      const strong = b % beatsPerBar === 0
      const amp = strong ? 0.95 : 0.45
      const freq = 440 * Math.pow(2, (pitches[b % pitches.length]! - 69) / 12)
      const start = Math.round(b * beatSec * sampleRate)
      for (let i = 0; i < toneLen && start + i < samples.length; i += 1) {
        const t = i / sampleRate
        const fade = Math.min(1, i / (sampleRate * 0.008), (toneLen - i) / (sampleRate * 0.01))
        const env = Math.min(1, fade) * Math.exp(-t * 9)
        samples[start + i] = samples[start + i]! + amp * env * Math.sin(2 * Math.PI * freq * t)
      }
    }
    const result = analyzeRhythmPcm(samples, sampleRate)
    expect(result.bpm).not.toBeNull()
    expect(Math.abs(result.bpm! - bpm)).toBeLessThanOrEqual(2)
    expect(result.timeSignature).toBe('4/4')
  })

  it('analyzes a slice of an AudioBuffer with offset/duration', () => {
    const sampleRate = 22050
    const full = clickTrack({ bpm: 120, beatsPerBar: 4, bars: 8, sampleRate })
    const combined = new Float32Array(full.samples.length + sampleRate)
    // 前 1 秒静音，后面接 pattern
    combined.set(full.samples, sampleRate)
    const fakeBuffer = {
      sampleRate,
      length: combined.length,
      duration: combined.length / sampleRate,
      numberOfChannels: 1,
      getChannelData: () => combined,
    } as unknown as AudioBuffer
    const result = analyzeRhythmAudioBuffer(fakeBuffer, {
      offsetSec: 1,
      durationSec: 4,
    })
    expect(result.durationSec).toBeCloseTo(4, 2)
    expect(result.bpm).not.toBeNull()
    expect(Math.abs(result.bpm! - 120)).toBeLessThanOrEqual(2)
    expect(result.timeSignature).toBe('4/4')
  })
})
