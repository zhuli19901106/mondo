// R2-B4：手动/基础节拍标记纯函数（工程时间线秒；添加/删除/吸附）
export function normalizeBeatMarkers(raw: readonly number[] | null | undefined): number[] {
  if (!Array.isArray(raw)) return []
  const sorted: number[] = []
  for (const item of raw) {
    if (typeof item !== 'number' || !Number.isFinite(item) || item < 0) continue
    const rounded = Math.round(item * 1000) / 1000
    if (sorted.length === 0 || Math.abs(sorted[sorted.length - 1]! - rounded) > 1e-6) {
      sorted.push(rounded)
    }
  }
  return sorted.sort((a, b) => a - b)
}

export function addBeatMarker(
  markers: readonly number[] | undefined,
  timeSec: number,
  minGapSec = 0.04,
): number[] {
  if (!Number.isFinite(timeSec) || timeSec < 0) return normalizeBeatMarkers(markers ?? [])
  const time = Math.round(timeSec * 1000) / 1000
  const current = normalizeBeatMarkers(markers ?? [])
  if (current.some((item) => Math.abs(item - time) < minGapSec)) return current
  return normalizeBeatMarkers([...current, time])
}

export function removeBeatMarker(
  markers: readonly number[] | undefined,
  timeSec: number,
  toleranceSec = 0.05,
): number[] {
  const current = normalizeBeatMarkers(markers ?? [])
  if (!Number.isFinite(timeSec)) return current
  return current.filter((item) => Math.abs(item - timeSec) > toleranceSec)
}

export function clearBeatMarkers(): number[] {
  return []
}

export function nearestBeatMarker(
  markers: readonly number[] | undefined,
  timeSec: number,
): number | null {
  if (!Number.isFinite(timeSec)) return null
  const current = normalizeBeatMarkers(markers ?? [])
  let best: number | null = null
  let bestDist = Number.POSITIVE_INFINITY
  for (const item of current) {
    const dist = Math.abs(item - timeSec)
    if (dist < bestDist) {
      bestDist = dist
      best = item
    }
  }
  return best
}

/** 将时间吸附到最近节拍点（超过 toleranceSec 返回原时间） */
export function snapTimeToBeatMarker(
  markers: readonly number[] | undefined,
  timeSec: number,
  toleranceSec = 0.12,
): { timeSec: number; snapped: boolean; marker?: number } {
  const t = Number.isFinite(timeSec) ? Math.max(0, timeSec) : 0
  const nearest = nearestBeatMarker(markers, t)
  if (nearest === null) return { timeSec: t, snapped: false }
  if (Math.abs(nearest - t) <= Math.max(0, toleranceSec)) {
    return { timeSec: nearest, snapped: true, marker: nearest }
  }
  return { timeSec: t, snapped: false }
}
