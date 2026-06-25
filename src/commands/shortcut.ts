// 全局快捷键监听。
// - 监听 window keydown，统一按 Ctrl-only 解析
// - 焦点在 input/textarea/contenteditable 时不抢
// - 与 commandBus.shortcut 字段自动关联：注册命令时声明 shortcut，本模块启动后自动绑定

import { commandBus } from './bus'

function isTextInput(target: EventTarget | null): boolean {
  if (!target) return false
  const el = target as HTMLElement
  if (!el.tagName) return false
  const tag = el.tagName.toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable) return true
  return false
}

/** 把 'Ctrl+Shift+Z' 解析成判定函数 */
function makeMatcher(spec: string): (e: KeyboardEvent) => boolean {
  const parts = spec.split('+').map((p) => p.trim().toLowerCase())
  const ctrl = parts.includes('ctrl')
  const shift = parts.includes('shift')
  const alt = parts.includes('alt')
  const key = parts[parts.length - 1]!
  return (e) => {
    // Win 优先：ctrlKey 即 ctrl，metaKey 不算
    if (ctrl !== e.ctrlKey) return false
    if (shift !== e.shiftKey) return false
    if (alt !== e.altKey) return false
    if (key.length === 1) {
      return e.key.toLowerCase() === key
    }
    // 功能键：F1~F12
    return e.key.toLowerCase() === key
  }
}

let installed = false
const boundMatchers: Array<{ id: string; match: (e: KeyboardEvent) => boolean }> = []

export function installShortcuts(): void {
  if (installed) return
  installed = true

  window.addEventListener('keydown', (e) => {
    if (isTextInput(e.target)) return
    // 无 Ctrl → 仅匹配单一 Esc
    if (!(e.ctrlKey || e.metaKey)) {
      if (e.key === 'Escape') {
        if (commandBus.isEnabled('edit:deselect')) {
          e.preventDefault()
          void commandBus.dispatch('edit:deselect', { source: 'shortcut' })
        }
      }
      return
    }
    for (const { id, match } of boundMatchers) {
      if (match(e)) {
        e.preventDefault()
        void commandBus.dispatch(id, { source: 'shortcut' })
        return
      }
    }
  })

  commandBus.subscribe(refreshBindings)
  refreshBindings()
}

function refreshBindings(): void {
  boundMatchers.length = 0
  for (const cmd of commandBus.list()) {
    if (cmd.shortcut) {
      boundMatchers.push({ id: cmd.id, match: makeMatcher(cmd.shortcut) })
    }
  }
}