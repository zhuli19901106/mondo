// R2-C1：文本/字幕模型、样式归一化与预设（离线传统核心；不依赖 AI/网络）
export type TextAlign = 'left' | 'center' | 'right'
export type TextVerticalAlign = 'top' | 'middle' | 'bottom'

export interface TextStyle {
  fontFamily: string
  fontSize: number
  fontWeight: 'normal' | 'bold'
  italic: boolean
  color: string
  backgroundColor: string
  backgroundOpacity: number
  outlineColor: string
  outlineWidth: number
  shadow: boolean
  shadowColor: string
  shadowBlur: number
  align: TextAlign
  verticalAlign: TextVerticalAlign
  lineHeight: number
  letterSpacing: number
  padding: number
  /** 文本框宽度占画布宽度比例 0.05..1 */
  boxWidth: number
  /** 安全区边距占画布宽/高比例 0..0.25 */
  safeMargin: number
}

export interface TextAnimation {
  preset: TextAnimationPreset
  durationSec: number
}

export interface TextClipData {
  content: string
  style: TextStyle
  role: 'text' | 'subtitle'
  /** R2-C1：文本入场动画预设（离线，不依赖服务） */
  animation: TextAnimation
  /** R2-C5：手动双语译文（附加显示/导出；不依赖翻译服务） */
  translation: string
  showTranslation: boolean
  /** R2-D4：字幕关键词高亮规则（逗号/换行分隔）与高亮颜色 */
  keywords: string
  keywordColor: string
}

export type TextAnimationPreset = 'none' | 'fade-in' | 'slide-up' | 'pop-in' | 'typewriter'

export const TEXT_ANIMATION_PRESETS: ReadonlyArray<{
  id: TextAnimationPreset
  label: string
}> = [
  { id: 'none', label: '无动画' },
  { id: 'fade-in', label: '淡入' },
  { id: 'slide-up', label: '上滑淡入' },
  { id: 'pop-in', label: '弹性放大' },
  { id: 'typewriter', label: '打字机' },
]

export const DEFAULT_TEXT_ANIMATION: TextAnimation = {
  preset: 'none',
  durationSec: 0.5,
}

export function normalizeTextAnimation(raw: unknown): TextAnimation {
  const record = asRecord(raw)
  const preset: TextAnimationPreset =
    record.preset === 'fade-in' ||
    record.preset === 'slide-up' ||
    record.preset === 'pop-in' ||
    record.preset === 'typewriter'
      ? record.preset
      : 'none'
  const duration = finite(record.durationSec) ?? DEFAULT_TEXT_ANIMATION.durationSec
  return {
    preset,
    durationSec: Math.round(clamp(duration, 0.1, 10) * 1000) / 1000,
  }
}

export interface TextAnimationFrame {
  alpha: number
  scale: number
  offsetYRatio: number
  /** typewriter 可见字符数；非打字机为 null（完整显示） */
  visibleChars: number | null
}

export function resolveTextAnimationFrame(
  rawAnimation: unknown,
  localTimeSec: number,
  content: string,
): TextAnimationFrame {
  const animation = normalizeTextAnimation(rawAnimation)
  if (animation.preset === 'none') {
    return { alpha: 1, scale: 1, offsetYRatio: 0, visibleChars: null }
  }
  const rawProgress = animation.durationSec > 0 ? localTimeSec / animation.durationSec : 1
  const progress = Math.max(0, Math.min(1, rawProgress))
  const eased = 1 - Math.pow(1 - progress, 3)
  const chars = Array.from(content)
  switch (animation.preset) {
    case 'fade-in':
      return { alpha: eased, scale: 1, offsetYRatio: 0, visibleChars: null }
    case 'slide-up':
      return { alpha: eased, scale: 1, offsetYRatio: (1 - eased) * 0.08, visibleChars: null }
    case 'pop-in':
      return {
        alpha: Math.min(1, progress * 2),
        scale: 0.72 + eased * 0.28,
        offsetYRatio: 0,
        visibleChars: null,
      }
    case 'typewriter':
      return {
        alpha: 1,
        scale: 1,
        offsetYRatio: 0,
        visibleChars: Math.floor(chars.length * progress),
      }
    default:
      return { alpha: 1, scale: 1, offsetYRatio: 0, visibleChars: null }
  }
}

export const DEFAULT_TEXT_STYLE: TextStyle = {
  fontFamily: 'Microsoft YaHei, Segoe UI, sans-serif',
  fontSize: 48,
  fontWeight: 'bold',
  italic: false,
  color: '#ffffff',
  backgroundColor: '#000000',
  backgroundOpacity: 0.65,
  outlineColor: '#000000',
  outlineWidth: 0,
  shadow: true,
  shadowColor: '#000000',
  shadowBlur: 4,
  align: 'center',
  verticalAlign: 'bottom',
  lineHeight: 1.3,
  letterSpacing: 0,
  padding: 12,
  boxWidth: 0.86,
  safeMargin: 0.06,
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

const HEX_COLOR_RE = /^#([0-9a-fA-F]{6})$/

export function normalizeTextColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : fallback
}

export function normalizeTextStyle(raw: unknown): TextStyle {
  const record = asRecord(raw)
  const fontFamily =
    typeof record.fontFamily === 'string' && record.fontFamily.trim()
      ? record.fontFamily.trim().slice(0, 120)
      : DEFAULT_TEXT_STYLE.fontFamily
  const fontSizeRaw = finite(record.fontSize)
  const fontSize = fontSizeRaw === undefined ? DEFAULT_TEXT_STYLE.fontSize : clamp(fontSizeRaw, 6, 400)
  const fontWeight = record.fontWeight === 'normal' ? 'normal' : 'bold'
  const color = normalizeTextColor(record.color, DEFAULT_TEXT_STYLE.color)
  const backgroundColor = normalizeTextColor(record.backgroundColor, DEFAULT_TEXT_STYLE.backgroundColor)
  const backgroundOpacityRaw = finite(record.backgroundOpacity)
  const outlineColor = normalizeTextColor(record.outlineColor, DEFAULT_TEXT_STYLE.outlineColor)
  const outlineWidthRaw = finite(record.outlineWidth)
  const shadowColor = normalizeTextColor(record.shadowColor, DEFAULT_TEXT_STYLE.shadowColor)
  const shadowBlurRaw = finite(record.shadowBlur)
  const align =
    record.align === 'left' || record.align === 'right' || record.align === 'center'
      ? record.align
      : DEFAULT_TEXT_STYLE.align
  const verticalAlign =
    record.verticalAlign === 'top' ||
    record.verticalAlign === 'middle' ||
    record.verticalAlign === 'bottom'
      ? record.verticalAlign
      : DEFAULT_TEXT_STYLE.verticalAlign
  const lineHeightRaw = finite(record.lineHeight)
  const letterSpacingRaw = finite(record.letterSpacing)
  const paddingRaw = finite(record.padding)
  const boxWidthRaw = finite(record.boxWidth)
  const safeMarginRaw = finite(record.safeMargin)
  return {
    fontFamily,
    fontSize: Math.round(fontSize * 100) / 100,
    fontWeight,
    italic: record.italic === true,
    color,
    backgroundColor,
    backgroundOpacity: Math.max(
      0,
      Math.min(1, backgroundOpacityRaw ?? DEFAULT_TEXT_STYLE.backgroundOpacity),
    ),
    outlineColor,
    outlineWidth: Math.max(0, Math.min(24, outlineWidthRaw ?? DEFAULT_TEXT_STYLE.outlineWidth)),
    shadow: typeof record.shadow === 'boolean' ? record.shadow : DEFAULT_TEXT_STYLE.shadow,
    shadowColor,
    shadowBlur: Math.max(0, Math.min(64, shadowBlurRaw ?? DEFAULT_TEXT_STYLE.shadowBlur)),
    align,
    verticalAlign,
    lineHeight: Math.max(0.8, Math.min(3, lineHeightRaw ?? DEFAULT_TEXT_STYLE.lineHeight)),
    letterSpacing: Math.max(-5, Math.min(40, letterSpacingRaw ?? DEFAULT_TEXT_STYLE.letterSpacing)),
    padding: Math.max(0, Math.min(120, paddingRaw ?? DEFAULT_TEXT_STYLE.padding)),
    boxWidth: Math.max(0.05, Math.min(1, boxWidthRaw ?? DEFAULT_TEXT_STYLE.boxWidth)),
    safeMargin: Math.max(0, Math.min(0.25, safeMarginRaw ?? DEFAULT_TEXT_STYLE.safeMargin)),
  }
}

export function normalizeTextClipData(raw: unknown): TextClipData {
  const record = asRecord(raw)
  const content =
    typeof record.content === 'string' ? record.content.replace(/\r\n?/g, '\n').slice(0, 20000) : ''
  const translation =
    typeof record['translation'] === 'string'
      ? record['translation'].replace(/\r\n?/g, '\n').slice(0, 20000)
      : ''
  return {
    content,
    style: normalizeTextStyle(record.style),
    role: record.role === 'text' ? 'text' : 'subtitle',
    animation: normalizeTextAnimation(record['animation']),
    translation,
    showTranslation: record['showTranslation'] === true,
    keywords:
      typeof record['keywords'] === 'string'
        ? record['keywords'].slice(0, 400)
        : Array.isArray(record['keywords'])
          ? (record['keywords'] as unknown[])
              .filter((item): item is string => typeof item === 'string')
              .join(',')
              .slice(0, 400)
          : '',
    keywordColor: normalizeTextColor(record['keywordColor'], '#ffe45c'),
  }
}

export function createDefaultTextClipData(
  content = '',
  overrides?: {
    style?: Partial<TextStyle>
    role?: 'text' | 'subtitle'
    animation?: Partial<TextAnimation>
    translation?: string
    showTranslation?: boolean
    keywords?: string
    keywordColor?: string
  },
): TextClipData {
  return {
    content: content.replace(/\r\n?/g, '\n').slice(0, 20000),
    style: normalizeTextStyle({ ...DEFAULT_TEXT_STYLE, ...(overrides?.style ?? {}) }),
    role: overrides?.role === 'text' ? 'text' : 'subtitle',
    animation: normalizeTextAnimation({
      ...DEFAULT_TEXT_ANIMATION,
      ...(overrides?.animation ?? {}),
    }),
    translation: (overrides?.translation ?? '').replace(/\r\n?/g, '\n').slice(0, 20000),
    showTranslation: overrides?.showTranslation === true,
    keywords: (overrides?.keywords ?? '').slice(0, 400),
    keywordColor: normalizeTextColor(overrides?.keywordColor, '#ffe45c'),
  }
}

export interface TextStylePreset {
  id: string
  label: string
  style: Partial<TextStyle>
}

export const TEXT_STYLE_PRESETS: readonly TextStylePreset[] = [
  {
    id: 'subtitle-default',
    label: '默认字幕（白字黑底）',
    style: {
      fontFamily: 'Microsoft YaHei, Segoe UI, sans-serif',
      fontSize: 48,
      fontWeight: 'bold',
      italic: false,
      color: '#ffffff',
      backgroundColor: '#000000',
      backgroundOpacity: 0.65,
      outlineColor: '#000000',
      outlineWidth: 0,
      shadow: true,
      shadowColor: '#000000',
      shadowBlur: 4,
      align: 'center',
      verticalAlign: 'bottom',
      lineHeight: 1.3,
      letterSpacing: 0,
      padding: 12,
      boxWidth: 0.86,
      safeMargin: 0.06,
    },
  },
  {
    id: 'subtitle-bold-outline',
    label: '粗描边（无底）',
    style: {
      fontSize: 54,
      fontWeight: 'bold',
      color: '#ffffff',
      backgroundOpacity: 0,
      outlineColor: '#000000',
      outlineWidth: 4,
      shadow: true,
      shadowBlur: 6,
    },
  },
  {
    id: 'subtitle-yellow',
    label: '黄色强调',
    style: {
      fontSize: 52,
      fontWeight: 'bold',
      color: '#ffe45c',
      backgroundOpacity: 0.75,
      backgroundColor: '#1b1b1b',
      outlineWidth: 0,
    },
  },
  {
    id: 'text-title',
    label: '大标题（顶部）',
    style: {
      fontSize: 96,
      fontWeight: 'bold',
      color: '#ffffff',
      backgroundOpacity: 0.25,
      align: 'center',
      verticalAlign: 'top',
      padding: 20,
      safeMargin: 0.08,
      lineHeight: 1.15,
    },
  },
  {
    id: 'text-left-note',
    label: '左下说明',
    style: {
      fontSize: 36,
      fontWeight: 'normal',
      color: '#f2f2f2',
      backgroundOpacity: 0.5,
      align: 'left',
      verticalAlign: 'bottom',
      boxWidth: 0.6,
    },
  },
]

export interface TextStyleTemplate {
  name: string
  style: Partial<TextStyle>
  animation?: Partial<TextAnimation>
  keywords?: string
  keywordColor?: string
}

export interface TextStyleTemplatePackage {
  kind: 'mondo.subtitle-style-templates'
  version: 1
  templates: TextStyleTemplate[]
}

export function serializeTextStyleTemplatePackage(templates: readonly TextStyleTemplate[]): string {
  const normalized = templates
    .map((template) => ({
      name: template.name.trim().slice(0, 80) || '字幕样式',
      style: normalizeTextStyle(template.style),
      ...(template.animation ? { animation: normalizeTextAnimation(template.animation) } : {}),
      ...(template.keywords ? { keywords: template.keywords.slice(0, 400) } : {}),
      ...(template.keywordColor
        ? { keywordColor: normalizeTextColor(template.keywordColor, '#ffe45c') }
        : {}),
    }))
    .slice(0, 64)
  const pkg: TextStyleTemplatePackage = {
    kind: 'mondo.subtitle-style-templates',
    version: 1,
    templates: normalized,
  }
  return `${JSON.stringify(pkg, null, 2)}\n`
}

export function parseTextStyleTemplatePackage(
  content: string,
): { ok: boolean; templates: TextStyleTemplate[]; error?: string } {
  try {
    const parsed = JSON.parse(content) as Record<string, unknown>
    if (parsed['kind'] !== 'mondo.subtitle-style-templates' || parsed['version'] !== 1) {
      return { ok: false, templates: [], error: '不是有效的字幕样式模板包（kind/version 不匹配）' }
    }
    const rawList = Array.isArray(parsed['templates']) ? parsed['templates'] : []
    const templates: TextStyleTemplate[] = []
    for (const raw of rawList) {
      if (!raw || typeof raw !== 'object') continue
      const rec = raw as Record<string, unknown>
      const name =
        typeof rec['name'] === 'string' && rec['name'].trim()
          ? rec['name'].trim().slice(0, 80)
          : '导入样式'
      const style = normalizeTextStyle(rec['style'])
      const animation = rec['animation'] ? normalizeTextAnimation(rec['animation']) : undefined
      const template: TextStyleTemplate = {
        name,
        style,
        ...(animation ? { animation } : {}),
        ...(typeof rec['keywords'] === 'string' ? { keywords: rec['keywords'].slice(0, 400) } : {}),
        ...(typeof rec['keywordColor'] === 'string'
          ? { keywordColor: normalizeTextColor(rec['keywordColor'], '#ffe45c') }
          : {}),
      }
      templates.push(template)
      if (templates.length >= 64) break
    }
    if (templates.length === 0) {
      return { ok: false, templates: [], error: '模板包中没有可用字幕样式' }
    }
    return { ok: true, templates }
  } catch (err) {
    return {
      ok: false,
      templates: [],
      error: `解析字幕样式模板包失败：${err instanceof Error ? err.message : String(err)}`,
    }
  }
}

export function applyTextStylePreset(current: unknown, presetId: string): TextStyle {
  const base = normalizeTextStyle(current)
  const preset = TEXT_STYLE_PRESETS.find((item) => item.id === presetId)
  if (!preset) return base
  return normalizeTextStyle({ ...base, ...preset.style })
}

export function getTextStylePreset(presetId: string): TextStylePreset | undefined {
  return TEXT_STYLE_PRESETS.find((item) => item.id === presetId)
}
