import { describe, expect, it } from 'vitest'
import {
  CuratorError,
  parseCuratorResult,
  type CuratorInput,
} from '../curator'
import {
  analyzeLenses,
  buildMotifProposals,
  generateChordProposals,
} from '../../audio/theory'
import type { MidiNote } from '../../audio/Clip'

const seedNotes: MidiNote[] = [
  { id: 'a', pitch: 60, velocity: 96, startSec: 0, durationSec: 0.4 },
  { id: 'b', pitch: 64, velocity: 96, startSec: 0.5, durationSec: 0.4 },
  { id: 'c', pitch: 67, velocity: 96, startSec: 1.0, durationSec: 0.4 },
  { id: 'd', pitch: 60, velocity: 96, startSec: 1.5, durationSec: 0.5 },
]

function makeInput(): CuratorInput {
  const lenses = analyzeLenses(seedNotes)
  const lens = lenses[0]!
  return {
    seedName: '草稿 1',
    seedDuration: 2.2,
    seedNotes,
    lens,
    lenses,
    motifProposals: buildMotifProposals(seedNotes, 2.2, lens),
    chordProposals: generateChordProposals(lens, 4),
    tempo: 96,
    timeSignature: '4/4',
    barSec: 2.5,
  }
}

describe('parseCuratorResult', () => {
  it('parses picks, filters references and validates AI variant notes', () => {
    const input = makeInput()
    const raw = '```json\n' + JSON.stringify({
      read: '有清楚的拱形，但结尾太稳。',
      next: '把倒影接到模进后面。',
      motifPicks: [
        { id: 'motif:sequence', rank: 1, reason: '抬升后再收拢' },
        { id: 'not:a:real:id', rank: 2, reason: '应该被过滤' },
        { id: '倒影', rank: 2, reason: '按名称也能匹配' },
      ],
      chordPicks: [
        { id: 'chord:colorful', rank: 1, reason: '更有色彩' },
      ],
      variant: {
        name: '悬置',
        idea: '推迟解决',
        notes: [
          { pitch: 60, startSec: 0, durationSec: 0.4, velocity: 96 },
          { pitch: 200, startSec: 0.5, durationSec: 99, velocity: 500 },
          { pitch: 67, startSec: 99, durationSec: 0.4, velocity: 96 },
          { pitch: 64, startSec: 1.0, durationSec: 0.4, velocity: 96 },
        ],
      },
    }) + '\n```'
    const result = parseCuratorResult(raw, input)
    expect(result.read).toContain('拱形')
    expect(result.next).toContain('倒影')
    expect(result.motifPicks.map((p) => p.id)).toEqual(['motif:sequence', 'motif:inversion'])
    expect(result.chordPicks[0]!.id).toBe('chord:colorful')
    expect(result.variant).not.toBeNull()
    expect(result.variant!.kind).toBe('ai')
    expect(result.variant!.name).toBe('悬置')
    expect(result.variant!.notes).toHaveLength(3)
    expect(result.variant!.notes.map((n) => n.pitch)).toEqual([60, 127, 64])
    expect(result.variant!.notes[1]!.durationSec).toBeLessThanOrEqual(3)
  })

  it('accepts JSON surrounded by prose and rejects non-JSON', () => {
    const input = makeInput()
    const wrapped = '好的，这是我的判断：\n{"read":"有潜力","next":"再听一次","motifPicks":[],"chordPicks":[],"variant":null}'
    const result = parseCuratorResult(wrapped, input)
    expect(result.read).toBe('有潜力')
    expect(result.variant).toBeNull()

    expect(() => parseCuratorResult('抱歉，我无法完成。', input)).toThrow(CuratorError)
    try {
      parseCuratorResult('not json', input)
    } catch (err) {
      expect((err as CuratorError).code).toBe('parse')
    }
  })
})
