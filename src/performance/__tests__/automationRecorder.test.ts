import { describe, expect, it } from 'vitest'
import { PERFORMANCE_PRESETS } from '../presets'
import {
  automationPointCc,
  AUTOMATION_MIN_POINT_INTERVAL_SEC,
  buildAutomationLanesFromEvents,
  PerformanceAutomationRecorder,
} from '../automationRecorder'

const baseOptions = {
  targetTrackId: 'track_1',
  preset: PERFORMANCE_PRESETS[0]!,
  tempo: 120,
  timeSig: '4/4' as const,
  startTime: 2,
  createdAtSec: 123,
  id: 'autotake_1',
}

describe('B4-2 PerformanceAutomationRecorder', () => {
  it('records CC7/CC10 with absolute times, clamps values, counts events and ignored events', () => {
    let now = 10
    const recorder = new PerformanceAutomationRecorder(() => now)
    recorder.start(baseOptions, 10)
    now = 10.1
    recorder.recordMidiCc(7, 100)
    now = 10.25
    recorder.recordMidiCc(10, 64)
    now = 10.4
    recorder.recordMidiCc(1, 80) // ignored (CC1)
    recorder.recordMidiCc(74, 20) // ignored (other CC)
    recorder.ignored('pitchBend')
    now = 10.5
    recorder.automation({ source: 'touch', parameter: 'volume', value: 2 })
    now = 10.6
    recorder.recordMidiCc(10, -20)
    now = 11
    const take = recorder.stop()!
    expect(take).toMatchObject({
      id: 'autotake_1',
      targetTrackId: 'track_1',
      tempo: 120,
      timeSig: '4/4',
      startTime: 2,
      durationSec: 1,
      eventCount: 4,
      ignoredCount: 3,
      createdAtSec: 123,
    })
    expect(take.lanes.map((lane) => lane.parameter)).toEqual(['volume', 'pan'])
    const volume = take.lanes.find((lane) => lane.parameter === 'volume')!
    const pan = take.lanes.find((lane) => lane.parameter === 'pan')!
    expect(volume.points).toEqual([
      { timeSec: 2.1, value: 100 / 127 },
      { timeSec: 2.5, value: 1 },
    ])
    expect(pan.points).toEqual([
      { timeSec: 2.25, value: 0.5 },
      { timeSec: 2.6, value: 0 },
    ])
    expect(take.pointCount).toBe(4)
    expect(recorder.isRecording).toBe(false)
    expect(recorder.stop()).toBeNull()
  })

  it('merges high-rate points within 20ms and fixed duration clamps them', () => {
    let now = 0
    const recorder = new PerformanceAutomationRecorder(() => now)
    recorder.start(baseOptions, 0)
    now = 0.1
    recorder.recordMidiCc(7, 10)
    now = 0.105
    recorder.recordMidiCc(7, 80)
    now = 0.11
    recorder.recordMidiCc(7, 120)
    now = 0.2
    recorder.recordMidiCc(7, 60)
    now = 0.9
    const take = recorder.stop(0.5)!
    expect(take.durationSec).toBe(0.5)
    const lane = take.lanes[0]!
    expect(lane.parameter).toBe('volume')
    expect(lane.points).toHaveLength(2)
    expect(lane.points[0]!.timeSec).toBeCloseTo(2.11, 6)
    expect(lane.points[0]!.value).toBeCloseTo(120 / 127, 6)
    expect(lane.points[1]!.timeSec).toBeCloseTo(2.2, 6)
    expect(lane.points[1]!.value).toBeCloseTo(60 / 127, 6)
    expect(AUTOMATION_MIN_POINT_INTERVAL_SEC).toBe(0.02)
  })

  it('builds lanes lazily for sparse events, cancel resets, and exposes CC formatting', () => {
    expect(
      buildAutomationLanesFromEvents(
        [
          { parameter: 'pan', tSec: 0.3, value: 0.9 },
          { parameter: 'volume', tSec: 0.1, value: 0.2 },
          { parameter: 'volume', tSec: 0.1, value: 0.4 },
          { parameter: 'volume', tSec: 0.5, value: 0.8 },
        ],
        1,
      ),
    ).toEqual([
      {
        parameter: 'volume',
        points: [
          { timeSec: 1.1, value: 0.4 },
          { timeSec: 1.5, value: 0.8 },
        ],
      },
      { parameter: 'pan', points: [{ timeSec: 1.3, value: 0.9 }] },
    ])

    let now = 0
    const recorder = new PerformanceAutomationRecorder(() => now)
    recorder.start(baseOptions, 0)
    now = 0.2
    recorder.recordMidiCc(7, 90)
    recorder.cancel()
    expect(recorder.isRecording).toBe(false)
    expect(recorder.stop()).toBeNull()
    expect(recorder.getPointCount()).toBe(0)
    expect(recorder.getIgnoredCount()).toBe(0)
    expect(automationPointCc('volume', 0.5)).toBe(64)
    expect(automationPointCc('pan', 0.5)).toBe(64)
  })
})
