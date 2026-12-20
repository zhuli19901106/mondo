import {
  genId,
  isMidiClip,
  type AnyClip,
  type AudioTrack,
  type ChordEvent,
  type MidiClip,
  type MidiNote,
} from './Clip'
import {
  analyzeLenses,
  createTheoryLens,
  defaultLens,
  parseChordSymbol,
  pitchClassName,
  type ChordSpec,
  type TheoryLens,
} from './theory'

export type StyleId = 'jazz' | 'pop' | 'bossa' | 'funk'
export type StyleChordSource = 'auto' | 'project'
export type StyleCompingPattern =
  | 'jazz-anticipation'
  | 'pop-block'
  | 'bossa-syncopation'
  | 'funk-stabs'
export type StyleBassPattern = 'walking' | 'root-fifth' | 'bossa' | 'funk'

export interface StyleDef {
  id: StyleId
  name: string
  subtitle: string
  description: string
  harmony: 'sevenths' | 'triads'
  comping: StyleCompingPattern
  bass: StyleBassPattern
}

export const STYLE_DEFS: StyleDef[] = [
  {
    id: 'jazz',
    name: '爵士摇摆',
    subtitle: '七和弦 · 切分伴奏 · 行走贝斯',
    description: '旋律保持原样；和声扩展为七和弦，键盘用切分 comping，贝斯改为行走低音。',
    harmony: 'sevenths',
    comping: 'jazz-anticipation',
    bass: 'walking',
  },
  {
    id: 'pop',
    name: '流行',
    subtitle: '三和弦 · 均匀和弦块 · 根五贝斯',
    description: '旋律保持原样；和声收敛为简洁三和弦，键盘用整齐的和弦块，贝斯用根音与五度支撑。',
    harmony: 'triads',
    comping: 'pop-block',
    bass: 'root-fifth',
  },
  {
    id: 'bossa',
    name: 'Bossa Nova',
    subtitle: '七和弦 · 错位切分 · 波萨低音',
    description: '旋律保持原样；七和弦配两小节错位的波萨切分，贝斯用根五与八度轻巧推动。',
    harmony: 'sevenths',
    comping: 'bossa-syncopation',
    bass: 'bossa',
  },
  {
    id: 'funk',
    name: 'Funk',
    subtitle: '三和弦 · 16 分切分 · 拍击贝斯',
    description: '旋律保持原样；三和弦做短促切分 stab，贝斯用八度与五度的十六分切分律动。',
    harmony: 'triads',
    comping: 'funk-stabs',
    bass: 'funk',
  },
]

export function getStyleDefs(): StyleDef[] {
  return STYLE_DEFS
}

export function getStyleDef(id: StyleId): StyleDef {
  return STYLE_DEFS.find((s) => s.id === id) ?? STYLE_DEFS[0]!
}

export function styleBarSeconds(tempo: number, timeSignature: string): number {
  const [numRaw, denRaw] = timeSignature.split('/')
  const num = Math.max(1, Number(numRaw) || 4)
  const den = Math.max(1, Number(denRaw) || 4)
  return (num * (4 / den) * 60) / Math.max(20, tempo)
}

export interface StyleChord {
  startSec: number
  durationSec: number
  symbol: string
  rootPc: number
  tones: number[]
  chordPcs: number[]
  bar: number
}

export interface StyleLayer {
  role: 'comping' | 'bass' | 'drums'
  name: string
  notes: MidiNote[]
  instrument?: { source: string; program: number; name: string }
  drumKit?: boolean
}

export type StyleHarmonyMode = 'triads' | 'sevenths'

export interface StyleRecipeOverrides {
  harmony?: StyleHarmonyMode
  compingDensity?: number
  bassDensity?: number
  drumDensity?: number
}

export interface StyleRecipeApplied {
  harmony: StyleHarmonyMode
  compingDensity: number
  bassDensity: number
  drumDensity: number
}

export interface StyleAdaptation {
  style: StyleDef
  lens: TheoryLens
  bars: number
  barSec: number
  durationSec: number
  chordSource: StyleChordSource
  recipe: StyleRecipeApplied
  chords: StyleChord[]
  melodyNotes: MidiNote[]
  layers: StyleLayer[]
  warnings: string[]
}

export interface StyleAdaptationInput {
  sourceName: string
  sourceClipId?: string
  startTime: number
  notes: MidiNote[]
  duration: number
  tempo: number
  timeSignature: string
  projectChords?: ChordEvent[]
  chordSource: StyleChordSource
  styleId: StyleId
  lens?: TheoryLens | null
  recipe?: StyleRecipeOverrides
}

function pcOf(pitch: number): number {
  return ((pitch % 12) + 12) % 12
}

function cloneNotes(notes: MidiNote[]): MidiNote[] {
  return notes
    .slice()
    .sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)
    .map((n) => ({ ...n }))
}

function normalizeHarmonyLens(lens: TheoryLens): TheoryLens {
  if (lens.intervals.length === 7) return lens
  return (
    createTheoryLens(lens.tonic, lens.harmonyMode === 'minor' ? 'minor' : 'major') ?? defaultLens()
  )
}

function chordFromParsed(parsed: ChordSpec, styleId: StyleId, lens: TheoryLens): {
  symbol: string
  rootPc: number
  tones: number[]
  chordPcs: number[]
} {
  const rootName = pitchClassName(parsed.rootPc)
  const suffix = parsed.symbol.startsWith(rootName) ? parsed.symbol.slice(rootName.length) : ''
  let nextSuffix = suffix
  if (styleId === 'jazz') {
    if (suffix === '') {
      nextSuffix = (parsed.rootPc - lens.tonic + 12) % 12 === 7 ? '7' : 'maj7'
    } else if (suffix === 'm') {
      nextSuffix = 'm7'
    } else if (suffix === 'dim') {
      nextSuffix = 'm7b5'
    }
  } else {
    if (
      suffix === 'maj7' ||
      suffix === 'M7' ||
      suffix === 'maj9' ||
      suffix === 'add9' ||
      suffix === '6' ||
      suffix === '9' ||
      suffix === '7'
    ) {
      nextSuffix = ''
    } else if (suffix === 'm7' || suffix === 'm9' || suffix === 'm6') {
      nextSuffix = 'm'
    } else if (suffix === 'm7b5' || suffix === 'dim7') {
      nextSuffix = 'dim'
    }
  }
  const next = parseChordSymbol(`${rootName}${nextSuffix}`) ?? parsed
  return {
    symbol: next.symbol,
    rootPc: next.rootPc,
    tones: next.tones,
    chordPcs: next.tones.map((t) => (next.rootPc + t) % 12),
  }
}

interface ChordOption {
  degree: number
  rootPc: number
  symbol: string
  tones: number[]
  chordPcs: number[]
}

function chordOptions(lens: TheoryLens, harmony: StyleDef['harmony']): ChordOption[] {
  const intervals =
    lens.intervals.length === 7 ? lens.intervals : [0, 2, 3, 5, 7, 8, 10]
  const scalePcs = intervals.map((i) => (lens.tonic + i) % 12)
  const out: ChordOption[] = []
  for (let degree = 0; degree < 7; degree++) {
    const rootPc = scalePcs[degree]!
    const pcs =
      harmony === 'sevenths'
        ? [
            scalePcs[degree]!,
            scalePcs[(degree + 2) % 7]!,
            scalePcs[(degree + 4) % 7]!,
            scalePcs[(degree + 6) % 7]!,
          ]
        : [scalePcs[degree]!, scalePcs[(degree + 2) % 7]!, scalePcs[(degree + 4) % 7]!]
    const rel = pcs.slice(1).map((p) => ((p - rootPc) % 12 + 12) % 12)
    let suffix = ''
    if (harmony === 'sevenths') {
      const key = rel.join(',')
      if (key === '4,7,11') suffix = 'maj7'
      else if (key === '3,7,10') suffix = 'm7'
      else if (key === '4,7,10') suffix = '7'
      else if (key === '3,6,10') suffix = 'm7b5'
      else if (key === '3,6,9') suffix = 'dim7'
      else suffix = rel[0] === 3 ? 'm7' : 'maj7'
    } else {
      const [a, b] = rel
      if (a === 3 && b === 7) suffix = 'm'
      else if (a === 4 && b === 8) suffix = 'aug'
      else if (a === 3 && b === 6) continue
      else suffix = ''
    }
    const parsed = parseChordSymbol(`${pitchClassName(rootPc)}${suffix}`)
    if (!parsed) continue
    out.push({
      degree,
      rootPc: parsed.rootPc,
      symbol: parsed.symbol,
      tones: parsed.tones,
      chordPcs: parsed.tones.map((t) => (parsed.rootPc + t) % 12),
    })
  }
  return out
}

function transitionScore(prev: number, cur: number, styleId: StyleId): number {
  if (prev === cur) return -0.14
  let score = 0
  // 根音下行五度：ii–V–I 的方向
  if ((prev - cur + 7) % 7 === 4) score += styleId === 'jazz' ? 0.42 : 0.3
  if (Math.abs(prev - cur) === 1 || Math.abs(prev - cur) === 6) score += 0.12
  if (styleId === 'pop') {
    const popPairs: Record<string, number> = {
      '0>4': 0.36,
      '4>0': 0.34,
      '0>5': 0.26,
      '5>3': 0.3,
      '3>4': 0.26,
      '4>5': 0.24,
      '3>0': 0.3,
      '5>4': 0.2,
    }
    score += popPairs[`${prev}>${cur}`] ?? 0
  }
  return score
}

function fitScore(
  option: ChordOption,
  notes: MidiNote[],
  barStart: number,
  barEnd: number,
  lensPcs: Set<number>,
): number {
  const chordPcs = new Set(option.chordPcs)
  let score = 0
  for (const n of notes) {
    const overlap = Math.min(n.startSec + n.durationSec, barEnd) - Math.max(n.startSec, barStart)
    if (overlap <= 0) continue
    const pc = pcOf(n.pitch)
    const weight = overlap * (0.6 + 0.4 * (n.velocity / 127))
    if (chordPcs.has(pc)) score += weight
    else if (lensPcs.has(pc)) score += weight * 0.06
    else score -= weight * 0.7
  }
  return score
}

function autoDeriveChords(
  notes: MidiNote[],
  bars: number,
  barSec: number,
  lens: TheoryLens,
  style: StyleDef,
): StyleChord[] {
  if (bars <= 0) return []
  const options = chordOptions(lens, style.harmony)
  if (options.length === 0) return []
  const lensPcs = new Set(lens.pcs)
  const ordered = [...notes].sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)
  const finalNote = ordered[ordered.length - 1]
  const finalIsTonic = !!finalNote && pcOf(finalNote.pitch) === lens.tonic
  const dp: number[][] = []
  const back: number[][] = []
  for (let bar = 0; bar < bars; bar++) {
    const barStart = bar * barSec
    const barEnd = barStart + barSec
    dp.push([])
    back.push([])
    for (let o = 0; o < options.length; o++) {
      const option = options[o]!
      let fit = fitScore(option, notes, barStart, barEnd, lensPcs)
      if (bar === 0 && option.degree === 0) fit += 0.06
      if (bar === bars - 1) {
        if (option.degree === 0) fit += finalIsTonic ? 1.15 : 0.45
        else if (option.degree === 4) fit += 0.1
      }
      if (bar === 0) {
        dp[bar]![o] = fit
        back[bar]![o] = -1
      } else {
        let best = Number.NEGATIVE_INFINITY
        let bestPrev = 0
        for (let p = 0; p < options.length; p++) {
          const value =
            dp[bar - 1]![p]! + transitionScore(options[p]!.degree, option.degree, style.id) + fit
          if (value > best) {
            best = value
            bestPrev = p
          }
        }
        dp[bar]![o] = best
        back[bar]![o] = bestPrev
      }
    }
  }
  let bestLast = 0
  let bestVal = Number.NEGATIVE_INFINITY
  for (let o = 0; o < options.length; o++) {
    if (dp[bars - 1]![o]! > bestVal) {
      bestVal = dp[bars - 1]![o]!
      bestLast = o
    }
  }
  const chosen = new Array<number>(bars).fill(0)
  let cur = bestLast
  for (let bar = bars - 1; bar >= 0; bar--) {
    chosen[bar] = cur
    cur = back[bar]![cur]!
  }
  return chosen.map((optionIndex, bar) => {
    const option = options[optionIndex]!
    return {
      startSec: bar * barSec,
      durationSec: barSec,
      symbol: option.symbol,
      rootPc: option.rootPc,
      tones: option.tones,
      chordPcs: option.chordPcs,
      bar,
    }
  })
}

function projectChordsForBars(
  projectChords: ChordEvent[] | undefined,
  startTime: number,
  bars: number,
  barSec: number,
  styleId: StyleId,
  lens: TheoryLens,
): StyleChord[] | null {
  if (!projectChords || projectChords.length === 0) return null
  const out: StyleChord[] = []
  for (let bar = 0; bar < bars; bar++) {
    const barStart = startTime + bar * barSec
    const mid = barStart + barSec * 0.5
    const event =
      projectChords.find((c) => c.startTime <= mid && c.startTime + c.duration > mid) ??
      projectChords.find((c) => c.startTime < barStart + barSec && c.startTime + c.duration > barStart)
    if (!event) return null
    const parsed = parseChordSymbol(event.symbol)
    if (!parsed) return null
    const styled = chordFromParsed(parsed, styleId, lens)
    out.push({
      startSec: bar * barSec,
      durationSec: barSec,
      symbol: styled.symbol,
      rootPc: styled.rootPc,
      tones: styled.tones,
      chordPcs: styled.chordPcs,
      bar,
    })
  }
  return out
}

export function hasFullProjectChordCoverage(
  projectChords: ChordEvent[] | undefined,
  startTime: number,
  duration: number,
  tempo: number,
  timeSignature: string,
): boolean {
  if (!projectChords || projectChords.length === 0) return false
  const barSec = styleBarSeconds(tempo, timeSignature)
  const bars = Math.max(1, Math.ceil(duration / barSec - 1e-6))
  for (let bar = 0; bar < bars; bar++) {
    const barStart = startTime + bar * barSec
    const mid = barStart + barSec * 0.5
    const event = projectChords.find((c) => c.startTime <= mid && c.startTime + c.duration > mid)
    if (!event || !parseChordSymbol(event.symbol)) return false
  }
  return true
}

function makeNote(pitch: number, startSec: number, durationSec: number, velocity: number): MidiNote {
  return {
    id: genId('note'),
    pitch: Math.max(0, Math.min(127, Math.round(pitch))),
    velocity: Math.max(1, Math.min(127, Math.round(velocity))),
    startSec: Math.max(0, startSec),
    durationSec: Math.max(0.03, durationSec),
  }
}

function bassRootMidi(rootPc: number): number {
  let pitch = 36 + rootPc
  if (pitch > 47) pitch -= 12
  return pitch
}

function compingPitches(chord: StyleChord, styleId: StyleId): number[] {
  const base = 48 + chord.rootPc
  if (styleId === 'jazz') {
    const rootless = chord.tones.filter((t) => t !== 0)
    const list = rootless.length >= 2 ? rootless : chord.tones
    const set = new Set<number>()
    for (const t of list) set.add(base + t)
    set.add(base + 14)
    return [...set].filter((p) => p >= 40 && p <= 84)
  }
  const triad = chord.tones.slice(0, 3)
  return triad.map((t) => base + t).filter((p) => p >= 40 && p <= 84)
}

function compingHits(
  style: StyleDef,
  bar: number,
): Array<{ at: number; len: number; vel: number }> {
  switch (style.comping) {
    case 'jazz-anticipation':
      return [
        { at: 0, len: 0.2, vel: 78 },
        { at: 0.375, len: 0.12, vel: 64 },
        { at: 0.625, len: 0.22, vel: 72 },
      ]
    case 'pop-block':
      return [
        { at: 0, len: 0.22, vel: 76 },
        { at: 0.25, len: 0.22, vel: 70 },
        { at: 0.5, len: 0.22, vel: 74 },
        { at: 0.75, len: 0.22, vel: 70 },
      ]
    case 'bossa-syncopation':
      return bar % 2 === 0
        ? [
            { at: 0, len: 0.18, vel: 76 },
            { at: 0.375, len: 0.12, vel: 64 },
            { at: 0.625, len: 0.18, vel: 70 },
          ]
        : [
            { at: 0.25, len: 0.15, vel: 66 },
            { at: 0.5, len: 0.16, vel: 72 },
            { at: 0.75, len: 0.14, vel: 64 },
          ]
    case 'funk-stabs':
      return [
        { at: 0.125, len: 0.08, vel: 84 },
        { at: 0.25, len: 0.08, vel: 66 },
        { at: 0.625, len: 0.1, vel: 78 },
        { at: 0.875, len: 0.08, vel: 70 },
      ]
  }
}

function clampDensity(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1
  return Math.max(0.3, Math.min(1, value))
}

function trimHits<T>(hits: T[], density: number): T[] {
  const d = clampDensity(density)
  if (d >= 0.999 || hits.length <= 1) return hits
  const count = Math.max(1, Math.min(hits.length, Math.round(hits.length * d)))
  if (count >= hits.length) return hits
  if (count === 1) return [hits[0]!]
  return Array.from({ length: count }, (_, i) => hits[Math.round((i * (hits.length - 1)) / (count - 1))]!)
}

function buildComping(
  style: StyleDef,
  chords: StyleChord[],
  barSec: number,
  durationSec: number,
  density: number,
): StyleLayer {
  const notes: MidiNote[] = []
  for (const chord of chords) {
    const pitches = compingPitches(chord, style.id)
    for (const hit of trimHits(compingHits(style, chord.bar), density)) {
      const hitStart = chord.bar * barSec + hit.at * barSec
      if (hitStart >= durationSec) continue
      const hitDur = Math.min(hit.len * barSec, durationSec - hitStart)
      if (hitDur < 0.05) continue
      pitches.forEach((pitch, i) => {
        notes.push(makeNote(pitch, hitStart + i * 0.006, hitDur * 0.92, hit.vel - i * 2))
      })
    }
  }
  return {
    role: 'comping',
    name: '和弦伴奏',
    notes,
    instrument: { source: 'built-in:triangle', program: 83, name: '三角波' },
  }
}

function buildBass(
  style: StyleDef,
  chords: StyleChord[],
  barSec: number,
  durationSec: number,
  tempo: number,
  density: number,
): StyleLayer {
  const notes: MidiNote[] = []
  const d = clampDensity(density)
  if (style.bass === 'walking') {
    const beatSec = 60 / Math.max(20, tempo)
    const rawBeats = Math.max(1, Math.round(barSec / beatSec))
    for (const chord of chords) {
      const next = chords[chord.bar + 1]
      const root = bassRootMidi(chord.rootPc)
      const intervals = chord.tones.filter((t) => t > 0)
      const beats = Math.max(2, Math.min(rawBeats, Math.round(rawBeats * d)))
      for (let beat = 0; beat < beats; beat++) {
        const start = chord.bar * barSec + beat * (barSec / beats)
        if (start >= durationSec) continue
        let pitch: number
        if (beat === 0) {
          pitch = root
        } else if (beat === beats - 1 && next) {
          const target = bassRootMidi(next.rootPc)
          pitch = target > 36 ? target - 1 : target + 1
        } else if (beat === beats - 1) {
          pitch = root + 7
        } else {
          const interval = intervals[(beat - 1) % Math.max(1, intervals.length)] ?? 7
          pitch = root + interval
          if (pitch > 55) pitch -= 12
        }
        notes.push(
          makeNote(
            pitch,
            start,
            Math.min((barSec / beats) * 0.88, durationSec - start),
            beat === 0 ? 88 : 78,
          ),
        )
      }
    }
    return {
      role: 'bass',
      name: '贝斯',
      notes,
      instrument: { source: 'built-in:sine', program: 80, name: '正弦波' },
    }
  }

  const hits = trimHits(
    (() => {
      if (style.bass === 'bossa') {
        return [
          { at: 0, len: 0.4, offset: 0, vel: 88 },
          { at: 0.5, len: 0.26, offset: 7, vel: 78 },
          { at: 0.75, len: 0.12, offset: 12, vel: 66 },
        ]
      }
      if (style.bass === 'funk') {
        return [
          { at: 0, len: 0.18, offset: 0, vel: 90 },
          { at: 0.125, len: 0.1, offset: 12, vel: 72 },
          { at: 0.25, len: 0.14, offset: 0, vel: 82 },
          { at: 0.375, len: 0.12, offset: 7, vel: 74 },
          { at: 0.5, len: 0.1, offset: 0, vel: 84 },
          { at: 0.75, len: 0.14, offset: 7, vel: 76 },
          { at: 0.875, len: 0.08, offset: 12, vel: 68 },
        ]
      }
      return [
        { at: 0, len: 0.42, offset: 0, vel: 86 },
        { at: 0.5, len: 0.32, offset: 7, vel: 78 },
        { at: 0.875, len: 0.1, offset: 0, vel: 68 },
      ]
    })(),
    d,
  )
  for (const chord of chords) {
    const root = bassRootMidi(chord.rootPc)
    for (const hit of hits) {
      const start = chord.bar * barSec + hit.at * barSec
      if (start >= durationSec) continue
      const pitch = root + hit.offset > 55 ? root + hit.offset - 12 : root + hit.offset
      notes.push(
        makeNote(
          pitch,
          start,
          Math.min(hit.len * barSec, durationSec - start),
          hit.vel,
        ),
      )
    }
  }
  return {
    role: 'bass',
    name: '贝斯',
    notes,
    instrument: { source: 'built-in:sine', program: 80, name: '正弦波' },
  }
}

interface DrumHitSpec {
  at: number
  pitch: number
  vel: number
}

function drumHitsForStyle(style: StyleDef, bar: number): DrumHitSpec[] {
  const hits: DrumHitSpec[] = []
  const add = (at: number, pitch: number, vel: number) => {
    if (at >= 0 && at < 1) hits.push({ at, pitch, vel })
  }
  if (style.id === 'jazz') {
    const ridePositions = [0, 1 / 6, 0.25, 5 / 12, 0.5, 2 / 3, 0.75, 11 / 12]
    ridePositions.forEach((at, i) => add(at, 51, i % 2 === 0 ? 68 : 52))
    add(0, 36, 44)
    add(0.5, 36, 40)
    add(0.25, 44, 46)
    add(0.75, 44, 44)
    return hits
  }
  if (style.id === 'pop') {
    add(0, 36, 88)
    add(0.5, 36, 82)
    add(0.25, 38, 88)
    add(0.75, 38, 84)
    for (let i = 0; i < 8; i++) add(i * 0.125, 42, i % 2 === 0 ? 58 : 40)
    return hits
  }
  if (style.id === 'bossa') {
    add(0, 36, 82)
    add(0.5, 36, 74)
    add(0.75, 36, 68)
    add(0.25, 37, 66)
    add(0.625, 37, 62)
    for (let i = 0; i < 8; i++) add(i * 0.125, 42, i % 2 === 0 ? 44 : 30)
    return hits
  }
  // funk
  add(0, 36, 90)
  add(0.125, 36, 74)
  add(0.5, 36, 86)
  add(0.625, 36, 70)
  add(0.25, 38, 92)
  add(0.75, 38, 88)
  add(0.375, 38, 36)
  for (let i = 0; i < 16; i++) add(i * 0.0625, 42, i % 2 === 0 ? 62 : 38)
  void bar
  return hits
}

function buildDrums(
  style: StyleDef,
  bars: number,
  barSec: number,
  durationSec: number,
  density: number,
): StyleLayer {
  const notes: MidiNote[] = []
  const d = clampDensity(density)
  for (let bar = 0; bar < bars; bar++) {
    const groups = new Map<number, DrumHitSpec[]>()
    for (const hit of drumHitsForStyle(style, bar)) {
      const list = groups.get(hit.pitch) ?? []
      list.push(hit)
      groups.set(hit.pitch, list)
    }
    for (const [pitch, group] of groups.entries()) {
      for (const hit of trimHits(group, d)) {
        const start = bar * barSec + hit.at * barSec
        if (start >= durationSec) continue
        notes.push(makeNote(pitch, start, 0.12, hit.vel))
      }
    }
  }
  notes.sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)
  return {
    role: 'drums',
    name: '鼓 / 打击乐',
    notes,
    drumKit: true,
  }
}

export type BackingRole = '鼓/打击乐' | '贝斯/低音' | '和弦/伴奏' | '其他声部' | '采样/独奏'

export interface SourceBackingTrack {
  trackId: string
  name: string
  role: BackingRole
  noteCount: number
  clipCount: number
}

/** 把一条轨道在指定范围内的 MIDI 音符转换为相对范围起点的音符（用于 A/B 试听与角色分析）。 */
export function collectTrackRangeNotes(
  trackId: string,
  clips: AnyClip[],
  rangeStart: number,
  duration: number,
): MidiNote[] {
  const rangeEnd = rangeStart + duration
  const out: MidiNote[] = []
  for (const clip of clips) {
    if (!isMidiClip(clip) || clip.trackId !== trackId) continue
    if (clip.startTime + clip.duration <= rangeStart || clip.startTime >= rangeEnd) continue
    for (const note of clip.notes) {
      const absStart = clip.startTime + note.startSec
      const absEnd = absStart + note.durationSec
      const playStart = Math.max(absStart, rangeStart)
      const playEnd = Math.min(absEnd, rangeEnd)
      if (playEnd <= playStart + 1e-4) continue
      out.push({
        ...note,
        id: `${clip.id}_${note.id}`,
        startSec: playStart - rangeStart,
        durationSec: playEnd - playStart,
      })
    }
  }
  return out.sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)
}

function classifyBackingRole(track: AudioTrack, notes: MidiNote[]): BackingRole {
  const name = track.name.toLowerCase()
  if (/drum|perc|鼓|节拍|打击|kit/.test(name)) return '鼓/打击乐'
  if (/bass|低音|贝斯/.test(name)) return '贝斯/低音'
  if (/chord|keys|piano|comp|和弦|钢琴|伴奏|pad|铺底/.test(name)) return '和弦/伴奏'
  if (track.sampler) return '采样/独奏'
  if (notes.length === 0) return '其他声部'
  const avgPitch = notes.reduce((sum, n) => sum + n.pitch, 0) / notes.length
  const onsetCounts = new Map<number, number>()
  let maxPoly = 1
  for (const n of notes) {
    const key = Math.round(n.startSec * 20)
    const count = (onsetCounts.get(key) ?? 0) + 1
    onsetCounts.set(key, count)
    if (count > maxPoly) maxPoly = count
  }
  if (avgPitch < 50 && maxPoly <= 2) return '贝斯/低音'
  if (maxPoly >= 3) return '和弦/伴奏'
  return '其他声部'
}

/** 找出与源主旋律片段时间范围重叠的其他 MIDI 轨道，并给出角色估计。 */
export function detectSourceBackingTracks(
  sourceClip: MidiClip,
  tracks: AudioTrack[],
  clips: AnyClip[],
): SourceBackingTrack[] {
  const rangeStart = sourceClip.startTime
  const rangeEnd = rangeStart + sourceClip.duration
  const out: SourceBackingTrack[] = []
  for (const track of tracks) {
    if (track.id === sourceClip.trackId || track.kind !== 'midi') continue
    const clipCount = clips.filter(
      (c) =>
        isMidiClip(c) &&
        c.trackId === track.id &&
        c.startTime < rangeEnd &&
        c.startTime + c.duration > rangeStart,
    ).length
    if (clipCount === 0) continue
    const notes = collectTrackRangeNotes(track.id, clips, rangeStart, sourceClip.duration)
    out.push({
      trackId: track.id,
      name: track.name,
      role: classifyBackingRole(track, notes),
      noteCount: notes.length,
      clipCount,
    })
  }
  return out
}

export function buildStyleAdaptation(input: StyleAdaptationInput): StyleAdaptation {
  const baseStyle = getStyleDef(input.styleId)
  const harmony: StyleHarmonyMode = input.recipe?.harmony ?? baseStyle.harmony
  const style: StyleDef = { ...baseStyle, harmony }
  const compingDensity = clampDensity(input.recipe?.compingDensity)
  const bassDensity = clampDensity(input.recipe?.bassDensity)
  const drumDensity = clampDensity(input.recipe?.drumDensity)
  const barSec = styleBarSeconds(input.tempo, input.timeSignature)
  const bars = Math.max(1, Math.ceil(Math.max(0.05, input.duration) / barSec - 1e-6))
  const durationSec = bars * barSec
  const warnings: string[] = []
  const rawLens = input.lens ?? analyzeLenses(input.notes)[0] ?? defaultLens()
  const lens = normalizeHarmonyLens(rawLens)
  if (rawLens.intervals.length !== 7) {
    warnings.push(`源读法 ${rawLens.label} 不是七声音阶，配和声按 ${lens.label} 计算。`)
  }

  let chordSource: StyleChordSource = input.chordSource
  let chords: StyleChord[] | null = null
  if (chordSource === 'project') {
    chords = projectChordsForBars(
      input.projectChords,
      input.startTime,
      bars,
      barSec,
      style.id,
      lens,
    )
    if (!chords) {
      chordSource = 'auto'
      warnings.push('工程和弦轨未覆盖全部小节，已改用自动配和声。')
    }
  }
  if (!chords) {
    chords = autoDeriveChords(input.notes, bars, barSec, lens, style)
  }
  if (chords.length === 0) {
    throw new Error('无法为该旋律生成和弦计划')
  }
  if (input.duration > bars * barSec + 0.001) {
    warnings.push('源旋律结尾不足一小节，生成层按整小节延展。')
  }
  const comping = buildComping(style, chords, barSec, durationSec, compingDensity)
  const bass = buildBass(style, chords, barSec, durationSec, input.tempo, bassDensity)
  const drums = buildDrums(style, bars, barSec, durationSec, drumDensity)

  return {
    style,
    lens,
    bars,
    barSec,
    durationSec,
    chordSource,
    recipe: { harmony, compingDensity, bassDensity, drumDensity },
    chords,
    melodyNotes: cloneNotes(input.notes),
    layers: [comping, bass, drums],
    warnings,
  }
}
