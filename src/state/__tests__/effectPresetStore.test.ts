import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultParams } from '../../audio/effects'
import { EFFECT_PRESETS } from '../../audio/effects/presets'
import {
  MAX_PRESET_NAME_LENGTH,
  USER_EFFECT_PRESETS_STORAGE_KEY,
  USER_EFFECT_PRESETS_VERSION,
  parseStoredEffectPresets,
  previewEffectPresetLibrary,
  useEffectPresetStore,
} from '../effectPresetStore'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, String(value))
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
    clear: () => map.clear(),
  }
}

describe('R0-BA user effect preset store', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
    useEffectPresetStore.setState({ presets: [], favorites: [] })
  })

  it('saves normalized user presets, trims/truncates names, updates same-name preset', () => {
    const store = useEffectPresetStore
    expect(store.getState().saveUserPreset('delay', '   ', {})).toBeNull()
    const longName = 'x'.repeat(MAX_PRESET_NAME_LENGTH + 10)
    const id = store.getState().saveUserPreset('delay', `  My Echo  `, {
      delayTime: 0.3,
      feedback: 0.4,
      mix: 0.5,
    })
    expect(id).toMatch(/^u_/)
    expect(store.getState().presets).toEqual([
      { id, type: 'delay', name: 'My Echo', params: { delayTime: 0.3, feedback: 0.4, mix: 0.5 } },
    ])
    const id2 = store.getState().saveUserPreset('delay', 'My Echo', {
      delayTime: 0.8,
      feedback: 5,
      mix: -1,
    })
    expect(id2).toBe(id)
    expect(store.getState().presets).toHaveLength(1)
    expect(store.getState().presets[0]!.params).toEqual({ delayTime: 0.8, feedback: 0.85, mix: 0 })
    const id3 = store.getState().saveUserPreset('limiter', longName, {})
    expect(id3).toMatch(/^u_/)
    expect(store.getState().presets[1]!.name).toHaveLength(MAX_PRESET_NAME_LENGTH)
    expect(store.getState().presets[1]!.params).toEqual(defaultParams('limiter'))
  })

  it('toggles favorites and cleans up favorites when deleting a user preset', () => {
    const store = useEffectPresetStore
    const id = store.getState().saveUserPreset('reverb', 'Hall Mine', { decay: 2.2, mix: 0.4 })!
    expect(store.getState().isFavorite('reverb', id)).toBe(false)
    store.getState().toggleFavorite('reverb', id)
    store.getState().toggleFavorite('delay', 'echo')
    expect(store.getState().isFavorite('reverb', id)).toBe(true)
    expect(store.getState().isFavorite('delay', 'echo')).toBe(true)
    const rawAfterFav = localStorage.getItem(USER_EFFECT_PRESETS_STORAGE_KEY)!
    expect(rawAfterFav).toContain(`reverb:${id}`)
    store.getState().deleteUserPreset(id)
    expect(store.getState().presets).toHaveLength(0)
    expect(store.getState().favorites).toEqual(['delay:echo'])
    const raw = localStorage.getItem(USER_EFFECT_PRESETS_STORAGE_KEY)!
    const parsed = JSON.parse(raw)
    expect(parsed.version).toBe(USER_EFFECT_PRESETS_VERSION)
    expect(parsed.presets).toEqual([])
    expect(parsed.favorites).toEqual(['delay:echo'])
    // 删除后再次保存同名预设会生成新 id
    const id2 = store.getState().saveUserPreset('reverb', 'Hall Mine', { decay: 2.2, mix: 0.4 })
    expect(id2).not.toBe(id)
  })

  it('exports and imports preset library JSON with merge/replace and validation', () => {
    const store = useEffectPresetStore
    const id = store.getState().saveUserPreset('autopan', 'My Pan', { rate: 1, depth: 1 })!
    store.getState().toggleFavorite('autopan', id)
    const exported = store.getState().exportLibraryJson()
    const parsedExport = JSON.parse(exported)
    expect(parsedExport).toMatchObject({
      version: USER_EFFECT_PRESETS_VERSION,
      kind: 'mondo.effect-presets',
      favorites: [`autopan:${id}`],
    })
    expect(parsedExport.presets).toHaveLength(1)

    // merge 到空库
    store.setState({ presets: [], favorites: [] })
    expect(store.getState().importLibrary(exported, 'merge')).toEqual({
      ok: true,
      added: 1,
      updated: 0,
      skipped: 0,
      favoritesAdded: 1,
    })
    expect(store.getState().presets[0]).toMatchObject({
      id,
      type: 'autopan',
      name: 'My Pan',
      params: { rate: 1, depth: 1 },
    })
    expect(store.getState().favorites).toEqual([`autopan:${id}`])
    // 再次 merge 命中同名/同 id → 更新
    expect(store.getState().importLibrary(exported, 'merge')).toEqual({
      ok: true,
      added: 0,
      updated: 1,
      skipped: 0,
      favoritesAdded: 0,
    })
    // replace 清空
    const emptyLibrary = JSON.stringify({
      version: USER_EFFECT_PRESETS_VERSION,
      kind: 'mondo.effect-presets',
      presets: [],
      favorites: [],
    })
    expect(store.getState().importLibrary(emptyLibrary, 'replace').ok).toBe(true)
    expect(store.getState().presets).toEqual([])
    expect(store.getState().favorites).toEqual([])
    // 非法输入
    expect(store.getState().importLibrary('{bad', 'merge')).toMatchObject({ ok: false })
    expect(
      store.getState().importLibrary(JSON.stringify({ version: 1, presets: [] }), 'merge').ok,
    ).toBe(false)
    expect(
      store.getState().importLibrary(
        JSON.stringify({ version: 1, kind: 'mondo.effect-presets', presets: [] }),
        'replace',
      ).ok,
    ).toBe(true)
    expect(localStorage.getItem(USER_EFFECT_PRESETS_STORAGE_KEY)).toContain(
      USER_EFFECT_PRESETS_VERSION,
    )
    expect(previewEffectPresetLibrary(exported)).toEqual({
      ok: true,
      presetCount: 1,
      favoriteCount: 1,
    })
    expect(previewEffectPresetLibrary('{bad')).toEqual({
      ok: false,
      error: '不是有效的预设库 JSON 文件（需要 mondo.effect-presets v1）',
    })
  })

  it('parses valid stored payload and filters corrupt/invalid entries', () => {
    expect(parseStoredEffectPresets(null)).toEqual({ presets: [], favorites: [] })
    expect(parseStoredEffectPresets('{bad json')).toEqual({ presets: [], favorites: [] })
    expect(
      parseStoredEffectPresets(JSON.stringify({ version: 99, presets: [], favorites: [] })),
    ).toEqual({ presets: [], favorites: [] })
    const valid = {
      version: USER_EFFECT_PRESETS_VERSION,
      presets: [
        { id: 'u_1', type: 'delay', name: '  Echo  ', params: { delayTime: 0.3, feedback: 0.4, mix: 0.5 } },
        { id: 'u_1', type: 'delay', name: 'Duplicate', params: { delayTime: 0.1, feedback: 0.1, mix: 0.1 } },
        { id: 'u_2', type: 'unknown', name: 'Bad Type', params: {} },
        { id: 'u_3', type: 'limiter', name: 'NaN', params: { ceiling: 'x', mix: 1 } },
        { id: 'u_4', type: 'limiter', name: '   ', params: {} },
        { id: 'u_5', type: 'limiter', name: 'Clamped', params: { ceiling: -99, mix: 5 } },
      ],
      favorites: ['delay:u_1', 'delay:u_1', 'unknown:x', 'no-separator', 'limiter:u_5'],
    }
    const parsed = parseStoredEffectPresets(JSON.stringify(valid))
    expect(parsed.presets).toEqual([
      { id: 'u_1', type: 'delay', name: 'Echo', params: { delayTime: 0.3, feedback: 0.4, mix: 0.5 } },
      { id: 'u_5', type: 'limiter', name: 'Clamped', params: { ceiling: -36, mix: 1 } },
    ])
    expect(parsed.favorites).toEqual(['delay:u_1', 'limiter:u_5'])
    expect(Object.keys(EFFECT_PRESETS).length).toBeGreaterThanOrEqual(16)
  })
})
