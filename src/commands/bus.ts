// commandBus —— 单一发布订阅中心（CapabilityRegistry v2 的兼容底座）。
// 菜单点击 / 快捷键 / 按钮 / 命令面板 / 后续 Agent 工具统一 dispatch 到这里。
// R0：命令可携带能力元数据；分类/帮助锚点可从 id 派生，后续逐步补齐 description/keywords/agent。

import { zh } from '../i18n/zh'
import { formatErrorMessage, notifyError } from '../state/notificationStore'

export type CommandSource = 'menu' | 'shortcut' | 'button' | 'system' | 'contextMenu' | 'commandPalette' | 'agent'

export const COMMAND_CATEGORY_LABELS: Record<string, string> = {
  file: '文件',
  edit: '编辑',
  multitrack: '多轨',
  clip: '片段',
  effects: '效果',
  view: '视图',
  window: '窗口',
  help: '帮助',
  assistant: '助手',
  instrument: '乐器',
  instruments: '乐器',
  loops: '循环素材',
  metronome: '节拍器',
  reverbBus: '混响总线',
  transport: '传输',
  pianoRoll: '钢琴卷帘',
}

export function commandCategoryInfo(id: string): { key: string; label: string } {
  const key = id.split(':')[0] || 'other'
  return { key, label: COMMAND_CATEGORY_LABELS[key] ?? key }
}

export function commandDocsAnchor(id: string): string {
  return `command:${id}`
}

export interface CommandCtx {
  source: CommandSource
  /** 命令派发时附带的参数（Open Recent 路径、Rename 新名字、Color 等） */
  payload?: unknown
}

export interface SubmenuItem {
  id: string
  label: string
  enabled?: boolean
  shortcut?: string
  checked?: boolean
  submenu?: SubmenuItem[]
}

export type CommandAgentExposure = 'read' | 'preview' | 'confirm' | 'disabled'

export interface Command {
  id: string
  label: string
  /** 渲染层快捷键提示，例如 'Ctrl+S'（Win 风格统一 Ctrl） */
  shortcut?: string
  /** 额外绑定（例如 Ctrl+Y 与 Ctrl+Shift+Z 都触发重做） */
  shortcutAlt?: string
  /** 多命令共享同一快捷键时的显式优先级（大者优先；未设置=0）。用于上下文冲突消歧。 */
  shortcutPriority?: number
  /** 命令面板中隐藏（内部命令/需要特定 payload 不宜直接执行） */
  hiddenInPalette?: boolean
  /** 动态 enable 求值；undefined 表示永远可用 */
  enabled?: () => boolean
  /** 禁用原因（用于提示/命令面板/帮助/禁用 tooltip）；仅在 enabled=false 时有意义 */
  disabledReason?: () => string | undefined
  /** 动态 label（用于 Undo/Redo 文案）；返回字符串覆盖 label */
  dynamicLabel?: () => string
  /** toggle 类命令的"已选中"判定；返回 true 时菜单显示 ✓ */
  checked?: () => boolean
  /** 子菜单项（动态生成）；当存在时菜单把子项作为下拉展示 */
  submenu?: () => SubmenuItem[]
  /** 实际执行 */
  run: (ctx: CommandCtx) => void | Promise<void>
  // ===== R0 能力元数据（可选；未填写时由 id/label 派生默认值） =====
  /** 命令面板/帮助用描述 */
  description?: string
  /** 命令面板搜索关键词（中文/英文/拼音缩写均可） */
  keywords?: string[]
  /** 帮助文档锚点；默认 `command:<id>` */
  docsAnchor?: string
  /** 能力面向 Agent 的暴露级别（默认 'disabled'，显式开放后再启用） */
  agent?: CommandAgentExposure
  /** R0-F：是否可作为“重复上次命令”目标（默认 false；仅标记无 payload、可安全重复的执行型命令） */
  repeatable?: boolean
}

export interface CommandSummary {
  id: string
  label: string
  /** 中文展示标签（与菜单渲染使用同一翻译层 zh） */
  displayLabel: string
  category: string
  categoryLabel: string
  shortcut?: string
  shortcutAlt?: string
  description: string
  keywords: string[]
  /** 是否适合在命令面板直接展示/执行（子菜单容器与需 payload 的内部命令为 false） */
  paletteVisible: boolean
  docsAnchor: string
  agent: CommandAgentExposure
  repeatable: boolean
  enabled: boolean
  disabledReason?: string
  checked: boolean
}

class CommandBus {
  private commands = new Map<string, Command>()
  private listeners = new Set<() => void>()
  private lastRepeatableId: string | null = null

  register(cmd: Command): () => void {
    this.commands.set(cmd.id, cmd)
    this.notify()
    return () => {
      this.commands.delete(cmd.id)
      this.notify()
    }
  }

  unregister(id: string): void {
    if (this.commands.delete(id)) this.notify()
  }

  get(id: string): Command | undefined {
    return this.commands.get(id)
  }

  list(): Command[] {
    return Array.from(this.commands.values())
  }

  /** 按 category 前缀过滤（"file:" / "edit:" ...） */
  listByPrefix(prefix: string): Command[] {
    return this.list().filter((c) => c.id.startsWith(prefix))
  }

  isEnabled(id: string): boolean {
    const cmd = this.commands.get(id)
    if (!cmd) return false
    return cmd.enabled ? cmd.enabled() : true
  }

  isChecked(id: string): boolean {
    const cmd = this.commands.get(id)
    if (!cmd || !cmd.checked) return false
    return cmd.checked()
  }

  resolveLabel(id: string): string {
    const cmd = this.commands.get(id)
    if (!cmd) return id
    return cmd.dynamicLabel ? cmd.dynamicLabel() : cmd.label
  }

  getDisabledReason(id: string): string | undefined {
    const cmd = this.commands.get(id)
    if (!cmd) return '命令不存在'
    if (this.isEnabled(id)) return undefined
    return cmd.disabledReason?.() ?? '当前上下文不可用'
  }

  describe(id: string): CommandSummary | null {
    const cmd = this.commands.get(id)
    if (!cmd) return null
    const category = commandCategoryInfo(cmd.id)
    const enabled = this.isEnabled(cmd.id)
    const rawLabel = this.resolveLabel(cmd.id)
    return {
      id: cmd.id,
      label: rawLabel,
      displayLabel: zh(rawLabel),
      category: category.key,
      categoryLabel: category.label,
      shortcut: cmd.shortcut,
      shortcutAlt: cmd.shortcutAlt,
      description: cmd.description ?? zh(cmd.label),
      keywords: cmd.keywords ?? [],
      paletteVisible: cmd.hiddenInPalette !== true && !cmd.submenu,
      docsAnchor: cmd.docsAnchor ?? commandDocsAnchor(cmd.id),
      agent: cmd.agent ?? 'disabled',
      repeatable: cmd.repeatable === true,
      enabled,
      disabledReason: enabled ? undefined : this.getDisabledReason(cmd.id),
      checked: this.isChecked(cmd.id),
    }
  }

  listSummaries(): CommandSummary[] {
    return this.list()
      .map((cmd) => this.describe(cmd.id))
      .filter((d): d is CommandSummary => d !== null)
      .sort((a, b) => a.categoryLabel.localeCompare(b.categoryLabel, 'zh-CN') || a.id.localeCompare(b.id))
  }

  /** 命令面板检索：所有空白分隔词都需命中 id/label/关键词/描述/分类（不区分大小写）；可用项排前。 */
  search(query: string): CommandSummary[] {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const all = this.listSummaries()
    if (terms.length === 0) return all
    const matched = all.filter((item) => {
      const haystack = [
        item.id,
        item.label,
        item.displayLabel,
        item.category,
        item.categoryLabel,
        item.description,
        ...item.keywords,
      ]
        .join(' ')
        .toLowerCase()
      return terms.every((term) => haystack.includes(term))
    })
    return matched.sort((a, b) => {
      if (a.enabled !== b.enabled) return a.enabled ? -1 : 1
      return a.id.localeCompare(b.id)
    })
  }

  async dispatch(id: string, ctx: CommandCtx = { source: 'system' }): Promise<void> {
    const cmd = this.commands.get(id)
    if (!cmd) {
      console.warn('[commandBus] unknown command', id)
      return
    }
    if (!this.isEnabled(id)) {
      console.debug('[commandBus] command disabled', id)
      return
    }
    try {
      await cmd.run(ctx)
      if (cmd.repeatable === true && this.lastRepeatableId !== id) {
        this.lastRepeatableId = id
        this.notify()
      } else if (cmd.repeatable === true) {
        this.lastRepeatableId = id
      }
    } catch (e) {
      console.error(`[commandBus] command failed: ${id}`, e)
      notifyError('命令执行失败', `${zh(cmd.dynamicLabel ? cmd.dynamicLabel() : cmd.label)}\n${formatErrorMessage(e)}`)
    }
  }

  /** 上次可重复执行的命令摘要（不存在或已注销时返回 null）。 */
  getLastRepeatable(): { id: string; label: string; displayLabel: string } | null {
    if (!this.lastRepeatableId) return null
    const cmd = this.commands.get(this.lastRepeatableId)
    if (!cmd) return null
    const label = this.resolveLabel(cmd.id)
    return { id: cmd.id, label, displayLabel: zh(label) }
  }

  /** R0-F：重复上次可重复命令；没有目标或当前禁用返回 false。 */
  async repeatLast(ctx: CommandCtx = { source: 'system' }): Promise<boolean> {
    const last = this.getLastRepeatable()
    if (!last) return false
    if (!this.isEnabled(last.id)) return false
    await this.dispatch(last.id, ctx)
    return true
  }

  /** 订阅 enable 状态变化（用于菜单重渲染） */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  notify(): void {
    for (const l of this.listeners) l()
  }
}

export const commandBus = new CommandBus()