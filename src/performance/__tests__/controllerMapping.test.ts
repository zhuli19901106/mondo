import { describe, expect, it } from 'vitest'
import {
  defaultControllerMappings,
  findControllerMappingConflicts,
  normalizeControllerMappings,
  resolveControllerAutomation,
  resolveControllerMapping,
  type ControllerMapping,
} from '../controllerMapping'

describe('B4-3 controller mapping', () => {
  it('provides CC7 volume / CC10 pan defaults and normalizes invalid input', () => {
    expect(defaultControllerMappings()).toEqual([
      { id: 'volume', controller: 7, channel: 'all', parameter: 'volume', enabled: true },
      { id: 'pan', controller: 10, channel: 'all', parameter: 'pan', enabled: true },
    ])
    const normalized = normalizeControllerMappings([
      { id: ' volume ', controller: 11, channel: 1, parameter: 'volume', enabled: true },
      { id: 'pan', controller: 999, channel: 99, parameter: 'pan', enabled: false },
      { id: 'bad', controller: 20, channel: 'all', parameter: 'modulation' as never, enabled: true },
      { id: 'volume', controller: 12, channel: 'all', parameter: 'volume', enabled: false },
      { id: '', controller: Number.NaN, channel: 'all', parameter: 'volume', enabled: true },
    ])
    expect(normalized).toEqual([
      { id: 'volume', controller: 12, channel: 'all', parameter: 'volume', enabled: false },
      { id: 'pan', controller: 127, channel: 'all', parameter: 'pan', enabled: false },
    ])
    expect(normalizeControllerMappings(null)).toEqual([])
  })

  it('resolves exact channel before all-channel, respects enabled and maps CC values per parameter', () => {
    const mappings: ControllerMapping[] = [
      { id: 'volume', controller: 11, channel: 'all', parameter: 'volume', enabled: true },
      { id: 'pan', controller: 11, channel: 2, parameter: 'pan', enabled: true },
      { id: 'disabled', controller: 20, channel: 'all', parameter: 'volume', enabled: false },
    ]
    expect(resolveControllerMapping(mappings, 11, 5)?.id).toBe('volume')
    expect(resolveControllerMapping(mappings, 11, 2)?.id).toBe('pan')
    expect(resolveControllerMapping(mappings, 20, 0)).toBeNull()
    expect(resolveControllerAutomation(mappings, 11, 100, 5)).toMatchObject({
      parameter: 'volume',
      value: 100 / 127,
    })
    expect(resolveControllerAutomation(mappings, 11, 64, 2)).toMatchObject({
      parameter: 'pan',
      value: 0.5,
    })
    expect(resolveControllerAutomation(mappings, 11, Number.NaN)).toBeNull()
    expect(resolveControllerAutomation(mappings, 99, 64)).toBeNull()
  })

  it('detects same-controller channel-overlapping conflicts for enabled mappings', () => {
    const conflicts = findControllerMappingConflicts([
      { id: 'volume', controller: 7, channel: 'all', parameter: 'volume', enabled: true },
      { id: 'pan', controller: 7, channel: 0, parameter: 'pan', enabled: true },
      { id: 'other', controller: 10, channel: 'all', parameter: 'pan', enabled: true },
    ])
    expect(conflicts.sort()).toEqual(['pan', 'volume'])
    expect(
      findControllerMappingConflicts([
        { id: 'volume', controller: 7, channel: 0, parameter: 'volume', enabled: true },
        { id: 'pan', controller: 7, channel: 1, parameter: 'pan', enabled: true },
      ]),
    ).toEqual([])
  })
})
