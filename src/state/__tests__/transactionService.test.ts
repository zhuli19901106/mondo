import { beforeEach, describe, expect, it } from 'vitest'
import { createProject, createTrack } from '../../audio/Clip'
import { DEFAULT_UI, useProjectStore } from '../projectStore'
import {
  summarizeProjectDiff,
  TransactionService,
  type TransactionMeta,
} from '../transactionService'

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

const meta = (overrides: Partial<TransactionMeta> = {}): TransactionMeta => ({
  label: '测试提案',
  source: 'process',
  description: '用于 R0 事务测试',
  details: { origin: 'unit' },
  ...overrides,
})

describe('R0 TransactionService', () => {
  beforeEach(resetStore)

  it('stages a preview proposal without mutating the project, summarizing diff', () => {
    const service = new TransactionService()
    const beforeProject = useProjectStore.getState().project
    const proposal = service.proposeProject(meta(), (draft) => ({
      ...draft,
      name: '提案后的工程',
      tempo: 132,
      tracks: [
        ...draft.tracks,
        { ...createTrack(1, 'midi', 'New MIDI') },
      ],
    }))

    expect(useProjectStore.getState().project).toBe(beforeProject)
    expect(useProjectStore.getState().project.name).toBe('未命名')
    expect(proposal.status).toBe('staged')
    expect(proposal.before.name).toBe('未命名')
    expect(proposal.after.name).toBe('提案后的工程')
    expect(proposal.diff.changedFields).toEqual(['name', 'tempo'])
    expect(proposal.diff.tracksAdded).toHaveLength(1)
    expect(proposal.diff.totalChanges).toBeGreaterThanOrEqual(3)
    expect(service.listStaged().map((p) => p.id)).toEqual([proposal.id])
  })

  it('accept commits as a single undo step and reject leaves project untouched', () => {
    const service = new TransactionService()
    const rejected = service.proposeProject(meta({ label: '不要应用' }), (draft) => ({
      ...draft,
      name: '被拒绝',
    }))
    const rejectResult = service.rejectProject(rejected.id)
    expect(rejectResult).toEqual({ ok: true })
    expect(rejected.status).toBe('rejected')
    expect(useProjectStore.getState().project.name).toBe('未命名')
    expect(useProjectStore.getState().past).toHaveLength(0)
    expect(service.rejectProject(rejected.id)).toMatchObject({
      ok: false,
      error: 'already_resolved',
    })

    const proposal = service.proposeProject(meta({ label: '重命名工程' }), (draft) => ({
      ...draft,
      name: '已接受',
    }))
    const acceptResult = service.acceptProject(proposal.id)
    expect(acceptResult).toEqual({ ok: true })
    expect(proposal.status).toBe('accepted')
    expect(useProjectStore.getState().project.name).toBe('已接受')
    expect(useProjectStore.getState().past).toHaveLength(1)
    expect(useProjectStore.getState().isDirty).toBe(true)

    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.name).toBe('未命名')
    expect(useProjectStore.getState().past).toHaveLength(0)
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.name).toBe('已接受')
    expect(service.acceptProject(proposal.id)).toMatchObject({
      ok: false,
      error: 'already_resolved',
    })
  })

  it('marks proposals stale when the project changes before accept, and ignores no-op commits', () => {
    const service = new TransactionService()
    const staleProposal = service.proposeProject(meta({ label: '旧提案' }), (draft) => ({
      ...draft,
      tempo: 140,
    }))
    useProjectStore.getState().setProjectTempo(90)
    const staleResult = service.acceptProject(staleProposal.id)
    expect(staleResult).toMatchObject({ ok: false, error: 'stale' })
    expect(staleProposal.status).toBe('stale')
    expect(useProjectStore.getState().project.tempo).toBe(90)

    const noopProposal = service.proposeProject(meta({ label: '没有变化' }), (draft) => ({
      ...draft,
      tempo: 90,
    }))
    expect(noopProposal.diff.totalChanges).toBe(0)
    const pastBefore = useProjectStore.getState().past.length
    expect(service.acceptProject(noopProposal.id)).toEqual({ ok: true, noop: true })
    expect(useProjectStore.getState().past.length).toBe(pastBefore)
  })

  it('records provenance log and notifies listeners for accept/reject/stale', () => {
    const service = new TransactionService()
    let notifications = 0
    const off = service.subscribe(() => {
      notifications += 1
    })

    const accepted = service.proposeProject(meta({ label: 'AI 混音建议', source: 'agent' }), (draft) => ({
      ...draft,
      masterGain: 0.8,
    }))
    service.acceptProject(accepted.id)
    const rejected = service.proposeProject(meta({ label: '处理噪声', source: 'process' }), (draft) => ({
      ...draft,
      tempo: 111,
    }))
    service.rejectProject(rejected.id)
    off()

    expect(notifications).toBe(2)
    expect(service.getLog().map((entry) => [entry.label, entry.source, entry.status])).toEqual([
      ['AI 混音建议', 'agent', 'accepted'],
      ['处理噪声', 'process', 'rejected'],
    ])
    expect(service.getLog()[0]?.details).toEqual({ origin: 'unit' })
    expect(service.getLog()[0]?.diff.changedFields).toEqual(['masterGain'])
    expect(service.getLog()[1]?.diff.totalChanges).toBe(1)
  })

  it('summarizeProjectDiff reports clip/project collection changes independently', () => {
    const before = createProject()
    const after = createProject()
    after.name = 'Changed'
    after.chords = [{ id: 'c1', startTime: 0, duration: 1, symbol: 'C' }]
    const diff = summarizeProjectDiff(before, after)
    expect(diff.changedFields).toEqual(['name'])
    expect(diff.chordsChanged).toBe(true)
    expect(diff.totalChanges).toBe(2)
  })
})
