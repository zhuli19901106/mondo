// 演奏台 B4 Punch 区间替换（纯函数）：接受录制 Take 前，清理目标 MIDI 轨在指定工程时间区间内的旧音符，
// 区间外音符保留；跨区间边界音符按左/右段裁剪拆分。只处理 MIDI 音符，不删除磁盘媒体/轨道/其他片段。
// 结果由 store 单次 commit 写入（可撤销）；不修改输入 clips/notes。

import { genId, isMidiClip, type AnyClip, type MidiNote } from '../audio/Clip'

export interface PunchRange {
  /** 工程时间线起点（秒） */
  startTime: number
  /** 工程时间线终点（秒），必须 > startTime */
  endTime: number
}

export interface PunchCleanupResult {
  clips: AnyClip[]
  /** 完全落在替换区间内被移除的音符数 */
  removedNotes: number
  /** 跨越区间边界、保留区间外部分（截断或拆分）的原音符数 */
  trimmedNotes: number
  /** 清理后变为空片段而被移除的 MIDI clip 数 */
  removedClips: number
}

const MIN_NOTE_SEC = 0.01
const EPS = 1e-6

/** 清理目标轨在 punch 区间内的旧音符（纯函数，不修改输入）。 */
export function removeNotesInPunchRange(
  clips: AnyClip[],
  trackId: string,
  range: PunchRange | null | undefined,
): PunchCleanupResult {
  if (
    !range ||
    !trackId ||
    !Number.isFinite(range.startTime) ||
    !Number.isFinite(range.endTime) ||
    !(range.endTime > range.startTime)
  ) {
    return { clips: [...clips], removedNotes: 0, trimmedNotes: 0, removedClips: 0 }
  }
  const rangeStart = Math.max(0, range.startTime)
  const rangeEnd = Math.max(rangeStart, range.endTime)
  if (!(rangeEnd > rangeStart + EPS)) {
    return { clips: [...clips], removedNotes: 0, trimmedNotes: 0, removedClips: 0 }
  }
  let removedNotes = 0
  let trimmedNotes = 0
  let removedClips = 0
  const output: AnyClip[] = []
  for (const clip of clips) {
    if (!isMidiClip(clip) || clip.trackId !== trackId) {
      output.push(clip)
      continue
    }
    const originalCount = clip.notes.length
    const kept: MidiNote[] = []
    let changed = false
    for (const note of clip.notes) {
      const absStart = clip.startTime + note.startSec
      const absEnd = absStart + note.durationSec
      if (absEnd <= rangeStart + EPS || absStart >= rangeEnd - EPS) {
        kept.push(note)
        continue
      }
      changed = true
      let keptPartial = false
      // 左侧区间外部分（音符在区间前开始）
      if (absStart < rangeStart - EPS) {
        const leftEnd = Math.min(absEnd, rangeStart)
        const leftDuration = leftEnd - absStart
        if (leftDuration >= MIN_NOTE_SEC) {
          kept.push({
            ...note,
            startSec: Math.max(0, absStart - clip.startTime),
            durationSec: leftDuration,
          })
          keptPartial = true
        }
      }
      // 右侧区间外部分（音符在区间后结束）
      if (absEnd > rangeEnd + EPS) {
        const rightStart = Math.max(absStart, rangeEnd)
        const rightDuration = absEnd - rightStart
        if (rightDuration >= MIN_NOTE_SEC) {
          const hasLeft = keptPartial
          kept.push({
            ...note,
            id: hasLeft ? genId('note') : note.id,
            startSec: Math.max(0, rightStart - clip.startTime),
            durationSec: rightDuration,
          })
          keptPartial = true
        }
      }
      if (keptPartial) trimmedNotes += 1
      else removedNotes += 1
    }
    if (originalCount > 0 && kept.length === 0) {
      removedClips += 1
      continue
    }
    output.push(changed ? { ...clip, notes: kept } : clip)
  }
  return { clips: output, removedNotes, trimmedNotes, removedClips }
}
