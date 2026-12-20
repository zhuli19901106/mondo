import { describe, expect, it } from 'vitest'
import {
  analyzeLenses,
  buildMotifProposals,
  chordVoicing,
  generateChordProposals,
  parseChordSymbol,
} from '../theory'
import type { MidiNote } from '../Clip'

function notes(...pairs: Array<[number, number, number]>): MidiNote[] {
  return pairs.map(([pitch, startSec, durationSec], i) => ({
    id: `n${i}`,
    pitch,
    velocity: 96,
    startSec,
    durationSec,
  }))
}

describe('analyzeLenses', () => {
  it('offers the best fitting reading first without changing the notes', () => {
    const seed = notes([60, 0, 0.4], [62, 0.4, 0.4], [64, 0.8, 0.4], [67, 1.2, 0.4], [69, 1.6, 0.4], [60, 2.0, 0.6])
    const copy = JSON.parse(JSON.stringify(seed)) as MidiNote[]
    const lenses = analyzeLenses(seed)
    expect(lenses.length).toBeGreaterThanOrEqual(2)
    expect(lenses[0]!.label).toBe('C 大调')
    expect(lenses[0]!.fit).toBe(1)
    expect(lenses[0]!.explanation).toContain('主音')
    expect(seed).toEqual(copy)
    expect(new Set(lenses.map((l) => l.tonic)).size).toBe(lenses.length)
  })

  it('returns no reading for an empty seed', () => {
    expect(analyzeLenses([])).toEqual([])
  })
})

describe('buildMotifProposals', () => {
  const seed = notes([60, 0, 0.4], [62, 0.5, 0.4], [64, 1.0, 0.4])
  const lens = analyzeLenses(
    notes([60, 0, 0.4], [64, 0.4, 0.4], [67, 0.8, 0.4], [60, 1.2, 0.6]),
  )[0]!

  it('creates three proposal candidates', () => {
    const proposals = buildMotifProposals(seed, 1.5, lens)
    expect(proposals.map((p) => p.kind)).toEqual(['sequence', 'inversion', 'retrograde'])
    expect(proposals.every((p) => p.notes.length === seed.length)).toBe(true)
  })

  it('moves one scale step up for sequence', () => {
    const sequence = buildMotifProposals(seed, 1.5, lens)[0]!
    expect(sequence.notes.map((n) => n.pitch)).toEqual([62, 64, 65])
  })

  it('keeps the first note as inversion axis and preserves rhythm', () => {
    const inversion = buildMotifProposals(seed, 1.5, lens)[1]!
    expect(inversion.notes[0]!.pitch).toBe(60)
    expect(inversion.notes.map((n) => n.startSec)).toEqual([0, 0.5, 1.0])
  })

  it('reverses time positions for retrograde while keeping pitch and duration', () => {
    const retro = buildMotifProposals(seed, 1.5, lens)[2]!
    expect(retro.notes.map((n) => n.pitch)).toEqual([60, 62, 64])
    expect(retro.notes.map((n) => Number(n.startSec.toFixed(3)))).toEqual([1.1, 0.6, 0.1])
    expect(retro.notes.map((n) => n.durationSec)).toEqual([0.4, 0.4, 0.4])
  })
})

describe('chord proposals', () => {
  const lens = analyzeLenses(
    notes([60, 0, 0.4], [64, 0.4, 0.4], [67, 0.8, 0.4], [60, 1.2, 0.6]),
  )[0]!

  it('returns stable, colorful and adventurous four-bar candidates', () => {
    const proposals = generateChordProposals(lens, 4)
    expect(proposals.map((p) => p.name)).toEqual(['稳健', '有色彩', '冒险'])
    expect(proposals.every((p) => p.chords.length === 4)).toBe(true)
    expect(proposals[0]!.chords.map((c) => c.symbol)).toEqual(['C', 'F', 'G', 'C'])
    expect(proposals[1]!.chords.map((c) => c.symbol)).toEqual(['C', 'Am', 'F', 'G'])
  })

  it('parses manual chord symbols and builds voicings', () => {
    expect(parseChordSymbol('Am7')?.symbol).toBe('Am7')
    expect(parseChordSymbol('Cmaj7')?.symbol).toBe('Cmaj7')
    expect(parseChordSymbol('F#dim')?.symbol).toBe('F#dim')
    expect(parseChordSymbol('not-a-chord')).toBeNull()
    const c = parseChordSymbol('C')!
    expect(chordVoicing(c, 3)).toEqual([48, 52, 55])
  })
})
