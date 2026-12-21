// R0-BA 用户自定义效果预设与收藏：应用级 localStorage 持久化（不写入工程 schema）。

import { create } from 'zustand'
import { normalizeEffectParams, type EffectParams, type EffectType } from '../audio/effects'
import { EFFECT_PRESETS, type EffectPreset } from '../audio/effects/presets'

export const USER_EFFECT_PRESETS_STORAGE_KEY = 'mondo.effectPresets.v1'
export const USER_EFFECT_PRESETS_VERSION = 1
export const EFFECT_PRESET_LIBRARY_KIND = 'mondo.effect-presets'
export const MAX_USER_EFFECT_PRESETS = 64
export const MAX_FAVORITE_PRESETS = 64
export const MAX_PRESET_NAME_LENGTH = 32

export interface UserEffectPreset extends EffectPreset {
  type: EffectType
}

interface PersistedEffectPresets {
  presets: UserEffectPreset[]
  favorites: string[]
}

const EFFECT_TYPES = new Set<string>(Object.keys(EFFECT_PRESETS))

function sanitizeParams(type: EffectType, params: unknown): EffectParams | null {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return null
  const raw: EffectParams = {}
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null
    raw[key] = value
  }
  const normalized = normalizeEffectParams(type, raw)
  for (const value of Object.values(normalized)) {
    if (!Number.isFinite(value)) return null
  }
  return normalized
}

function sanitizeUserPreset(value: unknown): UserEffectPreset | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const entry = value as Record<string, unknown>
  if (typeof entry.type !== 'string' || !EFFECT_TYPES.has(entry.type)) return null
  if (typeof entry.id !== 'string' || entry.id.trim().length === 0) return null
  if (typeof entry.name !== 'string') return null
  const name = entry.name.trim().slice(0, MAX_PRESET_NAME_LENGTH)
  if (!name) return null
  const params = sanitizeParams(entry.type as EffectType, entry.params)
  if (!params) return null
  return { id: entry.id.trim().slice(0, 80), type: entry.type as EffectType, name, params }
}

function isValidFavoriteKey(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const separator = value.indexOf(':')
  if (separator <= 0 || separator >= value.length - 1) return false
  const type = value.slice(0, separator)
  if (!EFFECT_TYPES.has(type)) return false
  return value.slice(separator + 1).trim().length > 0
}

/** 解析持久化 JSON（损坏/版本不符视为空库；逐项校验并去重/截断上限）。 */
export function parseStoredEffectPresets(raw: string | null): PersistedEffectPresets {
  if (!raw) return { presets: [], favorites: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    /* 损坏的 JSON 视为空预设库 */
    return { presets: [], favorites: [] }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { presets: [], favorites: [] }
  }
  const record = parsed as { version?: unknown; presets?: unknown; favorites?: unknown }
  if (record.version !== USER_EFFECT_PRESETS_VERSION) return { presets: [], favorites: [] }
  const presets: UserEffectPreset[] = []
  const seenIds = new Set<string>()
  if (Array.isArray(record.presets)) {
    for (const entry of record.presets) {
      const preset = sanitizeUserPreset(entry)
      if (!preset || seenIds.has(preset.id)) continue
      seenIds.add(preset.id)
      presets.push(preset)
    }
  }
  const favorites: string[] = []
  const seenFavorites = new Set<string>()
  if (Array.isArray(record.favorites)) {
    for (const key of record.favorites) {
      if (!isValidFavoriteKey(key) || seenFavorites.has(key)) continue
      seenFavorites.add(key)
      favorites.push(key)
    }
  }
  return {
    presets: presets.slice(-MAX_USER_EFFECT_PRESETS),
    favorites: favorites.slice(-MAX_FAVORITE_PRESETS),
  }
}

function loadEffectPresetState(): PersistedEffectPresets {
  try {
    if (typeof localStorage === 'undefined') return { presets: [], favorites: [] }
    return parseStoredEffectPresets(localStorage.getItem(USER_EFFECT_PRESETS_STORAGE_KEY))
  } catch (err) {
    console.warn('[mondo] failed to restore user effect presets', err)
    return { presets: [], favorites: [] }
  }
}

function persistEffectPresetState(presets: UserEffectPreset[], favorites: string[]): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(
      USER_EFFECT_PRESETS_STORAGE_KEY,
      JSON.stringify({ version: USER_EFFECT_PRESETS_VERSION, presets, favorites }),
    )
  } catch (err) {
    console.warn('[mondo] failed to persist user effect presets', err)
  }
}

export function favoriteKeyOf(type: EffectType, presetId: string): string {
  return `${type}:${presetId}`
}

/** 导出为可分享/备份的预设库 JSON（含版本、kind、用户预设与收藏键）。 */
export function serializeEffectPresetLibrary(
  presets: UserEffectPreset[],
  favorites: string[],
): string {
  return JSON.stringify(
    {
      version: USER_EFFECT_PRESETS_VERSION,
      kind: EFFECT_PRESET_LIBRARY_KIND,
      presets,
      favorites,
    },
    null,
    2,
  )
}

/** 解析导入的预设库 JSON；kind/version 不符或 JSON 损坏返回 null。 */
export function parseEffectPresetLibrary(raw: string): PersistedEffectPresets | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    /* 损坏 JSON 视为无效预设库文件 */
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const record = parsed as { version?: unknown; kind?: unknown }
  if (
    record.version !== USER_EFFECT_PRESETS_VERSION ||
    record.kind !== EFFECT_PRESET_LIBRARY_KIND
  ) {
    return null
  }
  return parseStoredEffectPresets(raw)
}

export const INVALID_EFFECT_PRESET_LIBRARY_ERROR =
  '不是有效的预设库 JSON 文件（需要 mondo.effect-presets v1）'

/** 解析导入文件并给出预览计数（不落盘、不改动当前预设库）。 */
export function previewEffectPresetLibrary(
  raw: string,
): { ok: true; presetCount: number; favoriteCount: number } | { ok: false; error: string } {
  const parsed = parseEffectPresetLibrary(raw)
  if (!parsed) return { ok: false, error: INVALID_EFFECT_PRESET_LIBRARY_ERROR }
  return {
    ok: true,
    presetCount: parsed.presets.length,
    favoriteCount: parsed.favorites.length,
  }
}

export interface EffectPresetImportResult {
  ok: boolean
  error?: string
  added: number
  updated: number
  skipped: number
  favoritesAdded: number
}

export interface EffectPresetState {
  presets: UserEffectPreset[]
  favorites: string[]
  saveUserPreset: (type: EffectType, name: string, params: EffectParams) => string | null
  deleteUserPreset: (id: string) => void
  toggleFavorite: (type: EffectType, presetId: string) => void
  isFavorite: (type: EffectType, presetId: string) => boolean
  exportLibraryJson: () => string
  importLibrary: (raw: string, mode?: 'merge' | 'replace') => EffectPresetImportResult
}

let presetSeq = 0

const initial = loadEffectPresetState()

export const useEffectPresetStore = create<EffectPresetState>((set, get) => ({
  presets: initial.presets,
  favorites: initial.favorites,

  saveUserPreset: (type, name, params) => {
    const trimmed = name.trim().slice(0, MAX_PRESET_NAME_LENGTH)
    if (!trimmed) return null
    const normalized = sanitizeParams(type, params)
    if (!normalized) return null
    const current = get().presets
    const existing = current.find((p) => p.type === type && p.name === trimmed)
    let next: UserEffectPreset[]
    let id: string
    if (existing) {
      id = existing.id
      next = current.map((p) => (p.id === id ? { ...p, params: normalized } : p))
    } else {
      if (current.length >= MAX_USER_EFFECT_PRESETS) return null
      do {
        presetSeq += 1
        id = `u_${Date.now().toString(36)}_${presetSeq}`
      } while (current.some((p) => p.id === id))
      next = [...current, { id, type, name: trimmed, params: normalized }]
    }
    const favorites = get().favorites
    set({ presets: next })
    persistEffectPresetState(next, favorites)
    return id
  },

  deleteUserPreset: (id) => {
    const current = get().presets
    const next = current.filter((p) => p.id !== id)
    if (next.length === current.length) return
    const favorites = get().favorites.filter((key) => key.split(':')[1] !== id)
    set({ presets: next, favorites })
    persistEffectPresetState(next, favorites)
  },

  toggleFavorite: (type, presetId) => {
    const key = favoriteKeyOf(type, presetId)
    const current = get().favorites
    const exists = current.includes(key)
    if (!exists && current.length >= MAX_FAVORITE_PRESETS) return
    const favorites = exists ? current.filter((k) => k !== key) : [...current, key]
    set({ favorites })
    persistEffectPresetState(get().presets, favorites)
  },

  isFavorite: (type, presetId) => get().favorites.includes(favoriteKeyOf(type, presetId)),

  exportLibraryJson: () => serializeEffectPresetLibrary(get().presets, get().favorites),

  importLibrary: (raw, mode = 'merge') => {
    const parsed = parseEffectPresetLibrary(raw)
    if (!parsed) {
      return {
        ok: false,
        error: INVALID_EFFECT_PRESET_LIBRARY_ERROR,
        added: 0,
        updated: 0,
        skipped: 0,
        favoritesAdded: 0,
      }
    }
    if (mode === 'replace') {
      const presets = parsed.presets.slice(-MAX_USER_EFFECT_PRESETS)
      const favorites = parsed.favorites.slice(-MAX_FAVORITE_PRESETS)
      set({ presets, favorites })
      persistEffectPresetState(presets, favorites)
      return {
        ok: true,
        added: presets.length,
        updated: 0,
        skipped: parsed.presets.length - presets.length,
        favoritesAdded: favorites.length,
      }
    }
    let next = [...get().presets]
    let added = 0
    let updated = 0
    let skipped = 0
    for (const incoming of parsed.presets) {
      const byId = next.findIndex((p) => p.id === incoming.id && p.type === incoming.type)
      const byName = next.findIndex((p) => p.type === incoming.type && p.name === incoming.name)
      const index = byId >= 0 ? byId : byName
      if (index >= 0) {
        next = next.map((p, i) => (i === index ? { ...incoming, id: p.id } : p))
        updated += 1
      } else if (next.length < MAX_USER_EFFECT_PRESETS) {
        next.push({ ...incoming })
        added += 1
      } else {
        skipped += 1
      }
    }
    const favorites = [...get().favorites]
    let favoritesAdded = 0
    for (const key of parsed.favorites) {
      if (!favorites.includes(key) && favorites.length < MAX_FAVORITE_PRESETS) {
        favorites.push(key)
        favoritesAdded += 1
      }
    }
    set({ presets: next, favorites })
    persistEffectPresetState(next, favorites)
    return { ok: true, added, updated, skipped, favoritesAdded }
  },
}))
