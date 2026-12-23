import { describe, expect, it, vi } from 'vitest'
import { createPreviewClock } from '../clock'

function createHarness() {
  let wall = 100
  let audio: number | null = null
  let nextId = 1
  let pending: { id: number; cb: (nowMs: number) => void } | null = null
  const times: number[] = []
  const states: boolean[] = []
  const requestFrame = vi.fn((cb: (nowMs: number) => void) => {
    const id = nextId++
    pending = { id, cb }
    return id
  })
  const cancelFrame = vi.fn((id: number) => {
    if (pending?.id === id) pending = null
  })
  const clock = createPreviewClock({
    durationSec: 4,
    fps: 30,
    getAudioTimeSec: () => audio,
    getWallTimeSec: () => wall,
    requestFrame,
    cancelFrame,
    onTime: (time) => times.push(time),
    onStateChange: (playing) => states.push(playing),
  })
  const tick = () => {
    if (!pending) throw new Error('no animation frame scheduled')
    const current = pending
    pending = null
    current.cb(current.id)
  }
  return {
    clock,
    times,
    states,
    requestFrame,
    cancelFrame,
    tick,
    setWall: (value: number) => {
      wall = value
    },
    setAudio: (value: number | null) => {
      audio = value
    },
    hasPending: () => pending !== null,
    pendingId: () => pending?.id ?? null,
  }
}

describe('R2-A preview clock (audio master / wall fallback)', () => {
  it('tracks AudioContext master clock, pauses/seek/replays and stops exactly at duration', () => {
    const h = createHarness()
    h.setAudio(10)
    h.clock.play(1)
    expect(h.clock.isPlaying()).toBe(true)
    expect(h.clock.getClockSource()).toBe('audio')
    expect(h.states).toEqual([true])
    expect(h.times).toEqual([1])
    expect(h.requestFrame).toHaveBeenCalledTimes(1)
    expect(h.hasPending()).toBe(true)

    h.setAudio(10.5)
    h.tick()
    expect(h.times[h.times.length - 1]).toBeCloseTo(1.5, 6)
    expect(h.clock.getTimeSec()).toBeCloseTo(1.5, 6)
    expect(h.requestFrame).toHaveBeenCalledTimes(2)

    h.setAudio(11.2)
    h.clock.pause()
    expect(h.clock.isPlaying()).toBe(false)
    expect(h.clock.getTimeSec()).toBeCloseTo(2.2, 6)
    expect(h.states).toEqual([true, false])
    expect(h.cancelFrame).toHaveBeenCalledTimes(1)
    expect(h.hasPending()).toBe(false)

    h.clock.seek(3)
    expect(h.clock.getTimeSec()).toBe(3)
    expect(h.times[h.times.length - 1]).toBe(3)
    h.clock.play()
    expect(h.clock.isPlaying()).toBe(true)
    expect(h.clock.getClockSource()).toBe('audio')
    h.setAudio(11.7)
    h.tick()
    expect(h.clock.getTimeSec()).toBeCloseTo(3.5, 6)

    // 到达总时长：钳制到 4，停止并回调状态；不再请求下一帧
    h.setAudio(12.5)
    h.tick()
    expect(h.clock.getTimeSec()).toBe(4)
    expect(h.clock.isPlaying()).toBe(false)
    expect(h.states).toEqual([true, false, true, false])
    expect(h.times[h.times.length - 1]).toBe(4)
    expect(h.hasPending()).toBe(false)

    // 结束后再次 play 从头开始
    h.clock.play()
    expect(h.clock.getTimeSec()).toBe(0)
    expect(h.clock.isPlaying()).toBe(true)
  })

  it('falls back to wall clock when audio clock is unavailable and keeps time on pause', () => {
    const h = createHarness()
    h.clock.play(0.5)
    expect(h.clock.getClockSource()).toBe('wall')
    h.setWall(101.25)
    h.tick()
    expect(h.clock.getTimeSec()).toBeCloseTo(1.75, 6)
    expect(h.times[h.times.length - 1]).toBeCloseTo(1.75, 6)

    h.clock.pause()
    expect(h.clock.getTimeSec()).toBeCloseTo(1.75, 6)
    h.setWall(105)
    expect(h.clock.getTimeSec()).toBeCloseTo(1.75, 6)
    h.clock.seek(-2)
    expect(h.clock.getTimeSec()).toBe(0)
    h.clock.seek(999)
    expect(h.clock.getTimeSec()).toBe(4)
    // 正在播放时 seek 重新锚定
    h.clock.play(1)
    h.setWall(106)
    h.clock.seek(2.5)
    h.setWall(106.5)
    h.tick()
    expect(h.clock.getTimeSec()).toBeCloseTo(3, 6)
  })

  it('steps frames while pausing playback and clamps to the last frame grid', () => {
    const h = createHarness()
    h.clock.stepFrames(1)
    expect(h.clock.getTimeSec()).toBeCloseTo(1 / 30, 6)
    h.clock.stepFrames(2)
    expect(h.clock.getTimeSec()).toBeCloseTo(3 / 30, 6)
    h.clock.stepFrames(-10)
    expect(h.clock.getTimeSec()).toBe(0)

    h.clock.seek(4)
    h.clock.stepFrames(1)
    expect(h.clock.getTimeSec()).toBeCloseTo(119 / 30, 6) // 最后一帧（不含结束边界）
    h.clock.stepFrames(-1)
    expect(h.clock.getTimeSec()).toBeCloseTo(118 / 30, 6)

    // 播放中逐帧：先暂停取当前时间再走一帧
    h.setAudio(10)
    h.clock.seek(0)
    h.clock.play(0)
    h.setAudio(11.2)
    h.clock.stepFrames(1)
    expect(h.clock.isPlaying()).toBe(false)
    expect(h.clock.getTimeSec()).toBeCloseTo(37 / 30, 6)
    expect(h.states[h.states.length - 1]).toBe(false)
  })

  it('supports a loop range, re-anchors on setLoop/clear and ignores invalid ranges', () => {
    const h = createHarness()
    h.clock.setLoop({ startSec: 1, endSec: 2 })
    expect(h.clock.getLoop()).toEqual({ startSec: 1, endSec: 2 })
    h.clock.setLoop({ startSec: 2, endSec: 2 })
    expect(h.clock.getLoop()).toBeNull()
    h.clock.setLoop({ startSec: -5, endSec: 99 })
    expect(h.clock.getLoop()).toEqual({ startSec: 0, endSec: 4 })
    h.clock.setLoop({ startSec: 1, endSec: 2 })

    h.clock.play(0.5)
    h.setWall(100.7)
    h.tick()
    expect(h.clock.getTimeSec()).toBeCloseTo(1.2, 6)
    h.setWall(101.3)
    h.tick()
    expect(h.clock.getTimeSec()).toBeCloseTo(1.8, 6)
    h.setWall(101.8)
    h.tick()
    expect(h.clock.getTimeSec()).toBeCloseTo(1.3, 6)
    expect(h.clock.isPlaying()).toBe(true)

    // 清除循环后从当前时间继续，超过总时长仍会结束
    h.clock.setLoop(null)
    h.setWall(106.8)
    h.tick()
    expect(h.clock.getTimeSec()).toBe(4)
    expect(h.clock.isPlaying()).toBe(false)
  })

  it('updates duration while preserving/clamping time, loop range and play state', () => {
    const h = createHarness()
    h.clock.play(0)
    h.setWall(102)
    h.clock.setDuration(1.5)
    expect(h.clock.durationSec).toBe(1.5)
    expect(h.clock.getTimeSec()).toBe(1.5)
    expect(h.clock.isPlaying()).toBe(true)
    h.tick()
    expect(h.clock.getTimeSec()).toBe(1.5)
    expect(h.clock.isPlaying()).toBe(false)

    h.clock.seek(4)
    expect(h.clock.getTimeSec()).toBe(1.5)
    h.clock.setDuration(5)
    expect(h.clock.getTimeSec()).toBe(1.5)
    h.clock.setLoop({ startSec: 1, endSec: 4 })
    h.clock.setDuration(2)
    expect(h.clock.getLoop()).toEqual({ startSec: 1, endSec: 2 })
    h.clock.setDuration(0.5)
    expect(h.clock.getLoop()).toBeNull()
    expect(h.clock.getTimeSec()).toBe(0.5)
    h.clock.setDuration(0)
    expect(h.clock.getTimeSec()).toBe(0)
  })

  it('disposes without callbacks or scheduling and handles zero-duration timelines safely', () => {
    const h = createHarness()
    h.clock.play(0)
    expect(h.hasPending()).toBe(true)
    h.clock.dispose()
    expect(h.clock.isPlaying()).toBe(false)
    expect(h.hasPending()).toBe(false)
    expect(h.cancelFrame).toHaveBeenCalled()
    h.clock.play(1)
    expect(h.clock.isPlaying()).toBe(false)
    expect(h.requestFrame).toHaveBeenCalledTimes(1)

    const empty = createHarness()
    // 通过 0 时长选项验证：新 clock 不会安排帧
    const zero = createPreviewClock({ durationSec: 0, fps: 30, requestFrame: empty.requestFrame })
    zero.play()
    expect(zero.isPlaying()).toBe(false)
    expect(empty.requestFrame).not.toHaveBeenCalled()
  })
})
