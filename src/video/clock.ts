// R2-A：预览播放时钟（有音频时以 AudioContext 为主时钟；无音频时用性能/墙面时钟；rAF 仅驱动求值）。
// 纯逻辑类，不直接依赖 DOM；renderer 注入音频/墙面时间与 rAF 调度器；预览合成器用它决定求值时间。

import { frameOf, secOf } from './timebase'

export interface PreviewLoopRange {
  startSec: number
  endSec: number
}

export interface PreviewClockOptions {
  durationSec: number
  fps: number
  /** 音频主时钟（通常 return audioContext.currentTime - outputLatency），不可用时返回 null */
  getAudioTimeSec?: () => number | null
  /** 无音频时钟源（通常 performance.now()/1000），默认使用 Date.now()/1000 */
  getWallTimeSec?: () => number
  requestFrame?: (callback: (nowMs: number) => void) => number
  cancelFrame?: (handle: number) => void
  onTime?: (timeSec: number) => void
  onStateChange?: (playing: boolean) => void
}

export interface PreviewClock {
  readonly durationSec: number
  readonly fps: number
  getTimeSec: () => number
  isPlaying: () => boolean
  /** 返回本段播放使用的时钟源（audio/wall）便于诊断 */
  getClockSource: () => 'audio' | 'wall'
  play: (fromSec?: number) => void
  pause: () => void
  seek: (timeSec: number) => void
  stepFrames: (deltaFrames: number) => void
  setLoop: (range: PreviewLoopRange | null) => void
  getLoop: () => PreviewLoopRange | null
  /** 序列时长变化时更新（保持当前时间/播放状态，循环范围按新时长夹取） */
  setDuration: (durationSec: number) => void
  dispose: () => void
}

function finiteOr(value: number | undefined | null, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function defaultRequestFrame(callback: (nowMs: number) => void): number {
  if (typeof requestAnimationFrame === 'function') {
    return requestAnimationFrame(callback)
  }
  return setTimeout(() => callback(Date.now()), 16) as unknown as number
}

function defaultCancelFrame(handle: number): void {
  if (typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(handle)
    return
  }
  clearTimeout(handle as unknown as ReturnType<typeof setTimeout>)
}

export class TimelinePreviewClock implements PreviewClock {
  private _durationSec: number
  readonly fps: number
  private readonly getAudioTimeSec?: () => number | null
  private readonly getWallTimeSec: () => number
  private readonly requestFrame: (callback: (nowMs: number) => void) => number
  private readonly cancelFrame: (handle: number) => void
  private readonly onTime?: (timeSec: number) => void
  private readonly onStateChange?: (playing: boolean) => void

  private currentTimeSec = 0
  private playing = false
  private clockSource: 'audio' | 'wall' = 'wall'
  private anchorTimelineSec = 0
  private anchorClockSec = 0
  private frameHandle: number | null = null
  private loopRange: PreviewLoopRange | null = null
  private disposed = false

  constructor(options: PreviewClockOptions) {
    this._durationSec = Math.max(0, finiteOr(options.durationSec, 0))
    this.fps = options.fps > 0 && Number.isFinite(options.fps) ? options.fps : 30
    this.getAudioTimeSec = options.getAudioTimeSec
    this.getWallTimeSec =
      options.getWallTimeSec ??
      (() => (typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000))
    this.requestFrame = options.requestFrame ?? defaultRequestFrame
    this.cancelFrame = options.cancelFrame ?? defaultCancelFrame
    this.onTime = options.onTime
    this.onStateChange = options.onStateChange
  }

  get durationSec(): number {
    return this._durationSec
  }

  getTimeSec(): number {
    if (!this.playing) return this.currentTimeSec
    return this.projectTime(this.rawTime()).time
  }

  isPlaying(): boolean {
    return this.playing
  }

  getClockSource(): 'audio' | 'wall' {
    return this.clockSource
  }

  getLoop(): PreviewLoopRange | null {
    return this.loopRange ? { ...this.loopRange } : null
  }

  private clampTime(timeSec: number): number {
    return clamp(finiteOr(timeSec, 0), 0, this.durationSec)
  }

  private normalizedLoop(): PreviewLoopRange | null {
    if (!this.loopRange) return null
    const startSec = this.clampTime(this.loopRange.startSec)
    const endSec = this.clampTime(this.loopRange.endSec)
    if (!(endSec > startSec + 1e-6)) return null
    return { startSec, endSec }
  }

  private resolveClockSource(): 'audio' | 'wall' {
    if (this.getAudioTimeSec) {
      const audio = this.getAudioTimeSec()
      if (typeof audio === 'number' && Number.isFinite(audio)) return 'audio'
    }
    return 'wall'
  }

  private readClockNow(): number {
    if (this.clockSource === 'audio' && this.getAudioTimeSec) {
      const audio = this.getAudioTimeSec()
      if (typeof audio === 'number' && Number.isFinite(audio)) return audio
    }
    return this.getWallTimeSec()
  }

  private rawTime(): number {
    const elapsed = Math.max(0, this.readClockNow() - this.anchorClockSec)
    return this.anchorTimelineSec + elapsed
  }

  private projectTime(raw: number): { time: number; ended: boolean } {
    const loop = this.normalizedLoop()
    if (loop) {
      if (raw < loop.startSec) return { time: clamp(raw, 0, this.durationSec), ended: false }
      const span = loop.endSec - loop.startSec
      const offset = raw - loop.startSec
      const wrapped = loop.startSec + ((offset % span) + span) % span
      return { time: clamp(wrapped, 0, this.durationSec), ended: false }
    }
    if (raw >= this.durationSec) return { time: this.durationSec, ended: true }
    return { time: Math.max(0, raw), ended: false }
  }

  private anchorAt(timeSec: number): void {
    this.anchorTimelineSec = timeSec
    this.anchorClockSec = this.readClockNow()
  }

  private emitTime(timeSec: number): void {
    this.onTime?.(timeSec)
  }

  private setPlaying(next: boolean): void {
    if (this.playing === next) return
    this.playing = next
    this.onStateChange?.(next)
  }

  private scheduleFrame(): void {
    if (this.frameHandle !== null || this.disposed) return
    this.frameHandle = this.requestFrame(() => {
      this.frameHandle = null
      this.tick()
    })
  }

  private cancelScheduledFrame(): void {
    if (this.frameHandle === null) return
    this.cancelFrame(this.frameHandle)
    this.frameHandle = null
  }

  private tick(): void {
    if (!this.playing || this.disposed) return
    const projected = this.projectTime(this.rawTime())
    this.currentTimeSec = projected.time
    this.emitTime(projected.time)
    if (projected.ended) {
      this.cancelScheduledFrame()
      this.setPlaying(false)
      return
    }
    this.scheduleFrame()
  }

  play(fromSec?: number): void {
    if (this.disposed) return
    if (this.durationSec <= 0) {
      this.currentTimeSec = 0
      this.emitTime(0)
      return
    }
    if (this.playing && fromSec === undefined) return
    if (typeof fromSec === 'number' && Number.isFinite(fromSec)) {
      this.currentTimeSec = this.clampTime(fromSec)
    } else if (!this.playing) {
      const loop = this.normalizedLoop()
      if (this.currentTimeSec >= this.durationSec && !loop) this.currentTimeSec = 0
    }
    if (!this.playing) {
      this.clockSource = this.resolveClockSource()
      this.anchorAt(this.currentTimeSec)
      this.setPlaying(true)
    } else {
      this.anchorAt(this.currentTimeSec)
    }
    this.emitTime(this.currentTimeSec)
    if (this.playing) this.scheduleFrame()
  }

  pause(): void {
    if (!this.playing) {
      this.cancelScheduledFrame()
      return
    }
    const time = this.projectTime(this.rawTime()).time
    this.currentTimeSec = time
    this.cancelScheduledFrame()
    this.setPlaying(false)
  }

  seek(timeSec: number): void {
    if (this.disposed) return
    const next = this.clampTime(timeSec)
    this.currentTimeSec = next
    if (this.playing) this.anchorAt(next)
    this.emitTime(next)
  }

  stepFrames(deltaFrames: number): void {
    if (this.disposed) return
    if (this.playing) this.pause()
    const delta = Number.isFinite(deltaFrames) ? Math.round(deltaFrames) : 0
    const maxFrame = Math.max(0, Math.ceil(this.durationSec * this.fps - 1e-9) - 1)
    const currentFrame = clamp(frameOf(this.currentTimeSec, this.fps), 0, maxFrame)
    const nextFrame = clamp(currentFrame + delta, 0, maxFrame)
    const nextTime = this.durationSec > 0 ? Math.min(this.durationSec, secOf(nextFrame, this.fps)) : 0
    this.currentTimeSec = nextTime
    if (this.playing) this.anchorAt(nextTime)
    this.emitTime(nextTime)
  }

  setLoop(range: PreviewLoopRange | null): void {
    const current = this.playing ? this.getTimeSec() : this.currentTimeSec
    if (
      range &&
      Number.isFinite(range.startSec) &&
      Number.isFinite(range.endSec) &&
      range.endSec > range.startSec + 1e-6
    ) {
      this.loopRange = {
        startSec: this.clampTime(range.startSec),
        endSec: this.clampTime(range.endSec),
      }
      if (!this.normalizedLoop()) this.loopRange = null
    } else {
      this.loopRange = null
    }
    if (this.playing) {
      this.currentTimeSec = current
      this.anchorAt(current)
    }
  }

  setDuration(durationSec: number): void {
    if (this.disposed) return
    const next = Math.max(0, finiteOr(durationSec, 0))
    if (Math.abs(next - this._durationSec) < 1e-9) return
    const now = this.playing ? this.getTimeSec() : this.currentTimeSec
    this._durationSec = next
    this.currentTimeSec = this.clampTime(now)
    if (this.loopRange) {
      const startSec = this.clampTime(this.loopRange.startSec)
      const endSec = this.clampTime(this.loopRange.endSec)
      this.loopRange = endSec > startSec + 1e-6 ? { startSec, endSec } : null
    }
    if (this.playing) {
      if (next <= 0) {
        this.cancelScheduledFrame()
        this.currentTimeSec = 0
        this.setPlaying(false)
        return
      }
      this.anchorAt(this.currentTimeSec)
    }
    this.emitTime(this.currentTimeSec)
  }

  dispose(): void {
    if (this.disposed) return
    this.cancelScheduledFrame()
    const wasPlaying = this.playing
    this.playing = false
    if (wasPlaying) this.onStateChange?.(false)
    this.disposed = true
  }
}

export function createPreviewClock(options: PreviewClockOptions): PreviewClock {
  return new TimelinePreviewClock(options)
}
