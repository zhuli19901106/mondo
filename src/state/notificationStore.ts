// R0-G 统一通知中心：成功/提示/警告/错误 toast 队列，替代阻塞式 window.alert。
// 纯状态 + 定时器；不依赖工程 schema；DOM 由 NotificationHost 渲染。

import { create } from 'zustand'

export type NotificationKind = 'info' | 'success' | 'warning' | 'error'

export interface AppNotification {
  id: string
  kind: NotificationKind
  message: string
  detail?: string
  createdAt: number
  timeoutMs: number
}

export interface NotifyInput {
  kind?: NotificationKind
  message: string
  detail?: string
  /** 0 表示不自动消失；未传时按 kind 取默认值 */
  timeoutMs?: number
}

export interface NotificationState {
  notifications: AppNotification[]
  notify: (input: NotifyInput) => string
  dismiss: (id: string) => void
  clear: () => void
}

const DEFAULT_TIMEOUTS: Record<NotificationKind, number> = {
  info: 4000,
  success: 3500,
  warning: 6000,
  error: 9000,
}

const MAX_NOTIFICATIONS = 5
const timers = new Map<string, ReturnType<typeof setTimeout>>()
let seq = 0

function clearTimer(id: string): void {
  const timer = timers.get(id)
  if (timer !== undefined) {
    clearTimeout(timer)
    timers.delete(id)
  }
}

function removeNotification(id: string): void {
  useNotificationStore.setState((state) => ({
    notifications: state.notifications.filter((item) => item.id !== id),
  }))
}

export const useNotificationStore = create<NotificationState>((set) => ({
  notifications: [],
  notify: (input) => {
    const kind = input.kind ?? 'info'
    const message = input.message.trim() || '操作完成'
    const detail = input.detail?.trim() || undefined
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUTS[kind]
    const id = `notif_${Date.now().toString(36)}_${(++seq).toString(36)}`
    const notification: AppNotification = {
      id,
      kind,
      message,
      detail,
      createdAt: Date.now(),
      timeoutMs,
    }
    set((state) => {
      let next = [...state.notifications, notification]
      if (next.length > MAX_NOTIFICATIONS) {
        const dropped = next.slice(0, next.length - MAX_NOTIFICATIONS)
        for (const item of dropped) clearTimer(item.id)
        next = next.slice(-MAX_NOTIFICATIONS)
      }
      return { notifications: next }
    })
    if (timeoutMs > 0) {
      const timer = setTimeout(() => {
        timers.delete(id)
        removeNotification(id)
      }, timeoutMs)
      timers.set(id, timer)
    }
    return id
  },
  dismiss: (id) => {
    clearTimer(id)
    removeNotification(id)
  },
  clear: () => {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    set({ notifications: [] })
  },
}))

export function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function notifyInfo(message: string, detail?: string): string {
  return useNotificationStore.getState().notify({ kind: 'info', message, detail })
}

export function notifySuccess(message: string, detail?: string): string {
  return useNotificationStore.getState().notify({ kind: 'success', message, detail })
}

export function notifyWarning(message: string, detail?: string): string {
  return useNotificationStore.getState().notify({ kind: 'warning', message, detail })
}

export function notifyError(message: string, detail?: string): string {
  return useNotificationStore.getState().notify({ kind: 'error', message, detail })
}
