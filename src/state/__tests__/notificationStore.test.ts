import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  formatErrorMessage,
  notifyError,
  notifyInfo,
  notifySuccess,
  notifyWarning,
  useNotificationStore,
} from '../notificationStore'
import { commandBus } from '../../commands/bus'

const TEST_ID = 'r0:throwingCommand'

beforeEach(() => {
  useNotificationStore.getState().clear()
  vi.useRealTimers()
})

afterEach(() => {
  useNotificationStore.getState().clear()
  vi.useRealTimers()
  commandBus.unregister(TEST_ID)
  vi.restoreAllMocks()
})

describe('R0-G notificationStore', () => {
  it('queues notifications, trims message/detail, caps to 5 and supports dismiss/clear', () => {
    const store = useNotificationStore.getState()
    const first = store.notify({ message: '  完成  ', detail: '  detail  ' })
    expect(useNotificationStore.getState().notifications).toHaveLength(1)
    expect(useNotificationStore.getState().notifications[0]).toMatchObject({
      id: first,
      kind: 'info',
      message: '完成',
      detail: 'detail',
      timeoutMs: 4000,
    })

    for (let i = 0; i < 6; i++) {
      store.notify({ kind: 'success', message: `msg-${i}`, timeoutMs: 0 })
    }
    const queued = useNotificationStore.getState().notifications
    expect(queued).toHaveLength(5)
    expect(queued.map((item) => item.message)).toEqual([
      'msg-1',
      'msg-2',
      'msg-3',
      'msg-4',
      'msg-5',
    ])

    store.dismiss(queued[0]!.id)
    expect(useNotificationStore.getState().notifications).toHaveLength(4)
    store.clear()
    expect(useNotificationStore.getState().notifications).toHaveLength(0)
  })

  it('auto-dismisses after timeout and cancels timers on manual dismiss', () => {
    vi.useFakeTimers()
    const store = useNotificationStore.getState()
    const autoId = store.notify({ message: 'auto', timeoutMs: 1000 })
    const manualId = store.notify({ message: 'manual', timeoutMs: 5000 })
    expect(useNotificationStore.getState().notifications).toHaveLength(2)

    vi.advanceTimersByTime(999)
    expect(useNotificationStore.getState().notifications.map((n) => n.id)).toEqual([
      autoId,
      manualId,
    ])
    vi.advanceTimersByTime(1)
    expect(useNotificationStore.getState().notifications.map((n) => n.id)).toEqual([manualId])

    store.dismiss(manualId)
    vi.advanceTimersByTime(5000)
    expect(useNotificationStore.getState().notifications).toHaveLength(0)
  })

  it('exposes kind helpers, default per-kind timeouts and error formatting', () => {
    notifySuccess('ok')
    notifyWarning('careful')
    notifyInfo('note')
    notifyError('bad', 'detail')
    const notifications = useNotificationStore.getState().notifications
    expect(notifications.map((n) => [n.kind, n.timeoutMs])).toEqual([
      ['success', 3500],
      ['warning', 6000],
      ['info', 4000],
      ['error', 9000],
    ])
    expect(formatErrorMessage(new Error('boom'))).toBe('boom')
    expect(formatErrorMessage('raw')).toBe('raw')
  })

  it('surfaces commandBus dispatch failures as error notifications', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    commandBus.register({
      id: TEST_ID,
      label: 'Mock Failing Command',
      run: () => {
        throw new Error('boom')
      },
    })
    await commandBus.dispatch(TEST_ID, { source: 'commandPalette' })
    expect(errorSpy).toHaveBeenCalled()
    const notifications = useNotificationStore.getState().notifications
    expect(notifications).toHaveLength(1)
    expect(notifications[0]).toMatchObject({ kind: 'error', message: '命令执行失败' })
    expect(notifications[0]?.detail).toContain('Mock Failing Command')
    expect(notifications[0]?.detail).toContain('boom')
  })
})
