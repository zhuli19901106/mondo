// 兼容壳（A2）：旧 parseMusicXml / buildMusicXml 导出保留，内部转调 Score 适配器。
// 新逻辑请直接使用 src/score/musicXmlAdapter.ts（ScoreDocument ↔ MusicXML）与 performanceAdapter。

import type { MidiNote, TimeSignature } from './Clip'
import { scoreFromMidiNotes } from '../score/midiAdapter'
import {
  buildMusicXmlFromScore,
  parseMusicXmlToScore,
} from '../score/musicXmlAdapter'
import { scoreToPerformance } from '../score/performanceAdapter'

export interface ParsedScore {
  parts: { id: string; name: string; notes: MidiNote[] }[]
  divisions: number
  tempoBpm: number
  timeSignature: { beats: number; beatType: number } | null
}

/**
 * 兼容旧调用：MusicXML → 经典 parts/notes 结构。
 * 语义实现走 ScoreDocument：ties 合并、反复展开、力度/奏法按谱面语义（保持旧默认 velocity=80 当无力度时）。
 */
export function parseMusicXml(xml: string): ParsedScore {
  const score = parseMusicXmlToScore(xml)
  const realization = scoreToPerformance(score, {
    dynamicToVelocity: true,
    defaultVelocity: 80,
    expandRepeats: true,
    articulation: {
      staccatoRatio: 1,
      tenutoRatio: 1,
      legatoRatio: 1,
      accentBoost: 0,
    },
  })
  const parts = score.parts.map((part) => ({
    id: part.id,
    name: part.name,
    notes: realization.notes
      .filter((note) => note.partId === part.id)
      .map((note) => ({
        id: note.id,
        pitch: note.pitch,
        velocity: note.velocity,
        startSec: note.startSec,
        durationSec: note.durationSec,
      })),
  }))
  const firstTime = score.timeSigMap[0]
  return {
    parts,
    divisions: score.ppq,
    tempoBpm: score.tempoMap[0]?.bpm ?? 120,
    timeSignature: firstTime
      ? { beats: firstTime.beats, beatType: firstTime.beatType }
      : null,
  }
}

/** 兼容旧调用：MidiNote[] → 单 part 基础 MusicXML（由 ScoreDocument 生成，包含 key/clef/多小节/休止/和弦/跨小节 tie）。 */
export function buildMusicXml(input: {
  partName: string
  notes: MidiNote[]
  tempoBpm?: number
  divisions?: number
  beats?: number
  beatType?: number
}): string {
  const divisions = input.divisions ?? 480
  const beats = input.beats ?? 4
  const beatType = input.beatType ?? 4
  const timeSignature = `${beats}/${beatType}` as TimeSignature
  const score = scoreFromMidiNotes(input.notes, {
    ppq: divisions,
    tempo: input.tempoBpm ?? 120,
    timeSignature,
    partName: input.partName,
    grid: 'off',
    clef: 'treble',
    provenance: 'midi',
  })
  return buildMusicXmlFromScore(score)
}
