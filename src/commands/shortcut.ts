// 全局快捷键监听：
// - window keydown 统一 Ctrl-only 语义（Win 风格统一 Ctrl）
// - 焦点在 input/textarea/contenteditable 时不抢快捷键
// - 由 commandBus 中已注册命令的 shortcut / shortcutAlt 自动生成绑定
// - R0：忽略 disabled 命令；同一快捷键多命令冲突时按 shortcutPriority 选择（高者优先）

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

type KeyEventLike = Pick<
  KeyboardEvent,
  'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'key' | 'code'
>

/** 将 'Ctrl+Shift+Z' 等说明解析为匹配函数。 */
export function makeMatcher(spec: string): (e: KeyEventLike) => boolean {
  const parts = spec.split('+').map((p) => p.trim().toLowerCase())
  const ctrl = parts.includes('ctrl')
  const shift = parts.includes('shift')
  const alt = parts.includes('alt')
  const key = parts[parts.length - 1]!
  return (e) => {
    // Win 优先：ctrlKey 仅 ctrl；metaKey 不算 ctrl
    if (ctrl !== e.ctrlKey) return false
    if (shift !== e.shiftKey) return false
    if (alt !== e.altKey) return false
    if (key === 'space') return e.code === 'Space' || e.key === ' '
    if (key === 'esc' || key === 'escape') return e.key === 'Escape'
    if (key === 'del' || key === 'delete') return e.key === 'Delete'
    if (key.length === 1) {
      return e.key.toLowerCase() === key
    }
    // 功能键/方向键等
    return e.key.toLowerCase() === key
  }
}

interface ShortcutBinding {
  id: string
  priority: number
  match: (e: KeyEventLike) => boolean
}

let installed = false
const boundMatchers: ShortcutBinding[] = []

/** 纯函数：给定绑定与当前按键，返回应执行的命令 id（忽略 disabled，初始按优先级与注册顺序择优）。 */
export function resolveShortcutCommand(
  bindings: ShortcutBinding[],
  e: KeyEventLike,
  isEnabled: (id: string) => boolean,
): string | null {
  let chosen: ShortcutBinding | null = null
  for (const binding of bindings) {
    if (!isEnabled(binding.id)) continue
    if (!binding.match(e)) continue
    if (!chosen || binding.priority > chosen.priority) chosen = binding
  }
  return chosen?.id ?? null
}

export function installShortcuts(): void {
  if (installed) return
  installed = true

  window.addEventListener('keydown', (e) => {
    if (isTextInput(e.target)) return
    // 模态弹窗/命令面板打开时由各自处理键盘（Esc 等），避免全局快捷键穿透执行背后命令
    if (document.querySelector('.modal-backdrop, .command-palette-backdrop')) return
    const id = resolveShortcutCommand(boundMatchers, e, (cmdId) => commandBus.isEnabled(cmdId))
    if (id) {
      e.preventDefault()
      // 避免网络停/在按钮上时 Space 强行触发一次按钮点击；先清掉焦点再执行
      if (e.code === 'Space') (document.activeElement as HTMLElement | null)?.blur()
      void commandBus.dispatch(id, { source: 'shortcut' })
      return
    }
    if (!(e.ctrlKey || e.metaKey) && e.key === 'Escape') {
      if (commandBus.isEnabled('edit:deselect')) {
        e.preventDefault()
        void commandBus.dispatch('edit:deselect', { source: 'shortcut' })
      }
    }
  })

  commandBus.subscribe(refreshBindings)
  refreshBindings()
}

function refreshBindings(): void {
  boundMatchers.length = 0
  for (const cmd of commandBus.list()) {
    const priority = cmd.shortcutPriority ?? 0
    if (cmd.shortcut) {
      boundMatchers.push({ id: cmd.id, priority, match: makeMatcher(cmd.shortcut) })
    }
    if (cmd.shortcutAlt) {
      boundMatchers.push({ id: cmd.id, priority, match: makeMatcher(cmd.shortcutAlt) })
    }
  }
}
