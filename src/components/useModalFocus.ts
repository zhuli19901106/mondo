import { useEffect, useRef, type RefObject } from 'react'

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

/**
 * R0-I 通用弹窗焦点管理：
 * - 打开时把焦点移到弹窗内（优先 initialFocusSelector，否则首个可聚焦元素）；
 * - Tab / Shift+Tab 在弹窗内循环（焦点陷阱），不让焦点漏到底层界面；
 * - 关闭或卸载时把焦点归还给打开前的元素（若仍存在且未禁用）。
 */
export function useModalFocus(
  open: boolean,
  containerRef?: RefObject<HTMLElement | null>,
  initialFocusSelector?: string,
): void {
  const previousRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    const active = document.activeElement
    previousRef.current =
      active instanceof HTMLElement && active !== document.body ? active : null

    // 未显式传 ref 时，自动定位 DOM 中最后一个 modal-backdrop（栈顶弹窗）内的对话框容器。
    const resolveRoot = (): HTMLElement | null => {
      const explicit = containerRef?.current
      if (explicit) return explicit
      const backdrops = Array.from(
        document.querySelectorAll<HTMLElement>('.modal-backdrop'),
      )
      const last = backdrops[backdrops.length - 1]
      if (!last) return null
      return last.querySelector<HTMLElement>('.modal, .instrument-picker') ?? last
    }

    const focusInitial = () => {
      const root = resolveRoot()
      if (!root) return
      const target =
        (initialFocusSelector
          ? root.querySelector<HTMLElement>(initialFocusSelector)
          : null) ??
        root.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ??
        root
      if (target === root && !root.hasAttribute('tabindex')) {
        root.setAttribute('tabindex', '-1')
      }
      target.focus()
    }
    const timer = window.setTimeout(focusInitial, 0)

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      const root = resolveRoot()
      if (!root) return
      const focusables = Array.from(
        root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter(
        (element) =>
          element.getClientRects().length > 0 &&
          element.getAttribute('aria-hidden') !== 'true',
      )
      if (focusables.length === 0) {
        event.preventDefault()
        root.focus()
        return
      }
      const first = focusables[0]!
      const last = focusables[focusables.length - 1]!
      const current = document.activeElement
      if (!(current instanceof HTMLElement) || !root.contains(current)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
        return
      }
      if (event.shiftKey && current === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && current === last) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)

    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', onKeyDown, true)
      const previous = previousRef.current
      previousRef.current = null
      if (
        previous &&
        previous.isConnected &&
        !('disabled' in previous && (previous as HTMLButtonElement).disabled)
      ) {
        previous.focus()
      }
    }
  }, [open, containerRef, initialFocusSelector])
}
