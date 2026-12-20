// ScoreDocument → 谱面布局（A1，纯函数，不依赖 DOM）。
// 排版为「按行换行的连续小节」：五线谱与简谱共用同一套小节/音符/光标坐标模型。

import { LOW_NOTE_CONFIDENCE } from '../audio/Clip'
import { fifthsToMajorTonicPc, keySignatureAlters, spellPitch } from './spell'
import {
  barBeatToTick,
  normalizePpq,
  normalizeTimeSigMap,
  ticksPerBar,
  ticksPerBeat,
  timeSignatureAtTick,
  type TimeSigPoint,
} from './time'
import type {
  PitchSpelling,
  ScoreClef,
  ScoreDocument,
  ScoreEvent,
  ScoreRestKind,
  ScoreViewMode,
} from './model'

export type { ScoreViewMode } from './model'

export interface BuildScoreLayoutOptions {
  view?: ScoreViewMode
  /** 横向缩放（0.5–3）；默认 1。 */
  zoom?: number
  /** 每行小节数（由工作区按容器宽度计算）；默认 4。 */
  barsPerRow?: number
  partIndex?: number
  staffIndex?: number
  /** 用于保证末尾空白小节/整段时长仍被绘出（通常传 clip 时长换算的 tick）。 */
  minDurationTicks?: number
}

export interface ScoreBarLayout {
  index: number
  number: number
  startTick: number
  endTick: number
  durationTicks: number
  timeSig: { beats: number; beatType: number }
  keyFifths: number
  beatTicks: number
  beats: number
  system: number
  col: number
  x: number
  y: number
  width: number
  height: number
  staffTop: number
  staffBottom: number
  staffMiddle: number
}

export interface ScoreNoteLayout {
  id: string
  eventId: string
  tick: number
  durationTicks: number
  pitch: number
  voice: number
  x: number
  y: number
  width: number
  barIndex: number
  system: number
  spelling: PitchSpelling
  /** 实际显示在音符前的临时记号（♯/♭/♮）；无需显示时为 null。 */
  accidental: string | null
  /** 简谱数字 1–7；五线谱模式也提供以便调试/后续功能。 */
  degree: number | null
  /** 简谱八度点：正数在上、负数在下。 */
  octaveDots: number
  ledgerLines: number[]
  stemUp: boolean
  flags: number
  underlines: number
  isLowConfidence: boolean
}

export interface ScoreRestLayout {
  id: string
  x: number
  y: number
  width: number
  barIndex: number
  system: number
  durationTicks: number
  kind: ScoreRestKind
  wholeBar: boolean
  underlines: number
}

export interface ScoreLayout {
  view: ScoreViewMode
  ppq: number
  partName: string
  clef: ScoreClef
  bars: ScoreBarLayout[]
  notes: ScoreNoteLayout[]
  rests: ScoreRestLayout[]
  totalTicks: number
  barCount: number
  systems: number
  barsPerRow: number
  barWidth: number
  rowHeight: number
  totalWidth: number
  totalHeight: number
  lineGap: number
  staffTopOffset: number
  barPaddingX: number
}

export interface ScoreLayoutPoint {
  x: number
  y: number
  height: number
  system: number
  barIndex: number
}

export interface ScorePointTick {
  tick: number
  barIndex: number
  system: number
}

const BAR_WIDTH_BASE = 220
const ROW_HEIGHT = 140
const LINE_GAP = 8
const STAFF_TOP_OFFSET = 34
const BAR_PADDING_X = 18
const MAX_BARS = 2000

const TREBLE_BOTTOM_DIATONIC = 4 * 7 + 2 // E4
const BASS_BOTTOM_DIATONIC = 2 * 7 + 4 // G2
const ALTO_BOTTOM_DIATONIC = 3 * 7 + 3 // F3

const LETTER_INDEX: Record<PitchSpelling['step'], number> = {
  C: 0,
  D: 1,
  E: 2,
  F: 3,
  G: 4,
  A: 5,
  B: 6,
}

const JIANPU_MAP: Array<{ degree: number; accidental: string }> = [
  { degree: 1, accidental: '' },
  { degree: 1, accidental: '♯' },
  { degree: 2, accidental: '' },
  { degree: 2, accidental: '♯' },
  { degree: 3, accidental: '' },
  { degree: 4, accidental: '' },
  { degree: 4, accidental: '♯' },
  { degree: 5, accidental: '' },
  { degree: 5, accidental: '♯' },
  { degree: 6, accidental: '' },
  { degree: 6, accidental: '♯' },
  { degree: 7, accidental: '' },
]

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function bottomDiatonicForClef(clef: ScoreClef): number {
  if (clef === 'bass') return BASS_BOTTOM_DIATONIC
  if (clef === 'alto') return ALTO_BOTTOM_DIATONIC
  return TREBLE_BOTTOM_DIATONIC
}

function keyFifthsAt(doc: ScoreDocument, tick: number): number {
  const points = doc.keySignatures.length > 0 ? doc.keySignatures : [{ tick: 0, fifths: 0 }]
  let active = points[0]!
  for (const point of points) {
    if (point.tick <= tick) active = point
    else break
  }
  return active.fifths
}

function findBarForTick(bars: ScoreBarLayout[], tick: number): ScoreBarLayout {
  let candidate = bars[0]!
  for (const bar of bars) {
    if (tick >= bar.startTick && tick < bar.endTick) return bar
    if (bar.endTick <= tick) candidate = bar
    else if (tick < bar.startTick) break
  }
  return candidate
}

function xForTick(bar: ScoreBarLayout, tick: number, paddingX: number): number {
  const usable = Math.max(1, bar.width - paddingX * 2)
  const ratio = clamp((tick - bar.startTick) / Math.max(1, bar.durationTicks), 0, 1)
  return bar.x + paddingX + ratio * usable
}

function restKindFor(durationTicks: number, beatTicks: number, wholeBar: boolean): ScoreRestKind {
  if (wholeBar) return 'whole'
  if (durationTicks >= beatTicks * 3.5) return 'whole'
  if (durationTicks >= beatTicks * 1.75) return 'half'
  if (durationTicks >= beatTicks * 0.85) return 'quarter'
  if (durationTicks >= beatTicks * 0.42) return 'eighth'
  return 'sixteenth'
}

function underlinesFor(durationTicks: number, beatTicks: number): number {
  if (durationTicks <= beatTicks * 0.25 + 1e-6) return 2
  if (durationTicks <= beatTicks * 0.5 + 1e-6) return 1
  return 0
}

function flagsFor(durationTicks: number, beatTicks: number): number {
  if (durationTicks <= beatTicks * 0.25 + 1e-6) return 2
  if (durationTicks <= beatTicks * 0.5 + 1e-6) return 1
  return 0
}

export function buildScoreLayout(
  doc: ScoreDocument,
  options: BuildScoreLayoutOptions = {},
): ScoreLayout {
  const view: ScoreViewMode = options.view ?? 'staff'
  const zoom = clamp(Number.isFinite(options.zoom) ? options.zoom! : 1, 0.5, 3)
  const ppq = normalizePpq(doc.ppq)
  const barsPerRow = clamp(
    Number.isFinite(options.barsPerRow) ? Math.round(options.barsPerRow!) : 4,
    1,
    8,
  )
  const barWidth = Math.round(BAR_WIDTH_BASE * zoom)
  const rowHeight = ROW_HEIGHT
  const lineGap = LINE_GAP
  const staffTopOffset = STAFF_TOP_OFFSET
  const barPaddingX = BAR_PADDING_X
  const timeSigMap: TimeSigPoint[] = normalizeTimeSigMap(doc.timeSigMap, '4/4')

  const part = doc.parts[options.partIndex ?? 0]
  const staff = part?.staves[options.staffIndex ?? 0]
  const clef: ScoreClef = staff?.clef ?? 'treble'
  const rawEvents: ScoreEvent[] = []
  if (staff) {
    for (const voice of staff.voices) {
      for (const event of voice.events) rawEvents.push(event)
    }
  }
  let maxEventEnd = 0
  for (const event of rawEvents) {
    if (Number.isFinite(event.tick) && Number.isFinite(event.durationTicks)) {
      maxEventEnd = Math.max(maxEventEnd, event.tick + Math.max(1, event.durationTicks))
    }
  }
  const firstSig = timeSignatureAtTick(0, timeSigMap)
  const firstBarTicks = ticksPerBar(ppq, firstSig)
  const minDuration = Math.max(0, Number.isFinite(options.minDurationTicks) ? options.minDurationTicks! : 0)
  let requestedTicks = Math.max(minDuration, maxEventEnd)
  if (requestedTicks <= 0) requestedTicks = firstBarTicks

  const bars: ScoreBarLayout[] = []
  let barNumber = 1
  let barStart = barBeatToTick(1, 1, ppq, timeSigMap)
  while (bars.length === 0 || barStart < requestedTicks) {
    let barEnd = barBeatToTick(barNumber + 1, 1, ppq, timeSigMap)
    if (!(barEnd > barStart)) barEnd = barStart + firstBarTicks
    const durationTicks = Math.max(1, barEnd - barStart)
    const sig = timeSignatureAtTick(barStart, timeSigMap)
    const beatTicks = ticksPerBeat(ppq, sig)
    const keyFifths = keyFifthsAt(doc, barStart)
    const index = barNumber - 1
    const system = Math.floor(index / barsPerRow)
    const col = index % barsPerRow
    const x = col * barWidth
    const y = system * rowHeight
    const staffTop = y + staffTopOffset
    const staffBottom = staffTop + 4 * lineGap
    bars.push({
      index,
      number: barNumber,
      startTick: barStart,
      endTick: barEnd,
      durationTicks,
      timeSig: { beats: sig.beats, beatType: sig.beatType },
      keyFifths,
      beatTicks,
      beats: sig.beats,
      system,
      col,
      x,
      y,
      width: barWidth,
      height: rowHeight,
      staffTop,
      staffBottom,
      staffMiddle: staffTop + 2 * lineGap,
    })
    barStart = barEnd
    barNumber += 1
    if (bars.length >= MAX_BARS) break
  }

  const totalTicks = bars.length > 0 ? bars[bars.length - 1]!.endTick : requestedTicks
  const systems = bars.length > 0 ? bars[bars.length - 1]!.system + 1 : 1
  const totalWidth = barsPerRow * barWidth
  const totalHeight = Math.max(rowHeight, systems * rowHeight)

  // 同 tick 分组：简谱和弦按垂直方向叠放
  const sortedEvents = rawEvents
    .filter(
      (event) =>
        Number.isFinite(event.tick) &&
        Number.isFinite(event.durationTicks) &&
        Number.isFinite(event.pitch),
    )
    .slice()
    .sort((a, b) => a.tick - b.tick || a.pitch - b.pitch || a.id.localeCompare(b.id))
  const groupMap = new Map<string, ScoreEvent[]>()
  for (const event of sortedEvents) {
    const key = `${event.staff}:${event.voice}:${event.tick}`
    const list = groupMap.get(key) ?? []
    list.push(event)
    groupMap.set(key, list)
  }

  const bottomDia = bottomDiatonicForClef(clef)
  const notes: ScoreNoteLayout[] = []
  for (const event of sortedEvents) {
    const bar = findBarForTick(bars, event.tick)
    const fifths = keyFifthsAt(doc, event.tick)
    const spelling = event.spelling ?? spellPitch(event.pitch, fifths)
    const groupKey = `${event.staff}:${event.voice}:${event.tick}`
    const group = groupMap.get(groupKey) ?? [event]
    const groupIndex = group.findIndex((item) => item.id === event.id)
    const groupSize = Math.max(1, group.length)

    let accidental: string | null = null
    let degree: number | null = null
    let octaveDots = 0
    if (view === 'staff') {
      const keyAlt = keySignatureAlters(fifths)[spelling.step]
      if (spelling.alter !== keyAlt) {
        accidental = spelling.alter > 0 ? '♯' : spelling.alter < 0 ? '♭' : '♮'
      }
    } else {
      const tonicPc = fifthsToMajorTonicPc(fifths)
      const pc = ((event.pitch % 12) + 12) % 12
      const rel = ((pc - tonicPc) % 12 + 12) % 12
      const mapped = JIANPU_MAP[rel]!
      degree = mapped.degree
      accidental = mapped.accidental || null
      octaveDots = Math.floor((event.pitch - (60 + tonicPc)) / 12)
    }

    const x = xForTick(bar, event.tick, barPaddingX)
    const usable = Math.max(1, bar.width - barPaddingX * 2)
    const clippedEnd = Math.min(bar.endTick, event.tick + Math.max(1, event.durationTicks))
    const width = Math.max(
      8,
      ((clippedEnd - Math.max(event.tick, bar.startTick)) / bar.durationTicks) * usable * 0.86,
    )

    let y: number
    let stemUp = true
    const ledgerLines: number[] = []
    if (view === 'staff') {
      const diatonic = spelling.octave * 7 + LETTER_INDEX[spelling.step]
      const stepFromBottom = diatonic - bottomDia
      y = bar.staffBottom - stepFromBottom * (lineGap / 2)
      stemUp = y >= bar.staffMiddle
      let ly = bar.staffTop - lineGap
      while (y <= ly + 1e-6) {
        ledgerLines.push(ly)
        ly -= lineGap
      }
      ly = bar.staffBottom + lineGap
      while (y >= ly - 1e-6) {
        ledgerLines.push(ly)
        ly += lineGap
      }
    } else {
      const base = bar.y + rowHeight / 2 + 8
      const offset = (groupIndex - (groupSize - 1) / 2) * 16
      y = base + offset
    }

    const flags = flagsFor(event.durationTicks, bar.beatTicks)
    notes.push({
      id: event.id,
      eventId: event.id,
      tick: event.tick,
      durationTicks: event.durationTicks,
      pitch: event.pitch,
      voice: event.voice,
      x,
      y,
      width,
      barIndex: bar.index,
      system: bar.system,
      spelling: { ...spelling },
      accidental,
      degree,
      octaveDots,
      ledgerLines,
      stemUp,
      flags,
      underlines: flags,
      isLowConfidence:
        typeof event.confidence === 'number' && event.confidence < LOW_NOTE_CONFIDENCE,
    })
  }

  // 休止符：按每小节事件覆盖区间并集计算空隙
  const rests: ScoreRestLayout[] = []
  for (const bar of bars) {
    const intervals: Array<[number, number]> = []
    for (const event of sortedEvents) {
      const start = Math.max(bar.startTick, event.tick)
      const end = Math.min(bar.endTick, event.tick + Math.max(1, event.durationTicks))
      if (end > start) intervals.push([start, end])
    }
    intervals.sort((a, b) => a[0] - b[0] || a[1] - b[1])
    const merged: Array<[number, number]> = []
    for (const interval of intervals) {
      const last = merged[merged.length - 1]
      if (last && interval[0] <= last[1]) last[1] = Math.max(last[1], interval[1])
      else merged.push([interval[0], interval[1]])
    }
    let cursor = bar.startTick
    const pushRest = (start: number, end: number) => {
      const duration = end - start
      const wholeBar = start <= bar.startTick && end >= bar.endTick
      const minRest = Math.max(1, Math.round(bar.beatTicks * 0.25))
      if (!wholeBar && duration < minRest) return
      const x = xForTick(bar, start, barPaddingX)
      const xEnd = xForTick(bar, end, barPaddingX)
      const kind = restKindFor(duration, bar.beatTicks, wholeBar)
      rests.push({
        id: `rest_${bar.index}_${start}`,
        x,
        y: view === 'staff' ? bar.staffMiddle : bar.y + rowHeight / 2 + 8,
        width: Math.max(6, xEnd - x),
        barIndex: bar.index,
        system: bar.system,
        durationTicks: duration,
        kind,
        wholeBar,
        underlines: kind === 'sixteenth' ? 2 : kind === 'eighth' ? 1 : 0,
      })
    }
    for (const [start, end] of merged) {
      if (start > cursor) pushRest(cursor, start)
      cursor = Math.max(cursor, end)
    }
    if (cursor < bar.endTick) pushRest(cursor, bar.endTick)
  }

  return {
    view,
    ppq,
    partName: part?.name ?? 'Score',
    clef,
    bars,
    notes,
    rests,
    totalTicks,
    barCount: bars.length,
    systems,
    barsPerRow,
    barWidth,
    rowHeight,
    totalWidth,
    totalHeight,
    lineGap,
    staffTopOffset,
    barPaddingX,
  }
}

/** 给定 tick → 当前谱面坐标（播放光标）。 */
export function layoutPointForTick(layout: ScoreLayout, tick: number): ScoreLayoutPoint {
  const bars = layout.bars
  if (bars.length === 0) {
    return { x: 0, y: 0, height: layout.rowHeight, system: 0, barIndex: 0 }
  }
  const t = clamp(Number.isFinite(tick) ? tick : 0, 0, layout.totalTicks)
  let bar = bars[bars.length - 1]!
  for (const candidate of bars) {
    if (t < candidate.endTick) {
      bar = candidate
      break
    }
  }
  const ratio = clamp((t - bar.startTick) / Math.max(1, bar.durationTicks), 0, 1)
  return {
    x: bar.x + ratio * bar.width,
    y: bar.y,
    height: bar.height,
    system: bar.system,
    barIndex: bar.index,
  }
}

/** 给定谱面坐标（SVG 内部坐标）→ tick/小节/system，用于点击定位。 */
export function layoutTickAtPoint(
  layout: ScoreLayout,
  x: number,
  y: number,
): ScorePointTick {
  if (layout.bars.length === 0) return { tick: 0, barIndex: 0, system: 0 }
  const system = clamp(
    Math.floor((Number.isFinite(y) ? y : 0) / Math.max(1, layout.rowHeight)),
    0,
    Math.max(0, layout.systems - 1),
  )
  const rowBars = layout.bars.filter((bar) => bar.system === system)
  if (rowBars.length === 0) return { tick: 0, barIndex: 0, system }
  let bar = rowBars[rowBars.length - 1]!
  for (const candidate of rowBars) {
    if (x < candidate.x + candidate.width) {
      bar = candidate
      break
    }
  }
  const ratio = clamp((x - bar.x) / Math.max(1, bar.width), 0, 1)
  const tick = clamp(
    Math.round(bar.startTick + ratio * bar.durationTicks),
    0,
    layout.totalTicks,
  )
  return { tick, barIndex: bar.index, system }
}
