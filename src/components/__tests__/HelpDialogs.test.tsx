import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { CMD } from '../../commands/ids'
import { registerAllCommands } from '../../commands/registry'
import {
  buildShortcutCatalog,
  formatShortcut,
  searchShortcutCatalog,
  shortcutRowCount,
} from '../../help/shortcutCatalog'
import {
  buildCapabilityCatalog,
  capabilityEntryCount,
  searchCapabilityCatalog,
} from '../../help/capabilityCatalog'
import { DocumentationContent, ShortcutsContent } from '../HelpDialogs'

describe('R0-AA Help > shortcuts from CapabilityRegistry', () => {
  it('builds grouped shortcut catalog from command metadata and supports search', () => {
    registerAllCommands()
    const catalog = buildShortcutCatalog()
    expect(catalog.length).toBeGreaterThan(5)
    expect(shortcutRowCount(catalog)).toBeGreaterThan(30)
    const ids = catalog.flatMap((group) => group.rows.map((row) => row.id))
    expect(ids).toContain(CMD.EDIT_COMMAND_PALETTE)
    expect(ids).toContain(CMD.FILE_SAVE)
    expect(ids).toContain(CMD.EDIT_DELETE)
    const row = catalog
      .flatMap((group) => group.rows)
      .find((item) => item.id === CMD.EDIT_COMMAND_PALETTE)!
    expect(formatShortcut(row)).toBe('Ctrl+Shift+P')

    const hits = searchShortcutCatalog(catalog, 'commandPalette')
    expect(hits.flatMap((group) => group.rows).map((item) => item.id)).toEqual([
      CMD.EDIT_COMMAND_PALETTE,
    ])
    expect(searchShortcutCatalog(catalog, '不存在的快捷键-xyz')).toEqual([])

    // 禁用命令仍列出并附带禁用原因
    const disabled = catalog
      .flatMap((group) => group.rows)
      .find((item) => item.id === CMD.VIEW_ZOOM_SELECTION)
    expect(disabled?.enabled).toBe(false)
    expect(disabled?.disabledReason).toBeTruthy()
  })

  it('renders shortcut catalog content with search control and registry rows', () => {
    registerAllCommands()
    const html = renderToStaticMarkup(<ShortcutsContent />)
    expect(html).toContain('data-help-shortcuts')
    expect(html).toContain('data-help-shortcut-search')
    expect(html).toContain(`data-help-command-id="${CMD.EDIT_COMMAND_PALETTE}"`)
    expect(html).toContain('Ctrl+Shift+P')
    expect(html).toContain('来自统一能力注册表')
  })

  it('builds unified capability catalog from command registry and AI tool registry with search', () => {
    registerAllCommands()
    const catalog = buildCapabilityCatalog()
    const total = capabilityEntryCount(catalog)
    expect(total).toBeGreaterThan(180)
    const aiGroup = catalog.find((group) => group.category === 'ai')
    expect(aiGroup?.categoryLabel).toBe('AI 工具')
    expect(aiGroup?.entries).toHaveLength(29)
    expect(aiGroup?.entries.find((entry) => entry.id === 'ai:render_midi_to_audio')).toMatchObject({
      kind: 'ai-tool',
      requiresPreview: true,
      exposure: 'write-preview',
      manualPath: '片段右键或命令面板 > 把 MIDI 片段转为音频',
    })

    const hits = searchCapabilityCatalog(catalog, 'renderMidiToAudio')
    const ids = hits.flatMap((group) => group.entries.map((entry) => entry.id))
    expect(ids).toContain('clip:renderMidiToAudio')
    expect(ids).toContain('ai:render_midi_to_audio')

    // 支持按 AI 工具手动路径搜索
    const manualHits = searchCapabilityCatalog(catalog, '采样乐器编辑器')
    expect(manualHits.flatMap((g) => g.entries.map((entry) => entry.id))).toContain(
      'ai:sampler_update',
    )
    expect(searchCapabilityCatalog(catalog, '不存在的元能力-xyz')).toEqual([])

    const disabled = catalog
      .flatMap((group) => group.entries)
      .find((entry) => entry.id === CMD.VIEW_ZOOM_SELECTION)
    expect(disabled?.enabled).toBe(false)
    expect(disabled?.disabledReason).toBeTruthy()
  })

  it('renders Help documentation capability directory with search and AI preview badge', () => {
    registerAllCommands()
    const html = renderToStaticMarkup(<DocumentationContent />)
    expect(html.match(/data-help-guide="/g)?.length).toBe(6)
    expect(html).toContain('id="guide/quick-start"')
    expect(html).toContain('id="guide/video-editing"')
    expect(html).toContain('data-help-guide-apply="effects"')
    expect(html).toContain('使用指南')
    expect(html).toContain('data-help-capabilities')
    expect(html).toContain('data-help-capability-search')
    expect(html).toContain('data-help-capability-id="clip:renderMidiToAudio"')
    expect(html).toContain('data-help-capability-id="ai:render_midi_to_audio"')
    expect(html).toContain('需预览')
    expect(html).toContain('来自统一能力注册表')
  })
})
