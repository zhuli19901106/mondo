import { describe, expect, it } from 'vitest'
import {
  createScoreDocument,
  createScoreEvent,
  createScorePart,
  createScoreStaff,
  createScoreVoice,
  type ScoreDocument,
  type ScoreEvent,
} from '../model'
import {
  DEFAULT_DYNAMIC_VELOCITIES,
  scoreToPerformance,
} from '../performanceAdapter'
import { normalizeTempoMap } from '../time'

function scoreWithEvents(
  events: ScoreEvent[],
  options: {
    tempoMap?: Array<{ tick: number; bpm: number }>
    repeats?: Array<{ startTick: number; endTick: number; times: number }>
    extraParts?: Array<{ id: string; name: string; events: ScoreEvent[] }>
  } = {},
): ScoreDocument {
  const parts = [
    createScorePart('Lead', {
      id: 'P1',
      staves: [
        createScoreStaff('treble', {
          id: 'P1_s1',
          voices: [createScoreVoice('P1_v1', events)],
        }),
      ],
    }),
    ...(options.extraParts ?? []).map((extra) =>
      createScorePart(extra.name, {
        id: extra.id,
        staves: [
          createScoreStaff('bass', {
            id: `${extra.id}_s1`,
            voices: [createScoreVoice(`${extra.id}_v1`, extra.events)],
          }),
        ],
      }),
    ),
  ]
  const doc = createScoreDocument({
    id: 'score_perf',
    ppq: 960,
    tempoBpm: 120,
    parts,
    repeats: options.repeats,
  })
  if (options.tempoMap) doc.tempoMap = normalizeTempoMap(options.tempoMap, 120)
  return doc
}

function ev(partial: Partial<ScoreEvent> & { tick: number; pitch: number }): ScoreEvent {
  return createScoreEvent({
    id: partial.id ?? `e_${partial.tick}_${partial.pitch}`,
    durationTicks: partial.durationTicks ?? 480,
    tick: partial.tick,
    pitch: partial.pitch,
    voice: partial.voice ?? 0,
    staff: partial.staff ?? 0,
    velocity: partial.velocity,
    dynamic: partial.dynamic,
    tie: partial.tie,
    articulation: partial.articulation,
    provenance: partial.provenance ?? 'musicxml',
  })
}

describe('score performance adapter', () => {
  it('merges tie chains into a single sustained note', () => {
    const score = scoreWithEvents([
      ev({ id: 'start', tick: 0, durationTicks: 960, pitch: 62, tie: 'start' }),
      ev({ id: 'stop', tick: 960, durationTicks: 960, pitch: 62, tie: 'stop' }),
      ev({ id: 'mid', tick: 1920, durationTicks: 480, pitch: 64, tie: 'start' }),
      ev({ id: 'cont', tick: 2400, durationTicks: 480, pitch: 64, tie: 'continue' }),
      ev({ id: 'end', tick: 2880, durationTicks: 480, pitch: 64, tie: 'stop' }),
    ])
    const result = scoreToPerformance(score)
    expect(result.notes).toHaveLength(2)
    const d = result.notes.find((n) => n.pitch === 62)!
    expect(d).toMatchObject({
      partId: 'P1',
      provenance: 'score',
      sourceEventId: 'start',
      staff: 0,
      voice: 0,
    })
    expect(d.startSec).toBeCloseTo(0, 6)
    expect(d.durationSec).toBeCloseTo(1, 6)
    const e = result.notes.find((n) => n.pitch === 64)!
    expect(e.startSec).toBeCloseTo(1, 6)
    expect(e.durationSec).toBeCloseTo(0.75, 6)
    expect(result.durationSec).toBeCloseTo(1.75, 6)
  })

  it('expands simple repeats and duplicate tempo maps correctly', () => {
    const score = scoreWithEvents(
      [
        ev({ tick: 0, durationTicks: 960, pitch: 60 }),
        ev({ tick: 960, durationTicks: 960, pitch: 62 }),
        ev({ tick: 1920, durationTicks: 960, pitch: 64 }),
        ev({ tick: 2880, durationTicks: 960, pitch: 65 }),
      ],
      {
        tempoMap: [
          { tick: 0, bpm: 120 },
          { tick: 1920, bpm: 60 },
        ],
        repeats: [{ startTick: 0, endTick: 3840, times: 2 }],
      },
    )
    const result = scoreToPerformance(score)
    expect(result.notes.map((n) => n.pitch)).toEqual([60, 62, 64, 65, 60, 62, 64, 65])
    // 第 1 遍：前 2 拍 120bpm=1s，后 2 拍 60bpm=2s；第 2 遍同样 3s
    const pitches = result.notes.map((n) => ({ pitch: n.pitch, start: n.startSec }))
    expect(pitches[0]!.start).toBeCloseTo(0, 6)
    expect(pitches[1]!.start).toBeCloseTo(0.5, 6)
    expect(pitches[2]!.start).toBeCloseTo(1, 6)
    expect(pitches[3]!.start).toBeCloseTo(2, 6)
    expect(pitches[4]!.start).toBeCloseTo(3, 6)
    expect(pitches[5]!.start).toBeCloseTo(3.5, 6)
    expect(pitches[6]!.start).toBeCloseTo(4, 6)
    expect(pitches[7]!.start).toBeCloseTo(5, 6)
    expect(result.durationSec).toBeCloseTo(6, 6)

    const once = scoreToPerformance(score, { expandRepeats: false })
    expect(once.notes.map((n) => n.pitch)).toEqual([60, 62, 64, 65])
    expect(once.durationSec).toBeCloseTo(3, 6)

    const thrice = scoreToPerformance(
      scoreWithEvents(
        [
          ev({ tick: 0, durationTicks: 960, pitch: 60 }),
          ev({ tick: 960, durationTicks: 960, pitch: 62 }),
          ev({ tick: 1920, durationTicks: 960, pitch: 64 }),
          ev({ tick: 2880, durationTicks: 960, pitch: 65 }),
        ],
        { repeats: [{ startTick: 1920, endTick: 3840, times: 3 }] },
      ),
    )
    expect(thrice.notes.map((n) => n.pitch)).toEqual([60, 62, 64, 65, 64, 65, 64, 65])
  })

  it('maps dynamics to velocity and applies articulation duration/accent rules', () => {
    const score = scoreWithEvents([
      ev({ tick: 0, durationTicks: 960, pitch: 60, dynamic: 'pp' }),
      ev({ tick: 960, durationTicks: 960, pitch: 61, dynamic: 'p' }),
      ev({ tick: 1920, durationTicks: 960, pitch: 62, dynamic: 'mp' }),
      ev({ tick: 2880, durationTicks: 960, pitch: 63, dynamic: 'mf' }),
      ev({ tick: 3840, durationTicks: 960, pitch: 64, dynamic: 'f' }),
      ev({ tick: 4800, durationTicks: 960, pitch: 65, dynamic: 'ff' }),
      ev({ tick: 5760, durationTicks: 960, pitch: 66, velocity: 77 }),
      ev({ tick: 6720, durationTicks: 960, pitch: 67, dynamic: 'mf', articulation: 'accent' }),
      ev({ tick: 7680, durationTicks: 960, pitch: 68, dynamic: 'f', articulation: 'staccato' }),
      ev({ tick: 8640, durationTicks: 960, pitch: 69, dynamic: 'f', articulation: 'tenuto' }),
      ev({ tick: 9600, durationTicks: 960, pitch: 70, dynamic: 'f', articulation: 'legato' }),
    ])
    const result = scoreToPerformance(score)
    const byPitch = new Map(result.notes.map((n) => [n.pitch, n]))
    expect(DEFAULT_DYNAMIC_VELOCITIES).toEqual({
      pp: 36,
      p: 52,
      mp: 68,
      mf: 84,
      f: 104,
      ff: 120,
    })
    expect(byPitch.get(60)!.velocity).toBe(36)
    expect(byPitch.get(61)!.velocity).toBe(52)
    expect(byPitch.get(62)!.velocity).toBe(68)
    expect(byPitch.get(63)!.velocity).toBe(84)
    expect(byPitch.get(64)!.velocity).toBe(104)
    expect(byPitch.get(65)!.velocity).toBe(120)
    expect(byPitch.get(66)!.velocity).toBe(77)
    expect(byPitch.get(67)!.velocity).toBe(100)
    expect(byPitch.get(68)!.durationSec).toBeCloseTo(0.25, 6)
    expect(byPitch.get(69)!.durationSec).toBeCloseTo(0.49, 6)
    expect(byPitch.get(70)!.durationSec).toBeCloseTo(0.5, 6)

    const configurable = scoreToPerformance(score, {
      dynamics: { mf: 90 },
      defaultVelocity: 70,
      articulation: { staccatoRatio: 0.25, tenutoRatio: 1, accentBoost: 10 },
      dynamicToVelocity: false,
    })
    const cfg = new Map(configurable.notes.map((n) => [n.pitch, n]))
    // 关闭 dynamicToVelocity 后，有显式 velocity 的用 velocity，其余用 defaultVelocity
    expect(cfg.get(63)!.velocity).toBe(70)
    expect(cfg.get(66)!.velocity).toBe(77)
    expect(cfg.get(67)!.velocity).toBe(80)
    expect(cfg.get(68)!.durationSec).toBeCloseTo(0.125, 6)
    expect(cfg.get(69)!.durationSec).toBeCloseTo(0.5, 6)

    const mapped = scoreToPerformance(score, {
      dynamics: { mf: 90 },
    })
    const mfNote = mapped.notes.find((n) => n.pitch === 63)!
    expect(mfNote.velocity).toBe(90)
  })

  it('filters by partId and overrides tempo map', () => {
    const score = scoreWithEvents(
      [ev({ tick: 0, durationTicks: 960, pitch: 60 })],
      {
        extraParts: [
          {
            id: 'P2',
            name: 'Bass',
            events: [ev({ tick: 0, durationTicks: 960, pitch: 36 })],
          },
        ],
      },
    )
    const all = scoreToPerformance(score, {
      tempoMap: [{ tick: 0, bpm: 60 }],
    })
    expect(all.notes).toHaveLength(2)
    expect(all.durationSec).toBeCloseTo(1, 6)
    const bass = scoreToPerformance(score, { partId: 'P2' })
    expect(bass.notes).toHaveLength(1)
    expect(bass.notes[0]).toMatchObject({ partId: 'P2', pitch: 36 })
  })
})
