// MIDI 片段 / MIDI 音符 → ScoreDocument 适配器（A1）。
// 以秒为单位的现有 MidiNote 映射到 PPQ tick；默认按当前工程 BPM/拍号/调号与 1/16 网格量化。

import { type MidiClip, type MidiNote, type ProjectKey, type TimeSignature } from '../audio/Clip'
import {
  createScoreDocument,
  createScoreEvent,
  createScorePart,
  createScoreStaff,
  createScoreVoice,
  type ScoreClef,
  type ScoreDocument,
  type ScoreProvenance,
} from './model'
import { projectKeyToFifths, spellPitch } from './spell'
import {
  DEFAULT_PPQ,
  normalizePpq,
  normalizeTempoMap,
  normalizeTimeSigMap,
  parseTimeSignature,
  secToTick,
} from './time'

export type ScoreQuantizeGrid = 'off' | '1/16' | '1/8' | '1/4'

export interface MidiToScoreOptions {
  ppq?: number
  tempo: number
  timeSignature: TimeSignature
  key?: ProjectKey
  /** 谱面时间量化网格；默认 1/16（与钢琴卷帘/转写网格习惯一致）。 */
  grid?: ScoreQuantizeGrid
  partName?: string
  title?: string
  composer?: string
  clef?: ScoreClef
  provenance?: ScoreProvenance
}

/** 量化网格对应 tick 步长（beat=四分音符；1/4 音符=1 beat，1/16 音符=1/4 beat）。 */
export function gridStepTicks(grid: ScoreQuantizeGrid, ppq: number): number {
  const p = normalizePpq(ppq)
  switch (grid) {
    case 'off':
      return 1
    case '1/4':
      return p
    case '1/8':
      return Math.max(1, Math.round(p / 2))
    case '1/16':
    default:
      return Math.max(1, Math.round(p / 4))
  }
}

function quantizeTick(
  notes: MidiNote[],
  ppq: number,
  tempoMap: ReturnType<typeof normalizeTempoMap>,
  grid: ScoreQuantizeGrid,
):
  Array<{
    tick: number
    durationTicks: number
    pitch: number
    velocity: number
    confidence?: number
  }> {
  const step = gridStepTicks(grid, ppq)
  const minQuantizedDuration = Math.max(1, Math.round(step / 2))
  return notes
    .map((note) => {
      const pitch = Math.max(0, Math.min(127, Math.round(Number.isFinite(note.pitch) ? note.pitch : 60)))
      const rawStart = secToTick(
        Math.max(0, Number.isFinite(note.startSec) ? note.startSec : 0),
        ppq,
        tempoMap,
      )
      const rawEnd = Math.max(
        rawStart + 1,
        secToTick(
          Math.max(0, Number.isFinite(note.startSec + note.durationSec) ? note.startSec + note.durationSec : 0),
          ppq,
          tempoMap,
        ),
      )
      let tick: number
      let durationTicks: number
      if (grid === 'off') {
        tick = rawStart
        durationTicks = Math.max(1, rawEnd - rawStart)
      } else {
        tick = Math.max(0, Math.round(rawStart / step) * step)
        const roundedEnd = Math.max(tick + minQuantizedDuration, Math.round(rawEnd / step) * step)
        durationTicks = roundedEnd - tick
      }
      const velocity = Math.max(
        1,
        Math.min(127, Math.round(Number.isFinite(note.velocity) ? note.velocity : 96)),
      )
      const out: {
        tick: number
        durationTicks: number
        pitch: number
        velocity: number
        confidence?: number
      } = { tick, durationTicks, pitch, velocity }
      if (typeof note.confidence === 'number' && Number.isFinite(note.confidence)) {
        out.confidence = Math.max(0, Math.min(1, note.confidence))
      }
      return out
    })
    .sort((a, b) => a.tick - b.tick || a.pitch - b.pitch)
}

function chooseClef(notes: MidiNote[]): ScoreClef {
  if (notes.length === 0) return 'treble'
  const avg = notes.reduce((sum, n) => sum + Math.max(0, Math.min(127, n.pitch)), 0) / notes.length
  return avg < 52 ? 'bass' : 'treble'
}

export function scoreFromMidiNotes(
  notes: MidiNote[],
  options: MidiToScoreOptions,
): ScoreDocument {
  const ppq = normalizePpq(options.ppq ?? DEFAULT_PPQ)
  const tempo = Number.isFinite(options.tempo) && options.tempo > 0 ? options.tempo : 120
  const tempoMap = normalizeTempoMap([{ tick: 0, bpm: tempo }], 120)
  const sig = parseTimeSignature(options.timeSignature ?? '4/4')
  const timeSigMap = normalizeTimeSigMap([{ tick: 0, beats: sig.beats, beatType: sig.beatType }], '4/4')
  const key = options.key ?? { root: 'C', mode: 'major' }
  const fifths = projectKeyToFifths(key)
  const grid = options.grid ?? '1/16'
  const clef = options.clef ?? chooseClef(notes)
  const provenance = options.provenance ?? 'midi'

  const staff = createScoreStaff(clef, {
    id: 'staff_1',
    voices: [createScoreVoice('voice_1')],
  })
  const part = createScorePart(options.partName ?? 'Part 1', {
    id: 'part_1',
    staves: [staff],
  })
  const doc = createScoreDocument({
    ppq,
    tempoBpm: tempo,
    timeSignature: options.timeSignature,
    keyFifths: fifths,
    keyMode: key.mode,
    title: options.title,
    composer: options.composer,
    parts: [part],
  })
  // 确保 tempoMap/timeSigMap 与传入值一致（createScoreDocument 会经 normalize 再次生成）
  doc.tempoMap = tempoMap
  doc.timeSigMap = timeSigMap

  const events = quantizeTick(notes, ppq, tempoMap, grid).map((item) =>
    createScoreEvent({
      tick: item.tick,
      durationTicks: item.durationTicks,
      pitch: item.pitch,
      velocity: item.velocity,
      confidence: item.confidence,
      voice: 0,
      staff: 0,
      spelling: spellPitch(item.pitch, fifths),
      provenance,
    }),
  )
  doc.parts[0]!.staves[0]!.voices[0]!.events = events
  return doc
}

export function scoreFromMidiClip(
  clip: MidiClip,
  options: MidiToScoreOptions,
): ScoreDocument {
  return scoreFromMidiNotes(clip.notes, {
    ...options,
    partName: options.partName ?? clip.name,
    title: options.title ?? clip.name,
  })
}
