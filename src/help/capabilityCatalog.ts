// R0-AI / R0.5：帮助“能力目录”统一目录（命令来自 commandBus/CapabilityRegistry，
// AI 工具来自 toolRegistry 单一元数据 + MONDO_TOOLS 描述）。支持分类分组与关键词搜索。
import { commandBus, type CommandSummary } from '../commands/bus'
import { buildAiToolCatalog, type AiToolCatalogEntry } from '../ai/toolCatalog'

export type CapabilityKind = 'command' | 'ai-tool'

export interface CapabilityEntry {
  kind: CapabilityKind
  id: string
  label: string
  description: string
  category: string
  categoryLabel: string
  docsAnchor: string
  keywords: string[]
  enabled: boolean
  disabledReason?: string
  shortcut?: string
  manualPath?: string
  exposure?: string
  requiresPreview?: boolean
}

export interface CapabilityGroup {
  category: string
  categoryLabel: string
  entries: CapabilityEntry[]
}

export function buildCapabilityCatalog(
  summaries: CommandSummary[] = commandBus.listSummaries(),
  aiTools: AiToolCatalogEntry[] = buildAiToolCatalog(),
): CapabilityGroup[] {
  const groups = new Map<string, CapabilityGroup>()
  const ensureGroup = (category: string, categoryLabel: string): CapabilityGroup => {
    let group = groups.get(category)
    if (!group) {
      group = { category, categoryLabel, entries: [] }
      groups.set(category, group)
    }
    return group
  }

  for (const summary of summaries) {
    ensureGroup(summary.category, summary.categoryLabel).entries.push({
      kind: 'command',
      id: summary.id,
      label: summary.displayLabel,
      description: summary.description,
      category: summary.category,
      categoryLabel: summary.categoryLabel,
      docsAnchor: summary.docsAnchor,
      keywords: summary.keywords,
      enabled: summary.enabled,
      disabledReason: summary.disabledReason,
      shortcut: [summary.shortcut, summary.shortcutAlt].filter(Boolean).join(' / ') || undefined,
    })
  }
  for (const tool of aiTools) {
    ensureGroup('ai', 'AI 工具').entries.push({
      kind: 'ai-tool',
      id: `ai:${tool.name}`,
      label: tool.name,
      description: tool.description,
      category: 'ai',
      categoryLabel: 'AI 工具',
      docsAnchor: tool.docsAnchor,
      keywords: [tool.exposure, tool.manualPath, tool.requiresPreview ? 'preview' : 'immediate'],
      enabled: true,
      manualPath: tool.manualPath,
      exposure: tool.exposure,
      requiresPreview: tool.requiresPreview,
    })
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      entries: [...group.entries].sort(
        (a, b) => a.label.localeCompare(b.label, 'zh-CN') || a.id.localeCompare(b.id),
      ),
    }))
    .sort((a, b) => a.categoryLabel.localeCompare(b.categoryLabel, 'zh-CN'))
}

export function searchCapabilityCatalog(
  groups: CapabilityGroup[],
  query: string,
): CapabilityGroup[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return groups
  const matched: CapabilityGroup[] = []
  for (const group of groups) {
    const entries = group.entries.filter((entry) => {
      const haystack = [
        entry.kind,
        entry.id,
        entry.label,
        entry.description,
        entry.category,
        entry.categoryLabel,
        entry.docsAnchor,
        entry.shortcut ?? '',
        entry.manualPath ?? '',
        entry.exposure ?? '',
        entry.requiresPreview ? 'preview 需预览' : '',
        entry.disabledReason ?? '',
        ...entry.keywords,
      ]
        .join(' ')
        .toLowerCase()
      return terms.every((term) => haystack.includes(term))
    })
    if (entries.length > 0) matched.push({ ...group, entries })
  }
  return matched
}

export function capabilityEntryCount(groups: CapabilityGroup[]): number {
  return groups.reduce((sum, group) => sum + group.entries.length, 0)
}
