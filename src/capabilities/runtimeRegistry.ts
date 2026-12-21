// R0-BP / R0.5 / R7：统一运行期能力注册表（命令 + AI 工具）。
// 命令从 commandBus 适配为 command 能力；AI 工具从 MONDO_TOOLS + toolRegistry 元数据注册为 ai-tool 能力。
// 为菜单/命令面板之外的运行期入口（Agent 执行/预览、统一审计/列表）提供单一 execute/preview/describe 入口。
import {
  commandBus,
  type CommandCtx,
  type CommandSource,
} from '../commands/bus'
import {
  MONDO_TOOLS,
  executeMondoTool,
  previewMondoTool,
  type MondoTool,
} from '../ai/tools'
import {
  requireAiToolMetadata,
  type AiToolExposure,
} from '../ai/toolRegistry'
import type { AiToolDefinition } from '../api/mondoApi'

export type CapabilityRuntimeKind = 'command' | 'ai-tool'

export interface RuntimeCapability {
  kind: CapabilityRuntimeKind
  /** command: command id；ai-tool: `ai:<tool name>` */
  id: string
  /** command id 或工具 name */
  name: string
  label: string
  description: string
  category: string
  categoryLabel: string
  docsAnchor: string
  keywords: string[]
  manualPath?: string
  exposure?: string
  requiresPreview: boolean
  enabled: boolean
  disabledReason?: string
  execute: (args?: unknown) => unknown | Promise<unknown>
  preview?: (args?: unknown) => unknown | Promise<unknown>
  /** ai-tool 原始定义（供模型 tool schema 使用） */
  definition?: MondoTool
}

export interface RuntimeCapabilitySummary {
  kind: CapabilityRuntimeKind
  id: string
  name: string
  label: string
  description: string
  category: string
  categoryLabel: string
  docsAnchor: string
  keywords: string[]
  manualPath?: string
  exposure?: string
  requiresPreview: boolean
  enabled: boolean
  disabledReason?: string
}

function argsToJson(args: unknown): string {
  if (typeof args === 'string') return args
  try {
    return JSON.stringify(args ?? {})
  } catch {
    return '{}'
  }
}

function isCommandCtx(value: unknown): value is CommandCtx {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as { source?: unknown }).source === 'string' &&
    ['menu', 'shortcut', 'button', 'system', 'contextMenu', 'commandPalette', 'agent'].includes(
      (value as { source: string }).source,
    )
  )
}

class CapabilityRuntimeRegistry {
  private entries = new Map<string, RuntimeCapability>()
  private customEntries = new Map<string, RuntimeCapability>()

  /** 同步 commandBus 与 MONDO_TOOLS 为统一运行期能力（保留自定义注册项，不覆盖自定义 id）。 */
  syncBuiltins(): this {
    const built = new Map<string, RuntimeCapability>()
    for (const cmd of commandBus.list()) {
      const summary = commandBus.describe(cmd.id)
      if (!summary) continue
      built.set(summary.id, {
        kind: 'command',
        id: summary.id,
        name: summary.id,
        label: summary.displayLabel,
        description: summary.description,
        category: summary.category,
        categoryLabel: summary.categoryLabel,
        docsAnchor: summary.docsAnchor,
        keywords: summary.keywords,
        exposure: summary.agent,
        requiresPreview: false,
        enabled: summary.enabled,
        disabledReason: summary.disabledReason,
        execute: (args?: unknown) => {
          const ctx: CommandCtx = isCommandCtx(args)
            ? args
            : { source: 'system', payload: args }
          return commandBus.dispatch(summary.id, ctx)
        },
      })
    }
    for (const tool of MONDO_TOOLS) {
      const meta = requireAiToolMetadata(tool.name)
      const id = `ai:${tool.name}`
      built.set(id, {
        kind: 'ai-tool',
        id,
        name: tool.name,
        label: tool.name,
        description: tool.description,
        category: 'ai',
        categoryLabel: 'AI 工具',
        docsAnchor: meta.docsAnchor,
        keywords: [meta.exposure, meta.manualPath],
        manualPath: meta.manualPath,
        exposure: meta.exposure,
        requiresPreview: meta.exposure === 'write-preview',
        enabled: true,
        execute: (args?: unknown) => executeMondoTool(tool.name, argsToJson(args)),
        preview: (args?: unknown) => previewMondoTool(tool.name, argsToJson(args)),
        definition: tool,
      })
    }
    const next = new Map<string, RuntimeCapability>()
    for (const [id, entry] of this.customEntries) next.set(id, entry)
    for (const [id, entry] of built) {
      if (!next.has(id)) next.set(id, entry)
    }
    this.entries = next
    return this
  }

  /** 注册自定义运行期能力（跨 syncBuiltins 保留；同 id 优先于内建能力）。 */
  register(entry: RuntimeCapability): () => void {
    this.customEntries.set(entry.id, entry)
    this.syncBuiltins()
    return () => this.unregister(entry.id)
  }

  unregister(id: string): void {
    if (!this.customEntries.delete(id)) return
    this.entries.delete(id)
  }

  /** 清空自定义能力并回到内建快照。 */
  reset(): void {
    this.customEntries.clear()
    this.syncBuiltins()
  }

  list(): RuntimeCapability[] {
    this.syncBuiltins()
    return Array.from(this.entries.values()).sort(
      (a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id),
    )
  }

  listByKind(kind: CapabilityRuntimeKind): RuntimeCapability[] {
    return this.list().filter((entry) => entry.kind === kind)
  }

  get(id: string): RuntimeCapability | null {
    this.syncBuiltins()
    return this.entries.get(id) ?? null
  }

  describe(id: string): RuntimeCapabilitySummary | null {
    const entry = this.get(id)
    if (!entry) return null
    return {
      kind: entry.kind,
      id: entry.id,
      name: entry.name,
      label: entry.label,
      description: entry.description,
      category: entry.category,
      categoryLabel: entry.categoryLabel,
      docsAnchor: entry.docsAnchor,
      keywords: entry.keywords,
      manualPath: entry.manualPath,
      exposure: entry.exposure as AiToolExposure | string | undefined,
      requiresPreview: entry.requiresPreview,
      enabled: entry.enabled,
      disabledReason: entry.disabledReason,
    }
  }

  async execute(id: string, args?: unknown): Promise<unknown> {
    const entry = this.get(id)
    if (!entry) return { ok: false, error: `未知能力：${id}` }
    if (!entry.enabled) {
      return { ok: false, error: entry.disabledReason ?? '能力当前不可用' }
    }
    return entry.execute(args)
  }

  async preview(id: string, args?: unknown): Promise<unknown> {
    const entry = this.get(id)
    if (!entry?.preview) return { requiresPreview: false }
    return entry.preview(args)
  }

  /** 统一命令入口（source 可指定 agent / commandPalette 等）。 */
  async executeCommand(
    commandId: string,
    payload?: unknown,
    source: CommandSource = 'system',
  ): Promise<unknown> {
    return this.execute(commandId, { source, payload })
  }

  /** AI 工具统一入口：按工具名执行/预览（内部映射到 ai:<name> 能力）。 */
  async executeAiTool(name: string, args?: unknown): Promise<unknown> {
    const entry = this.get(`ai:${name}`)
    if (!entry) return { ok: false, error: `未知工具：${name}` }
    return this.execute(entry.id, args)
  }

  async previewAiTool(name: string, args?: unknown): Promise<unknown> {
    return this.preview(`ai:${name}`, args)
  }

  listAiToolDefinitions(): MondoTool[] {
    return this.listByKind('ai-tool')
      .map((entry) => entry.definition)
      .filter((tool): tool is MondoTool => !!tool)
  }

  aiToolRequiresPreview(name: string): boolean {
    return this.get(`ai:${name}`)?.requiresPreview === true
  }

  toOpenAiTools(): AiToolDefinition[] {
    return this.listAiToolDefinitions().map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    })) as AiToolDefinition[]
  }

  counts(): { total: number; commands: number; aiTools: number } {
    const all = this.list()
    const commands = all.filter((entry) => entry.kind === 'command').length
    return { total: all.length, commands, aiTools: all.length - commands }
  }
}

export const capabilityRuntime = new CapabilityRuntimeRegistry()
