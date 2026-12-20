import { describe, expect, it } from 'vitest'
import {
  LOW_NOTE_CONFIDENCE,
  type MidiNote,
} from '../../audio/Clip'
import type { TranscribeQuantize, TranscriptionResult } from '../../audio/transcribe'
import { transcribePcm } from '../../audio/transcribe'
import {
  buildScoreDraft,
  describeScoreDraft,
  restyleScoreDraft,
  scoreDraftToMidiNotes,
  updateScoreDraftNote,
} from '../draft'
import { buildScoreLayout } from '../layout'

function note(
  id: string,
  pitch: number,
  startSec: number,
  durationSec: number,
  confidence?: number,
): MidiNote {
  return {
    id,
    pitch,
    velocity: 92,
    startSec,
    durationSec,
    ...(confidence !== undefined ? { confidence } : {}),
  }
}

function makeResult(
  notes: MidiNote[],
  overrides: Partial<TranscriptionResult> = {},
): TranscriptionResult {
  const rawNotes = overrides.rawNotes ?? notes.map((n) => ({ ...n }))
  const low = notes.filter((n) => (n.confidence ?? 1) < LOW_NOTE_CONFIDENCE).length
  return {
    notes,
    rawNotes,
    duration: 2,
    frameCount: 100,
    voicedFrames: 80,
    voicedRatio: 0.8,
    detectedMinPitch: notes.length ? Math.min(...notes.map((n) => n.pitch)) : null,
    detectedMaxPitch: notes.length ? Math.max(...notes.map((n) => n.pitch)) : null,
    quantize: '1/16',
    minPitch: 48,
    maxPitch: 84,
    lowConfidenceCount: low,
    averageConfidence: notes.length
      ? notes.reduce((sum, n) => sum + (n.confidence ?? 1), 0) / notes.length
      : null,
    lowConfidenceThreshold: LOW_NOTE_CONFIDENCE,
    warnings: [],
    ...overrides,
  }
}

const cMajorRaw: MidiNote[] = [
  note('n1', 60, 0.02, 0.48, 0.95),
  note('n2', 64, 0.51, 0.46, 0.62),
  note('n3', 67, 1.02, 0.48, 0.9),
  note('n4', 72, 1.52, 0.48, 0.85),
]

describe('score draft generation (A3)', () => {
  it('builds a key-suggested, spelled, quantized draft with low-confidence diagnostics', () => {
    const result = makeResult(cMajorRaw, {
      warnings: ['有 1 个低置信度音符（结果卡和钢琴卷帘中以黄色标记）。'],
    })
    const rawSnapshot = JSON.parse(JSON.stringify(cMajorRaw))
    const draft = buildScoreDraft(result, {
      tempo: 120,
      timeSignature: '4/4',
      quantize: '1/8',
      quantizeStrength: 1,
      sourceName: '哼唱.wav',
      title: '哼唱草稿',
      partName: '哼唱',
    })

    expect(draft.tempo).toBe(120)
    expect(draft.timeSignature).toBe('4/4')
    expect(draft.quantize).toBe('1/8')
    expect(draft.adjustments.quantizeStrength).toBe(1)
    expect(draft.adjustments.spellingMode).toBe('auto')
    expect(draft.selectedKey.label).toContain('C')
    expect(draft.selectedKey.fifths).toBe(0)
    expect(draft.keySuggestion).toEqual({ root: 'C', mode: 'major' })
    expect(draft.keyCandidates.length).toBeGreaterThanOrEqual(2)
    expect(draft.warnings.some((w) => w.includes('低置信'))).toBe(true)
    expect(draft.warnings.some((w) => w.includes('结果卡和钢琴卷帘'))).toBe(false)
    expect(draft.diagnostics).toContainEqual(
      expect.objectContaining({ noteId: 'n2', severity: 'warning' }),
    )
    expect(draft.lowConfidenceNoteIds).toEqual(['n2'])

    // 原始音符与输入结果不被修改，并保留原始时间供对比
    expect(cMajorRaw).toEqual(rawSnapshot)
    expect(result.notes).toEqual(rawSnapshot)
    expect(draft.originalNotes.map((n) => [n.startSec, n.durationSec])).toEqual([
      [0.02, 0.48],
      [0.51, 0.46],
      [1.02, 0.48],
      [1.52, 0.48],
    ])
    // 120 BPM 下 1/8 网格 = 0.25s；对齐到 0 / 0.5 / 1 / 1.5 秒
    expect(draft.notes.map((n) => [n.id, n.startSec, n.durationSec])).toEqual([
      ['n1', 0, 0.5],
      ['n2', 0.5, 0.5],
      ['n3', 1, 0.5],
      ['n4', 1.5, 0.5],
    ])
    expect(draft.notes.find((n) => n.id === 'n2')!.confidence).toBe(0.62)

    const score = draft.score
    expect(score.parts[0]!.name).toBe('哼唱')
    expect(score.metadata?.title).toBe('哼唱草稿')
    expect(score.tempoMap).toEqual([{ tick: 0, bpm: 120 }])
    expect(score.timeSigMap).toEqual([{ tick: 0, beats: 4, beatType: 4 }])
    expect(score.keySignatures[0]).toMatchObject({ tick: 0, fifths: 0 })
    const events = score.parts[0]!.staves[0]!.voices[0]!.events
    expect(events).toHaveLength(4)
    expect(events.map((e) => [e.pitch, e.tick, e.durationTicks])).toEqual([
      [60, 0, 960],
      [64, 960, 960],
      [67, 1920, 960],
      [72, 2880, 960],
    ])
    expect(events.every((e) => e.provenance === 'transcription')).toBe(true)
    expect(events[0]!.spelling).toEqual({ step: 'C', alter: 0, octave: 4 })
    expect(events[1]!.confidence).toBe(0.62)
    expect(events[2]!.spelling).toEqual({ step: 'G', alter: 0, octave: 4 })

    const realization = scoreDraftToMidiNotes(draft)
    expect(realization.notes.map((n) => n.pitch)).toEqual([60, 64, 67, 72])
    expect(realization.notes.map((n) => Number(n.startSec.toFixed(3)))).toEqual([
      0, 0.5, 1, 1.5,
    ])
    const realizedLow = realization.notes.find((n) => n.pitch === 64)!
    expect(realizedLow.confidence).toBe(0.62)
    expect((realizedLow as { provenance?: string }).provenance).toBe('score')
    expect(describeScoreDraft(draft)).toContain('低置信 1')
  })

  it('supports quantize off, strength, tempo and time-signature changes without losing original times', () => {
    const result = makeResult(cMajorRaw)
    const off = buildScoreDraft(result, {
      tempo: 120,
      timeSignature: '3/4',
      quantize: 'off',
      sourceName: 'voice',
    })
    expect(off.score.timeSigMap).toEqual([{ tick: 0, beats: 3, beatType: 4 }])
    expect(off.notes.map((n) => n.startSec)).toEqual([0.02, 0.51, 1.02, 1.52])
    expect(off.notes.map((n) => n.durationSec)).toEqual([0.48, 0.46, 0.48, 0.48])
    expect(off.diagnostics.some((d) => d.severity === 'info' && d.message.includes('未启用网格量化'))).toBe(true)
    expect(off.lowConfidenceNoteIds).toEqual(['n2'])

    const half = buildScoreDraft(result, {
      tempo: 120,
      timeSignature: '4/4',
      quantize: '1/16',
      quantizeStrength: 0.5,
      sourceName: 'voice',
    })
    // 1/16 网格 = 0.125s；0.02 → 0 的中点 0.01；0.48 → 0.5 的中点 0.49
    expect(half.notes[0]!.startSec).toBeCloseTo(0.01, 6)
    expect(half.notes[0]!.durationSec).toBeCloseTo(0.49, 6)

    const slower = buildScoreDraft(result, {
      tempo: 60,
      timeSignature: '3/4',
      quantize: '1/8',
      sourceName: 'voice',
    })
    expect(slower.tempo).toBe(60)
    expect(slower.score.tempoMap).toEqual([{ tick: 0, bpm: 60 }])
    expect(slower.timeSignature).toBe('3/4')
    expect(slower.originalNotes.map((n) => n.startSec)).toEqual([0.02, 0.51, 1.02, 1.52])
    // 60 BPM 下 1/8 网格 = 0.5s
    expect(slower.notes.map((n) => n.startSec)).toEqual([0, 0.5, 1, 1.5])

    const layout = buildScoreLayout(slower.score, { view: 'staff', barsPerRow: 2 })
    expect(layout.barCount).toBeGreaterThanOrEqual(1)
    expect(layout.notes).toHaveLength(4)
  })

  it('switches key candidates and spelling modes while preserving draft edits', () => {
    const result = makeResult([
      note('f1', 66, 0, 0.5, 0.9),
      note('f2', 69, 0.5, 0.5, 0.88),
    ])
    const draft = buildScoreDraft(result, {
      tempo: 120,
      timeSignature: '4/4',
      quantize: '1/8',
      key: { root: 'G', mode: 'major' },
      spellingMode: 'auto',
      sourceName: 'riff',
    })
    expect(draft.selectedKey.label).toBe('G 大调')
    expect(draft.selectedKey.fifths).toBe(1)
    expect(draft.score.keySignatures[0]!.fifths).toBe(1)
    expect(draft.score.parts[0]!.staves[0]!.voices[0]!.events[0]!.spelling).toEqual({
      step: 'F',
      alter: 1,
      octave: 4,
    })

    // 逐音修正后再切换拼写，不应丢弃修正
    const edited = updateScoreDraftNote(draft, 'f2', { pitch: 70 })
    const flats = restyleScoreDraft(edited, { spellingMode: 'flats' })
    expect(flats.notes.find((n) => n.id === 'f2')!.pitch).toBe(70)
    expect(flats.adjustments.spellingMode).toBe('flats')
    expect(flats.selectedKey.label).toBe('G 大调')
    expect(flats.score.parts[0]!.staves[0]!.voices[0]!.events[0]!.spelling).toEqual({
      step: 'G',
      alter: -1,
      octave: 4,
    })

    const sharps = restyleScoreDraft(flats, { spellingMode: 'sharps' })
    expect(sharps.score.parts[0]!.staves[0]!.voices[0]!.events[0]!.spelling).toEqual({
      step: 'F',
      alter: 1,
      octave: 4,
    })

    // 候选调性切换
    const cDraft = buildScoreDraft(makeResult(cMajorRaw), {
      tempo: 120,
      timeSignature: '4/4',
      quantize: '1/8',
      sourceName: 'voice',
    })
    const other = cDraft.keyCandidates.find((candidate) => candidate.id !== cDraft.selectedKey.id)
    expect(other).toBeDefined()
    const switched = restyleScoreDraft(cDraft, { keyCandidateId: other!.id })
    expect(switched.selectedKey.id).toBe(other!.id)
    expect(switched.score.keySignatures[0]!.fifths).toBe(other!.fifths)
    expect(switched.notes.map((n) => n.id)).toEqual(cDraft.notes.map((n) => n.id))
  })

  it('clears confidence only when pitch/timing/duration is manually corrected', () => {
    const result = makeResult(cMajorRaw)
    const draft = buildScoreDraft(result, {
      tempo: 120,
      timeSignature: '4/4',
      quantize: '1/8',
      sourceName: 'voice',
    })
    expect(buildScoreLayout(draft.score, { view: 'staff' }).notes.filter((n) => n.isLowConfidence)).toHaveLength(1)

    const velocityOnly = updateScoreDraftNote(draft, 'n2', { velocity: 110 })
    expect(velocityOnly.notes.find((n) => n.id === 'n2')!.confidence).toBe(0.62)
    expect(velocityOnly.lowConfidenceNoteIds).toEqual(['n2'])

    const corrected = updateScoreDraftNote(draft, 'n2', { pitch: 65, durationSec: 0.75 })
    const fixed = corrected.notes.find((n) => n.id === 'n2')!
    expect(fixed.pitch).toBe(65)
    expect(fixed.durationSec).toBe(0.75)
    expect(fixed.confidence).toBeUndefined()
    expect(corrected.lowConfidenceNoteIds).toEqual([])
    expect(corrected.diagnostics.some((d) => d.noteId === 'n2')).toBe(false)
    expect(corrected.score.parts[0]!.staves[0]!.voices[0]!.events.find((e) => e.pitch === 65)!.confidence).toBeUndefined()
    expect(buildScoreLayout(corrected.score, { view: 'staff' }).notes.filter((n) => n.isLowConfidence)).toHaveLength(0)
    const realized = scoreDraftToMidiNotes(corrected).notes.find((n) => n.pitch === 65)!
    expect('confidence' in realized).toBe(false)
    expect(corrected.notes.find((n) => n.id === 'n1')!.confidence).toBe(0.95)

    const startEdited = updateScoreDraftNote(draft, 'n1', { startSec: 0.25 })
    expect(startEdited.notes.find((n) => n.id === 'n1')!.confidence).toBeUndefined()
  })

  it('handles empty/noise transcription results with warnings and a safe empty score', () => {
    const result = makeResult([], {
      duration: 1.2,
      voicedFrames: 0,
      voicedRatio: 0,
      detectedMinPitch: null,
      detectedMaxPitch: null,
      averageConfidence: null,
      warnings: ['没有检测到清晰的单声部旋律；可尝试调整音高范围、最短音符或换更干净的音频。'],
      rawNotes: [],
    })
    const draft = buildScoreDraft(result, {
      tempo: 120,
      timeSignature: '4/4',
      quantize: '1/16',
      sourceName: 'noise.wav',
    })
    expect(draft.notes).toEqual([])
    expect(draft.originalNotes).toEqual([])
    expect(draft.lowConfidenceNoteIds).toEqual([])
    expect(draft.selectedKey.label).toContain('C')
    expect(draft.score.parts[0]!.staves[0]!.voices[0]!.events).toEqual([])
    expect(draft.warnings.some((w) => w.includes('没有检测到清晰'))).toBe(true)
    expect(draft.warnings.some((w) => w.includes('没有可生成谱面的音符'))).toBe(true)
    expect(scoreDraftToMidiNotes(draft).notes).toEqual([])
    const layout = buildScoreLayout(draft.score, { view: 'staff' })
    expect(layout.barCount).toBe(1)
    expect(layout.notes).toEqual([])
  })

  it('integrates with transcribePcm rawNotes and supports re-quantization', async () => {
    const sampleRate = 22050
    const tones = [
      { pitch: 60, startSec: 0, durationSec: 0.38 },
      { pitch: 64, startSec: 0.5, durationSec: 0.38 },
      { pitch: 67, startSec: 1.0, durationSec: 0.38 },
      { pitch: 72, startSec: 1.5, durationSec: 0.38 },
    ]
    const samples = new Float32Array(Math.ceil(2.1 * sampleRate))
    for (const tone of tones) {
      const freq = 440 * Math.pow(2, (tone.pitch - 69) / 12)
      const start = Math.floor(tone.startSec * sampleRate)
      const end = Math.min(samples.length, Math.floor((tone.startSec + tone.durationSec) * sampleRate))
      const fade = Math.floor(sampleRate * 0.008)
      for (let i = start; i < end; i++) {
        const local = i - start
        const total = end - start
        const env = Math.min(1, local / fade, (total - local) / fade)
        samples[i] = samples[i]! + 0.5 * env * Math.sin((2 * Math.PI * freq * local) / sampleRate)
      }
    }
    const result = await transcribePcm(samples, sampleRate, {
      tempo: 120,
      quantize: '1/16',
      minPitch: 48,
      maxPitch: 84,
      minDurationMs: 60,
    })
    expect(result.notes.length).toBeGreaterThanOrEqual(3)
    expect(result.rawNotes?.length).toBe(result.notes.length)
    const draft = buildScoreDraft(result, {
      tempo: 120,
      timeSignature: '4/4',
      quantize: '1/8',
      sourceName: 'synth.wav',
    })
    expect(draft.notes.length).toBe(result.notes.length)
    expect(draft.originalNotes.length).toBe(result.rawNotes!.length)
    const events = draft.score.parts[0]!.staves[0]!.voices[0]!.events
    expect(events.length).toBe(result.notes.length)
    // 每次重新对齐网格：1/8 = 0.25s
    for (const note of draft.notes) {
      expect(Math.abs(note.startSec / 0.25 - Math.round(note.startSec / 0.25))).toBeLessThan(0.001)
    }
  })
})
