import { describe, expect, it } from 'vitest'
import { dumpMidi, fromMidiNotes, parseMidi, toMidiNotes } from '../smf'

describe('SMF dump / parse', () => {
  it('writes a valid MTrk chunk and roundtrips notes', () => {
    const file = fromMidiNotes(
      [
        { id: 'a', pitch: 36, velocity: 110, startSec: 0, durationSec: 0.25 },
        { id: 'b', pitch: 38, velocity: 96, startSec: 0.625, durationSec: 0.5 },
      ],
      480,
      625000,
      'Drums',
    )

    const bytes = dumpMidi(file)
    expect(Array.from(bytes.slice(14, 18))).toEqual([0x4d, 0x54, 0x72, 0x6b])
    expect(bytes.length).toBeGreaterThan(30)

    const parsed = parseMidi(bytes)
    expect(parsed.tracks).toHaveLength(1)
    const roundtrip = toMidiNotes(parsed)
    expect(roundtrip.notes).toHaveLength(2)
    expect(roundtrip.notes.map((n) => n.pitch)).toEqual([36, 38])
    expect(roundtrip.notes[1]!.startSec).toBeCloseTo(0.625, 3)
    expect(roundtrip.notes[1]!.durationSec).toBeCloseTo(0.5, 3)
  })
})
