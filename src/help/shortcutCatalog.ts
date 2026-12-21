// R0-AA：帮助 > 快捷键目录统一从 commandBus（CapabilityRegistry）读取，
// 不再手写容易过期的快捷键表；支持按中文/英文/命令 id/关键词/快捷键搜索。
import { commandBus, type CommandSummary } from '../commands/bus'

export interface ShortcutRow {
  id: string
  displayLabel: string
  label: string
  shortcut?: string
  shortcutAlt?: string
  enabled: boolean
  disabledReason?: string
  description: string
  keywords: string[]
}

export interface ShortcutGroup {
  category: string
  categoryLabel: string
  rows: ShortcutRow[]
}

export function buildShortcutCatalog(
  summaries: CommandSummary[] = commandBus.listSummaries(),
): ShortcutGroup[] {
  const groups = new Map<string, ShortcutGroup>()
  for (const summary of summaries) {
    if (!summary.shortcut && !summary.shortcutAlt) continue
    let group = groups.get(summary.category)
    if (!group) {
      group = {
        category: summary.category,
        categoryLabel: summary.categoryLabel,
        rows: [],
      }
      groups.set(summary.category, group)
    }
    group.rows.push({
      id: summary.id,
      displayLabel: summary.displayLabel,
      label: summary.label,
      shortcut: summary.shortcut,
      shortcutAlt: summary.shortcutAlt,
      enabled: summary.enabled,
      disabledReason: summary.disabledReason,
      description: summary.description,
      keywords: summary.keywords,
    })
  }
  const result = [...groups.values()]
    .map((group) => ({
      ...group,
      rows: [...group.rows].sort((a, b) => a.displayLabel.localeCompare(b.displayLabel, 'zh-CN')),
    }))
    .sort((a, b) => a.categoryLabel.localeCompare(b.categoryLabel, 'zh-CN'))
  return result
}

export function searchShortcutCatalog(groups: ShortcutGroup[], query: string): ShortcutGroup[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return groups
  const matched: ShortcutGroup[] = []
  for (const group of groups) {
    const rows = group.rows.filter((row) => {
      const haystack = [
        row.id,
        row.displayLabel,
        row.label,
        row.shortcut ?? '',
        row.shortcutAlt ?? '',
        row.description,
        ...row.keywords,
      ]
        .join(' ')
        .toLowerCase()
      return terms.every((term) => haystack.includes(term))
    })
    if (rows.length > 0) matched.push({ ...group, rows })
  }
  return matched
}

export function shortcutRowCount(groups: ShortcutGroup[]): number {
  return groups.reduce((sum, group) => sum + group.rows.length, 0)
}

export function formatShortcut(row: Pick<ShortcutRow, 'shortcut' | 'shortcutAlt'>): string {
  return [row.shortcut, row.shortcutAlt].filter(Boolean).join(' / ') || '—'
}
