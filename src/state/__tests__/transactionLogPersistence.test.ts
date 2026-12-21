import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject, createTrack } from '../../audio/Clip'
import { DEFAULT_UI, useProjectStore } from '../projectStore'
import {
  TransactionService,
  TRANSACTION_LOG_STORAGE_KEY,
  type TransactionRecord,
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

function makeStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, String(value))
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
    clear: () => map.clear(),
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    get length() {
      return map.size
    },
  }
}

beforeEach(() => {
  resetStore()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('R0-P transaction log persistence', () => {
  it('persists resolved transactions to localStorage and restores them in a new service instance', () => {
    const storage = makeStorage()
    vi.stubGlobal('localStorage', storage)

    const first = new TransactionService()
    const proposal = first.proposeProject(
      {
        label: '跨会话事务',
        source: 'manual',
        description: '验证操作记录恢复',
        details: { page: 'settings' },
      },
      (draft) => ({ ...draft, name: '持久化工程', tempo: 137 }),
    )
    expect(first.acceptProject(proposal.id)).toEqual({ ok: true })

    const raw = storage.getItem(TRANSACTION_LOG_STORAGE_KEY)
    expect(raw).toBeTruthy()
    const stored = JSON.parse(raw!)
    expect(stored.version).toBe(1)
    expect(stored.entries).toHaveLength(1)
    expect(stored.entries[0]).toMatchObject({
      label: '跨会话事务',
      source: 'manual',
      status: 'accepted',
      details: { page: 'settings' },
    })

    const second = new TransactionService()
    expect(second.getLog()).toHaveLength(1)
    expect(second.getLog()[0]).toMatchObject({
      label: '跨会话事务',
      source: 'manual',
      status: 'accepted',
      description: '验证操作记录恢复',
      details: { page: 'settings' },
    })
    expect(second.getLog()[0]?.createdAt).toBeTypeOf('number')
    expect(second.getLog()[0]?.resolvedAt).toBeTypeOf('number')
    expect(second.getLog()[0]?.diff.changedFields).toEqual(['name', 'tempo'])
    expect(second.exportLog().entries[0]?.label).toBe('跨会话事务')
  })

  it('survives corrupt storage, filters invalid entries and caps restored log at 100', () => {
    const storage = makeStorage()
    vi.stubGlobal('localStorage', storage)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    storage.setItem(TRANSACTION_LOG_STORAGE_KEY, '{bad json')
    const broken = new TransactionService()
    expect(broken.getLog()).toEqual([])
    expect(warn).toHaveBeenCalled()

    const makeEntry = (index: number): TransactionRecord => ({
      id: `tx_${index}`,
      label: `tx-${index}`,
      source: 'process',
      status: 'accepted',
      createdAt: index,
      resolvedAt: index,
      diff: {
        changedFields: [],
        tracksAdded: [],
        tracksRemoved: [],
        tracksChanged: [],
        clipsAdded: [],
        clipsRemoved: [],
        clipsChanged: [],
        chordsChanged: false,
        seedsChanged: false,
        groupsChanged: false,
        totalChanges: 0,
      },
    })
    const entries = Array.from({ length: 105 }, (_, index) => makeEntry(index))
    storage.setItem(
      TRANSACTION_LOG_STORAGE_KEY,
      JSON.stringify({ version: 1, entries: [{ id: 'bad' }, ...entries] }),
    )
    const restored = new TransactionService()
    expect(restored.getLog()).toHaveLength(100)
    expect(restored.getLog()[0]?.id).toBe('tx_5')
    expect(restored.getLog()[99]?.id).toBe('tx_104')
  })
})
