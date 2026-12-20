// 乐谱/练习建议（A5-2 首切片）：纯本地确定性分析 + 提案式建议。
// 输入 ScoreDocument，输出难度评估与可预览/接受/拒绝的建议（调性与拼写、谱号/左右手声部视图、练习小节/慢速建议）。
// 建议只修改 ScoreWorkspace 的视图状态/循环区间，不自动修改工程数据；AI 层可通过只读工具读取同一报告。

import { LOW_NOTE_CONFIDENCE, type MidiNote, type ProjectKey } from '../audio/Clip'
import { analyzeLenses, noteName } from '../audio/theory'
import {
  createScoreStaff,
  createScoreVoice,
  type ScoreClef,
  type ScoreDocument,
  type ScoreEvent,
} from './model'
import { keySignatureAlters, spellPitch } from './spell'
import {
  normalizeKeySigMap,
  normalizePpq,
  normalizeTempoMap,
  normalizeTimeSigMap,
  tickToSec,
  ticksPerBar,
  timeSignatureAtTick,
} from './time'

export type ScoreCoachSuggestionKind = 'spelling' | 'voice' | 'practice'

export interface ScoreCoachViewPatch {
  keyFifths?: number
  keyMode?: 'major' | 'minor'
  spellingMode?: 'auto' | 'sharps' | 'flats'
  clef?: ScoreClef
  /** 预览/接受后以双谱表（高音/低音）分开显示左右手事件（仅视图，不改工程） */
  splitHands?: { splitPitch: number }
}

export interface ScoreCoachSuggestion {
  id: string
  kind: ScoreCoachSuggestionKind
  title: string
  description: string
  rationale: string
  confidence: number
  evidence: string[]
  /** 视图类建议（拼写/谱号/左右手）在预览/接受时应用的视图补丁 */
  view?: ScoreCoachViewPatch
  /** 练习类建议：建议循环的小节与 ticks 范围（相对片段） */
  barRange?: [number, number]
  rangeTicks?: { startTick: number; endTick: number }
  suggestedTempo?: number
}

export interface ScoreCoachMetrics {
  totalNotes: number
  barCount: number
  durationSec: number
  tempo: number
  ppq: number
  pitchMin: number
  pitchMax: number
  averagePitch: number
  pitchRange: number
  maxPolyphony: number
  averageNotesPerBar: number
  shortNoteCount: number
  shortNoteRatio: number
  leapCount: number
  leapRatio: number
  lowConfidenceCount: number
  currentClef: ScoreClef
  currentKeyFifths: number
  currentKeyMode: 'major' | 'minor'
}

export interface ScoreCoachDifficulty {
  level: 1 | 2 | 3 | 4 | 5
  label: string
  score: number
  summary: string
  factors: string[]
}

export interface ScoreCoachReport {
  difficulty: ScoreCoachDifficulty
  metrics: ScoreCoachMetrics
  suggestions: ScoreCoachSuggestion[]
  warnings: string[]
  generatedAt?: number
}

export interface BuildScoreCoachOptions {
  /** 覆盖工程 BPM（默认用 score.tempoMap 首项） */
  tempo?: number
  /** 覆盖 key 当前调性（默认用 score.keySignatures 首项） */
  currentKey?: ProjectKey
  /** 练习建议慢速比例，默认 0.65（约原速 65%，向下取整到 5 BPM） */
  practiceTempoRatio?: number
}

interface ScoreBarSpan {
  index: number
  number: number
  startTick: number
  endTick: number
}

const MAJOR_FIFTHS_BY_PC = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5] as const
const MODE_MAJOR_OFFSETS: Record<string, number> = {
  major: 0,
  ionian: 0,
  minor: 3,
  harmonicMinor: 3,
  melodicMinor: 3,
  dorian: -2,
  phrygian: -4,
  lydian: 5,
  mixolydian: -7,
  locrian: -11,
  pentatonic: 0,
  blues: 3,
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function fifthsForLens(tonic: number, modeId: string): number {
  const t = ((Math.round(tonic) % 12) + 12) % 12
  const majorTonic = (((t + (MODE_MAJOR_OFFSETS[modeId] ?? 0)) % 12) + 12) % 12
  return MAJOR_FIFTHS_BY_PC[majorTonic] ?? 0
}

function flattenEvents(score: ScoreDocument): ScoreEvent[] {
  const events: ScoreEvent[] = []
  for (const part of score.parts) {
    for (const staff of part.staves) {
      for (const voice of staff.voices) {
        for (const event of voice.events) events.push(event)
      }
    }
  }
  return events
}

function buildBarSpans(score: ScoreDocument, maxTick: number): ScoreBarSpan[] {
  const ppq = normalizePpq(score.ppq)
  const map = normalizeTimeSigMap(score.timeSigMap, '4/4')
  const spans: ScoreBarSpan[] = []
  let cursor = 0
  let guard = 0
  while (cursor < maxTick && guard < 2000) {
    const sig = timeSignatureAtTick(cursor, map)
    let end = cursor + ticksPerBar(ppq, sig)
    const nextChange = map.find((point) => point.tick > cursor)
    if (nextChange && nextChange.tick < end) end = nextChange.tick
    if (end <= cursor) end = cursor + ticksPerBar(ppq, sig)
    spans.push({ index: spans.length, number: spans.length + 1, startTick: cursor, endTick: end })
    cursor = end
    guard += 1
  }
  return spans
}

function toMidiNoteLike(score: ScoreDocument, event: ScoreEvent): MidiNote {
  const ppq = normalizePpq(score.ppq)
  const tempoMap = normalizeTempoMap(score.tempoMap, 120)
  const startSec = tickToSec(event.tick, ppq, tempoMap)
  const endSec = tickToSec(event.tick + event.durationTicks, ppq, tempoMap)
  return {
    id: event.id,
    pitch: event.pitch,
    velocity: event.velocity ?? 86,
    startSec,
    durationSec: Math.max(0.02, endSec - startSec),
    ...(typeof event.confidence === 'number' ? { confidence: event.confidence } : {}),
  }
}

function leapCountFor(events: ScoreEvent[]): { leaps: number; transitions: number } {
  if (events.length < 2) return { leaps: 0, transitions: 0 }
  // 同时发声的和弦取最高音作为旋律代表，避免把和弦内部音程误算为旋律大跳
  const byTick = new Map<number, ScoreEvent>()
  for (const event of events) {
    const existing = byTick.get(event.tick)
    if (!existing || event.pitch > existing.pitch) byTick.set(event.tick, event)
  }
  const reps = Array.from(byTick.values()).sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
  let leaps = 0
  let transitions = 0
  for (let i = 1; i < reps.length; i += 1) {
    transitions += 1
    if (Math.abs(reps[i]!.pitch - reps[i - 1]!.pitch) > 7) leaps += 1
  }
  return { leaps, transitions }
}

export function buildScoreCoachReport(
  score: ScoreDocument,
  options: BuildScoreCoachOptions = {},
): ScoreCoachReport {
  const ppq = normalizePpq(score.ppq)
  const tempoMap = normalizeTempoMap(score.tempoMap, 120)
  const tempo = clamp(Math.round(options.tempo ?? tempoMap[0]?.bpm ?? 120), 20, 300)
  const events = flattenEvents(score).sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
  const firstKey = score.keySignatures[0] ?? { tick: 0, fifths: 0, mode: 'major' as const }
  const currentKeyFifths = options.currentKey
    ? keyFifthsFromProjectKey(options.currentKey)
    : firstKey.fifths
  const currentKeyMode =
    options.currentKey?.mode ?? (firstKey.mode === 'minor' ? 'minor' : 'major')
  const currentClef: ScoreClef = score.parts[0]?.staves[0]?.clef ?? 'treble'

  if (events.length === 0) {
    const metrics: ScoreCoachMetrics = {
      totalNotes: 0,
      barCount: 0,
      durationSec: 0,
      tempo,
      ppq,
      pitchMin: 60,
      pitchMax: 60,
      averagePitch: 60,
      pitchRange: 0,
      maxPolyphony: 0,
      averageNotesPerBar: 0,
      shortNoteCount: 0,
      shortNoteRatio: 0,
      leapCount: 0,
      leapRatio: 0,
      lowConfidenceCount: 0,
      currentClef,
      currentKeyFifths,
      currentKeyMode,
    }
    return {
      difficulty: {
        level: 1,
        label: '入门',
        score: 0,
        summary: '当前片段没有音符，无法生成练习建议。',
        factors: [],
      },
      metrics,
      suggestions: [],
      warnings: ['当前片段没有音符，无法生成练习建议。'],
    }
  }

  let pitchMin = 127
  let pitchMax = 0
  let pitchSum = 0
  let durationMaxTick = 0
  let shortNoteCount = 0
  let lowConfidenceCount = 0
  const polyphonyByTick = new Map<number, number>()
  for (const event of events) {
    pitchMin = Math.min(pitchMin, event.pitch)
    pitchMax = Math.max(pitchMax, event.pitch)
    pitchSum += event.pitch
    durationMaxTick = Math.max(durationMaxTick, event.tick + event.durationTicks)
    if (event.durationTicks <= ppq / 4) shortNoteCount += 1
    if (
      typeof event.confidence === 'number' &&
      Number.isFinite(event.confidence) &&
      event.confidence < LOW_NOTE_CONFIDENCE
    ) {
      lowConfidenceCount += 1
    }
    polyphonyByTick.set(event.tick, (polyphonyByTick.get(event.tick) ?? 0) + 1)
  }
  const averagePitch = pitchSum / events.length
  const pitchRange = pitchMax - pitchMin
  const maxPolyphony = Math.max(0, ...Array.from(polyphonyByTick.values()))
  const spans = buildBarSpans(score, durationMaxTick)
  const barCount = Math.max(1, spans.length)
  const durationSec = tickToSec(durationMaxTick, ppq, tempoMap)
  const shortNoteRatio = shortNoteCount / events.length
  const { leaps: leapCount, transitions } = leapCountFor(events)
  const leapRatio = transitions > 0 ? leapCount / transitions : 0
  const averageNotesPerBar = events.length / barCount

  const densityNorm = clamp(averageNotesPerBar / 16, 0, 1)
  const chordNorm = clamp((maxPolyphony - 1) / 4, 0, 1)
  const fastNorm = clamp(shortNoteRatio, 0, 1)
  const leapNorm = clamp(leapRatio, 0, 1)
  const rangeNorm = clamp(pitchRange / 48, 0, 1)
  const score100 = Math.round(
    100 * (0.3 * densityNorm + 0.15 * chordNorm + 0.25 * fastNorm + 0.15 * leapNorm + 0.15 * rangeNorm),
  )
  const level: ScoreCoachDifficulty['level'] =
    score100 < 20 ? 1 : score100 < 40 ? 2 : score100 < 60 ? 3 : score100 < 80 ? 4 : 5
  const label = ['入门', '初级', '中级', '高级', '挑战'][level - 1]!
  const factors = [
    `平均每小节 ${averageNotesPerBar.toFixed(1)} 个音`,
    `最大同时发声 ${maxPolyphony} 个音`,
    `短时值（≤16 分音符）${Math.round(shortNoteRatio * 100)}%`,
    `大跳（>7 半音）${Math.round(leapRatio * 100)}%`,
    `音域 ${pitchRange} 个半音（${noteName(pitchMin)}–${noteName(pitchMax)}）`,
  ]
  if (lowConfidenceCount > 0) factors.push(`低置信音符 ${lowConfidenceCount} 个（黄色标记）`)
  const difficulty: ScoreCoachDifficulty = {
    level,
    label,
    score: score100,
    summary: `Lv.${level} ${label}（${score100}/100）：${barCount} 小节 / ${events.length} 音，平均每小节 ${averageNotesPerBar.toFixed(1)} 音${
      maxPolyphony > 1 ? `，最大同时 ${maxPolyphony} 音` : ''
    }。`,
    factors,
  }

  const metrics: ScoreCoachMetrics = {
    totalNotes: events.length,
    barCount,
    durationSec: round3(durationSec),
    tempo,
    ppq,
    pitchMin,
    pitchMax,
    averagePitch: round3(averagePitch),
    pitchRange,
    maxPolyphony,
    averageNotesPerBar: round3(averageNotesPerBar),
    shortNoteCount,
    shortNoteRatio: round3(shortNoteRatio),
    leapCount,
    leapRatio: round3(leapRatio),
    lowConfidenceCount,
    currentClef,
    currentKeyFifths,
    currentKeyMode,
  }

  const suggestions: ScoreCoachSuggestion[] = []
  const warnings: string[] = []
  const midiNotes = events.map((event) => toMidiNoteLike(score, event))
  const lenses = analyzeLenses(midiNotes)
  const topLens = lenses[0]
  if (topLens) {
    const lensFifths = fifthsForLens(topLens.tonic, topLens.modeId)
    if (lensFifths !== currentKeyFifths) {
      const lensKeyMode: 'major' | 'minor' = topLens.harmonyMode === 'minor' ? 'minor' : 'major'
      const confidence = clamp(0.5 + topLens.fit * 0.45, 0.5, 0.96)
      suggestions.push({
        id: `spelling:${lensFifths}:${lensKeyMode}`,
        kind: 'spelling',
        title: `按 ${topLens.label} 读谱`,
        description: `当前调号（fifths=${currentKeyFifths}）下，这段音符更接近 ${topLens.label}。建议按建议调号与拼写预览（仅乐谱视图，不改工程）。`,
        rationale: topLens.explanation,
        confidence: Math.round(confidence * 100) / 100,
        evidence: [
          `调内契合 ${Math.round(topLens.fit * 100)}%`,
          `当前调号 fifths=${currentKeyFifths}`,
          `建议 ${topLens.label} fifths=${lensFifths}`,
        ],
        view: {
          keyFifths: lensFifths,
          keyMode: lensKeyMode,
          spellingMode: 'auto',
        },
      })
    }
  }

  // 声部/谱号建议：宽音域或和弦优先建议双谱表左右手视图，否则在谱号与音区明显不匹配时建议换谱号
  if (pitchRange >= 24 && events.length >= 2) {
    const sortedByPitch = [...events].sort((a, b) => a.pitch - b.pitch || a.tick - b.tick)
    const candidateSplit = sortedByPitch[Math.floor(sortedByPitch.length / 2)]!.pitch
    const hasLower = events.some((event) => event.pitch < candidateSplit)
    const hasUpper = events.some((event) => event.pitch >= candidateSplit)
    if (hasLower && hasUpper) {
      suggestions.push({
        id: `voice:split:${candidateSplit}`,
        kind: 'voice',
        title: '建议按左右手 / 双谱表查看',
        description: `音域跨度 ${pitchRange} 个半音（${noteName(pitchMin)}–${noteName(pitchMax)}），可按音高 ${noteName(candidateSplit)} 分为高音谱表/低音谱表两个声部预览，便于分声部练习（仅视图，不改工程）。`,
        rationale: `音域跨度 >=24 半音或包含多声部时，双谱表更易读。`,
        confidence: 0.82,
        evidence: [
          `音域 ${noteName(pitchMin)}–${noteName(pitchMax)}（${pitchRange} 半音）`,
          `最大同时发声 ${maxPolyphony} 个音`,
          `分界音 ${noteName(candidateSplit)}`,
        ],
        view: { splitHands: { splitPitch: candidateSplit } },
      })
    }
  } else if (currentClef !== 'percussion') {
    const desiredClef: ScoreClef = averagePitch < 52 ? 'bass' : averagePitch > 68 ? 'treble' : currentClef
    if (desiredClef !== currentClef) {
      suggestions.push({
        id: `voice:clef:${desiredClef}`,
        kind: 'voice',
        title: `建议使用${desiredClef === 'bass' ? '低音谱号' : '高音谱号'}`,
        description: `当前平均音高约 ${noteName(Math.round(averagePitch))}，${desiredClef === 'bass' ? '主要位于低音区，低音谱号可减少加线' : '主要位于高音区，高音谱号更易读'}（仅乐谱视图，不改工程）。`,
        rationale: '谱号与音区匹配可减少加线、提高读谱效率。',
        confidence: 0.86,
        evidence: [`平均音高 ${noteName(Math.round(averagePitch))}`, `音域 ${noteName(pitchMin)}–${noteName(pitchMax)}`],
        view: { clef: desiredClef },
      })
    }
  }

  // 练习建议：按小节计算难度分，取最难的 1–2 个小节建议慢速循环
  const barStats: Array<{
    span: ScoreBarSpan
    events: ScoreEvent[]
    barScore: number
  }> = []
  for (const span of spans) {
    const barEvents = events.filter(
      (event) => event.tick >= span.startTick && event.tick < span.endTick,
    )
    if (barEvents.length === 0) continue
    const barShort = barEvents.filter((event) => event.durationTicks <= ppq / 4).length
    const barLeaps = leapCountFor(barEvents).leaps
    const maxPoly = Math.max(
      0,
      ...Array.from(
        barEvents.reduce((map, event) => {
          map.set(event.tick, (map.get(event.tick) ?? 0) + 1)
          return map
        }, new Map<number, number>()),
      ).map(([, count]) => count),
    )
    const barScore = barEvents.length + barShort * 1.5 + barLeaps * 2 + Math.max(0, maxPoly - 1) * 1.5
    barStats.push({ span, events: barEvents, barScore })
  }
  barStats.sort((a, b) => b.barScore - a.barScore || a.span.index - b.span.index)
  const topBarScore = Math.max(1, barStats[0]?.barScore ?? 1)
  const ratio = clamp(options.practiceTempoRatio ?? 0.65, 0.35, 1)
  const suggestedTempo = Math.max(20, Math.round((tempo * ratio) / 5) * 5)
  for (const stat of barStats.slice(0, 2)) {
    const barShort = stat.events.filter((event) => event.durationTicks <= ppq / 4).length
    const barLeaps = leapCountFor(stat.events).leaps
    const evidence: string[] = [`本小节 ${stat.events.length} 个音`]
    if (barShort > 0) evidence.push(`短时值 ${barShort} 个`)
    if (barLeaps > 0) evidence.push(`大跳 ${barLeaps} 处`)
    const confidence = clamp(0.6 + (stat.barScore / topBarScore) * 0.3, 0.55, 0.95)
    suggestions.push({
      id: `practice:bar:${stat.span.index + 1}`,
      kind: 'practice',
      title: `慢练第 ${stat.span.number} 小节`,
      description: `建议循环第 ${stat.span.number} 小节，以约 ${suggestedTempo} BPM（当前 ${tempo} BPM 的 ${Math.round(ratio * 100)}%）慢速分句练习，稳定后再逐步回到原速。`,
      rationale: '按小节密度、短时值与旋律大跳综合排序，优先练习最难小节。',
      confidence: Math.round(confidence * 100) / 100,
      evidence,
      barRange: [stat.span.number, stat.span.number],
      rangeTicks: { startTick: stat.span.startTick, endTick: stat.span.endTick },
      suggestedTempo,
    })
  }

  if (suggestions.length === 0) {
    warnings.push('当前片段较简单，未生成额外建议；可直接查看难度摘要并循环练习。')
  }

  return { difficulty, metrics, suggestions, warnings }
}

function keyFifthsFromProjectKey(key: ProjectKey): number {
  const rootPc: Record<string, number> = {
    C: 0,
    D: 2,
    E: 4,
    'F#': 6,
    G: 7,
    A: 9,
    B: 11,
  }
  const pc = rootPc[key.root] ?? 0
  return key.mode === 'minor'
    ? (MAJOR_FIFTHS_BY_PC[(pc + 3) % 12] ?? 0)
    : (MAJOR_FIFTHS_BY_PC[pc] ?? 0)
}

export function mergeCoachViewPatches(
  patches: Array<ScoreCoachViewPatch | null | undefined>,
): ScoreCoachViewPatch {
  const out: ScoreCoachViewPatch = {}
  for (const patch of patches) {
    if (!patch) continue
    if (patch.keyFifths !== undefined) out.keyFifths = patch.keyFifths
    if (patch.keyMode !== undefined) out.keyMode = patch.keyMode
    if (patch.spellingMode !== undefined) out.spellingMode = patch.spellingMode
    if (patch.clef !== undefined) out.clef = patch.clef
    if (patch.splitHands !== undefined) out.splitHands = { ...patch.splitHands }
  }
  return out
}

/**
 * 根据已接受建议与当前预览建议合并出视图补丁；预览覆盖已接受补丁（仅视图，不写工程）。
 */
export function buildCoachViewPatch(
  report: ScoreCoachReport,
  acceptedIds: readonly string[],
  previewId: string | null,
): ScoreCoachViewPatch {
  const accepted = report.suggestions
    .filter((suggestion) => acceptedIds.includes(suggestion.id))
    .map((suggestion) => suggestion.view)
  const preview =
    previewId === null
      ? null
      : report.suggestions.find((suggestion) => suggestion.id === previewId)?.view ?? null
  return mergeCoachViewPatches([...accepted, preview])
}

/**
 * 将建议视图补丁应用到 ScoreDocument 的克隆（仅用于乐谱视图预览/接受，不写工程）：
 * 调号/拼写重拼、谱号切换、按音高分为高/低音双谱表（左右手视图）。
 */
export function applyCoachViewPatch(
  score: ScoreDocument,
  patch: ScoreCoachViewPatch | null | undefined,
): ScoreDocument {
  if (!patch) return score
  const hasPatch =
    patch.keyFifths !== undefined ||
    patch.keyMode !== undefined ||
    patch.spellingMode !== undefined ||
    patch.clef !== undefined ||
    patch.splitHands !== undefined
  if (!hasPatch) return score
  const doc: ScoreDocument = structuredClone(score)
  const currentKey = doc.keySignatures[0] ?? { tick: 0, fifths: 0, mode: 'major' as const }
  const fifths = clamp(Math.round(patch.keyFifths ?? currentKey.fifths), -7, 7)
  const keyMode: 'major' | 'minor' =
    patch.keyMode ?? (currentKey.mode === 'minor' ? 'minor' : 'major')
  if (patch.keyFifths !== undefined || patch.keyMode !== undefined) {
    doc.keySignatures = normalizeKeySigMap([{ tick: 0, fifths, mode: keyMode }], {
      fifths,
      mode: keyMode,
    })
  }
  if (patch.spellingMode !== undefined || patch.keyFifths !== undefined) {
    const mode = patch.spellingMode ?? 'auto'
    const spellingFifths =
      mode === 'flats' ? -1 : mode === 'sharps' ? 0 : fifths
    for (const part of doc.parts) {
      for (const staff of part.staves) {
        for (const voice of staff.voices) {
          for (const event of voice.events) {
            event.spelling = spellPitch(event.pitch, spellingFifths)
          }
        }
      }
    }
  }
  if (patch.splitHands && doc.parts.length > 0) {
    const part = doc.parts[0]!
    const allEvents = part.staves.flatMap((staff) => staff.voices.flatMap((voice) => voice.events))
    const splitPitch = Math.round(patch.splitHands.splitPitch)
    const upperEvents = allEvents
      .filter((event) => event.pitch >= splitPitch)
      .map((event) => ({ ...event, staff: 0, voice: 0 }))
    const lowerEvents = allEvents
      .filter((event) => event.pitch < splitPitch)
      .map((event) => ({ ...event, staff: 1, voice: 0 }))
    if (upperEvents.length > 0 && lowerEvents.length > 0) {
      const upper = createScoreStaff('treble', {
        id: `${part.id}_upper`,
        voices: [createScoreVoice(`${part.id}_upper_v1`, upperEvents)],
      })
      const lower = createScoreStaff('bass', {
        id: `${part.id}_lower`,
        voices: [createScoreVoice(`${part.id}_lower_v1`, lowerEvents)],
      })
      part.staves = [upper, lower]
    }
  } else if (patch.clef && doc.parts.length > 0 && doc.parts[0]!.staves.length > 0) {
    doc.parts[0]!.staves[0]!.clef = patch.clef
  }
  return doc
}

/** 仅用于测试/调试：当前建议是否针对低置信音符。 */
export function coachHasLowConfidence(score: ScoreDocument): boolean {
  return flattenEvents(score).some(
    (event) =>
      typeof event.confidence === 'number' &&
      Number.isFinite(event.confidence) &&
      event.confidence < LOW_NOTE_CONFIDENCE,
  )
}

/** 导出给 UI 显示当前 score 调性拼写基准（与 keySignatureAlters 一致）。 */
export function scoreKeyAlterSummary(score: ScoreDocument): string {
  const fifths = score.keySignatures[0]?.fifths ?? 0
  const alters = keySignatureAlters(fifths)
  return Object.entries(alters)
    .filter(([, value]) => value !== 0)
    .map(([step, value]) => `${step}${value > 0 ? '#' : 'b'}`)
    .join(' ')
}
