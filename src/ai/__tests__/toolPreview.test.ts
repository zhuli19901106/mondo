import { beforeEach, describe, expect, it } from 'vitest'
import { createProject, createTrack } from '../../audio/Clip'
import { DEFAULT_UI, useProjectStore } from '../../state/projectStore'
import { transactionService } from '../../state/transactionService'
import {
  isToolFailureResult,
  previewMondoTool,
  toolRequiresPreview,
} from '../tools'

function resetStore(): void {
  const project = createProject()
  project.tracks.push(createTrack(0, 'audio', 'Audio 1'))
  useProjectStore.setState({
    project,
    ui: { ...DEFAULT_UI },
    past: [],
    future: [],
    isDirty: false,
    projectPath: null,
    currentClipId: null,
    selectedClipIds: [],
    currentTrackId: null,
    currentTime: 0,
    arrangeTime: 0,
    isPlaying: false,
    isPaused: false,
    loopStart: null,
    loopEnd: null,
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

describe('R0-Q AI tool preview', () => {
  beforeEach(resetStore)

  it('previews a write tool diff via dry-run and rolls back without history or provenance', async () => {
    const logBefore = transactionService.getLog().length
    const outcome = await previewMondoTool(
      'midi_create_clip',
      JSON.stringify({
        bars: 1,
        notes: [{ pitch: 69, start_beat: 0, duration_beats: 1, velocity: 100 }],
      }),
    )
    expect(outcome.requiresPreview).toBe(true)
    if (!outcome.requiresPreview || !('preview' in outcome)) {
      throw new Error('expected preview outcome')
    }
    expect(outcome.preview.toolName).toBe('midi_create_clip')
    expect(outcome.preview.description.length).toBeGreaterThan(0)
    expect(outcome.preview.diff.tracksAdded).toHaveLength(1)
    expect(outcome.preview.diff.clipsAdded).toHaveLength(1)
    expect(outcome.result).toMatchObject({ ok: true, noteCount: 1 })

    // 试运行后工程、撤销历史、dirty 与 Provenance 均保持原样
    const state = useProjectStore.getState()
    expect(state.project.tracks.map((track) => track.name)).toEqual(['Audio 1'])
    expect(state.project.clips).toHaveLength(0)
    expect(state.past).toHaveLength(0)
    expect(state.isDirty).toBe(false)
    expect(transactionService.getLog()).toHaveLength(logBefore)
  })

  it('skips preview for read-only tools and reports validation failures cleanly', async () => {
    expect(toolRequiresPreview('project_get_snapshot')).toBe(false)
    expect(toolRequiresPreview('analyze_mix')).toBe(false)
    expect(toolRequiresPreview('midi_create_clip')).toBe(true)
    await expect(previewMondoTool('project_get_snapshot', '')).resolves.toEqual({
      requiresPreview: false,
    })

    const failed = await previewMondoTool(
      'midi_set_notes',
      JSON.stringify({ clipId: 'missing_clip', notes: [] }),
    )
    expect(failed.requiresPreview).toBe(true)
    if (!failed.requiresPreview || !('preview' in failed)) {
      throw new Error('expected preview outcome for failed tool')
    }
    expect(isToolFailureResult(failed.result)).toBe(true)
    expect(failed.preview.diff.totalChanges).toBe(0)
    expect(useProjectStore.getState().past).toHaveLength(0)

    const badJson = await previewMondoTool('midi_create_clip', '{not json')
    expect(badJson).toEqual({ requiresPreview: true, error: '工具参数不是合法 JSON' })
  })
})
