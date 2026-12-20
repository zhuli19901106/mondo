import { describe, expect, it } from 'vitest'
import {
  barBeatToTick,
  DEFAULT_PPQ,
  normalizeKeySigMap,
  normalizePpq,
  normalizeTempoMap,
  normalizeTimeSigMap,
  parseTimeSignature,
  secToTick,
  tempoAtTick,
  tickToBarBeat,
  tickToSec,
  ticksPerBar,
  ticksPerBeat,
  timeSignatureAtTick,
} from '../time'

describe('score time normalization', () => {
  it('normalizes ppq and falls back on invalid values', () => {
    expect(DEFAULT_PPQ).toBe(960)
    expect(normalizePpq(480)).toBe(480)
    expect(normalizePpq(0)).toBe(1)
    expect(normalizePpq(Number.NaN)).toBe(960)
    expect(normalizePpq(99999)).toBe(9600)
  })

  it('normalizes tempo maps: tick 0 exists, sorted, deduped, invalid dropped', () => {
    expect(normalizeTempoMap([], 120)).toEqual([{ tick: 0, bpm: 120 }])
    expect(normalizeTempoMap([{ tick: 1920, bpm: 90 }], 100)).toEqual([
      { tick: 0, bpm: 100 },
      { tick: 1920, bpm: 90 },
    ])
    expect(
      normalizeTempoMap(
        [
          { tick: 1920, bpm: 90 },
          { tick: 0, bpm: 110 },
          { tick: -10, bpm: 70 },
          { tick: 1920, bpm: 80 },
          { tick: 960, bpm: -1 },
          { tick: Number.NaN, bpm: 60 },
        ],
        120,
      ),
    ).toEqual([
      { tick: 0, bpm: 110 },
      { tick: 1920, bpm: 80 },
    ])
  })

  it('normalizes time signature maps and parses signatures', () => {
    expect(parseTimeSignature('6/8')).toEqual({ beats: 6, beatType: 8 })
    expect(parseTimeSignature('bad', { beats: 3, beatType: 4 })).toEqual({
      beats: 3,
      beatType: 4,
    })
    expect(normalizeTimeSigMap([], '3/4')).toEqual([{ tick: 0, beats: 3, beatType: 4 }])
    expect(
      normalizeTimeSigMap(
        [
          { tick: 3840, beats: 3, beatType: 4 },
          { tick: 0, beats: 4, beatType: 4 },
          { tick: 960, beats: 5, beatType: 5 },
          { tick: 1920, beats: 4, beatType: 4 },
          { tick: 1920, beats: 7, beatType: 8 },
        ],
        '4/4',
      ),
    ).toEqual([
      { tick: 0, beats: 4, beatType: 4 },
      { tick: 1920, beats: 7, beatType: 8 },
      { tick: 3840, beats: 3, beatType: 4 },
    ])
  })

  it('normalizes key signature maps with clamping and fallback tick 0', () => {
    expect(normalizeKeySigMap([], { fifths: 2, mode: 'minor' })).toEqual([
      { tick: 0, fifths: 2, mode: 'minor' },
    ])
    expect(
      normalizeKeySigMap(
        [
          { tick: 3840, fifths: 99, mode: 'minor' },
          { tick: 0, fifths: -99, mode: 'nope' as never },
        ],
        { fifths: 0, mode: 'major' },
      ),
    ).toEqual([
      { tick: 0, fifths: -7 },
      { tick: 3840, fifths: 7, mode: 'minor' },
    ])
  })
})

describe('tick <-> seconds with tempo map', () => {
  it('converts using a single tempo', () => {
    const map = [{ tick: 0, bpm: 120 }]
    expect(tickToSec(0, 960, map)).toBe(0)
    expect(tickToSec(-100, 960, map)).toBe(0)
    expect(tickToSec(960, 960, map)).toBeCloseTo(0.5, 10)
    expect(tickToSec(1920, 960, map)).toBeCloseTo(1, 10)
    expect(secToTick(0, 960, map)).toBe(0)
    expect(secToTick(-1, 960, map)).toBe(0)
    expect(secToTick(1, 960, map)).toBe(1920)
    expect(secToTick(0.5, 480, map)).toBe(480)
  })

  it('integrates across tempo changes and converts back', () => {
    const map = normalizeTempoMap(
      [
        { tick: 0, bpm: 120 },
        { tick: 1920, bpm: 60 },
      ],
      120,
    )
    expect(tickToSec(1920, 960, map)).toBeCloseTo(1, 10)
    expect(tickToSec(3840, 960, map)).toBeCloseTo(3, 10)
    expect(secToTick(1, 960, map)).toBe(1920)
    expect(secToTick(2, 960, map)).toBe(2880)
    expect(secToTick(3, 960, map)).toBe(3840)
    expect(tempoAtTick(0, map)).toBe(120)
    expect(tempoAtTick(1919, map)).toBe(120)
    expect(tempoAtTick(1920, map)).toBe(60)
    expect(tempoAtTick(5000, map)).toBe(60)
  })

  it('handles unsorted tempo maps passed directly', () => {
    const map = [
      { tick: 1920, bpm: 60 },
      { tick: 0, bpm: 120 },
    ]
    expect(tickToSec(3840, 960, map)).toBeCloseTo(3, 10)
    expect(secToTick(3, 960, map)).toBe(3840)
  })
})

describe('tick <-> bar.beat with time signatures', () => {
  it('computes beat/bar lengths for supported signatures', () => {
    expect(ticksPerBeat(960, { beats: 4, beatType: 4 })).toBe(960)
    expect(ticksPerBar(960, { beats: 4, beatType: 4 })).toBe(3840)
    expect(ticksPerBar(960, { beats: 3, beatType: 4 })).toBe(2880)
    expect(ticksPerBeat(960, { beats: 6, beatType: 8 })).toBe(480)
    expect(ticksPerBar(960, { beats: 6, beatType: 8 })).toBe(2880)
    expect(ticksPerBar(960, { beats: 7, beatType: 8 })).toBe(3360)
  })

  it('converts 4/4 positions and clamps negatives', () => {
    const map = [{ tick: 0, beats: 4, beatType: 4 }]
    expect(tickToBarBeat(0, 960, map)).toEqual({ bar: 1, beat: 1, tickInBeat: 0 })
    expect(tickToBarBeat(-500, 960, map)).toEqual({ bar: 1, beat: 1, tickInBeat: 0 })
    expect(tickToBarBeat(960, 960, map)).toEqual({ bar: 1, beat: 2, tickInBeat: 0 })
    expect(tickToBarBeat(3840, 960, map)).toEqual({ bar: 2, beat: 1, tickInBeat: 0 })
    expect(tickToBarBeat(3840 + 2 * 960 + 240, 960, map)).toEqual({
      bar: 2,
      beat: 3,
      tickInBeat: 240,
    })
    expect(barBeatToTick(1, 1, 960, map)).toBe(0)
    expect(barBeatToTick(2, 3, 960, map)).toBe(3840 + 1920)
    expect(barBeatToTick(0, 0, 960, map)).toBe(0)
  })

  it('roundtrips bar/beat positions for 6/8 and 7/8', () => {
    for (const sig of [
      { beats: 4, beatType: 4 },
      { beats: 3, beatType: 4 },
      { beats: 6, beatType: 8 },
      { beats: 7, beatType: 8 },
    ]) {
      const map = [{ tick: 0, ...sig }]
      const barTicks = ticksPerBar(960, sig)
      for (const bar of [1, 2, 5]) {
        for (const beat of [1, sig.beats]) {
          const tick = barBeatToTick(bar, beat, 960, map)
          const pos = tickToBarBeat(tick, 960, map)
          expect(pos).toEqual({ bar, beat, tickInBeat: 0 })
        }
      }
      expect(barBeatToTick(2, 1, 960, map)).toBe(barTicks)
    }
  })

  it('handles time signature change at a bar boundary', () => {
    const map = normalizeTimeSigMap(
      [
        { tick: 0, beats: 4, beatType: 4 },
        { tick: 3840, beats: 3, beatType: 4 },
      ],
      '4/4',
    )
    expect(timeSignatureAtTick(0, map).beats).toBe(4)
    expect(timeSignatureAtTick(3839, map).beats).toBe(4)
    expect(timeSignatureAtTick(3840, map).beats).toBe(3)
    expect(tickToBarBeat(3840, 960, map)).toEqual({ bar: 2, beat: 1, tickInBeat: 0 })
    expect(tickToBarBeat(3840 + 2 * 960, 960, map)).toEqual({
      bar: 2,
      beat: 3,
      tickInBeat: 0,
    })
    expect(tickToBarBeat(3840 + 3 * 960, 960, map)).toEqual({
      bar: 3,
      beat: 1,
      tickInBeat: 0,
    })
    expect(barBeatToTick(2, 3, 960, map)).toBe(3840 + 2 * 960)
    expect(barBeatToTick(3, 1, 960, map)).toBe(3840 + 3 * 960)
    expect(barBeatToTick(4, 2, 960, map)).toBe(3840 + 2 * 3 * 960 + 960)
  })
})
