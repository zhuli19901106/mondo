import { describe, expect, it } from 'vitest'
import {
  EQ_BAND_KEYS,
  defaultParams,
  normalizeAutoPanParams,
  normalizeChorusParams,
  normalizeDelayParams,
  normalizeDistortionParams,
  normalizeEqParams,
  normalizeFilterParams,
  normalizeFlangerParams,
  normalizeLimiterParams,
  normalizeMultibandParams,
  normalizeNoiseGateParams,
  normalizePhaserParams,
  normalizeReverbParams,
  normalizeTremoloParams,
} from '../effects'

describe('10-band EQ params', () => {
  it('maps legacy 3-band params into the 10-band layout', () => {
    const p = normalizeEqParams({ lowGain: -6, midGain: 3, highGain: 1.5 })
    expect(p.g125).toBe(-6)
    expect(p.g250).toBeCloseTo(-4.2)
    expect(p.g1k).toBe(3)
    expect(p.g8k).toBe(1.5)
    expect(p.g31).toBe(0)
    expect(p.output).toBe(0)
  })

  it('keeps explicit 10-band values over legacy fields', () => {
    const p = normalizeEqParams({ lowGain: -6, g31: 4, g16k: -2, output: 1 })
    expect(p.g31).toBe(4)
    expect(p.g16k).toBe(-2)
    expect(p.output).toBe(1)
    for (const key of EQ_BAND_KEYS) expect(Number.isFinite(p[key])).toBe(true)
  })

  it('returns a flat default curve', () => {
    const p = defaultParams('eq')
    for (const key of EQ_BAND_KEYS) expect(p[key]).toBe(0)
    expect(p.output).toBe(0)
  })
})

describe('R0-AO delay effect params', () => {
  it('returns delay defaults and clamps time/feedback/mix', () => {
    expect(defaultParams('delay')).toEqual({ delayTime: 0.25, feedback: 0.3, mix: 0.3 })
    expect(normalizeDelayParams({ delayTime: 0, feedback: 5, mix: 2 })).toEqual({
      delayTime: 0.02,
      feedback: 0.85,
      mix: 1,
    })
    expect(normalizeDelayParams({ delayTime: 5, feedback: -1, mix: -0.5 })).toEqual({
      delayTime: 1,
      feedback: 0,
      mix: 0,
    })
    expect(normalizeDelayParams({})).toEqual({ delayTime: 0.25, feedback: 0.3, mix: 0.3 })
  })
})

describe('R0-AP filter effect params', () => {
  it('returns filter defaults and clamps frequency/resonance/mode', () => {
    expect(defaultParams('filter')).toEqual({ frequency: 1000, resonance: 1, mode: 0 })
    expect(normalizeFilterParams({ frequency: 5, resonance: 100, mode: 0.9 })).toEqual({
      frequency: 20,
      resonance: 20,
      mode: 1,
    })
    expect(normalizeFilterParams({ frequency: 99999, resonance: -2, mode: 0.2 })).toEqual({
      frequency: 20000,
      resonance: 0.1,
      mode: 0,
    })
    expect(normalizeFilterParams({})).toEqual({ frequency: 1000, resonance: 1, mode: 0 })
  })
})

describe('R0-AQ reverb effect params', () => {
  it('returns reverb defaults and clamps decay/mix', () => {
    expect(defaultParams('reverb')).toEqual({ decay: 1.8, mix: 0.25 })
    expect(normalizeReverbParams({ decay: 0, mix: 2 })).toEqual({ decay: 0.2, mix: 1 })
    expect(normalizeReverbParams({ decay: 99, mix: -1 })).toEqual({ decay: 5, mix: 0 })
    expect(normalizeReverbParams({})).toEqual({ decay: 1.8, mix: 0.25 })
  })
})

describe('R0-AR distortion effect params', () => {
  it('returns distortion defaults and clamps drive/mix/level', () => {
    expect(defaultParams('distortion')).toEqual({ drive: 10, mix: 1, level: 0.5 })
    expect(normalizeDistortionParams({ drive: 0, mix: 2, level: -1 })).toEqual({
      drive: 0.1,
      mix: 1,
      level: 0,
    })
    expect(normalizeDistortionParams({ drive: 999, mix: -1, level: 5 })).toEqual({
      drive: 50,
      mix: 0,
      level: 1,
    })
    expect(normalizeDistortionParams({})).toEqual({ drive: 10, mix: 1, level: 0.5 })
  })
})

describe('R0-AS chorus effect params', () => {
  it('returns chorus defaults and clamps rate/depth/baseDelay/mix', () => {
    expect(defaultParams('chorus')).toEqual({ rate: 0.8, depth: 0.005, baseDelay: 0.012, mix: 0.5 })
    expect(normalizeChorusParams({ rate: 0, depth: 5, baseDelay: 10, mix: 2 })).toEqual({
      rate: 0.05,
      depth: 0.02,
      baseDelay: 0.05,
      mix: 1,
    })
    expect(normalizeChorusParams({ rate: 99, depth: -1, baseDelay: 0, mix: -1 })).toEqual({
      rate: 10,
      depth: 0,
      baseDelay: 0.002,
      mix: 0,
    })
    expect(normalizeChorusParams({})).toEqual({ rate: 0.8, depth: 0.005, baseDelay: 0.012, mix: 0.5 })
  })
})

describe('R0-AT flanger effect params', () => {
  it('returns flanger defaults and clamps rate/depth/baseDelay/feedback/mix', () => {
    expect(defaultParams('flanger')).toEqual({
      rate: 0.3,
      depth: 0.002,
      baseDelay: 0.003,
      feedback: 0.5,
      mix: 0.5,
    })
    expect(
      normalizeFlangerParams({ rate: 0, depth: 2, baseDelay: 5, feedback: 5, mix: 2 }),
    ).toEqual({
      rate: 0.05,
      depth: 0.01,
      baseDelay: 0.02,
      feedback: 0.9,
      mix: 1,
    })
    expect(
      normalizeFlangerParams({ rate: 99, depth: -1, baseDelay: 0, feedback: -1, mix: -1 }),
    ).toEqual({
      rate: 10,
      depth: 0,
      baseDelay: 0.001,
      feedback: 0,
      mix: 0,
    })
    expect(normalizeFlangerParams({})).toEqual({
      rate: 0.3,
      depth: 0.002,
      baseDelay: 0.003,
      feedback: 0.5,
      mix: 0.5,
    })
  })
})

describe('R0-AU phaser effect params', () => {
  it('returns phaser defaults and clamps rate/baseFreq/depth/mix', () => {
    expect(defaultParams('phaser')).toEqual({ rate: 0.5, baseFreq: 1000, depth: 600, mix: 0.5 })
    expect(normalizePhaserParams({ rate: 0, baseFreq: 10, depth: 9999, mix: 2 })).toEqual({
      rate: 0.05,
      baseFreq: 100,
      depth: 3000,
      mix: 1,
    })
    expect(normalizePhaserParams({ rate: 99, baseFreq: 99999, depth: -1, mix: -1 })).toEqual({
      rate: 10,
      baseFreq: 8000,
      depth: 0,
      mix: 0,
    })
    expect(normalizePhaserParams({})).toEqual({ rate: 0.5, baseFreq: 1000, depth: 600, mix: 0.5 })
  })
})

describe('R0-AV limiter effect params', () => {
  it('returns limiter defaults and clamps ceiling/mix', () => {
    expect(defaultParams('limiter')).toEqual({ ceiling: -6, mix: 1 })
    expect(normalizeLimiterParams({ ceiling: -99, mix: 2 })).toEqual({ ceiling: -36, mix: 1 })
    expect(normalizeLimiterParams({ ceiling: 6, mix: -1 })).toEqual({ ceiling: 0, mix: 0 })
    expect(normalizeLimiterParams({})).toEqual({ ceiling: -6, mix: 1 })
  })
})

describe('R0-AW tremolo effect params', () => {
  it('returns tremolo defaults and clamps rate/depth', () => {
    expect(defaultParams('tremolo')).toEqual({ rate: 5, depth: 0.5 })
    expect(normalizeTremoloParams({ rate: 0, depth: 99 })).toEqual({ rate: 0.1, depth: 1 })
    expect(normalizeTremoloParams({ rate: 99, depth: -1 })).toEqual({ rate: 20, depth: 0 })
    expect(normalizeTremoloParams({})).toEqual({ rate: 5, depth: 0.5 })
  })
})

describe('R0-AY multiband effect params', () => {
  it('returns multiband defaults and clamps thresholds/ratio', () => {
    expect(defaultParams('multiband')).toEqual({
      lowThreshold: -24,
      midThreshold: -24,
      highThreshold: -24,
      ratio: 4,
    })
    expect(
      normalizeMultibandParams({ lowThreshold: -99, midThreshold: 5, highThreshold: -1, ratio: 99 }),
    ).toEqual({
      lowThreshold: -60,
      midThreshold: 0,
      highThreshold: -1,
      ratio: 20,
    })
    expect(
      normalizeMultibandParams({ lowThreshold: 1, midThreshold: -99, highThreshold: 2, ratio: 0 }),
    ).toEqual({
      lowThreshold: 0,
      midThreshold: -60,
      highThreshold: 0,
      ratio: 1,
    })
    expect(normalizeMultibandParams({})).toEqual({
      lowThreshold: -24,
      midThreshold: -24,
      highThreshold: -24,
      ratio: 4,
    })
  })
})

describe('R0-AZ autopan effect params', () => {
  it('returns autopan defaults and clamps rate/depth', () => {
    expect(defaultParams('autopan')).toEqual({ rate: 1, depth: 0.8 })
    expect(normalizeAutoPanParams({ rate: 0, depth: 5 })).toEqual({ rate: 0.1, depth: 1 })
    expect(normalizeAutoPanParams({ rate: 99, depth: -1 })).toEqual({ rate: 10, depth: 0 })
    expect(normalizeAutoPanParams({})).toEqual({ rate: 1, depth: 0.8 })
  })
})

describe('R0-BD noisegate effect params', () => {
  it('returns noisegate defaults and clamps threshold/attack/release/range', () => {
    expect(defaultParams('noisegate')).toEqual({
      threshold: -40,
      attack: 0.003,
      release: 0.15,
      range: -60,
    })
    expect(
      normalizeNoiseGateParams({ threshold: -99, attack: 0, release: 0, range: 5 }),
    ).toEqual({
      threshold: -80,
      attack: 0.0005,
      release: 0.01,
      range: 0,
    })
    expect(
      normalizeNoiseGateParams({ threshold: 5, attack: 1, release: 9, range: -999 }),
    ).toEqual({
      threshold: 0,
      attack: 0.1,
      release: 2,
      range: -90,
    })
    expect(normalizeNoiseGateParams({})).toEqual({
      threshold: -40,
      attack: 0.003,
      release: 0.15,
      range: -60,
    })
  })
})
