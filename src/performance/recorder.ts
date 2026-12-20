// 演奏台 Take 录制器（B1）：把路由后的实际发声事件按统一时钟归一化为 PerformanceTake。
// 不写工程，不依赖 React/AudioContext；通过注入时钟便于单测，并支持循环单遍固定时长。

import { genId, type TimeSignature } from '../audio/Clip'
import {
  createPerformanceEvent,
  type InstrumentPreset,
  type PerformanceEvent,
  type PerformanceTake,
  type PerformanceTakeLoopOverdub,
  type RoutedNoteOff,
  type RoutedNoteOn,
  type RoutedOneShot,
  type RoutedPerformanceSink,
} from './events'

export interface TakeRecorderStartOptions {
  targetTrackId: string
  preset: InstrumentPreset
  tempo: number
  timeSig: TimeSignature
  /** 工程时间线上的录制起点（秒） */
  startTime: number
  createdAtSec?: number
  id?: string
  /** B4 循环叠录：单遍循环长度（秒）；设置后 stop/peek 返回 loopOverdub 元数据，事件保持绝对时间 */
  overdubLoopLengthSec?: number
}

const MAX_OVERDUB_PASSES = 64

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.max(min, Math.min(max, value))
}

/**
 * 录制器状态机：
 * - start(options, anchorClock) 开始捕获事件；时钟单位为秒（默认 performance.now()/1000）。
 * - 事件时间戳 = max(0, clock() - anchorClock)。
 * - stop(durationSec?) 返回 PerformanceTake；传固定时长时（循环单遍）事件时间戳会夹到该时长内。
 */
export class PerformanceTakeRecorder implements RoutedPerformanceSink {
  private clock: () => number
  private recording = false
  private anchor = 0
  private options: TakeRecorderStartOptions | null = null
  private events: PerformanceEvent[] = []
  private oneShotSeq = 0
  private overdubLoopLengthSec: number | null = null

  constructor(clock: () => number = () => performance.now() / 1000) {
    this.clock = clock
  }

  get isRecording(): boolean {
    return this.recording
  }

  start(options: TakeRecorderStartOptions, anchorClock = this.clock()): void {
    this.options = {
      ...options,
      tempo: Math.max(20, Math.min(300, Number.isFinite(options.tempo) ? options.tempo : 120)),
      startTime: Math.max(0, Number.isFinite(options.startTime) ? options.startTime : 0),
    }
    const loopLength = options.overdubLoopLengthSec
    this.overdubLoopLengthSec =
      typeof loopLength === 'number' && Number.isFinite(loopLength) && loopLength > 0
        ? Math.max(0.05, Math.min(600, loopLength))
        : null
    this.anchor = anchorClock
    this.events = []
    this.oneShotSeq = 0
    this.recording = true
  }

  getElapsedSec(): number {
    if (!this.recording) return 0
    return Math.max(0, this.clock() - this.anchor)
  }

  private eventTime(): number {
    return Math.max(0, this.clock() - this.anchor)
  }

  noteOn(event: RoutedNoteOn): void {
    if (!this.recording) return
    const t = this.eventTime()
    this.events.push(
      createPerformanceEvent({
        tSec: t,
        source: event.source,
        kind: 'noteOn',
        pitch: Math.round(clamp(event.pitch, 0, 127)),
        velocity: Math.round(clamp(event.velocity, 1, 127)),
        pointerId: event.pointerId,
      }),
    )
  }

  noteOff(event: RoutedNoteOff): void {
    if (!this.recording) return
    const t = this.eventTime()
    this.events.push(
      createPerformanceEvent({
        tSec: t,
        source: event.source,
        kind: 'noteOff',
        pitch: Math.round(clamp(event.pitch, 0, 127)),
        pointerId: event.pointerId,
      }),
    )
  }

  oneShot(event: RoutedOneShot): void {
    if (!this.recording) return
    const t = this.eventTime()
    const durationSec = Math.max(0.02, Math.min(1.5, event.durationSec || 0.08))
    const pitch = Math.round(clamp(event.pitch, 0, 127))
    const velocity = Math.round(clamp(event.velocity, 1, 127))
    // 每次单次触发用独立 pointerId，与同时按住的手动音符互不干扰
    const pointerId = event.pointerId ?? `oneshot:${++this.oneShotSeq}:${pitch}`
    this.events.push(
      createPerformanceEvent({
        tSec: t,
        source: event.source,
        kind: 'noteOn',
        pitch,
        velocity,
        pointerId,
      }),
    )
    this.events.push(
      createPerformanceEvent({
        tSec: t + durationSec,
        source: event.source,
        kind: 'noteOff',
        pitch,
        pointerId,
      }),
    )
  }

  sustain(down: boolean): void {
    if (!this.recording) return
    this.events.push(
      createPerformanceEvent({
        tSec: this.eventTime(),
        source: 'step',
        kind: 'sustain',
        value: down ? 127 : 0,
      }),
    )
  }

  /** 只读快照当前录制中的 Take（不停止录制）；供 B4 循环叠录监听已录层使用。 */
  peek(): PerformanceTake | null {
    if (!this.recording || !this.options) return null
    return this.buildTake(this.getElapsedSec(), false)
  }

  private buildTake(durationInput: number, fixed: boolean): PerformanceTake | null {
    if (!this.options) return null
    const duration = Math.max(0, durationInput)
    const options = this.options
    const events = fixed
      ? this.events.map((event) => ({
          ...event,
          tSec: clamp(event.tSec, 0, duration),
        }))
      : this.events.map((event) => ({ ...event, tSec: Math.max(0, event.tSec) }))
    const loopOverdub: PerformanceTakeLoopOverdub | undefined =
      this.overdubLoopLengthSec !== null
        ? {
            loopLengthSec: this.overdubLoopLengthSec,
            passCount: Math.max(
              1,
              Math.min(
                MAX_OVERDUB_PASSES,
                Math.ceil(duration / this.overdubLoopLengthSec - 1e-9),
              ),
            ),
          }
        : undefined
    const take: PerformanceTake = {
      id: options.id ?? genId('take'),
      targetTrackId: options.targetTrackId,
      preset: { ...options.preset },
      events,
      tempo: options.tempo,
      timeSig: options.timeSig,
      startTime: options.startTime,
      createdAtSec: options.createdAtSec ?? Math.floor(Date.now() / 1000),
      durationSec: duration,
      ...(loopOverdub ? { loopOverdub } : {}),
    }
    return take
  }

  stop(durationSec?: number): PerformanceTake | null {
    if (!this.recording || !this.options) return null
    const elapsed = this.getElapsedSec()
    const fixed = typeof durationSec === 'number' && Number.isFinite(durationSec)
    const duration = Math.max(0, fixed ? durationSec! : elapsed)
    const take = this.buildTake(duration, fixed)
    this.recording = false
    this.options = null
    this.events = []
    this.overdubLoopLengthSec = null
    return take
  }

  cancel(): void {
    this.recording = false
    this.options = null
    this.events = []
    this.oneShotSeq = 0
    this.overdubLoopLengthSec = null
  }
}
