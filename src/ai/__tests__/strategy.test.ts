import { describe, expect, it } from 'vitest'
import { StrategyError, parseStrategy, type StrategyInput } from '../strategy'
import { analyzeLenses } from '../../audio/theory'
import type { MidiNote } from '../../audio/Clip'

const seedNotes: MidiNote[] = [
  { id: 'a', pitch: 60, velocity: 96, startSec: 0, durationSec: 0.4 },
  { id: 'b', pitch: 64, velocity: 96, startSec: 0.5, durationSec: 0.4 },
  { id: 'c', pitch: 67, velocity: 96, startSec: 1.0, durationSec: 0.4 },
  { id: 'd', pitch: 60, velocity: 96, startSec: 1.5, durationSec: 0.5 },
]

function makeInput(): StrategyInput {
  const lenses = analyzeLenses(seedNotes)
  return {
    intent: '像德彪西一样悬着，后半段极简律动',
    seedName: '草稿 1',
    seedDuration: 2.2,
    seedNotes,
    currentLens: lenses[0] ?? null,
    availableLenses: lenses,
    tempo: 96,
    timeSignature: '4/4',
    barSec: 2.5,
    maxMotifSteps: 3,
    maxChordCount: 4,
  }
}

describe('parseStrategy', () => {
  it('executes a valid AI strategy into deterministic motif and chords', () => {
    const input = makeInput()
    const raw = JSON.stringify({
      title: '悬着的循环',
      summary: '用 Lydian 的悬置感配一个慢变和弦',
      rationale: 'Lydian 的 #4 让主音不落地；原句接倒影保持可辨识度。',
      next: '把和弦轨改成每小节两个和弦听一次。',
      lens: { tonic: 2, modeId: 'lydian' },
      motifSteps: ['original', 'inversion', 'sequence'],
      harmony: { symbols: ['Dmaj7', 'G#dim7', 'Em7', 'A7'] },
    })
    const result = parseStrategy(raw, input)
    expect(result.title).toBe('悬着的循环')
    expect(result.lens.label).toBe('D Lydian')
    expect(result.motif.steps).toEqual(['original', 'inversion', 'sequence'])
    expect(result.motif.notes.length).toBe(seedNotes.length * 3)
    expect(result.motif.duration).toBeCloseTo(2.2 * 3, 5)
    expect(result.harmonySymbols).toEqual(['Dmaj7', 'G#dim7', 'Em7', 'A7'])
    expect(result.chords[0]!.rootPc).toBe(2)
    expect(result.warnings).toEqual([])
  })

  it('falls back on invalid lens, filters steps/chords and reports warnings', () => {
    const input = makeInput()
    const raw = JSON.stringify({
      title: 'x',
      summary: 'y',
      rationale: 'z',
      next: '',
      lens: { tonic: 99, modeId: 'nope' },
      motifSteps: ['original', 'warp', 'sequence', 'inversion', 'retrograde'],
      harmony: { symbols: ['C', 'H13', 'Am9', 'Fmaj7'] },
    })
    const result = parseStrategy(raw, input)
    expect(result.lens.id).toBe(input.currentLens!.id)
    expect(result.motif.steps).toEqual(['original', 'sequence', 'inversion'])
    expect(result.harmonySymbols).toEqual(['C', 'Am9', 'Fmaj7'])
    expect(result.warnings.some((w) => w.includes('读法'))).toBe(true)
    expect(result.warnings.some((w) => w.includes('warp'))).toBe(true)
    expect(result.warnings.some((w) => w.includes('H13'))).toBe(true)
  })

  it('rejects responses without a usable harmony or valid JSON', () => {
    const input = makeInput()
    expect(() =>
      parseStrategy(
        JSON.stringify({
          title: 'x',
          lens: { tonic: 0, modeId: 'major' },
          motifSteps: ['original', 'sequence'],
          harmony: { symbols: ['Nope', 'H13'] },
        }),
        input,
      ),
    ).toThrow(StrategyError)
    expect(() => parseStrategy('I think you should add strings.', input)).toThrow(StrategyError)
    try {
      parseStrategy('not json', input)
    } catch (err) {
      expect((err as StrategyError).code).toBe('parse')
    }
  })
})
