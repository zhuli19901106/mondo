// R2-C5：转写/字幕校对本地规则与 CutPlan 纯函数（离线；不依赖 LLM/翻译服务）
import type { AnyClip, AudioClip } from '../audio/Clip'
import { isAudioClip } from '../audio/Clip'
import { genId } from '../audio/Clip'
import { cloneVisualClip, genVisualId, type VisualClip } from './model'
import { averageSpeedOfClip } from './speedCurve'

export type ProofreadRuleKind = 'filler' | 'long-pause' | 'repeat'

export interface ProofreadCue {
  clipId: string
  startSec: number
  endSec: number
  text: string
}

export interface ProofreadCandidate {
  id: string
  kind: ProofreadRuleKind
  cueIds: string[]
  startSec: number
  endSec: number
  label: string
  detail: string
}

export interface CutRange {
  startSec: number
  endSec: number
}

export interface ProofreadCutPlan {
  cuts: CutRange[]
  removedDurationSec: number
  candidates: ProofreadCandidate[]
}

export interface ProofreadRuleOptions {
  longPauseSec?: number
  fillerWords?: string[]
}

const DEFAULT_FILLERS = ['嗯', '啊', '呃', '额', '唔', 'um', 'uh', 'erm', 'er']

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function normalizeForCompare(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，。！？；：、,.!?;:'"“”‘’（）()\[\]【】-]/g, '')
}

function stripFillers(text: string, fillers: string[]): string {
  let out = normalizeForCompare(text)
  for (const filler of fillers) {
    const needle = normalizeForCompare(filler)
    if (!needle) continue
    out = out.split(needle).join('')
  }
  return out
}

export function cuesFromTextClips(clips: readonly VisualClip[]): ProofreadCue[] {
  return clips
    .filter((clip) => clip.kind === 'text' && clip.text)
    .map((clip) => ({
      clipId: clip.id,
      startSec: round3(clip.startTime),
      endSec: round3(clip.startTime + clip.duration),
      text: clip.text?.content ?? '',
    }))
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
}

export function normalizeCutRanges(cuts: readonly CutRange[]): CutRange[] {
  const sorted = cuts
    .map((cut) => ({
      startSec: Math.max(0, round3(Math.min(cut.startSec, cut.endSec))),
      endSec: Math.max(0, round3(Math.max(cut.startSec, cut.endSec))),
    }))
    .filter((cut) => cut.endSec - cut.startSec > 0.001)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
  const merged: CutRange[] = []
  for (const cut of sorted) {
    const last = merged[merged.length - 1]
    if (last && cut.startSec <= last.endSec + 0.001) {
      last.endSec = Math.max(last.endSec, cut.endSec)
    } else {
      merged.push({ ...cut })
    }
  }
  return merged
}

export function detectProofreadCandidates(
  cues: readonly ProofreadCue[],
  options: ProofreadRuleOptions = {},
): ProofreadCandidate[] {
  const longPauseSec = Math.max(0.1, options.longPauseSec ?? 1.2)
  const fillers = (options.fillerWords?.length ? options.fillerWords : DEFAULT_FILLERS)
    .map((word) => word.trim())
    .filter(Boolean)
  const sorted = [...cues].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
  const candidates: ProofreadCandidate[] = []
  let seq = 0
  const add = (
    kind: ProofreadRuleKind,
    cueIds: string[],
    startSec: number,
    endSec: number,
    label: string,
    detail: string,
  ) => {
    if (!(endSec > startSec + 0.01)) return
    seq += 1
    candidates.push({
      id: `cand_${kind}_${seq}`,
      kind,
      cueIds,
      startSec: round3(startSec),
      endSec: round3(endSec),
      label,
      detail,
    })
  }
  for (const cue of sorted) {
    const text = cue.text.trim()
    const remaining = stripFillers(text, fillers)
    if (text && remaining.length === 0) {
      add(
        'filler',
        [cue.clipId],
        cue.startSec,
        cue.endSec,
        `删除填充词片段「${text.slice(0, 12)}」`,
        '整条字幕仅由语气词/填充词构成；整段删除并波纹前移后续内容',
      )
    }
  }
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const prev = sorted[i]!
    const next = sorted[i + 1]!
    const gap = next.startSec - prev.endSec
    if (gap > longPauseSec) {
      const keep = Math.min(0.12, gap / 4)
      add(
        'long-pause',
        [prev.clipId, next.clipId],
        prev.endSec + keep,
        next.startSec,
        `缩短长停顿 ${gap.toFixed(2)}s`,
        `相邻字幕间隔超过 ${longPauseSec.toFixed(2)}s；保留约 ${keep.toFixed(2)}s 呼吸间隙后波纹删除其余区间`,
      )
    }
    const a = normalizeForCompare(prev.text)
    const b = normalizeForCompare(next.text)
    if (a && b && (a === b || (b.length >= 2 && a.startsWith(b) && a.length - b.length <= 2))) {
      add(
        'repeat',
        [next.clipId],
        next.startSec,
        next.endSec,
        `删除重复字幕「${next.text.slice(0, 12)}」`,
        '相邻字幕文本重复/重说；删除后一条并波纹前移',
      )
    }
  }
  for (const cue of sorted) {
    const text = cue.text
    const match = text.match(/(.)\1{3,}/)
    if (match) {
      add(
        'repeat',
        [cue.clipId],
        cue.startSec,
        cue.endSec,
        `疑似重说/重复字「${match[0].slice(0, 8)}」`,
        '单条字幕存在连续重复字符；建议人工校对后裁剪或删除该条',
      )
    }
  }
  return candidates.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
}

export function buildCutPlan(
  candidates: readonly ProofreadCandidate[],
  selectedIds?: ReadonlySet<string>,
): ProofreadCutPlan {
  const chosen = selectedIds
    ? candidates.filter((candidate) => selectedIds.has(candidate.id))
    : [...candidates]
  const cuts = normalizeCutRanges(
    chosen.map((candidate) => ({
      startSec: candidate.startSec,
      endSec: candidate.endSec,
    })),
  )
  const removedDurationSec = round3(
    cuts.reduce((sum, cut) => sum + (cut.endSec - cut.startSec), 0),
  )
  return { cuts, removedDurationSec, candidates: chosen }
}

/** 将原时间线上的 t 映射到删除 cuts 后的新时间（t 在 cut 内时落在 cut 起点）。 */
export function mapTimeAfterCuts(timeSec: number, cuts: readonly CutRange[]): number {
  const normalized = normalizeCutRanges(cuts)
  let removed = 0
  for (const cut of normalized) {
    if (timeSec <= cut.startSec) break
    removed += Math.min(timeSec, cut.endSec) - cut.startSec
  }
  return Math.max(0, timeSec - removed)
}

export function subtractCutsFromInterval(
  startSec: number,
  endSec: number,
  cuts: readonly CutRange[],
): Array<{ startSec: number; endSec: number }> {
  const normalized = normalizeCutRanges(cuts)
  let segments: Array<{ startSec: number; endSec: number }> = [
    { startSec: Math.max(0, startSec), endSec: Math.max(0, endSec) },
  ]
  for (const cut of normalized) {
    const next: Array<{ startSec: number; endSec: number }> = []
    for (const seg of segments) {
      if (cut.endSec <= seg.startSec + 0.0005 || cut.startSec >= seg.endSec - 0.0005) {
        next.push(seg)
        continue
      }
      if (cut.startSec > seg.startSec + 0.0005) {
        next.push({ startSec: seg.startSec, endSec: cut.startSec })
      }
      if (cut.endSec < seg.endSec - 0.0005) {
        next.push({ startSec: cut.endSec, endSec: seg.endSec })
      }
    }
    segments = next
    if (segments.length === 0) break
  }
  return segments.filter((seg) => seg.endSec - seg.startSec > 0.001)
}

export interface ApplyCutPlanResult<T> {
  items: T[]
  changed: boolean
  removedIds: string[]
  affectedIds: string[]
}

export function applyCutPlanToVisualClips(
  clips: readonly VisualClip[],
  cuts: readonly CutRange[],
): ApplyCutPlanResult<VisualClip> {
  const normalized = normalizeCutRanges(cuts)
  if (normalized.length === 0) {
    return { items: [...clips], changed: false, removedIds: [], affectedIds: [] }
  }
  const out: VisualClip[] = []
  const removedIds: string[] = []
  const affectedIds: string[] = []
  for (const clip of clips) {
    const start = clip.startTime
    const end = clip.startTime + clip.duration
    const segments = subtractCutsFromInterval(start, end, normalized)
    if (segments.length === 0) {
      affectedIds.push(clip.id)
      removedIds.push(clip.id)
      continue
    }
    const speed = clip.kind === 'video' ? averageSpeedOfClip(clip) : 1
    const shifted = segments.map((seg) => ({
      startSec: round3(mapTimeAfterCuts(seg.startSec, normalized)),
      endSec: round3(mapTimeAfterCuts(seg.endSec, normalized)),
    }))
    if (
      segments.length === 1 &&
      Math.abs(segments[0]!.startSec - start) < 0.0005 &&
      Math.abs(segments[0]!.endSec - end) < 0.0005 &&
      Math.abs(shifted[0]!.startSec - start) < 0.0005
    ) {
      out.push(clip)
      continue
    }
    affectedIds.push(clip.id)
    segments.forEach((seg, index) => {
      const piece = cloneVisualClip(clip)
      if (index > 0) piece.id = genVisualId('vclip')
      const deltaStart = seg.startSec - start
      piece.startTime = shifted[index]!.startSec
      piece.duration = Math.max(0.001, round3(seg.endSec - seg.startSec))
      if (clip.kind === 'video') {
        piece.sourceIn = Math.max(0, round3(clip.sourceIn + deltaStart * speed))
      } else {
        piece.sourceIn = 0
      }
      out.push(piece)
    })
  }
  return { items: out, changed: affectedIds.length > 0, removedIds, affectedIds }
}

export function applyCutPlanToAudioClips(
  clips: readonly AnyClip[],
  cuts: readonly CutRange[],
): ApplyCutPlanResult<AnyClip> {
  const normalized = normalizeCutRanges(cuts)
  if (normalized.length === 0) {
    return { items: [...clips], changed: false, removedIds: [], affectedIds: [] }
  }
  const out: AnyClip[] = []
  const removedIds: string[] = []
  const affectedIds: string[] = []
  for (const clip of clips) {
    const start = clip.startTime
    const end = clip.startTime + clip.duration
    const segments = subtractCutsFromInterval(start, end, normalized)
    if (segments.length === 0) {
      affectedIds.push(clip.id)
      removedIds.push(clip.id)
      continue
    }
    const shifted = segments.map((seg) => ({
      startSec: round3(mapTimeAfterCuts(seg.startSec, normalized)),
      endSec: round3(mapTimeAfterCuts(seg.endSec, normalized)),
    }))
    if (
      segments.length === 1 &&
      Math.abs(segments[0]!.startSec - start) < 0.0005 &&
      Math.abs(segments[0]!.endSec - end) < 0.0005 &&
      Math.abs(shifted[0]!.startSec - start) < 0.0005
    ) {
      out.push(clip)
      continue
    }
    affectedIds.push(clip.id)
    segments.forEach((seg, index) => {
      const newStart = shifted[index]!.startSec
      const newDuration = Math.max(0.001, round3(seg.endSec - seg.startSec))
      const localOffset = seg.startSec - start
      if (isAudioClip(clip)) {
        const rate = clip.playbackRate && clip.playbackRate > 0 ? clip.playbackRate : 1
        const piece: AudioClip = {
          ...clip,
          id: index > 0 ? genId('clip') : clip.id,
          startTime: newStart,
          duration: newDuration,
          offset: Math.max(0, round3((clip.offset ?? 0) + localOffset * rate)),
        }
        out.push(piece)
      } else {
        const piece = {
          ...clip,
          id: index > 0 ? genId('mclip') : clip.id,
          startTime: newStart,
          duration: newDuration,
          notes: clip.notes
            .filter(
              (note) =>
                note.startSec >= localOffset - 0.0005 &&
                note.startSec < localOffset + (seg.endSec - seg.startSec) - 0.0005,
            )
            .map((note) => ({
              ...note,
              startSec: Math.max(0, round3(note.startSec - localOffset)),
            })),
        }
        out.push(piece)
      }
    })
  }
  return { items: out, changed: affectedIds.length > 0, removedIds, affectedIds }
}
