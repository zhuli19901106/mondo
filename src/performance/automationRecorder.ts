// 演奏台 B4-2 自动化录制器（纯 TS，可注入时钟，不依赖 AudioContext）：
// 记录 CC7 音量 / CC10 声像（或界面滑杆走的同一路由）归一化事件，按 20ms 最小间隔降采样，
// 停止时生成内存 AutomationTake 草稿（lanes 点为工程时间线秒），供 AutomationDialog 预览/编辑/忽略/接受。
// CC1/其他 CC/弯音/触后等不支持事件只计数，不写入草稿；接受前不修改工程。

import {
  genId,
  type TimeSignature,
  type TrackAutomationLane,
  type TrackAutomationParameter,
  type TrackAutomationPoint,
} from '../audio/Clip'
import {
  automationValueToMidiCc,
  mapMidiCcToAutomation,
  TRACK_AUTOMATION_PARAMETERS,
} from '../audio/automation'
import type {
  InstrumentPreset,
  PerformanceSource,
  RoutedAutomationEvent,
  RoutedAutomationSink,
} from './events'

/** CC 高频消息降采样：同一参数 20ms 内只保留最新值（并更新其时间） */
export const AUTOMATION_MIN_POINT_INTERVAL_SEC = 0.02

export interface AutomationRecorderStartOptions {
  targetTrackId: string
  preset: InstrumentPreset
  tempo: number
  timeSig: TimeSignature
  /** 工程时间线上的录制起点（秒） */
  startTime: number
  createdAtSec?: number
  id?: string
}

export interface PerformanceAutomationTake {
  id: string
  targetTrackId: string
  preset: InstrumentPreset
  startTime: number
  durationSec: number
  tempo: number
  timeSig: TimeSignature
  /** 点时间为工程时间线秒（= startTime + 相对录制时间） */
  lanes: TrackAutomationLane[]
  pointCount: number
  /** 收到的事件总数（含被 20ms 降采样合并的） */
  eventCount: number
  /** 不支持事件（CC1/其他 CC/弯音/触后等）计数 */
  ignoredCount: number
  createdAtSec: number
}

export function countAutomationLanePoints(lanes: TrackAutomationLane[]): number {
  return lanes.reduce((sum, lane) => sum + lane.points.length, 0)
}

interface RecordedAutomationPoint {
  parameter: TrackAutomationParameter
  tSec: number
  value: number
}

export function buildAutomationLanesFromEvents(
  events: Array<{ parameter: TrackAutomationParameter; tSec: number; value: number }>,
  startTime: number,
  minIntervalSec = AUTOMATION_MIN_POINT_INTERVAL_SEC,
): TrackAutomationLane[] {
  const sorted = events
    .filter(
      (event) =>
        event &&
        (event.parameter === 'volume' || event.parameter === 'pan') &&
        Number.isFinite(event.tSec) &&
        Number.isFinite(event.value),
    )
    .map((event) => ({
      parameter: event.parameter,
      tSec: Math.max(0, event.tSec),
      value: Math.max(0, Math.min(1, event.value)),
    }))
    .sort((a, b) => a.tSec - b.tSec)
  const lanes: TrackAutomationLane[] = []
  const interval = Math.max(0, Number.isFinite(minIntervalSec) ? minIntervalSec : 0)
  for (const parameter of TRACK_AUTOMATION_PARAMETERS) {
    const list = sorted.filter((event) => event.parameter === parameter)
    if (list.length === 0) continue
    const points: TrackAutomationPoint[] = []
    for (const event of list) {
      const last = points[points.length - 1]
      const absTime = startTime + event.tSec
      if (last && absTime - last.timeSec < interval - 1e-9) {
        // 20ms 内合并：保留最新值，并把时间推进到最新事件（避免丢失滑杆/CC 的最后位置）
        last.timeSec = Math.round(absTime * 1000) / 1000
        last.value = event.value
      } else {
        points.push({
          timeSec: Math.round(absTime * 1000) / 1000,
          value: event.value,
        })
      }
    }
    if (points.length > 0) lanes.push({ parameter, points })
  }
  return lanes
}

/** 录制器：既可直接收控制器事件，也可作为 RoutedAutomationSink 接收路由 CC 事件。 */
export class PerformanceAutomationRecorder implements RoutedAutomationSink {
  private clock: () => number
  private recording = false
  private anchor = 0
  private options: AutomationRecorderStartOptions | null = null
  private events: RecordedAutomationPoint[] = []
  private eventCount = 0
  private ignoredCount = 0

  constructor(clock: () => number = () => performance.now() / 1000) {
    this.clock = clock
  }

  get isRecording(): boolean {
    return this.recording
  }

  start(options: AutomationRecorderStartOptions, anchorClock = this.clock()): void {
    const tempo = options.tempo
    this.options = {
      ...options,
      targetTrackId: options.targetTrackId || '',
      tempo: Number.isFinite(tempo) ? Math.max(20, Math.min(300, tempo)) : 120,
      startTime: Math.max(0, Number.isFinite(options.startTime) ? options.startTime : 0),
    }
    this.anchor = anchorClock
    this.events = []
    this.eventCount = 0
    this.ignoredCount = 0
    this.recording = true
  }

  getElapsedSec(): number {
    if (!this.recording) return 0
    return Math.max(0, this.clock() - this.anchor)
  }

  getPointCount(): number {
    return this.events.length
  }

  getIgnoredCount(): number {
    return this.ignoredCount
  }

  /** 直接记录归一化自动化事件（source 透传只影响事件来源，不改变值）。 */
  record(event: RoutedAutomationEvent): void {
    if (!this.recording) return
    if (!event || (event.parameter !== 'volume' && event.parameter !== 'pan')) {
      this.ignoredCount += 1
      return
    }
    if (!Number.isFinite(event.value)) {
      this.ignoredCount += 1
      return
    }
    this.eventCount += 1
    this.events.push({
      parameter: event.parameter,
      tSec: Math.max(0, this.clock() - this.anchor),
      value: Math.max(0, Math.min(1, event.value)),
    })
  }

  /** 从原始 MIDI CC 记录（仅 CC7/CC10；其他 CC 安全忽略并计数）。 */
  recordMidiCc(controller: number, ccValue: number, _channel?: number): void {
    if (!this.recording) return
    const mapped = mapMidiCcToAutomation(controller, ccValue)
    if (!mapped) {
      this.ignoredCount += 1
      return
    }
    this.eventCount += 1
    this.events.push({
      parameter: mapped.parameter,
      tSec: Math.max(0, this.clock() - this.anchor),
      value: mapped.value,
    })
  }

  automation(event: RoutedAutomationEvent): void {
    this.record(event)
  }

  ignored(_reason: string): void {
    if (!this.recording) return
    this.ignoredCount += 1
  }

  stop(durationSec?: number): PerformanceAutomationTake | null {
    if (!this.recording || !this.options) return null
    const elapsed = this.getElapsedSec()
    const fixed = typeof durationSec === 'number' && Number.isFinite(durationSec)
    const duration = Math.max(0, fixed ? durationSec! : elapsed)
    const options = this.options
    const sourceEvents = fixed
      ? this.events.map((event) => ({
          ...event,
          tSec: Math.max(0, Math.min(duration, event.tSec)),
        }))
      : this.events
    const lanes = buildAutomationLanesFromEvents(
      sourceEvents,
      options.startTime,
      AUTOMATION_MIN_POINT_INTERVAL_SEC,
    )
    const take: PerformanceAutomationTake = {
      id: options.id ?? genId('autotake'),
      targetTrackId: options.targetTrackId,
      preset: { ...options.preset },
      startTime: options.startTime,
      durationSec: duration,
      tempo: options.tempo,
      timeSig: options.timeSig,
      lanes,
      pointCount: countAutomationLanePoints(lanes),
      eventCount: this.eventCount,
      ignoredCount: this.ignoredCount,
      createdAtSec: options.createdAtSec ?? Math.floor(Date.now() / 1000),
    }
    this.recording = false
    this.options = null
    this.events = []
    this.eventCount = 0
    this.ignoredCount = 0
    return take
  }

  cancel(): void {
    this.recording = false
    this.options = null
    this.events = []
    this.eventCount = 0
    this.ignoredCount = 0
  }
}

/** 供 UI/测试显示：点归一化值 -> CC 数字（volume/pan 常用）。 */
export function automationPointCc(
  parameter: TrackAutomationParameter,
  value: number,
): number {
  return automationValueToMidiCc(parameter, value)
}

export type { PerformanceSource }
