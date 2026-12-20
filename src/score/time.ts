// Score 时间模型（A0）：PPQ / TempoMap / TimeSigMap / KeySigMap 与 tick↔秒↔小节.拍 转换。
// 纯函数、零依赖；不修改现有以秒存储的 MidiNote 播放链路。

import type { TimeSignature } from '../audio/Clip'

export const DEFAULT_PPQ = 960

export interface TempoPoint {
  tick: number
  bpm: number
}

export interface TimeSigPoint {
  tick: number
  beats: number
  beatType: number
}

export interface KeySigPoint {
  tick: number
  fifths: number
  mode?: 'major' | 'minor'
}

export interface BarBeatPosition {
  /** 1-based 小节号 */
  bar: number
  /** 1-based 拍号内拍序号 */
  beat: number
  /** 当前拍内偏移 tick（0 <= tickInBeat < ticksPerBeat） */
  tickInBeat: number
}

export type TimeSignatureLike =
  | TimeSignature
  | string
  | { beats: number; beatType: number }

const DEFAULT_TIME_SIG = { beats: 4, beatType: 4 }
const VALID_BEAT_TYPES = new Set([1, 2, 4, 8, 16, 32])

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function cleanTiny(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

export function normalizePpq(value: unknown, fallback = DEFAULT_PPQ): number {
  if (!isFiniteNumber(value)) return fallback
  return Math.max(1, Math.min(9600, Math.round(value)))
}

export function normalizeTimeSignature(
  beats: unknown,
  beatType: unknown,
  fallback: { beats: number; beatType: number } = DEFAULT_TIME_SIG,
): { beats: number; beatType: number } {
  const b = isFiniteNumber(beats) ? Math.round(beats) : NaN
  const t = isFiniteNumber(beatType) ? Math.round(beatType) : NaN
  if (b >= 1 && b <= 32 && VALID_BEAT_TYPES.has(t)) return { beats: b, beatType: t }
  return { ...fallback }
}

export function parseTimeSignature(
  value: TimeSignatureLike | undefined | null,
  fallback: { beats: number; beatType: number } = DEFAULT_TIME_SIG,
): { beats: number; beatType: number } {
  if (typeof value === 'string') {
    const match = /^(\d+)\s*\/\s*(\d+)$/.exec(value.trim())
    if (match) {
      return normalizeTimeSignature(Number(match[1]), Number(match[2]), fallback)
    }
    return { ...fallback }
  }
  if (value && typeof value === 'object') {
    return normalizeTimeSignature(value.beats, value.beatType, fallback)
  }
  return { ...fallback }
}

function cleanTempoPoints(points: TempoPoint[] | undefined | null): TempoPoint[] {
  const cleaned: TempoPoint[] = []
  for (const point of points ?? []) {
    if (!point) continue
    if (!isFiniteNumber(point.tick) || point.tick < 0 || !isFiniteNumber(point.bpm) || point.bpm <= 0) continue
    cleaned.push({
      tick: Math.max(0, Math.round(point.tick)),
      bpm: point.bpm,
    })
  }
  cleaned.sort((a, b) => a.tick - b.tick)
  const deduped: TempoPoint[] = []
  for (const point of cleaned) {
    const last = deduped[deduped.length - 1]
    if (last && last.tick === point.tick) deduped[deduped.length - 1] = point
    else deduped.push(point)
  }
  return deduped
}

/**
 * 规范化速度 map：保证 tick 0 存在、按 tick 排序、重复 tick 以靠后的定义为准。
 * 无效/空 map 回退到单段 fallbackBpm。
 */
export function normalizeTempoMap(
  points: TempoPoint[] | undefined | null,
  fallbackBpm: number,
): TempoPoint[] {
  const fallback = isFiniteNumber(fallbackBpm) && fallbackBpm > 0 ? fallbackBpm : 120
  const cleaned = cleanTempoPoints(points)
  if (cleaned.length === 0) return [{ tick: 0, bpm: fallback }]
  if (cleaned[0]!.tick > 0) cleaned.unshift({ tick: 0, bpm: fallback })
  return cleaned
}

function cleanTimeSigPoints(points: TimeSigPoint[] | undefined | null): TimeSigPoint[] {
  const cleaned: TimeSigPoint[] = []
  for (const point of points ?? []) {
    if (!point) continue
    if (!isFiniteNumber(point.tick) || point.tick < 0 || !isFiniteNumber(point.beats) || !isFiniteNumber(point.beatType)) {
      continue
    }
    const beats = Math.round(point.beats)
    const beatType = Math.round(point.beatType)
    if (beats < 1 || beats > 32 || !VALID_BEAT_TYPES.has(beatType)) continue
    cleaned.push({
      tick: Math.max(0, Math.round(point.tick)),
      beats,
      beatType,
    })
  }
  cleaned.sort((a, b) => a.tick - b.tick)
  const deduped: TimeSigPoint[] = []
  for (const point of cleaned) {
    const last = deduped[deduped.length - 1]
    if (last && last.tick === point.tick) deduped[deduped.length - 1] = point
    else deduped.push(point)
  }
  return deduped
}

/**
 * 规范化拍号 map：保证 tick 0 存在、按 tick 排序、重复 tick 以靠后的定义为准。
 */
export function normalizeTimeSigMap(
  points: TimeSigPoint[] | undefined | null,
  fallback: TimeSignatureLike = '4/4',
): TimeSigPoint[] {
  const fb = parseTimeSignature(fallback, DEFAULT_TIME_SIG)
  const cleaned = cleanTimeSigPoints(points)
  if (cleaned.length === 0) return [{ tick: 0, beats: fb.beats, beatType: fb.beatType }]
  if (cleaned[0]!.tick > 0) {
    cleaned.unshift({ tick: 0, beats: fb.beats, beatType: fb.beatType })
  }
  return cleaned
}

function cleanKeySigPoints(points: KeySigPoint[] | undefined | null): KeySigPoint[] {
  const cleaned: KeySigPoint[] = []
  for (const point of points ?? []) {
    if (!point) continue
    if (!isFiniteNumber(point.tick) || point.tick < 0 || !isFiniteNumber(point.fifths)) continue
    const out: KeySigPoint = {
      tick: Math.max(0, Math.round(point.tick)),
      fifths: Math.max(-7, Math.min(7, Math.round(point.fifths))),
    }
    if (point.mode === 'major' || point.mode === 'minor') out.mode = point.mode
    cleaned.push(out)
  }
  cleaned.sort((a, b) => a.tick - b.tick)
  const deduped: KeySigPoint[] = []
  for (const point of cleaned) {
    const last = deduped[deduped.length - 1]
    if (last && last.tick === point.tick) deduped[deduped.length - 1] = point
    else deduped.push(point)
  }
  return deduped
}

export function normalizeKeySigMap(
  points: KeySigPoint[] | undefined | null,
  fallback: { fifths: number; mode?: 'major' | 'minor' } = { fifths: 0, mode: 'major' },
): KeySigPoint[] {
  const fbFifths = isFiniteNumber(fallback.fifths)
    ? Math.max(-7, Math.min(7, Math.round(fallback.fifths)))
    : 0
  const fbPoint: KeySigPoint = { tick: 0, fifths: fbFifths }
  if (fallback.mode === 'major' || fallback.mode === 'minor') fbPoint.mode = fallback.mode
  const cleaned = cleanKeySigPoints(points)
  if (cleaned.length === 0) return [fbPoint]
  if (cleaned[0]!.tick > 0) cleaned.unshift(fbPoint)
  return cleaned
}

/** 一拍对应 tick 数（beatType 分母决定拍单位，如 6/8 的一拍为八分音符）。 */
export function ticksPerBeat(
  ppq: number,
  sig: { beats: number; beatType: number },
): number {
  const safePpq = normalizePpq(ppq)
  const beatType = VALID_BEAT_TYPES.has(sig.beatType) ? sig.beatType : 4
  return safePpq * (4 / beatType)
}

export function ticksPerBar(
  ppq: number,
  sig: { beats: number; beatType: number },
): number {
  return Math.max(1, Math.round(sig.beats)) * ticksPerBeat(ppq, sig)
}

export function timeSignatureAtTick(
  tick: number,
  timeSigMap: TimeSigPoint[],
): TimeSigPoint {
  const map = normalizeTimeSigMap(timeSigMap, '4/4')
  const t = Math.max(0, isFiniteNumber(tick) ? tick : 0)
  let active = map[0]!
  for (const point of map) {
    if (point.tick <= t) active = point
    else break
  }
  return active
}

export function tempoAtTick(tick: number, tempoMap: TempoPoint[]): number {
  const map = normalizeTempoMap(tempoMap, 120)
  const t = Math.max(0, isFiniteNumber(tick) ? tick : 0)
  let active = map[0]!
  for (const point of map) {
    if (point.tick <= t) active = point
    else break
  }
  return active.bpm
}

/**
 * tick → 秒。支持多段 tempo map；tick <= 0 返回 0。
 */
export function tickToSec(
  tick: number,
  ppq: number,
  tempoMap: TempoPoint[],
): number {
  const t = Math.max(0, isFiniteNumber(tick) ? tick : 0)
  if (t <= 0) return 0
  const safePpq = normalizePpq(ppq)
  const map = normalizeTempoMap(tempoMap, 120)
  let seconds = 0
  for (let i = 0; i < map.length; i++) {
    const start = map[i]!
    if (t <= start.tick) break
    const next = map[i + 1]
    const segmentEnd = next ? Math.min(t, next.tick) : t
    if (segmentEnd > start.tick) {
      const secPerTick = 60 / (start.bpm * safePpq)
      seconds += (segmentEnd - start.tick) * secPerTick
    }
    if (!next || t <= next.tick) break
  }
  return seconds
}

/**
 * 秒 → 最近整数 tick。支持多段 tempo map；sec <= 0 返回 0。
 */
export function secToTick(
  sec: number,
  ppq: number,
  tempoMap: TempoPoint[],
): number {
  const s = Math.max(0, isFiniteNumber(sec) ? sec : 0)
  if (s <= 0) return 0
  const safePpq = normalizePpq(ppq)
  const map = normalizeTempoMap(tempoMap, 120)
  let elapsedSec = 0
  for (let i = 0; i < map.length; i++) {
    const start = map[i]!
    const next = map[i + 1]
    const secPerTick = 60 / (start.bpm * safePpq)
    if (!next) {
      return Math.max(0, Math.round(start.tick + (s - elapsedSec) / secPerTick))
    }
    const segmentSec = (next.tick - start.tick) * secPerTick
    if (s <= elapsedSec + segmentSec + 1e-12) {
      return Math.max(
        0,
        Math.round(start.tick + Math.max(0, s - elapsedSec) / secPerTick),
      )
    }
    elapsedSec += segmentSec
  }
  return 0
}

/**
 * tick → { bar, beat, tickInBeat }（均 1-based 小节/拍）。
 * 拍号变化按新段小节的起点开始编号；同一段内按 ticksPerBar 计算。
 */
export function tickToBarBeat(
  tick: number,
  ppq: number,
  timeSigMap: TimeSigPoint[],
): BarBeatPosition {
  const t = Math.max(0, isFiniteNumber(tick) ? tick : 0)
  const safePpq = normalizePpq(ppq)
  const map = normalizeTimeSigMap(timeSigMap, '4/4')
  let barsBefore = 0
  for (let i = 0; i < map.length; i++) {
    const seg = map[i]!
    const next = map[i + 1]
    if (!next || t < next.tick) {
      const rel = Math.max(0, t - seg.tick)
      const barTicks = ticksPerBar(safePpq, seg)
      const beatTicks = ticksPerBeat(safePpq, seg)
      const barOffset = Math.floor(rel / barTicks)
      const inBar = rel - barOffset * barTicks
      const beatOffset = Math.floor(inBar / beatTicks)
      const tickInBeat = inBar - beatOffset * beatTicks
      return {
        bar: barsBefore + barOffset + 1,
        beat: beatOffset + 1,
        tickInBeat: cleanTiny(tickInBeat),
      }
    }
    const span = Math.max(0, next.tick - seg.tick)
    const barTicks = ticksPerBar(safePpq, seg)
    barsBefore += Math.max(1, Math.ceil(span / barTicks))
  }
  return { bar: 1, beat: 1, tickInBeat: 0 }
}

/**
 * { bar, beat }（1-based）→ tick。与 tickToBarBeat 在常规小节边界拍号变化下互逆。
 */
export function barBeatToTick(
  bar: number,
  beat: number,
  ppq: number,
  timeSigMap: TimeSigPoint[],
): number {
  const targetBar = Math.max(1, isFiniteNumber(bar) ? Math.floor(bar) : 1)
  const targetBeat = Math.max(1, isFiniteNumber(beat) ? beat : 1)
  const safePpq = normalizePpq(ppq)
  const map = normalizeTimeSigMap(timeSigMap, '4/4')
  let barsBefore = 0
  for (let i = 0; i < map.length; i++) {
    const seg = map[i]!
    const next = map[i + 1]
    const barTicks = ticksPerBar(safePpq, seg)
    const beatTicks = ticksPerBeat(safePpq, seg)
    if (!next) {
      const barWithin = targetBar - barsBefore - 1
      return Math.max(
        0,
        Math.round(seg.tick + barWithin * barTicks + (targetBeat - 1) * beatTicks),
      )
    }
    const span = Math.max(0, next.tick - seg.tick)
    const barsInSeg = Math.max(1, Math.ceil(span / barTicks))
    if (targetBar <= barsBefore + barsInSeg) {
      const barWithin = targetBar - barsBefore - 1
      return Math.max(
        0,
        Math.round(seg.tick + barWithin * barTicks + (targetBeat - 1) * beatTicks),
      )
    }
    barsBefore += barsInSeg
  }
  return 0
}
