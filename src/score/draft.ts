// 正向抓谱草稿（A3）：TranscriptionResult → 可预览/修改的 ScoreDraft + ScoreDocument。
// 纯本地确定性计算；草稿不写工程，只有 UI 明确接受才写入 MIDI clip（单次提交/撤销）。

import {
  LOW_NOTE_CONFIDENCE,
  genId,
  type MidiNote,
  type ProjectKey,
  type TimeSignature,
} from '../audio/Clip'
import type { TranscribeQuantize, TranscriptionResult } from '../audio/transcribe'
import { analyzeLenses, noteName, type LensCandidate } from '../audio/theory'
import {
  createScoreDocument,
  createScoreEvent,
  createScorePart,
  createScoreStaff,
  createScoreVoice,
  type PitchSpelling,
  type ScoreClef,
  type ScoreDocument,
} from './model'
import { projectKeyToFifths, spellPitch } from './spell'
import {
  DEFAULT_PPQ,
  normalizeKeySigMap,
  normalizePpq,
  normalizeTempoMap,
  normalizeTimeSigMap,
  parseTimeSignature,
  secToTick,
} from './time'
import { scoreToPerformance } from './performanceAdapter'

export type DraftSpellingMode = 'auto' | 'sharps' | 'flats'

export interface ScoreDraftAdjustments {
  /** 网格对齐后的整体时间偏移（秒，-2..2） */
  quantizeShift?: number
  /** 量化强度 0..1；1 完全对齐网格，0 保留原始时间 */
  quantizeStrength?: number
  spellingMode?: DraftSpellingMode
}

export interface ScoreDraftKeyChoice {
  id: string
  label: string
  tonic: number
  modeId: string
  modeName: string
  fifths: number
  keyMode: 'major' | 'minor'
  fit: number
  explanation: string
  /** 能无损映射到工程 ProjectKey 时提供 */
  projectKey?: ProjectKey
}

export interface ScoreDraftDiagnostic {
  noteId?: string
  severity: 'info' | 'warning'
  message: string
}

export interface ScoreDraft {
  id: string
  result: TranscriptionResult
  tempo: number
  timeSignature: TimeSignature
  quantize: TranscribeQuantize
  keySuggestion?: ProjectKey
  keyCandidates: ScoreDraftKeyChoice[]
  selectedKey: ScoreDraftKeyChoice
  score: ScoreDocument
  /** 当前草稿音符（量化后、可逐音修改；confidence 保留/修正后清除） */
  notes: MidiNote[]
  /** 量化前原始音符，供原始时间/量化后对比 */
  originalNotes: MidiNote[]
  duration: number
  adjustments: ScoreDraftAdjustments
  warnings: string[]
  diagnostics: ScoreDraftDiagnostic[]
  lowConfidenceNoteIds: string[]
}

export interface BuildScoreDraftOptions {
  id?: string
  tempo?: number
  timeSignature?: TimeSignature
  quantize?: TranscribeQuantize
  quantizeStrength?: number
  quantizeShift?: number
  /** 手动指定工程调性（优先于自动建议） */
  key?: ProjectKey
  /** 选择 keyCandidates 中的候选调性（优先于 key） */
  keyCandidateId?: string
  spellingMode?: DraftSpellingMode
  lowConfidenceThreshold?: number
  title?: string
  partName?: string
  sourceName?: string
  clef?: ScoreClef
}

export interface RestyleScoreDraftOptions {
  key?: ProjectKey
  keyCandidateId?: string
  spellingMode?: DraftSpellingMode
}

export interface UpdateScoreDraftNotePatch {
  pitch?: number
  velocity?: number
  startSec?: number
  durationSec?: number
}

const ROOT_PC: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  'F#': 6,
  G: 7,
  A: 9,
  B: 11,
}

// 各主音大调对应五度圈位置（C, Db, D, Eb, E, F, F#, G, Ab, A, Bb, B）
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

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function clampTempo(value: number | undefined, fallback = 120): number {
  return clamp(round3(finiteOr(value, fallback)), 20, 300)
}

function normalizeTimeSig(value: unknown): TimeSignature {
  const sig = parseTimeSignature(value as TimeSignature, { beats: 4, beatType: 4 })
  return `${sig.beats}/${sig.beatType}` as TimeSignature
}

function spacingForQuantize(quantize: TranscribeQuantize, tempo: number): number {
  if (quantize === 'off') return 0
  const beat = 60 / Math.max(20, tempo)
  if (quantize === '1/4') return beat
  if (quantize === '1/8') return beat / 2
  return beat / 4
}

function cloneNote(note: MidiNote, fallbackId: string): MidiNote {
  const out: MidiNote = {
    id: typeof note.id === 'string' && note.id.trim() ? note.id : fallbackId,
    pitch: clamp(Math.round(finiteOr(note.pitch, 60)), 0, 127),
    velocity: clamp(Math.round(finiteOr(note.velocity, 96)), 1, 127),
    startSec: Math.max(0, round3(finiteOr(note.startSec, 0))),
    durationSec: Math.max(0.02, round3(finiteOr(note.durationSec, 0.02))),
  }
  if (typeof note.confidence === 'number' && Number.isFinite(note.confidence)) {
    out.confidence = clamp(Math.round(note.confidence * 100) / 100, 0, 1)
  }
  return out
}

function normalizeSourceNotes(result: TranscriptionResult): MidiNote[] {
  const source =
    result.rawNotes && result.rawNotes.length > 0 ? result.rawNotes : result.notes
  const usedIds = new Set<string>()
  return source
    .map((note, index) => {
      let id = typeof note.id === 'string' && note.id.trim() ? note.id : `raw_${index + 1}`
      while (usedIds.has(id)) id = `${id}_${index + 1}`
      usedIds.add(id)
      return cloneNote(note, id)
    })
    .sort(
      (a, b) =>
        a.startSec - b.startSec ||
        a.pitch - b.pitch ||
        a.durationSec - b.durationSec ||
        a.id.localeCompare(b.id),
    )
}

function alignNotes(
  source: MidiNote[],
  options: {
    tempo: number
    quantize: TranscribeQuantize
    strength: number
    shiftSec: number
  },
): MidiNote[] {
  const step = spacingForQuantize(options.quantize, options.tempo)
  if (step <= 0) {
    return source.map((note) => ({ ...note })).sort(
      (a, b) =>
        a.startSec - b.startSec ||
        a.pitch - b.pitch ||
        a.durationSec - b.durationSec ||
        a.id.localeCompare(b.id),
    )
  }
  const strength = clamp(options.strength, 0, 1)
  const shift = clamp(options.shiftSec, -2, 2)
  return source
    .map((note) => {
      const gridStart = Math.max(0, Math.round(note.startSec / step) * step)
      const alignedStart =
        note.startSec + (gridStart - note.startSec) * strength + shift
      const startSec = Math.max(0, round3(alignedStart))
      const gridDur = Math.max(step * 0.5, Math.round(note.durationSec / step) * step)
      const alignedDur = note.durationSec + (gridDur - note.durationSec) * strength
      const durationSec = Math.max(0.02, round3(alignedDur))
      return {
        ...note,
        startSec,
        durationSec,
      }
    })
    .sort(
      (a, b) =>
        a.startSec - b.startSec ||
        a.pitch - b.pitch ||
        a.durationSec - b.durationSec ||
        a.id.localeCompare(b.id),
    )
}

function fifthsForTonicAndMode(tonic: number, modeId: string): number {
  const t = ((Math.round(tonic) % 12) + 12) % 12
  const offset = MODE_MAJOR_OFFSETS[modeId] ?? 0
  const majorTonic = (((t + offset) % 12) + 12) % 12
  return MAJOR_FIFTHS_BY_PC[majorTonic] ?? 0
}

function projectKeyChoice(key: ProjectKey): ScoreDraftKeyChoice {
  const tonic = ROOT_PC[key.root] ?? 0
  const fifths =
    key.mode === 'minor'
      ? (MAJOR_FIFTHS_BY_PC[(tonic + 3) % 12] ?? 0)
      : (MAJOR_FIFTHS_BY_PC[tonic] ?? 0)
  const modeName = key.mode === 'minor' ? '小调' : '大调'
  return {
    id: `key:${key.root}:${key.mode}`,
    label: `${key.root} ${modeName}`,
    tonic,
    modeId: key.mode,
    modeName,
    fifths,
    keyMode: key.mode,
    fit: 1,
    explanation: `手动选择 ${key.root} ${modeName}。`,
    projectKey: { ...key },
  }
}

function lensToKeyChoice(lens: LensCandidate): ScoreDraftKeyChoice {
  const fifths = fifthsForTonicAndMode(lens.tonic, lens.modeId)
  const keyMode: 'major' | 'minor' = lens.harmonyMode === 'minor' ? 'minor' : 'major'
  let projectKey: ProjectKey | undefined
  if (lens.modeId === 'major' || lens.modeId === 'minor') {
    const rootEntry = (
      [
        ['C', 0],
        ['D', 2],
        ['E', 4],
        ['F#', 6],
        ['G', 7],
        ['A', 9],
        ['B', 11],
      ] as Array<[ProjectKey['root'], number]>
    ).find(([, pc]) => pc === lens.tonic)
    if (rootEntry) {
      const pk: ProjectKey = { root: rootEntry[0], mode: lens.modeId }
      if (projectKeyToFifths(pk) === fifths) projectKey = pk
    }
  }
  const choice: ScoreDraftKeyChoice = {
    id: lens.id,
    label: lens.label,
    tonic: lens.tonic,
    modeId: lens.modeId,
    modeName: lens.modeName,
    fifths,
    keyMode,
    fit: lens.fit,
    explanation: lens.explanation,
  }
  if (projectKey) choice.projectKey = projectKey
  return choice
}

const DEFAULT_KEY_CHOICE: ScoreDraftKeyChoice = {
  id: 'lens:0:major',
  label: 'C 大调',
  tonic: 0,
  modeId: 'major',
  modeName: '大调',
  fifths: 0,
  keyMode: 'major',
  fit: 0,
  explanation: '没有足够音符推断调性，使用默认 C 大调。',
  projectKey: { root: 'C', mode: 'major' },
}

function buildKeyCandidates(sourceNotes: MidiNote[]): ScoreDraftKeyChoice[] {
  const lenses = analyzeLenses(sourceNotes)
  const choices = lenses.map(lensToKeyChoice)
  if (choices.length === 0) return [{ ...DEFAULT_KEY_CHOICE }]
  return choices
}

function buildDraftScore(
  notes: MidiNote[],
  params: {
    id?: string
    tempo: number
    timeSignature: TimeSignature
    key: ScoreDraftKeyChoice
    spellingMode: DraftSpellingMode
    title?: string
    partName?: string
    clef?: ScoreClef
  },
): ScoreDocument {
  const ppq = normalizePpq(DEFAULT_PPQ)
  const tempo = clampTempo(params.tempo)
  const timeSignature = normalizeTimeSig(params.timeSignature)
  const tempoMap = normalizeTempoMap([{ tick: 0, bpm: tempo }], tempo)
  const timeSigMap = normalizeTimeSigMap(
    [
      {
        tick: 0,
        beats: parseTimeSignature(timeSignature).beats,
        beatType: parseTimeSignature(timeSignature).beatType,
      },
    ],
    timeSignature,
  )
  const fifths = clamp(Math.round(finiteOr(params.key.fifths, 0)), -7, 7)
  const keyMode = params.key.keyMode
  const keySignatures = normalizeKeySigMap(
    [{ tick: 0, fifths, mode: keyMode }],
    { fifths, mode: keyMode },
  )
  const spellingFifths =
    params.spellingMode === 'flats' ? -1 : params.spellingMode === 'sharps' ? 0 : fifths
  const spellingFor = (pitch: number): PitchSpelling =>
    spellPitch(pitch, spellingFifths)

  const events = notes.map((note) => {
    const startTick = secToTick(note.startSec, ppq, tempoMap)
    const endTick = Math.max(
      startTick + 1,
      secToTick(note.startSec + note.durationSec, ppq, tempoMap),
    )
    return createScoreEvent({
      tick: startTick,
      durationTicks: endTick - startTick,
      pitch: note.pitch,
      velocity: note.velocity,
      confidence: note.confidence,
      voice: 0,
      staff: 0,
      spelling: spellingFor(note.pitch),
      provenance: 'transcription',
    })
  })

  const avgPitch =
    notes.length > 0
      ? notes.reduce((sum, note) => sum + note.pitch, 0) / notes.length
      : 60
  const clef = params.clef ?? (avgPitch < 52 ? 'bass' : 'treble')
  const staff = createScoreStaff(clef, {
    id: 'staff_1',
    voices: [createScoreVoice('voice_1', events)],
  })
  const part = createScorePart(params.partName ?? '抓谱草稿', {
    id: 'part_1',
    staves: [staff],
  })
  const doc = createScoreDocument({
    id: params.id,
    ppq,
    tempoBpm: tempo,
    timeSignature,
    keyFifths: fifths,
    keyMode,
    title: params.title ?? params.partName ?? '抓谱草稿',
    parts: [part],
  })
  doc.tempoMap = tempoMap
  doc.timeSigMap = timeSigMap
  doc.keySignatures = keySignatures
  return doc
}

function buildDraftDiagnostics(
  result: TranscriptionResult,
  notes: MidiNote[],
  quantize: TranscribeQuantize,
  threshold: number,
): {
  warnings: string[]
  diagnostics: ScoreDraftDiagnostic[]
  lowConfidenceNoteIds: string[]
} {
  const lowNotes = notes.filter(
    (note) =>
      typeof note.confidence === 'number' &&
      Number.isFinite(note.confidence) &&
      note.confidence < threshold,
  )
  const diagnostics: ScoreDraftDiagnostic[] = lowNotes.map((note) => ({
    noteId: note.id,
    severity: 'warning',
    message: `低置信音符 ${noteName(note.pitch)}（置信度 ${Math.round((note.confidence ?? 0) * 100)}%，低于 ${Math.round(threshold * 100)}%）：建议试听并核对音高/时值`,
  }))
  if (quantize === 'off') {
    diagnostics.push({
      severity: 'info',
      message: '未启用网格量化：谱面节奏按原始识别时间近似，可能较难读。',
    })
  }
  const warnings: string[] = []
  const pushWarning = (message: string) => {
    if (message && !warnings.includes(message)) warnings.push(message)
  }
  for (const warning of result.warnings) {
    // 旧结果里的低置信数量可能因草稿修正而过期，下面按当前草稿重新生成
    if (!warning.includes('低置信')) pushWarning(warning)
  }
  if (notes.length === 0) {
    pushWarning('没有可生成谱面的音符；可返回重新识别或调整参数。')
  }
  if (lowNotes.length > 0) {
    pushWarning(
      `有 ${lowNotes.length} 个低置信音符（谱面/草稿以黄色标出），建议逐音试听修正；手动修正后置信标记会清除。`,
    )
  }
  return {
    warnings,
    diagnostics,
    lowConfidenceNoteIds: lowNotes.map((note) => note.id),
  }
}

function effectiveDuration(result: TranscriptionResult, ...groups: MidiNote[][]): number {
  let maxEnd = Number.isFinite(result.duration) ? Math.max(0, result.duration) : 0
  for (const group of groups) {
    for (const note of group) {
      maxEnd = Math.max(maxEnd, note.startSec + note.durationSec)
    }
  }
  return round3(maxEnd)
}

/**
 * 从转写结果生成抓谱草稿：保留原始音符、对齐拍网格（可量化强度/偏移）、
 * 用 theory.ts analyzeLenses 给出调性建议并映射拼写、标记低置信音符与诊断原因。
 * 不修改转录结果，不写工程。
 */
export function buildScoreDraft(
  result: TranscriptionResult,
  options: BuildScoreDraftOptions = {},
): ScoreDraft {
  const sourceNotes = normalizeSourceNotes(result)
  const tempo = clampTempo(options.tempo, 120)
  const timeSignature = normalizeTimeSig(options.timeSignature ?? '4/4')
  const quantize = options.quantize ?? (result.quantize === 'off' ? '1/16' : result.quantize)
  const quantizeStrength = clamp(finiteOr(options.quantizeStrength, 1), 0, 1)
  const quantizeShift = clamp(finiteOr(options.quantizeShift, 0), -2, 2)
  const lowThreshold = clamp(finiteOr(options.lowConfidenceThreshold, LOW_NOTE_CONFIDENCE), 0, 1)
  const spellingMode: DraftSpellingMode =
    options.spellingMode === 'sharps' || options.spellingMode === 'flats'
      ? options.spellingMode
      : 'auto'

  const autoCandidates = buildKeyCandidates(sourceNotes)
  const manualKey = options.key ? projectKeyChoice(options.key) : null
  const keyCandidates = manualKey
    ? [manualKey, ...autoCandidates.filter((candidate) => candidate.id !== manualKey.id)]
    : autoCandidates
  const selectedKey =
    (options.keyCandidateId
      ? keyCandidates.find((candidate) => candidate.id === options.keyCandidateId)
      : undefined) ??
    manualKey ??
    keyCandidates[0]!
  const keySuggestion =
    autoCandidates[0]?.projectKey ?? DEFAULT_KEY_CHOICE.projectKey

  const notes = alignNotes(sourceNotes, {
    tempo,
    quantize,
    strength: quantizeStrength,
    shiftSec: quantizeShift,
  })
  const duration = effectiveDuration(result, sourceNotes, notes)
  const title = options.title ?? options.sourceName ?? '抓谱草稿'
  const partName = options.partName ?? options.sourceName ?? '抓谱草稿'
  const score = buildDraftScore(notes, {
    tempo,
    timeSignature,
    key: selectedKey,
    spellingMode,
    title,
    partName,
    clef: options.clef,
  })
  const analyzed = buildDraftDiagnostics(result, notes, quantize, lowThreshold)

  const draft: ScoreDraft = {
    id: options.id ?? genId('score_draft'),
    result,
    tempo,
    timeSignature,
    quantize,
    keyCandidates,
    selectedKey,
    score,
    notes,
    originalNotes: sourceNotes,
    duration,
    adjustments: {
      quantizeStrength,
      quantizeShift,
      spellingMode,
    },
    warnings: analyzed.warnings,
    diagnostics: analyzed.diagnostics,
    lowConfidenceNoteIds: analyzed.lowConfidenceNoteIds,
  }
  if (keySuggestion) draft.keySuggestion = keySuggestion
  return draft
}

/** 谱面草稿 → 演奏音符（MidiNote[]）；接受写入 MIDI clip 与试听都走此路径。 */
export function scoreDraftToMidiNotes(
  draft: ScoreDraft,
): ReturnType<typeof scoreToPerformance> {
  return scoreToPerformance(draft.score)
}

/** 只改调性/拼写方式：保留当前草稿音符（含逐音修正与已清除的置信标记），重建候选谱面。 */
export function restyleScoreDraft(
  draft: ScoreDraft,
  patch: RestyleScoreDraftOptions,
): ScoreDraft {
  const autoCandidates = buildKeyCandidates(draft.originalNotes)
  let keyCandidates = draft.keyCandidates.length > 0 ? draft.keyCandidates : autoCandidates
  let selectedKey = draft.selectedKey
  if (patch.key) {
    const manual = projectKeyChoice(patch.key)
    keyCandidates = [manual, ...keyCandidates.filter((candidate) => candidate.id !== manual.id)]
    selectedKey = manual
  } else if (patch.keyCandidateId) {
    selectedKey =
      keyCandidates.find((candidate) => candidate.id === patch.keyCandidateId) ?? selectedKey
  }
  const spellingMode: DraftSpellingMode =
    patch.spellingMode === 'sharps' || patch.spellingMode === 'flats'
      ? patch.spellingMode
      : patch.spellingMode === 'auto'
        ? 'auto'
        : (draft.adjustments.spellingMode ?? 'auto')
  const score = buildDraftScore(draft.notes, {
    id: draft.score.id,
    tempo: draft.tempo,
    timeSignature: draft.timeSignature,
    key: selectedKey,
    spellingMode,
    title: draft.score.metadata?.title,
    partName: draft.score.parts[0]?.name ?? '抓谱草稿',
    clef: draft.score.parts[0]?.staves[0]?.clef,
  })
  const threshold = LOW_NOTE_CONFIDENCE
  const analyzed = buildDraftDiagnostics(draft.result, draft.notes, draft.quantize, threshold)
  const next: ScoreDraft = {
    ...draft,
    keyCandidates,
    selectedKey,
    score,
    adjustments: { ...draft.adjustments, spellingMode },
    warnings: analyzed.warnings,
    diagnostics: analyzed.diagnostics,
    lowConfidenceNoteIds: analyzed.lowConfidenceNoteIds,
  }
  return next
}

/**
 * 逐音修正：修改音高/起点/时值会清除该音的 confidence（视为人工核对），
 * 仅改 velocity 保留 confidence；随后重建 ScoreDocument、低置信列表与诊断。
 */
export function updateScoreDraftNote(
  draft: ScoreDraft,
  noteId: string,
  patch: UpdateScoreDraftNotePatch,
): ScoreDraft {
  const index = draft.notes.findIndex((note) => note.id === noteId)
  if (index < 0) return draft
  const old = draft.notes[index]!
  const nextNote: MidiNote = { ...old }
  if (patch.pitch !== undefined && Number.isFinite(patch.pitch)) {
    nextNote.pitch = clamp(Math.round(patch.pitch), 0, 127)
  }
  if (patch.velocity !== undefined && Number.isFinite(patch.velocity)) {
    nextNote.velocity = clamp(Math.round(patch.velocity), 1, 127)
  }
  if (patch.startSec !== undefined && Number.isFinite(patch.startSec)) {
    nextNote.startSec = Math.max(0, round3(patch.startSec))
  }
  if (patch.durationSec !== undefined && Number.isFinite(patch.durationSec)) {
    nextNote.durationSec = Math.max(0.02, round3(patch.durationSec))
  }
  const contentChanged =
    nextNote.pitch !== old.pitch ||
    nextNote.startSec !== old.startSec ||
    nextNote.durationSec !== old.durationSec
  if (contentChanged) delete nextNote.confidence
  const notes = draft.notes.map((note, i) => (i === index ? nextNote : note))
  const duration = round3(
    Math.max(
      draft.duration,
      ...notes.map((note) => note.startSec + note.durationSec),
    ),
  )
  const score = buildDraftScore(notes, {
    id: draft.score.id,
    tempo: draft.tempo,
    timeSignature: draft.timeSignature,
    key: draft.selectedKey,
    spellingMode: draft.adjustments.spellingMode ?? 'auto',
    title: draft.score.metadata?.title,
    partName: draft.score.parts[0]?.name ?? '抓谱草稿',
    clef: draft.score.parts[0]?.staves[0]?.clef,
  })
  const analyzed = buildDraftDiagnostics(draft.result, notes, draft.quantize, LOW_NOTE_CONFIDENCE)
  return {
    ...draft,
    score,
    notes,
    duration,
    warnings: analyzed.warnings,
    diagnostics: analyzed.diagnostics,
    lowConfidenceNoteIds: analyzed.lowConfidenceNoteIds,
  }
}

/** 当前草稿对应的调式候选说明（UI 展示/测试辅助）。 */
export function describeScoreDraft(draft: ScoreDraft): string {
  return `${draft.selectedKey.label} · ${draft.tempo} BPM · ${draft.timeSignature} · ${
    draft.quantize === 'off' ? '不量化' : draft.quantize
  } · ${draft.notes.length} 音符 · 低置信 ${draft.lowConfidenceNoteIds.length}`
}
