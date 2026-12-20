import { genId, type MidiNote } from './Clip'

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const

export function pitchClassName(pc: number): string {
  return NOTE_NAMES[((pc % 12) + 12) % 12]!
}

export function noteName(pitch: number): string {
  return `${pitchClassName(pitch)}${Math.floor(pitch / 12) - 1}`
}

interface ModeDef {
  id: string
  name: string
  intervals: number[]
  harmonyMode: 'major' | 'minor' | 'dorian' | 'mixolydian'
}

const MODE_DEFS: ModeDef[] = [
  { id: 'major', name: '大调', intervals: [0, 2, 4, 5, 7, 9, 11], harmonyMode: 'major' },
  { id: 'minor', name: '自然小调', intervals: [0, 2, 3, 5, 7, 8, 10], harmonyMode: 'minor' },
  { id: 'dorian', name: 'Dorian', intervals: [0, 2, 3, 5, 7, 9, 10], harmonyMode: 'dorian' },
  { id: 'mixolydian', name: 'Mixolydian', intervals: [0, 2, 4, 5, 7, 9, 10], harmonyMode: 'mixolydian' },
  { id: 'lydian', name: 'Lydian', intervals: [0, 2, 4, 6, 7, 9, 11], harmonyMode: 'major' },
  { id: 'phrygian', name: 'Phrygian', intervals: [0, 1, 3, 5, 7, 8, 10], harmonyMode: 'minor' },
  { id: 'locrian', name: 'Locrian', intervals: [0, 1, 3, 5, 6, 8, 10], harmonyMode: 'minor' },
  { id: 'harmonicMinor', name: '和声小调', intervals: [0, 2, 3, 5, 7, 8, 11], harmonyMode: 'minor' },
  { id: 'melodicMinor', name: '旋律小调', intervals: [0, 2, 3, 5, 7, 9, 11], harmonyMode: 'minor' },
  { id: 'pentatonic', name: '五声音阶', intervals: [0, 2, 4, 7, 9], harmonyMode: 'major' },
  { id: 'blues', name: '布鲁斯', intervals: [0, 3, 5, 6, 7, 10], harmonyMode: 'minor' },
]

export function getModeCatalog(): Array<{ id: string; name: string }> {
  return MODE_DEFS.map((m) => ({ id: m.id, name: m.name }))
}

/** 供 AI 策略层按 tonic(0-11)+modeId 构造读法；无效返回 null。 */
export function createTheoryLens(tonic: number, modeId: string): TheoryLens | null {
  const t = Math.round(tonic)
  if (!Number.isFinite(t) || t < 0 || t > 11) return null
  const mode = MODE_DEFS.find((m) => m.id === modeId)
  if (!mode) return null
  return buildLens(t, mode)
}

const HARMONY_INTERVALS: Record<ModeDef['harmonyMode'], number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
}

export interface TheoryLens {
  id: string
  tonic: number
  modeId: string
  label: string
  modeName: string
  intervals: number[]
  pcs: number[]
  harmonyMode: ModeDef['harmonyMode']
}

export interface LensCandidate extends TheoryLens {
  fit: number
  explanation: string
}

function buildLens(tonic: number, mode: ModeDef): TheoryLens {
  const pcs = mode.intervals.map((i) => (tonic + i) % 12)
  return {
    id: `lens:${tonic}:${mode.id}`,
    tonic,
    modeId: mode.id,
    modeName: mode.name,
    label: `${pitchClassName(tonic)} ${mode.name}`,
    intervals: mode.intervals,
    pcs,
    harmonyMode: mode.harmonyMode,
  }
}

export function defaultLens(): TheoryLens {
  return buildLens(0, MODE_DEFS[0]!)
}

/** 根据一段音符给出 2–3 个候选调式读法；不修改音符。 */
export function analyzeLenses(notes: MidiNote[]): LensCandidate[] {
  if (notes.length === 0) return []
  const ordered = [...notes].sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)
  const last = ordered[ordered.length - 1]!
  const first = ordered[0]!
  const total = notes.reduce((sum, n) => sum + Math.max(0.05, n.durationSec), 0)
  const scored: Array<{ candidate: LensCandidate; score: number }> = []

  for (let tonic = 0; tonic < 12; tonic++) {
    for (const mode of MODE_DEFS) {
      const lens = buildLens(tonic, mode)
      const pcs = new Set(lens.pcs)
      let inWeight = 0
      for (const n of notes) {
        if (pcs.has(((n.pitch % 12) + 12) % 12)) inWeight += Math.max(0.05, n.durationSec)
      }
      const fit = total > 0 ? inWeight / total : 0
      const lastPc = ((last.pitch % 12) + 12) % 12
      const firstPc = ((first.pitch % 12) + 12) % 12
      let score = fit * 0.8
      if (lastPc === tonic) score += 0.14
      else if (pcs.has(lastPc)) score += 0.05
      if (firstPc === tonic) score += 0.04
      if (mode.id === 'major' || mode.id === 'minor') score += 0.02
      const ending =
        lastPc === tonic
          ? '结尾落在主音，收束感强'
          : pcs.has(lastPc)
            ? `结尾在调内的 ${noteName(last.pitch)}`
            : `结尾 ${noteName(last.pitch)} 在调外，带离调色彩`
      scored.push({
        candidate: {
          ...lens,
          fit,
          explanation: `${Math.round(fit * 100)}% 的音在调内；${ending}。`,
        },
        score,
      })
    }
  }

  const sorted = scored.sort((a, b) => b.score - a.score)
  // 候选读法尽量给出不同的主音，避免三个都是同一个主音的近亲调式；
  // 这样“多透镜/保持暧昧”才真正提供不同的调性可能。
  const picked: LensCandidate[] = []
  const seenTonics = new Set<number>()
  for (const item of sorted) {
    if (seenTonics.has(item.candidate.tonic)) continue
    picked.push(item.candidate)
    seenTonics.add(item.candidate.tonic)
    if (picked.length >= 3) break
  }
  if (picked.length < 3) {
    for (const item of sorted) {
      if (picked.includes(item.candidate)) continue
      picked.push(item.candidate)
      if (picked.length >= 3) break
    }
  }
  return picked
}

function snapToScale(pitch: number, tonic: number, intervals: number[]): number {
  const pcs = new Set(intervals.map((i) => (tonic + i) % 12))
  const clamped = Math.max(0, Math.min(127, pitch))
  if (pcs.has(((clamped % 12) + 12) % 12)) return clamped
  for (let dist = 1; dist <= 6; dist++) {
    if (clamped - dist >= 0 && pcs.has(((clamped - dist) % 12 + 12) % 12)) return clamped - dist
    if (clamped + dist <= 127 && pcs.has(((clamped + dist) % 12 + 12) % 12)) return clamped + dist
  }
  return clamped
}

function transposeScaleStep(pitch: number, steps: number, tonic: number, intervals: number[]): number {
  const pcs = new Set(intervals.map((i) => (tonic + i) % 12))
  let p = snapToScale(pitch, tonic, intervals)
  const dir = steps >= 0 ? 1 : -1
  let remaining = Math.abs(steps)
  while (remaining > 0) {
    const next = p + dir
    if (next < 0 || next > 127) return p
    p = next
    if (pcs.has(((p % 12) + 12) % 12)) remaining--
  }
  return p
}

export type MotifTransformKind = 'sequence' | 'inversion' | 'retrograde' | 'ai'

export interface MotifProposal {
  id: string
  kind: MotifTransformKind
  name: string
  description: string
  notes: MidiNote[]
  duration: number
}

function cloneNote(n: MidiNote, startSec: number, pitch: number, id = genId('note')): MidiNote {
  return {
    id,
    pitch: Math.max(0, Math.min(127, Math.round(pitch))),
    velocity: Math.max(1, Math.min(127, Math.round(n.velocity))),
    startSec: Math.max(0, startSec),
    durationSec: Math.max(0.03, n.durationSec),
  }
}

/** 生成三个动机发展建议：模进、倒影、逆行。 */
export function buildMotifProposals(
  seedNotes: MidiNote[],
  duration: number,
  lens: TheoryLens | null,
): MotifProposal[] {
  if (seedNotes.length === 0) return []
  const ordered = [...seedNotes].sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)
  const firstPitch = ordered[0]!.pitch
  const maxEnd = ordered.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0)
  const outDuration = Math.max(duration, maxEnd)
  const intervals = lens?.intervals ?? null
  const tonic = lens?.tonic ?? 0

  const sequenceNotes = ordered.map((n) =>
    cloneNote(
      n,
      n.startSec,
      intervals ? transposeScaleStep(n.pitch, 1, tonic, intervals) : n.pitch + 2,
    ),
  )

  const inversionNotes = ordered.map((n) => {
    const exact = 2 * firstPitch - n.pitch
    return cloneNote(n, n.startSec, intervals ? snapToScale(exact, tonic, intervals) : exact)
  })

  const retrogradeNotes = ordered.map((n) => {
    const reversedStart = Math.max(0, outDuration - n.startSec - n.durationSec)
    return cloneNote(n, reversedStart, n.pitch)
  })

  return [
    {
      id: 'motif:sequence',
      kind: 'sequence',
      name: '模进',
      description: lens ? `整体上行一个 ${lens.label} 音阶级` : '整体上行 2 个半音（未指定调式）',
      notes: sequenceNotes,
      duration: outDuration,
    },
    {
      id: 'motif:inversion',
      kind: 'inversion',
      name: '倒影',
      description: '以第一个音为轴上下翻转，并贴合当前读法',
      notes: inversionNotes,
      duration: outDuration,
    },
    {
      id: 'motif:retrograde',
      kind: 'retrograde',
      name: '逆行',
      description: '保持节奏与音高，把时间顺序倒过来',
      notes: retrogradeNotes,
      duration: outDuration,
    },
  ]
}

export type MotifPlanStepId =
  | 'original'
  | 'sequence'
  | 'sequence_down'
  | 'inversion'
  | 'retrograde'
  | 'augment'
  | 'diminish'

export const MOTIF_PLAN_STEPS: Array<{
  id: MotifPlanStepId
  label: string
  description: string
}> = [
  { id: 'original', label: '陈述原句', description: '原样重复种子，建立听众的预期' },
  { id: 'sequence', label: '上行模进', description: '按读法上行一个音阶级' },
  { id: 'sequence_down', label: '下行模进', description: '按读法下行一个音阶级' },
  { id: 'inversion', label: '倒影', description: '以首音为轴上下翻转' },
  { id: 'retrograde', label: '逆行', description: '保持音高与节奏，反转时间顺序' },
  { id: 'augment', label: '扩大', description: '时值拉长一倍，像慢镜头' },
  { id: 'diminish', label: '缩小', description: '时值缩短一半，像加速闪回' },
]

export interface MotifPlan {
  notes: MidiNote[]
  duration: number
  steps: MotifPlanStepId[]
  labels: string[]
}

function transformMotifStep(
  seedNotes: MidiNote[],
  duration: number,
  lens: TheoryLens | null,
  step: MotifPlanStepId,
): { notes: MidiNote[]; duration: number } {
  const ordered = [...seedNotes].sort(
    (a, b) => a.startSec - b.startSec || a.pitch - b.pitch,
  )
  if (ordered.length === 0) return { notes: [], duration: 0 }
  const firstPitch = ordered[0]!.pitch
  const intervals = lens?.intervals ?? null
  const tonic = lens?.tonic ?? 0
  const maxEnd = ordered.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0)
  switch (step) {
    case 'original':
      return {
        notes: ordered.map((n) => cloneNote(n, n.startSec, n.pitch)),
        duration,
      }
    case 'sequence':
      return {
        notes: ordered.map((n) =>
          cloneNote(
            n,
            n.startSec,
            intervals ? transposeScaleStep(n.pitch, 1, tonic, intervals) : n.pitch + 2,
          ),
        ),
        duration,
      }
    case 'sequence_down':
      return {
        notes: ordered.map((n) =>
          cloneNote(
            n,
            n.startSec,
            intervals ? transposeScaleStep(n.pitch, -1, tonic, intervals) : n.pitch - 2,
          ),
        ),
        duration,
      }
    case 'inversion':
      return {
        notes: ordered.map((n) => {
          const exact = 2 * firstPitch - n.pitch
          return cloneNote(
            n,
            n.startSec,
            intervals ? snapToScale(exact, tonic, intervals) : exact,
          )
        }),
        duration,
      }
    case 'retrograde':
      return {
        notes: ordered.map((n) =>
          cloneNote(n, Math.max(0, duration - n.startSec - n.durationSec), n.pitch),
        ),
        duration,
      }
    case 'augment': {
      const notes = ordered.map((n) =>
        cloneNote(n, n.startSec * 2, n.pitch, genId('note')),
      ).map((n, i) => ({ ...n, durationSec: Math.max(0.05, ordered[i]!.durationSec * 2) }))
      const newEnd = notes.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0)
      return { notes, duration: Math.max(duration * 2, newEnd + 0.05) }
    }
    case 'diminish': {
      const notes = ordered.map((n) =>
        cloneNote(n, n.startSec * 0.5, n.pitch, genId('note')),
      ).map((n, i) => ({ ...n, durationSec: Math.max(0.05, ordered[i]!.durationSec * 0.5) }))
      const newEnd = notes.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0)
      return { notes, duration: Math.max(0.25, duration * 0.5, newEnd + 0.05, maxEnd * 0.5 + 0.05) }
    }
    default:
      return { notes: [], duration: 0 }
  }
}

/** 按 AI/用户给出的步骤名，把种子串成一个可试听的短草稿。 */
export function buildMotifPlan(
  seedNotes: MidiNote[],
  duration: number,
  lens: TheoryLens | null,
  steps: MotifPlanStepId[],
): MotifPlan {
  const validSteps = steps.filter((s) => MOTIF_PLAN_STEPS.some((d) => d.id === s))
  if (validSteps.length === 0 || seedNotes.length === 0) {
    return { notes: [], duration: 0, steps: [], labels: [] }
  }
  const notes: MidiNote[] = []
  let offset = 0
  const labels: string[] = []
  for (const step of validSteps) {
    const part = transformMotifStep(seedNotes, duration, lens, step)
    for (const n of part.notes) {
      notes.push({ ...n, startSec: Math.max(0, n.startSec + offset) })
    }
    offset += part.duration
    labels.push(MOTIF_PLAN_STEPS.find((d) => d.id === step)!.label)
  }
  return {
    notes: notes.sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch),
    duration: Math.max(0.25, offset),
    steps: validSteps,
    labels,
  }
}

export interface ChordSpec {
  degree: string
  symbol: string
  rootPc: number
  quality: 'maj' | 'min' | 'dim' | 'aug'
  tones: number[]
}

export interface ChordProposal {
  id: string
  name: string
  description: string
  chords: ChordSpec[]
}

function triadQuality(a: number, b: number): { quality: ChordSpec['quality']; suffix: string } {
  if (a === 4 && b === 7) return { quality: 'maj', suffix: '' }
  if (a === 3 && b === 7) return { quality: 'min', suffix: 'm' }
  if (a === 3 && b === 6) return { quality: 'dim', suffix: 'dim' }
  if (a === 4 && b === 8) return { quality: 'aug', suffix: 'aug' }
  return { quality: 'maj', suffix: '' }
}

function makeDiatonicChord(
  tonic: number,
  intervals: number[],
  degree: number,
  degreeLabel: string,
): ChordSpec {
  const pcs = intervals.map((i) => (tonic + i) % 12)
  const rootPc = pcs[degree % pcs.length]!
  const second = pcs[(degree + 2) % pcs.length]!
  const third = pcs[(degree + 4) % pcs.length]!
  const a = ((second - rootPc) % 12 + 12) % 12
  const b = ((third - rootPc) % 12 + 12) % 12
  const { quality, suffix } = triadQuality(a, b)
  const upper = Math.min(a, b)
  const lower = Math.max(a, b)
  return {
    degree: degreeLabel,
    symbol: `${pitchClassName(rootPc)}${suffix}`,
    rootPc,
    quality,
    tones: [0, upper, lower],
  }
}

function makeMajorChord(rootPc: number, degreeLabel: string): ChordSpec {
  return {
    degree: degreeLabel,
    symbol: pitchClassName(rootPc),
    rootPc: ((rootPc % 12) + 12) % 12,
    quality: 'maj',
    tones: [0, 4, 7],
  }
}

export function chordVoicing(chord: ChordSpec, octave = 3): number[] {
  const base = 12 * (octave + 1) + chord.rootPc
  return chord.tones.map((t) => Math.max(0, Math.min(127, base + t)))
}

/** 生成三个四小节和弦建议：稳健 / 有色彩 / 冒险。 */
export function generateChordProposals(lens: TheoryLens | null, bars = 4): ChordProposal[] {
  const useLens = lens ?? defaultLens()
  const intervals =
    useLens.intervals.length === 7
      ? useLens.intervals
      : HARMONY_INTERVALS[useLens.harmonyMode]
  const tonic = useLens.tonic
  const degreeLabel = (i: number) => {
    const pcs = intervals.map((v) => (tonic + v) % 12)
    return pitchClassName(pcs[i % pcs.length]!)
  }
  const takeDegrees = (degrees: number[]): ChordSpec[] => {
    const out: ChordSpec[] = []
    for (let i = 0; i < bars; i++) {
      const d = degrees[i % degrees.length]!
      out.push(makeDiatonicChord(tonic, intervals, d, degreeLabel(d)))
    }
    return out
  }
  const stable = takeDegrees([0, 3, 4, 0])
  const colorful = takeDegrees([0, 5, 3, 4])
  const borrowed = [0, 8, 10, 0].map((offset, i) =>
    makeMajorChord((tonic + offset) % 12, i === 0 || i === 3 ? pitchClassName(tonic) : offset === 8 ? 'bVI' : 'bVII'),
  ).slice(0, bars)
  while (borrowed.length < bars) borrowed.push(borrowed[borrowed.length - 1]!)

  return [
    {
      id: 'chord:stable',
      name: '稳健',
      description: `${stable.map((c) => c.symbol).join(' – ')}：顺阶功能，稳定收束`,
      chords: stable,
    },
    {
      id: 'chord:colorful',
      name: '有色彩',
      description: `${colorful.map((c) => c.symbol).join(' – ')}：关系小调色彩，循环感更强`,
      chords: colorful,
    },
    {
      id: 'chord:borrowed',
      name: '冒险',
      description: `${borrowed.map((c) => c.symbol).join(' – ')}：借用 bVI / bVII，张力更大`,
      chords: borrowed,
    },
  ]
}

export function chordNameToPc(name: string): number | null {
  const match = /^([A-G])([#b]?)/.exec(name.trim())
  if (!match) return null
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1] as 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B']
  if (base === undefined) return null
  const accidental = match[2] === '#' ? 1 : match[2] === 'b' ? -1 : 0
  return ((base + accidental) % 12 + 12) % 12
}

const CHORD_SUFFIX_DEFS: Array<{
  suffix: string
  quality: ChordSpec['quality']
  tones: number[]
}> = [
  { suffix: 'maj7', quality: 'maj', tones: [0, 4, 7, 11] },
  { suffix: 'M7', quality: 'maj', tones: [0, 4, 7, 11] },
  { suffix: 'm7b5', quality: 'dim', tones: [0, 3, 6, 10] },
  { suffix: 'dim7', quality: 'dim', tones: [0, 3, 6, 9] },
  { suffix: 'madd9', quality: 'min', tones: [0, 3, 7, 14] },
  { suffix: 'add9', quality: 'maj', tones: [0, 4, 7, 14] },
  { suffix: 'maj9', quality: 'maj', tones: [0, 4, 7, 11, 14] },
  { suffix: 'sus2', quality: 'maj', tones: [0, 2, 7] },
  { suffix: 'sus4', quality: 'maj', tones: [0, 5, 7] },
  { suffix: 'm9', quality: 'min', tones: [0, 3, 7, 10, 14] },
  { suffix: 'dim', quality: 'dim', tones: [0, 3, 6] },
  { suffix: 'aug', quality: 'aug', tones: [0, 4, 8] },
  { suffix: 'min', quality: 'min', tones: [0, 3, 7] },
  { suffix: 'm7', quality: 'min', tones: [0, 3, 7, 10] },
  { suffix: 'm6', quality: 'min', tones: [0, 3, 7, 9] },
  { suffix: '9', quality: 'maj', tones: [0, 4, 7, 10, 14] },
  { suffix: '6', quality: 'maj', tones: [0, 4, 7, 9] },
  { suffix: '7', quality: 'maj', tones: [0, 4, 7, 10] },
  { suffix: 'm', quality: 'min', tones: [0, 3, 7] },
  { suffix: '', quality: 'maj', tones: [0, 4, 7] },
]

export function getChordSuffixCatalog(): string[] {
  return CHORD_SUFFIX_DEFS.map((d) => d.suffix)
}

/** 解析和弦符号；只接受明确支持的后缀，无法识别时返回 null。 */
export function parseChordSymbol(symbol: string): ChordSpec | null {
  const trimmed = symbol.trim()
  if (!/^[A-G]/.test(trimmed)) return null
  const rootPc = chordNameToPc(trimmed)
  if (rootPc === null) return null
  const rest = trimmed.replace(/^[A-G][#b]?/, '')
  let def = CHORD_SUFFIX_DEFS.find((d) => d.suffix === rest)
  if (!def && rest !== 'M7') {
    def = CHORD_SUFFIX_DEFS.find((d) => d.suffix.toLowerCase() === rest.toLowerCase())
  }
  if (!def) return null
  return {
    degree: pitchClassName(rootPc),
    symbol: `${pitchClassName(rootPc)}${def.suffix}`,
    rootPc,
    quality: def.quality,
    tones: def.tones,
  }
}
