import { afterEach, describe, expect, it } from 'vitest'
import { commandBus, commandCategoryInfo, commandDocsAnchor } from '../bus'
import { CMD } from '../ids'
import { registerAllCommands } from '../registry'
import { makeMatcher, resolveShortcutCommand } from '../shortcut'
import { MONDO_TOOLS } from '../../ai/tools'

const TEST_IDS = ['r0:testCommand', 'r0:disabledCommand'] as const

afterEach(() => {
  for (const id of TEST_IDS) commandBus.unregister(id)
})

describe('R0 capability registry metadata (commandBus)', () => {
  it('describes commands with derived category/docs anchor and searchable keywords', () => {
    commandBus.register({
      id: TEST_IDS[0],
      label: '标准化为 -0.1 dB',
      shortcut: 'Ctrl+Shift+N',
      description: '把所选裁剪响度标准化',
      keywords: ['normalize', '响度'],
      run: () => undefined,
    })
    const desc = commandBus.describe(TEST_IDS[0])
    expect(desc).toMatchObject({
      id: TEST_IDS[0],
      label: '标准化为 -0.1 dB',
      category: 'r0',
      description: '把所选裁剪响度标准化',
      enabled: true,
      checked: false,
      agent: 'disabled',
      docsAnchor: commandDocsAnchor(TEST_IDS[0]),
    })
    expect(desc?.keywords).toEqual(['normalize', '响度'])
    const hits = commandBus.search('normalize 响度')
    expect(hits.some((item) => item.id === TEST_IDS[0])).toBe(true)
    expect(commandBus.search('响度').length).toBeGreaterThan(0)
    expect(commandCategoryInfo('effects:addGain').label).toBe('效果')
  })

  it('exposes readable disabled reasons only when disabled and ranks enabled results first', () => {
    commandBus.register({
      id: TEST_IDS[1],
      label: 'R0 Disabled Capability',
      enabled: () => false,
      disabledReason: () => '请先选中一个音频片段',
      keywords: ['r0-disabled'],
      run: () => undefined,
    })
    const desc = commandBus.describe(TEST_IDS[1])
    expect(desc?.enabled).toBe(false)
    expect(desc?.disabledReason).toBe('请先选中一个音频片段')
    expect(commandBus.getDisabledReason(TEST_IDS[1])).toBe('请先选中一个音频片段')
    const hits = commandBus.search('r0-disabled')
    expect(hits[0]?.id).toBe(TEST_IDS[1])
    expect(commandBus.getDisabledReason('r0:missing')).toBe('命令不存在')
  })
})

describe('R0 capability registry audit of real registrations', () => {
  it('registers every concrete CMD constant (only dynamic/deprecated entries allowlisted)', () => {
    registerAllCommands()
    // 动态前缀（结尾为 ':'）由循环注册，不按常量值直接检查
    const missing = Object.values(CMD).filter(
      (id) => !id.endsWith(':') && !commandBus.get(id),
    )
    expect(missing).toEqual([])
  })

  it('keeps command ids/labels valid, summaries searchable, and AI tool names unique', () => {
    registerAllCommands()
    const commands = commandBus.list()
    expect(commands.length).toBeGreaterThanOrEqual(130)
    for (const cmd of commands) {
      expect(cmd.id.trim()).toBe(cmd.id)
      expect(cmd.id).not.toBe('')
      expect(cmd.label.trim().length).toBeGreaterThan(0)
      expect(commandBus.describe(cmd.id)?.docsAnchor).toBeTruthy()
    }
    const summaries = commandBus.listSummaries()
    expect(summaries.length).toBe(commands.length)
    expect(commandBus.search('新建').some((item) => item.id === CMD.FILE_NEW)).toBe(true)
    expect(commandBus.search('command-that-does-not-exist-xyz')).toEqual([])

    const toolNames = MONDO_TOOLS.map((tool) => tool.name)
    expect(new Set(toolNames).size).toBe(toolNames.length)
    expect(toolNames.length).toBeGreaterThan(20)
  })

  it('resolves shortcut conflicts by priority, skips disabled commands, and keeps duplicate bindings prioritized', () => {
    registerAllCommands()
    const commands = commandBus.list()
    const bindings = commands.flatMap((cmd) => {
      const priority = cmd.shortcutPriority ?? 0
      return [cmd.shortcut, cmd.shortcutAlt]
        .filter((spec): spec is string => !!spec)
        .map((spec) => ({ id: cmd.id, priority, match: makeMatcher(spec) }))
    })
    const deleteKey = {
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      key: 'Delete',
      code: 'Delete',
    }
    // 同时可用时：钢琴卷帘删除优先于普通片段删除
    expect(
      resolveShortcutCommand(
        bindings,
        deleteKey,
        (id) => id === CMD.EDIT_DELETE || id === CMD.PIANOROLL_DELETE,
      ),
    ).toBe(CMD.PIANOROLL_DELETE)
    // 只启用普通删除时回落到它
    expect(
      resolveShortcutCommand(bindings, deleteKey, (id) => id === CMD.EDIT_DELETE),
    ).toBe(CMD.EDIT_DELETE)
    // 全部禁用时不触发任何命令（不被 disabled 快捷键吞掉）
    expect(resolveShortcutCommand(bindings, deleteKey, () => false)).toBeNull()

    // 同一快捷键的多个绑定必须有不同优先级，防止未来引入新的不可消歧冲突
    const owners = new Map<string, Array<{ id: string; priority: number }>>()
    for (const cmd of commands) {
      for (const spec of [cmd.shortcut, cmd.shortcutAlt].filter(Boolean)) {
        const key = String(spec).toLowerCase().replace(/\s+/g, '')
        const arr = owners.get(key) ?? []
        arr.push({ id: cmd.id, priority: cmd.shortcutPriority ?? 0 })
        owners.set(key, arr)
      }
    }
    for (const [, list] of owners) {
      if (list.length > 1) {
        expect(new Set(list.map((item) => item.priority)).size).toBe(list.length)
      }
    }
    expect(commandBus.describe(CMD.EDIT_COMMAND_PALETTE)?.paletteVisible).toBe(true)
    expect(commandBus.describe(CMD.FILE_OPEN_PATH)?.paletteVisible).toBe(false)
  })
})
