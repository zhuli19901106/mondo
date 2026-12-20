import { describe, expect, it } from 'vitest'
import type { PerformanceEvent, PerformanceTake } from '../events'
import { PERFORMANCE_PRESETS } from '../presets'
import { PerformanceTakeRecorder } from '../recorder'
import { convertTakeToMidiNotes, takeClipDuration } from '../take'

let seq = 0
function ev(
  tSec: number,
  kind: PerformanceEvent['kind'],
  extra: Partial<PerformanceEvent> = {},
): PerformanceEvent {
  seq += 1
  return {
    id: `ob_${seq}`,
    tSec,
    source: 'keyboard',
    kind,
    ...extra,
  }
}

function note(tSec: number, pitch: number, pointerId = 'p1') {
  return ev(tSec, 'noteOn', { pitch, velocity: 100, pointerId })
}
function off(tSec: number, pitch: number, pointerId = 'p1') {
  return ev(tSec, 'noteOff', { pitch, pointerId })
}

function makeTake(
  events: PerformanceEvent[],
  overrides: Partial<PerformanceTake> = {},
): PerformanceTake {
  return {
    id: 'take_overdub',
    targetTrackId: 'track_1',
    preset: PERFORMANCE_PRESETS[0]!,
    events,
    tempo: 120,
    timeSig: '4/4',
    startTime: 0,
    createdAtSec: 1000,
    durationSec: 4,
    ...overrides,
  }
}

describe('B4-1 loop overdub take conversion', () => {
  it('wraps multi-pass events into loop timeline and uses loop length as clip duration', () => {
    const take = makeTake(
      [
        note(0.2, 60),
        off(0.5, 60),
        note(2.4, 64),
        off(2.7, 64),
      ],
      { durationSec: 2.8, loopOverdub: { loopLengthSec: 2, passCount: 2 } },
    )
    const res = convertTakeToMidiNotes(take)
    expect(res.notes).toHaveLength(2)
    const c = res.notes.find((n) => n.pitch === 60)!
    const d = res.notes.find((n) => n.pitch === 64)!
    expect(c.startSec).toBeCloseTo(0.2, 6)
    expect(c.durationSec).toBeCloseTo(0.3, 6)
    expect(d.startSec).toBeCloseTo(0.4, 6)
    expect(d.durationSec).toBeCloseTo(0.3, 6)
    expect(res.stats.loopTruncated).toBe(0)
    expect(takeClipDuration(take, res.notes)).toBe(2)
    expect(res.warnings.join(' ')).not.toContain('跨循环边界')
  })

  it('closes notes crossing loop boundary at loop end and warns', () => {
    const take = makeTake([note(1.8, 60), off(2.2, 60)], {
      durationSec: 2.4,
      loopOverdub: { loopLengthSec: 2, passCount: 2 },
    })
    const res = convertTakeToMidiNotes(take)
    expect(res.notes).toHaveLength(1)
    expect(res.notes[0]!.startSec).toBeCloseTo(1.8, 6)
    expect(res.notes[0]!.durationSec).toBeCloseTo(0.2, 6)
    expect(res.stats.loopTruncated).toBe(1)
    expect(res.warnings.join(' ')).toContain('跨循环边界')
    expect(res.warnings.join(' ')).toContain('循环末收尾')
  })

  it('filters passes for layer preview/muting and handles empty selection', () => {
    const take = makeTake(
      [
        note(0.2, 60),
        off(0.4, 60),
        note(2.2, 62),
        off(2.4, 62),
      ],
      { durationSec: 2.6, loopOverdub: { loopLengthSec: 2, passCount: 2 } },
    )
    const pass0 = convertTakeToMidiNotes(take, { loopPassIndices: [0] })
    expect(pass0.notes.map((n) => n.pitch)).toEqual([60])
    expect(pass0.notes[0]!.startSec).toBeCloseTo(0.2, 6)
    const pass1 = convertTakeToMidiNotes(take, { loopPassIndices: [1] })
    expect(pass1.notes.map((n) => n.pitch)).toEqual([62])
    expect(pass1.notes[0]!.startSec).toBeCloseTo(0.2, 6)
    const none = convertTakeToMidiNotes(take, { loopPassIndices: [] })
    expect(none.notes).toEqual([])
    expect(none.warnings.join(' ')).toContain('没有可转换的音符')
    // 非叠录 Take 时 loopPassIndices 不生效
    const linear = makeTake([note(0.2, 60), off(0.4, 60)], { durationSec: 0.6 })
    expect(convertTakeToMidiNotes(linear, { loopPassIndices: [] }).notes).toHaveLength(1)
  })

  it('quantizes wrapped loop starts and wraps exit-at-loop-end back to zero', () => {
    const take = makeTake([note(1.93, 60), off(1.98, 60)], {
      durationSec: 2,
      loopOverdub: { loopLengthSec: 2, passCount: 1 },
    })
    const res = convertTakeToMidiNotes(take, { quantize: '1/8', strength: 1 })
    expect(res.notes).toHaveLength(1)
    expect(res.notes[0]!.startSec).toBe(0)
    expect(res.notes[0]!.durationSec).toBeCloseTo(0.05, 6)
    expect(takeClipDuration(take, res.notes)).toBe(2)
  })
})

describe('PerformanceTakeRecorder loop overdub metadata', () => {
  it('tracks pass count across multiple loop passes, supports peek, and does not clamp absolute events', () => {
    let now = 10
    const recorder = new PerformanceTakeRecorder(() => now)
    recorder.start(
      {
        targetTrackId: 't1',
        preset: PERFORMANCE_PRESETS[0]!,
        tempo: 120,
        timeSig: '4/4',
        startTime: 10,
        overdubLoopLengthSec: 2,
      },
      10,
    )
    now = 10.2
    recorder.noteOn({ source: 'keyboard', pitch: 60, velocity: 100, pointerId: 'p1' })
    now = 10.4
    recorder.noteOff({ source: 'keyboard', pitch: 60, pointerId: 'p1' })
    now = 11.2
    const peek = recorder.peek()
    expect(peek).not.toBeNull()
    expect(peek!.loopOverdub).toEqual({ loopLengthSec: 2, passCount: 1 })
    expect(peek!.events).toHaveLength(2)
    expect(recorder.isRecording).toBe(true)

    now = 12.3
    recorder.noteOn({ source: 'keyboard', pitch: 64, velocity: 90, pointerId: 'p2' })
    now = 12.5
    recorder.noteOff({ source: 'keyboard', pitch: 64, pointerId: 'p2' })
    now = 13.1
    const take = recorder.stop()!
    expect(take.loopOverdub).toEqual({ loopLengthSec: 2, passCount: 2 })
    expect(take.durationSec).toBeCloseTo(3.1, 6)
    expect(take.events).toHaveLength(4)
    expect(Math.max(...take.events.map((e) => e.tSec))).toBeGreaterThan(2)
    expect(recorder.isRecording).toBe(false)
    expect(recorder.peek()).toBeNull()
  })

  it('resets overdub metadata on cancel and normal take has no loopOverdub', () => {
    let now = 0
    const recorder = new PerformanceTakeRecorder(() => now)
    recorder.start(
      {
        targetTrackId: 't1',
        preset: PERFORMANCE_PRESETS[0]!,
        tempo: 120,
        timeSig: '4/4',
        startTime: 0,
        overdubLoopLengthSec: 1,
      },
      0,
    )
    now = 1.2
    recorder.cancel()
    expect(recorder.peek()).toBeNull()
    recorder.start(
      {
        targetTrackId: 't1',
        preset: PERFORMANCE_PRESETS[0]!,
        tempo: 120,
        timeSig: '4/4',
        startTime: 0,
      },
      0,
    )
    now = 0.5
    recorder.noteOn({ source: 'keyboard', pitch: 60, velocity: 100, pointerId: 'p' })
    now = 0.7
    recorder.noteOff({ source: 'keyboard', pitch: 60, pointerId: 'p' })
    const take = recorder.stop()!
    expect(take.loopOverdub).toBeUndefined()
    expect(take.events).toHaveLength(2)
  })
})
