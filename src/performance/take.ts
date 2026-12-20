// Take → MidiNote 转换（B1，纯函数）：
// - 配对 noteOn/noteOff（按 source + pointerId + pitch，兼容同时多指同音）
// - 合并延音踏板（踏板按下期间抬手的音符延长到踏板抬起；同音重触发提前收尾）
// - 输入量化 / 强度、可选移调 / 力度曲线、时长与边界校验
// - 未抬手音符按录制结束时间收尾并给出警告；不修改原始 events（便于试听原始/量化对比）

import { genId, type MidiNote } from '../audio/Clip'
import type { PerformanceEvent, PerformanceTake } from './events'

export type TakeQuantizeGrid = 'off' | '1/4' | '1/8' | '1/16'

export const TAKE_QUANTIZE_OPTIONS: Array<{ value: TakeQuantizeGrid; label: string }> = [
  { value: 'off', label: '不量化' },
  { value: '1/4', label: '1/4 音符' },
  { value: '1/8', label: '1/8 音符' },
  { value: '1/16', label: '1/16 音符' },
]

export interface TakeConversionOptions {
  /** 输入量化网格；默认 'off' */
  quantize?: TakeQuantizeGrid
  /** 量化强度 0..1（0=不移动，1=完全吸附）；默认 1 */
  strength?: number
  /** 额外移调半音（InputRouter 已在录制时映射；默认 0） */
  transpose?: number
  /** 额外力度曲线 gamma（默认 1 不改变） */
  velocityCurve?: number
  /** 合并延音踏板；默认 true */
  mergeSustain?: boolean
  /** 最短音符时长（秒）；默认 0.03 */
  minDurationSec?: number
  /** 最长音符时长（秒，超出截断）；默认 60 */
  maxDurationSec?: number
  /**
   * 循环叠录（B4）可选：只包含指定 0-based 遍编号的事件；省略则包含全部遍。
   * 仅在 take.loopOverdub 有效时生效（用于预览卡按层静音/恢复）。
   */
  loopPassIndices?: number[]
}

export interface TakeConversionStats {
  totalNotes: number
  /** 录制结束时仍未 noteOff、按结尾收尾的音符数 */
  closedAtEnd: number
  /** 因延音踏板延长的音符数 */
  sustainExtended: number
  /** 被忽略的无效事件/无配对 noteOff 数量 */
  ignoredEvents: number
  /** 转换后最后一个音符的结束时间（秒） */
  durationSec: number
  /** 循环叠录中因跨越循环末端而收尾/截断的音符数（非叠录 Take 恒为 0） */
  loopTruncated: number
}

export interface TakeConversionResult {
  notes: MidiNote[]
  stats: TakeConversionStats
  warnings: string[]
}

interface PendingNote {
  key: string
  source: string
  pointerId?: string
  pitch: number
  velocity: number
  startSec: number
  releasedAt: number | null
  heldBySustain: boolean
  sustainMerged: boolean
}

interface ClosedNote {
  pitch: number
  velocity: number
  startSec: number
  endSec: number
  sustainExtended: boolean
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function makeKey(event: PerformanceEvent): string {
  return `${event.source}|${event.pointerId ?? ''}|${event.pitch ?? ''}`
}

function eventOrderKind(kind: PerformanceEvent['kind']): number {
  // 同一时间戳：先 noteOff（收旧），再踏板，再 noteOn（起新），其余最后
  if (kind === 'noteOff') return 0
  if (kind === 'sustain') return 1
  if (kind === 'noteOn') return 2
  return 3
}

function quantizeStart(
  startSec: number,
  tempo: number,
  grid: TakeQuantizeGrid,
  strength: number,
): number {
  if (grid === 'off') return startSec
  const bpm = tempo > 0 ? tempo : 120
  const beat = 60 / bpm
  const step =
    grid === '1/4' ? beat : grid === '1/8' ? beat / 2 : beat / 4
  if (!(step > 0)) return startSec
  const snapped = Math.round(startSec / step) * step
  const s = clamp(strength, 0, 1)
  return Math.max(0, startSec + (snapped - startSec) * s)
}

export function convertTakeToMidiNotes(
  take: PerformanceTake,
  options: TakeConversionOptions = {},
): TakeConversionResult {
  const quantize = options.quantize ?? 'off'
  const strength = clamp(finiteOr(options.strength, 1), 0, 1)
  const transpose = Math.round(clamp(finiteOr(options.transpose, 0), -96, 96))
  const velocityCurve = finiteOr(options.velocityCurve, 1)
  const mergeSustain = options.mergeSustain !== false
  const minDuration = Math.max(0.001, Math.min(2, finiteOr(options.minDurationSec, 0.03)))
  const maxDuration = Math.max(
    minDuration,
    Math.min(600, finiteOr(options.maxDurationSec, 60)),
  )
  // 循环叠录（B4）：元数据仅来自内存 Take 草稿；非叠录 Take 走原线性转换路径
  const rawLoop = take.loopOverdub
  const loopLength =
    rawLoop && Number.isFinite(rawLoop.loopLengthSec) && rawLoop.loopLengthSec > 0
      ? Math.max(0.05, Math.min(600, rawLoop.loopLengthSec))
      : null
  const loopPassCount =
    loopLength !== null && rawLoop
      ? Math.max(
          1,
          Math.min(
            64,
            Math.round(Number.isFinite(rawLoop.passCount) ? rawLoop.passCount : 1),
          ),
        )
      : 0
  const includedPassSet =
    loopLength !== null && options.loopPassIndices !== undefined
      ? new Set(
          options.loopPassIndices
            .filter((value) => Number.isFinite(value))
            .map((value) => Math.round(value))
            .filter((value) => value >= 0 && value < loopPassCount),
        )
      : null
  const passIndexForTime = (tSec: number): number => {
    if (loopLength === null) return 0
    return Math.max(0, Math.min(loopPassCount - 1, Math.floor(Math.max(0, tSec) / loopLength)))
  }
  const sourceEvents =
    loopLength !== null && includedPassSet !== null
      ? take.events.filter((event) =>
          includedPassSet.has(passIndexForTime(finiteOr(event.tSec, 0))),
        )
      : take.events

  const indexOrder = sourceEvents.map((event, index) => ({ event, index }))
  indexOrder.sort((a, b) => {
    const dt = finiteOr(a.event.tSec, 0) - finiteOr(b.event.tSec, 0)
    if (dt !== 0) return dt
    const kindDiff = eventOrderKind(a.event.kind) - eventOrderKind(b.event.kind)
    if (kindDiff !== 0) return kindDiff
    return a.index - b.index
  })

  const lastEventTime = indexOrder.reduce(
    (max, item) => Math.max(max, finiteOr(item.event.tSec, 0)),
    0,
  )
  const endTime =
    loopLength !== null
      ? Math.max(finiteOr(take.durationSec, 0), lastEventTime, loopLength)
      : Math.max(finiteOr(take.durationSec, 0), lastEventTime)

  const activeByKey = new Map<string, PendingNote[]>()
  const pending: PendingNote[] = []
  const closed: ClosedNote[] = []
  let ignoredEvents = 0
  let closedAtEnd = 0
  let sustainDown = false

  const removePending = (note: PendingNote) => {
    const idx = pending.indexOf(note)
    if (idx >= 0) pending.splice(idx, 1)
    const stack = activeByKey.get(note.key)
    if (!stack) return
    const sIdx = stack.indexOf(note)
    if (sIdx >= 0) stack.splice(sIdx, 1)
    if (stack.length === 0) activeByKey.delete(note.key)
  }

  const closeNote = (note: PendingNote, atSec: number, atEnd = false) => {
    const start = Math.max(0, note.startSec)
    let duration = Math.max(0, atSec - start)
    if (duration < minDuration) duration = minDuration
    if (duration > maxDuration) duration = maxDuration
    closed.push({
      pitch: note.pitch,
      velocity: note.velocity,
      startSec: start,
      endSec: start + duration,
      sustainExtended: note.sustainMerged,
    })
    if (atEnd) closedAtEnd += 1
    removePending(note)
  }

  for (const { event } of indexOrder) {
    const t = Math.max(0, finiteOr(event.tSec, 0))
    if (event.kind === 'noteOn') {
      const rawPitch = event.pitch
      if (typeof rawPitch !== 'number' || !Number.isFinite(rawPitch)) {
        ignoredEvents += 1
        continue
      }
      const pitch = clamp(Math.round(rawPitch), 0, 127)
      const velocity = clamp(
        Math.round(finiteOr(event.velocity, 100)),
        1,
        127,
      )
      if (mergeSustain) {
        // 同音重触发：先结束正在靠踏板延长的旧音
        for (const existing of pending.slice()) {
          if (existing.heldBySustain && existing.pitch === pitch) {
            closeNote(existing, t)
          }
        }
      }
      const key = makeKey({ ...event, pitch })
      const note: PendingNote = {
        key,
        source: event.source,
        pointerId: event.pointerId,
        pitch,
        velocity,
        startSec: t,
        releasedAt: null,
        heldBySustain: false,
        sustainMerged: false,
      }
      pending.push(note)
      const stack = activeByKey.get(key)
      if (stack) stack.push(note)
      else activeByKey.set(key, [note])
      continue
    }

    if (event.kind === 'noteOff') {
      const rawPitch = event.pitch
      if (typeof rawPitch !== 'number' || !Number.isFinite(rawPitch)) {
        ignoredEvents += 1
        continue
      }
      const pitch = clamp(Math.round(rawPitch), 0, 127)
      const key = makeKey({ ...event, pitch })
      let note: PendingNote | undefined
      const stack = activeByKey.get(key)
      if (stack && stack.length > 0) {
        note = stack[stack.length - 1]
      }
      if (!note) {
        // 指针/来源标识缺失或不一致时，按同音高最近未抬手音符兜底配对
        for (let i = pending.length - 1; i >= 0; i -= 1) {
          const candidate = pending[i]!
          if (candidate.pitch === pitch && !candidate.heldBySustain) {
            note = candidate
            break
          }
        }
      }
      if (!note || note.releasedAt !== null) {
        ignoredEvents += 1
        continue
      }
      if (mergeSustain && sustainDown) {
        note.releasedAt = t
        note.heldBySustain = true
        note.sustainMerged = true
      } else {
        closeNote(note, t)
      }
      continue
    }

    if (event.kind === 'sustain' || (event.kind === 'cc' && event.controller === 64)) {
      const value = finiteOr(event.value, 0)
      const down = event.kind === 'sustain' ? value > 0 : value >= 64
      if (mergeSustain && !down) {
        for (const note of pending.slice()) {
          if (note.heldBySustain) closeNote(note, t)
        }
      }
      sustainDown = down
      continue
    }

    // pitchBend / aftertouch / 非 64 CC：首版忽略但不影响音符配对
    ignoredEvents += 1
  }

  // 仍按住 / 踏板未抬起的音符：统一在 Take 结束时间收尾
  for (const note of pending.slice()) {
    closeNote(note, endTime, true)
  }

  const bpm = take.tempo > 0 ? take.tempo : 120
  let loopTruncated = 0
  const notes: MidiNote[] = closed.map((note) => {
    const shifted = clamp(note.pitch + transpose, 0, 127)
    const curve =
      Number.isFinite(velocityCurve) && velocityCurve > 0 ? velocityCurve : 1
    let velocity = 127 * Math.pow(clamp(note.velocity, 1, 127) / 127, curve)
    if (!Number.isFinite(velocity)) velocity = 100
    velocity = clamp(Math.round(velocity), 1, 127)
    const rawDuration = Math.max(0, note.endSec - note.startSec)
    let startSec: number
    let durationSec: number
    if (loopLength !== null) {
      // 绝对起止配对后再折回循环时间线；跨循环末端的音在循环末收尾
      const maxLoopDuration = Math.max(minDuration, Math.min(maxDuration, loopLength))
      let wrappedStart = Math.max(0, note.startSec) % loopLength
      durationSec = clamp(rawDuration, minDuration, maxLoopDuration)
      const remainingAtEnd = loopLength - wrappedStart
      if (durationSec > remainingAtEnd + 1e-9) {
        if (remainingAtEnd >= minDuration - 1e-9) {
          durationSec = remainingAtEnd
        } else {
          wrappedStart = Math.max(0, loopLength - Math.min(loopLength, durationSec))
        }
        loopTruncated += 1
      }
      startSec = quantizeStart(wrappedStart, bpm, quantize, strength)
      if (startSec >= loopLength - 1e-9) startSec = 0
      const remainingAfterQuantize = loopLength - startSec
      if (durationSec > remainingAfterQuantize + 1e-9) {
        if (remainingAfterQuantize >= minDuration - 1e-9) {
          durationSec = remainingAfterQuantize
        } else {
          startSec = 0
          durationSec = Math.min(durationSec, loopLength)
        }
        loopTruncated += 1
      }
      durationSec = Math.min(durationSec, loopLength)
    } else {
      startSec = quantizeStart(note.startSec, bpm, quantize, strength)
      durationSec = clamp(rawDuration, minDuration, maxDuration)
    }
    return {
      id: genId('note'),
      pitch: shifted,
      velocity,
      startSec,
      durationSec,
    }
  })

  notes.sort(
    (a, b) =>
      a.startSec - b.startSec ||
      a.pitch - b.pitch ||
      a.durationSec - b.durationSec,
  )

  const durationSec = notes.reduce(
    (max, note) => Math.max(max, note.startSec + note.durationSec),
    0,
  )

  const warnings: string[] = []
  if (take.events.length === 0) {
    warnings.push('Take 中没有演奏事件。')
  } else if (notes.length === 0) {
    warnings.push('没有可转换的音符（仅有踏板或无效事件）。')
  }
  if (closedAtEnd > 0) {
    warnings.push(`${closedAtEnd} 个音符未抬手，已按录制结束时间收尾。`)
  }
  if (loopLength !== null && loopTruncated > 0) {
    warnings.push(`跨循环边界音符 ${loopTruncated} 个已在循环末收尾。`)
  }
  if (ignoredEvents > 6) {
    warnings.push(`已忽略 ${ignoredEvents} 条无效/未配对事件。`)
  }

  return {
    notes,
    stats: {
      totalNotes: notes.length,
      closedAtEnd,
      sustainExtended: closed.filter((n) => n.sustainExtended).length,
      ignoredEvents,
      durationSec,
      loopTruncated,
    },
    warnings,
  }
}

/** 便捷入口：只取转换后的 MidiNote[]（空 Take 返回空数组）。 */
export function takeToMidiNotes(
  take: PerformanceTake,
  options?: TakeConversionOptions,
): MidiNote[] {
  return convertTakeToMidiNotes(take, options).notes
}

/** 接受为 clip 时使用的可见时长：至少 0.25s，覆盖 Take 录制长度与全部音符末尾；循环叠录取循环长度；Punch 取区间长度。 */
export function takeClipDuration(take: PerformanceTake, notes: MidiNote[]): number {
  const rawLoop = take.loopOverdub
  if (rawLoop && Number.isFinite(rawLoop.loopLengthSec) && rawLoop.loopLengthSec > 0) {
    return Math.max(0.25, Math.min(600, rawLoop.loopLengthSec))
  }
  const rawPunch = take.punchRange
  if (
    rawPunch &&
    Number.isFinite(rawPunch.startTime) &&
    Number.isFinite(rawPunch.endTime) &&
    rawPunch.endTime > rawPunch.startTime
  ) {
    return Math.max(0.25, Math.min(600, rawPunch.endTime - rawPunch.startTime))
  }
  const maxEnd = notes.reduce(
    (max, note) => Math.max(max, note.startSec + note.durationSec),
    0,
  )
  return Math.max(0.25, finiteOr(take.durationSec, 0), maxEnd)
}
