// R0 能力清单审计生成器：从真实注册表生成 docs/audit/command-inventory.md
// 用法：node scripts/audit-capabilities.mjs
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = process.cwd()
const server = await createServer({
  root,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
})

try {
  const registry = await server.ssrLoadModule('/src/commands/registry.ts')
  const busMod = await server.ssrLoadModule('/src/commands/bus.ts')
  const toolsMod = await server.ssrLoadModule('/src/ai/tools.ts')
  const toolCatalogMod = await server.ssrLoadModule('/src/ai/toolCatalog.ts')
  const runtimeMod = await server.ssrLoadModule('/src/capabilities/runtimeRegistry.ts')
  const idsMod = await server.ssrLoadModule('/src/commands/ids.ts')

  registry.registerAllCommands()
  const { commandBus, commandCategoryInfo } = busMod
  const summaries = commandBus.listSummaries()
  const toolList = toolsMod.MONDO_TOOLS ?? []
  const toolCatalog = toolCatalogMod.buildAiToolCatalog?.() ?? []
  const runtimeCounts = runtimeMod.capabilityRuntime.counts()
  const allIds = Object.values(idsMod.CMD ?? {})
  const unregistered = allIds.filter(
    (id) => !id.endsWith(':') && !commandBus.get(id),
  )

  // 快捷键冲突审计（规范化大小写/空格）
  const shortcutOwners = new Map()
  for (const cmd of commandBus.list()) {
    for (const spec of [cmd.shortcut, cmd.shortcutAlt].filter(Boolean)) {
      const key = String(spec).toLowerCase().replace(/\s+/g, '')
      const arr = shortcutOwners.get(key) ?? []
      arr.push(cmd.id)
      shortcutOwners.set(key, arr)
    }
  }
  const shortcutConflicts = [...shortcutOwners.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([shortcut, ids]) => ({ shortcut, ids }))

  const byCategory = new Map()
  for (const item of summaries) {
    const arr = byCategory.get(item.category) ?? []
    arr.push(item)
    byCategory.set(item.category, arr)
  }

  const lines = []
  lines.push('# 能力清单（自动生成）')
  lines.push('')
  lines.push('> 本文件由 `node scripts/audit-capabilities.mjs` 从 `commandBus` 与 `MONDO_TOOLS` 实时注册结果生成。')
  lines.push('> 请勿手改本表的命令清单；修改命令注册后重新运行生成器。状态/验收/缺陷见 `feature-matrix.md` 与 `defects.md`。')
  lines.push('')
  lines.push('## 统计')
  lines.push('')
  lines.push(`- 已注册命令：${summaries.length}`)
  lines.push(`- 运行期统一能力（capabilityRuntime）：${runtimeCounts.total}（命令 ${runtimeCounts.commands} + AI 工具 ${runtimeCounts.aiTools}）`)
  lines.push(`- CMD 常量：${allIds.length}；未注册（允许清单外）：${unregistered.length}`)
  if (unregistered.length > 0) lines.push(`  - 未注册：${unregistered.map((x) => '`' + x + '`').join('、')}`)
  lines.push(`- 命令分类：${byCategory.size}`)
  lines.push(`- AI 工具：${toolList.length}`)
  lines.push('')
  lines.push('## 已注册命令（按分类）')
  lines.push('')
  for (const [key, items] of [...byCategory.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const label = commandCategoryInfo(`${key}:x`).label
    lines.push(`### ${label}（\`${key}\`，${items.length}）`)
    lines.push('')
    lines.push('| id | 中文标签 | 英文标签 | 快捷键 | 当前启用 | Agent | 文档锚点 |')
    lines.push('|---|---|---|---|---|---|---|')
    for (const item of items) {
      const shortcut = [item.shortcut, item.shortcutAlt].filter(Boolean).join(' / ') || '—'
      lines.push(
        `| \`${item.id}\` | ${item.displayLabel.replace(/\|/g, '\\|')} | ${item.label.replace(/\|/g, '\\|')} | ${shortcut} | ${item.enabled ? '是' : '否'} | ${item.agent} | \`${item.docsAnchor}\` |`,
      )
    }
    lines.push('')
  }
  lines.push('## AI 工具（MONDO_TOOLS + toolCatalog）')
  lines.push('')
  lines.push('> AI 工具运行期仍由 MONDO_TOOLS 执行注册；R0-AI 起能力元数据与预览策略统一由 `toolRegistry` 单源提供，`toolCatalog` 派生目录，帮助 > 文档能力目录与审计统一读取；R7 再迁移到 CapabilityRegistry 统一能力适配。')
  lines.push('')
  lines.push('| name | 暴露 | 需预览 | 文档锚点 | 手动路径 | 描述 |')
  lines.push('|---|---|---|---|---|---|')
  if (toolCatalog.length > 0) {
    for (const tool of toolCatalog) {
      lines.push(
        `| \`${tool.name}\` | ${tool.exposure} | ${tool.requiresPreview ? '是' : '否'} | \`${tool.docsAnchor}\` | ${tool.manualPath.replace(/\|/g, '\\|')} | ${String(tool.description ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 120)} |`,
      )
    }
  } else {
    for (const tool of toolList) {
      lines.push(`| \`${tool.name}\` | - | - | - | - | ${String(tool.description ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').slice(0, 120)} |`)
    }
  }
  lines.push('')
  lines.push('## 快捷键重复审计')
  lines.push('')
  if (shortcutConflicts.length === 0) {
    lines.push('- 未发现重复的快捷键绑定。')
  } else {
    for (const conflict of shortcutConflicts) {
      lines.push(`- \`${conflict.shortcut}\`：${conflict.ids.map((id) => '`' + id + '`').join('、')}`)
    }
  }
  lines.push('')
  lines.push('## 未注册常量 / 允许清单')
  lines.push('')
  lines.push('- 动态前缀：`metronome:sound:` 由循环逐项注册（运行时为具体 sound id）；其余 CMD 常量应全部接入注册表。')
  lines.push('')

  const outDir = resolve(root, 'docs/audit')
  mkdirSync(outDir, { recursive: true })
  const outPath = resolve(outDir, 'command-inventory.md')
  writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8')
  console.log(JSON.stringify({ ok: true, commands: summaries.length, categories: byCategory.size, tools: toolList.length, runtime: runtimeCounts, unregistered, shortcutConflicts, outPath }, null, 2))
} finally {
  await server.close()
}
