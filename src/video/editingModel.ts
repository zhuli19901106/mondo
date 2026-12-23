// R2-B：视觉剪辑扩展模型（schema v13）：混合模式/滤镜/转场/蒙版/色度键/关键帧/闪避参数
// 全部纯函数/可序列化；缺省值不写入 v12 兼容对象，避免污染旧数据。

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'darken' | 'lighten' | 'add'
export const BLEND_MODES: readonly BlendMode[] = [
  'normal',
  'multiply',
  'screen',
  'darken',
  'lighten',
  'add',
]
export function isBlendMode(value: unknown): value is BlendMode {
  return typeof value === 'string' && (BLEND_MODES as readonly string[]).includes(value)
}

export interface VisualFilters {
  brightness: number
  contrast: number
  saturation: number
  temperature: number
  tint: number
  blur: number
  vignette: number
  grain: number
}

export const VISUAL_FILTER_KEYS: readonly (keyof VisualFilters)[] = [
  'brightness',
  'contrast',
  'saturation',
  'temperature',
  'tint',
  'blur',
  'vignette',
  'grain',
]

export function createDefaultVisualFilters(): VisualFilters {
  return {
    brightness: 0,
    contrast: 0,
    saturation: 0,
    temperature: 0,
    tint: 0,
    blur: 0,
    vignette: 0,
    grain: 0,
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
function round(value: number, digits = 4): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}
function asRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
}

export function normalizeVisualFilters(raw: unknown): VisualFilters {
  const r = asRecord(raw)
  const unit = (key: keyof VisualFilters): number => {
    const v = finite(r[key])
    return v === undefined ? 0 : round(clamp(v, -1, 1), 4)
  }
  const blurV = finite(r.blur)
  const vignette = finite(r.vignette)
  const grain = finite(r.grain)
  return {
    brightness: unit('brightness'),
    contrast: unit('contrast'),
    saturation: unit('saturation'),
    temperature: unit('temperature'),
    tint: unit('tint'),
    blur: blurV === undefined ? 0 : round(clamp(blurV, 0, 50), 3),
    vignette: vignette === undefined ? 0 : round(clamp(vignette, 0, 1), 4),
    grain: grain === undefined ? 0 : round(clamp(grain, 0, 1), 4),
  }
}

export function isDefaultVisualFilters(filters: VisualFilters): boolean {
  return VISUAL_FILTER_KEYS.every((key) => Math.abs(filters[key]) < 1e-9)
}

export interface VisualFilterPreset {
  id: string
  label: string
  filters: Partial<VisualFilters>
}

export const VISUAL_FILTER_PRESETS: readonly VisualFilterPreset[] = [
  { id: 'neutral', label: '重置', filters: {} },
  { id: 'vivid', label: '鲜明', filters: { brightness: 0.04, contrast: 0.16, saturation: 0.25 } },
  { id: 'warm', label: '暖色', filters: { temperature: 0.35, saturation: 0.08 } },
  { id: 'cool', label: '冷色', filters: { temperature: -0.35, tint: 0.05 } },
  { id: 'cinematic', label: '电影感', filters: { contrast: 0.18, saturation: -0.18, temperature: 0.08, vignette: 0.35 } },
  { id: 'soft', label: '柔焦', filters: { brightness: 0.08, contrast: -0.08, blur: 2.5, grain: 0.08 } },
  { id: 'mono', label: '黑白', filters: { saturation: -1, contrast: 0.12 } },
]

export function applyVisualFilterPreset(presetId: string): VisualFilters {
  const preset = VISUAL_FILTER_PRESETS.find((item) => item.id === presetId)
  if (!preset) return createDefaultVisualFilters()
  return normalizeVisualFilters(preset.filters)
}

export type TransitionType = 'dissolve' | 'wipe' | 'zoom' | 'slide' | 'rotate'
export const TRANSITION_TYPES: readonly TransitionType[] = [
  'dissolve',
  'wipe',
  'zoom',
  'slide',
  'rotate',
]
export type TransitionDirection = 'left' | 'right' | 'up' | 'down'
export type TransitionPlacement = 'in' | 'out'
export type TransitionEasing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut'

export interface VisualTransition {
  type: TransitionType
  placement: TransitionPlacement
  durationSec: number
  direction: TransitionDirection
  easing: TransitionEasing
}

export function normalizeVisualTransition(raw: unknown): VisualTransition | undefined {
  const r = asRecord(raw)
  const type = (TRANSITION_TYPES as readonly string[]).includes(String(r.type))
    ? (r.type as TransitionType)
    : 'dissolve'
  const placement: TransitionPlacement = r.placement === 'out' ? 'out' : 'in'
  const duration = finite(r.durationSec)
  if (duration === undefined || duration <= 0) return undefined
  const direction: TransitionDirection =
    r.direction === 'right' || r.direction === 'up' || r.direction === 'down'
      ? r.direction
      : 'left'
  const easing: TransitionEasing =
    r.easing === 'easeIn' || r.easing === 'easeOut' || r.easing === 'easeInOut'
      ? r.easing
      : 'linear'
  return {
    type,
    placement,
    durationSec: round(clamp(duration, 0.05, 10), 3),
    direction,
    easing,
  }
}

export interface TransitionPreset {
  id: string
  label: string
  transition: VisualTransition
}

export const TRANSITION_PRESETS: readonly TransitionPreset[] = [
  {
    id: 'fade-in',
    label: '淡入 0.6s',
    transition: { type: 'dissolve', placement: 'in', durationSec: 0.6, direction: 'left', easing: 'easeOut' },
  },
  {
    id: 'fade-out',
    label: '淡出 0.6s',
    transition: { type: 'dissolve', placement: 'out', durationSec: 0.6, direction: 'left', easing: 'easeIn' },
  },
  {
    id: 'wipe-left',
    label: '左擦除 0.8s',
    transition: { type: 'wipe', placement: 'in', durationSec: 0.8, direction: 'left', easing: 'easeInOut' },
  },
  {
    id: 'slide-up',
    label: '上滑入 0.6s',
    transition: { type: 'slide', placement: 'in', durationSec: 0.6, direction: 'up', easing: 'easeOut' },
  },
  {
    id: 'zoom-in',
    label: '放大进入 0.5s',
    transition: { type: 'zoom', placement: 'in', durationSec: 0.5, direction: 'left', easing: 'easeOut' },
  },
  {
    id: 'spin-in',
    label: '旋转进入 0.7s',
    transition: { type: 'rotate', placement: 'in', durationSec: 0.7, direction: 'left', easing: 'easeOut' },
  },
]

export type MaskShape = 'rect' | 'ellipse' | 'line' | 'pen'
export const MASK_SHAPES: readonly MaskShape[] = ['rect', 'ellipse', 'line', 'pen']
export interface MaskPoint {
  x: number
  y: number
}
export type MaskCombineMode = 'add' | 'subtract' | 'intersect'
export interface MaskPathKeyframe {
  timeSec: number
  points: MaskPoint[]
}
export interface VisualMask {
  shape: MaskShape
  x: number
  y: number
  width: number
  height: number
  rotation: number
  feather: number
  expansion: number
  invert: boolean
  points?: MaskPoint[]
  /** 多个蒙版组合时的叠加方式（第一个蒙版忽略） */
  combine?: MaskCombineMode
  /** 钢笔路径关键帧（局部时间秒；线性插值点坐标） */
  pathKeyframes?: MaskPathKeyframe[]
}

export function normalizeVisualMask(raw: unknown): VisualMask | undefined {
  const r = asRecord(raw)
  if (!r || typeof r !== 'object' || Array.isArray(raw)) return undefined
  if (!(MASK_SHAPES as readonly string[]).includes(String(r.shape))) return undefined
  const shape = r.shape as MaskShape
  const num = (key: string, fallback: number): number => finite(r[key]) ?? fallback
  const pointsRaw = Array.isArray(r.points) ? r.points : []
  const points = pointsRaw
    .map((p) => {
      const pr = asRecord(p)
      return { x: round(clamp(finite(pr.x) ?? 0, 0, 1), 4), y: round(clamp(finite(pr.y) ?? 0, 0, 1), 4) }
    })
    .slice(0, 64)
  const mask: VisualMask = {
    shape,
    x: round(clamp(num('x', 0), -1, 2), 4),
    y: round(clamp(num('y', 0), -1, 2), 4),
    width: round(clamp(num('width', 1), 0.01, 2), 4),
    height: round(clamp(num('height', 1), 0.01, 2), 4),
    rotation: round(clamp(num('rotation', 0), -3600, 3600), 3),
    feather: round(clamp(num('feather', 0), 0, 1), 4),
    expansion: round(clamp(num('expansion', 0), -0.5, 0.5), 4),
    invert: r.invert === true,
  }
  if (shape === 'pen' && points.length >= 3) mask.points = points
  const combine = r['combine']
  if (combine === 'subtract' || combine === 'intersect' || combine === 'add') {
    mask.combine = combine
  }
  const keyframesRaw = Array.isArray(r['pathKeyframes']) ? r['pathKeyframes'] : []
  const pathKeyframes: MaskPathKeyframe[] = []
  for (const rawKeyframe of keyframesRaw) {
    const kf = asRecord(rawKeyframe)
    const timeSec = finite(kf['timeSec'])
    const rawPoints = Array.isArray(kf['points']) ? kf['points'] : []
    const kfPoints = rawPoints
      .map((p) => {
        const pr = asRecord(p)
        return {
          x: round(clamp(finite(pr.x) ?? 0, 0, 1), 4),
          y: round(clamp(finite(pr.y) ?? 0, 0, 1), 4),
        }
      })
      .slice(0, 64)
    if (timeSec === undefined || kfPoints.length < 3) continue
    pathKeyframes.push({ timeSec: round(clamp(timeSec, 0, 3600), 3), points: kfPoints })
    if (pathKeyframes.length >= 64) break
  }
  if (pathKeyframes.length > 0) {
    pathKeyframes.sort((a, b) => a.timeSec - b.timeSec)
    const dedup: MaskPathKeyframe[] = []
    for (const kf of pathKeyframes) {
      const last = dedup[dedup.length - 1]
      if (last && Math.abs(last.timeSec - kf.timeSec) < 0.0005) dedup[dedup.length - 1] = kf
      else dedup.push(kf)
    }
    mask.pathKeyframes = dedup
    if (!mask.points) mask.points = dedup[0]!.points.map((p) => ({ ...p }))
  }
  return mask
}

export interface VisualChromaKey {
  enabled: boolean
  color: string
  similarity: number
  smoothness: number
  spill: number
}

export function normalizeVisualChromaKey(raw: unknown): VisualChromaKey | undefined {
  const r = asRecord(raw)
  if (!r || typeof r !== 'object' || Array.isArray(raw)) return undefined
  const color =
    typeof r.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.color.trim())
      ? r.color.trim().toLowerCase()
      : '#00ff00'
  return {
    enabled: r.enabled === true,
    color,
    similarity: round(clamp(finite(r.similarity) ?? 0.35, 0, 1), 4),
    smoothness: round(clamp(finite(r.smoothness) ?? 0.15, 0, 1), 4),
    spill: round(clamp(finite(r.spill) ?? 0.25, 0, 1), 4),
  }
}

export interface VisualAudioDucking {
  enabled: boolean
  amountDb: number
  attackSec: number
  releaseSec: number
}
export function normalizeVisualAudioDucking(raw: unknown): VisualAudioDucking | undefined {
  const r = asRecord(raw)
  if (!r || typeof r !== 'object' || Array.isArray(raw)) return undefined
  return {
    enabled: r.enabled === true,
    amountDb: round(clamp(finite(r.amountDb) ?? -12, -48, 0), 2),
    attackSec: round(clamp(finite(r.attackSec) ?? 0.08, 0, 2), 3),
    releaseSec: round(clamp(finite(r.releaseSec) ?? 0.25, 0, 5), 3),
  }
}

export type KeyframeInterpolation =
  | 'linear'
  | 'hold'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'bezier'
export const KEYFRAME_INTERPOLATIONS: readonly KeyframeInterpolation[] = [
  'linear',
  'hold',
  'easeIn',
  'easeOut',
  'easeInOut',
  'bezier',
]

export type BezierHandle = [number, number, number, number]

export interface Keyframe {
  id?: string
  timeSec: number
  value: number
  interpolation: KeyframeInterpolation
  bezier?: BezierHandle
}

export interface AnimationTrack {
  property: string
  keyframes: Keyframe[]
}

export const ANIMATABLE_PROPERTIES: readonly string[] = [
  'transform.x',
  'transform.y',
  'transform.scale',
  'transform.scaleX',
  'transform.scaleY',
  'transform.rotation',
  'transform.anchorX',
  'transform.anchorY',
  'transform.opacity',
  'audio.gain',
  'audio.fadeIn',
  'audio.fadeOut',
  'filters.brightness',
  'filters.contrast',
  'filters.saturation',
  'filters.temperature',
  'filters.tint',
  'filters.blur',
  'filters.vignette',
  'filters.grain',
  'mask.x',
  'mask.y',
  'mask.width',
  'mask.height',
  'mask.rotation',
  'mask.feather',
  'mask.expansion',
]

export function isAnimatableProperty(property: string): boolean {
  return ANIMATABLE_PROPERTIES.includes(property)
}

export const SPEED_CURVE_MIN = 0.25
export const SPEED_CURVE_MAX = 4

/** 归一化曲线速度关键帧（timeSec 为片段内局部秒；value 钳制到 0.25..4；按时间升序去重） */
export function normalizeSpeedCurve(raw: unknown): Keyframe[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const cleaned = raw
    .map(normalizeKeyframe)
    .filter((k): k is Keyframe => Boolean(k))
    .map((k) => ({
      ...k,
      value: round(Math.max(SPEED_CURVE_MIN, Math.min(SPEED_CURVE_MAX, k.value)), 4),
    }))
    .sort((a, b) => a.timeSec - b.timeSec || (a.id ?? '').localeCompare(b.id ?? ''))
  if (cleaned.length === 0) return undefined
  const out: Keyframe[] = []
  for (const kf of cleaned) {
    const last = out[out.length - 1]
    if (last && Math.abs(last.timeSec - kf.timeSec) < 1e-6) out[out.length - 1] = kf
    else out.push(kf)
  }
  return out.length > 0 ? out : undefined
}

export function normalizeKeyframe(raw: unknown): Keyframe | undefined {
  const r = asRecord(raw)
  const time = finite(r.timeSec)
  const value = finite(r.value)
  if (time === undefined || value === undefined) return undefined
  const interpolation = (KEYFRAME_INTERPOLATIONS as readonly string[]).includes(
    String(r.interpolation),
  )
    ? (r.interpolation as KeyframeInterpolation)
    : 'linear'
  const keyframe: Keyframe = {
    timeSec: round(Math.max(0, time), 4),
    value: round(value, 4),
    interpolation,
  }
  if (typeof r.id === 'string' && r.id.trim()) keyframe.id = r.id.trim()
  const bez = r.bezier
  if (Array.isArray(bez) && bez.length === 4 && bez.every((v) => typeof v === 'number' && Number.isFinite(v))) {
    keyframe.bezier = [
      round(clamp(bez[0] as number, 0, 1), 4),
      round(clamp(bez[1] as number, -2, 3), 4),
      round(clamp(bez[2] as number, 0, 1), 4),
      round(clamp(bez[3] as number, -2, 3), 4),
    ]
  }
  return keyframe
}

export function normalizeAnimationTrack(raw: unknown): AnimationTrack | undefined {
  const r = asRecord(raw)
  const property = typeof r.property === 'string' ? r.property.trim() : ''
  if (!isAnimatableProperty(property)) return undefined
  const rawKfs = Array.isArray(r.keyframes) ? r.keyframes : []
  const keyframes = rawKfs
    .map(normalizeKeyframe)
    .filter((k): k is Keyframe => Boolean(k))
    .sort((a, b) => a.timeSec - b.timeSec || (a.id ?? '').localeCompare(b.id ?? ''))
  if (keyframes.length === 0) return undefined
  return { property, keyframes }
}

export function normalizeAnimations(raw: unknown): AnimationTrack[] | undefined {
  const list = Array.isArray(raw) ? raw : []
  const byProperty = new Map<string, AnimationTrack>()
  for (const item of list) {
    const track = normalizeAnimationTrack(item)
    if (!track) continue
    const existing = byProperty.get(track.property)
    if (!existing) byProperty.set(track.property, track)
    else {
      const merged = [...existing.keyframes, ...track.keyframes].sort(
        (a, b) => a.timeSec - b.timeSec || (a.id ?? '').localeCompare(b.id ?? ''),
      )
      byProperty.set(track.property, { property: track.property, keyframes: merged })
    }
  }
  const out = [...byProperty.values()]
  return out.length > 0 ? out : undefined
}

const COLOR_RE = /^#([0-9a-fA-F]{6})$/
export function parseHexColor(color: string | undefined): { r: number; g: number; b: number } | null {
  if (typeof color !== 'string') return null
  const m = COLOR_RE.exec(color.trim())
  if (!m) return null
  const value = Number.parseInt(m[1]!, 16)
  return {
    r: ((value >> 16) & 255) / 255,
    g: ((value >> 8) & 255) / 255,
    b: (value & 255) / 255,
  }
}

export function canvasBlendMode(mode: BlendMode | undefined): GlobalCompositeOperation {
  switch (mode) {
    case 'multiply':
      return 'multiply'
    case 'screen':
      return 'screen'
    case 'darken':
      return 'darken'
    case 'lighten':
      return 'lighten'
    case 'add':
      return 'lighter'
    default:
      return 'source-over'
  }
}

/** Canvas2D ctx.filter 字符串（CPU 回退基础；色温/色调/暗角/噪点在绘制叠加中处理） */
export function buildCanvasFilterString(filters: VisualFilters | undefined): string {
  if (!filters) return 'none'
  const parts: string[] = []
  if (Math.abs(filters.brightness) > 1e-6) {
    parts.push(`brightness(${clamp(1 + filters.brightness, 0.1, 2.5).toFixed(3)})`)
  }
  if (Math.abs(filters.contrast) > 1e-6) {
    parts.push(`contrast(${clamp(1 + filters.contrast, 0.1, 2.5).toFixed(3)})`)
  }
  if (Math.abs(filters.saturation) > 1e-6) {
    parts.push(`saturate(${clamp(1 + filters.saturation, 0, 3).toFixed(3)})`)
  }
  if (filters.blur > 0.01) parts.push(`blur(${filters.blur.toFixed(2)}px)`)
  if (filters.temperature > 0.01) parts.push(`sepia(${(filters.temperature * 0.25).toFixed(3)})`)
  if (filters.tint > 0.01) parts.push(`hue-rotate(${Math.round(filters.tint * 20)}deg)`)
  return parts.length > 0 ? parts.join(' ') : 'none'
}
