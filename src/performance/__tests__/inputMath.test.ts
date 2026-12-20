import { describe, expect, it } from 'vitest'
import {
  applyVelocityCurve,
  clampPerformancePitch,
  mapPerformancePitch,
  velocityFromPointer,
} from '../inputMath'
import {
  PERFORMANCE_KEYBOARD_SEMITONES,
  PAD_BANKS,
  PERFORMANCE_PRESETS,
  describeTrackInstrument,
} from '../presets'
import { createTrack } from '../../audio/Clip'

describe('performance input math', () => {
  it('clamps and maps pitch with octave/transpose', () => {
    expect(clampPerformancePitch(60.4)).toBe(60)
    expect(clampPerformancePitch(-5)).toBe(0)
    expect(clampPerformancePitch(200)).toBe(127)
    expect(mapPerformancePitch(60, { octave: 1, transpose: 2 })).toBe(74)
    expect(mapPerformancePitch(60, { octave: -1, transpose: -2 })).toBe(46)
    expect(mapPerformancePitch(60, { octave: 1, transpose: 2, applyTranspose: false })).toBe(60)
    expect(mapPerformancePitch(130, { octave: 2 })).toBe(127)
    expect(mapPerformancePitch(-30, { octave: -2 })).toBe(0)
  })

  it('applies velocity curve and clamps to 1..127', () => {
    expect(applyVelocityCurve(100, 1)).toBe(100)
    expect(applyVelocityCurve(0, 1)).toBe(1)
    expect(applyVelocityCurve(200, 1)).toBe(127)
    expect(applyVelocityCurve(64, 0.65)).toBeGreaterThan(64)
    expect(applyVelocityCurve(64, 1.45)).toBeLessThan(64)
    expect(applyVelocityCurve(64, 0)).toBe(64)
    expect(applyVelocityCurve(64, 1.45)).toBeGreaterThanOrEqual(1)
  })

  it('estimates pointer velocity from position and optional pressure', () => {
    expect(velocityFromPointer({ positionRatio: 0 })).toBeLessThan(
      velocityFromPointer({ positionRatio: 1 }),
    )
    expect(
      velocityFromPointer({ positionRatio: 0.5, pressure: 0.9, pressureEnabled: true }),
    ).toBeGreaterThan(
      velocityFromPointer({ positionRatio: 0.5, pressure: 0.4, pressureEnabled: true }),
    )
    expect(velocityFromPointer({ positionRatio: 0.7, pressure: 0.5, pressureEnabled: false })).toBe(
      velocityFromPointer({ positionRatio: 0.7 }),
    )
    const low = velocityFromPointer({ positionRatio: 0, min: 28, max: 120 })
    const high = velocityFromPointer({ positionRatio: 1, min: 28, max: 120 })
    expect(low).toBeGreaterThanOrEqual(28)
    expect(high).toBeLessThanOrEqual(120)
  })
})

describe('performance presets and mappings', () => {
  it('provides built-in synth presets and GM drum pads', () => {
    expect(PERFORMANCE_PRESETS.map((p) => p.kind)).toContain('synth')
    expect(PERFORMANCE_PRESETS.map((p) => p.kind)).toContain('drumKit')
    expect(PERFORMANCE_PRESETS.some((p) => p.id === 'synth-triangle')).toBe(true)
    expect(PAD_BANKS.A.map((p) => p.pitch)).toEqual([36, 38, 42, 46, 39, 37, 49, 51])
    expect(PAD_BANKS.A.find((p) => p.pitch === 36)?.label).toBe('底鼓')
    expect(PAD_BANKS.B.length).toBe(8)
    expect(PAD_BANKS.B.every((p) => !PAD_BANKS.A.some((a) => a.pitch === p.pitch))).toBe(true)
  })

  it('maps computer keyboard starting at C4 and avoids M/Q global shortcuts', () => {
    expect(PERFORMANCE_KEYBOARD_SEMITONES['KeyA']).toBe(0)
    expect(PERFORMANCE_KEYBOARD_SEMITONES['KeyJ']).toBe(11)
    expect(PERFORMANCE_KEYBOARD_SEMITONES['KeyM']).toBeUndefined()
    expect(PERFORMANCE_KEYBOARD_SEMITONES['KeyQ']).toBeUndefined()
  })

  it('describes track instrument for target labels', () => {
    const plain = createTrack(0, 'midi', 'Lead')
    expect(describeTrackInstrument(plain)).toBe('默认三角波')
    expect(
      describeTrackInstrument({
        ...plain,
        instrument: { source: 'built-in:sawtooth', program: 82, name: '锯齿主音' },
      }),
    ).toBe('锯齿主音')
    expect(describeTrackInstrument({ ...plain, drumKit: true })).toBe('GM 鼓组')
  })
})
