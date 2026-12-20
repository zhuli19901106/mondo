import { describe, expect, it } from 'vitest'
import {
  analyzeChordsAudioBuffer,
  analyzeChordsPcm,
  buildChordTrackEvents,
  normalizeChordSymbolInput,
} from '../chordAnalysis'

interface ChordSpecInput {
  pitches: number[]
  durationSec: number
}

function synthChords(
  chords: ChordSpecInput[],
  sampleRate = 22050,
): { samples: Float32Array; sampleRate: number } {
  const total = chords.reduce((sum, c) => sum + c.durationSec, 0)
  const samples = new Float32Array(Math.ceil(total * sampleRate))
  let cursor = 0
  for (const chord of chords) {
    const start = Math.floor(cursor * sampleRate)
    const len = Math.floor(chord.durationSec * sampleRate)
    const fadeSamples = Math.max(1, Math.floor(0.015 * sampleRate))
    for (let i = 0; i < len; i += 1) {
      const t = i / sampleRate
      const fadeIn = Math.min(1, i / fadeSamples)
      const fadeOut = Math.min(1, (len - i) / fadeSamples)
      const env = Math.min(fadeIn, fadeOut)
      let v = 0
      for (const pitch of chord.pitches) {
        const freq = 440 * Math.pow(2, (pitch - 69) / 12)
        v += 0.18 * env * Math.sin(2 * Math.PI * freq * t)
      }
      if (start + i < samples.length) samples[start + i] = samples[start + i]! + v
    }
    cursor += chord.durationSec
  }
  return { samples, sampleRate }
}

const progression: ChordSpecInput[] = [
  { pitches: [60, 64, 67], durationSec: 1.2 }, // C
  { pitches: [67, 71, 74], durationSec: 1.2 }, // G
  { pitches: [69, 72, 76], durationSec: 1.2 }, // Am
  { pitches: [65, 69, 72], durationSec: 1.2 }, // F
]

describe('audio chord analysis (A4-2b)', () => {
  it('recognizes a synthetic C–G–Am–F triad progression with timings and confidence', () => {
    const { samples, sampleRate } = synthChords(progression)
    const result = analyzeChordsPcm(samples, sampleRate)
    expect(result.segments.map((s) => s.symbol)).toEqual(['C', 'G', 'Am', 'F'])
    expect(result.segments).toHaveLength(4)
    const expectedStarts = [0, 1.2, 2.4, 3.6]
    result.segments.forEach((segment, index) => {
      expect(segment.startSec).toBeCloseTo(expectedStarts[index]!, 1)
      expect(segment.durationSec).toBeGreaterThan(0.8)
      expect(segment.durationSec).toBeLessThan(1.5)
      expect(segment.confidence).toBeGreaterThan(0.75)
      expect(segment.confidence).toBeLessThanOrEqual(1)
    })
    expect(result.durationSec).toBeCloseTo(4.8, 2)
    expect(result.averageConfidence).not.toBeNull()
    expect(result.averageConfidence!).toBeGreaterThan(0.8)
    expect(result.frameCount).toBeGreaterThan(10)
    expect(result.voicedFrameCount).toBeGreaterThan(10)
    expect(result.warnings).toEqual([])
  })

  it('recognizes chords at 44.1kHz and detects seventh chords', () => {
    const seventh: ChordSpecInput[] = [
      { pitches: [60, 64, 67, 71], durationSec: 1.4 }, // Cmaj7
      { pitches: [67, 71, 74, 77], durationSec: 1.4 }, // G7
    ]
    const { samples, sampleRate } = synthChords(seventh, 44100)
    const result = analyzeChordsPcm(samples, sampleRate)
    expect(result.segments.map((s) => s.symbol)).toEqual(['Cmaj7', 'G7'])
    expect(result.segments.every((s) => s.confidence > 0.7)).toBe(true)
  })

  it('supports offset/duration slices of PCM and AudioBuffer', () => {
    const { samples, sampleRate } = synthChords(progression)
    const pcmSlice = analyzeChordsPcm(samples, sampleRate, {
      offsetSec: 1.2,
      durationSec: 2.4,
    })
    expect(pcmSlice.segments.map((s) => s.symbol)).toEqual(['G', 'Am'])
    expect(pcmSlice.durationSec).toBeCloseTo(2.4, 2)
    expect(pcmSlice.segments[0]!.startSec).toBeLessThan(0.25)

    const fakeBuffer = {
      sampleRate,
      length: samples.length,
      duration: samples.length / sampleRate,
      numberOfChannels: 1,
      getChannelData: () => samples,
    } as unknown as AudioBuffer
    const bufferSlice = analyzeChordsAudioBuffer(fakeBuffer, {
      offsetSec: 2.4,
      durationSec: 2.4,
    })
    expect(bufferSlice.segments.map((s) => s.symbol)).toEqual(['Am', 'F'])
    expect(bufferSlice.segments[0]!.startSec).toBeLessThan(0.25)
  })

  it('handles silence, empty, short, noise and single-note boundaries safely', () => {
    expect(analyzeChordsPcm(new Float32Array(0), 22050).segments).toEqual([])
    expect(analyzeChordsPcm(new Float32Array(0), 22050).warnings.length).toBeGreaterThan(0)

    const silent = analyzeChordsPcm(new Float32Array(22050 * 2), 22050)
    expect(silent.segments).toEqual([])
    expect(silent.warnings.some((w) => w.includes('静音'))).toBe(true)

    const short = analyzeChordsPcm(new Float32Array(1000), 22050)
    expect(short.segments).toEqual([])
    expect(short.warnings.some((w) => w.includes('过短'))).toBe(true)

    // 单音（只有一个音高类）：不应误判为稳定和弦
    const single = synthChords([{ pitches: [69], durationSec: 2 }])
    const singleResult = analyzeChordsPcm(single.samples, single.sampleRate)
    expect(singleResult.segments).toEqual([])
    expect(singleResult.warnings.length).toBeGreaterThan(0)

    // 白噪声：无稳定和弦（允许极低置信/无结果，但必须 warnings 且置信度合理）
    const noise = new Float32Array(22050 * 2)
    let seed = 2463534242
    for (let i = 0; i < noise.length; i += 1) {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      noise[i] = ((seed >>> 0) / 0xffffffff) * 2 * 0.3 - 0.3
    }
    const noiseResult = analyzeChordsPcm(noise, 22050)
    expect(noiseResult.segments.length).toBe(0)
    expect(noiseResult.warnings.length).toBeGreaterThan(0)
  })

  it('builds canonical chord track events with ignored/invalid segments filtered', () => {
    const events = buildChordTrackEvents(
      [
        { startSec: 0, durationSec: 1.2, symbol: 'c' },
        { startSec: 1.2, durationSec: 1.2, symbol: 'am', ignored: true },
        { startSec: 2.4, durationSec: 1.2, symbol: 'not-a-chord' },
        { startSec: 3.6, durationSec: 1.2, symbol: 'fmaj7' },
      ],
      10,
    )
    expect(events.map((e) => e.symbol)).toEqual(['C', 'Fmaj7'])
    expect(events[0]!.startTime).toBeCloseTo(10, 6)
    expect(events[1]!.startTime).toBeCloseTo(13.6, 6)
    expect(events[1]!.duration).toBeCloseTo(1.2, 6)
    expect(normalizeChordSymbolInput(' am7 ')).toBe('Am7')
    expect(new Set(events.map((e) => e.id)).size).toBe(events.length)
  })
})
