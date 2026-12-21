import { describe, expect, it } from 'vitest'
import { createMidiNote, createProject, DEFAULT_SAMPLE_RATE, quantizeNotes } from '../Clip'

describe('quantizeNotes', () => {
  it('snaps to the nearest beat', () => {
    const notes = [
      createMidiNote(60, 0.05, 0.2, 100),
      createMidiNote(62, 0.94, 0.2, 100),
    ]
    const out = quantizeNotes(notes, 'beat', 0.5, '4/4')
    expect(out[0]!.startSec).toBe(0)
    expect(out[1]!.startSec).toBe(1)
  })

  it('snaps to a bar', () => {
    const notes = [createMidiNote(60, 1.3, 0.2, 100)]
    const out = quantizeNotes(notes, 'bar', 0.5, '4/4')
    expect(out[0]!.startSec).toBe(2)
  })

  it('returns input when secPerBeat is invalid', () => {
    const notes = [createMidiNote(60, 0.3, 0.2, 100)]
    expect(quantizeNotes(notes, 'beat', 0, '4/4')).toBe(notes)
  })
})

describe('R0-AJ unified default sample rate', () => {
  it('creates new projects at 48kHz aligned with engine/bounce/recorder', () => {
    expect(DEFAULT_SAMPLE_RATE).toBe(48000)
    expect(createProject().sampleRate).toBe(48000)
  })
})
