import { describe, expect, it } from 'vitest'
import {
  buildDiatonicChords,
  scalePitchClassesForProjectKey,
} from '../assist'

describe('performance assist: scale and diatonic chords', () => {
  it('computes C major scale pitch classes and 7 diatonic triads', () => {
    const key = { root: 'C' as const, mode: 'major' as const }
    expect(Array.from(scalePitchClassesForProjectKey(key)).sort((a, b) => a - b)).toEqual([
      0, 2, 4, 5, 7, 9, 11,
    ])
    const chords = buildDiatonicChords(key)
    expect(chords.map((c) => c.roman)).toEqual(['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'])
    expect(chords.map((c) => c.symbol)).toEqual(['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bdim'])
    expect(chords[0]!.pitches).toEqual([60, 64, 67])
    expect(chords[1]!.pitches).toEqual([62, 65, 69])
    expect(chords[4]!.pitches).toEqual([67, 71, 74])
    expect(chords[6]!.pitches).toEqual([71, 74, 77])
  })

  it('computes A minor natural scale and triads', () => {
    const key = { root: 'A' as const, mode: 'minor' as const }
    expect(Array.from(scalePitchClassesForProjectKey(key)).sort((a, b) => a - b)).toEqual([
      0, 2, 4, 5, 7, 9, 11,
    ])
    const chords = buildDiatonicChords(key)
    expect(chords.map((c) => c.roman)).toEqual(['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'])
    expect(chords[0]).toMatchObject({ symbol: 'Am', pitches: [69, 72, 76] })
    expect(chords[1]?.symbol).toBe('Bdim')
    expect(chords[2]?.symbol).toBe('C')
  })

  it('uses the raised seventh pitch class for G major', () => {
    const key = { root: 'G' as const, mode: 'major' as const }
    const pcs = scalePitchClassesForProjectKey(key)
    expect(pcs.has(6)).toBe(true)
    expect(pcs.has(5)).toBe(false)
    const chords = buildDiatonicChords(key)
    expect(chords[0]).toMatchObject({ symbol: 'G', pitches: [67, 71, 74] })
    expect(chords[6]?.symbol).toBe('F#dim')
    for (const chord of chords) {
      for (const pitch of chord.pitches) {
        expect(pitch).toBeGreaterThanOrEqual(0)
        expect(pitch).toBeLessThanOrEqual(127)
      }
    }
  })
})
