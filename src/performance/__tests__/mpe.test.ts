import { describe, expect, it } from 'vitest'
import {
  createMpeSnapshot,
  isMpeLowerMasterChannel,
  isMpeLowerMemberChannel,
  MpeMonitor,
} from '../mpe'

describe('B4-3 MPE lower zone monitor', () => {
  it('identifies master/member channels and ignores events while disabled', () => {
    expect(isMpeLowerMasterChannel(0)).toBe(true)
    expect(isMpeLowerMasterChannel(1)).toBe(false)
    for (let ch = 1; ch <= 15; ch += 1) expect(isMpeLowerMemberChannel(ch)).toBe(true)
    expect(isMpeLowerMemberChannel(0)).toBe(false)
    expect(isMpeLowerMemberChannel(16)).toBe(false)
    expect(isMpeLowerMemberChannel(1.5)).toBe(false)
    expect(createMpeSnapshot()).toMatchObject({ enabled: false, zone: 'off', noteCount: 0 })

    const monitor = new MpeMonitor()
    expect(monitor.noteOn(1, 60)).toBe(false)
    expect(monitor.pitchBend(1, 0.5)).toBe(false)
    expect(monitor.getSnapshot().eventCount).toBe(0)
  })

  it('tracks member notes/channels and latest bend/pressure, clears on disable', () => {
    const monitor = new MpeMonitor()
    monitor.setEnabled(true)
    expect(monitor.noteOn(0, 60)).toBe(false) // master channel not member
    expect(monitor.noteOn(1, 60)).toBe(true)
    expect(monitor.noteOn(1, 64)).toBe(true)
    expect(monitor.noteOn(3, 67)).toBe(true)
    expect(monitor.noteOn(1, 60)).toBe(true) // duplicate key keeps one active note
    expect(monitor.pitchBend(1, 2)).toBe(true)
    expect(monitor.pressure(3, 140)).toBe(true)
    let snap = monitor.getSnapshot()
    expect(snap).toMatchObject({
      enabled: true,
      zone: 'lower',
      activeMemberChannels: [1, 3],
      noteCount: 3,
      lastMemberChannel: 3,
      lastPitchBend: 1,
      lastPressure: 127,
      noteOnCount: 4,
      pitchBendCount: 1,
      pressureCount: 1,
      eventCount: 6,
    })
    expect(monitor.noteOff(1, 60)).toBe(true)
    expect(monitor.noteOff(1, 60)).toBe(true)
    snap = monitor.getSnapshot()
    expect(snap.activeMemberChannels).toEqual([1, 3])
    expect(snap.noteCount).toBe(2)
    expect(snap.noteOffCount).toBe(2)
    monitor.clearNotes()
    expect(monitor.getSnapshot()).toMatchObject({
      activeMemberChannels: [],
      noteCount: 0,
    })
    monitor.setEnabled(false)
    expect(monitor.getSnapshot()).toEqual(createMpeSnapshot(false))
    monitor.reset()
    expect(monitor.isEnabled()).toBe(false)
  })
})
