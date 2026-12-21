import { describe, expect, it } from 'vitest'
import { defaultParams, normalizeEffectParams, type EffectType } from '../effects'
import { EFFECT_PRESETS, findMatchingPreset, presetsForEffect } from '../effects/presets'

const ALL_TYPES: EffectType[] = [
  'gain',
  'pan',
  'invertPhase',
  'eq',
  'compressor',
  'delay',
  'filter',
  'reverb',
  'distortion',
  'chorus',
  'flanger',
  'phaser',
  'limiter',
  'tremolo',
  'multiband',
  'autopan',
  'noisegate',
]

describe('R0-AX effect presets', () => {
  it('provides unique, finite, already-normalized presets for every effect type', () => {
    expect(Object.keys(EFFECT_PRESETS).sort()).toEqual([...ALL_TYPES].sort())
    for (const type of ALL_TYPES) {
      const presets = presetsForEffect(type)
      expect(presets.length).toBeGreaterThan(0)
      const ids = new Set(presets.map((p) => p.id))
      expect(ids.size).toBe(presets.length)
      for (const preset of presets) {
        expect(preset.name.length).toBeGreaterThan(0)
        expect(normalizeEffectParams(type, preset.params)).toEqual(preset.params)
        for (const value of Object.values(preset.params)) {
          expect(Number.isFinite(value)).toBe(true)
        }
      }
    }
  })

  it('finds matching presets by normalized parameters and rejects custom values', () => {
    const echo = EFFECT_PRESETS.delay.find((p) => p.id === 'echo')!
    expect(findMatchingPreset('delay', echo.params)?.id).toBe('echo')
    expect(findMatchingPreset('delay', { delayTime: 0.25, feedback: 0.3, mix: 0.3 })).toBeNull()
    expect(findMatchingPreset('reverb', { decay: 2.5, mix: 0.4 })?.id).toBe('hall')
    expect(findMatchingPreset('limiter', { ceiling: -12, mix: 1 })?.id).toBe('minus12')
    expect(findMatchingPreset('gain', { gain: 1 })?.id).toBe('unity')
    expect(findMatchingPreset('gain', { gain: 0.75 })).toBeNull()
    expect(findMatchingPreset('limiter', defaultParams('limiter'))?.id).toBe('minus6')
    expect(findMatchingPreset('tremolo', { rate: 2, depth: 1 })?.id).toBe('slow')
  })

  it('matches after clamping out-of-range values to preset boundaries', () => {
    expect(findMatchingPreset('tremolo', { rate: 2, depth: 99 })?.id).toBe('slow')
    expect(findMatchingPreset('limiter', { ceiling: 99, mix: 1 })).toBeNull()
    expect(findMatchingPreset('chorus', { rate: 0.5, depth: 0.003, baseDelay: 0.012, mix: 0.35 })?.id).toBe('subtle')
  })
})
