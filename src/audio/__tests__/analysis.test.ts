import { describe, expect, it } from 'vitest'
import { analyzeAudioBuffer } from '../analysis'

function fakeBuffer(left: Float32Array, right?: Float32Array, sampleRate = 48000): AudioBuffer {
  return {
    numberOfChannels: right ? 2 : 1,
    length: left.length,
    sampleRate,
    duration: left.length / sampleRate,
    getChannelData: (channel: number) => (channel === 1 && right ? right : left),
  } as unknown as AudioBuffer
}

describe('analyzeAudioBuffer', () => {
  it('computes peak / rms / crest for a sine', () => {
    const n = 48000
    const data = new Float32Array(n)
    for (let i = 0; i < n; i++) data[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5
    const metrics = analyzeAudioBuffer(fakeBuffer(data))
    expect(metrics.peak).toBeCloseTo(0.5, 2)
    expect(metrics.peakDb).toBeCloseTo(-6.02, 1)
    expect(metrics.rms).toBeCloseTo(0.3535, 2)
    expect(metrics.crestDb).toBeGreaterThan(2.8)
    expect(metrics.channels).toBe(1)
    expect(metrics.stereoCorrelation).toBe(1)
  })

  it('detects anti-correlated stereo and clipping', () => {
    const n = 1000
    const left = new Float32Array(n)
    const right = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      left[i] = 1
      right[i] = -1
    }
    const metrics = analyzeAudioBuffer(fakeBuffer(left, right))
    expect(metrics.stereoCorrelation).toBeCloseTo(-1, 4)
    expect(metrics.clippedSamples).toBe(n)
    expect(metrics.clipRatio).toBe(1)
  })
})
