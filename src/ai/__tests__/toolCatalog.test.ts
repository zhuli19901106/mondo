import { describe, expect, it } from 'vitest'
import { commandBus } from '../../commands/bus'
import { registerAllCommands } from '../../commands/registry'
import { MONDO_TOOLS, toolRequiresPreview } from '../tools'
import { AI_TOOL_CATALOG, buildAiToolCatalog } from '../toolCatalog'
import { AI_TOOL_METADATA, aiToolRequiresPreview } from '../toolRegistry'

describe('R0-AA AI tool capability catalog', () => {
  it('covers every AI tool with manual path, docs anchor and preview policy metadata', () => {
    registerAllCommands()
    const catalog = buildAiToolCatalog()
    expect(catalog).toHaveLength(MONDO_TOOLS.length)
    expect(AI_TOOL_CATALOG.map((item) => item.name)).toEqual(MONDO_TOOLS.map((tool) => tool.name))
    expect(new Set(catalog.map((item) => item.name)).size).toBe(catalog.length)

    for (const entry of catalog) {
      expect(entry.description.trim().length).toBeGreaterThan(0)
      expect(entry.manualPath.trim().length).toBeGreaterThan(0)
      expect(entry.docsAnchor.trim().length).toBeGreaterThan(0)
      expect(entry.requiresPreview).toBe(toolRequiresPreview(entry.name))
      expect(entry.requiresPreview).toBe(entry.exposure === 'write-preview')
      if (entry.docsAnchor.startsWith('command:')) {
        const commandId = entry.docsAnchor.slice('command:'.length)
        expect(commandBus.get(commandId), `${entry.name} -> ${entry.docsAnchor}`).toBeTruthy()
      } else {
        expect(entry.docsAnchor).toMatch(/^help\//)
      }
    }
  })

  it('uses toolRegistry as the single metadata and preview-policy source', () => {
    const toolNames = MONDO_TOOLS.map((tool) => tool.name).sort()
    expect(Object.keys(AI_TOOL_METADATA).sort()).toEqual(toolNames)
    for (const tool of MONDO_TOOLS) {
      const meta = AI_TOOL_METADATA[tool.name]!
      expect(meta.docsAnchor.trim().length).toBeGreaterThan(0)
      expect(meta.manualPath.trim().length).toBeGreaterThan(0)
      const expectedPreview = meta.exposure === 'write-preview'
      expect(aiToolRequiresPreview(tool.name)).toBe(expectedPreview)
      expect(toolRequiresPreview(tool.name)).toBe(expectedPreview)
    }
    // 未知工具不误判为需预览
    expect(aiToolRequiresPreview('unknown_tool')).toBe(false)
  })

  it('keeps preview and read-only tool counts stable', () => {
    const catalog = buildAiToolCatalog()
    const previewTools = catalog.filter((item) => item.requiresPreview)
    expect(previewTools).toHaveLength(16)
    expect(catalog.find((item) => item.name === 'project_get_snapshot')).toMatchObject({
      exposure: 'read',
      requiresPreview: false,
    })
    expect(catalog.find((item) => item.name === 'project_save')).toMatchObject({
      exposure: 'io',
      requiresPreview: false,
    })
    expect(catalog.find((item) => item.name === 'undo')).toMatchObject({
      exposure: 'history',
      requiresPreview: false,
    })
    expect(catalog.find((item) => item.name === 'render_midi_to_audio')).toMatchObject({
      exposure: 'write-preview',
      requiresPreview: true,
      docsAnchor: 'command:clip:renderMidiToAudio',
    })
  })
})
