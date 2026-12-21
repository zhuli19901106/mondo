import { describe, expect, it } from 'vitest'
import { buildModEnvelopeCurve, modEnvelopeValueAt, type ModEnvelopeShape } from '../sf2Envelope'

const env: ModEnvelopeShape = {
  delaySec: 0.1,
  attackSec: 0.2,
  holdSec: 0.1,
  decaySec: 0.2,
  sustain: 0.5,
  releaseSec: 0.1,
}

describe('R0-BQ SF2 ModEnv envelope shape', () => {
  it('follows delay / attack / hold / decay / sustain / release stages', () => {
    expect(modEnvelopeValueAt(env, 0.05, 1)).toBe(0)
    expect(modEnvelopeValueAt(env, 0.2, 1)).toBeCloseTo(0.5, 5)
    expect(modEnvelopeValueAt(env, 0.35, 1)).toBeCloseTo(1, 5)
    expect(modEnvelopeValueAt(env, 0.5, 1)).toBeCloseTo(0.75, 5)
    expect(modEnvelopeValueAt(env, 0.55, 1)).toBeCloseTo(0.625, 5)
    expect(modEnvelopeValueAt(env, 0.8, 1)).toBeCloseTo(0.5, 5)
    expect(modEnvelopeValueAt(env, 1.0, 1)).toBeCloseTo(0.5, 5)
    expect(modEnvelopeValueAt(env, 1.05, 1)).toBeCloseTo(0.25, 5)
    expect(modEnvelopeValueAt(env, 1.1, 1)).toBe(0)
    expect(modEnvelopeValueAt(env, 2, 1)).toBe(0)
    // 无 release / 零时长输入安全
    expect(modEnvelopeValueAt({ ...env, releaseSec: 0 }, 1.2, 1)).toBe(0)
    expect(modEnvelopeValueAt(env, 0, 0)).toBe(0)
  })

  it('builds a deterministic curve spanning note duration plus release with zero endpoints', () => {
    const curve = buildModEnvelopeCurve(env, 0.5, 64)
    expect(curve.length).toBe(64)
    expect(curve[0]).toBe(0)
    expect(curve[curve.length - 1]).toBe(0)
    expect(Math.max(...curve)).toBeGreaterThan(0.99)
    expect(Array.from(curve).every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true)
    // 末值强制为 0
    const tiny = buildModEnvelopeCurve(env, 0.1, 2)
    expect(tiny.length).toBe(2)
    expect(tiny[1]).toBe(0)
  })
})
