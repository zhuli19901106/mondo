import { beforeEach, describe, expect, it } from 'vitest'
import { commandBus, type CommandCtx } from '../../commands/bus'
import { registerAllCommands } from '../../commands/registry'
import { MONDO_TOOLS } from '../../ai/tools'
import { AI_TOOL_METADATA } from '../../ai/toolRegistry'
import { capabilityRuntime } from '../runtimeRegistry'

describe('R0-BP unified runtime capability registry', () => {
  beforeEach(() => {
    registerAllCommands()
    capabilityRuntime.reset()
  })

  it('registers all commandBus commands and AI tools in one runtime with unique ids and metadata', () => {
    const all = capabilityRuntime.list()
    const commands = capabilityRuntime.listByKind('command')
    const aiTools = capabilityRuntime.listByKind('ai-tool')
    expect(commands.length).toBe(commandBus.list().length)
    expect(aiTools.length).toBe(MONDO_TOOLS.length)
    expect(new Set(all.map((entry) => entry.id)).size).toBe(all.length)
    expect(aiTools.map((entry) => entry.name).sort()).toEqual(
      MONDO_TOOLS.map((tool) => tool.name).sort(),
    )
    expect(capabilityRuntime.counts()).toEqual({
      total: commands.length + aiTools.length,
      commands: commands.length,
      aiTools: aiTools.length,
    })
    expect(
      capabilityRuntime
        .listAiToolDefinitions()
        .map((tool) => tool.name)
        .sort(),
    ).toEqual(MONDO_TOOLS.map((tool) => tool.name).sort())

    const batchProcess = capabilityRuntime.describe('file:batchProcess')
    expect(batchProcess).toMatchObject({
      kind: 'command',
      category: 'file',
      enabled: true,
      requiresPreview: false,
    })
    const snapshot = capabilityRuntime.describe('ai:project_get_snapshot')
    expect(snapshot).toMatchObject({
      kind: 'ai-tool',
      name: 'project_get_snapshot',
      category: 'ai',
      exposure: AI_TOOL_METADATA.project_get_snapshot!.exposure,
      manualPath: AI_TOOL_METADATA.project_get_snapshot!.manualPath,
      requiresPreview: false,
    })
    for (const tool of MONDO_TOOLS) {
      const entry = capabilityRuntime.get(`ai:${tool.name}`)
      expect(entry, tool.name).toBeTruthy()
      const meta = AI_TOOL_METADATA[tool.name]!
      expect(entry!.requiresPreview).toBe(meta.exposure === 'write-preview')
      expect(entry!.docsAnchor).toBe(meta.docsAnchor)
    }
    expect(capabilityRuntime.get('missing:capability')).toBeNull()
    expect(capabilityRuntime.describe('missing:capability')).toBeNull()
  })

  it('routes AI tool execute/preview and OpenAI definitions through the runtime registry', async () => {
    const snapshot = await capabilityRuntime.executeAiTool('project_get_snapshot', '{}')
    expect(snapshot).toMatchObject({ ok: true })
    expect((snapshot as { snapshot?: unknown }).snapshot).toBeTruthy()
    expect(await capabilityRuntime.previewAiTool('project_get_snapshot', '{}')).toEqual({
      requiresPreview: false,
    })
    expect(await capabilityRuntime.preview('ai:project_get_snapshot', '{}')).toEqual({
      requiresPreview: false,
    })
    expect(await capabilityRuntime.preview('clip:timeStretch', '{}')).toEqual({
      requiresPreview: false,
    })
    expect(await capabilityRuntime.executeAiTool('missing_tool', '{}')).toMatchObject({
      ok: false,
    })
    const openAi = capabilityRuntime.toOpenAiTools()
    expect(openAi).toHaveLength(MONDO_TOOLS.length)
    expect(openAi[0]).toMatchObject({ type: 'function' })
    expect(capabilityRuntime.aiToolRequiresPreview('project_get_snapshot')).toBe(false)
    expect(capabilityRuntime.aiToolRequiresPreview('unknown_tool')).toBe(false)
  })

  it('executes command capabilities with live enabled/disabled reasons and payload/source', async () => {
    let allow = false
    const calls: CommandCtx[] = []
    const unregister = commandBus.register({
      id: 'test:runtimeCommand',
      label: 'Runtime Test Command',
      enabled: () => allow,
      disabledReason: () => '暂未允许',
      run: (ctx) => {
        calls.push(ctx)
      },
    })
    try {
      const disabled = capabilityRuntime.describe('test:runtimeCommand')
      expect(disabled).toMatchObject({
        kind: 'command',
        enabled: false,
        disabledReason: '暂未允许',
      })
      expect(await capabilityRuntime.executeCommand('test:runtimeCommand', { v: 1 }, 'agent')).toEqual({
        ok: false,
        error: '暂未允许',
      })
      expect(calls).toHaveLength(0)

      allow = true
      expect(capabilityRuntime.describe('test:runtimeCommand')?.enabled).toBe(true)
      await capabilityRuntime.executeCommand('test:runtimeCommand', { v: 1 }, 'agent')
      await capabilityRuntime.execute('test:runtimeCommand', {
        source: 'commandPalette',
        payload: { v: 2 },
      })
      expect(calls).toEqual([
        { source: 'agent', payload: { v: 1 } },
        { source: 'commandPalette', payload: { v: 2 } },
      ])
      expect(await capabilityRuntime.execute('unknown:command', {})).toMatchObject({ ok: false })
    } finally {
      unregister()
      capabilityRuntime.syncBuiltins()
    }
    expect(capabilityRuntime.get('test:runtimeCommand')).toBeNull()
  })

  it('preserves custom runtime capabilities across builtin sync until unregistered', async () => {
    const unregister = capabilityRuntime.register({
      kind: 'command',
      id: 'custom:previewable',
      name: 'custom:previewable',
      label: 'Custom',
      description: 'Custom runtime capability',
      category: 'custom',
      categoryLabel: 'Custom',
      docsAnchor: 'help/custom',
      keywords: ['custom'],
      requiresPreview: false,
      enabled: true,
      execute: (args) => ({ echoed: args }),
      preview: (args) => ({ requiresPreview: true, preview: args }),
    })
    capabilityRuntime.syncBuiltins()
    expect(capabilityRuntime.get('custom:previewable')).toBeTruthy()
    expect(await capabilityRuntime.execute('custom:previewable', { a: 1 })).toEqual({
      echoed: { a: 1 },
    })
    expect(await capabilityRuntime.preview('custom:previewable', { a: 1 })).toEqual({
      requiresPreview: true,
      preview: { a: 1 },
    })
    unregister()
    expect(capabilityRuntime.get('custom:previewable')).toBeNull()
  })
})
