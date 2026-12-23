// R2-G：长素材策略与工程性能/发布诊断（纯函数；不依赖网络/服务）
import type { Project } from '../audio/Clip'
import { isAudioClip, isMidiClip } from '../audio/Clip'
import type { SourceMedia, VisualClip } from './model'
import { isDefaultVisualFilters } from './editingModel'
import { projectNeedsCanvas2D } from './compositingPolicy'
import { listVisualSequences } from './sequences'

export const LONG_SOURCE_THRESHOLD_SEC = 120

export interface ProxyAutoPolicyOptions {
  proxyEnabled: boolean
  proxyHeight: number
  longThresholdSec?: number
}

export interface ProxyAutoPolicyResult {
  expected: boolean
  reason: 'height' | 'long-duration' | null
  targetHeight: number
}

export function isLongVideoMedia(
  media: SourceMedia | null | undefined,
  thresholdSec = LONG_SOURCE_THRESHOLD_SEC,
): boolean {
  if (!media || media.kind !== 'video') return false
  const duration = Math.max(media.duration ?? 0, media.video?.durationSec ?? 0)
  return Number.isFinite(duration) && duration >= thresholdSec
}

/** R2-G：自动代理判定——高于代理高度或长素材（默认 ≥120s）均建议/自动生成预览代理 */
export function evaluateProxyAutoPolicy(
  media: SourceMedia | null | undefined,
  options: ProxyAutoPolicyOptions,
): ProxyAutoPolicyResult {
  if (!media || media.kind !== 'video' || !options.proxyEnabled) {
    return { expected: false, reason: null, targetHeight: options.proxyHeight }
  }
  const height = media.video?.height ?? 0
  const normalizedHeight = (raw: number): number =>
    Math.max(120, Math.min(2160, Math.round(raw / 2) * 2))
  if (height > options.proxyHeight) {
    return { expected: true, reason: 'height', targetHeight: normalizedHeight(options.proxyHeight) }
  }
  if (isLongVideoMedia(media, options.longThresholdSec ?? LONG_SOURCE_THRESHOLD_SEC)) {
    // 长素材不放大：低分辨率源保持不高于源高度，仅通过代理重编码降低码率/复杂度
    const target = height > 0 ? Math.min(options.proxyHeight, height) : options.proxyHeight
    return { expected: true, reason: 'long-duration', targetHeight: normalizedHeight(target) }
  }
  return { expected: false, reason: null, targetHeight: options.proxyHeight }
}

export interface ProjectCacheStatsLike {
  totalBytes?: number
  thumbs?: { files: number; bytes: number }
  proxies?: { files: number; bytes: number }
  audioExtract?: { files: number; bytes: number }
}

export interface ProjectDiagnostics {
  summary: {
    sequenceName: string
    sequenceCount: number
    trackCount: number
    visualClipCount: number
    audioClipCount: number
    midiClipCount: number
    mediaCount: number
    durationSec: number
    compositionBackend: 'canvas2d' | 'webgl2'
  }
  canvas2dReasons: string[]
  proxy: {
    videoCount: number
    withProxy: number
    longWithoutProxy: Array<{ mediaId: string; name: string; durationSec: number; height: number }>
    highResWithoutProxy: Array<{ mediaId: string; name: string; height: number }>
  }
  warnings: string[]
  suggestions: string[]
  cache: ProjectCacheStatsLike | null
}

function durationOfProject(project: Project): number {
  let max = 0
  for (const clip of project.clips ?? []) {
    max = Math.max(max, clip.startTime + clip.duration)
  }
  for (const clip of project.visualClips ?? []) {
    max = Math.max(max, clip.startTime + clip.duration)
  }
  return Math.round(max * 1000) / 1000
}

function canvas2dReasonsFor(project: Project): string[] {
  const reasons = new Set<string>()
  for (const clip of project.visualClips ?? []) {
    if (clip.kind === 'text') reasons.add('文本/字幕（Canvas2D 渲染）')
    if (clip.kind === 'adjustment') reasons.add('调整层（Canvas2D 像素调色）')
    if (clip.kind === 'compound') reasons.add('复合片段（递归离屏渲染）')
    if (clip.colorGrading) reasons.add('完整调色/LUT（Canvas2D 像素路径）')
    if (clip.mask || (clip.extraMasks?.length ?? 0) > 0) reasons.add('蒙版/多蒙版（CPU 像素处理）')
    if (clip.chromaKey?.enabled) reasons.add('色度键（CPU 像素处理）')
    if (clip.transition?.type === 'wipe') reasons.add('擦除转场（Canvas2D）')
    if (clip.transform.blendMode && clip.transform.blendMode !== 'normal') {
      reasons.add('非普通混合模式（Canvas2D）')
    }
    if (
      clip.filters &&
      !isDefaultVisualFilters(clip.filters) &&
      (clip.filters.blur > 1e-6 ||
        (clip.filters.vignette ?? 0) > 1e-6 ||
        (clip.filters.grain ?? 0) > 1e-6)
    ) {
      reasons.add('模糊/暗角/噪点（Canvas2D 像素路径）')
    }
  }
  if (!projectNeedsCanvas2D(project)) return []
  return Array.from(reasons)
}

export function buildProjectDiagnostics(
  project: Project,
  runtime: Record<string, { proxyUrl?: string; url?: string } | undefined>,
  cache: ProjectCacheStatsLike | null = null,
  options: { longThresholdSec?: number; proxyHeight?: number } = {},
): ProjectDiagnostics {
  const threshold = options.longThresholdSec ?? LONG_SOURCE_THRESHOLD_SEC
  const proxyHeight = options.proxyHeight ?? 720
  const mediaEntries = Object.values(project.media ?? {})
  const videoMedia = mediaEntries.filter((media) => media.kind === 'video')
  const withProxy = videoMedia.filter((media) => Boolean(runtime[media.id]?.proxyUrl)).length
  const longWithoutProxy = videoMedia
    .filter((media) => isLongVideoMedia(media, threshold) && !runtime[media.id]?.proxyUrl)
    .map((media) => ({
      mediaId: media.id,
      name: media.name,
      durationSec: Math.round(Math.max(media.duration ?? 0, media.video?.durationSec ?? 0)),
      height: media.video?.height ?? 0,
    }))
  const highResWithoutProxy = videoMedia
    .filter(
      (media) =>
        (media.video?.height ?? 0) > proxyHeight && !runtime[media.id]?.proxyUrl,
    )
    .map((media) => ({
      mediaId: media.id,
      name: media.name,
      height: media.video?.height ?? 0,
    }))
  const canvas2dReasons = canvas2dReasonsFor(project)
  const sequences = listVisualSequences(project)
  const visualClips = project.visualClips ?? []
  const warnings: string[] = []
  const suggestions: string[] = []
  if (longWithoutProxy.length > 0) {
    warnings.push(
      `${longWithoutProxy.length} 个长素材（≥${threshold}s）尚未生成预览代理，播放/拖动可能不流畅；导出仍使用原媒体。`,
    )
    suggestions.push('在媒体库卡片点击“生成代理”，或保持首选项自动代理开启后重新导入。')
  }
  if (highResWithoutProxy.length > 0) {
    warnings.push(
      `${highResWithoutProxy.length} 个高分辨率视频（>${proxyHeight}p）未生成预览代理。`,
    )
  }
  const missingRuntime = videoMedia.filter((media) => !runtime[media.id]?.url)
  if (missingRuntime.length > 0) {
    warnings.push(`${missingRuntime.length} 个视频媒体缺少运行时路径，预览可能显示缺失占位。`)
    suggestions.push('检查缺失媒体并使用重链修复；必要时重新导入源文件。')
  }
  if (sequences.length > 1) {
    suggestions.push(`当前工程包含 ${sequences.length} 个视觉序列；导出/诊断仅针对当前活动序列。`)
  }
  if (canvas2dReasons.length > 0) {
    suggestions.push(
      '当前工程使用 Canvas2D 同源路径（预览与导出像素一致）；复杂工程可临时隐藏/禁用高开销效果提升预览帧率。',
    )
  }
  if (visualClips.length > 150) {
    warnings.push(`当前序列含 ${visualClips.length} 个视觉片段，时间线交互可能变慢；建议拆分序列或减少同屏轨道。`)
  }
  if (project.transcripts && project.transcripts.length > 0) {
    suggestions.push(`工程包含 ${project.transcripts.length} 份转写文档，可使用本地搜索快速定位字幕。`)
  }
  const hasProxyOrLong = withProxy > 0 || longWithoutProxy.length > 0
  if (hasProxyOrLong) {
    suggestions.push('媒体缓存可在首选项按桶清理；清理缓存不会删除工程 media/ 与源文件。')
  }
  return {
    summary: {
      sequenceName: sequences.find((item) => item.active)?.name ?? '主序列',
      sequenceCount: sequences.length,
      trackCount: (project.visualTracks ?? []).length + (project.tracks ?? []).length,
      visualClipCount: visualClips.length,
      audioClipCount: (project.clips ?? []).filter((clip) => isAudioClip(clip)).length,
      midiClipCount: (project.clips ?? []).filter((clip) => isMidiClip(clip)).length,
      mediaCount: mediaEntries.length,
      durationSec: durationOfProject(project),
      compositionBackend: projectNeedsCanvas2D(project) ? 'canvas2d' : 'webgl2',
    },
    canvas2dReasons,
    proxy: {
      videoCount: videoMedia.length,
      withProxy,
      longWithoutProxy,
      highResWithoutProxy,
    },
    warnings,
    suggestions,
    cache,
  }
}

export function visualClipsUsingHeavyEffects(clips: readonly VisualClip[]): number {
  return clips.filter(
    (clip) =>
      clip.kind === 'compound' ||
      Boolean(clip.colorGrading) ||
      Boolean(clip.mask) ||
      (clip.extraMasks?.length ?? 0) > 0 ||
      Boolean(clip.chromaKey?.enabled),
  ).length
}
