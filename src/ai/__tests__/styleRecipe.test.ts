import { describe, expect, it } from 'vitest'
import {
  StyleRecipeError,
  parseStyleRecipe,
  type StyleRecipeInput,
} from '../styleRecipe'

function makeInput(overrides: Partial<StyleRecipeInput> = {}): StyleRecipeInput {
  return {
    intent: 'Bossa Nova，但原鼓不要了',
    sourceName: '小星星',
    sourceDuration: 10,
    sourceStart: 0,
    tempo: 96,
    timeSignature: '4/4',
    barSec: 2.5,
    projectCovers: false,
    backingTracks: [
      { trackId: 'tr_drums', name: '01-Drums', role: '鼓/打击乐', noteCount: 51, clipCount: 1 },
      { trackId: 'tr_bass', name: '02-Bass', role: '贝斯/低音', noteCount: 16, clipCount: 1 },
    ],
    current: {
      styleId: 'jazz',
      chordSource: 'auto',
      writeChords: true,
      harmony: 'style',
      compingDensity: 1,
      bassDensity: 1,
      drumDensity: 1,
    },
    ...overrides,
  }
}

describe('parseStyleRecipe', () => {
  it('filters backing ids, clamps densities and falls back when project chords are missing', () => {
    const input = makeInput({ projectCovers: false })
    const raw = JSON.stringify({
      title: '轻波萨',
      summary: '去掉原鼓，保留旋律',
      rationale: 'Bossa Nova 的错位切分适合这段旋律，密度收一点避免太满。',
      next: '再试一次把贝斯密度调高。',
      styleId: 'bossa',
      chordSource: 'project',
      writeChords: false,
      muteTrackIds: ['tr_drums', 'not_a_track'],
      harmony: 'sevenths',
      compingDensity: 0.45,
      bassDensity: 1.8,
      warnings: ['鼓声部已静音'],
    })
    const result = parseStyleRecipe(raw, input)
    expect(result.title).toBe('轻波萨')
    expect(result.styleId).toBe('bossa')
    expect(result.chordSource).toBe('auto')
    expect(result.writeChords).toBe(false)
    expect(result.muteTrackIds).toEqual(['tr_drums'])
    expect(result.harmony).toBe('sevenths')
    expect(result.compingDensity).toBe(0.45)
    expect(result.bassDensity).toBe(1)
    expect(result.warnings.some((w) => w.includes('工程和弦轨'))).toBe(true)
    expect(result.warnings.some((w) => w.includes('not_a_track'))).toBe(true)
    expect(result.warnings).toContain('鼓声部已静音')
  })

  it('keeps valid project chord source when coverage exists and supports code fences', () => {
    const input = makeInput({ projectCovers: true })
    const raw =
      '```json\n' +
      JSON.stringify({
        title: '流行简化',
        summary: '使用工程和弦',
        rationale: '三和弦更干净',
        next: '',
        styleId: 'pop',
        chordSource: 'project',
        writeChords: true,
        muteTrackIds: [],
        harmony: 'triads',
        compingDensity: 0.6,
        bassDensity: 0.7,
      }) +
      '\n```'
    const result = parseStyleRecipe(raw, input)
    expect(result.styleId).toBe('pop')
    expect(result.chordSource).toBe('project')
    expect(result.harmony).toBe('triads')
    expect(result.muteTrackIds).toEqual([])
  })

  it('falls back to current style on unknown style and rejects malformed output', () => {
    const input = makeInput()
    const result = parseStyleRecipe(
      JSON.stringify({ styleId: 'polka', harmony: 'weird', compingDensity: 'x' }),
      input,
    )
    expect(result.styleId).toBe('jazz')
    expect(result.harmony).toBe('style')
    expect(result.compingDensity).toBe(1)
    expect(result.warnings.some((w) => w.includes('polka'))).toBe(true)

    expect(() => parseStyleRecipe('抱歉，我无法完成。', input)).toThrow(StyleRecipeError)
    try {
      parseStyleRecipe('not json', input)
    } catch (err) {
      expect((err as StyleRecipeError).code).toBe('parse')
    }
  })
})
