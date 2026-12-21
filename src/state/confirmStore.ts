// R0-I 统一确认弹窗状态：替代阻塞式 window.confirm，返回 Promise<boolean>。
import { create } from 'zustand'

export interface ConfirmOptions {
  title?: string
  message: string
  detail?: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
}

export interface ConfirmRequest extends ConfirmOptions {
  id: string
}

export interface ConfirmState {
  request: ConfirmRequest | null
  ask: (options: ConfirmOptions) => Promise<boolean>
  resolve: (confirmed: boolean) => void
}

let pendingResolver: ((confirmed: boolean) => void) | null = null
let seq = 0

export const useConfirmStore = create<ConfirmState>((set) => ({
  request: null,
  ask: (options) => {
    // 同一时间只保留一个确认请求；若旧请求尚未处理，按取消处理。
    if (pendingResolver) {
      const previous = pendingResolver
      pendingResolver = null
      previous(false)
    }
    return new Promise<boolean>((resolve) => {
      pendingResolver = resolve
      set({
        request: {
          id: `confirm_${Date.now().toString(36)}_${(++seq).toString(36)}`,
          ...options,
        },
      })
    })
  },
  resolve: (confirmed) => {
    const resolver = pendingResolver
    pendingResolver = null
    set({ request: null })
    resolver?.(confirmed)
  },
}))

export function requestConfirm(options: ConfirmOptions | string): Promise<boolean> {
  const normalized = typeof options === 'string' ? { message: options } : options
  return useConfirmStore.getState().ask(normalized)
}
