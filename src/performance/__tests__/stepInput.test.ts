import { describe, expect, it } from 'vitest'
import { PERFORMANCE_PRESETS } from '../presets'
import { convertTakeToMidiNotes } from '../take'
import { stepGridSeconds, StepInputController } from '../stepInput'

describe('B4-1b2 StepInputController', () => {
  it('computes grid seconds from tempo and clamps config', () => {
    expect(stepGridSeconds('1/4', 120)).toBeCloseTo(0.5, 6)
    expect(stepGridSeconds('1/8', 120)).toBeCloseTo(0.25, 6)
    expect(stepGridSeconds('1/16', 120)).toBeCloseTo(0.125, 6)
    expect(stepGridSeconds('1/8', 90)).toBeCloseTo(1 / 3, 6)
    expect(stepGridSeconds('1/8', 0)).toBeCloseTo(0.25, 6)
    const controller = new StepInputController({ tempo: 120, velocity: 999 })
    expect(controller.getConfig()).toMatchObject({
      tempo: 120,
      stepGrid: '1/8',
      noteGrid: '1/8',
      velocity: 127,
    })
    controller.setConfig({ tempo: 10, velocity: 0 })
    expect(controller.getConfig()).toMatchObject({ tempo: 20, velocity: 1 })
    controller.setConfig({ velocity: 96, stepGrid: '1/16', noteGrid: '1/4' })
    expect(controller.getSnapshot()).toMatchObject({
      tempo: 20,
      stepGrid: '1/16',
      noteGrid: '1/4',
      velocity: 96,
    })
  })

  it('commits single notes and held chords on final release, auto-advances, and uses configured velocity', () => {
    let notifications = 0
    const controller = new StepInputController({
      tempo: 120,
      stepGrid: '1/8',
      noteGrid: '1/8',
      velocity: 96,
    })
    const unsubscribe = controller.subscribe(() => {
      notifications += 1
    })

    controller.noteOn({ source: 'keyboard', pitch: 60, velocity: 40, pointerId: 'k1' })
    expect(controller.getSnapshot()).toMatchObject({
      noteCount: 0,
      pendingCount: 1,
      pendingPitches: [60],
      cursorSec: 0,
      stepIndex: 0,
      stepNumber: 1,
    })
    // duplicate held noteOn ignored
    controller.noteOn({ source: 'keyboard', pitch: 60, velocity: 40, pointerId: 'k1' })
    expect(controller.getSnapshot().pendingCount).toBe(1)
    controller.noteOff({ source: 'keyboard', pitch: 60, pointerId: 'k1' })
    expect(controller.getSnapshot()).toMatchObject({
      noteCount: 1,
      pendingCount: 0,
      cursorSec: 0.25,
      stepIndex: 1,
      stepNumber: 2,
      eventCount: 2,
      durationSec: 0.25,
    })

    // chord: hold both, release one -> still pending; release second -> commits both at step 2
    controller.noteOn({ source: 'touch', pitch: 64, velocity: 100, pointerId: 'a' })
    controller.noteOn({ source: 'touch', pitch: 67, velocity: 100, pointerId: 'b' })
    controller.noteOff({ source: 'touch', pitch: 64, pointerId: 'a' })
    expect(controller.getSnapshot()).toMatchObject({ pendingCount: 1, pendingPitches: [67] })
    expect(controller.getSnapshot().noteCount).toBe(1)
    controller.noteOff({ source: 'touch', pitch: 67, pointerId: 'b' })
    const snap = controller.getSnapshot()
    expect(snap).toMatchObject({
      noteCount: 3,
      cursorSec: 0.5,
      stepIndex: 2,
      pendingCount: 0,
      eventCount: 6,
      durationSec: 0.5,
    })
    const events = controller.getEvents()
    expect(events).toHaveLength(6)
    expect(events[2]).toMatchObject({
      source: 'step',
      kind: 'noteOn',
      pitch: 64,
      velocity: 96,
      tSec: 0.25,
    })
    expect(events[3]).toMatchObject({ kind: 'noteOff', pitch: 64, tSec: 0.5 })
    expect(events[4]).toMatchObject({ kind: 'noteOn', pitch: 67, velocity: 96, tSec: 0.25 })
    expect(events[5]).toMatchObject({ kind: 'noteOff', pitch: 67, tSec: 0.5 })
    expect(notifications).toBeGreaterThan(4)
    unsubscribe()
  })

  it('dedupes same pitch in a chord, handles oneShot, skip, undo, clearPending and clear', () => {
    const controller = new StepInputController({
      tempo: 120,
      stepGrid: '1/8',
      noteGrid: '1/16',
      velocity: 100,
    })
    controller.noteOn({ source: 'touch', pitch: 60, velocity: 80, pointerId: 'a' })
    controller.noteOn({ source: 'touch', pitch: 60, velocity: 80, pointerId: 'b' })
    controller.noteOn({ source: 'touch', pitch: 64, velocity: 80, pointerId: 'c' })
    controller.noteOff({ source: 'touch', pitch: 60, pointerId: 'a' })
    controller.noteOff({ source: 'touch', pitch: 60, pointerId: 'b' })
    controller.noteOff({ source: 'touch', pitch: 64, pointerId: 'c' })
    expect(controller.getSnapshot()).toMatchObject({
      noteCount: 2, // deduped 60 + 64
      cursorSec: 0.25,
      stepIndex: 1,
    })

    // oneShot commits immediately when no chord is held
    controller.oneShot({ source: 'touch', pitch: 72, velocity: 100, durationSec: 0.08 })
    expect(controller.getSnapshot()).toMatchObject({
      noteCount: 3,
      cursorSec: 0.5,
      stepIndex: 2,
    })

    // skip advances cursor / step without adding notes
    expect(controller.skipStep()).toBe(true)
    expect(controller.getSnapshot()).toMatchObject({
      noteCount: 3,
      cursorSec: 0.75,
      stepIndex: 3,
      durationSec: 0.75,
    })

    // pending chord blocks skip; undo clears pending first
    controller.noteOn({ source: 'keyboard', pitch: 67, velocity: 100, pointerId: 'k' })
    expect(controller.skipStep()).toBe(false)
    expect(controller.undoStep()).toBe(true)
    expect(controller.getSnapshot()).toMatchObject({ pendingCount: 0, noteCount: 3, stepIndex: 3 })
    expect(controller.clearPending()).toBe(false)

    // undo removes last committed group (oneShot at 0.5) and restores cursor/step to that group start
    expect(controller.undoStep()).toBe(true)
    expect(controller.getSnapshot()).toMatchObject({
      noteCount: 2,
      cursorSec: 0.25,
      stepIndex: 1,
    })
    expect(controller.undoStep()).toBe(true)
    expect(controller.getSnapshot()).toMatchObject({
      noteCount: 0,
      cursorSec: 0,
      stepIndex: 0,
      eventCount: 0,
    })
    expect(controller.undoStep()).toBe(false)

    controller.noteOn({ source: 'keyboard', pitch: 60, velocity: 100, pointerId: 'k' })
    controller.clear()
    expect(controller.getSnapshot()).toMatchObject({
      noteCount: 0,
      pendingCount: 0,
      cursorSec: 0,
      stepIndex: 0,
    })
  })

  it('builds a B1-compatible Take and converts to notes', () => {
    const controller = new StepInputController({
      tempo: 120,
      stepGrid: '1/4',
      noteGrid: '1/4',
      velocity: 90,
    })
    expect(
      controller.buildTake({
        targetTrackId: 't1',
        preset: PERFORMANCE_PRESETS[0]!,
        timeSig: '4/4',
        startTime: 1,
      }),
    ).toBeNull()

    controller.noteOn({ source: 'keyboard', pitch: 60, velocity: 100, pointerId: 'k1' })
    controller.noteOff({ source: 'keyboard', pitch: 60, pointerId: 'k1' })
    controller.noteOn({ source: 'keyboard', pitch: 64, velocity: 100, pointerId: 'k2' })
    controller.noteOff({ source: 'keyboard', pitch: 64, pointerId: 'k2' })
    controller.skipStep()
    const take = controller.buildTake({
      targetTrackId: 'track_1',
      preset: PERFORMANCE_PRESETS[1]!,
      tempo: 100,
      timeSig: '3/4',
      startTime: 2,
      createdAtSec: 123,
      id: 'step_take_1',
    })
    expect(take).not.toBeNull()
    expect(take).toMatchObject({
      id: 'step_take_1',
      targetTrackId: 'track_1',
      tempo: 100,
      timeSig: '3/4',
      startTime: 2,
      createdAtSec: 123,
      durationSec: 1.5,
    })
    expect(take!.preset).toEqual(PERFORMANCE_PRESETS[1])
    // 100 BPM 1/4 = 0.6s 步长/时值；第二音在 0.6s；skip 后 cursor=1.8s? Wait tempo option doesn't alter controller grid (120 BPM)
    // controller grid used 120 BPM: step 0.5s, notes at 0 & 0.5, skip -> cursor 1.5s (duration max)
    expect(controller.getSnapshot().noteCount).toBe(2)
    expect(controller.getSnapshot().cursorSec).toBe(1.5)
    const converted = convertTakeToMidiNotes(take!, { quantize: 'off' })
    expect(converted.notes).toHaveLength(2)
    expect(converted.notes[0]).toMatchObject({
      pitch: 60,
      velocity: 90,
      startSec: 0,
      durationSec: 0.5,
    })
    expect(converted.notes[1]).toMatchObject({
      pitch: 64,
      velocity: 90,
      startSec: 0.5,
      durationSec: 0.5,
    })
  })

  it('keeps cursor stable when grid/tempo changes mid-draft', () => {
    const controller = new StepInputController({
      tempo: 120,
      stepGrid: '1/8',
      noteGrid: '1/8',
      velocity: 100,
    })
    controller.noteOn({ source: 'keyboard', pitch: 60, velocity: 100, pointerId: 'k' })
    controller.noteOff({ source: 'keyboard', pitch: 60, pointerId: 'k' })
    expect(controller.getSnapshot().cursorSec).toBe(0.25)
    controller.setConfig({ tempo: 60, stepGrid: '1/4', noteGrid: '1/16' })
    const snap = controller.getSnapshot()
    expect(snap.cursorSec).toBe(0.25)
    expect(snap.stepSec).toBe(1)
    expect(snap.noteDurationSec).toBe(0.25)
    controller.noteOn({ source: 'keyboard', pitch: 64, velocity: 100, pointerId: 'k2' })
    controller.noteOff({ source: 'keyboard', pitch: 64, pointerId: 'k2' })
    expect(controller.getSnapshot().cursorSec).toBe(1.25)
    const events = controller.getEvents()
    expect(events[2]).toMatchObject({ kind: 'noteOn', pitch: 64, tSec: 0.25 })
    expect(events[3]).toMatchObject({ kind: 'noteOff', pitch: 64, tSec: 0.5 })
  })
})
