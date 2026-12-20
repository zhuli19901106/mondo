import { describe, expect, it } from 'vitest'
import {
  computeArrangeWheel,
  TRACK_HEIGHT_ORDER,
  TRACK_HEIGHT_WHEEL_THRESHOLD,
  type ArrangeWheelInput,
} from '../arrangeNavigation'

const base: ArrangeWheelInput = {
  zone: 'lanes',
  deltaX: 0,
  deltaY: 0,
  ctrlKey: false,
  shiftKey: false,
  pxPerSecond: 100,
  scrollLeft: 400,
  scrollTop: 100,
  maxScrollTop: 500,
  clientX: 300,
  rectLeft: 100,
  rectWidth: 800,
  trackHeight: 'M',
  trackHeightAccum: 0,
}

describe('ArrangeView trackpad/wheel navigation', () => {
  it('two-finger swipe pans horizontally and vertically without zooming', () => {
    const r = computeArrangeWheel({ ...base, deltaX: 45, deltaY: -30 })
    expect(r.preventDefault).toBe(true)
    expect(r.action).toEqual({ kind: 'pan', scrollLeft: 445, scrollTop: 70 })
  })

  it('clamps vertical pan within scroll bounds and supports Shift+wheel horizontal', () => {
    const clamped = computeArrangeWheel({ ...base, deltaY: 9999 })
    expect(clamped.action).toEqual({ kind: 'pan', scrollLeft: 400, scrollTop: 500 })
    const shifted = computeArrangeWheel({ ...base, deltaY: 60, deltaX: 0, shiftKey: true })
    expect(shifted.action).toEqual({ kind: 'pan', scrollLeft: 460, scrollTop: 100 })
  })

  it('pinch (ctrl+wheel) zooms timeline anchored under pointer', () => {
    const r = computeArrangeWheel({ ...base, ctrlKey: true, deltaY: -50 })
    expect(r.preventDefault).toBe(true)
    expect(r.action.kind).toBe('zoom')
    if (r.action.kind !== 'zoom') return
    expect(r.action.pxPerSecond).toBeGreaterThan(base.pxPerSecond)
    // 指针处时间 (scrollLeft + localX) / pps 在缩放后保持
    const localX = base.clientX - base.rectLeft
    const before = (base.scrollLeft + localX) / base.pxPerSecond
    const after = (r.action.scrollLeft + localX) / r.action.pxPerSecond
    expect(after).toBeCloseTo(before, 6)
  })

  it('pinch zoom is clamped to allowed time scale', () => {
    const huge = computeArrangeWheel({ ...base, ctrlKey: true, deltaY: -10000 })
    expect(huge.action).toMatchObject({ kind: 'zoom', pxPerSecond: 140 })
    const tiny = computeArrangeWheel({ ...base, ctrlKey: true, deltaY: 10000 })
    expect(tiny.action).toMatchObject({ kind: 'zoom', pxPerSecond: 70 })
  })

  it('left track panel swipe adjusts track height with accumulation threshold', () => {
    const small = computeArrangeWheel({
      ...base,
      zone: 'trackList',
      deltaY: TRACK_HEIGHT_WHEEL_THRESHOLD / 2,
    })
    expect(small.action).toEqual({ kind: 'none' })
    const down = computeArrangeWheel({
      ...base,
      zone: 'trackList',
      deltaY: TRACK_HEIGHT_WHEEL_THRESHOLD / 2,
      trackHeightAccum: small.trackHeightAccum,
    })
    expect(down.action).toEqual({ kind: 'trackHeight', trackHeight: 'S' })
    expect(down.trackHeightAccum).toBe(0)
    const up = computeArrangeWheel({
      ...base,
      zone: 'trackList',
      deltaY: -TRACK_HEIGHT_WHEEL_THRESHOLD,
      trackHeight: 'S',
    })
    expect(up.action).toEqual({ kind: 'trackHeight', trackHeight: 'M' })
    expect(TRACK_HEIGHT_ORDER).toEqual(['S', 'M', 'L'])
  })

  it('left track panel clamps at smallest/largest track height', () => {
    const min = computeArrangeWheel({
      ...base,
      zone: 'trackList',
      deltaY: 100,
      trackHeight: 'S',
    })
    expect(min.action).toEqual({ kind: 'none' })
    const max = computeArrangeWheel({
      ...base,
      zone: 'trackList',
      deltaY: -100,
      trackHeight: 'L',
    })
    expect(max.action).toEqual({ kind: 'none' })
  })
})
