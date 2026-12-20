// Score 序列化/反序列化与非法值清洗（A0）。
// 独立版本号；不修改工程 schema v8；旧工程缺失 Score 时仍按现有 MIDI 逻辑工作。

import type { InstrumentRef } from '../audio/Clip'
import type {
  KeySigPoint,
  PitchSpelling,
  PitchStep,
  ScoreArticulation,
  ScoreClef,
  ScoreDocument,
  ScoreDynamic,
  ScoreEvent,
  ScoreMetadata,
  ScorePart,
  ScoreProvenance,
  ScoreRepeat,
  ScoreStaff,
  ScoreTie,
  ScoreVoice,
  TempoPoint,
  TimeSigPoint,
} from './model'
import { normalizeScoreRepeats } from './model'
import {
  DEFAULT_PPQ,
  normalizeKeySigMap,
  normalizePpq,
  normalizeTempoMap,
  normalizeTimeSigMap,
} from './time'

export const SCORE_SERIALIZATION_VERSION = 1

export interface PersistedScoreDocument extends ScoreDocument {
  version: number
}

const CLEFS: ReadonlySet<ScoreClef> = new Set([
  'treble',
  'bass',
  'alto',
  'percussion',
  'jianpu',
])
const ARTICULATIONS: ReadonlySet<ScoreArticulation> = new Set([
  'staccato',
  'accent',
  'tenuto',
  'legato',
])
const DYNAMICS: ReadonlySet<ScoreDynamic> = new Set(['pp', 'p', 'mp', 'mf', 'f', 'ff'])
const TIES: ReadonlySet<ScoreTie> = new Set(['start', 'stop', 'continue'])
const PROVENANCES: ReadonlySet<ScoreProvenance> = new Set([
  'manual',
  'midi',
  'musicxml',
  'transcription',
  'ai',
])
const PITCH_STEPS: ReadonlySet<PitchStep> = new Set(['C', 'D', 'E', 'F', 'G', 'A', 'B'])

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? value : undefined
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)))
}

function sanitizeTempoPoints(raw: unknown): TempoPoint[] {
  if (!Array.isArray(raw)) return []
  const out: TempoPoint[] = []
  for (const item of raw) {
    const record = asRecord(item)
    if (!record) continue
    const tick = asFiniteNumber(record['tick'])
    const bpm = asFiniteNumber(record['bpm'])
    if (tick === undefined || tick < 0 || bpm === undefined || bpm <= 0) continue
    out.push({ tick: Math.max(0, Math.round(tick)), bpm })
  }
  return out
}

function sanitizeTimeSigPoints(raw: unknown): TimeSigPoint[] {
  if (!Array.isArray(raw)) return []
  const out: TimeSigPoint[] = []
  for (const item of raw) {
    const record = asRecord(item)
    if (!record) continue
    const tick = asFiniteNumber(record['tick'])
    const beats = asFiniteNumber(record['beats'])
    const beatType = asFiniteNumber(record['beatType'])
    if (tick === undefined || tick < 0 || beats === undefined || beatType === undefined) continue
    const beatsInt = Math.round(beats)
    const beatTypeInt = Math.round(beatType)
    if (beatsInt < 1 || beatsInt > 32 || ![1, 2, 4, 8, 16, 32].includes(beatTypeInt)) {
      continue
    }
    out.push({
      tick: Math.max(0, Math.round(tick)),
      beats: beatsInt,
      beatType: beatTypeInt,
    })
  }
  return out
}

function sanitizeKeySigPoints(raw: unknown): KeySigPoint[] {
  if (!Array.isArray(raw)) return []
  const out: KeySigPoint[] = []
  for (const item of raw) {
    const record = asRecord(item)
    if (!record) continue
    const tick = asFiniteNumber(record['tick'])
    const fifths = asFiniteNumber(record['fifths'])
    if (tick === undefined || tick < 0 || fifths === undefined) continue
    const point: KeySigPoint = {
      tick: Math.max(0, Math.round(tick)),
      fifths: clampInt(fifths, -7, 7),
    }
    if (record['mode'] === 'major' || record['mode'] === 'minor') {
      point.mode = record['mode']
    }
    out.push(point)
  }
  return out
}

function sanitizeInstrument(raw: unknown): InstrumentRef | undefined {
  const record = asRecord(raw)
  if (!record) return undefined
  const source = asNonEmptyString(record['source'])
  const program = asFiniteNumber(record['program'])
  if (!source || program === undefined) return undefined
  const instrument: InstrumentRef = {
    source,
    program: clampInt(program, 0, 127),
  }
  const name = asNonEmptyString(record['name'])
  if (name) instrument.name = name
  return instrument
}

function sanitizeSpelling(raw: unknown): PitchSpelling | undefined {
  const record = asRecord(raw)
  if (!record) return undefined
  const step = record['step']
  if (typeof step !== 'string' || !PITCH_STEPS.has(step as PitchStep)) return undefined
  const alter = asFiniteNumber(record['alter'])
  const octave = asFiniteNumber(record['octave'])
  if (alter === undefined || octave === undefined) return undefined
  return {
    step: step as PitchStep,
    alter: clampInt(alter, -2, 2),
    octave: clampInt(octave, -1, 9),
  }
}

function sanitizeEvent(
  raw: unknown,
  fallbackId: string,
): ScoreEvent | null {
  const record = asRecord(raw)
  if (!record) return null
  const pitch = asFiniteNumber(record['pitch'])
  const tick = asFiniteNumber(record['tick'])
  const durationTicks = asFiniteNumber(record['durationTicks'])
  if (pitch === undefined || tick === undefined || durationTicks === undefined) return null

  const event: ScoreEvent = {
    id: asNonEmptyString(record['id']) ?? fallbackId,
    tick: Math.max(0, Math.round(tick)),
    durationTicks: Math.max(1, Math.round(durationTicks)),
    pitch: clampInt(pitch, 0, 127),
    voice: clampInt(asFiniteNumber(record['voice']) ?? 0, 0, 127),
    staff: clampInt(asFiniteNumber(record['staff']) ?? 0, 0, 127),
    provenance: PROVENANCES.has(record['provenance'] as ScoreProvenance)
      ? (record['provenance'] as ScoreProvenance)
      : 'manual',
  }
  const velocity = asFiniteNumber(record['velocity'])
  if (velocity !== undefined) event.velocity = clampInt(velocity, 1, 127)
  const spelling = sanitizeSpelling(record['spelling'])
  if (spelling) event.spelling = spelling
  if (ARTICULATIONS.has(record['articulation'] as ScoreArticulation)) {
    event.articulation = record['articulation'] as ScoreArticulation
  }
  if (DYNAMICS.has(record['dynamic'] as ScoreDynamic)) {
    event.dynamic = record['dynamic'] as ScoreDynamic
  }
  if (TIES.has(record['tie'] as ScoreTie)) {
    event.tie = record['tie'] as ScoreTie
  }
  const lyric = asNonEmptyString(record['lyric'])
  if (lyric) event.lyric = lyric
  const confidence = asFiniteNumber(record['confidence'])
  if (confidence !== undefined) event.confidence = Math.max(0, Math.min(1, confidence))
  return event
}

function sanitizeVoice(raw: unknown, fallbackId: string): ScoreVoice | null {
  const record = asRecord(raw)
  if (!record) return null
  const id = asNonEmptyString(record['id']) ?? fallbackId
  const rawEvents = Array.isArray(record['events']) ? record['events'] : []
  const events: ScoreEvent[] = []
  rawEvents.forEach((rawEvent, index) => {
    const event = sanitizeEvent(rawEvent, `${id}_e${index + 1}`)
    if (event) events.push(event)
  })
  return { id, events }
}

function sanitizeStaff(
  raw: unknown,
  fallbackId: string,
  partId: string,
  staffIndex: number,
): ScoreStaff | null {
  const record = asRecord(raw)
  if (!record) return null
  const id = asNonEmptyString(record['id']) ?? fallbackId
  const clef = CLEFS.has(record['clef'] as ScoreClef)
    ? (record['clef'] as ScoreClef)
    : 'treble'
  const rawVoices = Array.isArray(record['voices']) ? record['voices'] : []
  const voices: ScoreVoice[] = []
  rawVoices.forEach((rawVoice, index) => {
    const voice = sanitizeVoice(rawVoice, `${partId}_s${staffIndex + 1}_v${index + 1}`)
    if (voice) voices.push(voice)
  })
  return { id, clef, voices }
}

function sanitizePart(raw: unknown, index: number): ScorePart | null {
  const record = asRecord(raw)
  if (!record) return null
  const id = asNonEmptyString(record['id']) ?? `part_${index + 1}`
  const name = asNonEmptyString(record['name']) ?? `Part ${index + 1}`
  const rawStaves = Array.isArray(record['staves']) ? record['staves'] : []
  const staves: ScoreStaff[] = []
  rawStaves.forEach((rawStaff, staffIndex) => {
    const staff = sanitizeStaff(
      rawStaff,
      `${id}_staff_${staffIndex + 1}`,
      id,
      staffIndex,
    )
    if (staff) staves.push(staff)
  })
  const part: ScorePart = { id, name, staves }
  const instrument = sanitizeInstrument(record['instrument'])
  if (instrument) part.instrument = instrument
  return part
}

function sanitizeRepeats(raw: unknown): ScoreRepeat[] {
  if (!Array.isArray(raw)) return []
  const out: ScoreRepeat[] = []
  for (const item of raw) {
    const record = asRecord(item)
    if (!record) continue
    const startTick = asFiniteNumber(record['startTick'])
    const endTick = asFiniteNumber(record['endTick'])
    if (startTick === undefined || endTick === undefined) continue
    const times = asFiniteNumber(record['times'])
    out.push({ startTick, endTick, times: times ?? 2 })
  }
  return normalizeScoreRepeats(out)
}

function sanitizeMetadata(raw: unknown): ScoreMetadata | undefined {
  const record = asRecord(raw)
  if (!record) return undefined
  const metadata: ScoreMetadata = {}
  const title = asNonEmptyString(record['title'])
  const composer = asNonEmptyString(record['composer'])
  if (title) metadata.title = title
  if (composer) metadata.composer = composer
  return metadata.title || metadata.composer ? metadata : undefined
}

/**
 * 清洗并规范化 Score 数据：
 * - 保证 ppq 有效、tempoMap/timeSigMap/keySignatures 的 tick 0 存在；
 * - 丢弃根/部件/事件中完全缺失必要字段的非法项；
 * - 数值 clamp 到安全范围（pitch 0-127、velocity 1-127、confidence 0-1 等）；
 * - 不修改原始输入对象。
 */
export function sanitizeScoreDocument(raw: unknown): ScoreDocument {
  const record = asRecord(raw)
  if (!record) throw new Error('Score 数据格式无效：需要对象')
  const ppq = normalizePpq(record['ppq'] ?? DEFAULT_PPQ)
  const tempoMap = normalizeTempoMap(sanitizeTempoPoints(record['tempoMap']), 120)
  const timeSigMap = normalizeTimeSigMap(sanitizeTimeSigPoints(record['timeSigMap']), '4/4')
  const keySignatures = normalizeKeySigMap(sanitizeKeySigPoints(record['keySignatures']), {
    fifths: 0,
    mode: 'major',
  })
  const rawParts = Array.isArray(record['parts']) ? record['parts'] : []
  const parts: ScorePart[] = []
  rawParts.forEach((rawPart, index) => {
    const part = sanitizePart(rawPart, index)
    if (part) parts.push(part)
  })
  const doc: ScoreDocument = {
    id: asNonEmptyString(record['id']) ?? 'score',
    ppq,
    tempoMap,
    timeSigMap,
    keySignatures,
    parts,
  }
  const metadata = sanitizeMetadata(record['metadata'])
  if (metadata) doc.metadata = metadata
  const repeats = sanitizeRepeats(record['repeats'])
  if (repeats.length > 0) doc.repeats = repeats
  return doc
}

export function toPersistedScore(doc: ScoreDocument): PersistedScoreDocument {
  const clean = sanitizeScoreDocument(doc)
  return {
    version: SCORE_SERIALIZATION_VERSION,
    ...clean,
  }
}

export function fromPersistedScore(raw: unknown): ScoreDocument {
  const record = asRecord(raw)
  if (!record) throw new Error('Score 数据格式无效：需要对象')
  const version = asFiniteNumber(record['version'])
  if (version !== undefined && version > SCORE_SERIALIZATION_VERSION) {
    throw new Error(
      `Score 版本过新：${version}（当前支持 ${SCORE_SERIALIZATION_VERSION}）`,
    )
  }
  return sanitizeScoreDocument(record)
}

export function serializeScoreDocument(doc: ScoreDocument): string {
  return JSON.stringify(toPersistedScore(doc), null, 2)
}

export function deserializeScoreDocument(json: string): ScoreDocument {
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch (err) {
    throw new Error(`Score JSON 解析失败：${err instanceof Error ? err.message : String(err)}`)
  }
  return fromPersistedScore(raw)
}
