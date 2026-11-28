// L7 Loop 库：内置 16 + 外部导入
// v1 占位策略：内置 loop 不依赖外部 .mid 文件，runtime 生成 MIDI notes
// 等真实 .mid 文件就位后，只需替换 getBuiltinNotes 的实现即可

import type { MidiNote } from './Clip'

export type LoopKind = 'audio' | 'midi'

export type LoopCategory =
  | 'builtin-drums'
  | 'builtin-bass'
  | 'builtin-chords'
  | 'builtin-ambient'
  | 'user'

export interface Loop {
  id: string
  /** builtin:<id> 或 user:<relPath> */
  source: string
  kind: LoopKind
  name: string
  /** 默认根音（MIDI Loop 用，0=C-1） */
  rootNote?: number
  /** 工程 BPM（拖入时） */
  bpm?: number
  category: LoopCategory
  /** 拖入时使用的默认 Track 名 */
  trackName: string
  /** 长度（小节） */
  bars: number
}

/** 16 个内置 MIDI Loop */
export const BUILT_IN_LOOPS: Loop[] = [
  // drums (4)
  { id: 'kick-snare-hat-90',     source: 'builtin:kick-snare-hat-90',     kind: 'midi', name: 'Kick-Snare-Hat (90)',  bpm: 90,  category: 'builtin-drums',   trackName: 'Drums',   bars: 2, rootNote: 36 },
  { id: 'four-on-floor-120',     source: 'builtin:four-on-floor-120',     kind: 'midi', name: 'Four on Floor (120)', bpm: 120, category: 'builtin-drums',   trackName: 'Drums',   bars: 2, rootNote: 36 },
  { id: 'shuffle-100',           source: 'builtin:shuffle-100',           kind: 'midi', name: 'Shuffle (100)',       bpm: 100, category: 'builtin-drums',   trackName: 'Drums',   bars: 2, rootNote: 36 },
  { id: 'breakbeat-140',         source: 'builtin:breakbeat-140',         kind: 'midi', name: 'Breakbeat (140)',     bpm: 140, category: 'builtin-drums',   trackName: 'Drums',   bars: 2, rootNote: 36 },
  // bass (4)
  { id: 'walking-c-major',       source: 'builtin:walking-c-major',       kind: 'midi', name: 'Walking Bass (Cmaj)', bpm: 120, category: 'builtin-bass',    trackName: 'Bass',    bars: 2, rootNote: 36 },
  { id: 'sub-pattern',           source: 'builtin:sub-pattern',           kind: 'midi', name: 'Sub Pattern',         bpm: 120, category: 'builtin-bass',    trackName: 'Bass',    bars: 2, rootNote: 36 },
  { id: 'rock-eighths',          source: 'builtin:rock-eighths',          kind: 'midi', name: 'Rock Eighths',        bpm: 120, category: 'builtin-bass',    trackName: 'Bass',    bars: 2, rootNote: 36 },
  { id: 'funk-slap',             source: 'builtin:funk-slap',             kind: 'midi', name: 'Funk Slap',           bpm: 110, category: 'builtin-bass',    trackName: 'Bass',    bars: 2, rootNote: 36 },
  // chords (4)
  { id: 'pop-progression-1564',  source: 'builtin:pop-progression-1564',  kind: 'midi', name: 'Pop I-V-vi-IV',       bpm: 120, category: 'builtin-chords',  trackName: 'Chords',  bars: 4, rootNote: 60 },
  { id: 'jazz-ii-v-i',           source: 'builtin:jazz-ii-v-i',           kind: 'midi', name: 'Jazz ii-V-I',         bpm: 120, category: 'builtin-chords',  trackName: 'Chords',  bars: 4, rootNote: 60 },
  { id: 'epic-i-v',              source: 'builtin:epic-i-v',              kind: 'midi', name: 'Epic I-V',            bpm: 100, category: 'builtin-chords',  trackName: 'Chords',  bars: 4, rootNote: 60 },
  { id: 'ambient-pad',           source: 'builtin:ambient-pad',           kind: 'midi', name: 'Ambient Pad',         bpm: 80,  category: 'builtin-chords',  trackName: 'Chords',  bars: 4, rootNote: 60 },
  // ambient (4)
  { id: 'drone-c',               source: 'builtin:drone-c',               kind: 'midi', name: 'Drone (C)',           bpm: 80,  category: 'builtin-ambient', trackName: 'Ambient', bars: 4, rootNote: 48 },
  { id: 'arpeggio-em',           source: 'builtin:arpeggio-em',           kind: 'midi', name: 'Arpeggio (Em)',       bpm: 120, category: 'builtin-ambient', trackName: 'Ambient', bars: 4, rootNote: 64 },
  { id: 'riser-impact',          source: 'builtin:riser-impact',          kind: 'midi', name: 'Riser + Impact',      bpm: 100, category: 'builtin-ambient', trackName: 'Ambient', bars: 2, rootNote: 60 },
  { id: 'fx-sweep',              source: 'builtin:fx-sweep',              kind: 'midi', name: 'FX Sweep',            bpm: 100, category: 'builtin-ambient', trackName: 'Ambient', bars: 2, rootNote: 60 },
]

/** 给定 loopId 返回对应 MIDI notes（runtime 程序化生成） */
export function getBuiltinNotes(loopId: string, tempoBpm: number): MidiNote[] {
  const loop = BUILT_IN_LOOPS.find((l) => l.id === loopId)
  if (!loop) return []
  const secPerBeat = 60 / tempoBpm
  const beat = secPerBeat
  const half = secPerBeat / 2
  const sixteenth = secPerBeat / 4

  switch (loop.category) {
    case 'builtin-drums': return drumPattern(loop.id, beat, half, sixteenth)
    case 'builtin-bass': return bassPattern(loop.id, beat, half)
    case 'builtin-chords': return chordPattern(loop.id, beat, loop.bars)
    case 'builtin-ambient': return ambientPattern(loop.id, beat, loop.bars)
    default: return []
  }
}

// ---------- 程序化生成的 pattern ----------
// 鼓：kick = C2 (36), snare = D2 (38), hat = F#2 (42)

function drumPattern(id: string, beat: number, half: number, sixteenth: number): MidiNote[] {
  const out: MidiNote[] = []
  const KICK = 36, SNARE = 38, HAT = 42
  const bars = 2
  const totalBeats = bars * 4
  // 每拍 kick 在 0、2；snare 在 1、3；hat 每 8 分
  for (let bar = 0; bar < bars; bar++) {
    const t0 = bar * 4 * beat
    out.push({ id: 'n' + out.length, pitch: KICK, velocity: 100, startSec: t0, durationSec: half })
    out.push({ id: 'n' + out.length, pitch: SNARE, velocity: 90, startSec: t0 + beat, durationSec: half })
    out.push({ id: 'n' + out.length, pitch: KICK, velocity: 100, startSec: t0 + 2 * beat, durationSec: half })
    out.push({ id: 'n' + out.length, pitch: SNARE, velocity: 90, startSec: t0 + 3 * beat, durationSec: half })
    for (let i = 0; i < 8; i++) {
      out.push({ id: 'n' + out.length, pitch: HAT, velocity: 70, startSec: t0 + i * half, durationSec: sixteenth * 2 })
    }
  }
  void totalBeats
  void id
  return out
}

function bassPattern(id: string, beat: number, half: number): MidiNote[] {
  const out: MidiNote[] = []
  const root = 36
  const pattern = [0, 3, 5, 7, 5, 3, 0, -5] // 半音偏移
  for (let bar = 0; bar < 2; bar++) {
    const t0 = bar * 4 * beat
    pattern.forEach((semi, i) => {
      out.push({
        id: 'n' + out.length,
        pitch: root + semi,
        velocity: 90,
        startSec: t0 + i * half,
        durationSec: half * 0.9,
      })
    })
  }
  void id
  return out
}

function chordPattern(id: string, beat: number, bars: number): MidiNote[] {
  const out: MidiNote[] = []
  const root = 60
  // I-V-vi-IV (Cmaj / Gmaj / Am / Fmaj) → pitches
  const chordSeqs: number[][] = [
    [0, 4, 7],   // I
    [-5, -1, 2], // V (G: -5 = G below C)
    [-3, 0, 4],  // vi (Am)
    [-8, -5, -1],// IV (F: -8 = F below C, -5 G, -1 Bb)
  ]
  // 简单铺：每小节一个和弦，每拍按 8 分弹奏 chord
  for (let bar = 0; bar < bars; bar++) {
    const chord = chordSeqs[bar % 4]!
    const t0 = bar * 4 * beat
    for (let beatIdx = 0; beatIdx < 4; beatIdx++) {
      const tBeat = t0 + beatIdx * beat
      chord.forEach((semi) => {
        out.push({
          id: 'n' + out.length,
          pitch: root + semi,
          velocity: 80,
          startSec: tBeat,
          durationSec: beat * 0.85,
        })
      })
    }
  }
  void id
  return out
}

function ambientPattern(id: string, beat: number, bars: number): MidiNote[] {
  const out: MidiNote[] = []
  const root = 60
  if (id === 'drone-c') {
    // 单一长音 4 小节
    out.push({ id: 'n0', pitch: root, velocity: 80, startSec: 0, durationSec: bars * 4 * beat })
  } else if (id === 'arpeggio-em') {
    // Em arpeggio: E G B 重复
    const semi = [0, 3, 7]
    for (let i = 0; i < bars * 8; i++) {
      out.push({
        id: 'n' + i,
        pitch: root + semi[i % 3]!,
        velocity: 75,
        startSec: i * beat / 2,
        durationSec: beat * 0.4,
      })
    }
  } else if (id === 'riser-impact') {
    // 快速上行 + 终止强音
    for (let i = 0; i < 8; i++) {
      out.push({ id: 'n' + i, pitch: 48 + i * 2, velocity: 60, startSec: i * beat / 4, durationSec: beat / 3 })
    }
    out.push({ id: 'n8', pitch: 60, velocity: 110, startSec: bars * 4 * beat - 0.1, durationSec: 0.5 })
  } else if (id === 'fx-sweep') {
    // 上行 7 → 终止
    for (let i = 0; i < 16; i++) {
      out.push({ id: 'n' + i, pitch: 48 + i, velocity: 60, startSec: i * beat / 4, durationSec: beat / 5 })
    }
  }
  return out
}