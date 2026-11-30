import { describe, expect, it } from 'vitest'
import { metronomeClicks, transportPosition } from '../transportMath'

describe('transportPosition', () => {
  it('runs linearly without loop', () => {
    expect(transportPosition(3, 2, null)).toBe(5)
  })

  it('wraps at loop end', () => {
    const loop = { start: 4, end: 8 }
    // 从 0 开始，先播到 8，再回到 4
    expect(transportPosition(6, 0, loop)).toBe(6)
    expect(transportPosition(8, 0, loop)).toBe(4)
    expect(transportPosition(9, 0, loop)).toBe(5)
    expect(transportPosition(12, 0, loop)).toBe(4)
  })

  it('wraps from inside the loop', () => {
    const loop = { start: 4, end: 8 }
    expect(transportPosition(2, 5, loop)).toBe(7)
    expect(transportPosition(3, 5, loop)).toBe(4)
    expect(transportPosition(4, 5, loop)).toBe(5)
  })
})

describe('metronomeClicks', () => {
  it('marks the first beat of each bar strong in 4/4', () => {
    const clicks = metronomeClicks(0, 2.1, 120, '4/4')
    // 120 BPM -> 0.5s/beat -> 0, .5, 1, 1.5, 2
    expect(clicks.map((c) => c.sec)).toEqual([0, 0.5, 1, 1.5, 2])
    expect(clicks.filter((c) => c.strong).map((c) => c.sec)).toEqual([0, 2])
  })

  it('uses eighth-note units and 0/3 accents in 6/8', () => {
    const clicks = metronomeClicks(0, 1.6, 120, '6/8')
    // 0.25s per eighth
    expect(clicks.map((c) => c.sec)).toEqual([0, 0.25, 0.5, 0.75, 1, 1.25, 1.5])
    expect(clicks.filter((c) => c.strong).map((c) => c.sec)).toEqual([0, 0.75, 1.5])
  })

  it('handles a window that starts mid-bar', () => {
    const clicks = metronomeClicks(1.1, 2.0, 120, '4/4')
    expect(clicks.map((c) => c.sec)).toEqual([1.5])
  })

  it('applies a custom per-beat accent pattern', () => {
    const clicks = metronomeClicks(0, 2.1, 120, '4/4', [
      'strong',
      'weak',
      'subdivision',
      'none',
    ])
    expect(clicks.map((c) => c.accent)).toEqual([
      'strong',
      'weak',
      'subdivision',
      'none',
      'strong',
    ])
    expect(clicks.filter((c) => c.strong).map((c) => c.sec)).toEqual([0, 2])
  })
})
