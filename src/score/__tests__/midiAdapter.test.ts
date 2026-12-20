import { describe, expect, it } from 'vitest'
import { createMidiNote, type MidiClip } from '../../audio/Clip'
import {
  gridStepTicks,
  scoreFromMidiClip,
  scoreFromMidiNotes,
  type MidiToScoreOptions,
} from '../midiAdapter'

const base: MidiToScoreOptions = {
  tempo: 120,
  timeSignature: '4/4',
  grid: '1/16',
  ppq: 960,
}

function clipWith(notes: ReturnType<typeof createMidiNote>[]): MidiClip {
  return {
    kind: 'midi',
    id: 'clip_test',
    trackId: 'track_test',
    name: 'Test Clip',
    startTime: 4,
    duration: 4,
    notes,
  }
}

describe('score midiAdapter', () => {
  it('computes quantize grid steps', () => {
    expect(gridStepTicks('1/16', 960)).toBe(240)
    expect(gridStepTicks('1/8', 960)).toBe(480)
    expect(gridStepTicks('1/4', 960)).toBe(960)
    expect(gridStepTicks('off', 960)).toBe(1)
    expect(gridStepTicks('1/16', 480)).toBe(120)
  })

  it('converts notes to tick events with quantization, velocity and confidence', () => {
    const notes = [
      { ...createMidiNote(60, 0.13, 0.31, 90), confidence: 0.55 },
      createMidiNote(64, 0.58, 0.4, 100),
    ]
    const score = scoreFromMidiNotes(notes, {
      ...base,
      key: { root: 'C', mode: 'major' },
    })
    expect(score.ppq).toBe(960)
    expect(score.tempoMap).toEqual([{ tick: 0, bpm: 120 }])
    expect(score.timeSigMap).toEqual([{ tick: 0, beats: 4, beatType: 4 }])
    expect(score.parts).toHaveLength(1)
    const events = score.parts[0]!.staves[0]!.voices[0]!.events
    expect(events).toHaveLength(2)
    expect(events[0]).toMatchObject({
      tick: 240,
      durationTicks: 720,
      pitch: 60,
      velocity: 90,
      confidence: 0.55,
      provenance: 'midi',
      voice: 0,
      staff: 0,
    })
    expect(events[1]).toMatchObject({
      tick: 1200,
      durationTicks: 720,
      pitch: 64,
      velocity: 100,
      provenance: 'midi',
    })
    expect(events[1]!.confidence).toBeUndefined()
    for (const event of events) {
      expect(event.tick % 240).toBe(0)
      expect(event.durationTicks % 240).toBe(0)
    }
  })

  it('supports unquantized conversion and keeps very short notes as at least one tick', () => {
    const score = scoreFromMidiNotes(
      [createMidiNote(60, 0.13, 0.31, 90), createMidiNote(62, 0, 0.001, 80)],
      { ...base, grid: 'off' },
    )
    const events = score.parts[0]!.staves[0]!.voices[0]!.events
    expect(events[0]).toMatchObject({ pitch: 62, tick: 0 })
    expect(events[0]!.durationTicks).toBeGreaterThanOrEqual(1)
    expect(events[1]).toMatchObject({ pitch: 60, tick: 250, durationTicks: 595 })
  })

  it('maps project key to key signatures and chooses sharp/flat spelling', () => {
    const gMajor = scoreFromMidiNotes([createMidiNote(66, 0, 0.5)], {
      ...base,
      key: { root: 'G', mode: 'major' },
    })
    expect(gMajor.keySignatures).toEqual([{ tick: 0, fifths: 1, mode: 'major' }])
    expect(
      gMajor.parts[0]!.staves[0]!.voices[0]!.events[0]!.spelling,
    ).toEqual({ step: 'F', alter: 1, octave: 4 })

    const dMinor = scoreFromMidiNotes([createMidiNote(61, 0, 0.5)], {
      ...base,
      key: { root: 'D', mode: 'minor' },
    })
    expect(dMinor.keySignatures).toEqual([{ tick: 0, fifths: -1, mode: 'minor' }])
    expect(
      dMinor.parts[0]!.staves[0]!.voices[0]!.events[0]!.spelling,
    ).toEqual({ step: 'D', alter: -1, octave: 4 })
  })

  it('chooses bass clef for low average pitch and keeps clip metadata', () => {
    const low = scoreFromMidiClip(
      clipWith([createMidiNote(36, 0, 0.5), createMidiNote(43, 0.5, 0.5)]),
      { ...base, title: undefined, partName: undefined },
    )
    expect(low.parts[0]!.staves[0]!.clef).toBe('bass')
    expect(low.parts[0]!.name).toBe('Test Clip')
    expect(low.metadata?.title).toBe('Test Clip')

    const high = scoreFromMidiNotes([createMidiNote(72, 0, 0.5)], base)
    expect(high.parts[0]!.staves[0]!.clef).toBe('treble')
  })

  it('supports explicit clef, grid 1/8 and custom title/composer', () => {
    const score = scoreFromMidiNotes([createMidiNote(60, 0.13, 0.31, 100)], {
      ...base,
      grid: '1/8',
      clef: 'alto',
      title: 'Song',
      composer: 'Mondo',
    })
    expect(score.parts[0]!.staves[0]!.clef).toBe('alto')
    expect(score.metadata).toEqual({ title: 'Song', composer: 'Mondo' })
    const event = score.parts[0]!.staves[0]!.voices[0]!.events[0]!
    expect(event.tick % 480).toBe(0)
    expect(event.durationTicks % 480).toBe(0)
  })
})
