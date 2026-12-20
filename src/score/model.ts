// Score 符号模型（A0）：ScoreDocument / Part / Staff / Voice / Event。
// 数据源与渲染器解耦；通过 time.ts 的 PPQ/tempoMap/timeSigMap 描述时间。

import { genId, type InstrumentRef, type TimeSignature } from '../audio/Clip'
import {
  DEFAULT_PPQ,
  normalizeKeySigMap,
  normalizePpq,
  normalizeTempoMap,
  normalizeTimeSigMap,
  parseTimeSignature,
  type KeySigPoint,
  type TempoPoint,
  type TimeSigPoint,
} from './time'

export type { KeySigPoint, TempoPoint, TimeSigPoint } from './time'

export type PitchStep = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B'

export interface PitchSpelling {
  step: PitchStep
  alter: number
  octave: number
}

export type ScoreClef = 'treble' | 'bass' | 'alto' | 'percussion' | 'jianpu'

export type ScoreViewMode = 'staff' | 'jianpu'

export type ScoreRestKind = 'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth'

export type ScoreArticulation = 'staccato' | 'accent' | 'tenuto' | 'legato'

export type ScoreDynamic = 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff'

export type ScoreTie = 'start' | 'stop' | 'continue'

export type ScoreProvenance = 'manual' | 'midi' | 'musicxml' | 'transcription' | 'ai'

export interface ScoreEvent {
  id: string
  tick: number
  durationTicks: number
  pitch: number
  spelling?: PitchSpelling
  voice: number
  staff: number
  velocity?: number
  articulation?: ScoreArticulation
  dynamic?: ScoreDynamic
  tie?: ScoreTie
  lyric?: string
  confidence?: number
  provenance: ScoreProvenance
}

export interface ScoreVoice {
  id: string
  events: ScoreEvent[]
}

export interface ScoreStaff {
  id: string
  clef: ScoreClef
  voices: ScoreVoice[]
}

export interface ScorePart {
  id: string
  name: string
  instrument?: InstrumentRef
  staves: ScoreStaff[]
}

export interface ScoreMetadata {
  title?: string
  composer?: string
}

/** 简单反复区间（A2）：从 startTick 到 endTick 共演奏 times 次（含第一次）。 */
export interface ScoreRepeat {
  startTick: number
  endTick: number
  times: number
}

export interface ScoreDocument {
  id: string
  ppq: number
  tempoMap: TempoPoint[]
  timeSigMap: TimeSigPoint[]
  keySignatures: KeySigPoint[]
  parts: ScorePart[]
  metadata?: ScoreMetadata
  repeats?: ScoreRepeat[]
}

export function normalizeScoreRepeats(
  repeats: ScoreRepeat[] | undefined | null,
): ScoreRepeat[] {
  if (!Array.isArray(repeats)) return []
  const out: ScoreRepeat[] = []
  for (const repeat of repeats) {
    if (!repeat) continue
    const startTick = Math.max(0, Math.round(Number.isFinite(repeat.startTick) ? repeat.startTick : 0))
    const endTick = Math.max(0, Math.round(Number.isFinite(repeat.endTick) ? repeat.endTick : 0))
    if (endTick <= startTick) continue
    const times = Math.max(2, Math.min(64, Math.round(Number.isFinite(repeat.times) ? repeat.times : 2)))
    out.push({ startTick, endTick, times })
  }
  out.sort((a, b) => a.startTick - b.startTick || a.endTick - b.endTick)
  return out
}

export function createScoreVoice(id?: string, events: ScoreEvent[] = []): ScoreVoice {
  return {
    id: id ?? genId('svoice'),
    events: events.map((event) => ({ ...event })),
  }
}

export function createScoreStaff(
  clef: ScoreClef = 'treble',
  options: { id?: string; voices?: ScoreVoice[] } = {},
): ScoreStaff {
  return {
    id: options.id ?? genId('sstaff'),
    clef,
    voices: options.voices ?? [createScoreVoice()],
  }
}

export function createScorePart(
  name = 'Part 1',
  options: {
    id?: string
    instrument?: InstrumentRef
    staves?: ScoreStaff[]
    clef?: ScoreClef
  } = {},
): ScorePart {
  const part: ScorePart = {
    id: options.id ?? genId('spart'),
    name,
    staves: options.staves ?? [createScoreStaff(options.clef ?? 'treble')],
  }
  if (options.instrument) part.instrument = { ...options.instrument }
  return part
}

export interface CreateScoreDocumentOptions {
  id?: string
  ppq?: number
  tempoBpm?: number
  timeSignature?: TimeSignature
  keyFifths?: number
  keyMode?: 'major' | 'minor'
  title?: string
  composer?: string
  parts?: ScorePart[]
  repeats?: ScoreRepeat[]
}

export function createScoreDocument(options: CreateScoreDocumentOptions = {}): ScoreDocument {
  const ppq = normalizePpq(options.ppq ?? DEFAULT_PPQ)
  const tempoBpm =
    typeof options.tempoBpm === 'number' && Number.isFinite(options.tempoBpm) && options.tempoBpm > 0
      ? options.tempoBpm
      : 120
  const sig = parseTimeSignature(options.timeSignature ?? '4/4')
  const doc: ScoreDocument = {
    id: options.id ?? genId('score'),
    ppq,
    tempoMap: normalizeTempoMap([{ tick: 0, bpm: tempoBpm }], 120),
    timeSigMap: normalizeTimeSigMap([{ tick: 0, beats: sig.beats, beatType: sig.beatType }], '4/4'),
    keySignatures: normalizeKeySigMap(
      [
        {
          tick: 0,
          fifths: options.keyFifths ?? 0,
          mode: options.keyMode ?? 'major',
        },
      ],
      { fifths: 0, mode: 'major' },
    ),
    parts: (options.parts ?? []).map((part) => ({
      ...part,
      staves: part.staves.map((staff) => ({
        ...staff,
        voices: staff.voices.map((voice) => ({
          ...voice,
          events: voice.events.map((event) => ({ ...event })),
        })),
      })),
    })),
  }
  const metadata: ScoreMetadata = {}
  if (options.title) metadata.title = options.title
  if (options.composer) metadata.composer = options.composer
  if (metadata.title || metadata.composer) doc.metadata = metadata
  const repeats = normalizeScoreRepeats(options.repeats)
  if (repeats.length > 0) doc.repeats = repeats
  return doc
}

export interface CreateScoreEventInput {
  id?: string
  tick: number
  durationTicks: number
  pitch: number
  voice?: number
  staff?: number
  velocity?: number
  spelling?: PitchSpelling
  articulation?: ScoreArticulation
  dynamic?: ScoreDynamic
  tie?: ScoreTie
  lyric?: string
  confidence?: number
  provenance?: ScoreProvenance
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(value)))
}

export function createScoreEvent(input: CreateScoreEventInput): ScoreEvent {
  const event: ScoreEvent = {
    id: input.id ?? genId('score_note'),
    tick: Math.max(0, Math.round(Number.isFinite(input.tick) ? input.tick : 0)),
    durationTicks: Math.max(1, Math.round(Number.isFinite(input.durationTicks) ? input.durationTicks : 1)),
    pitch: clampInt(Number.isFinite(input.pitch) ? input.pitch : 60, 0, 127),
    voice: Math.max(0, Math.round(Number.isFinite(input.voice) ? input.voice! : 0)),
    staff: Math.max(0, Math.round(Number.isFinite(input.staff) ? input.staff! : 0)),
    provenance: input.provenance ?? 'manual',
  }
  if (input.spelling) event.spelling = { ...input.spelling }
  if (input.velocity !== undefined && Number.isFinite(input.velocity)) {
    event.velocity = clampInt(input.velocity, 1, 127)
  }
  if (input.articulation) event.articulation = input.articulation
  if (input.dynamic) event.dynamic = input.dynamic
  if (input.tie) event.tie = input.tie
  if (input.lyric) event.lyric = input.lyric
  if (input.confidence !== undefined && Number.isFinite(input.confidence)) {
    event.confidence = Math.max(0, Math.min(1, input.confidence))
  }
  return event
}
