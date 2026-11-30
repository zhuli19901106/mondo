import { describe, expect, it } from 'vitest'
import { EQ_BAND_KEYS, defaultParams, normalizeEqParams } from '../effects'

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
