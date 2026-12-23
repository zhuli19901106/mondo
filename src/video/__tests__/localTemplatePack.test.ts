import { describe, expect, it } from 'vitest'
import {
  addEffectPresetToLibrary,
  addSubtitleTemplateToLibrary,
  emptyTemplateLibrary,
  loadTemplateLibrary,
  mergeTemplateLibraries,
  parseLocalTemplatePack,
  saveTemplateLibrary,
  serializeLocalTemplatePack,
  LOCAL_TEMPLATE_STORAGE_KEY,
  type LocalTemplateLibrary,
} from '../localTemplatePack'
import { normalizeTextStyle } from '../textModel'
import { createDefaultColorGrading } from '../colorGrading'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

const subtitleTemplate = {
  name: '标题样式',
  style: normalizeTextStyle({ fontSize: 64, color: '#ffee00' }),
  keywords: '重点',
  keywordColor: '#00ff00',
}
const effectPreset = {
  name: '青色放大',
  filters: { contrast: 0.2 },
  colorGrading: {
    ...createDefaultColorGrading(),
    hsl: { hue: 120, saturation: 0.3, lightness: 0 },
  },
  transition: {
    type: 'zoom' as const,
    placement: 'in' as const,
    durationSec: 0.5,
    direction: 'left' as const,
    easing: 'easeOut' as const,
  },
}

describe('R2-D local template pack (subtitle styles + video effect presets)', () => {
  it('serializes and parses combined packs with normalization and validation', () => {
    const json = serializeLocalTemplatePack({
      name: '项目包',
      subtitleTemplates: [subtitleTemplate],
      effectPresets: [effectPreset],
    })
    const parsed = parseLocalTemplatePack(json)
    expect(parsed.ok).toBe(true)
    expect(parsed.pack).toMatchObject({ kind: 'mondo.local-template-pack', version: 1, name: '项目包' })
    expect(parsed.pack?.subtitleTemplates[0]).toMatchObject({ name: '标题样式', keywords: '重点' })
    expect(parsed.pack?.effectPresets[0]?.transition?.type).toBe('zoom')
    expect(parsed.pack?.effectPresets[0]?.filters?.contrast).toBeCloseTo(0.2)
    expect(parseLocalTemplatePack('{}').ok).toBe(false)
    expect(parseLocalTemplatePack('not json').ok).toBe(false)
    expect(
      parseLocalTemplatePack(
        JSON.stringify({ kind: 'mondo.local-template-pack', version: 1, subtitleTemplates: [], effectPresets: [] }),
      ).ok,
    ).toBe(false)
  })

  it('manages the local library with dedupe, merge, persistence and safe fallback', () => {
    let lib = emptyTemplateLibrary()
    lib = addSubtitleTemplateToLibrary(lib, subtitleTemplate)
    expect(lib.subtitleTemplates).toHaveLength(1)
    expect(addSubtitleTemplateToLibrary(lib, subtitleTemplate)).toBe(lib)
    lib = addEffectPresetToLibrary(lib, effectPreset)
    expect(lib.effectPresets).toHaveLength(1)
    expect(addEffectPresetToLibrary(lib, effectPreset)).toBe(lib)

    const merged = mergeTemplateLibraries(lib, {
      subtitleTemplates: [subtitleTemplate, { ...subtitleTemplate, name: '第二样式' }],
      effectPresets: [effectPreset],
    })
    expect(merged.subtitleTemplates.map((item) => item.name)).toEqual(['标题样式', '第二样式'])
    expect(merged.effectPresets).toHaveLength(1)

    const storage = memoryStorage()
    saveTemplateLibrary(merged, storage)
    expect(storage.getItem(LOCAL_TEMPLATE_STORAGE_KEY)).toContain('第二样式')
    const loaded = loadTemplateLibrary(storage)
    expect(loaded.subtitleTemplates).toHaveLength(2)
    expect(loaded.effectPresets).toHaveLength(1)
    expect(loadTemplateLibrary(null)).toEqual(emptyTemplateLibrary())
    const corrupt = {
      getItem: () => '{broken',
      setItem: () => undefined,
    } as unknown as Pick<Storage, 'getItem'>
    expect(loadTemplateLibrary(corrupt)).toEqual(emptyTemplateLibrary())
    const throwStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(() => saveTemplateLibrary(merged, throwStorage)).not.toThrow()
  })
})
