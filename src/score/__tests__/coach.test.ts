import { describe, expect, it } from 'vitest'
import { createMidiNote, type MidiNote } from '../../audio/Clip'
import { scoreFromMidiNotes } from '../midiAdapter'
import {
  applyCoachViewPatch,
  buildCoachViewPatch,
  buildScoreCoachReport,
  coachHasLowConfidence,
  mergeCoachViewPatches,
  scoreKeyAlterSummary,
} from '../coach'
import { buildScoreLayout } from '../layout'

function makeScore(
  notes: MidiNote[],
  options: {
    key?: { root: 'C' | 'D' | 'E' | 'F#' | 'G' | 'A' | 'B'; mode: 'major' | 'minor' }
    tempo?: number
    timeSignature?: '4/4' | '3/4' | '6/8' | '7/8'
    clef?: 'treble' | 'bass' | 'alto'
    grid?: 'off' | '1/16' | '1/8' | '1/4'
  } = {},
) {
  return scoreFromMidiNotes(notes, {
    tempo: options.tempo ?? 120,
    timeSignature: options.timeSignature ?? '4/4',
    key: options.key ?? { root: 'C', mode: 'major' },
    grid: options.grid ?? 'off',
    ppq: 960,
    partName: 'Coach Test',
    title: 'Coach Test',
    clef: options.clef ?? 'treble',
    provenance: 'midi',
  })
}

describe('score coach (A5-2 proposal slice)', () => {
  it('rates simple vs dense/wide scores and lists difficulty factors', () => {
    const easyNotes = [60, 62, 64, 65, 67, 69, 71, 72].map((pitch, i) =>
      createMidiNote(pitch, i * 0.5, 0.45, 90),
    )
    const easy = buildScoreCoachReport(makeScore(easyNotes))
    expect(easy.metrics.totalNotes).toBe(8)
    expect(easy.metrics.barCount).toBe(2)
    expect(easy.difficulty.level).toBe(1)
    expect(easy.difficulty.label).toBe('入门')
    expect(easy.difficulty.score).toBeLessThan(30)
    expect(easy.difficulty.factors.length).toBeGreaterThanOrEqual(4)
    expect(easy.metrics.averageNotesPerBar).toBeCloseTo(4, 6)

    const hardNotes: MidiNote[] = []
    for (let i = 0; i < 64; i += 1) {
      const pitch = i % 2 === 0 ? 36 : 84
      hardNotes.push(createMidiNote(pitch, i * 0.125, 0.11, 96))
      if (i % 4 === 0) hardNotes.push(createMidiNote(pitch + 7, i * 0.125, 0.11, 96))
    }
    const hard = buildScoreCoachReport(makeScore(hardNotes, { tempo: 132 }))
    expect(hard.metrics.barCount).toBeGreaterThan(2)
    expect(hard.metrics.shortNoteCount).toBeGreaterThan(40)
    expect(hard.metrics.maxPolyphony).toBe(2)
    expect(hard.metrics.leapCount).toBeGreaterThan(10)
    expect(hard.difficulty.level).toBeGreaterThanOrEqual(4)
    expect(hard.difficulty.score).toBeGreaterThan(easy.difficulty.score + 30)
    expect(hard.difficulty.summary).toContain('Lv.')
  })

  it('proposes a key/spelling view suggestion and applies it only to a score clone', () => {
    // 音符更接近 G 大调（含 F#、结尾 G），但工程调性为 C 大调
    const notes = [67, 71, 69, 72, 74, 78, 76, 79].map((pitch, i) =>
      createMidiNote(pitch, i * 0.5, 0.45, 90),
    )
    const base = makeScore(notes, { key: { root: 'C', mode: 'major' } })
    const report = buildScoreCoachReport(base)
    const spelling = report.suggestions.find((s) => s.kind === 'spelling')
    expect(spelling).toBeDefined()
    expect(spelling!.view?.keyFifths).toBeDefined()
    expect(spelling!.title).toContain('读谱')
    expect(spelling!.view?.keyFifths).not.toBe(0)

    const patched = applyCoachViewPatch(base, spelling!.view)
    expect(patched).not.toBe(base)
    expect(patched.keySignatures[0]!.fifths).toBe(spelling!.view!.keyFifths)
    // 原谱对象未被修改
    expect(base.keySignatures[0]!.fifths).toBe(0)
    expect(base.parts[0]!.name).toBe('Coach Test')
    const patchedEvents = patched.parts[0]!.staves[0]!.voices[0]!.events
    const eventF = patchedEvents.find((event) => event.pitch === 78)!
    expect(eventF.spelling).toEqual({ step: 'F', alter: 1, octave: 5 })
    expect(scoreKeyAlterSummary(patched)).toContain('F#')
    expect(buildScoreLayout(patched, { view: 'staff' }).notes.length).toBe(notes.length)
  })

  it('proposes a two-staff hand split for wide ranges and applies it in view document', () => {
    const notes = [
      createMidiNote(36, 0, 1, 90),
      createMidiNote(40, 0, 1, 90),
      createMidiNote(72, 0, 1, 90),
      createMidiNote(76, 0.5, 0.5, 90),
      createMidiNote(43, 0.5, 0.5, 90),
    ]
    const base = makeScore(notes)
    const report = buildScoreCoachReport(base)
    const voice = report.suggestions.find((s) => s.kind === 'voice')
    expect(voice).toBeDefined()
    expect(voice!.view?.splitHands?.splitPitch).toBeGreaterThanOrEqual(43)
    const patched = applyCoachViewPatch(base, voice!.view)
    expect(patched.parts[0]!.staves).toHaveLength(2)
    expect(patched.parts[0]!.staves[0]!.clef).toBe('treble')
    expect(patched.parts[0]!.staves[1]!.clef).toBe('bass')
    const upper = patched.parts[0]!.staves[0]!.voices[0]!.events
    const lower = patched.parts[0]!.staves[1]!.voices[0]!.events
    expect(upper.length).toBeGreaterThan(0)
    expect(lower.length).toBeGreaterThan(0)
    expect(upper.every((e) => e.pitch >= voice!.view!.splitHands!.splitPitch)).toBe(true)
    expect(lower.every((e) => e.pitch < voice!.view!.splitHands!.splitPitch)).toBe(true)
    // 原始 score 仍是单谱表
    expect(base.parts[0]!.staves).toHaveLength(1)
    const upperLayout = buildScoreLayout(patched, { staffIndex: 0 })
    const lowerLayout = buildScoreLayout(patched, { staffIndex: 1 })
    expect(upperLayout.notes).toHaveLength(upper.length)
    expect(lowerLayout.notes).toHaveLength(lower.length)
  })

  it('proposes a bass clef for low-register notes written in treble clef', () => {
    const notes = [36, 38, 40, 41, 43, 45, 47].map((pitch, i) =>
      createMidiNote(pitch, i * 0.5, 0.45, 88),
    )
    const base = makeScore(notes, { clef: 'treble' })
    const report = buildScoreCoachReport(base)
    const voice = report.suggestions.find((s) => s.kind === 'voice')
    expect(voice).toBeDefined()
    expect(voice!.view?.clef).toBe('bass')
    const patched = applyCoachViewPatch(base, voice!.view)
    expect(patched.parts[0]!.staves[0]!.clef).toBe('bass')
    expect(base.parts[0]!.staves[0]!.clef).toBe('treble')
  })

  it('proposes slow-practice bar ranges and merges/validates view patches', () => {
    const notes = [
      createMidiNote(60, 0, 0.5, 90),
      createMidiNote(62, 0.5, 0.5, 90),
      createMidiNote(64, 1.0, 0.25, 90),
      createMidiNote(65, 1.25, 0.25, 90),
      createMidiNote(48, 1.5, 0.5, 90),
      createMidiNote(79, 2.0, 0.25, 90),
      createMidiNote(60, 2.25, 0.25, 90),
      createMidiNote(62, 2.5, 0.25, 90),
      createMidiNote(64, 2.75, 0.25, 90),
    ]
    // 2 小节 4/4：0-2s 第一小节有快速音/大跳，2-4s 第二小节
    const base = makeScore(notes, { tempo: 100 })
    const report = buildScoreCoachReport(base)
    const practice = report.suggestions.filter((s) => s.kind === 'practice')
    expect(practice.length).toBeGreaterThanOrEqual(1)
    expect(practice[0]!.barRange?.[0]).toBeGreaterThanOrEqual(1)
    expect(practice[0]!.rangeTicks!.endTick).toBeGreaterThan(practice[0]!.rangeTicks!.startTick)
    expect(practice[0]!.suggestedTempo).toBeGreaterThanOrEqual(20)
    expect(practice[0]!.suggestedTempo).toBeLessThan(100)
    expect(practice[0]!.description).toContain('BPM')

    const patch = mergeCoachViewPatches([
      { keyFifths: 1, keyMode: 'major', spellingMode: 'auto' },
      null,
      { splitHands: { splitPitch: 60 } },
    ])
    expect(patch).toEqual({
      keyFifths: 1,
      keyMode: 'major',
      spellingMode: 'auto',
      splitHands: { splitPitch: 60 },
    })
    expect(mergeCoachViewPatches([])).toEqual({})
    expect(applyCoachViewPatch(base, patch).keySignatures[0]!.fifths).toBe(1)

    // 预览覆盖已接受视图补丁；练习类建议没有 view，不影响谱面
    const viewReport = buildScoreCoachReport(
      makeScore(
        [67, 71, 69, 72, 74, 78, 76, 79].map((pitch, i) =>
          createMidiNote(pitch, i * 0.5, 0.45, 90),
        ),
        { key: { root: 'C', mode: 'major' } },
      ),
    )
    const spellingId = viewReport.suggestions.find((s) => s.kind === 'spelling')!.id
    const practiceId = viewReport.suggestions.find((s) => s.kind === 'practice')?.id ?? 'none'
    expect(buildCoachViewPatch(viewReport, [spellingId], spellingId).keyFifths).toBeDefined()
    expect(buildCoachViewPatch(viewReport, [practiceId], null)).toEqual({})
    expect(buildCoachViewPatch(viewReport, [], null)).toEqual({})
  })

  it('returns warnings for empty score and tracks low-confidence notes', () => {
    const empty = buildScoreCoachReport(makeScore([]))
    expect(empty.difficulty.level).toBe(1)
    expect(empty.suggestions).toEqual([])
    expect(empty.warnings.length).toBeGreaterThan(0)
    const low = { ...createMidiNote(60, 0, 0.5, 90), confidence: 0.4 }
    const score = makeScore([low])
    expect(buildScoreCoachReport(score).metrics.lowConfidenceCount).toBe(1)
    expect(coachHasLowConfidence(score)).toBe(true)
  })
})
