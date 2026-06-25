// 拖拽 / 移动时按 snapping 设置 + 其它 clip 边界 + 播放头吸附。
import { SNAP_THRESHOLD_PX, type SnappingState } from '../state/projectStore'

export interface SnapContext {
  snapping: SnappingState
  pxPerSecond: number
  tempo: number // BPM
  currentTime: number
  otherClipBoundaries: number[] // 秒：其它 clip 的 startTime / startTime+duration
  /** 调用方传入的时间（秒）。返回吸附后的时间。 */
}

export function snapTime(rawSec: number, ctx: SnapContext): number {
  if (!ctx.snapping.grid && !ctx.snapping.clipEdges && !ctx.snapping.playhead) {
    return rawSec
  }
  const rawPx = rawSec * ctx.pxPerSecond
  const candidates: number[] = [rawPx]
  if (ctx.snapping.grid && ctx.tempo > 0) {
    const gridSec = 60 / ctx.tempo / 4 // 1/4 拍
    const gridPx = gridSec * ctx.pxPerSecond
    const snapped = Math.round(rawPx / gridPx) * gridPx
    candidates.push(snapped)
  }
  if (ctx.snapping.clipEdges) {
    for (const t of ctx.otherClipBoundaries) {
      candidates.push(t * ctx.pxPerSecond)
    }
  }
  if (ctx.snapping.playhead) {
    candidates.push(ctx.currentTime * ctx.pxPerSecond)
  }
  let best = candidates[0]!
  let bestDist = Infinity
  for (const px of candidates) {
    const d = Math.abs(px - rawPx)
    if (d < bestDist) {
      best = px
      bestDist = d
    }
  }
  if (bestDist > SNAP_THRESHOLD_PX) return rawSec
  return Math.max(0, best / ctx.pxPerSecond)
}