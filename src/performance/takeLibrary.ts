// 演奏台 B4-1b3 多 Take 保留/选择/丢弃（纯函数；仅内存草稿，不写工程/schema）：
// 把当前预览 Take 保留到 Take 列表，支持当前预览与保留 Take 互相切换（切换时自动保留当前预览）、
// 删除单个保留 Take、清空列表；超过上限时保留最近 MAX_RETAINED_TAKES 个。
// 仍复用 B1/B4 的 TakePreviewCard 与 acceptPerformanceTake 单次 commit/撤销，不持久化原始事件。

import type { PerformanceTake } from './events'
import { convertTakeToMidiNotes, takeClipDuration } from './take'

export const MAX_RETAINED_TAKES = 8

export type RetainedTakeKind = 'take' | 'overdub' | 'punch' | 'step'

export interface RetainedTakeEntry {
  /** 即 PerformanceTake.id（同一 Take 不会重复保留） */
  id: string
  kind: RetainedTakeKind
  /** 列表标签：Take / 叠录×N / Punch / Step */
  label: string
  presetName: string
  /** 非量化原始转换音符数（用于列表摘要） */
  noteCount: number
  /** 接受后 clip 可见时长（循环叠录=循环长度、Punch=区间长度，其余=Take 长度/音符末尾） */
  durationSec: number
  createdAtSec: number
  take: PerformanceTake
}

/** Step 控制器生成的 Take 所有事件 source 均为 'step'。 */
export function isStepTake(take: PerformanceTake): boolean {
  return (
    take.events.length > 0 && take.events.every((event) => event.source === 'step')
  )
}

export function takeKind(take: PerformanceTake): RetainedTakeKind {
  if (
    take.punchRange &&
    Number.isFinite(take.punchRange.startTime) &&
    Number.isFinite(take.punchRange.endTime) &&
    take.punchRange.endTime > take.punchRange.startTime
  ) {
    return 'punch'
  }
  if (
    take.loopOverdub &&
    Number.isFinite(take.loopOverdub.loopLengthSec) &&
    take.loopOverdub.loopLengthSec > 0
  ) {
    return 'overdub'
  }
  if (isStepTake(take)) return 'step'
  return 'take'
}

export function takeKindLabel(take: PerformanceTake): string {
  const kind = takeKind(take)
  if (kind === 'overdub') {
    const passes = Math.max(
      1,
      Math.min(64, Math.round(take.loopOverdub?.passCount ?? 1)),
    )
    return `叠录×${passes}`
  }
  if (kind === 'punch') return 'Punch'
  if (kind === 'step') return 'Step'
  return 'Take'
}

/** 把 Take 生成为 Take 列表摘要（纯函数；不修改 take，不写工程）。 */
export function summarizeTakeForLibrary(take: PerformanceTake): RetainedTakeEntry {
  const converted = convertTakeToMidiNotes(take, { quantize: 'off' })
  const kind = takeKind(take)
  return {
    id: take.id,
    kind,
    label: takeKindLabel(take),
    presetName: take.preset.name || 'Take',
    noteCount: converted.notes.length,
    durationSec: takeClipDuration(take, converted.notes),
    createdAtSec: take.createdAtSec,
    take,
  }
}

/** 追加保留 Take（同 id 去重；超过上限丢弃最旧项）。 */
export function addRetainedTake(
  list: RetainedTakeEntry[],
  take: PerformanceTake,
  max = MAX_RETAINED_TAKES,
): RetainedTakeEntry[] {
  if (!take || list.some((entry) => entry.id === take.id)) return [...list]
  const limit = Math.max(1, Math.min(64, Math.round(max)))
  const next = [...list, summarizeTakeForLibrary(take)]
  return next.length > limit ? next.slice(next.length - limit) : next
}

/** 删除单个保留 Take。 */
export function removeRetainedTake(
  list: RetainedTakeEntry[],
  id: string,
): RetainedTakeEntry[] {
  return list.filter((entry) => entry.id !== id)
}

/**
 * 从保留列表选择 Take 载入预览：
 * - 选中项从列表移出成为当前预览；
 * - 若当前已有不同的预览 Take，则把它保留进列表（实现预览与保留列表交换/替换）；
 * - 找不到 id 返回 null。
 */
export function selectRetainedTake(
  list: RetainedTakeEntry[],
  id: string,
  activeTake: PerformanceTake | null,
  max = MAX_RETAINED_TAKES,
): { nextList: RetainedTakeEntry[]; selected: RetainedTakeEntry } | null {
  const selected = list.find((entry) => entry.id === id)
  if (!selected) return null
  let nextList = list.filter((entry) => entry.id !== id)
  if (activeTake && activeTake.id !== selected.take.id) {
    nextList = addRetainedTake(nextList, activeTake, max)
  }
  return { nextList, selected }
}
