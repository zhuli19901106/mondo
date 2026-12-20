// Score → 演奏实现（A2）：把 ScoreDocument 展开为可交给现有 AudioEngine / Bounce 的 MidiNote。
// - 连音（tie start/stop/continue）合并为一个持续音符
// - 简单反复区间展开（不处理 D.C./D.S. 等复杂跳转）
// - 多段 tempo map 的 tick→秒换算
// - 力度→velocity 映射、奏法→时值比例/重音力度

import { genId, type MidiNote } from '../audio/Clip'
import type {
  ScoreArticulation,
  ScoreDocument,
  ScoreDynamic,
  ScoreEvent,
  ScorePart,
} from './model'
import {
  normalizePpq,
  normalizeTempoMap,
  tickToSec,
  type TempoPoint,
} from './time'

export const DEFAULT_DYNAMIC_VELOCITIES: Record<ScoreDynamic, number> = {
  pp: 36,
  p: 52,
  mp: 68,
  mf: 84,
  f: 104,
  ff: 120,
}

export interface ArticulationRealizationOptions {
  staccatoRatio?: number
  tenutoRatio?: number
  legatoRatio?: number
  accentBoost?: number
}

export interface RealizationOptions {
  tempoMap?: TempoPoint[]
  /** 默认 true：谱面有 dynamic 时映射为 velocity */
  dynamicToVelocity?: boolean
  dynamics?: Partial<Record<ScoreDynamic, number>>
  /** 无 dynamic / velocity 时的默认力度（1..127）；默认 96 */
  defaultVelocity?: number
  articulation?: ArticulationRealizationOptions
  /** 默认 true：展开 score.repeats 中的简单反复区间 */
  expandRepeats?: boolean
  /** 只实现指定 part；省略则全部 part */
  partId?: string
}

export interface RealizedMidiNote extends MidiNote {
  provenance: 'score'
  partId: string
  staff: number
  voice: number
  sourceEventId: string
}

export interface RealizationResult {
  notes: RealizedMidiNote[]
  durationSec: number
}

interface TimelineSegment {
  srcStart: number
  srcEnd: number
  outPos: number
}

interface RawRealizedNote {
  partId: string
  staff: number
  voice: number
  tick: number
  durationTicks: number
  pitch: number
  sourceEventId: string
  event: ScoreEvent
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function maxScoreTick(score: ScoreDocument): number {
  let max = 0
  for (const repeat of score.repeats ?? []) {
    max = Math.max(max, repeat.endTick)
  }
  for (const part of score.parts) {
    for (const staff of part.staves) {
      for (const voice of staff.voices) {
        for (const event of voice.events) {
          max = Math.max(max, event.tick + event.durationTicks)
        }
      }
    }
  }
  return Math.max(0, Math.round(max))
}

function buildTimelineSegments(score: ScoreDocument, maxTick: number): TimelineSegment[] {
  const repeats = [...(score.repeats ?? [])]
    .map((repeat) => ({
      startTick: Math.max(0, Math.round(repeat.startTick)),
      endTick: Math.max(0, Math.round(repeat.endTick)),
      times: Math.max(2, Math.min(64, Math.round(repeat.times ?? 2))),
    }))
    .filter((repeat) => repeat.endTick > repeat.startTick)
    .sort((a, b) => a.startTick - b.startTick)

  if (repeats.length === 0 || maxTick <= 0) {
    return [{ srcStart: 0, srcEnd: maxTick, outPos: 0 }]
  }

  const segments: TimelineSegment[] = []
  let cursor = 0
  let outPos = 0
  for (const repeat of repeats) {
    const s = clamp(repeat.startTick, 0, maxTick)
    const e = clamp(repeat.endTick, s, maxTick)
    if (s > cursor) {
      segments.push({ srcStart: cursor, srcEnd: s, outPos })
      outPos += s - cursor
      cursor = s
    }
    if (s < e) {
      for (let i = 0; i < repeat.times; i += 1) {
        segments.push({ srcStart: s, srcEnd: e, outPos })
        outPos += e - s
      }
      cursor = Math.max(cursor, e)
    }
  }
  if (cursor < maxTick) {
    segments.push({ srcStart: cursor, srcEnd: maxTick, outPos })
    outPos += maxTick - cursor
  }
  if (segments.length === 0) segments.push({ srcStart: 0, srcEnd: maxTick, outPos: 0 })
  return segments
}

function expandTempoMap(
  tempoMap: TempoPoint[],
  segments: TimelineSegment[],
): TempoPoint[] {
  const fallback = tempoMap[0]?.bpm ?? 120
  const points: TempoPoint[] = []
  for (const segment of segments) {
    if (segment.srcEnd <= segment.srcStart) continue
    // segment 起点处的有效速度
    let active = fallback
    for (const point of tempoMap) {
      if (point.tick <= segment.srcStart) active = point.bpm
      else break
    }
    points.push({ tick: segment.outPos, bpm: active })
    for (const point of tempoMap) {
      if (point.tick > segment.srcStart && point.tick < segment.srcEnd) {
        points.push({
          tick: segment.outPos + (point.tick - segment.srcStart),
          bpm: point.bpm,
        })
      }
    }
  }
  return normalizeTempoMap(points, fallback)
}

function eventToOutputTick(eventTick: number, segments: TimelineSegment[]): number[] {
  const out: number[] = []
  for (const segment of segments) {
    if (segment.srcEnd <= segment.srcStart) continue
    if (eventTick >= segment.srcStart && eventTick < segment.srcEnd) {
      out.push(segment.outPos + (eventTick - segment.srcStart))
    }
  }
  return out
}

function realizePartEvents(
  score: ScoreDocument,
  part: ScorePart,
  segments: TimelineSegment[],
  partId: string,
): RawRealizedNote[] {
  const sourceEvents: ScoreEvent[] = []
  for (const staff of part.staves) {
    for (const voice of staff.voices) {
      for (const event of voice.events) sourceEvents.push(event)
    }
  }
  // 按原始 tick 展开反复
  const expanded: Array<{ event: ScoreEvent; tick: number; order: number }> = []
  let order = 0
  for (const event of sourceEvents) {
    const ticks = eventToOutputTick(event.tick, segments)
    for (const tick of ticks) {
      expanded.push({ event, tick, order: order++ })
    }
  }
  expanded.sort(
    (a, b) =>
      a.tick - b.tick ||
      a.event.pitch - b.event.pitch ||
      a.event.staff - b.event.staff ||
      a.event.voice - b.event.voice ||
      a.order - b.order,
  )

  // 合并 tie 链
  const pending = new Map<
    string,
    {
      startTick: number
      endTick: number
      base: ScoreEvent
    }
  >()
  const raw: RawRealizedNote[] = []

  const emit = (
    base: ScoreEvent,
    tick: number,
    durationTicks: number,
  ) => {
    raw.push({
      partId,
      staff: base.staff,
      voice: base.voice,
      tick,
      durationTicks: Math.max(1, Math.round(durationTicks)),
      pitch: clamp(Math.round(base.pitch), 0, 127),
      sourceEventId: base.id,
      event: base,
    })
  }

  const flushKey = (key: string) => {
    const open = pending.get(key)
    if (!open) return
    emit(open.base, open.startTick, open.endTick - open.startTick)
    pending.delete(key)
  }

  for (const item of expanded) {
    const { event, tick } = item
    const key = `${event.staff}:${event.voice}:${event.pitch}`
    const open = pending.get(key)
    const tie = event.tie
    const tolerance = 1

    if (tie === 'start') {
      if (open) flushKey(key)
      pending.set(key, {
        startTick: tick,
        endTick: tick + event.durationTicks,
        base: event,
      })
      continue
    }
    if (tie === 'continue') {
      if (open && Math.abs(open.endTick - tick) <= tolerance) {
        open.endTick = Math.max(open.endTick, tick + event.durationTicks)
      } else {
        if (open) flushKey(key)
        pending.set(key, {
          startTick: tick,
          endTick: tick + event.durationTicks,
          base: event,
        })
      }
      continue
    }
    if (tie === 'stop') {
      if (open && Math.abs(open.endTick - tick) <= tolerance) {
        open.endTick = Math.max(open.endTick, tick + event.durationTicks)
        flushKey(key)
      } else {
        if (open) flushKey(key)
        emit(event, tick, event.durationTicks)
      }
      continue
    }

    // 普通音符：若同 key 有未闭合 tie，先收尾
    if (open) flushKey(key)
    emit(event, tick, event.durationTicks)
  }
  for (const key of Array.from(pending.keys())) flushKey(key)
  return raw
}

function resolveArticulationRatio(
  articulation: ScoreArticulation | undefined,
  options: ArticulationRealizationOptions | undefined,
): number {
  const staccato = clamp(finiteOr(options?.staccatoRatio, 0.5), 0.05, 4)
  const tenuto = clamp(finiteOr(options?.tenutoRatio, 0.98), 0.05, 4)
  const legato = clamp(finiteOr(options?.legatoRatio, 1), 0.05, 4)
  switch (articulation) {
    case 'staccato':
      return staccato
    case 'tenuto':
      return tenuto
    case 'legato':
      return legato
    default:
      return 1
  }
}

/**
 * Score → 演奏音符。返回的 NOTE 带 partId/staff/voice/provenance='score'，
 * 可直接按 partId 分轨导入工程或交给 AudioEngine/Bounce 播放。
 */
export function scoreToPerformance(
  score: ScoreDocument,
  options: RealizationOptions = {},
): RealizationResult {
  const ppq = normalizePpq(score.ppq)
  const expandRepeats = options.expandRepeats !== false
  const maxTick = maxScoreTick(score)
  const segments = expandRepeats
    ? buildTimelineSegments(score, maxTick)
    : [{ srcStart: 0, srcEnd: maxTick, outPos: 0 }]
  const baseTempoMap = normalizeTempoMap(options.tempoMap ?? score.tempoMap, score.tempoMap[0]?.bpm ?? 120)
  const tempoMap = expandRepeats ? expandTempoMap(baseTempoMap, segments) : baseTempoMap

  const parts = options.partId
    ? score.parts.filter((part) => part.id === options.partId)
    : score.parts
  const rawNotes: RawRealizedNote[] = []
  for (const part of parts) {
    rawNotes.push(...realizePartEvents(score, part, segments, part.id))
  }

  const dynamicToVelocity = options.dynamicToVelocity !== false
  const defaultVelocity = clamp(
    Math.round(finiteOr(options.defaultVelocity, 96)),
    1,
    127,
  )
  const accentBoost = clamp(
    finiteOr(options.articulation?.accentBoost, 16),
    0,
    64,
  )
  const dynamicTable: Record<ScoreDynamic, number> = {
    ...DEFAULT_DYNAMIC_VELOCITIES,
    ...(options.dynamics ?? {}),
  }

  const notes: RealizedMidiNote[] = rawNotes.map((raw) => {
    const startSec = tickToSec(raw.tick, ppq, tempoMap)
    const endSec = tickToSec(raw.tick + raw.durationTicks, ppq, tempoMap)
    const baseDuration = Math.max(0.005, endSec - startSec)
    const ratio = resolveArticulationRatio(raw.event.articulation, options.articulation)
    const durationSec = Math.max(0.01, baseDuration * ratio)

    let velocity: number
    const dynamic = raw.event.dynamic
    if (dynamicToVelocity && dynamic && dynamicTable[dynamic] !== undefined) {
      velocity = dynamicTable[dynamic]!
    } else if (typeof raw.event.velocity === 'number' && Number.isFinite(raw.event.velocity)) {
      velocity = raw.event.velocity
    } else {
      velocity = defaultVelocity
    }
    if (raw.event.articulation === 'accent') velocity += accentBoost
    velocity = clamp(Math.round(velocity), 1, 127)

    const realized: RealizedMidiNote = {
      id: genId('note'),
      pitch: raw.pitch,
      velocity,
      startSec: Math.max(0, startSec),
      durationSec,
      provenance: 'score',
      partId: raw.partId,
      staff: raw.staff,
      voice: raw.voice,
      sourceEventId: raw.sourceEventId,
    }
    if (typeof raw.event.confidence === 'number' && Number.isFinite(raw.event.confidence)) {
      realized.confidence = Math.max(0, Math.min(1, raw.event.confidence))
    }
    return realized
  })

  notes.sort(
    (a, b) =>
      a.startSec - b.startSec ||
      a.partId.localeCompare(b.partId) ||
      a.pitch - b.pitch ||
      a.durationSec - b.durationSec,
  )
  const durationSec = notes.reduce(
    (max, note) => Math.max(max, note.startSec + note.durationSec),
    0,
  )
  return { notes, durationSec }
}
