// R2-D1：完整调色（RGB/亮度曲线、三向色轮、HSL、3D LUT）纯函数
// 预览与离线导出共用 Canvas2D 像素路径；不依赖 GPU/网络。

export interface CurvePoint {
  x: number
  y: number
}

export type ColorCurveChannel = 'master' | 'red' | 'green' | 'blue'

export interface ColorWheelValue {
  x: number
  y: number
  luminance: number
}

export interface ColorGrading {
  curves: Record<ColorCurveChannel, CurvePoint[]>
  wheels: {
    shadows: ColorWheelValue
    midtones: ColorWheelValue
    highlights: ColorWheelValue
  }
  hsl: {
    hue: number
    saturation: number
    lightness: number
  }
  lutId?: string
  lutStrength: number
}

export interface ColorLut3D {
  id: string
  name: string
  size: number
  /** RGBA? 仅 RGB 浮点，顺序 b outer/g/r inner（.cube 标准：red fastest） */
  data: number[]
}

export interface LutParseResult {
  ok: boolean
  lut?: Omit<ColorLut3D, 'id'>
  error?: string
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function defaultCurve(): CurvePoint[] {
  return [
    { x: 0, y: 0 },
    { x: 0.25, y: 0.25 },
    { x: 0.5, y: 0.5 },
    { x: 0.75, y: 0.75 },
    { x: 1, y: 1 },
  ]
}

export function createDefaultColorGrading(): ColorGrading {
  return {
    curves: {
      master: defaultCurve(),
      red: defaultCurve(),
      green: defaultCurve(),
      blue: defaultCurve(),
    },
    wheels: {
      shadows: { x: 0, y: 0, luminance: 0 },
      midtones: { x: 0, y: 0, luminance: 0 },
      highlights: { x: 0, y: 0, luminance: 0 },
    },
    hsl: { hue: 0, saturation: 0, lightness: 0 },
    lutStrength: 1,
  }
}

function normalizeCurve(raw: unknown): CurvePoint[] {
  if (!Array.isArray(raw)) return defaultCurve()
  const points: CurvePoint[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const x = Number(rec.x)
    const y = Number(rec.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    points.push({ x: round4(clamp(x, 0, 1)), y: round4(clamp(y, 0, 1)) })
  }
  points.sort((a, b) => a.x - b.x || a.y - b.y)
  const dedup: CurvePoint[] = []
  for (const point of points) {
    const last = dedup[dedup.length - 1]
    if (last && Math.abs(last.x - point.x) < 0.0005) last.y = point.y
    else dedup.push(point)
  }
  if (dedup.length < 2) return defaultCurve()
  if (dedup[0]!.x > 0.0005) dedup.unshift({ x: 0, y: dedup[0]!.y })
  else dedup[0] = { x: 0, y: dedup[0]!.y }
  const last = dedup[dedup.length - 1]!
  if (last.x < 0.9995) dedup.push({ x: 1, y: last.y })
  else dedup[dedup.length - 1] = { x: 1, y: last.y }
  return dedup.slice(0, 12)
}

function normalizeWheel(raw: unknown): ColorWheelValue {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    x: round4(clamp(Number(rec.x) || 0, -1, 1)),
    y: round4(clamp(Number(rec.y) || 0, -1, 1)),
    luminance: round4(clamp(Number(rec.luminance) || 0, -1, 1)),
  }
}

export function normalizeColorGrading(raw: unknown): ColorGrading {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const curvesRaw =
    rec.curves && typeof rec.curves === 'object'
      ? (rec.curves as Record<string, unknown>)
      : {}
  const wheelsRaw =
    rec.wheels && typeof rec.wheels === 'object'
      ? (rec.wheels as Record<string, unknown>)
      : {}
  const hslRaw =
    rec.hsl && typeof rec.hsl === 'object' ? (rec.hsl as Record<string, unknown>) : {}
  const lutId = typeof rec.lutId === 'string' && rec.lutId.trim() ? rec.lutId.trim().slice(0, 120) : undefined
  return {
    curves: {
      master: normalizeCurve(curvesRaw.master),
      red: normalizeCurve(curvesRaw.red),
      green: normalizeCurve(curvesRaw.green),
      blue: normalizeCurve(curvesRaw.blue),
    },
    wheels: {
      shadows: normalizeWheel(wheelsRaw.shadows),
      midtones: normalizeWheel(wheelsRaw.midtones),
      highlights: normalizeWheel(wheelsRaw.highlights),
    },
    hsl: {
      hue: round4(clamp(Number(hslRaw.hue) || 0, -180, 180)),
      saturation: round4(clamp(Number(hslRaw.saturation) || 0, -1, 1)),
      lightness: round4(clamp(Number(hslRaw.lightness) || 0, -1, 1)),
    },
    ...(lutId ? { lutId } : {}),
    lutStrength: round4(clamp(Number(rec.lutStrength ?? 1), 0, 1)),
  }
}

export function isDefaultColorGrading(grading: ColorGrading | undefined): boolean {
  if (!grading) return true
  const normalized = normalizeColorGrading(grading)
  const def = createDefaultColorGrading()
  return JSON.stringify(normalized) === JSON.stringify(def)
}

function evaluateCurveSorted(points: readonly CurvePoint[], value: number): number {
  const x = clamp(value, 0, 1)
  if (points.length === 0) return x
  if (x <= points[0]!.x) return clamp(points[0]!.y, 0, 1)
  const last = points[points.length - 1]!
  if (x >= last.x) return clamp(last.y, 0, 1)
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!
    const b = points[i + 1]!
    if (x >= a.x && x <= b.x) {
      const span = b.x - a.x
      if (span <= 1e-9) return clamp(b.y, 0, 1)
      const t = (x - a.x) / span
      return clamp(a.y + (b.y - a.y) * t, 0, 1)
    }
  }
  return x
}

export function evaluateCurve(points: readonly CurvePoint[], value: number): number {
  const sorted = [...points].sort((a, b) => a.x - b.x)
  return evaluateCurveSorted(sorted, value)
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (Math.abs(max - min) < 1e-9) return [0, 0, l]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h: number
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6
  else if (max === g) h = ((b - r) / d + 2) / 6
  else h = ((r - g) / d + 4) / 6
  return [h, s, l]
}

function hue2rgb(p: number, q: number, tInput: number): number {
  let t = tInput
  if (t < 0) t += 1
  if (t > 1) t -= 1
  if (t < 1 / 6) return p + (q - p) * 6 * t
  if (t < 1 / 2) return q
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6
  return p
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (Math.abs(s) < 1e-9) return [l, l, l]
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [hue2rgb(p, q, h + 1 / 3), hue2rgb(p, q, h), hue2rgb(p, q, h - 1 / 3)]
}

export function normalizeColorLuts(raw: unknown): ColorLut3D[] {
  if (!Array.isArray(raw)) return []
  const out: ColorLut3D[] = []
  const seen = new Set<string>()
  for (let index = 0; index < raw.length; index += 1) {
    const item = raw[index]
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const id = typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim().slice(0, 80) : `lut_${index + 1}`
    if (seen.has(id)) continue
    const size = Math.round(Number(rec.size))
    if (!(size >= 2 && size <= 33)) continue
    const dataRaw = Array.isArray(rec.data) ? rec.data : []
    const needed = size * size * size * 3
    if (dataRaw.length < needed) continue
    const data: number[] = []
    for (let i = 0; i < needed; i += 1) {
      const value = Number(dataRaw[i])
      data.push(Number.isFinite(value) ? clamp(value, 0, 1) : 0)
    }
    seen.add(id)
    const name =
      typeof rec.name === 'string' && rec.name.trim()
        ? rec.name.trim().slice(0, 120)
        : id
    out.push({ id, name, size, data })
    if (out.length >= 32) break
  }
  return out
}

export function parseCubeLut(content: string, fileName = 'lut.cube'): LutParseResult {
  if (typeof content !== 'string' || !content.trim()) {
    return { ok: false, error: 'LUT 文件为空' }
  }
  const lines = content.replace(/^\uFEFF/, '').split(/\r?\n/)
  let size = 0
  let title = ''
  const floats: number[] = []
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    if (/^TITLE\s+/i.test(line)) {
      title = line.replace(/^TITLE\s+/i, '').replace(/^"|"$/g, '').trim()
      continue
    }
    if (/^LUT_3D_SIZE\s+/i.test(line)) {
      size = Math.round(Number(line.replace(/^LUT_3D_SIZE\s+/i, '').trim()))
      continue
    }
    if (/^(LUT_1D_SIZE|DOMAIN_MIN|DOMAIN_MAX|LUT_3D_INPUT_RANGE)/i.test(line)) continue
    const parts = line.split(/\s+/)
    if (parts.length < 3) continue
    const r = Number(parts[0])
    const g = Number(parts[1])
    const b = Number(parts[2])
    if (![r, g, b].every(Number.isFinite)) {
      return { ok: false, error: `LUT 数据行无效：${line.slice(0, 40)}` }
    }
    floats.push(r, g, b)
  }
  if (!(size >= 2 && size <= 33)) {
    return { ok: false, error: '仅支持 LUT_3D_SIZE 2..33 的 3D .cube LUT' }
  }
  const needed = size * size * size * 3
  if (floats.length < needed) {
    return { ok: false, error: `LUT 数据不足：需要 ${size ** 3} 个颜色行，实际 ${Math.floor(floats.length / 3)}` }
  }
  const data = floats.slice(0, needed).map((value) => round4(clamp(value, 0, 1)))
  const baseName = fileName.replace(/^.*[\\/]/, '').replace(/\.cube$/i, '').trim()
  return {
    ok: true,
    lut: {
      name: title || baseName || '自定义 LUT',
      size,
      data,
    },
  }
}

function lookupLut(lut: ColorLut3D, r: number, g: number, b: number): [number, number, number] {
  const size = lut.size
  const max = size - 1
  const fr = clamp(r, 0, 1) * max
  const fg = clamp(g, 0, 1) * max
  const fb = clamp(b, 0, 1) * max
  const r0 = Math.floor(fr)
  const g0 = Math.floor(fg)
  const b0 = Math.floor(fb)
  const r1 = Math.min(max, r0 + 1)
  const g1 = Math.min(max, g0 + 1)
  const b1 = Math.min(max, b0 + 1)
  const tr = fr - r0
  const tg = fg - g0
  const tb = fb - b0
  const sample = (ri: number, gi: number, bi: number, channel: number): number =>
    lut.data[((bi * size + gi) * size + ri) * 3 + channel] ?? 0
  const out: [number, number, number] = [0, 0, 0]
  for (let channel = 0; channel < 3; channel += 1) {
    const c000 = sample(r0, g0, b0, channel)
    const c100 = sample(r1, g0, b0, channel)
    const c010 = sample(r0, g1, b0, channel)
    const c110 = sample(r1, g1, b0, channel)
    const c001 = sample(r0, g0, b1, channel)
    const c101 = sample(r1, g0, b1, channel)
    const c011 = sample(r0, g1, b1, channel)
    const c111 = sample(r1, g1, b1, channel)
    const c00 = c000 + (c100 - c000) * tr
    const c10 = c010 + (c110 - c010) * tr
    const c01 = c001 + (c101 - c001) * tr
    const c11 = c011 + (c111 - c011) * tr
    const c0 = c00 + (c10 - c00) * tg
    const c1 = c01 + (c11 - c01) * tg
    out[channel] = c0 + (c1 - c0) * tb
  }
  return out
}

function applyColorGradingNormalized(
  rInput: number,
  gInput: number,
  bInput: number,
  grading: ColorGrading,
  lut?: ColorLut3D | null,
): [number, number, number] {
  let r = clamp(rInput, 0, 1)
  let g = clamp(gInput, 0, 1)
  let b = clamp(bInput, 0, 1)
  // HSL
  if (
    Math.abs(grading.hsl.hue) > 1e-6 ||
    Math.abs(grading.hsl.saturation) > 1e-6 ||
    Math.abs(grading.hsl.lightness) > 1e-6
  ) {
    let [h, s, l] = rgbToHsl(r, g, b)
    h = (h + grading.hsl.hue / 360 + 1) % 1
    s = clamp(s * (1 + grading.hsl.saturation), 0, 1)
    l = clamp(l + grading.hsl.lightness * 0.5, 0, 1)
    ;[r, g, b] = hslToRgb(h, s, l)
  }
  // RGB/亮度曲线（按通道分别求值，master 最后叠加）
  r = evaluateCurveSorted(grading.curves.red, r)
  g = evaluateCurveSorted(grading.curves.green, g)
  b = evaluateCurveSorted(grading.curves.blue, b)
  r = evaluateCurveSorted(grading.curves.master, r)
  g = evaluateCurveSorted(grading.curves.master, g)
  b = evaluateCurveSorted(grading.curves.master, b)
  // 三向色轮
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const shadowW = clamp(1 - lum * 2, 0, 1)
  const highlightW = clamp(lum * 2 - 1, 0, 1)
  const midW = Math.max(0, 1 - shadowW - highlightW)
  const applyWheel = (wheel: ColorWheelValue, weight: number): void => {
    if (weight <= 1e-6) return
    const w = weight * 0.18
    r += wheel.x * w - wheel.y * w * 0.35
    g += wheel.y * w
    b -= wheel.x * w + wheel.y * w * 0.35
    const lift = wheel.luminance * weight * 0.22
    r += lift
    g += lift
    b += lift
  }
  applyWheel(grading.wheels.shadows, shadowW)
  applyWheel(grading.wheels.midtones, midW)
  applyWheel(grading.wheels.highlights, highlightW)
  r = clamp(r, 0, 1)
  g = clamp(g, 0, 1)
  b = clamp(b, 0, 1)
  // 3D LUT
  if (lut && grading.lutStrength > 1e-6) {
    const [lr, lg, lb] = lookupLut(lut, r, g, b)
    const t = clamp(grading.lutStrength, 0, 1)
    r = r + (lr - r) * t
    g = g + (lg - g) * t
    b = b + (lb - b) * t
  }
  return [clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1)]
}

export function applyColorGradingToRgb(
  rInput: number,
  gInput: number,
  bInput: number,
  gradingInput: unknown,
  luts?: ReadonlyArray<ColorLut3D>,
): [number, number, number] {
  const normalized = normalizeColorGrading(gradingInput)
  const lut = normalized.lutId ? luts?.find((item) => item.id === normalized.lutId) : undefined
  return applyColorGradingNormalized(rInput, gInput, bInput, normalized, lut)
}

export function applyColorGradingToImageData(
  imageData: { data: Uint8ClampedArray | number[] },
  grading: unknown,
  luts?: ReadonlyArray<ColorLut3D>,
): void {
  const normalized = normalizeColorGrading(grading)
  if (isDefaultColorGrading(normalized)) return
  const lut = normalized.lutId
    ? luts?.find((item) => item.id === normalized.lutId)
    : undefined
  const data = imageData.data
  for (let i = 0; i + 3 < data.length; i += 4) {
    const [r, g, b] = applyColorGradingNormalized(
      (data[i] ?? 0) / 255,
      (data[i + 1] ?? 0) / 255,
      (data[i + 2] ?? 0) / 255,
      normalized,
      lut,
    )
    data[i] = Math.round(r * 255)
    data[i + 1] = Math.round(g * 255)
    data[i + 2] = Math.round(b * 255)
  }
}

export function withCurvePoint(
  gradingInput: unknown,
  channel: ColorCurveChannel,
  index: number,
  yValue: number,
): ColorGrading {
  const grading = normalizeColorGrading(gradingInput)
  const points = grading.curves[channel].map((point, i) =>
    i === index ? { ...point, y: round4(clamp(yValue, 0, 1)) } : { ...point },
  )
  return normalizeColorGrading({
    ...grading,
    curves: { ...grading.curves, [channel]: points },
  })
}
