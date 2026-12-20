import { describe, expect, it } from 'vitest'
import type { MidiNote } from '../../audio/Clip'
import type { PerformanceEvent, PerformanceTake } from '../events'
import { PERFORMANCE_PRESETS } from '../presets'
import { PerformanceTakeRecorder } from '../recorder'
import {
  convertTakeToMidiNotes,
  takeClipDuration,
  takeToMidiNotes,
  type TakeQuantizeGrid,
} from '../take'

let evSeq = 0
function ev(
  tSec: number,
  kind: PerformanceEvent['kind'],
  extra: Partial<PerformanceEvent> = {},
): PerformanceEvent {
  evSeq += 1
  return {
    id: `ev_${evSeq}`,
    tSec,
    source: 'keyboard',
    kind,
    ...extra,
  }
}

function makeTake(
  events: PerformanceEvent[],
  overrides: Partial<PerformanceTake> = {},
): PerformanceTake {
  return {
    id: 'take_test',
    targetTrackId: 'track_test',
    preset: PERFORMANCE_PRESETS[0]!,
    events,
    tempo: 120,
    timeSig: '4/4',
    startTime: 0,
    createdAtSec: 1000,
    durationSec: 2,
    ...overrides,
  }
}

function noteOn(t: number, pitch: number, velocity = 100, pointerId = 'p1') {
  return ev(t, 'noteOn', { pitch, velocity, pointerId })
}

function noteOff(t: number, pitch: number, pointerId = 'p1') {
  return ev(t, 'noteOff', { pitch, pointerId })
}

function sustain(t: number, down: boolean) {
  return ev(t, 'sustain', { value: down ? 127 : 0 })
}

describe('take conversion: pairing and bounds', () => {
  it('pairs noteOn/noteOff, sorts by start and clamps pitch/velocity/start', () => {
    const take = makeTake([
      noteOn(0.1, 60, 100, 'a'),
      noteOff(0.6, 60, 'a'),
      noteOn(0.2, 64, 80, 'b'),
      noteOff(0.4, 64, 'b'),
      noteOn(0.05, 200, 0, 'c'),
      noteOff(0.2, 200, 'c'),
      noteOn(0.3, -5, 300, 'd'),
      noteOff(0.35, -5, 'd'),
      noteOn(0.4, Number.NaN, 100, 'bad'),
    ])
    const res = convertTakeToMidiNotes(take)
    expect(res.notes.map((n) => n.pitch)).toEqual([127, 60, 64, 0])
    expect(res.notes[0]).toMatchObject({ pitch: 127, velocity: 1 })
    expect(res.notes[0]!.startSec).toBeCloseTo(0.05, 6)
    expect(res.notes[1]).toMatchObject({ pitch: 60, velocity: 100 })
    expect(res.notes[1]!.startSec).toBeCloseTo(0.1, 6)
    expect(res.notes[1]!.durationSec).toBeCloseTo(0.5, 6)
    expect(res.notes[2]).toMatchObject({ pitch: 64, velocity: 80 })
    expect(res.notes[2]!.startSec).toBeCloseTo(0.2, 6)
    expect(res.notes[2]!.durationSec).toBeCloseTo(0.2, 6)
    expect(res.notes[3]).toMatchObject({ pitch: 0, velocity: 127 })
    expect(res.notes[3]!.startSec).toBeCloseTo(0.3, 6)
    expect(res.notes[3]!.durationSec).toBeCloseTo(0.05, 6)
    expect(res.stats.totalNotes).toBe(4)
    expect(res.stats.ignoredEvents).toBe(1)
    for (const note of res.notes) {
      expect(note.pitch).toBeGreaterThanOrEqual(0)
      expect(note.pitch).toBeLessThanOrEqual(127)
      expect(note.velocity).toBeGreaterThanOrEqual(1)
      expect(note.velocity).toBeLessThanOrEqual(127)
      expect(note.startSec).toBeGreaterThanOrEqual(0)
      expect(note.durationSec).toBeGreaterThanOrEqual(0.03)
    }
    // takeToMidiNotes 是便捷别名
    expect(takeToMidiNotes(take)).toHaveLength(4)
  })

  it('clamps duration to min/max bounds', () => {
    const short = makeTake([noteOn(0, 60), noteOff(0.001, 60)], { durationSec: 0.5 })
    expect(convertTakeToMidiNotes(short).notes[0]!.durationSec).toBe(0.03)
    const long = makeTake([noteOn(0, 60), noteOff(100, 60)], { durationSec: 120 })
    expect(
      convertTakeToMidiNotes(long, { maxDurationSec: 5 }).notes[0]!.durationSec,
    ).toBe(5)
  })

  it('pairs repeated same pitch across different pointers', () => {
    const take = makeTake([
      noteOn(0.1, 60, 100, 'a'),
      noteOn(0.1, 60, 80, 'b'),
      noteOff(0.3, 60, 'a'),
      noteOff(0.5, 60, 'b'),
    ])
    const res = convertTakeToMidiNotes(take)
    expect(res.notes).toHaveLength(2)
    const first = res.notes.find((n) => n.velocity === 100)!
    const second = res.notes.find((n) => n.velocity === 80)!
    expect(first.startSec).toBeCloseTo(0.1, 6)
    expect(first.durationSec).toBeCloseTo(0.2, 6)
    expect(second.startSec).toBeCloseTo(0.1, 6)
    expect(second.durationSec).toBeCloseTo(0.4, 6)
  })

  it('closes notes still held at take end and warns', () => {
    const take = makeTake([noteOn(0.2, 60, 100)], { durationSec: 2 })
    const res = convertTakeToMidiNotes(take)
    expect(res.notes[0]).toMatchObject({ startSec: 0.2, durationSec: 1.8 })
    expect(res.stats.closedAtEnd).toBe(1)
    expect(res.warnings.join('|')).toContain('未抬手')
    // 若最后一个事件比 take.durationSec 更晚，用事件时间收尾
    const late = makeTake([noteOn(0.5, 60, 100), ev(2.5, 'pitchBend', { value: 0 })], {
      durationSec: 1,
    })
    expect(convertTakeToMidiNotes(late).notes[0]!.durationSec).toBeCloseTo(2, 6)
  })

  it('returns empty notes and warnings for empty / unmatched takes', () => {
    const empty = convertTakeToMidiNotes(makeTake([]))
    expect(empty.notes).toEqual([])
    expect(empty.warnings.join('|')).toContain('没有演奏事件')
    expect(takeToMidiNotes(makeTake([]))).toEqual([])

    const unmatched = convertTakeToMidiNotes(makeTake([noteOff(0.1, 60)]))
    expect(unmatched.notes).toEqual([])
    expect(unmatched.stats.ignoredEvents).toBe(1)
    expect(unmatched.warnings.length).toBe(1)

    const manyIgnored = convertTakeToMidiNotes(
      makeTake(Array.from({ length: 7 }, (_, i) => noteOff(0.1 + i * 0.01, 70))),
    )
    expect(manyIgnored.warnings.join('|')).toContain('忽略 7')
  })
})

describe('take conversion: sustain merging', () => {
  it('extends notes released while sustain is down until sustain up', () => {
    const take = makeTake(
      [sustain(0, true), noteOn(0.1, 60, 100), noteOff(0.2, 60), sustain(0.9, false)],
      { durationSec: 2 },
    )
    const res = convertTakeToMidiNotes(take)
    expect(res.notes).toHaveLength(1)
    expect(res.notes[0]).toMatchObject({ pitch: 60, startSec: 0.1, durationSec: 0.8 })
    expect(res.stats.sustainExtended).toBe(1)
    expect(res.stats.closedAtEnd).toBe(0)
  })

  it('stops sustained note on same-pitch retrigger', () => {
    const take = makeTake(
      [
        sustain(0, true),
        noteOn(0.1, 60, 100, 'a'),
        noteOff(0.2, 60, 'a'),
        noteOn(0.5, 60, 80, 'b'),
        noteOff(0.6, 60, 'b'),
        sustain(0.9, false),
      ],
      { durationSec: 2 },
    )
    const res = convertTakeToMidiNotes(take)
    expect(res.notes).toHaveLength(2)
    expect(res.notes[0]).toMatchObject({ velocity: 100, startSec: 0.1, durationSec: 0.4 })
    expect(res.notes[1]).toMatchObject({ velocity: 80, startSec: 0.5, durationSec: 0.4 })
    expect(res.stats.sustainExtended).toBe(2)
  })

  it('supports CC64 sustain events and closes sustained note at take end', () => {
    const take = makeTake(
      [
        ev(0, 'cc', { controller: 64, value: 127 }),
        noteOn(0.1, 64, 90),
        noteOff(0.2, 64),
      ],
      { durationSec: 1 },
    )
    const res = convertTakeToMidiNotes(take)
    expect(res.notes[0]).toMatchObject({ startSec: 0.1, durationSec: 0.9 })
    expect(res.stats.sustainExtended).toBe(1)
    expect(res.stats.closedAtEnd).toBe(1)
    expect(res.warnings.join('|')).toContain('未抬手')
  })

  it('can disable sustain merging', () => {
    const take = makeTake(
      [sustain(0, true), noteOn(0.1, 60), noteOff(0.3, 60), sustain(0.9, false)],
      { durationSec: 1 },
    )
    const res = convertTakeToMidiNotes(take, { mergeSustain: false })
    expect(res.notes[0]!.durationSec).toBeCloseTo(0.2, 6)
    expect(res.stats.sustainExtended).toBe(0)
  })
})

describe('take conversion: quantization, transpose and velocity curve', () => {
  function singleStart(quantize: TakeQuantizeGrid, strength = 1, start = 0.18, tempo = 120) {
    const take = makeTake([noteOn(start, 60), noteOff(start + 0.2, 60)], {
      tempo,
      durationSec: 2,
    })
    return convertTakeToMidiNotes(take, { quantize, strength }).notes[0]!.startSec
  }

  it('quantizes starts to grid steps with strength interpolation', () => {
    expect(singleStart('off')).toBeCloseTo(0.18, 5)
    expect(singleStart('1/4')).toBeCloseTo(0, 5)
    expect(singleStart('1/8')).toBeCloseTo(0.25, 5)
    expect(singleStart('1/16')).toBeCloseTo(0.125, 5)
    expect(singleStart('1/16', 0.5)).toBeCloseTo(0.1525, 5)
    expect(singleStart('1/16', 0)).toBeCloseTo(0.18, 5)
    // strength 越界会被夹到 0..1
    expect(singleStart('1/16', 3)).toBeCloseTo(0.125, 5)
    expect(singleStart('1/16', -2)).toBeCloseTo(0.18, 5)
    // 不同速度网格跟随 tempo
    const take = makeTake([noteOn(0.3, 60), noteOff(0.6, 60)], { tempo: 60, durationSec: 2 })
    expect(convertTakeToMidiNotes(take, { quantize: '1/4' }).notes[0]!.startSec).toBeCloseTo(0, 5)
    expect(convertTakeToMidiNotes(take, { quantize: '1/16' }).notes[0]!.startSec).toBeCloseTo(0.25, 5)
  })

  it('applies optional transpose and velocity curve with clamping', () => {
    const take = makeTake(
      [noteOn(0.2, 120, 64), noteOff(0.4, 120)],
      { durationSec: 1 },
    )
    const up = convertTakeToMidiNotes(take, { transpose: 20 }).notes[0]!
    expect(up.pitch).toBe(127)
    const down = convertTakeToMidiNotes(
      makeTake([noteOn(0.2, 60, 64), noteOff(0.4, 60)], { durationSec: 1 }),
      { transpose: -20 },
    ).notes[0]!
    expect(down.pitch).toBe(40)
    const soft = convertTakeToMidiNotes(take, { velocityCurve: 0.65 }).notes[0]!
    const hard = convertTakeToMidiNotes(take, { velocityCurve: 1.45 }).notes[0]!
    expect(soft.velocity).toBeGreaterThan(64)
    expect(hard.velocity).toBeLessThan(64)
    expect(soft.velocity).toBeLessThanOrEqual(127)
    expect(hard.velocity).toBeGreaterThanOrEqual(1)
  })
})

describe('PerformanceTakeRecorder', () => {
  const baseOptions = {
    targetTrackId: 'track_1',
    preset: PERFORMANCE_PRESETS[0]!,
    tempo: 104,
    timeSig: '4/4' as const,
    startTime: 12.5,
    createdAtSec: 1700000000,
    id: 'take_fixed',
  }

  it('normalizes event times relative to anchor and ignores events outside recording', () => {
    let now = 100
    const recorder = new PerformanceTakeRecorder(() => now)
    recorder.noteOn({ source: 'keyboard', pitch: 60, velocity: 100, pointerId: 'kb:A' })
    expect(recorder.isRecording).toBe(false)

    recorder.start(baseOptions, 100)
    expect(recorder.isRecording).toBe(true)
    now = 100.25
    recorder.noteOn({ source: 'keyboard', pitch: 60, velocity: 100, pointerId: 'kb:A' })
    now = 100.5
    recorder.noteOff({ source: 'keyboard', pitch: 60, pointerId: 'kb:A' })
    now = 100.7
    recorder.sustain(true)
    now = 100.8
    recorder.oneShot({
      source: 'touch',
      pitch: 36,
      velocity: 90,
      pointerId: 'pad:1',
      durationSec: 0.08,
    })
    now = 101.1
    expect(recorder.getElapsedSec()).toBeCloseTo(1.1, 5)
    const take = recorder.stop()
    expect(take).not.toBeNull()
    expect(take!.id).toBe('take_fixed')
    expect(take!.startTime).toBe(12.5)
    expect(take!.tempo).toBe(104)
    expect(take!.preset.source).toBe(PERFORMANCE_PRESETS[0]!.source)
    expect(take!.durationSec).toBeCloseTo(1.1, 5)
    expect(take!.events.map((e) => e.kind)).toEqual([
      'noteOn',
      'noteOff',
      'sustain',
      'noteOn',
      'noteOff',
    ])
    const expectedTimes = [0.25, 0.5, 0.7, 0.8, 0.88]
    take!.events.forEach((event, index) => {
      expect(event.tSec).toBeCloseTo(expectedTimes[index]!, 5)
    })
    expect(take!.events[3]).toMatchObject({ pitch: 36, velocity: 90, pointerId: 'pad:1' })
    expect(recorder.isRecording).toBe(false)

    now = 102
    recorder.noteOn({ source: 'keyboard', pitch: 72, velocity: 100 })
    expect(recorder.stop()).toBeNull()
  })

  it('clamps events into fixed duration for loop single-pass and cancel resets state', () => {
    let now = 0
    const recorder = new PerformanceTakeRecorder(() => now)
    recorder.start(baseOptions, 0)
    now = 0.2
    recorder.noteOn({ source: 'keyboard', pitch: 60, velocity: 100, pointerId: 'a' })
    now = 1.5
    recorder.noteOff({ source: 'keyboard', pitch: 60, pointerId: 'a' })
    const take = recorder.stop(1)
    expect(take).not.toBeNull()
    expect(take!.durationSec).toBe(1)
    expect(take!.events.every((e) => e.tSec >= 0 && e.tSec <= 1)).toBe(true)
    expect(take!.events[1]!.tSec).toBe(1)

    now = 5
    recorder.start(baseOptions, 5)
    now = 5.5
    recorder.cancel()
    expect(recorder.isRecording).toBe(false)
    expect(recorder.stop()).toBeNull()
  })

  it('generates unique pointer ids for one-shots without explicit pointerId', () => {
    let now = 0
    const recorder = new PerformanceTakeRecorder(() => now)
    recorder.start(baseOptions, 0)
    now = 0.1
    recorder.oneShot({ source: 'touch', pitch: 38, velocity: 80, durationSec: 0.05 })
    recorder.oneShot({ source: 'touch', pitch: 38, velocity: 80, durationSec: 0.05 })
    const take = recorder.stop()!
    const pointerIds = new Set(take.events.map((e) => e.pointerId))
    expect(pointerIds.size).toBe(2)
    expect(take.events[1]!.tSec).toBeCloseTo(0.15, 5)
  })
})

describe('takeClipDuration', () => {
  it('covers take duration and note ends with a 0.25s floor', () => {
    const take = makeTake([], { durationSec: 3 })
    const notes: MidiNote[] = [
      { id: 'n1', pitch: 60, velocity: 90, startSec: 1, durationSec: 2.5 },
    ]
    expect(takeClipDuration(take, notes)).toBe(3.5)
    expect(takeClipDuration(makeTake([], { durationSec: 0.05 }), [])).toBe(0.25)
  })
})
