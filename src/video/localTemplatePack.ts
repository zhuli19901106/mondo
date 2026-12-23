// R2-D：本地模板包（合并字幕样式模板 + 视频效果预设，JSON 导入导出与本地库持久化）
import {
  parseTextStyleTemplatePackage,
  serializeTextStyleTemplatePackage,
  type TextStyleTemplate,
} from './textModel'
import {
  parseVisualEffectPresetPackage,
  serializeVisualEffectPresetPackage,
  type VisualEffectPreset,
} from './visualPresetPackage'

export interface LocalTemplateLibrary {
  subtitleTemplates: TextStyleTemplate[]
  effectPresets: VisualEffectPreset[]
}

export interface LocalTemplatePack extends LocalTemplateLibrary {
  kind: 'mondo.local-template-pack'
  version: 1
  name: string
}

export const LOCAL_TEMPLATE_STORAGE_KEY = 'mondo.localTemplateLibrary.v1'

function normalizeSubtitleTemplates(raw: readonly TextStyleTemplate[]): TextStyleTemplate[] {
  if (raw.length === 0) return []
  const parsed = parseTextStyleTemplatePackage(
    serializeTextStyleTemplatePackage(raw.slice(0, 64)),
  )
  return parsed.ok ? parsed.templates : []
}

function normalizeEffectPresets(raw: readonly VisualEffectPreset[]): VisualEffectPreset[] {
  if (raw.length === 0) return []
  const parsed = parseVisualEffectPresetPackage(
    serializeVisualEffectPresetPackage(raw.slice(0, 64)),
  )
  return parsed.ok ? parsed.presets : []
}

export function serializeLocalTemplatePack(
  input: {
    name?: string
    subtitleTemplates?: readonly TextStyleTemplate[]
    effectPresets?: readonly VisualEffectPreset[]
  },
): string {
  const pack: LocalTemplatePack = {
    kind: 'mondo.local-template-pack',
    version: 1,
    name: (input.name ?? '').trim().slice(0, 80) || '本地模板包',
    subtitleTemplates: normalizeSubtitleTemplates(input.subtitleTemplates ?? []),
    effectPresets: normalizeEffectPresets(input.effectPresets ?? []),
  }
  return `${JSON.stringify(pack, null, 2)}\n`
}

export function parseLocalTemplatePack(
  content: string,
): { ok: boolean; pack?: LocalTemplatePack; error?: string } {
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>
    if (parsed['kind'] !== 'mondo.local-template-pack' || parsed['version'] !== 1) {
      return { ok: false, error: '不是有效的本地模板包（kind/version 不匹配）' }
    }
    const rawSubtitles = Array.isArray(parsed['subtitleTemplates'])
      ? (parsed['subtitleTemplates'] as TextStyleTemplate[])
      : []
    const rawEffects = Array.isArray(parsed['effectPresets'])
      ? (parsed['effectPresets'] as VisualEffectPreset[])
      : []
    const subtitleTemplates = normalizeSubtitleTemplates(rawSubtitles)
    const effectPresets = normalizeEffectPresets(rawEffects)
    if (subtitleTemplates.length === 0 && effectPresets.length === 0) {
      return { ok: false, error: '模板包中没有可用字幕样式或效果预设' }
    }
    const name =
      typeof parsed['name'] === 'string' && parsed['name'].trim()
        ? parsed['name'].trim().slice(0, 80)
        : '本地模板包'
    return {
      ok: true,
      pack: {
        kind: 'mondo.local-template-pack',
        version: 1,
        name,
        subtitleTemplates,
        effectPresets,
      },
    }
  } catch (err) {
    return {
      ok: false,
      error: `解析本地模板包失败：${err instanceof Error ? err.message : String(err)}`,
    }
  }
}

export function emptyTemplateLibrary(): LocalTemplateLibrary {
  return { subtitleTemplates: [], effectPresets: [] }
}

export function loadTemplateLibrary(storage?: Pick<Storage, 'getItem'> | null): LocalTemplateLibrary {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
  if (!store) return emptyTemplateLibrary()
  try {
    const raw = store.getItem(LOCAL_TEMPLATE_STORAGE_KEY)
    if (!raw) return emptyTemplateLibrary()
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return {
      subtitleTemplates: normalizeSubtitleTemplates(
        Array.isArray(parsed['subtitleTemplates'])
          ? (parsed['subtitleTemplates'] as TextStyleTemplate[])
          : [],
      ),
      effectPresets: normalizeEffectPresets(
        Array.isArray(parsed['effectPresets'])
          ? (parsed['effectPresets'] as VisualEffectPreset[])
          : [],
      ),
    }
  } catch {
    return emptyTemplateLibrary()
  }
}

export function saveTemplateLibrary(
  library: LocalTemplateLibrary,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
  if (!store) return
  const normalized: LocalTemplateLibrary = {
    subtitleTemplates: normalizeSubtitleTemplates(library.subtitleTemplates.slice(0, 64)),
    effectPresets: normalizeEffectPresets(library.effectPresets.slice(0, 64)),
  }
  try {
    store.setItem(LOCAL_TEMPLATE_STORAGE_KEY, JSON.stringify(normalized))
  } catch {
    // 本地存储不可用时不阻断当前会话内模板操作
  }
}

export function addSubtitleTemplateToLibrary(
  library: LocalTemplateLibrary,
  template: TextStyleTemplate,
): LocalTemplateLibrary {
  const normalized = normalizeSubtitleTemplates([template])
  const next = normalized[0]
  if (!next) return library
  const exists = library.subtitleTemplates.some(
    (item) => item.name === next.name && JSON.stringify(item) === JSON.stringify(next),
  )
  if (exists) return library
  return {
    ...library,
    subtitleTemplates: [...library.subtitleTemplates, next].slice(-64),
  }
}

export function addEffectPresetToLibrary(
  library: LocalTemplateLibrary,
  preset: VisualEffectPreset,
): LocalTemplateLibrary {
  const normalized = normalizeEffectPresets([preset])
  const next = normalized[0]
  if (!next) return library
  const exists = library.effectPresets.some(
    (item) => item.name === next.name && JSON.stringify(item) === JSON.stringify(next),
  )
  if (exists) return library
  return {
    ...library,
    effectPresets: [...library.effectPresets, next].slice(-64),
  }
}

export function mergeTemplateLibraries(
  base: LocalTemplateLibrary,
  incoming: LocalTemplateLibrary,
): LocalTemplateLibrary {
  let next = base
  for (const template of incoming.subtitleTemplates) {
    next = addSubtitleTemplateToLibrary(next, template)
  }
  for (const preset of incoming.effectPresets) {
    next = addEffectPresetToLibrary(next, preset)
  }
  return next
}
