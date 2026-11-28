import { describe, expect, it } from 'vitest'
import { snapTime, type SnapContext } from '../snap'
import type { SnappingState } from '../projectStore'

function ctx(division: SnappingState['gridDivision']): SnapContext {
  return {
    snapping: {
      enabled: true,
      grid: true,
      clipEdges: false,
      playhead: false,
      gridDivision: division,
    },
    pxPerSecond: 100,
    tempo: 120,
    timeSignature: '4/4',
    currentTime: 100,
    otherClipBoundaries: [],
  }
}

describe('snapTime', () => {
  it('snaps to a bar', () => {
    // 120 BPM -> 0.5s/beat -> 2s/bar; 1.97s is 3px from 2s
    expect(snapTime(1.97, ctx('bar'))).toBe(2)
  })

  it('snaps to a beat', () => {
    expect(snapTime(0.48, ctx('beat'))).toBe(0.5)
  })

  it('snaps to a half beat', () => {
    expect(snapTime(0.24, ctx('half'))).toBe(0.25)
  })

  it('snaps to a sixteenth', () => {
    expect(snapTime(0.12, ctx('sixteenth'))).toBe(0.125)
  })

  it('does not snap beyond the threshold', () => {
    expect(snapTime(1.8, ctx('bar'))).toBe(1.8)
  })
})
