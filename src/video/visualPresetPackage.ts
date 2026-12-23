// R2-D：视频效果参数预设包（滤镜/完整调色/转场/蒙版）本地 JSON 导入导出
import {
  normalizeVisualFilters,
  normalizeVisualMask,
  normalizeVisualTransition,
  type VisualFilters,
  type VisualMask,
  type VisualTransition,
} from './editingModel'
import {
  isDefaultColorGrading,
  normalizeColorGrading,
  type ColorGrading,
} from './colorGrading'

export interface VisualEffectPreset {
  name: string
  filters?: Partial<VisualFilters>
  colorGrading?: ColorGrading
  transition?: VisualTransition
  mask?: VisualMask
  extraMasks?: VisualMask[]
}

export interface VisualEffectPresetPackage {
  kind: 'mondo.video-effect-presets'
  version: 1
  presets: VisualEffectPreset[]
}

function normalizePreset(raw: unknown, index: number): VisualEffectPreset | null {
  if (!raw || typeof raw !== 'object') return null
  const rec = raw as Record<string, unknown>
  const name =
    typeof rec['name'] === 'string' && rec['name'].trim()
      ? rec['name'].trim().slice(0, 80)
      : `预设 ${index + 1}`
  const preset: VisualEffectPreset = { name }
  if (rec['filters']) preset.filters = normalizeVisualFilters(rec['filters'])
  if (rec['colorGrading']) {
    const grading = normalizeColorGrading(rec['colorGrading'])
    if (!isDefaultColorGrading(grading)) preset.colorGrading = grading
  }
  if (rec['transition']) {
    const transition = normalizeVisualTransition(rec['transition'])
    if (transition) preset.transition = transition
  }
  if (rec['mask']) {
    const mask = normalizeVisualMask(rec['mask'])
    if (mask) preset.mask = mask
  }
  if (Array.isArray(rec['extraMasks'])) {
    const extra = rec['extraMasks']
      .map((item) => normalizeVisualMask(item))
      .filter((item): item is VisualMask => Boolean(item))
      .slice(0, 8)
    if (extra.length > 0) preset.extraMasks = extra
  }
  return preset
}

export function serializeVisualEffectPresetPackage(
  presets: readonly VisualEffectPreset[],
): string {
  const normalized = presets
    .map((preset, index) => normalizePreset(preset, index))
    .filter((preset): preset is VisualEffectPreset => Boolean(preset))
    .slice(0, 64)
  const pkg: VisualEffectPresetPackage = {
    kind: 'mondo.video-effect-presets',
    version: 1,
    presets: normalized,
  }
  return `${JSON.stringify(pkg, null, 2)}\n`
}

export function parseVisualEffectPresetPackage(
  content: string,
): { ok: boolean; presets: VisualEffectPreset[]; error?: string } {
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>
    if (parsed['kind'] !== 'mondo.video-effect-presets' || parsed['version'] !== 1) {
      return { ok: false, presets: [], error: '不是有效的视频效果预设包（kind/version 不匹配）' }
    }
    const rawList = Array.isArray(parsed['presets']) ? parsed['presets'] : []
    const presets = rawList
      .map((item, index) => normalizePreset(item, index))
      .filter((preset): preset is VisualEffectPreset => Boolean(preset))
      .slice(0, 64)
    if (presets.length === 0) {
      return { ok: false, presets: [], error: '预设包中没有可用预设' }
    }
    return { ok: true, presets }
  } catch (err) {
    return {
      ok: false,
      presets: [],
      error: `解析视频效果预设包失败：${err instanceof Error ? err.message : String(err)}`,
    }
  }
}
