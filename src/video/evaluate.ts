// R2-A：视觉预览/导出统一求值（不依赖 DOM/WebGL；Canvas2D/WebGL2/离线导出必须共用同一几何与时间映射）。
// 画布坐标原点左上、单位像素；x/y 为相对画布中心偏移；fit contain/cover 基准后乘 scale；
// 旋转围绕源基准矩形内 anchor；crop 为源画面四边归一化内缩，flip 在 UV 采样时应用。

import type { SourceMedia } from './model'
import {
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_CANVAS_WIDTH,
  normalizeClipTransform,
  findRenderablePrecomp,
  type CanvasSettings,
  type ClipTransform,
  type CropRect,
  type PrecompDefinition,
  type VisualClip,
  type VisualClipKind,
  type VisualTrack,
} from './model'
import { sourceTimeAt } from './timebase'
import {
  type BlendMode,
  type VisualChromaKey,
  type VisualFilters,
  type VisualMask,
} from './editingModel'
import type { TextClipData } from './textModel'
import type { ColorGrading, ColorLut3D } from './colorGrading'
import { easeProgress, resolveVisualClipAtTime, type ResolvedTransition } from './animation'

export interface Size2D {
  width: number
  height: number
}

export interface Point2D {
  x: number
  y: number
}

/** 2D 仿射矩阵（Canvas 约定）：x' = a*x + c*y + e；y' = b*x + d*y + f。 */
export interface AffineMatrix {
  a: number
  b: number
  c: number
  d: number
  e: number
  f: number
}

export interface LayerGeometry {
  canvasWidth: number
  canvasHeight: number
  sourceWidth: number
  sourceHeight: number
  crop: CropRect
  cropPixels: { x: number; y: number; width: number; height: number }
  effectiveSourceWidth: number
  effectiveSourceHeight: number
  fit: 'contain' | 'cover'
  fitScale: number
  layerScale: number
  layerScaleX: number
  layerScaleY: number
  drawWidth: number
  drawHeight: number
  /** 未旋转时图层矩形（已含 x/y 画布中心偏移） */
  rect: { x: number; y: number; width: number; height: number }
  center: Point2D
  pivot: Point2D
  rotationDeg: number
  anchorX: number
  anchorY: number
  opacity: number
  flipX: boolean
  flipY: boolean
  /** 将裁剪/翻转后的可见画面归一化坐标 (u,v)∈[0,1]^2 映射到画布像素 */
  matrix: AffineMatrix
  /** 旋转后的四角顺序：左上/右上/右下/左下（对应可见画面四角） */
  quad: [Point2D, Point2D, Point2D, Point2D]
}

export interface VisualEvaluationProject {
  canvas?: CanvasSettings
  visualTracks?: VisualTrack[]
  visualClips?: VisualClip[]
  media?: Record<string, SourceMedia>
  colorLuts?: ColorLut3D[]
  precomps?: PrecompDefinition[]
}

export interface VisualLayerTransition extends ResolvedTransition {
  easedProgress: number
  alphaFactor: number
  wipeProgress: number
  direction: ResolvedTransition['direction']
}

export interface VisualLayerSpec {
  clipId: string
  trackId: string
  kind: VisualClipKind
  mediaId: string
  clip: VisualClip
  media: SourceMedia | null
  missingMedia: boolean
  /** 视频/图片的显示尺寸（视频按 rotation 90/270 交换宽高）；缺失/无效为 null */
  sourceSize: Size2D | null
  geo: LayerGeometry | null
  /** 当前时间对应的源时间（秒）；图片恒 0 */
  sourceTimeSec: number
  opacity: number
  /** 原 visualTracks 索引（0 最上层） */
  trackIndex: number
  resolvedTransform: ClipTransform & { scaleX: number; scaleY: number; blendMode: BlendMode }
  filters: VisualFilters
  blendMode: BlendMode
  transition?: VisualLayerTransition
  mask?: VisualMask
  extraMasks?: VisualMask[]
  chromaKey?: VisualChromaKey
  /** R2-C：文本/字幕数据（kind='text'） */
  text?: TextClipData
  colorGrading?: ColorGrading
  precompId?: string
  precompTimeSec?: number
  renderKey?: string
}

export function sourceDisplaySize(media: SourceMedia | null | undefined): Size2D | null {
  if (!media) return null
  if (media.kind === 'video' && media.video) {
    const width = media.video.width
    const height = media.video.height
    if (!(width > 0 && height > 0)) return null
    const rotation = media.video.rotation
    if (rotation === 90 || rotation === 270) return { width: height, height: width }
    return { width, height }
  }
  if (media.kind === 'image' && media.image) {
    const width = media.image.width
    const height = media.image.height
    if (!(width > 0 && height > 0)) return null
    return { width, height }
  }
  return null
}

/** 源画面归一化 UV：(u,v) 为裁剪+翻转后的可见画面坐标（左上=0,0）。 */
export function sourceUvAt(
  transform: ClipTransform,
  u: number,
  v: number,
): { u: number; v: number } {
  const crop = transform.crop
  const cropW = Math.max(0, 1 - crop.left - crop.right)
  const cropH = Math.max(0, 1 - crop.top - crop.bottom)
  const cu = transform.flipX ? 1 - u : u
  const cv = transform.flipY ? 1 - v : v
  const roundUv = (value: number): number => Math.round(value * 1e6) / 1e6
  return {
    u: roundUv(crop.left + Math.min(1, Math.max(0, cu)) * cropW),
    v: roundUv(crop.top + Math.min(1, Math.max(0, cv)) * cropH),
  }
}

export function applyAffineMatrix(
  matrix: AffineMatrix,
  x: number,
  y: number,
): Point2D {
  return {
    x: matrix.a * x + matrix.c * y + matrix.e,
    y: matrix.b * x + matrix.d * y + matrix.f,
  }
}

/** 计算单个图层在画布上的几何/矩阵（预览与导出必须共用）。 */
export function computeLayerGeometry(
  transformInput: ClipTransform | Partial<ClipTransform>,
  sourceSize: Size2D,
  canvas: CanvasSettings,
): LayerGeometry {
  if (!(sourceSize.width > 0 && sourceSize.height > 0)) {
    throw new Error('源媒体尺寸无效，无法计算图层几何')
  }
  const transform = normalizeClipTransform(transformInput)
  const canvasWidth =
    canvas.width > 0 ? canvas.width : DEFAULT_CANVAS_WIDTH
  const canvasHeight =
    canvas.height > 0 ? canvas.height : DEFAULT_CANVAS_HEIGHT
  const crop = transform.crop
  const effectiveSourceWidth = Math.max(1e-6, sourceSize.width * (1 - crop.left - crop.right))
  const effectiveSourceHeight = Math.max(1e-6, sourceSize.height * (1 - crop.top - crop.bottom))
  const fitScale =
    transform.fit === 'cover'
      ? Math.max(canvasWidth / effectiveSourceWidth, canvasHeight / effectiveSourceHeight)
      : Math.min(canvasWidth / effectiveSourceWidth, canvasHeight / effectiveSourceHeight)
  const layerScale = transform.scale
  const layerScaleX = transform.scaleX ?? 1
  const layerScaleY = transform.scaleY ?? 1
  const drawWidth = effectiveSourceWidth * fitScale * layerScale * layerScaleX
  const drawHeight = effectiveSourceHeight * fitScale * layerScale * layerScaleY
  const center: Point2D = {
    x: canvasWidth / 2 + transform.x,
    y: canvasHeight / 2 + transform.y,
  }
  const rect = {
    x: center.x - drawWidth / 2,
    y: center.y - drawHeight / 2,
    width: drawWidth,
    height: drawHeight,
  }
  const pivot: Point2D = {
    x: rect.x + transform.anchorX * drawWidth,
    y: rect.y + transform.anchorY * drawHeight,
  }
  const theta = (transform.rotation * Math.PI) / 180
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  const rotateAroundPivot = (point: Point2D): Point2D => {
    const dx = point.x - pivot.x
    const dy = point.y - pivot.y
    return {
      x: pivot.x + dx * cos - dy * sin,
      y: pivot.y + dx * sin + dy * cos,
    }
  }
  const origin = rotateAroundPivot({ x: rect.x, y: rect.y })
  const clean = (value: number): number => (Math.abs(value) < 1e-12 ? 0 : value)
  const matrix: AffineMatrix = {
    a: clean(drawWidth * cos),
    b: clean(drawWidth * sin),
    c: clean(-drawHeight * sin),
    d: clean(drawHeight * cos),
    e: clean(origin.x),
    f: clean(origin.y),
  }
  const quad: [Point2D, Point2D, Point2D, Point2D] = [
    { x: origin.x, y: origin.y },
    applyAffineMatrix(matrix, 1, 0),
    applyAffineMatrix(matrix, 1, 1),
    applyAffineMatrix(matrix, 0, 1),
  ]
  return {
    canvasWidth,
    canvasHeight,
    sourceWidth: sourceSize.width,
    sourceHeight: sourceSize.height,
    crop: { ...crop },
    cropPixels: {
      x: crop.left * sourceSize.width,
      y: crop.top * sourceSize.height,
      width: effectiveSourceWidth,
      height: effectiveSourceHeight,
    },
    effectiveSourceWidth,
    effectiveSourceHeight,
    fit: transform.fit,
    fitScale,
    layerScale,
    layerScaleX,
    layerScaleY,
    drawWidth,
    drawHeight,
    rect,
    center,
    pivot,
    rotationDeg: transform.rotation,
    anchorX: transform.anchorX,
    anchorY: transform.anchorY,
    opacity: transform.opacity,
    flipX: transform.flipX,
    flipY: transform.flipY,
    matrix,
    quad,
  }
}

function clampSourceTime(clip: VisualClip, timeSec: number, media: SourceMedia | null): number {
  if (clip.kind !== 'video') return 0
  const raw = sourceTimeAt(clip, timeSec)
  const duration = media?.kind === 'video' ? media.duration : media?.duration
  if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
    return Math.max(0, Math.min(raw, duration))
  }
  return Math.max(0, raw)
}

/**
 * 求值时间线某一时刻的可见视觉图层。
 * 返回顺序为 **从底到顶** 的绘制顺序（visualTracks 索引 0 最上层 → 最后绘制）。
 */
export function evaluateVisualLayersAt(
  project: VisualEvaluationProject,
  timeSec: number,
  prefix = '',
  depth = 0,
  activePrecomps: readonly string[] = [],
): VisualLayerSpec[] {
  const canvas = project.canvas ?? {
    width: DEFAULT_CANVAS_WIDTH,
    height: DEFAULT_CANVAS_HEIGHT,
    frameRate: 30,
    sampleRate: 48000,
    colorSpace: 'sRGB' as const,
    background: '#000000',
  }
  const tracks = project.visualTracks ?? []
  const clips = project.visualClips ?? []
  const time = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0
  const layers: VisualLayerSpec[] = []
  for (let trackIndex = tracks.length - 1; trackIndex >= 0; trackIndex -= 1) {
    const track = tracks[trackIndex]!
    if (track.hidden === true) continue
    const active = clips
      .filter(
        (clip) =>
          clip.trackId === track.id &&
          time >= clip.startTime &&
          time < clip.startTime + clip.duration,
      )
      .sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id))
    for (const clip of active) {
      const isText = clip.kind === 'text'
      const isAdjustment = clip.kind === 'adjustment'
      const isCompound = clip.kind === 'compound'
      const canvasSized = isText || isAdjustment
      const media = isText || isAdjustment || isCompound ? null : project.media?.[clip.mediaId] ?? null
      const precomp = isCompound
        ? findRenderablePrecomp(project.precomps, clip.precompId, activePrecomps)
        : null
      const sourceSize = canvasSized
        ? {
            width: canvas.width > 0 ? canvas.width : DEFAULT_CANVAS_WIDTH,
            height: canvas.height > 0 ? canvas.height : DEFAULT_CANVAS_HEIGHT,
          }
        : isCompound
          ? precomp
            ? {
                width: precomp.canvas.width > 0 ? precomp.canvas.width : DEFAULT_CANVAS_WIDTH,
                height: precomp.canvas.height > 0 ? precomp.canvas.height : DEFAULT_CANVAS_HEIGHT,
              }
            : null
          : sourceDisplaySize(media)
      const localTime = time - clip.startTime
      const precompTimeSec = isCompound
        ? Math.max(0, (clip.sourceIn ?? 0) + localTime)
        : undefined
      const resolved = resolveVisualClipAtTime(clip, localTime)
      const transform = {
        ...resolved.transform,
        crop: { ...resolved.transform.crop },
      }
      let transition: VisualLayerTransition | undefined
      if (resolved.transition) {
        const tr = resolved.transition
        const eased = easeProgress(tr.easing, tr.progress)
        const fade = tr.placement === 'in' ? eased : 1 - eased
        const effect = tr.placement === 'in' ? 1 - eased : eased
        const alphaFactor = tr.type === 'dissolve' ? fade : 1
        const wipeProgress = tr.type === 'wipe' ? fade : 1
        if (tr.type === 'zoom') {
          const factor = 1 + effect * 0.25
          transform.scaleX *= factor
          transform.scaleY *= factor
        } else if (tr.type === 'rotate') {
          transform.rotation += (tr.placement === 'in' ? -1 : 1) * effect * 30
        } else if (tr.type === 'slide') {
          const amount = effect * (canvas.width || DEFAULT_CANVAS_WIDTH)
          if (tr.direction === 'left') transform.x -= amount
          else if (tr.direction === 'right') transform.x += amount
          else if (tr.direction === 'up') transform.y -= effect * (canvas.height || DEFAULT_CANVAS_HEIGHT)
          else transform.y += effect * (canvas.height || DEFAULT_CANVAS_HEIGHT)
        }
        transform.opacity *= alphaFactor
        transition = {
          ...tr,
          easedProgress: eased,
          alphaFactor,
          wipeProgress,
        }
      }
      const geo = sourceSize ? computeLayerGeometry(transform, sourceSize, canvas) : null
      const missingMedia = canvasSized
        ? false
        : isCompound
          ? precomp === null || depth >= 4
          : !media || sourceSize === null
      layers.push({
        clipId: clip.id,
        trackId: track.id,
        kind: clip.kind,
        mediaId: clip.mediaId,
        clip,
        media,
        missingMedia,
        sourceSize,
        geo,
        sourceTimeSec: canvasSized
          ? 0
          : isCompound
            ? precompTimeSec ?? 0
            : clampSourceTime(clip, time, media),
        opacity: geo?.opacity ?? transform.opacity,
        trackIndex,
        resolvedTransform: transform,
        filters: resolved.filters,
        blendMode: transform.blendMode,
        ...(transition ? { transition } : {}),
        ...(resolved.mask ? { mask: resolved.mask } : clip.mask ? { mask: clip.mask } : {}),
        ...(clip.extraMasks && clip.extraMasks.length > 0 ? { extraMasks: clip.extraMasks } : {}),
        ...(clip.chromaKey?.enabled ? { chromaKey: clip.chromaKey } : {}),
        ...(isText && clip.text ? { text: clip.text } : {}),
        ...(precomp ? { precompId: precomp.id, precompTimeSec } : {}),
        renderKey: `${prefix}${clip.id}`,
        ...(clip.colorGrading ? { colorGrading: clip.colorGrading } : {}),
      })
    }
  }
  return layers
}

export function evaluateVisualLayers(
  project: VisualEvaluationProject,
  timeSec: number,
): VisualLayerSpec[] {
  return evaluateVisualLayersAt(project, timeSec, '', 0, [])
}

export interface NestedVisualLayer {
  layer: VisualLayerSpec
  depth: number
}

/** R2-D：递归展开当前时刻全部可见图层（含复合片段内部图层；渲染前置媒体加载与导出准备共用） */
export function evaluateAllVisualLayers(
  project: VisualEvaluationProject,
  timeSec: number,
): NestedVisualLayer[] {
  const out: NestedVisualLayer[] = []
  const visit = (layers: VisualLayerSpec[], depth: number, active: readonly string[]) => {
    for (const layer of layers) {
      out.push({ layer, depth })
      if (layer.kind !== 'compound' || layer.missingMedia || !layer.precompId) continue
      const precomp = findRenderablePrecomp(project.precomps, layer.precompId, active)
      if (!precomp) continue
      const nestedProject: VisualEvaluationProject = {
        ...project,
        canvas: precomp.canvas,
        visualTracks: precomp.tracks,
        visualClips: precomp.clips,
      }
      const nested = evaluateVisualLayersAt(
        nestedProject,
        layer.precompTimeSec ?? 0,
        `${layer.renderKey ?? layer.clipId}/`,
        depth + 1,
        [...active, precomp.id],
      )
      visit(nested, depth + 1, [...active, precomp.id])
    }
  }
  visit(evaluateVisualLayers(project, timeSec), 0, [])
  return out
}

export function evaluateVisualLayersAtFrame(
  project: VisualEvaluationProject,
  frame: number,
): VisualLayerSpec[] {
  const fps = project.canvas?.frameRate ?? 30
  return evaluateVisualLayers(project, frame / (fps > 0 ? fps : 30))
}
