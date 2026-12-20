import { describe, expect, it } from 'vitest'
import { transcribeAudioBuffer, transcribePcm } from '../transcribe'

interface Tone {
  pitch: number
  startSec: number
  durationSec: number
}

function synth(
  tones: Tone[],
  durationSec: number,
  sampleRate = 22050,
  amp = 0.55,
): Float32Array {
  const samples = new Float32Array(Math.ceil(durationSec * sampleRate))
  for (const tone of tones) {
    const freq = 440 * Math.pow(2, (tone.pitch - 69) / 12)
    const start = Math.floor(tone.startSec * sampleRate)
    const end = Math.min(samples.length, Math.floor((tone.startSec + tone.durationSec) * sampleRate))
    const fade = Math.floor(sampleRate * 0.008)
    for (let i = start; i < end; i++) {
      const local = i - start
      const total = end - start
      const env = Math.min(1, local / fade, (total - local) / fade)
      const t = (i - start) / sampleRate
      samples[i] = samples[i]! + amp * env * Math.sin(2 * Math.PI * freq * t)
    }
  }
  return samples
}

describe('transcribePcm', () => {
  it('detects a short monophonic melody and preserves approximate timing', async () => {
    const tones: Tone[] = [
      { pitch: 60, startSec: 0, durationSec: 0.36 },
      { pitch: 64, startSec: 0.48, durationSec: 0.36 },
      { pitch: 67, startSec: 0.96, durationSec: 0.4 },
    ]
    const samples = synth(tones, 1.6)
    const result = await transcribePcm(samples, 22050, {
      tempo: 96,
      quantize: 'off',
      minPitch: 48,
      maxPitch: 84,
      minDurationMs: 60,
    })
    expect(result.notes.map((n) => n.pitch)).toEqual([60, 64, 67])
    expect(result.notes).toHaveLength(3)
    expect(result.notes[0]!.startSec).toBeLessThan(0.12)
    expect(result.notes[1]!.startSec).toBeGreaterThan(0.35)
    expect(result.notes[1]!.startSec).toBeLessThan(0.62)
    expect(result.notes[2]!.startSec).toBeGreaterThan(0.82)
    expect(result.notes[2]!.startSec).toBeLessThan(1.1)
    expect(result.notes.every((n) => n.durationSec > 0.2)).toBe(true)
    expect(result.detectedMinPitch).toBe(60)
    expect(result.detectedMaxPitch).toBe(67)
    expect(result.voicedRatio).toBeGreaterThan(0.4)
    for (const note of result.notes) {
      expect(typeof note.confidence).toBe('number')
      expect(note.confidence!).toBeGreaterThanOrEqual(0)
      expect(note.confidence!).toBeLessThanOrEqual(1)
    }
    expect(result.averageConfidence).not.toBeNull()
    expect(result.averageConfidence!).toBeGreaterThan(0.4)
    expect(result.lowConfidenceCount).toBeGreaterThanOrEqual(0)
    expect(result.lowConfidenceThreshold).toBeGreaterThan(0)
  })

  it('quantizes note starts and durations to the selected grid', async () => {
    const samples = synth(
      [
        { pitch: 62, startSec: 0.13, durationSec: 0.31 },
        { pitch: 65, startSec: 0.58, durationSec: 0.4 },
      ],
      1.2,
    )
    const result = await transcribePcm(samples, 22050, {
      tempo: 120,
      quantize: '1/16',
      minPitch: 48,
      maxPitch: 84,
      minDurationMs: 50,
    })
    expect(result.notes.map((n) => n.pitch)).toEqual([62, 65])
    const step = 0.125
    for (const n of result.notes) {
      const startRem = Math.abs(n.startSec - Math.round(n.startSec / step) * step)
      const durRem = Math.abs(n.durationSec - Math.round(n.durationSec / step) * step)
      expect(startRem).toBeLessThan(0.002)
      expect(durRem).toBeLessThan(0.002)
    }
  })

  it('returns an empty result and a warning for silence or noisy input', async () => {
    const silent = new Float32Array(22050)
    const result = await transcribePcm(silent, 22050, { tempo: 120, quantize: '1/16' })
    expect(result.notes).toEqual([])
    expect(result.warnings.length).toBeGreaterThan(0)

    let s = 12345
    const noise = new Float32Array(22050)
    for (let i = 0; i < noise.length; i++) {
      s = (s * 1664525 + 1013904223) >>> 0
      noise[i] = ((s / 0xffffffff) * 2 - 1) * 0.25
    }
    const noisy = await transcribePcm(noise, 22050, { tempo: 120, quantize: 'off' })
    expect(noisy.notes).toEqual([])
    expect(noisy.averageConfidence).toBeNull()
    expect(noisy.lowConfidenceCount).toBe(0)
  })

  it('splits repeated notes of the same pitch when articulation dips the energy', async () => {
    const sampleRate = 22050
    const noteDur = 0.42
    const count = 2
    const freq = 440 * Math.pow(2, ((60 - 69) / 12))
    const samples = new Float32Array(Math.ceil(noteDur * count * sampleRate))
    for (let n = 0; n < count; n++) {
      const start = Math.floor(n * noteDur * sampleRate)
      const end = Math.floor((n + 1) * noteDur * sampleRate)
      const noteLen = end - start
      const attack = Math.floor(sampleRate * 0.012)
      const release = Math.floor(sampleRate * 0.075)
      for (let i = 0; i < noteLen && start + i < samples.length; i++) {
        let env = 1
        if (i < attack) env = i / attack
        const relStart = noteLen - release
        if (i > relStart) env *= Math.max(0.12, 1 - (0.88 * (i - relStart)) / release)
        env *= 1 - 0.15 * (i / noteLen)
        samples[start + i] = 0.5 * env * Math.sin((2 * Math.PI * freq * i) / sampleRate)
      }
    }
    const result = await transcribePcm(samples, sampleRate, {
      tempo: 120,
      quantize: 'off',
      minPitch: 48,
      maxPitch: 84,
      minDurationMs: 80,
    })
    expect(result.notes.map((n) => n.pitch)).toEqual([60, 60])
    expect(result.notes[0]!.startSec).toBeLessThan(0.12)
    expect(result.notes[1]!.startSec).toBeGreaterThan(0.3)
    expect(result.notes[1]!.startSec).toBeLessThan(0.55)
  })

  it('marks low-confidence notes and emits a warning on noisy input', async () => {
    const sampleRate = 22050
    const samples = new Float32Array(Math.floor(sampleRate * 1.2))
    let s = 12345
    for (let i = 0; i < samples.length; i++) {
      s = (s * 1664525 + 1013904223) >>> 0
      const noise = ((s / 0xffffffff) * 2 - 1) * 0.37
      const t = i / sampleRate
      const env = Math.min(1, i / (sampleRate * 0.01), (samples.length - i) / (sampleRate * 0.01))
      samples[i] = (0.4 * Math.sin(2 * Math.PI * 440 * t) + noise) * env
    }
    const result = await transcribePcm(samples, sampleRate, {
      tempo: 120,
      quantize: 'off',
      minPitch: 48,
      maxPitch: 84,
      minDurationMs: 60,
    })
    expect(result.notes.length).toBeGreaterThan(0)
    const lowByHand = result.notes.filter(
      (n) => (n.confidence ?? 1) < result.lowConfidenceThreshold,
    ).length
    expect(lowByHand).toBeGreaterThan(0)
    expect(result.lowConfidenceCount).toBe(lowByHand)
    expect(result.warnings.some((w) => w.includes('低置信'))).toBe(true)
  })

  it('transcribes only the requested offset/duration slice of an AudioBuffer', async () => {
    const samples = synth(
      [
        { pitch: 67, startSec: 0.1, durationSec: 0.3 },
        { pitch: 72, startSec: 1.3, durationSec: 0.35 },
        { pitch: 76, startSec: 1.95, durationSec: 0.4 },
      ],
      2.8,
    )
    const fakeBuffer = {
      sampleRate: 22050,
      length: samples.length,
      duration: samples.length / 22050,
      numberOfChannels: 1,
      getChannelData: () => samples,
    } as unknown as AudioBuffer
    const result = await transcribeAudioBuffer(fakeBuffer, {
      offsetSec: 1.2,
      durationSec: 1.3,
      tempo: 120,
      quantize: 'off',
      minPitch: 48,
      maxPitch: 84,
      minDurationMs: 60,
    })
    expect(result.duration).toBeCloseTo(1.3, 5)
    expect(result.notes.map((n) => n.pitch)).toEqual([72, 76])
    expect(result.notes[0]!.startSec).toBeLessThan(0.2)
    expect(result.notes[1]!.startSec).toBeGreaterThan(0.6)
    expect(result.notes[1]!.startSec).toBeLessThan(0.95)
  })
})
