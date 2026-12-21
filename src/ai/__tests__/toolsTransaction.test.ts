import { beforeEach, describe, expect, it } from 'vitest'
import { createProject, createTrack } from '../../audio/Clip'
import { DEFAULT_UI, useProjectStore } from '../../state/projectStore'
import { transactionService } from '../../state/transactionService'
import { executeMondoTool } from '../tools'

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

describe('R0-E AI tool transactions', () => {
  beforeEach(resetStore)

  it('executes multi-action AI tool as one undo step and records agent provenance', async () => {
    const logBefore = transactionService.getLog().length
    const result = await executeMondoTool(
      'midi_create_clip',
      JSON.stringify({
        bars: 1,
        notes: [{ pitch: 69, start_beat: 0, duration_beats: 1, velocity: 100 }],
      }),
    )
    expect(result).toMatchObject({ ok: true, noteCount: 1 })
    expect(useProjectStore.getState().project.tracks.map((track) => track.name)).toEqual([
      'Audio 1',
      'AI MIDI',
    ])
    const clips = useProjectStore.getState().project.clips
    expect(clips).toHaveLength(1)
    expect(clips[0]?.kind).toBe('midi')
    expect(clips[0]?.kind === 'midi' ? clips[0].notes[0]?.pitch : undefined).toBe(69)
    expect(useProjectStore.getState().past).toHaveLength(1)

    const log = transactionService.getLog()
    expect(log).toHaveLength(logBefore + 1)
    expect(log[log.length - 1]).toMatchObject({
      label: 'AI 工具：midi_create_clip',
      source: 'agent',
      status: 'accepted',
      details: {
        tool: 'midi_create_clip',
        args: {
          bars: 1,
          notes: [{ pitch: 69, start_beat: 0, duration_beats: 1, velocity: 100 }],
        },
      },
    })
    expect(log[log.length - 1]?.diff.tracksAdded).toHaveLength(1)
    expect(log[log.length - 1]?.diff.clipsAdded).toHaveLength(1)

    // 单次撤销同时移除 AI 新建的 MIDI 轨与片段
    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.tracks.map((track) => track.name)).toEqual([
      'Audio 1',
    ])
    expect(useProjectStore.getState().project.clips).toHaveLength(0)
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.clips).toHaveLength(1)
  })

  it('does not add undo history or provenance for read-only AI tools', async () => {
    const logBefore = transactionService.getLog().length
    const result = await executeMondoTool('project_get_snapshot', '')
    expect(result).toMatchObject({ ok: true })
    expect(useProjectStore.getState().past).toHaveLength(0)
    expect(transactionService.getLog()).toHaveLength(logBefore)
  })
})
