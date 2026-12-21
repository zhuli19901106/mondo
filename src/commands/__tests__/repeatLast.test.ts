import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { commandBus } from '../bus'
import { CMD } from '../ids'
import { registerAllCommands } from '../registry'

const TEST_IDS = ['r0:repeatable', 'r0:nonRepeatable', 'r0:toggleRepeatable'] as const

beforeAll(() => {
  registerAllCommands()
})

afterEach(() => {
  for (const id of TEST_IDS) commandBus.unregister(id)
})

describe('R0-F repeat last command', () => {
  it('records only repeatable commands and repeats the last one', async () => {
    let runs = 0
    let nonRepeatRuns = 0
    commandBus.register({
      id: TEST_IDS[0],
      label: 'Mock Edit',
      repeatable: true,
      run: () => {
        runs += 1
      },
    })
    commandBus.register({
      id: TEST_IDS[1],
      label: 'Mock Non Repeat',
      run: () => {
        nonRepeatRuns += 1
      },
    })

    expect(commandBus.getLastRepeatable()).toBeNull()
    expect(commandBus.isEnabled(CMD.EDIT_REPEAT_LAST)).toBe(false)
    expect(commandBus.getDisabledReason(CMD.EDIT_REPEAT_LAST)).toBe('还没有可重复的上次命令')

    await commandBus.dispatch(TEST_IDS[1], { source: 'menu' })
    expect(nonRepeatRuns).toBe(1)
    expect(commandBus.getLastRepeatable()).toBeNull()

    await commandBus.dispatch(TEST_IDS[0], { source: 'commandPalette' })
    expect(commandBus.getLastRepeatable()).toMatchObject({ id: TEST_IDS[0], label: 'Mock Edit' })
    expect(commandBus.isEnabled(CMD.EDIT_REPEAT_LAST)).toBe(true)
    expect(commandBus.describe(CMD.EDIT_REPEAT_LAST)?.displayLabel).toBe('重复 Mock Edit')

    expect(await commandBus.repeatLast({ source: 'menu' })).toBe(true)
    expect(runs).toBe(2)
    await commandBus.dispatch(CMD.EDIT_REPEAT_LAST, { source: 'menu' })
    expect(runs).toBe(3)
  })

  it('disables repeat last when the target command is currently disabled', async () => {
    let enabled = true
    let runs = 0
    commandBus.register({
      id: TEST_IDS[2],
      label: 'Toggle Target',
      repeatable: true,
      enabled: () => enabled,
      disabledReason: () => '目标当前不可用',
      run: () => {
        runs += 1
      },
    })
    await commandBus.dispatch(TEST_IDS[2], { source: 'menu' })
    expect(commandBus.isEnabled(CMD.EDIT_REPEAT_LAST)).toBe(true)
    enabled = false
    expect(commandBus.isEnabled(CMD.EDIT_REPEAT_LAST)).toBe(false)
    expect(commandBus.getDisabledReason(CMD.EDIT_REPEAT_LAST)).toBe('上次命令在当前上下文不可用')
    expect(await commandBus.repeatLast({ source: 'menu' })).toBe(false)
    expect(runs).toBe(1)
  })

  it('marks safe edit/effect/view commands repeatable in the real registry', () => {
    for (const id of [
      CMD.MULTITRACK_ADD_AUDIO,
      CMD.MULTITRACK_ADD_MIDI,
      CMD.VIEW_ZOOM_IN,
      CMD.CLIP_SPLIT_AT_PLAYHEAD,
      CMD.EFFECTS_ADD_GAIN,
      CMD.EFFECTS_ADD_PAN,
      CMD.EFFECTS_ADD_EQ,
      CMD.EFFECTS_ADD_COMPRESSOR,
    ]) {
      expect(commandBus.describe(id)?.repeatable).toBe(true)
    }
    expect(commandBus.describe(CMD.EDIT_REPEAT_LAST)?.repeatable).toBe(false)
    expect(commandBus.describe(CMD.EDIT_TRANSACTION_HISTORY)?.docsAnchor).toBe(
      'help/transaction-history',
    )
  })
})
