import { beforeEach, describe, expect, it } from 'vitest'
import { createProject, createTrack } from '../../audio/Clip'
import { DEFAULT_UI, useProjectStore } from '../projectStore'
import { TransactionService } from '../transactionService'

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

describe('R0-E projectStore.runProjectTransaction', () => {
  beforeEach(resetStore)

  it('folds multiple store actions into one undo step and supports nested transactions', async () => {
    const store = useProjectStore.getState()
    await store.runProjectTransaction('batch-add', async () => {
      useProjectStore.getState().addTrack('midi', 'MIDI Batch')
      await useProjectStore.getState().runProjectTransaction('nested', () => {
        useProjectStore.getState().addTrack('audio', 'Audio Batch')
      })
    })

    const state = useProjectStore.getState()
    expect(state.project.tracks.map((track) => track.name)).toEqual([
      'Audio 1',
      'MIDI Batch',
      'Audio Batch',
    ])
    expect(state.past).toHaveLength(1)
    expect(state.isDirty).toBe(true)

    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.tracks.map((track) => track.name)).toEqual([
      'Audio 1',
    ])
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.tracks.map((track) => track.name)).toEqual([
      'Audio 1',
      'MIDI Batch',
      'Audio Batch',
    ])
  })

  it('rolls back all project writes when the transaction throws', async () => {
    const store = useProjectStore.getState()
    const pastBefore = store.past.length
    await expect(
      store.runProjectTransaction('failing-batch', () => {
        useProjectStore.getState().setProjectTempo(155)
        useProjectStore.getState().setProjectName('不应保留')
        throw new Error('boom')
      }),
    ).rejects.toThrow('boom')

    const state = useProjectStore.getState()
    expect(state.project.tempo).toBe(120)
    expect(state.project.name).toBe('未命名')
    expect(state.past).toHaveLength(pastBefore)
    expect(state.isDirty).toBe(false)
  })

  it('rolls back when shouldCommit returns false and ignores no-op transactions', async () => {
    const store = useProjectStore.getState()
    const result = await store.runProjectTransaction(
      'cancelled-batch',
      () => {
        useProjectStore.getState().setProjectTempo(133)
        return { ok: false as const }
      },
      (value) => value.ok,
    )
    expect(result).toEqual({ ok: false })
    expect(useProjectStore.getState().project.tempo).toBe(120)
    expect(useProjectStore.getState().past).toHaveLength(0)
    expect(useProjectStore.getState().isDirty).toBe(false)

    const noop = await store.runProjectTransaction('noop-batch', () => {
      useProjectStore.getState().setProjectTempo(120)
    })
    expect(noop).toBeUndefined()
    expect(useProjectStore.getState().past).toHaveLength(0)
    expect(useProjectStore.getState().isDirty).toBe(false)
  })
})

describe('R0-E TransactionService.runAtomic provenance', () => {
  beforeEach(resetStore)

  it('records one accepted provenance entry with diff details for atomic flows', async () => {
    const service = new TransactionService()
    const outcome = await service.runAtomic(
      {
        label: '批量处理',
        source: 'process',
        description: '两次写入合并为单事务',
        details: { step: 'unit' },
      },
      () => {
        useProjectStore.getState().setProjectTempo(128)
        useProjectStore.getState().addTrack('midi', 'Processed')
        return 'done'
      },
    )

    expect(outcome.committed).toBe(true)
    expect(outcome.result).toBe('done')
    expect(outcome.diff?.changedFields).toEqual(['tempo'])
    expect(outcome.diff?.tracksAdded).toHaveLength(1)
    expect(useProjectStore.getState().past).toHaveLength(1)
    expect(service.getLog()).toHaveLength(1)
    expect(service.getLog()[0]).toMatchObject({
      label: '批量处理',
      source: 'process',
      status: 'accepted',
      details: { step: 'unit' },
    })
  })

  it('does not log or keep changes when shouldCommit returns false', async () => {
    const service = new TransactionService()
    const outcome = await service.runAtomic(
      { label: '失败工具', source: 'agent' },
      () => {
        useProjectStore.getState().setProjectTempo(144)
        return { ok: false }
      },
      (result) => result.ok,
    )
    expect(outcome.committed).toBe(false)
    expect(outcome.diff).toBeNull()
    expect(service.getLog()).toHaveLength(0)
    expect(useProjectStore.getState().project.tempo).toBe(120)
    expect(useProjectStore.getState().past).toHaveLength(0)
  })
})
