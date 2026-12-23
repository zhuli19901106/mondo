// R2-B：高级合成特性统一走 Canvas2D（预览/导出同一路径；包含滤镜/蒙版/色度键/擦除/非普通混合模式）。
// WebGL2 继续承担基础变换/透明度/关键帧/变速/叠化·缩放·推拉·旋转转场，保证 R2-A 性能路径回归。
import type { VisualEvaluationProject } from './evaluate'
import { isDefaultVisualFilters, type VisualFilters } from './editingModel'

function filtersNeedCanvas2D(filters: VisualFilters | undefined): boolean {
  if (!filters || isDefaultVisualFilters(filters)) return false
  // 基础调色走 WebGL2 片元着色器；模糊/暗角/噪点保留 Canvas2D 离屏像素路径
  return filters.blur > 1e-6 || filters.vignette > 1e-6 || filters.grain > 1e-6
}

export function projectNeedsCanvas2D(project: VisualEvaluationProject): boolean {
  for (const clip of project.visualClips ?? []) {
    if (clip.kind === 'text' || clip.kind === 'adjustment' || clip.kind === 'compound') return true
    if (clip.colorGrading) return true
    if (clip.mask || (clip.extraMasks && clip.extraMasks.length > 0)) return true
    if (clip.chromaKey?.enabled) return true
    if (clip.transition?.type === 'wipe') return true
    if (clip.transform.blendMode && clip.transform.blendMode !== 'normal') return true
    if (filtersNeedCanvas2D(clip.filters)) return true
    if (
      clip.animations?.some(
        (track) =>
          track.property === 'filters.blur' ||
          track.property === 'filters.vignette' ||
          track.property === 'filters.grain',
      )
    ) {
      return true
    }
  }
  return false
}
