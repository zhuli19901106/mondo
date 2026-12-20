// 演奏台 B4-3 外部 MIDI Clock 同步追踪器（纯 TS，可注入时钟，无 Web MIDI 依赖）：
// 接收 24 PPQN Clock 与 Start / Continue / Stop 实时消息，估计外部 BPM、运行状态与拍位置；
// 是否驱动工程传输由 UI 手动开关决定，不自动改写工程 BPM/tempo（需显式按钮确认）。

import type { MidiClockMessage } from './midiMessages'

export const MIDI_CLOCK_PULSES_PER_BEAT = 24
export const MIDI_CLOCK_TIMEOUT_SEC = 0.6
export const MIDI_CLOCK_BPM_MIN = 20
export const MIDI_CLOCK_BPM_MAX = 300
const MAX_CLOCK_INTERVAL_SEC = 0.5
const MIN_CLOCK_INTERVAL_SEC = 0.0005
const MAX_INTERVAL_SAMPLES = 24

export type MidiClockTransportState = 'idle' | 'running' | 'stopped'

export interface MidiClockSnapshot {
  enabled: boolean
  receiving: boolean
  bpm: number | null
  transportState: MidiClockTransportState
  /** 自上次启用/Start 起收到的 Clock 脉冲总数 */
  pulseCount: number
  /** 运行状态（running/stopped）下累计的脉冲数（Continue 保留） */
  runningPulses: number
  /** 拍位置（runningPulses / 24；Continue 保留） */
  beatPosition: number
  /** 用于 BPM 中位数估计的有效间隔样本数 */
  bpmSampleCount: number
  /** 启用后收到的实时消息总数（含 Start/Continue/Stop） */
  messageCount: number
  lastMessage: MidiClockMessage | null
  lastClockAt: number | null
  lastMessageAt: number | null
}

function defaultClock(): number {
  return typeof performance !== 'undefined' ? performance.now() / 1000 : Date.now() / 1000
}

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[mid]!
  return (sorted[mid - 1]! + sorted[mid]!) / 2
}

export class MidiClockTracker {
  private clock: () => number
  private enabled = false
  private transportState: MidiClockTransportState = 'idle'
  private intervals: number[] = []
  private lastClockAt: number | null = null
  private lastMessageAt: number | null = null
  private lastMessage: MidiClockMessage | null = null
  private pulseCount = 0
  private runningPulses = 0
  private messageCount = 0
  private listeners = new Set<() => void>()

  constructor(clock: () => number = defaultClock) {
    this.clock = clock
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        listener()
      } catch {
        /* ignore */
      }
    }
  }

  isEnabled(): boolean {
    return this.enabled
  }

  setEnabled(enabled: boolean): void {
    const next = Boolean(enabled)
    if (next === this.enabled) return
    this.enabled = next
    this.clearMeasurements()
    this.emit()
  }

  reset(): void {
    this.enabled = false
    this.clearMeasurements()
    this.emit()
  }

  /** 仅清空测量/传输状态，保留 enabled 开关。 */
  clearMeasurements(): void {
    this.transportState = 'idle'
    this.intervals = []
    this.lastClockAt = null
    this.lastMessageAt = null
    this.lastMessage = null
    this.pulseCount = 0
    this.runningPulses = 0
    this.messageCount = 0
  }

  handleMessage(message: MidiClockMessage, nowSec?: number): MidiClockSnapshot {
    const now = Number.isFinite(nowSec) ? nowSec! : this.clock()
    if (!this.enabled) return this.getSnapshot(now)
    this.messageCount += 1
    this.lastMessageAt = now
    this.lastMessage = message
    switch (message) {
      case 'clock': {
        if (this.lastClockAt !== null) {
          const gap = now - this.lastClockAt
          if (gap > MAX_CLOCK_INTERVAL_SEC) {
            this.intervals = []
          } else if (gap >= MIN_CLOCK_INTERVAL_SEC) {
            this.intervals.push(gap)
            if (this.intervals.length > MAX_INTERVAL_SAMPLES) {
              this.intervals.splice(0, this.intervals.length - MAX_INTERVAL_SAMPLES)
            }
          }
        }
        this.lastClockAt = now
        this.pulseCount += 1
        if (this.transportState === 'running') {
          this.runningPulses += 1
        }
        break
      }
      case 'start': {
        this.transportState = 'running'
        this.pulseCount = 0
        this.runningPulses = 0
        this.intervals = []
        this.lastClockAt = null
        break
      }
      case 'continue': {
        this.transportState = 'running'
        this.intervals = []
        this.lastClockAt = null
        break
      }
      case 'stop': {
        this.transportState = 'stopped'
        break
      }
    }
    this.emit()
    return this.getSnapshot(now)
  }

  getSnapshot(nowSec?: number): MidiClockSnapshot {
    const now = Number.isFinite(nowSec) ? nowSec! : this.clock()
    const receiving =
      this.enabled &&
      this.lastClockAt !== null &&
      now - this.lastClockAt <= MIDI_CLOCK_TIMEOUT_SEC
    const med = median(this.intervals)
    let bpm: number | null = null
    if (med !== null && med > 0 && this.intervals.length >= 2) {
      const raw = 60 / (med * MIDI_CLOCK_PULSES_PER_BEAT)
      bpm =
        Math.round(
          Math.max(MIDI_CLOCK_BPM_MIN, Math.min(MIDI_CLOCK_BPM_MAX, raw)) * 10,
        ) / 10
    }
    return {
      enabled: this.enabled,
      receiving,
      bpm,
      transportState: this.transportState,
      pulseCount: this.pulseCount,
      runningPulses: this.runningPulses,
      beatPosition: this.runningPulses / MIDI_CLOCK_PULSES_PER_BEAT,
      bpmSampleCount: this.intervals.length,
      messageCount: this.messageCount,
      lastMessage: this.lastMessage,
      lastClockAt: this.lastClockAt,
      lastMessageAt: this.lastMessageAt,
    }
  }
}
