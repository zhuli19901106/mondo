// R2-B4：自动闪避（ducking）基础包络纯函数（主/语音区间 -> 音乐音量包络 -> 轨道音量自动化）
import type { Project, TrackAutomationLane, TrackAutomationPoint } from '../audio/Clip'
import { normalizeTrackAutomation, automationLaneValueAt } from '../audio/automation'
import type { VisualAudioDucking } from './editingModel'

export interface DuckingInterval {
  startSec: number
  endSec: number
}

export interface DuckingEnvelopePoint {
  timeSec: number
  gain: number
}

export interface DuckingEnvelopeOptions {
  amountDb?: number
  attackSec?: number
  releaseSec?: number
  rangeStartSec?: number
  rangeEndSec?: number
}

const DEFAULT_AMOUNT_DB = -12
const DEFAULT_ATTACK = 0.08
const DEFAULT_RELEASE = 0.25

export function duckingGainFromDb(amountDb: number): number {
  const db = Number.isFinite(amountDb) ? Math.min(0, Math.max(-60, amountDb)) : DEFAULT_AMOUNT_DB
  return Math.pow(10, db / 20)
}

function mergeIntervals(
  intervals: readonly DuckingInterval[],
  gapSec: number,
): DuckingInterval[] {
  const clean = intervals
    .filter(
      (item) =>
        item &&
        Number.isFinite(item.startSec) &&
        Number.isFinite(item.endSec) &&
        item.endSec > item.startSec,
    )
    .map((item) => ({ startSec: Math.max(0, item.startSec), endSec: Math.max(0, item.endSec) }))
    .sort((a, b) => a.startSec - b.startSec)
  const merged: DuckingInterval[] = []
  for (const item of clean) {
    const last = merged[merged.length - 1]
    if (last && item.startSec <= last.endSec + gapSec) {
      last.endSec = Math.max(last.endSec, item.endSec)
    } else {
      merged.push({ ...item })
    }
  }
  return merged
}

/** 根据主/语音区间生成音乐音量包络（线性 attack/release；区间外为 1） */
export function buildDuckingEnvelope(
  primaryIntervals: readonly DuckingInterval[],
  options: DuckingEnvelopeOptions = {},
): DuckingEnvelopePoint[] {
  const amountDb = Number.isFinite(options.amountDb)
    ? Math.min(0, Math.max(-60, options.amountDb as number))
    : DEFAULT_AMOUNT_DB
  const attack = Math.max(0, Number.isFinite(options.attackSec) ? (options.attackSec as number) : DEFAULT_ATTACK)
  const release = Math.max(0, Number.isFinite(options.releaseSec) ? (options.releaseSec as number) : DEFAULT_RELEASE)
  const duckGain = duckingGainFromDb(amountDb)
  const intervals = mergeIntervals(primaryIntervals, attack + release)
  const allTimes = intervals.flatMap((item) => [item.startSec, item.endSec])
  const minPrimary = allTimes.length > 0 ? Math.min(...allTimes) : 0
  const maxPrimary = allTimes.length > 0 ? Math.max(...allTimes) : 0
  const rangeStart = Math.max(
    0,
    Number.isFinite(options.rangeStartSec)
      ? (options.rangeStartSec as number)
      : Math.max(0, minPrimary - attack),
  )
  const rangeEnd = Math.max(
    rangeStart,
    Number.isFinite(options.rangeEndSec)
      ? (options.rangeEndSec as number)
      : maxPrimary + release,
  )
  const raw: DuckingEnvelopePoint[] = [{ timeSec: rangeStart, gain: 1 }]
  for (const interval of intervals) {
    const start = Math.max(rangeStart, interval.startSec)
    const end = Math.min(rangeEnd, interval.endSec)
    if (end <= rangeStart || start >= rangeEnd) continue
    if (start > rangeStart) {
      raw.push({ timeSec: Math.max(rangeStart, start - attack), gain: 1 })
      raw.push({ timeSec: start, gain: duckGain })
    } else {
      raw.push({ timeSec: rangeStart, gain: duckGain })
    }
    raw.push({ timeSec: end, gain: duckGain })
    if (end < rangeEnd) {
      raw.push({ timeSec: Math.min(rangeEnd, end + release), gain: 1 })
    }
  }
  if (intervals.length === 0) {
    raw.push({ timeSec: rangeEnd, gain: 1 })
  } else {
    raw.push({
      timeSec: rangeEnd,
      gain: intervals.some((item) => rangeStart >= item.startSec && rangeStart <= item.endSec)
        ? duckGain
        : 1,
    })
  }
  const sorted = raw
    .map((point) => ({
      timeSec: Math.round(Math.max(rangeStart, Math.min(rangeEnd, point.timeSec)) * 1000) / 1000,
      gain: Math.round(Math.max(0, Math.min(1, point.gain)) * 10000) / 10000,
    }))
    .sort((a, b) => a.timeSec - b.timeSec)
  const out: DuckingEnvelopePoint[] = []
  for (const point of sorted) {
    const last = out[out.length - 1]
    if (last && Math.abs(last.timeSec - point.timeSec) < 1e-6) out[out.length - 1] = point
    else out.push(point)
  }
  return out
}

export function duckingGainAt(envelope: readonly DuckingEnvelopePoint[], timeSec: number): number {
  if (envelope.length === 0 || !Number.isFinite(timeSec)) return 1
  if (timeSec <= envelope[0]!.timeSec) return envelope[0]!.gain
  const last = envelope[envelope.length - 1]!
  if (timeSec >= last.timeSec) return last.gain
  for (let i = 1; i < envelope.length; i += 1) {
    const a = envelope[i - 1]!
    const b = envelope[i]!
    if (timeSec <= b.timeSec) {
      const span = b.timeSec - a.timeSec
      if (span <= 1e-9) return b.gain
      const t = (timeSec - a.timeSec) / span
      return a.gain + (b.gain - a.gain) * t
    }
  }
  return last.gain
}

/**
 * 将 ducking 包络合并写入轨道自动化（volume lane）：
 * 保留已有 volume/pan 形状；最终 volume = 原自动化值 × 包络增益（无原自动化则原值=1）。
 */
export function mergeDuckingIntoAutomation(
  existing: TrackAutomationLane[] | undefined,
  envelope: readonly DuckingEnvelopePoint[],
): TrackAutomationLane[] {
  const normalized = normalizeTrackAutomation(existing)
  const panLane = normalized.find((lane) => lane.parameter === 'pan')
  const volumeLane = normalized.find((lane) => lane.parameter === 'volume')
  const times = new Set<number>()
  for (const point of envelope) times.add(Math.round(point.timeSec * 1000) / 1000)
  for (const point of volumeLane?.points ?? []) times.add(point.timeSec)
  const points: TrackAutomationPoint[] = [...times]
    .sort((a, b) => a - b)
    .map((timeSec) => {
      const base = volumeLane ? automationLaneValueAt(volumeLane, timeSec) ?? 1 : 1
      const value = Math.max(0, Math.min(1, base * duckingGainAt(envelope, timeSec)))
      return { timeSec, value: Math.round(value * 10000) / 10000 }
    })
  const lanes: TrackAutomationLane[] = []
  if (panLane) lanes.push({ parameter: 'pan', points: panLane.points.map((p) => ({ ...p })) })
  if (points.length > 0) lanes.push({ parameter: 'volume', points })
  return normalizeTrackAutomation(lanes)
}

export interface CollectPrimaryOptions {
  excludeVisualClipId?: string
  excludeAudioClipId?: string
}

/** 收集可触发闪避的主/语音区间：未静音的视频内嵌音频 + MIDI 片段/音符区间 */
export function collectPrimaryIntervals(
  project: Pick<Project, 'visualClips' | 'clips' | 'media'>,
  options: CollectPrimaryOptions = {},
): DuckingInterval[] {
  const out: DuckingInterval[] = []
  for (const clip of project.visualClips ?? []) {
    if (clip.kind !== 'video') continue
    if (clip.id === options.excludeVisualClipId) continue
    if (clip.audio?.muted === true) continue
    if (typeof clip.audio?.gain === 'number' && clip.audio.gain <= 0) continue
    const media = project.media?.[clip.mediaId]
    if (media?.video?.hasAudio === false) continue
    out.push({ startSec: clip.startTime, endSec: clip.startTime + clip.duration })
  }
  for (const clip of project.clips ?? []) {
    if (clip.kind === 'midi') {
      if (clip.notes.length === 0) {
        out.push({ startSec: clip.startTime, endSec: clip.startTime + clip.duration })
      } else {
        for (const note of clip.notes) {
          const start = clip.startTime + note.startSec
          out.push({ startSec: start, endSec: start + note.durationSec })
        }
      }
    }
  }
  return out
}

export function buildDuckingEnvelopeForConfig(
  primaryIntervals: readonly DuckingInterval[],
  config: Pick<VisualAudioDucking, 'amountDb' | 'attackSec' | 'releaseSec'>,
  rangeStartSec: number,
  rangeEndSec: number,
): DuckingEnvelopePoint[] {
  return buildDuckingEnvelope(primaryIntervals, {
    amountDb: config.amountDb,
    attackSec: config.attackSec,
    releaseSec: config.releaseSec,
    rangeStartSec,
    rangeEndSec,
  })
}

export interface AutomationParamLike {
  setValueAtTime(value: number, time: number): unknown
  linearRampToValueAtTime(value: number, time: number): unknown
}

/** 将 ducking 包络调度到 GainNode.gain（实时预览与离线 Bounce 共用） */
export function scheduleDuckingEnvelope(
  param: AutomationParamLike,
  envelope: readonly DuckingEnvelopePoint[],
  rangeStartSec: number,
  rangeEndSec: number,
  timeToCtx: (timelineSec: number) => number,
): boolean {
  if (envelope.length === 0 || rangeEndSec <= rangeStartSec) return false
  const inside = envelope.filter(
    (point) => point.timeSec >= rangeStartSec - 1e-6 && point.timeSec <= rangeEndSec + 1e-6,
  )
  const points =
    inside.length > 0
      ? inside
      : [
          { timeSec: rangeStartSec, gain: duckingGainAt(envelope, rangeStartSec) },
          { timeSec: rangeEndSec, gain: duckingGainAt(envelope, rangeEndSec) },
        ]
  const first = points[0]!
  param.setValueAtTime(first.gain, timeToCtx(Math.max(rangeStartSec, first.timeSec)))
  for (let i = 1; i < points.length; i += 1) {
    const point = points[i]!
    param.linearRampToValueAtTime(point.gain, timeToCtx(Math.min(rangeEndSec, point.timeSec)))
  }
  return true
}
