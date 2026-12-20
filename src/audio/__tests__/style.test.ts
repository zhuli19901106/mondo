import { describe, expect, it } from 'vitest'
import {
  buildStyleAdaptation,
  collectTrackRangeNotes,
  detectSourceBackingTracks,
  hasFullProjectChordCoverage,
  styleBarSeconds,
} from '../style'
import {
  createMidiClip,
  createTrack,
  type ChordEvent,
  type MidiNote,
} from '../Clip'
import { parseChordSymbol } from '../theory'

const beat = 60 / 96
const bar = beat * 4

function twinkle(): MidiNote[] {
  const seq: Array<[number, number, number]> = [
    [60, 0, 1], [60, 1, 1], [67, 2, 1], [67, 3, 1],
    [69, 4, 1], [69, 5, 1], [67, 6, 2],
    [65, 8, 1], [65, 9, 1], [64, 10, 1], [64, 11, 1],
    [62, 12, 1], [62, 13, 1], [60, 14, 2],
  ]
  return seq.map(([pitch, startBeat, beats], i) => ({
    id: `n${i}`,
    pitch,
    velocity: 96,
    startSec: startBeat * beat,
    durationSec: beats * beat * 0.9,
  }))
}

function chordTrack(): ChordEvent[] {
  return [
    { id: 'c1', startTime: 0, duration: bar, symbol: 'C' },
    { id: 'c2', startTime: bar, duration: bar, symbol: 'Am' },
    { id: 'c3', startTime: bar * 2, duration: bar, symbol: 'F' },
    { id: 'c4', startTime: bar * 3, duration: bar, symbol: 'G' },
  ]
}

describe('buildStyleAdaptation', () => {
  it('keeps melody untouched and generates jazz comping and walking bass', () => {
    const melody = twinkle()
    const copy = JSON.parse(JSON.stringify(melody)) as MidiNote[]
    const result = buildStyleAdaptation({
      sourceName: '小星星',
      startTime: 0,
      notes: melody,
      duration: bar * 4,
      tempo: 96,
      timeSignature: '4/4',
      chordSource: 'auto',
      styleId: 'jazz',
    })
    expect(melody).toEqual(copy)
    expect(result.melodyNotes).toEqual(copy)
    expect(result.bars).toBe(4)
    expect(result.durationSec).toBeCloseTo(bar * 4)
    expect(result.chords).toHaveLength(4)
    expect(result.chords.every((c) => parseChordSymbol(c.symbol))).toBe(true)
    expect(result.chords.every((c) => /7/.test(c.symbol))).toBe(true)
    expect(result.chords[0]!.rootPc).toBe(0)
    expect(result.chords[result.chords.length - 1]!.rootPc).toBe(0)
    expect(result.warnings).toEqual([])
    const comping = result.layers.find((l) => l.role === 'comping')!
    const bass = result.layers.find((l) => l.role === 'bass')!
    expect(comping.notes.length).toBeGreaterThan(0)
    expect(bass.notes.length).toBeGreaterThan(0)
    expect(comping.notes.every((n) => n.pitch >= 40 && n.pitch <= 84)).toBe(true)
    expect(bass.notes.every((n) => n.pitch >= 28 && n.pitch <= 60)).toBe(true)
    expect(bass.notes.length).toBe(result.bars * 4)
  })

  it('uses triads and a different rhythmic accompaniment for pop', () => {
    const melody = twinkle()
    const pop = buildStyleAdaptation({
      sourceName: '小星星',
      startTime: 0,
      notes: melody,
      duration: bar * 4,
      tempo: 96,
      timeSignature: '4/4',
      chordSource: 'auto',
      styleId: 'pop',
    })
    expect(pop.melodyNotes).toEqual(melody)
    expect(pop.chords.every((c) => parseChordSymbol(c.symbol))).toBe(true)
    expect(pop.chords.every((c) => !/7|9|maj|madd/.test(c.symbol))).toBe(true)
    const comping = pop.layers.find((l) => l.role === 'comping')!
    const bass = pop.layers.find((l) => l.role === 'bass')!
    expect(comping.notes.length).toBeGreaterThan(0)
    expect(bass.notes.length).toBeGreaterThan(0)
    // 4/4 pop comping has 4 hits per bar per chord pitch; jazz comping has 3 hits.
    expect(comping.notes.length).toBeGreaterThan(bass.notes.length)
    expect(bass.notes.length).toBe(pop.bars * 3)
  })

  it('applies manual recipe overrides for harmony and density without touching melody', () => {
    const melody = twinkle()
    const full = buildStyleAdaptation({
      sourceName: '小星星', startTime: 0, notes: melody, duration: bar * 4, tempo: 96,
      timeSignature: '4/4', chordSource: 'auto', styleId: 'jazz',
    })
    const sparse = buildStyleAdaptation({
      sourceName: '小星星', startTime: 0, notes: melody, duration: bar * 4, tempo: 96,
      timeSignature: '4/4', chordSource: 'auto', styleId: 'jazz',
      recipe: { harmony: 'triads', compingDensity: 0.5, bassDensity: 0.5 },
    })
    expect(sparse.melodyNotes).toEqual(melody)
    expect(sparse.recipe).toEqual({
      harmony: 'triads',
      compingDensity: 0.5,
      bassDensity: 0.5,
      drumDensity: 1,
    })
    expect(sparse.chords.every((c) => !/7/.test(c.symbol))).toBe(true)
    const compingFull = full.layers.find((l) => l.role === 'comping')!.notes.length
    const compingSparse = sparse.layers.find((l) => l.role === 'comping')!.notes.length
    const bassFull = full.layers.find((l) => l.role === 'bass')!.notes.length
    const bassSparse = sparse.layers.find((l) => l.role === 'bass')!.notes.length
    expect(compingSparse).toBeLessThan(compingFull)
    expect(bassSparse).toBeLessThan(bassFull)
    expect(sparse.layers.every((l) => l.notes.every((n) => n.durationSec > 0))).toBe(true)
    const drums = sparse.layers.find((l) => l.role === 'drums')
    expect(drums?.drumKit).toBe(true)
    expect(drums!.notes.length).toBeGreaterThan(0)
  })

  it('restyles project chords without rewriting melody', () => {
    const melody = twinkle()
    const projectChords = chordTrack()
    const jazz = buildStyleAdaptation({
      sourceName: '小星星',
      startTime: 0,
      notes: melody,
      duration: bar * 4,
      tempo: 96,
      timeSignature: '4/4',
      chordSource: 'project',
      projectChords,
      styleId: 'jazz',
    })
    expect(jazz.chordSource).toBe('project')
    expect(jazz.chords.map((c) => c.symbol)).toEqual(['Cmaj7', 'Am7', 'Fmaj7', 'G7'])
    expect(jazz.melodyNotes).toEqual(melody)

    const pop = buildStyleAdaptation({
      sourceName: '小星星',
      startTime: 0,
      notes: melody,
      duration: bar * 4,
      tempo: 96,
      timeSignature: '4/4',
      chordSource: 'project',
      projectChords,
      styleId: 'pop',
    })
    expect(pop.chordSource).toBe('project')
    expect(pop.chords.map((c) => c.symbol)).toEqual(['C', 'Am', 'F', 'G'])
    expect(pop.melodyNotes).toEqual(melody)
  })

  it('falls back to auto harmony when the chord track does not cover the range', () => {
    const melody = twinkle()
    const result = buildStyleAdaptation({
      sourceName: '小星星',
      startTime: 0,
      notes: melody,
      duration: bar * 4,
      tempo: 96,
      timeSignature: '4/4',
      chordSource: 'project',
      projectChords: [{ id: 'c1', startTime: 0, duration: bar, symbol: 'C' }],
      styleId: 'pop',
    })
    expect(result.chordSource).toBe('auto')
    expect(result.chords).toHaveLength(4)
    expect(result.warnings.some((w) => w.includes('未覆盖'))).toBe(true)
  })

  it('detects full project chord coverage by bar midpoints', () => {
    expect(styleBarSeconds(96, '4/4')).toBeCloseTo(2.5)
    expect(hasFullProjectChordCoverage(chordTrack(), 0, bar * 4, 96, '4/4')).toBe(true)
    expect(hasFullProjectChordCoverage(chordTrack().slice(0, 2), 0, bar * 4, 96, '4/4')).toBe(false)
    expect(hasFullProjectChordCoverage([], 0, bar * 4, 96, '4/4')).toBe(false)
  })

  it('supports bossa nova and funk styles with distinct accompaniment rhythms', () => {
    const melody = twinkle()
    for (const styleId of ['bossa', 'funk'] as const) {
      const result = buildStyleAdaptation({
        sourceName: '小星星',
        startTime: 0,
        notes: melody,
        duration: bar * 4,
        tempo: 96,
        timeSignature: '4/4',
        chordSource: 'auto',
        styleId,
      })
      expect(result.melodyNotes).toEqual(melody)
      expect(result.chords).toHaveLength(4)
      expect(result.chords.every((c) => parseChordSymbol(c.symbol))).toBe(true)
      expect(result.chords[result.chords.length - 1]!.rootPc).toBe(0)
      expect(result.layers.find((l) => l.role === 'comping')!.notes.length).toBeGreaterThan(0)
      expect(result.layers.find((l) => l.role === 'bass')!.notes.length).toBeGreaterThan(0)
      expect(result.warnings).toEqual([])
    }
    const bossa = buildStyleAdaptation({
      sourceName: 'x', startTime: 0, notes: melody, duration: bar * 4, tempo: 96,
      timeSignature: '4/4', chordSource: 'auto', styleId: 'bossa',
    })
    const funk = buildStyleAdaptation({
      sourceName: 'x', startTime: 0, notes: melody, duration: bar * 4, tempo: 96,
      timeSignature: '4/4', chordSource: 'auto', styleId: 'funk',
    })
    expect(bossa.chords.every((c) => /7/.test(c.symbol))).toBe(true)
    expect(funk.chords.every((c) => !/7|9|maj|madd/.test(c.symbol))).toBe(true)
    expect(funk.layers.find((l) => l.role === 'bass')!.notes.length).toBeGreaterThan(
      bossa.layers.find((l) => l.role === 'bass')!.notes.length,
    )
  })
})

describe('source role detection for style adaptation', () => {
  it('collects notes in a time range and classifies overlapping MIDI tracks', () => {
    const melodyTrack = createTrack(0, 'midi', 'Melody')
    const drumTrack = createTrack(1, 'midi', '01-Drums')
    const bassTrack = createTrack(2, 'midi', '02-Bass')
    const chordTrackT = createTrack(3, 'midi', '03-Chords')
    const farTrack = createTrack(4, 'midi', 'Horn 2')
    const melodyClip = createMidiClip(melodyTrack.id, twinkle(), bar * 4, 0, 'Melody')
    const drumClip = createMidiClip(
      drumTrack.id,
      [{ id: 'd1', pitch: 36, velocity: 100, startSec: 0, durationSec: 0.1 }, { id: 'd2', pitch: 38, velocity: 100, startSec: 0.5, durationSec: 0.1 }],
      4,
      0,
      'Drums',
    )
    const bassClip = createMidiClip(
      bassTrack.id,
      [{ id: 'b1', pitch: 36, velocity: 90, startSec: 0, durationSec: 0.5 }, { id: 'b2', pitch: 43, velocity: 90, startSec: 0.5, durationSec: 0.5 }],
      4,
      0,
      'Bass',
    )
    const chordClip = createMidiClip(
      chordTrackT.id,
      [
        { id: 'c1', pitch: 60, velocity: 80, startSec: 0, durationSec: 1 },
        { id: 'c2', pitch: 64, velocity: 80, startSec: 0, durationSec: 1 },
        { id: 'c3', pitch: 67, velocity: 80, startSec: 0, durationSec: 1 },
      ],
      4,
      0,
      'Chords',
    )
    const farClip = createMidiClip(
      farTrack.id,
      [{ id: 'f1', pitch: 72, velocity: 90, startSec: 0, durationSec: 0.5 }],
      4,
      80,
      'Horn',
    )
    const tracks = [melodyTrack, drumTrack, bassTrack, chordTrackT, farTrack]
    const clips = [melodyClip, drumClip, bassClip, chordClip, farClip]
    const backing = detectSourceBackingTracks(melodyClip, tracks, clips)
    expect(backing.map((t) => t.trackId)).toEqual([drumTrack.id, bassTrack.id, chordTrackT.id])
    expect(backing.map((t) => t.role)).toEqual(['鼓/打击乐', '贝斯/低音', '和弦/伴奏'])
    expect(collectTrackRangeNotes(farTrack.id, clips, 0, bar * 4)).toEqual([])
    expect(collectTrackRangeNotes(drumTrack.id, clips, 0, bar * 4)).toHaveLength(2)
  })
})
