import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject, createTrack } from '../../audio/Clip'
import { DEFAULT_UI, useProjectStore } from '../projectStore'
import {
  TransactionService,
  TRANSACTION_EXPORT_SCHEMA,
  TRANSACTION_EXPORT_VERSION,
} from '../transactionService'
import { exportTransactionHistoryToFile } from '../transactionExport'
import { useNotificationStore } from '../notificationStore'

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

beforeEach(() => {
  resetStore()
  useNotificationStore.getState().clear()
})

afterEach(() => {
  useNotificationStore.getState().clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('R0-M transaction history export', () => {
  it('exportLog returns versioned schema with ISO timestamps and cloned diffs', () => {
    const service = new TransactionService()
    const proposal = service.proposeProject(
      {
        label: '导出测试',
        source: 'agent',
        description: '导出用事务',
        details: { tool: 'demo' },
      },
      (draft) => ({ ...draft, tempo: 131 }),
    )
    expect(service.acceptProject(proposal.id)).toEqual({ ok: true })

    const fixedNow = Date.parse('2026-12-21T08:00:00.000Z')
    const exported = service.exportLog(fixedNow)
    expect(exported.schema).toBe(TRANSACTION_EXPORT_SCHEMA)
    expect(exported.version).toBe(TRANSACTION_EXPORT_VERSION)
    expect(exported.exportedAt).toBe('2026-12-21T08:00:00.000Z')
    expect(exported.entries).toHaveLength(1)
    const entry = exported.entries[0]!
    expect(entry).toMatchObject({
      label: '导出测试',
      source: 'agent',
      status: 'accepted',
      description: '导出用事务',
      details: { tool: 'demo' },
    })
    expect(entry.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(entry.resolvedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(entry.diff.changedFields).toEqual(['tempo'])
    // JSON 往返后结构仍可被解析
    expect(JSON.parse(JSON.stringify(exported))).toEqual(exported)
  })

  it('writes JSON through save dialog/writeFile and handles cancel/errors', async () => {
    const writeFile = vi.fn().mockResolvedValue(true)
    const saveJsonDialog = vi.fn().mockResolvedValue(null)
    vi.stubGlobal('window', { mondo: { saveJsonDialog, writeFile } })

    await expect(exportTransactionHistoryToFile()).resolves.toBeNull()
    expect(saveJsonDialog).toHaveBeenCalledWith('mondo-transaction-history.json')
    expect(writeFile).not.toHaveBeenCalled()

    saveJsonDialog.mockResolvedValue('C:/tmp/history.json')
    await expect(exportTransactionHistoryToFile()).resolves.toBe('C:/tmp/history.json')
    expect(writeFile).toHaveBeenCalledTimes(1)
    const [target, contents] = writeFile.mock.calls[0]!
    expect(target).toBe('C:/tmp/history.json')
    const parsed = JSON.parse(String(contents))
    expect(parsed.schema).toBe(TRANSACTION_EXPORT_SCHEMA)
    expect(Array.isArray(parsed.entries)).toBe(true)
    const notifications = useNotificationStore.getState().notifications
    expect(notifications.at(-1)).toMatchObject({ kind: 'success', message: '已导出操作记录' })

    saveJsonDialog.mockResolvedValue('C:/tmp/fail.json')
    writeFile.mockRejectedValueOnce(new Error('disk full'))
    await expect(exportTransactionHistoryToFile()).resolves.toBeNull()
    expect(useNotificationStore.getState().notifications.at(-1)).toMatchObject({
      kind: 'error',
      message: '导出操作记录失败',
    })
  })
})
