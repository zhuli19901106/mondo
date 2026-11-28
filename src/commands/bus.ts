// commandBus —— 单一发布订阅中心。
// 菜单点击 / 快捷键 / 按钮统一 dispatch 到这里，再由注册的命令执行。

export type CommandSource = 'menu' | 'shortcut' | 'button' | 'system' | 'contextMenu'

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

export interface Command {
  id: string
  label: string
  /** 渲染层快捷键提示，例如 'Ctrl+S'（Win 风格统一 Ctrl） */
  shortcut?: string
  /** 额外绑定（例如 Ctrl+Y 与 Ctrl+Shift+Z 都触发重做） */
  shortcutAlt?: string
  /** 动态 enable 求值；undefined 表示永远可用 */
  enabled?: () => boolean
  /** 动态 label（用于 Undo/Redo 文案）；返回字符串覆盖 label */
  dynamicLabel?: () => string
  /** toggle 类命令的"已选中"判定；返回 true 时菜单显示 ✓ */
  checked?: () => boolean
  /** 子菜单项（动态生成）；当存在时菜单把子项作为下拉展示 */
  submenu?: () => SubmenuItem[]
  /** 实际执行 */
  run: (ctx: CommandCtx) => void | Promise<void>
}

class CommandBus {
  private commands = new Map<string, Command>()
  private listeners = new Set<() => void>()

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
    } catch (e) {
      console.error(`[commandBus] command failed: ${id}`, e)
    }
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