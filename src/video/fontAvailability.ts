// R2-C1：字体可用性启发式检测（仅用于 UI 回退提示；渲染仍由浏览器/系统字体回退）
const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'emoji',
  'math',
  'fangsong',
])

export function primaryFontFamily(fontFamily: string): string {
  const first = fontFamily.split(',')[0] ?? ''
  return first.trim().replace(/^['"]|['"]$/g, '').trim()
}

/**
 * 用同一测试字符串在 “目标字体+generic” 与 “generic” 下的宽度差判断字体是否可能可用。
 * 浏览器未安装字体时会回退到 generic，因此不会产生宽度差；错误概率低，仅作提示不阻断渲染。
 */
export function isFontLikelyAvailable(
  fontFamily: string,
  options: { measure?: (font: string, sample: string) => number } = {},
): boolean {
  const primary = primaryFontFamily(fontFamily)
  if (!primary) return true
  if (GENERIC_FAMILIES.has(primary.toLowerCase())) return true
  const sample = 'mmmmmmmmmmlli0123456789WQ@#'
  const measure =
    options.measure ??
    ((font: string, text: string): number => {
      if (typeof document === 'undefined') return 1
      try {
        const canvas = document.createElement('canvas')
        const ctx = canvas.getContext('2d')
        if (!ctx) return 1
        ctx.font = font
        return ctx.measureText(text).width
      } catch {
        return 1
      }
    })
  try {
    const quoted = primary.includes(' ') ? `"${primary}"` : primary
    for (const generic of ['monospace', 'serif', 'sans-serif']) {
      const withTarget = measure(`72px ${quoted}, ${generic}`, sample)
      const fallback = measure(`72px ${generic}`, sample)
      if (Math.abs(withTarget - fallback) > 0.5) return true
    }
    return false
  } catch {
    return true
  }
}
