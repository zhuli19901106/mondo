import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SNAP_THRESHOLD_PX,
  audioSampleCountForFrames,
  buildSnapCandidates,
  clipFrameSpan,
  clipFrameTimes,
  durationSecForFrames,
  frameOf,
  frameOfCeil,
  frameOfFloor,
  frameRangeForSeconds,
  maxClipEndSec,
  pixelsToSeconds,
  secondsToPixels,
  secOf,
  snapToFrame,
  snapVisualTime,
  sourceTimeAt,
  visualClipEdgeTimes,
} from '../timebase'

describe('R2-A timebase pure helpers', () => {
  it('converts between timeline seconds and frame grid safely', () => {
    expect(frameOf(1.001, 30)).toBe(30)
    expect(secOf(30, 30)).toBe(1)
    expect(frameOf(-5, 30)).toBe(0)
    expect(frameOf(Number.NaN, 30)).toBe(0)
    expect(frameOf(Number.POSITIVE_INFINITY, 30)).toBe(0)
    expect(frameOf(1, 0)).toBe(30)
    expect(secOf(30, Number.NaN)).toBe(1)
    expect(snapToFrame(1.01, 30)).toBeCloseTo(1, 6)
    expect(snapToFrame(1.04, 30)).toBeCloseTo(31 / 30, 6)
    expect(frameOfFloor(1.999, 30)).toBe(59)
    expect(frameOfCeil(1.999, 30)).toBe(60)
    expect(frameOfFloor(-1, 30)).toBe(0)
    expect(frameOfCeil(-1, 30)).toBe(0)
    expect(durationSecForFrames(45, 30)).toBe(1.5)
  })

  it('computes frame spans, frame-aligned clip times and source mapping', () => {
    expect(clipFrameSpan({ startTime: 1, duration: 0.001 }, 30)).toEqual({
      startFrame: 30,
      endFrame: 31,
      durationFrames: 1,
    })
    const span = clipFrameSpan({ startTime: 0.016, duration: 0.5 }, 30)
    expect(span).toEqual({ startFrame: 0, endFrame: 15, durationFrames: 15 })
    expect(clipFrameTimes({ startTime: 1.01, duration: 2 }, 30)).toMatchObject({
      startTime: 1,
      endTime: 3,
    })
    expect(clipFrameTimes({ startTime: 1.01, duration: 2 }, 30).duration).toBeCloseTo(2, 6)
    expect(sourceTimeAt({ startTime: 2, sourceIn: 0.5 }, 3)).toBeCloseTo(1.5, 6)
    expect(sourceTimeAt({ startTime: 2, sourceIn: 0.5, speed: 2 }, 3)).toBeCloseTo(2.5, 6)
    expect(sourceTimeAt({ startTime: 2, sourceIn: 0.1 }, 1)).toBe(0)
  })

  it('aligns export frame ranges and audio sample counts', () => {
    expect(audioSampleCountForFrames(300, 30, 48000)).toBe(480000)
    expect(audioSampleCountForFrames(1, 30, 48000)).toBe(1600)
    expect(audioSampleCountForFrames(0, 30, 48000)).toBe(0)
    expect(audioSampleCountForFrames(10, 30, 0)).toBe(16000)
    expect(audioSampleCountForFrames(10, 0, 48000)).toBe(16000)
    expect(frameRangeForSeconds(1.01, 3.01, 30)).toEqual({
      startFrame: 30,
      endFrame: 90,
      frameCount: 60,
    })
    expect(frameRangeForSeconds(2, 1, 30)).toEqual({ startFrame: 60, endFrame: 60, frameCount: 0 })
    expect(frameRangeForSeconds(-1, 0.5, 30)).toEqual({
      startFrame: 0,
      endFrame: 15,
      frameCount: 15,
    })
  })

  it('computes sequence end and visual clip edges', () => {
    const clips = [
      { startTime: 2, duration: 1.5 },
      { startTime: 0.5, duration: 2 },
      { startTime: Number.NaN, duration: 3 },
    ]
    expect(maxClipEndSec(clips)).toBe(3.5)
    expect(maxClipEndSec([])).toBe(0)
    expect(visualClipEdgeTimes(clips.slice(0, 2))).toEqual([0.5, 2, 2.5, 3.5])
  })
})

describe('R2-A snapping pure helpers', () => {
  it('builds filtered snap candidates with pixel/second conversion', () => {
    const candidates = buildSnapCandidates({
      includeZero: true,
      clipEdges: [1.5, { timeSec: 2.25, id: 'vc1' }, -1, Number.NaN],
      audioEdges: [0.75],
      midiEdges: [3.5],
      playheadSec: 4,
      markers: [{ timeSec: 5, id: 'm1', label: 'Chorus' }, { timeSec: -2 }],
    })
    expect(candidates).toEqual([
      { timeSec: 0, kind: 'zero' },
      { timeSec: 1.5, kind: 'clip-edge' },
      { timeSec: 2.25, kind: 'clip-edge', id: 'vc1' },
      { timeSec: 0.75, kind: 'audio-edge' },
      { timeSec: 3.5, kind: 'midi-edge' },
      { timeSec: 4, kind: 'playhead' },
      { timeSec: 5, kind: 'marker', id: 'm1', label: 'Chorus' },
    ])
    expect(pixelsToSeconds(DEFAULT_SNAP_THRESHOLD_PX, 100)).toBeCloseTo(0.08, 6)
    expect(pixelsToSeconds(10, 0)).toBe(0)
    expect(secondsToPixels(1.5, 200)).toBe(300)
  })

  it('snaps to candidates within threshold and quantizes result to frame grid', () => {
    const candidates = buildSnapCandidates({
      clipEdges: [{ timeSec: 1, id: 'left' }],
      playheadSec: 2.5,
    })
    const opts = { fps: 30, thresholdPx: 8, pxPerSec: 100 }

    const snapped = snapVisualTime(1.02, candidates, opts)
    expect(snapped).toMatchObject({
      timeSec: 1,
      frame: 30,
      snapped: true,
      lineSec: 1,
      candidate: { timeSec: 1, kind: 'clip-edge', id: 'left' },
    })

    const miss = snapVisualTime(1.2, candidates, opts)
    expect(miss.snapped).toBe(false)
    expect(miss.lineSec).toBeNull()
    expect(miss.frame).toBe(36)
    expect(miss.timeSec).toBeCloseTo(1.2, 6)

    const rawOnly = snapVisualTime(1.02, [], opts)
    expect(rawOnly.frame).toBe(31)
    expect(rawOnly.timeSec).toBeCloseTo(31 / 30, 6)

    // 音频边非整帧：吸附选择后用最近帧输出，候选仍保留原时间
    const audioCandidates = buildSnapCandidates({ audioEdges: [1.01] })
    const audioSnap = snapVisualTime(1.02, audioCandidates, opts)
    expect(audioSnap.snapped).toBe(true)
    expect(audioSnap.candidate?.timeSec).toBe(1.01)
    expect(audioSnap.timeSec).toBe(1)
    expect(audioSnap.frame).toBe(30)
  })

  it('respects kind filters, threshold seconds override and negative clamping', () => {
    const candidates = buildSnapCandidates({
      includeZero: true,
      clipEdges: [1],
      playheadSec: 2,
      audioEdges: [3],
    })
    expect(snapVisualTime(1.05, candidates, { fps: 30, clipEdges: false }).snapped).toBe(false)
    expect(snapVisualTime(1.05, candidates, { fps: 30, playhead: false }).snapped).toBe(true)
    expect(
      snapVisualTime(1.05, candidates, { fps: 30, thresholdSec: 0.01 }).snapped,
    ).toBe(false)
    expect(
      snapVisualTime(2.04, candidates, { fps: 30, thresholdSec: 0.05 }).snapped,
    ).toBe(true)

    const clamped = snapVisualTime(-3, candidates, { fps: 30 })
    expect(clamped.snapped).toBe(true)
    expect(clamped.candidate?.kind).toBe('zero')
    expect(clamped.timeSec).toBe(0)
    expect(clamped.frame).toBe(0)
    const noZero = snapVisualTime(-3, buildSnapCandidates({ clipEdges: [1] }), { fps: 30 })
    expect(noZero.snapped).toBe(false)
    expect(noZero.timeSec).toBe(0)
  })
})
