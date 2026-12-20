import { describe, expect, it } from 'vitest'
import {
  createScoreDocument,
  createScoreEvent,
  createScorePart,
  createScoreStaff,
  createScoreVoice,
} from '../model'
import {
  SCORE_SERIALIZATION_VERSION,
  deserializeScoreDocument,
  fromPersistedScore,
  sanitizeScoreDocument,
  serializeScoreDocument,
  toPersistedScore,
} from '../serialization'

function makeDocument() {
  const lead = createScorePart('Lead', {
    id: 'part_lead',
    clef: 'treble',
    instrument: { source: 'built-in:sawtooth', program: 82, name: '锯齿主音' },
  })
  lead.staves[0]!.voices[0]!.events.push(
    createScoreEvent({
      id: 'n1',
      tick: 0,
      durationTicks: 960,
      pitch: 62,
      velocity: 96,
      spelling: { step: 'D', alter: 0, octave: 4 },
      articulation: 'accent',
      dynamic: 'mf',
      tie: 'start',
      lyric: 'la',
      confidence: 0.83,
      provenance: 'transcription',
    }),
    createScoreEvent({
      id: 'n2',
      tick: 960,
      durationTicks: 480,
      pitch: 69,
      voice: 1,
      staff: 0,
      velocity: 80,
      tie: 'stop',
      provenance: 'musicxml',
    }),
  )
  return createScoreDocument({
    id: 'score_test',
    ppq: 960,
    tempoBpm: 104,
    timeSignature: '4/4',
    keyFifths: 0,
    keyMode: 'major',
    title: 'Test Score',
    composer: 'Mondo',
    parts: [
      lead,
      createScorePart('Bass', {
        id: 'part_bass',
        clef: 'bass',
        staves: [createScoreStaff('bass', { id: 'staff_bass', voices: [createScoreVoice('v_bass')] })],
      }),
    ],
  })
}

describe('score model factories', () => {
  it('creates a document with normalized default maps and metadata', () => {
    const doc = createScoreDocument({
      id: 's1',
      tempoBpm: 104,
      timeSignature: '4/4',
      keyFifths: 0,
      keyMode: 'major',
      title: 'Title',
      parts: [createScorePart('Lead')],
    })
    expect(doc.id).toBe('s1')
    expect(doc.ppq).toBe(960)
    expect(doc.tempoMap).toEqual([{ tick: 0, bpm: 104 }])
    expect(doc.timeSigMap).toEqual([{ tick: 0, beats: 4, beatType: 4 }])
    expect(doc.keySignatures).toEqual([{ tick: 0, fifths: 0, mode: 'major' }])
    expect(doc.metadata).toEqual({ title: 'Title' })
    expect(doc.parts[0]!.name).toBe('Lead')
    expect(doc.parts[0]!.staves[0]!.clef).toBe('treble')
    expect(doc.parts[0]!.staves[0]!.voices[0]!.events).toEqual([])
  })

  it('clamps score event fields safely', () => {
    const event = createScoreEvent({
      tick: -20,
      durationTicks: 0,
      pitch: 200,
      velocity: 0,
      confidence: 1.4,
      voice: -3,
      staff: -1,
    })
    expect(event.tick).toBe(0)
    expect(event.durationTicks).toBe(1)
    expect(event.pitch).toBe(127)
    expect(event.velocity).toBe(1)
    expect(event.confidence).toBe(1)
    expect(event.voice).toBe(0)
    expect(event.staff).toBe(0)
    expect(event.provenance).toBe('manual')
  })
})

describe('score serialization', () => {
  it('roundtrips a full score document through JSON with version', () => {
    const doc = makeDocument()
    const persisted = toPersistedScore(doc)
    expect(persisted.version).toBe(SCORE_SERIALIZATION_VERSION)
    expect(persisted.parts).toHaveLength(2)
    expect(persisted.parts[0]!.staves[0]!.voices[0]!.events).toHaveLength(2)

    const json = serializeScoreDocument(doc)
    const loaded = deserializeScoreDocument(json)
    expect(loaded).toEqual(doc)
    expect(fromPersistedScore(JSON.parse(json))).toEqual(doc)
  })

  it('sanitizes invalid values and drops malformed items without mutating input', () => {
    const raw = {
      id: '  ',
      ppq: -5,
      tempoMap: [
        { tick: 480, bpm: 90 },
        { tick: 0, bpm: -10 },
        { tick: 240, bpm: Number.NaN },
      ],
      timeSigMap: [
        { tick: 0, beats: 5, beatType: 5 },
        { tick: 1920, beats: 3, beatType: 4 },
      ],
      keySignatures: [{ tick: 0, fifths: 99, mode: 'minor' }],
      parts: [
        null,
        {
          name: 'Bad Part',
          staves: [
            {
              clef: 'unknown',
              voices: [
                {
                  events: [
                    { pitch: 'x', tick: 0, durationTicks: 960 },
                    {
                      id: 'keep',
                      pitch: 999,
                      tick: -10,
                      durationTicks: 0,
                      velocity: 999,
                      confidence: 4,
                      provenance: 'weird',
                      spelling: { step: 'H', alter: 0, octave: 4 },
                      articulation: 'accent',
                      dynamic: 'ff',
                      lyric: '',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      metadata: { title: ' T ', composer: '' },
    }
    const snapshot = JSON.parse(JSON.stringify(raw))
    const doc = sanitizeScoreDocument(raw)
    expect(JSON.parse(JSON.stringify(raw))).toEqual(snapshot)

    expect(doc.id).toBe('score')
    expect(doc.ppq).toBe(1)
    expect(doc.tempoMap).toEqual([
      { tick: 0, bpm: 120 },
      { tick: 480, bpm: 90 },
    ])
    expect(doc.timeSigMap).toEqual([
      { tick: 0, beats: 4, beatType: 4 },
      { tick: 1920, beats: 3, beatType: 4 },
    ])
    expect(doc.keySignatures).toEqual([{ tick: 0, fifths: 7, mode: 'minor' }])
    expect(doc.parts).toHaveLength(1)
    expect(doc.parts[0]!.name).toBe('Bad Part')
    expect(doc.parts[0]!.staves[0]!.clef).toBe('treble')
    const events = doc.parts[0]!.staves[0]!.voices[0]!.events
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      id: 'keep',
      pitch: 127,
      tick: 0,
      durationTicks: 1,
      velocity: 127,
      confidence: 1,
      provenance: 'manual',
      articulation: 'accent',
      dynamic: 'ff',
    })
    expect(events[0]!.spelling).toBeUndefined()
    expect(events[0]!.lyric).toBeUndefined()
    expect(doc.metadata).toEqual({ title: ' T ' })
  })

  it('normalizes missing maps and metadata and rejects bad versions/JSON', () => {
    const doc = sanitizeScoreDocument({ parts: [] })
    expect(doc.tempoMap).toEqual([{ tick: 0, bpm: 120 }])
    expect(doc.timeSigMap).toEqual([{ tick: 0, beats: 4, beatType: 4 }])
    expect(doc.keySignatures).toEqual([{ tick: 0, fifths: 0, mode: 'major' }])
    expect(doc.metadata).toBeUndefined()

    expect(() => fromPersistedScore(null)).toThrow(/Score 数据格式无效/)
    expect(() =>
      fromPersistedScore({ version: SCORE_SERIALIZATION_VERSION + 1, parts: [] }),
    ).toThrow(/版本过新/)
    expect(() => deserializeScoreDocument('{bad json')).toThrow(/JSON 解析失败/)
  })

  it('keeps optional event fields absent when not provided', () => {
    const doc = createScoreDocument({
      id: 'score_min',
      parts: [
        createScorePart('P', {
          id: 'p',
          staves: [
            createScoreStaff('treble', {
              id: 'st',
              voices: [
                createScoreVoice('v', [
                  createScoreEvent({
                    id: 'e',
                    tick: 0,
                    durationTicks: 480,
                    pitch: 60,
                    provenance: 'midi',
                  }),
                ]),
              ],
            }),
          ],
        }),
      ],
    })
    const json = serializeScoreDocument(doc)
    const loaded = deserializeScoreDocument(json)
    const event = loaded.parts[0]!.staves[0]!.voices[0]!.events[0]!
    expect(event).toEqual({
      id: 'e',
      tick: 0,
      durationTicks: 480,
      pitch: 60,
      voice: 0,
      staff: 0,
      provenance: 'midi',
    })
    expect(JSON.parse(json)).not.toHaveProperty('parts.0.staves.0.voices.0.events.0.velocity')
  })

  it('roundtrips and sanitizes simple repeat ranges', () => {
    const doc = createScoreDocument({
      id: 'score_repeat',
      parts: [createScorePart('P')],
      repeats: [
        { startTick: 1920, endTick: 3840, times: 3 },
        { startTick: 0, endTick: 0, times: 2 },
        { startTick: 0, endTick: 960, times: 99 },
      ],
    })
    expect(doc.repeats).toEqual([
      { startTick: 0, endTick: 960, times: 64 },
      { startTick: 1920, endTick: 3840, times: 3 },
    ])
    const loaded = deserializeScoreDocument(serializeScoreDocument(doc))
    expect(loaded.repeats).toEqual(doc.repeats)

    const cleaned = sanitizeScoreDocument({
      parts: [],
      repeats: [null, { startTick: 'x', endTick: 10 }, { startTick: 100, endTick: 50 }],
    })
    expect(cleaned.repeats).toBeUndefined()
  })
})
