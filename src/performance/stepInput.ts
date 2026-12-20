// 演奏台 B4-1b2 Step 输入（纯 TS 控制器，不依赖 React/AudioContext）：
// 路由后的实际发声事件（noteOn/noteOff/oneShot）进入本控制器；按键可同时按住组成和弦，
// 全部松开后把当前和弦写入当前步并自动前进；支持步长/时值/固定力度、休止跳过、回退、清除与生成 Take。
// 使用方生成 Take 后进入现有 TakePreviewCard 预览/接受流程，不自动写工程。

import { genId, type TimeSignature } from '../audio/Clip'
import {
  createPerformanceEvent,
  type InstrumentPreset,
  type PerformanceEvent,
  type PerformanceSource,
  type PerformanceTake,
  type RoutedNoteOff,
  type RoutedNoteOn,
  type RoutedOneShot,
  type RoutedPerformanceSink,
} from './events'

export type StepGrid = '1/4' | '1/8' | '1/16'

export const STEP_GRID_OPTIONS: Array<{ value: StepGrid; label: string }> = [
  { value: '1/4', label: '1/4' },
  { value: '1/8', label: '1/8' },
  { value: '1/16', label: '1/16' },
]

export interface StepInputConfig {
  tempo: number
  stepGrid: StepGrid
  noteGrid: StepGrid
  /** 步进音符固定力度（1..127） */
  velocity: number
}

export interface StepInputSnapshot {
  tempo: number
  stepGrid: StepGrid
  noteGrid: StepGrid
  velocity: number
  /** 当前每步前进秒数（由 stepGrid + tempo 得出） */
  stepSec: number
  /** 当前音符默认时值秒数（由 noteGrid + tempo 得出） */
  noteDurationSec: number
  cursorSec: number
  /** 已推进步数（提交或休止跳过） */
  stepIndex: number
  /** 下一个可写入步编号（1-based 展示用） */
  stepNumber: number
  eventCount: number
  noteCount: number
  pendingCount: number
  pendingPitches: number[]
  durationSec: number
}

export interface BuildStepTakeInput {
  targetTrackId: string
  preset: InstrumentPreset
  tempo?: number
  timeSig: TimeSignature
  startTime: number
  createdAtSec?: number
  id?: string
}

interface PendingStepNote {
  key: string
  source: PerformanceSource
  pointerId?: string
  pitch: number
  released: boolean
}

interface StepGroup {
  /** 提交该步前的已推进步数 */
  stepIndex: number
  startSec: number
  events: PerformanceEvent[]
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

export function stepGridSeconds(grid: StepGrid, tempo: number): number {
  const bpm = Number.isFinite(tempo) && tempo > 0 ? clamp(tempo, 20, 300) : 120
  const beat = 60 / bpm
  if (grid === '1/4') return beat
  if (grid === '1/16') return beat / 4
  return beat / 2
}

function normalizeConfig(
  current: StepInputConfig,
  patch: Partial<StepInputConfig>,
): StepInputConfig {
  const tempo = patch.tempo ?? current.tempo
  const stepGrid = patch.stepGrid ?? current.stepGrid
  const noteGrid = patch.noteGrid ?? current.noteGrid
  const velocity = patch.velocity ?? current.velocity
  return {
    tempo: Number.isFinite(tempo) && tempo > 0 ? clamp(tempo, 20, 300) : 120,
    stepGrid: STEP_GRID_OPTIONS.some((opt) => opt.value === stepGrid) ? stepGrid : '1/8',
    noteGrid: STEP_GRID_OPTIONS.some((opt) => opt.value === noteGrid) ? noteGrid : '1/8',
    velocity: Number.isFinite(velocity) ? clamp(Math.round(velocity), 1, 127) : 100,
  }
}

export class StepInputController implements RoutedPerformanceSink {
  private config: StepInputConfig = {
    tempo: 120,
    stepGrid: '1/8',
    noteGrid: '1/8',
    velocity: 100,
  }
  private listeners = new Set<() => void>()
  private pending: PendingStepNote[] = []
  private groups: StepGroup[] = []
  private cursorSec = 0
  private stepsAdvanced = 0

  constructor(initial: Partial<StepInputConfig> = {}) {
    this.config = normalizeConfig(this.config, initial)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        /* ignore listener errors */
      }
    }
  }

  getConfig(): StepInputConfig {
    return { ...this.config }
  }

  setConfig(patch: Partial<StepInputConfig>): StepInputSnapshot {
    this.config = normalizeConfig(this.config, patch)
    this.emit()
    return this.getSnapshot()
  }

  private pitchKey(source: PerformanceSource, pointerId: string | undefined, pitch: number): string {
    return `${source}|${pointerId ?? ''}|${pitch}`
  }

  noteOn(event: RoutedNoteOn): void {
    if (!Number.isFinite(event.pitch)) return
    const pitch = clamp(Math.round(event.pitch), 0, 127)
    const key = this.pitchKey(event.source, event.pointerId, pitch)
    // 同一物理键重复 noteOn 忽略；不同 pointer/source 同音高可叠加到和弦（提交时按 pitch 去重）
    if (this.pending.some((note) => !note.released && note.key === key)) return
    this.pending.push({
      key,
      source: event.source,
      pointerId: event.pointerId,
      pitch,
      released: false,
    })
    this.emit()
  }

  noteOff(event: RoutedNoteOff): void {
    if (!Number.isFinite(event.pitch)) return
    const pitch = clamp(Math.round(event.pitch), 0, 127)
    const key = this.pitchKey(event.source, event.pointerId, pitch)
    let matched: PendingStepNote | undefined
    for (let i = this.pending.length - 1; i >= 0; i -= 1) {
      const note = this.pending[i]!
      if (note.key === key && !note.released) {
        matched = note
        break
      }
    }
    if (!matched) return
    matched.released = true
    // 和弦：等所有按住的键松开后再提交当前步，随后自动推进
    if (this.pending.length > 0 && this.pending.every((note) => note.released)) {
      this.commitChord()
      return
    }
    this.emit()
  }

  oneShot(event: RoutedOneShot): void {
    if (!Number.isFinite(event.pitch)) return
    // 有按住的和弦时不抢占，等待正常 noteOff 提交；无按住时立即提交单音一步
    if (this.pending.length > 0) return
    const pitch = clamp(Math.round(event.pitch), 0, 127)
    this.pending.push({
      key: `oneshot|${pitch}`,
      source: event.source,
      pointerId: event.pointerId ?? 'step:oneshot',
      pitch,
      released: true,
    })
    this.commitChord()
  }

  sustain(_down: boolean): void {
    // Step 输入不使用延音踏板；忽略以避免悬空 pending
  }

  private commitChord(): void {
    if (this.pending.length === 0) return
    const byPitch = new Map<number, PendingStepNote>()
    for (const note of this.pending) {
      if (!byPitch.has(note.pitch)) byPitch.set(note.pitch, note)
    }
    const notes = Array.from(byPitch.values()).sort((a, b) => a.pitch - b.pitch)
    const stepSec = stepGridSeconds(this.config.stepGrid, this.config.tempo)
    const noteDurationSec = Math.max(
      0.01,
      stepGridSeconds(this.config.noteGrid, this.config.tempo),
    )
    const startSec = round3(this.cursorSec)
    const velocity = this.config.velocity
    const events: PerformanceEvent[] = []
    notes.forEach((note, index) => {
      const pointerId = `step:${this.stepsAdvanced}:${index}:${note.source}`
      events.push(
        createPerformanceEvent({
          tSec: startSec,
          source: 'step',
          kind: 'noteOn',
          pitch: note.pitch,
          velocity,
          pointerId,
        }),
      )
      events.push(
        createPerformanceEvent({
          tSec: round3(startSec + noteDurationSec),
          source: 'step',
          kind: 'noteOff',
          pitch: note.pitch,
          pointerId,
        }),
      )
    })
    this.groups.push({ stepIndex: this.stepsAdvanced, startSec, events })
    this.cursorSec = startSec + stepSec
    this.stepsAdvanced += 1
    this.pending = []
    this.emit()
  }

  /** 休止/跳过一步（当前有按住未提交和弦时不推进，返回 false）。 */
  skipStep(): boolean {
    if (this.pending.length > 0) return false
    const stepSec = stepGridSeconds(this.config.stepGrid, this.config.tempo)
    this.cursorSec = round3(this.cursorSec + stepSec)
    this.stepsAdvanced += 1
    this.emit()
    return true
  }

  /** 取消当前未提交的按住和弦（不改变已提交步骤/光标）。 */
  clearPending(): boolean {
    if (this.pending.length === 0) return false
    this.pending = []
    this.emit()
    return true
  }

  /**
   * 回退：优先取消当前未提交和弦；否则移除最后提交的一步并把光标退回该步起点。
   * 返回是否有状态变化。
   */
  undoStep(): boolean {
    if (this.pending.length > 0) {
      this.pending = []
      this.emit()
      return true
    }
    const group = this.groups.pop()
    if (!group) {
      this.emit()
      return false
    }
    this.cursorSec = group.startSec
    this.stepsAdvanced = group.stepIndex
    this.emit()
    return true
  }

  clear(): void {
    this.pending = []
    this.groups = []
    this.cursorSec = 0
    this.stepsAdvanced = 0
    this.emit()
  }

  getEvents(): PerformanceEvent[] {
    const events: PerformanceEvent[] = []
    for (const group of this.groups) {
      for (const event of group.events) events.push({ ...event })
    }
    return events
  }

  private allEvents(): PerformanceEvent[] {
    const events: PerformanceEvent[] = []
    for (const group of this.groups) {
      for (const event of group.events) events.push(event)
    }
    return events
  }

  getSnapshot(): StepInputSnapshot {
    const stepSec = stepGridSeconds(this.config.stepGrid, this.config.tempo)
    const noteDurationSec = stepGridSeconds(this.config.noteGrid, this.config.tempo)
    const events = this.allEvents()
    let noteCount = 0
    let lastEventEnd = 0
    for (const event of events) {
      if (event.kind === 'noteOn') noteCount += 1
      lastEventEnd = Math.max(lastEventEnd, event.tSec)
    }
    return {
      tempo: this.config.tempo,
      stepGrid: this.config.stepGrid,
      noteGrid: this.config.noteGrid,
      velocity: this.config.velocity,
      stepSec: round3(stepSec),
      noteDurationSec: round3(noteDurationSec),
      cursorSec: round3(this.cursorSec),
      stepIndex: this.stepsAdvanced,
      stepNumber: this.stepsAdvanced + 1,
      eventCount: events.length,
      noteCount,
      pendingCount: this.pending.filter((note) => !note.released).length,
      pendingPitches: this.pending
        .filter((note) => !note.released)
        .map((note) => note.pitch)
        .sort((a, b) => a - b),
      durationSec: round3(Math.max(this.cursorSec, lastEventEnd)),
    }
  }

  /** 把当前 Step 草稿转为 B1 兼容 PerformanceTake（空草稿返回 null；不写工程）。 */
  buildTake(input: BuildStepTakeInput): PerformanceTake | null {
    const events = this.getEvents()
    const noteCount = events.filter((event) => event.kind === 'noteOn').length
    if (noteCount === 0) return null
    const lastEventEnd = events.reduce((max, event) => Math.max(max, event.tSec), 0)
    const durationSec = Math.max(0.01, round3(Math.max(this.cursorSec, lastEventEnd)))
    const tempo = input.tempo ?? this.config.tempo
    return {
      id: input.id ?? genId('take'),
      targetTrackId: input.targetTrackId,
      preset: { ...input.preset },
      events,
      tempo: Number.isFinite(tempo) && tempo > 0 ? clamp(tempo, 20, 300) : this.config.tempo,
      timeSig: input.timeSig,
      startTime: Math.max(0, Number.isFinite(input.startTime) ? input.startTime : 0),
      createdAtSec: input.createdAtSec ?? Math.floor(Date.now() / 1000),
      durationSec,
    }
  }
}
