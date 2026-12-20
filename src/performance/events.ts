// 演奏台事件模型（B0/B1）：触屏/电脑键盘/外接 MIDI（B2）统一事件与预设/录制类型。

import {
  genId,
  type TimeSignature,
  type TrackAutomationParameter,
} from '../audio/Clip'

export type PerformanceSource = 'touch' | 'keyboard' | 'midi' | 'step'

export type PerformanceEventKind =
  | 'noteOn'
  | 'noteOff'
  | 'cc'
  | 'pitchBend'
  | 'aftertouch'
  | 'sustain'

export interface PerformanceEvent {
  id: string
  /** 相对 Take/录制起点的秒数 */
  tSec: number
  source: PerformanceSource
  kind: PerformanceEventKind
  pitch?: number
  velocity?: number
  channel?: number
  controller?: number
  value?: number
  pointerId?: string
}

export type PerformanceSurface = 'keys' | 'pads' | 'strings'

export type PerformancePresetKind = 'synth' | 'sf2' | 'sampler' | 'drumKit'

export interface InstrumentPreset {
  id: string
  name: string
  kind: PerformancePresetKind
  trackId?: string
  surface: PerformanceSurface
  /** built-in:* / file:*.sf2 / sampler key / gm:drums */
  source: string
  program?: number
  /** 默认音量（0..2；新建轨道/预设绑定使用） */
  volume?: number
  /** 默认声像（-1..1；新建轨道/预设绑定使用） */
  pan?: number
  params?: Record<string, number | string>
}

/** B4 循环叠录元数据（仅内存 Take 草稿使用；不写入工程文件） */
export interface PerformanceTakeLoopOverdub {
  /** 单遍循环长度（秒），>0 */
  loopLengthSec: number
  /** 录制覆盖的循环遍数（含最后未完成的一遍），>=1 */
  passCount: number
}

/** B4 Punch 替换区间（工程时间线，秒；仅内存 Take 草稿使用） */
export interface PerformanceTakePunchRange {
  startTime: number
  endTime: number
}

export interface PerformanceTake {
  id: string
  /** 目标 MIDI 轨；空字符串表示“接受时新建 MIDI 轨”（临时预设录制） */
  targetTrackId: string
  /** 录制时的目标音色快照（与当前演奏台后续切换无关） */
  preset: InstrumentPreset
  events: PerformanceEvent[]
  tempo: number
  timeSig: TimeSignature
  /** 工程时间线上的录制起点（秒）；接受时作为新 clip 的 startTime */
  startTime: number
  /** 创建时间（Unix 秒，仅作展示/调试，不写工程文件） */
  createdAtSec: number
  durationSec: number
  /** 循环叠录：多遍原始事件保留为绝对时间，转换时按遍数过滤并折回循环时间线 */
  loopOverdub?: PerformanceTakeLoopOverdub
  /** Punch 区间替换：接受时只替换目标轨此工程时间区间内音符（区间外保留；仅内存草稿） */
  punchRange?: PerformanceTakePunchRange
}

export type PerformanceEventInput = Omit<PerformanceEvent, 'id'> & { id?: string }

export function createPerformanceEvent(input: PerformanceEventInput): PerformanceEvent {
  return {
    ...input,
    id: input.id ?? genId('pev'),
  }
}

// ===== 路由后的实际发声事件出口（B1 录制器 / 未来测试桩） =====

export interface RoutedNoteOn {
  source: PerformanceSource
  pitch: number
  velocity: number
  pointerId?: string
}

export interface RoutedNoteOff {
  source: PerformanceSource
  pitch: number
  pointerId?: string
}

export interface RoutedOneShot extends RoutedNoteOn {
  durationSec: number
}

export interface RoutedPerformanceSink {
  noteOn(event: RoutedNoteOn): void
  noteOff(event: RoutedNoteOff): void
  oneShot(event: RoutedOneShot): void
  sustain(down: boolean): void
}

// ===== B4-2 自动化事件出口（CC7 音量 / CC10 声像）=====

export interface RoutedAutomationEvent {
  source: PerformanceSource
  parameter: TrackAutomationParameter
  /** 归一化 0..1（volume 乘数 / pan 0..1 -> -1..1） */
  value: number
}

export interface RoutedAutomationSink {
  automation(event: RoutedAutomationEvent): void
  /** 不支持的事件（CC1/其他 CC/弯音/触后等）安全忽略并计数 */
  ignored?(reason: string): void
}
