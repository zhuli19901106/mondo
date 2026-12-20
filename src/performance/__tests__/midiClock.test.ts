import { describe, expect, it } from 'vitest'
import { parseMidiClockMessage } from '../midiMessages'
import {
  MIDI_CLOCK_PULSES_PER_BEAT,
  MIDI_CLOCK_TIMEOUT_SEC,
  MidiClockTracker,
} from '../midiClock'

describe('B4-3 MIDI Clock parse and tracker', () => {
  it('parses only Clock/Start/Continue/Stop realtime messages', () => {
    expect(parseMidiClockMessage([0xf8])).toBe('clock')
    expect(parseMidiClockMessage(new Uint8Array([0xfa]))).toBe('start')
    expect(parseMidiClockMessage([0xfb])).toBe('continue')
    expect(parseMidiClockMessage([0xfc])).toBe('stop')
    expect(parseMidiClockMessage([0xfe])).toBeNull()
    expect(parseMidiClockMessage([0xf2, 0, 0])).toBeNull()
    expect(parseMidiClockMessage([0x90, 60, 100])).toBeNull()
    expect(parseMidiClockMessage([])).toBeNull()
    expect(parseMidiClockMessage(null)).toBeNull()
  })

  it('ignores clocks when disabled; estimates BPM and tracks running pulses/start/continue/stop', () => {
    let now = 0
    const tracker = new MidiClockTracker(() => now)
    expect(tracker.isEnabled()).toBe(false)
    expect(tracker.handleMessage('clock', 0.1)).toMatchObject({
      enabled: false,
      receiving: false,
      bpm: null,
      transportState: 'idle',
      pulseCount: 0,
      messageCount: 0,
    })

    let notifications = 0
    const unsubscribe = tracker.subscribe(() => {
      notifications += 1
    })
    tracker.setEnabled(true)
    expect(tracker.isEnabled()).toBe(true)
    expect(notifications).toBe(1)

    // 100 BPM: one 24 PPQN pulse every 0.025s
    for (let i = 0; i < 12; i += 1) {
      now = i * 0.025
      tracker.handleMessage('clock', now)
    }
    const monitor = tracker.getSnapshot(now)
    expect(monitor.enabled).toBe(true)
    expect(monitor.receiving).toBe(true)
    expect(monitor.bpm).toBeCloseTo(100, 1)
    expect(monitor.bpmSampleCount).toBe(11)
    expect(monitor.transportState).toBe('idle')
    expect(monitor.pulseCount).toBe(12)
    expect(monitor.beatPosition).toBe(0)
    expect(monitor.messageCount).toBe(12)

    // Start resets pulse/beat position; running clocks advance beats
    now = 1
    tracker.handleMessage('start', now)
    expect(tracker.getSnapshot(now)).toMatchObject({
      transportState: 'running',
      pulseCount: 0,
      beatPosition: 0,
    })
    for (let i = 1; i <= MIDI_CLOCK_PULSES_PER_BEAT; i += 1) {
      now = 1 + i * 0.025
      tracker.handleMessage('clock', now)
    }
    const running = tracker.getSnapshot(now)
    expect(running.bpm).toBeCloseTo(100, 1)
    expect(running.pulseCount).toBe(24)
    expect(running.beatPosition).toBeCloseTo(1, 6)
    expect(running.transportState).toBe('running')

    // Stop preserves beat position; clocks while stopped do not advance position
    now += 0.025
    tracker.handleMessage('stop', now)
    expect(tracker.getSnapshot(now)).toMatchObject({
      transportState: 'stopped',
      beatPosition: 1,
      receiving: true,
    })
    now += 0.025
    tracker.handleMessage('clock', now)
    expect(tracker.getSnapshot(now).beatPosition).toBeCloseTo(1, 6)
    expect(tracker.getSnapshot(now).pulseCount).toBe(25)

    // Continue resumes from preserved beat position
    tracker.handleMessage('continue', now)
    for (let i = 1; i <= 6; i += 1) {
      now += 0.025
      tracker.handleMessage('clock', now)
    }
    expect(tracker.getSnapshot(now).transportState).toBe('running')
    expect(tracker.getSnapshot(now).beatPosition).toBeCloseTo(1.25, 6)

    // Receiving timeout
    expect(tracker.getSnapshot(now + MIDI_CLOCK_TIMEOUT_SEC + 0.01).receiving).toBe(false)

    // Disable/reset clears measurement state but keeps subscription working
    const before = notifications
    tracker.setEnabled(false)
    expect(notifications).toBeGreaterThan(before)
    expect(tracker.getSnapshot(now)).toMatchObject({
      enabled: false,
      receiving: false,
      bpm: null,
      transportState: 'idle',
      pulseCount: 0,
      messageCount: 0,
      lastMessage: null,
    })
    unsubscribe()
    tracker.setEnabled(true)
    expect(notifications).toBe(before + 1)
    tracker.reset()
    expect(tracker.getSnapshot(now).enabled).toBe(false)
    expect(tracker.getSnapshot(now).transportState).toBe('idle')
  })

  it('clamps BPM estimation into 20..300 range and resets on large clock gaps', () => {
    let now = 0
    const tracker = new MidiClockTracker(() => now)
    tracker.setEnabled(true)
    // very fast pulses: raw BPM above 300 -> clamped to 300
    for (let i = 0; i < 8; i += 1) {
      now = i * 0.005
      tracker.handleMessage('clock', now)
    }
    expect(tracker.getSnapshot(now).bpm).toBe(300)
    // gap > 0.5s clears interval history
    now += 2
    tracker.handleMessage('clock', now)
    expect(tracker.getSnapshot(now).bpm).toBeNull()
    expect(tracker.getSnapshot(now).bpmSampleCount).toBe(0)
  })
})
