import { afterEach, describe, expect, it } from 'vitest'
import { arrangeScrollStore } from '../arrangeScrollStore'

afterEach(() => {
  arrangeScrollStore.reset()
})

const initial = { left: 0, top: 0, width: 0, height: 0, pxPerSecond: 100 }

describe('R0-AB arrangeScrollStore', () => {
  it('clamps scroll offsets and only notifies on real changes', () => {
    let notifications = 0
    let last = arrangeScrollStore.getSnapshot()
    const unsubscribe = arrangeScrollStore.subscribe(() => {
      notifications += 1
      last = arrangeScrollStore.getSnapshot()
    })

    arrangeScrollStore.set(-10, -20)
    expect(last).toEqual(initial)
    expect(notifications).toBe(0)

    arrangeScrollStore.set(320, 48)
    expect(last).toEqual({ ...initial, left: 320, top: 48 })
    expect(notifications).toBe(1)

    arrangeScrollStore.set(320, 48)
    expect(notifications).toBe(1)

    arrangeScrollStore.set(480, 0)
    expect(last).toEqual({ ...initial, left: 480, top: 0 })
    expect(notifications).toBe(2)

    unsubscribe()
    arrangeScrollStore.set(10, 10)
    expect(notifications).toBe(2)
  })

  it('tracks viewport size and scale, reset returns to origin once', () => {
    let notifications = 0
    const unsubscribe = arrangeScrollStore.subscribe(() => {
      notifications += 1
    })
    arrangeScrollStore.set(120, 80)
    arrangeScrollStore.setViewport(-5, 640)
    expect(arrangeScrollStore.getSnapshot()).toEqual({
      ...initial,
      left: 120,
      top: 80,
      height: 640,
    })
    expect(notifications).toBe(2)
    arrangeScrollStore.setViewport(0, 640)
    expect(notifications).toBe(2)
    arrangeScrollStore.setViewport(1024, 640)
    expect(arrangeScrollStore.getSnapshot()).toEqual({
      left: 120,
      top: 80,
      width: 1024,
      height: 640,
      pxPerSecond: 100,
    })
    expect(notifications).toBe(3)
    arrangeScrollStore.setScale(5)
    expect(arrangeScrollStore.getSnapshot().pxPerSecond).toBe(20)
    expect(notifications).toBe(4)
    arrangeScrollStore.setScale(320)
    expect(arrangeScrollStore.getSnapshot().pxPerSecond).toBe(320)
    expect(notifications).toBe(5)
    arrangeScrollStore.setScale(320)
    expect(notifications).toBe(5)
    arrangeScrollStore.setScale(2000)
    expect(arrangeScrollStore.getSnapshot().pxPerSecond).toBe(800)
    expect(notifications).toBe(6)
    arrangeScrollStore.reset()
    expect(arrangeScrollStore.getSnapshot()).toEqual(initial)
    expect(notifications).toBe(7)
    arrangeScrollStore.reset()
    expect(notifications).toBe(7)
    unsubscribe()
  })
})
