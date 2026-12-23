// R2-A：Canvas2D 合成器（WebGL2 不可用时的兼容回退，也用于离线/测试验证统一几何）。
// 与 evaluate.ts 共用 computeLayerGeometry/sourceUvAt 同一矩阵：裁剪 + 翻转 + fit/scale + 旋转/锚点 + 不透明度 + 背景 + 层级。

import type { CanvasSettings } from './model'
import {
  evaluateVisualLayersAt,
  type LayerGeometry,
  type VisualEvaluationProject,
  type VisualLayerSpec,
} from './evaluate'
import {
  buildCanvasFilterString,
  canvasBlendMode,
  parseHexColor,
  type VisualFilters,
  type VisualMask,
} from './editingModel'
import {
  normalizeTextStyle,
  resolveTextAnimationFrame,
  type TextClipData,
  type TextStyle,
} from './textModel'
import {
  applyColorGradingToImageData,
  isDefaultColorGrading,
  type ColorLut3D,
} from './colorGrading'

export interface FrameLayerSource {
  image: CanvasImageSource
  width: number
  height: number
}

export type FrameSourceResolver = (layer: VisualLayerSpec) => FrameLayerSource | null

export interface RenderCanvas2DOptions {
  /** 输出像素尺寸（默认取 context.canvas 宽高；逻辑画布按比例映射） */
  width?: number
  height?: number
  resolveSource: FrameSourceResolver
  /** 是否先清空输出（默认 true，之后填充画布背景色） */
  clear?: boolean
  /** 输出上方额外回调（可选） */
  onLayerDrawn?: (layer: VisualLayerSpec) => void
  /** 运行时媒体不可用（如缺失文件）时视为缺失占位，而非未就绪 */
  isLayerMissing?: (layer: VisualLayerSpec) => boolean
  /** R2-C：是否把文本/字幕烧录到画面（默认 true；false 供 sidecar 导出） */
  burnText?: boolean
  /** R2-D：复合片段内部递归渲染使用透明背景；顶层默认填充工程背景色 */
  background?: 'project' | 'transparent'
  /** R2-D：复合片段嵌套深度保护 */
  depth?: number
  /** R2-D：复合片段内部图层 renderKey 前缀（预览/导出媒体索引与递归绘制共用） */
  renderKeyPrefix?: string
  /** R2-D：当前递归链上的预合成 id（循环引用保护） */
  activePrecomps?: readonly string[]
}

export interface RenderFrameResult {
  layersTotal: number
  layersDrawn: number
  missingLayers: number
  unreadyLayers: number
  canvasWidth: number
  canvasHeight: number
}

type ProjectLike = VisualEvaluationProject

function basicFilterString(filters: VisualFilters | undefined): string {
  if (!filters) return 'none'
  const parts: string[] = []
  const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v))
  if (Math.abs(filters.brightness) > 1e-6) parts.push(`brightness(${clamp(1 + filters.brightness, 0.1, 2.5).toFixed(3)})`)
  if (Math.abs(filters.contrast) > 1e-6) parts.push(`contrast(${clamp(1 + filters.contrast, 0.1, 2.5).toFixed(3)})`)
  if (Math.abs(filters.saturation) > 1e-6) parts.push(`saturate(${clamp(1 + filters.saturation, 0, 3).toFixed(3)})`)
  if (filters.blur > 0.01) parts.push(`blur(${filters.blur.toFixed(2)}px)`)
  return parts.length > 0 ? parts.join(' ') : 'none'
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

function maskAlphaAt(mask: VisualMask, u: number, v: number): number {
  const cx = mask.x + mask.width / 2
  const cy = mask.y + mask.height / 2
  const theta = (mask.rotation * Math.PI) / 180
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  const dxRaw = u - cx
  const dyRaw = v - cy
  const dx = dxRaw * cos + dyRaw * sin
  const dy = -dxRaw * sin + dyRaw * cos
  const halfW = Math.max(0.0001, mask.width / 2 + mask.expansion)
  const halfH = Math.max(0.0001, mask.height / 2 + mask.expansion)
  let signed = 0
  if (mask.shape === 'rect') {
    signed = Math.max(Math.abs(dx) - halfW, Math.abs(dy) - halfH)
  } else if (mask.shape === 'ellipse') {
    const nx = dx / halfW
    const ny = dy / halfH
    signed = (Math.sqrt(nx * nx + ny * ny) - 1) * Math.min(halfW, halfH)
  } else if (mask.shape === 'line') {
    const thickness = Math.max(0.002, halfH * 0.5)
    const clampedX = Math.max(-halfW, Math.min(halfW, dx))
    signed = Math.hypot(dx - clampedX, dy) - thickness
  } else {
    const points = mask.points ?? []
    if (points.length < 3) return mask.invert ? 1 : 0
    let inside = false
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const a = points[i]!
      const b = points[j]!
      if ((a.y > v) !== (b.y > v) && u < ((b.x - a.x) * (v - a.y)) / (b.y - a.y + 1e-12) + a.x) {
        inside = !inside
      }
    }
    return mask.invert ? (inside ? 0 : 1) : inside ? 1 : 0
  }
  let alpha = 0
  if (signed <= 0) {
    alpha = mask.feather > 1e-6 ? Math.min(1, -signed / mask.feather) : 1
  }
  return mask.invert ? 1 - alpha : alpha
}

function effectiveMaskAlpha(layer: VisualLayerSpec, u: number, v: number): number {
  let alpha = layer.mask ? maskAlphaAt(layer.mask, u, v) : 1
  for (const mask of layer.extraMasks ?? []) {
    const next = maskAlphaAt(mask, u, v)
    const combine = mask.combine ?? 'add'
    if (combine === 'subtract') alpha *= 1 - next
    else if (combine === 'intersect') alpha *= next
    else alpha = 1 - (1 - alpha) * (1 - next)
  }
  return alpha
}

function needsCpuProcessing(layer: VisualLayerSpec): boolean {
  if (layer.mask || (layer.extraMasks && layer.extraMasks.length > 0)) return true
  if (layer.chromaKey?.enabled) return true
  if ((layer.filters.vignette ?? 0) > 1e-6) return true
  if ((layer.filters.grain ?? 0) > 1e-6) return true
  return false
}

let scratchCanvas: HTMLCanvasElement | null = null
let scratchCtx: CanvasRenderingContext2D | null = null
let scratchWidth = 0
let scratchHeight = 0

function getScratchCanvas(
  width: number,
  height: number,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null
  if (!scratchCanvas) {
    scratchCanvas = document.createElement('canvas')
    scratchCtx = null
  }
  if (scratchWidth !== width) {
    scratchCanvas.width = width
    scratchWidth = width
    scratchCtx = null
  }
  if (scratchHeight !== height) {
    scratchCanvas.height = height
    scratchHeight = height
    scratchCtx = null
  }
  if (!scratchCtx) {
    scratchCtx = scratchCanvas.getContext('2d', { willReadFrequently: true })
  }
  if (!scratchCtx) return null
  return { canvas: scratchCanvas, ctx: scratchCtx }
}

const precompCanvasPool = new Map<string, HTMLCanvasElement>()
const MAX_PRECOMP_CANVAS_POOL = 6

function getPrecompCanvas(
  key: string,
  width: number,
  height: number,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null
  let canvas = precompCanvasPool.get(key)
  if (canvas) {
    precompCanvasPool.delete(key)
  } else {
    canvas = document.createElement('canvas')
    if (precompCanvasPool.size >= MAX_PRECOMP_CANVAS_POOL) {
      const oldest = precompCanvasPool.keys().next().value as string | undefined
      if (oldest) precompCanvasPool.delete(oldest)
    }
  }
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  precompCanvasPool.set(key, canvas)
  return canvas
}

function processLayerCpu(
  source: FrameLayerSource,
  layer: VisualLayerSpec,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  timeSec: number,
): FrameLayerSource | null {
  const width = Math.max(1, Math.round(cropW))
  const height = Math.max(1, Math.round(cropH))
  const scratch = getScratchCanvas(width, height)
  if (!scratch) return null
  const canvas = scratch.canvas
  const off = scratch.ctx
  off.setTransform(1, 0, 0, 1, 0, 0)
  off.globalAlpha = 1
  off.globalCompositeOperation = 'source-over'
  off.filter = 'none'
  off.clearRect(0, 0, width, height)
  const basic = basicFilterString(layer.filters)
  if (basic !== 'none') off.filter = basic
  off.drawImage(source.image, cropX, cropY, cropW, cropH, 0, 0, width, height)
  off.filter = 'none'
  const image = off.getImageData(0, 0, width, height)
  const data = image.data
  const f = layer.filters
  const key = layer.chromaKey
  const keyRgb = key ? parseHexColor(key.color) : null
  const t = Number.isFinite(timeSec) ? timeSec : 0
  for (let y = 0; y < height; y += 1) {
    const v = (y + 0.5) / height
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      let r = data[i]! / 255
      let g = data[i + 1]! / 255
      let b = data[i + 2]! / 255
      let a = data[i + 3]! / 255
      if (key?.enabled && keyRgb) {
        const dist = Math.sqrt((r - keyRgb.r) ** 2 + (g - keyRgb.g) ** 2 + (b - keyRgb.b) ** 2)
        if (dist <= key.similarity) a = 0
        else if (dist < key.similarity + key.smoothness) {
          const k = (dist - key.similarity) / Math.max(1e-6, key.smoothness)
          a *= k
          const luma = 0.299 * r + 0.587 * g + 0.114 * b
          const spill = key.spill * (1 - k)
          r += (luma - r) * spill
          g += (luma - g) * spill
          b += (luma - b) * spill
        }
      }
      if (f.temperature !== 0) {
        r += f.temperature * 0.12
        b -= f.temperature * 0.12
      }
      if (f.tint !== 0) {
        g += f.tint * 0.08
        r -= f.tint * 0.04
      }
      if (f.vignette > 0) {
        const dx = ((x + 0.5) / width - 0.5) * 2
        const dy = ((y + 0.5) / height - 0.5) * 2
        const factor = 1 - f.vignette * smoothstep(0.35, 1.0, Math.hypot(dx, dy)) * 0.85
        r *= factor
        g *= factor
        b *= factor
      }
      if (f.grain > 0) {
        const n = Math.sin((x * 12.9898 + y * 78.233 + t * 37.719) * 43758.5453)
        const noise = (n - Math.floor(n) - 0.5) * f.grain * 0.22
        r += noise
        g += noise
        b += noise
      }
      if (layer.mask || (layer.extraMasks && layer.extraMasks.length > 0)) {
        a *= effectiveMaskAlpha(layer, (x + 0.5) / width, (y + 0.5) / height)
      }
      data[i] = Math.round(Math.max(0, Math.min(1, r)) * 255)
      data[i + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255)
      data[i + 2] = Math.round(Math.max(0, Math.min(1, b)) * 255)
      data[i + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255)
    }
  }
  off.putImageData(image, 0, 0)
  return { image: canvas, width, height }
}

function clampOpacity(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 1
}

/** 将位于逻辑画布上的图层以 Canvas2D 绘制（源图按裁剪/翻转/矩阵映射到输出像素）。 */
export function drawLayerWithCanvas2D(
  ctx: CanvasRenderingContext2D,
  layer: VisualLayerSpec,
  source: FrameLayerSource,
  outputScaleX: number,
  outputScaleY: number,
  logicalWidth: number,
  logicalHeight: number,
  timeSec = 0,
): void {
  const geo: LayerGeometry = layer.geo!
  const sourceWidth = source.width > 0 ? source.width : geo.sourceWidth
  const sourceHeight = source.height > 0 ? source.height : geo.sourceHeight
  const crop = geo.crop
  let cropX = crop.left * sourceWidth
  let cropY = crop.top * sourceHeight
  let cropW = Math.max(1e-6, sourceWidth * (1 - crop.left - crop.right))
  let cropH = Math.max(1e-6, sourceHeight * (1 - crop.top - crop.bottom))
  let drawSource: FrameLayerSource = source
  if (needsCpuProcessing(layer)) {
    const processed = processLayerCpu(source, layer, cropX, cropY, cropW, cropH, timeSec)
    if (processed) {
      drawSource = processed
      cropX = 0
      cropY = 0
      cropW = processed.width
      cropH = processed.height
    }
  }
  const uOffset = geo.flipX ? 1 : 0
  const uScale = geo.flipX ? -1 : 1
  const vOffset = geo.flipY ? 1 : 0
  const vScale = geo.flipY ? -1 : 1
  const m = geo.matrix
  const m11 = (m.a * uScale) / cropW
  const m12 = (m.b * uScale) / cropW
  const m21 = (m.c * vScale) / cropH
  const m22 = (m.d * vScale) / cropH
  const dx = m.a * uOffset + m.c * vOffset + m.e
  const dy = m.b * uOffset + m.d * vOffset + m.f

  if (layer.transition?.type === 'wipe' && layer.transition.wipeProgress <= 0.0001) return
  ctx.save()
  ctx.setTransform(outputScaleX, 0, 0, outputScaleY, 0, 0)
  // 限制图层只在逻辑画布范围内绘制（素材可超出画布自然裁剪）
  ctx.beginPath()
  ctx.rect(0, 0, logicalWidth, logicalHeight)
  ctx.clip()
  if (layer.transition?.type === 'wipe' && layer.transition.wipeProgress < 0.9999) {
    const progress = Math.max(0, Math.min(1, layer.transition.wipeProgress))
    const direction = layer.transition.direction
    let rx = 0
    let ry = 0
    let rw = logicalWidth
    let rh = logicalHeight
    if (direction === 'right') {
      rw = logicalWidth * progress
      rx = logicalWidth - rw
    } else if (direction === 'up') {
      rh = logicalHeight * progress
    } else if (direction === 'down') {
      rh = logicalHeight * progress
      ry = logicalHeight - rh
    } else {
      rw = logicalWidth * progress
    }
    ctx.beginPath()
    ctx.rect(rx, ry, Math.max(0, rw), Math.max(0, rh))
    ctx.clip()
  }
  ctx.globalAlpha = clampOpacity(geo.opacity)
  if (layer.blendMode && layer.blendMode !== 'normal') {
    ctx.globalCompositeOperation = canvasBlendMode(layer.blendMode)
  }
  if (!needsCpuProcessing(layer) && layer.filters) {
    const filterString = buildCanvasFilterString(layer.filters)
    if (filterString !== 'none') ctx.filter = filterString
  }
  if ('imageSmoothingEnabled' in ctx) ctx.imageSmoothingEnabled = true
  if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high'
  ctx.transform(m11, m12, m21, m22, dx, dy)
  const roundPx = (value: number): number => Math.round(value * 1e6) / 1e6
  ctx.drawImage(
    drawSource.image,
    roundPx(cropX),
    roundPx(cropY),
    roundPx(cropW),
    roundPx(cropH),
    0,
    0,
    roundPx(cropW),
    roundPx(cropH),
  )
  ctx.restore()
}

/**
 * 按统一求值在 Canvas2D 上渲染一帧。
 * 调用方需保证 context.canvas 的 backing 宽高等于输出宽高（options.width/height 或 canvas 设置）。
 */
function measureCanvasText(ctx: CanvasRenderingContext2D, text: string, style: TextStyle): number {
  const spacing = style.letterSpacing * Math.max(0, Array.from(text).length - 1)
  if (typeof ctx.measureText === 'function') {
    try {
      return ctx.measureText(text).width + spacing
    } catch {
      // 某些测试上下文不实现 measureText，退回粗略宽度
    }
  }
  return Array.from(text).length * style.fontSize * 0.6 + spacing
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  content: string,
  maxWidth: number,
  style: TextStyle,
): string[] {
  const lines: string[] = []
  for (const paragraph of content.replace(/\r\n?/g, '\n').split('\n')) {
    if (paragraph.length === 0) {
      lines.push('')
      continue
    }
    let current = ''
    for (const char of Array.from(paragraph)) {
      const candidate = current + char
      if (current && measureCanvasText(ctx, candidate, style) > maxWidth) {
        lines.push(current)
        current = char
      } else {
        current = candidate
      }
    }
    lines.push(current)
  }
  return lines.length > 0 ? lines : ['']
}

/**
 * R2-C1：文本/字幕层绘制（预览/导出共用）。
 * 文本图层虚拟源尺寸=画布尺寸，复用 geo.matrix 的平移/缩放/旋转；不读媒体源。
 */
export function drawTextLayerWithCanvas2D(
  ctx: CanvasRenderingContext2D,
  layer: VisualLayerSpec,
  textData: TextClipData,
  outputScaleX: number,
  outputScaleY: number,
  logicalWidth: number,
  logicalHeight: number,
  localTimeSec = 0,
): void {
  const style = normalizeTextStyle(textData.style)
  const geo = layer.geo
  if (!geo) return
  if (layer.transition?.type === 'wipe' && layer.transition.wipeProgress <= 0.0001) return
  const animationFrame = resolveTextAnimationFrame(
    (textData as { animation?: unknown }).animation,
    localTimeSec,
    textData.content ?? '',
  )
  if (animationFrame.alpha <= 0.0001) return
  const contentChars = Array.from(textData.content ?? '')
  const visibleContent =
    animationFrame.visibleChars === null
      ? textData.content ?? ''
      : contentChars.slice(0, Math.max(0, animationFrame.visibleChars)).join('')
  if (animationFrame.visibleChars !== null && animationFrame.visibleChars <= 0) return
  ctx.save()
  ctx.setTransform(outputScaleX, 0, 0, outputScaleY, 0, 0)
  ctx.beginPath()
  ctx.rect(0, 0, logicalWidth, logicalHeight)
  ctx.clip()
  if (layer.transition?.type === 'wipe' && layer.transition.wipeProgress < 0.9999) {
    const progress = Math.max(0, Math.min(1, layer.transition.wipeProgress))
    const direction = layer.transition.direction
    let rx = 0
    let ry = 0
    let rw = logicalWidth
    let rh = logicalHeight
    if (direction === 'right') {
      rw = logicalWidth * progress
      rx = logicalWidth - rw
    } else if (direction === 'up') {
      rh = logicalHeight * progress
    } else if (direction === 'down') {
      rh = logicalHeight * progress
      ry = logicalHeight - rh
    } else {
      rw = logicalWidth * progress
    }
    ctx.beginPath()
    ctx.rect(rx, ry, Math.max(0, rw), Math.max(0, rh))
    ctx.clip()
  }
  ctx.globalAlpha = clampOpacity(layer.opacity) * animationFrame.alpha
  if (layer.blendMode && layer.blendMode !== 'normal') {
    ctx.globalCompositeOperation = canvasBlendMode(layer.blendMode)
  }
  const filterString = buildCanvasFilterString(layer.filters)
  if (filterString !== 'none') ctx.filter = filterString
  const m = geo.matrix
  const width = Math.max(1, logicalWidth)
  const height = Math.max(1, logicalHeight)
  if (Math.abs(animationFrame.scale - 1) > 0.0001) {
    ctx.translate(width / 2, height / 2)
    ctx.scale(animationFrame.scale, animationFrame.scale)
    ctx.translate(-width / 2, -height / 2)
  }
  if (Math.abs(animationFrame.offsetYRatio) > 0.0001) {
    ctx.translate(0, animationFrame.offsetYRatio * height)
  }
  ctx.transform(m.a / width, m.b / width, m.c / height, m.d / height, m.e, m.f)
  const fontStyle = style.italic ? 'italic ' : ''
  const weight = style.fontWeight === 'bold' ? '700' : '400'
  const baseFont = `${fontStyle}${weight} ${style.fontSize}px ${style.fontFamily}`
  ctx.font = baseFont
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  const safeX = style.safeMargin * width
  const safeY = style.safeMargin * height
  const maxTextWidth = Math.max(1, Math.min(width - safeX * 2, style.boxWidth * width))
  const lines = wrapCanvasText(ctx, visibleContent, Math.max(1, maxTextWidth - style.padding * 2), style)
  const lineWidths = lines.map((line) => measureCanvasText(ctx, line, style))
  const maxLineWidth = Math.max(0, ...lineWidths)
  const lineStep = style.fontSize * style.lineHeight
  const translationText =
    textData.showTranslation === true ? (textData.translation ?? '').trim() : ''
  const translationFontSize = Math.max(8, style.fontSize * 0.72)
  const translationStyle: TextStyle = { ...style, fontSize: translationFontSize }
  let translationLines: string[] = []
  if (translationText) {
    ctx.font = `${fontStyle}${weight} ${translationFontSize}px ${style.fontFamily}`
    translationLines = wrapCanvasText(
      ctx,
      translationText,
      Math.max(1, maxTextWidth - style.padding * 2),
      translationStyle,
    )
    ctx.font = baseFont
  }
  const translationLineStep = translationFontSize * style.lineHeight
  const translationGap = translationLines.length > 0 ? style.padding * 0.4 : 0
  const totalTextHeight =
    lines.length * lineStep + translationLines.length * translationLineStep + translationGap
  const blockWidth = Math.min(maxTextWidth, maxLineWidth + style.padding * 2)
  const blockHeight = totalTextHeight + style.padding * 2
  const areaLeft = safeX
  const areaWidth = Math.max(1, width - safeX * 2)
  let blockLeft = areaLeft
  if (style.align === 'center') blockLeft = areaLeft + (areaWidth - blockWidth) / 2
  else if (style.align === 'right') blockLeft = areaLeft + areaWidth - blockWidth
  let blockTop = safeY
  if (style.verticalAlign === 'middle') blockTop = (height - blockHeight) / 2
  else if (style.verticalAlign === 'bottom') blockTop = height - safeY - blockHeight
  if (style.backgroundOpacity > 0) {
    const previousAlpha = ctx.globalAlpha
    ctx.globalAlpha = previousAlpha * style.backgroundOpacity
    ctx.fillStyle = style.backgroundColor
    ctx.fillRect(blockLeft, blockTop, blockWidth, blockHeight)
    ctx.globalAlpha = previousAlpha
  }
  ctx.fillStyle = style.color
  ctx.strokeStyle = style.outlineColor
  ctx.lineJoin = 'round'
  const keywordList = (textData.keywords ?? '')
    .split(/[,\n，]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
  const drawLine = (line: string, lineWidth: number, y: number, measureStyle: TextStyle): void => {
    let x = blockLeft + style.padding
    if (style.align === 'center') x = blockLeft + (blockWidth - lineWidth) / 2
    else if (style.align === 'right') x = blockLeft + blockWidth - style.padding - lineWidth
    if (style.shadow) {
      ctx.shadowColor = style.shadowColor
      ctx.shadowBlur = style.shadowBlur
      ctx.shadowOffsetY = Math.max(1, style.shadowBlur * 0.25)
    } else {
      ctx.shadowColor = 'transparent'
      ctx.shadowBlur = 0
      ctx.shadowOffsetY = 0
    }
    const drawChunk = (text: string, drawX: number, color: string): number => {
      const width = measureCanvasText(ctx, text, measureStyle)
      ctx.fillStyle = color
      if (measureStyle.outlineWidth > 0) {
        ctx.lineWidth = measureStyle.outlineWidth
        ctx.strokeStyle = style.outlineColor
        if (typeof ctx.strokeText === 'function') ctx.strokeText(text, drawX, y)
      }
      ctx.fillText(text, drawX, y)
      return width
    }
    if (measureStyle === style && keywordList.length > 0 && line) {
      let cursor = 0
      let drawX = x
      while (cursor < line.length) {
        let earliest = -1
        let matched = ''
        for (const keyword of keywordList) {
          const index = line.indexOf(keyword, cursor)
          if (index >= 0 && (earliest < 0 || index < earliest)) {
            earliest = index
            matched = keyword
          }
        }
        if (earliest < 0) {
          drawChunk(line.slice(cursor), drawX, style.color)
          break
        }
        if (earliest > cursor) {
          drawX += drawChunk(line.slice(cursor, earliest), drawX, style.color)
        }
        drawX += drawChunk(matched, drawX, textData.keywordColor ?? '#ffe45c')
        cursor = earliest + matched.length
      }
      ctx.fillStyle = style.color
      return
    }
    if (measureStyle.outlineWidth > 0) {
      ctx.lineWidth = measureStyle.outlineWidth
      if (typeof ctx.strokeText === 'function') ctx.strokeText(line, x, y)
    }
    ctx.fillText(line, x, y)
  }
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    const lineWidth = lineWidths[i] ?? 0
    const y = blockTop + style.padding + i * lineStep
    drawLine(line, lineWidth, y, style)
  }
  if (translationLines.length > 0) {
    ctx.font = `${fontStyle}${weight} ${translationFontSize}px ${style.fontFamily}`
    const translationWidths = translationLines.map((line) =>
      measureCanvasText(ctx, line, translationStyle),
    )
    const baseY = blockTop + style.padding + lines.length * lineStep + translationGap
    for (let i = 0; i < translationLines.length; i += 1) {
      const y = baseY + i * translationLineStep
      drawLine(translationLines[i]!, translationWidths[i] ?? 0, y, {
        ...style,
        outlineWidth: style.outlineWidth * 0.7,
      })
    }
  }
  ctx.restore()
}

function applyColorGradingToCanvas(
  ctx: CanvasRenderingContext2D,
  grading: unknown,
  luts: readonly ColorLut3D[] | undefined,
  x: number,
  y: number,
  width: number,
  height: number,
): boolean {
  if (!grading || isDefaultColorGrading(grading as never)) return false
  if (
    typeof ctx.getImageData !== 'function' ||
    typeof ctx.putImageData !== 'function' ||
    !(width > 0) ||
    !(height > 0)
  ) {
    return false
  }
  try {
    const imageData = ctx.getImageData(x, y, width, height)
    applyColorGradingToImageData(imageData, grading, luts)
    ctx.putImageData(imageData, x, y)
    return true
  } catch (err) {
    console.warn('[mondo] Canvas2D 调色应用失败:', err)
    return false
  }
}

export function renderFrameToCanvas2D(
  ctx: CanvasRenderingContext2D,
  project: ProjectLike,
  timeSec: number,
  options: RenderCanvas2DOptions,
): RenderFrameResult {
  const logical = project.canvas ?? {
    width: 1920,
    height: 1080,
    frameRate: 30,
    sampleRate: 48000,
    colorSpace: 'sRGB' as const,
    background: '#000000',
  }
  const canvasCtx = ctx.canvas as HTMLCanvasElement | undefined
  const outputWidth =
    typeof options.width === 'number' && options.width > 0
      ? Math.round(options.width)
      : canvasCtx?.width && canvasCtx.width > 0
        ? canvasCtx.width
        : logical.width
  const outputHeight =
    typeof options.height === 'number' && options.height > 0
      ? Math.round(options.height)
      : canvasCtx?.height && canvasCtx.height > 0
        ? canvasCtx.height
        : logical.height
  const scaleX = outputWidth / Math.max(1, logical.width)
  const scaleY = outputHeight / Math.max(1, logical.height)

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  if (options.clear !== false) ctx.clearRect(0, 0, outputWidth, outputHeight)
  if (options.background !== 'transparent') {
    ctx.fillStyle = logical.background || '#000000'
    ctx.fillRect(0, 0, outputWidth, outputHeight)
  }
  ctx.restore()

  const layers = evaluateVisualLayersAt(
    project,
    timeSec,
    options.renderKeyPrefix ?? '',
    options.depth ?? 0,
    options.activePrecomps ?? [],
  )
  const depth = options.depth ?? 0
  let drawn = 0
  let missing = 0
  let unready = 0
  for (const layer of layers) {
    if (layer.missingMedia || !layer.geo || options.isLayerMissing?.(layer)) {
      missing += 1
      continue
    }
    if (layer.kind === 'compound') {
      const precomp = (project.precomps ?? []).find((item) => item.id === layer.precompId)
      if (!precomp || depth >= 4) {
        missing += 1
        continue
      }
      let nestedSource: FrameLayerSource | null = null
      if (typeof document !== 'undefined') {
        const canvasWidth = Math.max(1, Math.round(precomp.canvas.width))
        const canvasHeight = Math.max(1, Math.round(precomp.canvas.height))
        const canvas = getPrecompCanvas(
          `${precomp.id}:${canvasWidth}x${canvasHeight}`,
          canvasWidth,
          canvasHeight,
        )
        const nestedCtx = canvas?.getContext('2d', { willReadFrequently: true }) ?? null
        if (canvas && nestedCtx) {
          const nestedResult = renderFrameToCanvas2D(
            nestedCtx,
            {
              ...project,
              canvas: precomp.canvas,
              visualTracks: precomp.tracks,
              visualClips: precomp.clips,
            },
            layer.precompTimeSec ?? 0,
            {
              width: canvas.width,
              height: canvas.height,
              clear: true,
              background: 'transparent',
              burnText: options.burnText,
              depth: depth + 1,
              renderKeyPrefix: `${layer.renderKey ?? layer.clipId}/`,
              activePrecomps: [...(options.activePrecomps ?? []), precomp.id],
              resolveSource: options.resolveSource,
              isLayerMissing: options.isLayerMissing,
            },
          )
          if (nestedResult.unreadyLayers > 0) {
            unready += 1
            continue
          }
          if (nestedResult.missingLayers > 0) {
            missing += 1
            continue
          }
          nestedSource = { image: canvas, width: canvas.width, height: canvas.height }
        }
      }
      if (!nestedSource) {
        unready += 1
        continue
      }
      drawLayerWithCanvas2D(
        ctx,
        layer,
        nestedSource,
        scaleX,
        scaleY,
        logical.width,
        logical.height,
        timeSec,
      )
      if (layer.colorGrading) {
        applyColorGradingToCanvas(
          ctx,
          layer.colorGrading,
          project.colorLuts,
          0,
          0,
          outputWidth,
          outputHeight,
        )
      }
      drawn += 1
      options.onLayerDrawn?.(layer)
      continue
    }
    if (layer.kind === 'adjustment') {
      applyColorGradingToCanvas(
        ctx,
        layer.colorGrading,
        project.colorLuts,
        0,
        0,
        outputWidth,
        outputHeight,
      )
      drawn += 1
      options.onLayerDrawn?.(layer)
      continue
    }
    if (layer.kind === 'text' && layer.text) {
      if (options.burnText !== false) {
        drawTextLayerWithCanvas2D(
          ctx,
          layer,
          layer.text,
          scaleX,
          scaleY,
          logical.width,
          logical.height,
          Math.max(0, timeSec - layer.clip.startTime),
        )
      }
      drawn += 1
      options.onLayerDrawn?.(layer)
      continue
    }
    const source = options.resolveSource(layer)
    if (!source) {
      unready += 1
      continue
    }
    drawLayerWithCanvas2D(
      ctx,
      layer,
      source,
      scaleX,
      scaleY,
      logical.width,
      logical.height,
      timeSec,
    )
    if (layer.colorGrading) {
      applyColorGradingToCanvas(
        ctx,
        layer.colorGrading,
        project.colorLuts,
        0,
        0,
        outputWidth,
        outputHeight,
      )
    }
    drawn += 1
    options.onLayerDrawn?.(layer)
  }
  return {
    layersTotal: layers.length,
    layersDrawn: drawn,
    missingLayers: missing,
    unreadyLayers: unready,
    canvasWidth: outputWidth,
    canvasHeight: outputHeight,
  }
}

/** 从 DOM 图像/视频/位图源推断当前可绘制尺寸（未就绪返回 null）。 */
export function canvasImageSourceSize(source: CanvasImageSource | null | undefined): {
  width: number
  height: number
} | null {
  if (!source) return null
  const candidate = source as unknown as {
    videoWidth?: number
    videoHeight?: number
    naturalWidth?: number
    naturalHeight?: number
    width?: number
    height?: number
  }
  if (typeof candidate.videoWidth === 'number' && candidate.videoWidth > 0) {
    if (typeof candidate.videoHeight === 'number' && candidate.videoHeight > 0) {
      return { width: candidate.videoWidth, height: candidate.videoHeight }
    }
  }
  if (typeof candidate.naturalWidth === 'number' && candidate.naturalWidth > 0) {
    if (typeof candidate.naturalHeight === 'number' && candidate.naturalHeight > 0) {
      return { width: candidate.naturalWidth, height: candidate.naturalHeight }
    }
  }
  if (typeof candidate.width === 'number' && candidate.width > 0) {
    if (typeof candidate.height === 'number' && candidate.height > 0) {
      return { width: candidate.width, height: candidate.height }
    }
  }
  return null
}
