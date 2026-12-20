import { beforeEach, describe, expect, it } from 'vitest'
import { LOW_NOTE_CONFIDENCE, createProject, isMidiClip } from '../../audio/Clip'
import type { TranscriptionResult } from '../../audio/transcribe'
import { buildScoreDraft, scoreDraftToMidiNotes } from '../../score/draft'
import { useProjectStore } from '../projectStore'

function resetStore(): void {
  useProjectStore.setState({
    project: createProject(),
    past: [],
    future: [],
    isDirty: false,
    projectPath: null,
    currentClipId: null,
    selectedClipIds: [],
    currentTrackId: null,
    _lastLabel: null,
    _lastCommitAt: 0,
  })
  useProjectStore.getState().commit('__test_reset__')
  useProjectStore.setState({
    past: [],
    future: [],
    isDirty: false,
    _lastLabel: null,
    _lastCommitAt: 0,
  })
}

function makeResult(): TranscriptionResult {
  const notes = [
    { id: 'n1', pitch: 60, velocity: 92, startSec: 0, durationSec: 0.5, confidence: 0.94 },
    { id: 'n2', pitch: 64, velocity: 88, startSec: 0.5, durationSec: 0.5, confidence: 0.52 },
  ]
  return {
    notes,
    rawNotes: notes.map((n) => ({ ...n })),
    duration: 1.2,
    frameCount: 80,
    voicedFrames: 60,
    voicedRatio: 0.75,
    detectedMinPitch: 60,
    detectedMaxPitch: 64,
    quantize: '1/16',
    minPitch: 48,
    maxPitch: 84,
    lowConfidenceCount: 1,
    averageConfidence: 0.73,
    lowConfidenceThreshold: LOW_NOTE_CONFIDENCE,
    warnings: [],
  }
}

describe('acceptScoreDraft chain via acceptTranscription (A3)', () => {
  beforeEach(resetStore)

  it('writes draft realization in one undoable commit, preserves low confidence and clears on manual edit', () => {
    const draft = buildScoreDraft(makeResult(), {
      tempo: 120,
      timeSignature: '4/4',
      quantize: '1/8',
      sourceName: 'vocal-take.wav',
    })
    const realization = scoreDraftToMidiNotes(draft)
    const clip = useProjectStore.getState().acceptTranscription({
      sourceName: 'vocal-take.wav',
      notes: realization.notes,
      startTime: 2,
      duration: draft.duration,
      trackId: null,
      label: '抓谱草稿',
    })
    const state = useProjectStore.getState()
    expect(state.project.tracks).toHaveLength(1)
    expect(state.project.clips).toHaveLength(1)
    expect(state.project.tracks[0]!.name).toBe('抓谱草稿 · vocal-take.wav')
    expect(state.currentClipId).toBe(clip.id)
    expect(state.currentTrackId).toBe(state.project.tracks[0]!.id)
    expect(state.past).toHaveLength(1)
    expect(state.isDirty).toBe(true)
    expect(isMidiClip(clip)).toBe(true)
    expect(clip.name).toBe('抓谱草稿 · vocal-take.wav')
    expect(clip.startTime).toBe(2)
    expect(clip.notes).toHaveLength(2)
    const lowNote = clip.notes.find((n) => n.pitch === 64)!
    expect(lowNote.confidence).toBe(0.52)
    expect(lowNote.startSec).toBeCloseTo(0.5, 6)
    const highNote = clip.notes.find((n) => n.pitch === 60)!
    expect(highNote.confidence).toBe(0.94)

    // 手动移动/改音高后清除该音 confidence，其他音保留
    useProjectStore.getState().moveMidiNotes(clip.id, [lowNote.id], 0.1, 1)
    const movedClip = useProjectStore
      .getState()
      .project.clips.find((c) => c.id === clip.id && isMidiClip(c))
    expect(movedClip && isMidiClip(movedClip)).toBe(true)
    if (movedClip && isMidiClip(movedClip)) {
      const moved = movedClip.notes.find((n) => n.id === lowNote.id)!
      expect(moved.pitch).toBe(65)
      expect(moved.confidence).toBeUndefined()
      expect(movedClip.notes.find((n) => n.id === highNote.id)!.confidence).toBe(0.94)
    }

    // 撤销手动移动恢复 confidence；再撤销一次撤销整个草稿接受（单次提交）
    useProjectStore.getState().undo()
    const afterUndoMove = useProjectStore
      .getState()
      .project.clips.find((c) => c.id === clip.id && isMidiClip(c))
    if (afterUndoMove && isMidiClip(afterUndoMove)) {
      expect(afterUndoMove.notes.find((n) => n.id === lowNote.id)!.confidence).toBe(0.52)
    }
    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.tracks).toHaveLength(0)
    expect(useProjectStore.getState().project.clips).toHaveLength(0)
    expect(useProjectStore.getState().past).toHaveLength(0)
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.clips).toHaveLength(1)
    expect(useProjectStore.getState().project.tracks).toHaveLength(1)
  })
})
