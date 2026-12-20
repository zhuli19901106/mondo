import { describe, expect, it } from 'vitest'
import {
  addAutomationPoint,
  automationGridSeconds,
  automationLaneValueAt,
  automationValueToMidiCc,
  deleteAutomationPoint,
  evaluateTrackAutomationAt,
  mapMidiCcToAutomation,
  normalizeTrackAutomation,
  quantizeAutomationLanes,
  scheduleTrackAutomationOnParams,
  smoothAutomationLanes,
  updateAutomationPoint,
} from '../automation'
import type { TrackAutomationLane } from '../Clip'

function fakeParam() {
  const calls: Array<{ kind: 'set' | 'ramp'; value: number; time: number }> = []
  return {
    calls,
    setValueAtTime(value: number, time: number) {
      calls.push({ kind: 'set', value, time })
    },
    linearRampToValueAtTime(value: number, time: number) {
      calls.push({ kind: 'ramp', value, time })
    },
  }
}

describe('B4-2 track automation model and shared mapping', () => {
  it('maps only CC7 volume / CC10 pan with center pan exact and ignores other CCs', () => {
    expect(mapMidiCcToAutomation(7, 0)).toEqual({ parameter: 'volume', value: 0 })
    expect(mapMidiCcToAutomation(7, 64)).toEqual({ parameter: 'volume', value: 64 / 127 })
    expect(mapMidiCcToAutomation(7, 127)).toEqual({ parameter: 'volume', value: 1 })
    expect(mapMidiCcToAutomation(10, 64)).toEqual({ parameter: 'pan', value: 0.5 })
    expect(mapMidiCcToAutomation(10, 0)).toEqual({ parameter: 'pan', value: 0 })
    expect(mapMidiCcToAutomation(10, 127)).toEqual({ parameter: 'pan', value: 1 })
    expect(mapMidiCcToAutomation(1, 100)).toBeNull()
    expect(mapMidiCcToAutomation(74, 100)).toBeNull()
    expect(mapMidiCcToAutomation(7, Number.NaN)).toBeNull()
    expect(automationValueToMidiCc('volume', 64 / 127)).toBe(64)
    expect(automationValueToMidiCc('volume', 1)).toBe(127)
    expect(automationValueToMidiCc('pan', 0.5)).toBe(64)
    expect(automationValueToMidiCc('pan', 0)).toBe(0)
    expect(automationValueToMidiCc('pan', 1)).toBe(127)
    // CC10 整数值经归一化再显示应往返一致
    for (const cc of [0, 1, 20, 63, 64, 65, 110, 126, 127]) {
      const mapped = mapMidiCcToAutomation(10, cc)
      expect(mapped).not.toBeNull()
      expect(automationValueToMidiCc('pan', mapped!.value)).toBe(cc)
    }
    expect(automationValueToMidiCc('volume', 20 / 127)).toBe(20)
  })

  it('normalizes lanes: drops invalid, clamps, sorts and dedupes same timestamp', () => {
    const normalized = normalizeTrackAutomation([
      {
        parameter: 'pan',
        points: [
          { timeSec: 2, value: 2 },
          { timeSec: -1, value: -0.5 },
          { timeSec: 2, value: 0.8 },
          { timeSec: Number.NaN, value: 0.5 },
        ],
      },
      {
        parameter: 'volume',
        points: [
          { timeSec: 1, value: 0.5 },
          { timeSec: 0, value: 0.25 },
          { timeSec: 1, value: 0.75 },
        ],
      },
      { parameter: 'invalid' as never, points: [{ timeSec: 0, value: 0.5 }] },
      { parameter: 'pan', points: [] },
    ])
    expect(normalized).toEqual([
      {
        parameter: 'volume',
        points: [
          { timeSec: 0, value: 0.25 },
          { timeSec: 1, value: 0.75 },
        ],
      },
      {
        parameter: 'pan',
        points: [
          { timeSec: 0, value: 0 },
          { timeSec: 2, value: 0.8 },
        ],
      },
    ])
    expect(normalizeTrackAutomation(null)).toEqual([])
  })

  it('interpolates values/evaluates gain and pan at project times', () => {
    const lanes: TrackAutomationLane[] = [
      {
        parameter: 'volume',
        points: [
          { timeSec: 1, value: 0.5 },
          { timeSec: 3, value: 1 },
        ],
      },
      {
        parameter: 'pan',
        points: [
          { timeSec: 1, value: 0 },
          { timeSec: 3, value: 1 },
        ],
      },
    ]
    const volume = lanes[0]!
    expect(automationLaneValueAt(volume, 0)).toBe(0.5)
    expect(automationLaneValueAt(volume, 1)).toBe(0.5)
    expect(automationLaneValueAt(volume, 2)).toBeCloseTo(0.75, 6)
    expect(automationLaneValueAt(volume, 5)).toBe(1)
    expect(automationLaneValueAt(null, 1)).toBeNull()
    expect(evaluateTrackAutomationAt(lanes, 2, 0.8, 0.2)).toEqual({
      gain: 0.8 * 0.75,
      pan: 0,
    })
    expect(evaluateTrackAutomationAt(lanes, 0, 0.8, 0.2)).toEqual({
      gain: 0.4,
      pan: -1,
    })
    expect(evaluateTrackAutomationAt(undefined, 2, 0.8, 0.2)).toEqual({
      gain: 0.8,
      pan: 0.2,
    })
  })

  it('schedules volume/pan curves on AudioParams for playback and Bounce', () => {
    const lanes: TrackAutomationLane[] = [
      {
        parameter: 'volume',
        points: [
          { timeSec: 0, value: 0.5 },
          { timeSec: 1, value: 1 },
          { timeSec: 2, value: 0.25 },
        ],
      },
      {
        parameter: 'pan',
        points: [
          { timeSec: 0, value: 0.5 },
          { timeSec: 2, value: 1 },
        ],
      },
    ]
    const gain = fakeParam()
    const pan = fakeParam()
    const scheduled = scheduleTrackAutomationOnParams(
      gain,
      pan,
      lanes,
      0.8,
      0.2,
      0,
      2,
      10,
    )
    expect(scheduled).toBe(true)
    expect(gain.calls).toEqual([
      { kind: 'set', value: 0.4, time: 10 },
      { kind: 'ramp', value: 0.8, time: 11 },
      { kind: 'ramp', value: 0.2, time: 12 },
    ])
    expect(pan.calls).toEqual([
      { kind: 'set', value: 0, time: 10 },
      { kind: 'ramp', value: 1, time: 12 },
    ])
    // window in the middle starts from interpolated values and only ramps inner points
    const gainMid = fakeParam()
    const panMid = fakeParam()
    expect(
      scheduleTrackAutomationOnParams(gainMid, panMid, lanes, 0.8, 0.2, 0.5, 1.5, 4),
    ).toBe(true)
    expect(gainMid.calls[0]).toEqual({ kind: 'set', value: 0.8 * 0.75, time: 4 })
    expect(gainMid.calls[1]).toEqual({ kind: 'ramp', value: 0.8, time: 4.5 })
    expect(gainMid.calls[2]).toEqual({ kind: 'ramp', value: 0.8 * 0.625, time: 5 })
    const emptyGain = fakeParam()
    const emptyPan = fakeParam()
    expect(
      scheduleTrackAutomationOnParams(emptyGain, emptyPan, undefined, 1, 0, 0, 1, 0),
    ).toBe(false)
    expect(emptyGain.calls).toEqual([])
  })
})

describe('B4-2b automation curve editing, grid quantize and smoothing', () => {
  it('converts grid selections to seconds with tempo clamp/fallback', () => {
    expect(automationGridSeconds('off', 120)).toBeNull()
    expect(automationGridSeconds('1/4', 120)).toBeCloseTo(0.5, 6)
    expect(automationGridSeconds('1/8', 120)).toBeCloseTo(0.25, 6)
    expect(automationGridSeconds('1/16', 120)).toBeCloseTo(0.125, 6)
    expect(automationGridSeconds('1/4', 1000)).toBeCloseTo(0.2, 6)
    expect(automationGridSeconds('1/4', 1)).toBeCloseTo(3, 6)
    expect(automationGridSeconds('1/4', Number.NaN)).toBeCloseTo(0.5, 6)
    expect(automationGridSeconds('1/8', 0)).toBeCloseTo(0.25, 6)
  })

  it('adds/updates/deletes draft points with sorting, clamping and empty lane retention', () => {
    let lanes: TrackAutomationLane[] = []
    lanes = addAutomationPoint(lanes, 'volume', { timeSec: 0.5, value: 0.4 })
    lanes = addAutomationPoint(lanes, 'volume', { timeSec: 0.2, value: 1.5 })
    lanes = addAutomationPoint(lanes, 'pan', { timeSec: 0.3, value: 0.5 })
    // same timestamp replaces existing point via normalize dedupe
    lanes = addAutomationPoint(lanes, 'volume', { timeSec: 0.2, value: 0.25 })
    expect(lanes).toEqual([
      {
        parameter: 'volume',
        points: [
          { timeSec: 0.2, value: 0.25 },
          { timeSec: 0.5, value: 0.4 },
        ],
      },
      { parameter: 'pan', points: [{ timeSec: 0.3, value: 0.5 }] },
    ])
    // invalid point ignored
    expect(addAutomationPoint(lanes, 'volume', { timeSec: Number.NaN, value: 0.5 })).toEqual(lanes)

    // update value and swap time order
    lanes = updateAutomationPoint(lanes, 'volume', 1, { timeSec: 0.1, value: 2 })
    expect(lanes[0]!.points).toEqual([
      { timeSec: 0.1, value: 1 },
      { timeSec: 0.2, value: 0.25 },
    ])
    // partial patch preserves other field; invalid index ignored
    lanes = updateAutomationPoint(lanes, 'volume', 0, { value: 0.6 })
    expect(lanes[0]!.points[0]).toEqual({ timeSec: 0.1, value: 0.6 })
    expect(updateAutomationPoint(lanes, 'volume', 9, { value: 0 })).toEqual(lanes)

    // delete leaves empty lane
    lanes = deleteAutomationPoint(lanes, 'pan', 0)
    expect(lanes.find((lane) => lane.parameter === 'pan')).toEqual({
      parameter: 'pan',
      points: [],
    })
    lanes = deleteAutomationPoint(lanes, 'volume', 0)
    lanes = deleteAutomationPoint(lanes, 'volume', 0)
    expect(lanes.find((lane) => lane.parameter === 'volume')?.points).toEqual([])
  })

  it('quantizes lane times to grid, merges same-cell points and handles invalid grids', () => {
    const lanes: TrackAutomationLane[] = [
      {
        parameter: 'volume',
        points: [
          { timeSec: 0.1, value: 0.2 },
          { timeSec: 0.24, value: 0.4 },
          { timeSec: 0.26, value: 0.8 },
          { timeSec: 0.76, value: 0.6 },
        ],
      },
      {
        parameter: 'pan',
        points: [{ timeSec: 0.38, value: 0.5 }],
      },
    ]
    const quantized = quantizeAutomationLanes(lanes, 0.25)
    expect(quantized).toEqual([
      {
        parameter: 'volume',
        points: [
          { timeSec: 0, value: 0.2 },
          { timeSec: 0.25, value: 0.8 },
          { timeSec: 0.75, value: 0.6 },
        ],
      },
      { parameter: 'pan', points: [{ timeSec: 0.5, value: 0.5 }] },
    ])
    // original input untouched
    expect(lanes[0]!.points[0]!.timeSec).toBe(0.1)
    // null/invalid grid falls back to normalized copy
    expect(quantizeAutomationLanes(lanes, null)).toEqual(normalizeTrackAutomation(lanes))
    expect(quantizeAutomationLanes(lanes, 0)).toEqual(normalizeTrackAutomation(lanes))
  })

  it('smooths interior values toward neighbor average while preserving endpoints', () => {
    const lanes: TrackAutomationLane[] = [
      {
        parameter: 'volume',
        points: [
          { timeSec: 0, value: 0 },
          { timeSec: 0.3, value: 0.3 },
          { timeSec: 0.6, value: 0.6 },
          { timeSec: 1, value: 1 },
        ],
      },
      {
        parameter: 'pan',
        points: [
          { timeSec: 0, value: 0.2 },
          { timeSec: 0.5, value: 0.8 },
        ],
      },
    ]
    const once = smoothAutomationLanes(lanes, 0.5)
    expect(once[0]!.points[0]).toEqual({ timeSec: 0, value: 0 })
    expect(once[0]!.points[3]).toEqual({ timeSec: 1, value: 1 })
    expect(once[0]!.points[1]!.value).toBeCloseTo(0.3, 6)
    expect(once[0]!.points[2]!.value).toBeCloseTo(0.625, 6)
    // two-point lane unchanged
    expect(once[1]!.points).toEqual(lanes[1]!.points)
    // multiple passes move further toward neighbor average
    const twice = smoothAutomationLanes(lanes, 0.5, 2)
    expect(twice[0]!.points[1]!.value).toBeGreaterThan(0.3)
    expect(twice[0]!.points[2]!.value).toBeGreaterThan(0.625)
    expect(twice[0]!.points[2]!.value).toBeCloseTo(0.6375, 6)
    // zero strength / invalid values no-op copy
    expect(smoothAutomationLanes(lanes, 0)).toEqual(lanes)
    expect(smoothAutomationLanes(lanes, Number.NaN)[0]!.points[1]!.value).toBeCloseTo(
      smoothAutomationLanes(lanes, 0.5)[0]!.points[1]!.value,
      6,
    )
    // input not mutated
    expect(lanes[0]!.points[1]!.value).toBe(0.3)
  })
})
