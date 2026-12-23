// R2-D3：基础多机位手动切换（纯函数；按切点把多个机位源编排为输出片段）
export interface MulticamSource {
  id: string
  name: string
  mediaId: string
  durationSec: number
  sourceInSec: number
  speed?: number
}

export interface MulticamSwitchPoint {
  timeSec: number
  sourceIndex: number
}

export interface MulticamSegment {
  sourceIndex: number
  startSec: number
  durationSec: number
  sourceInSec: number
  sourceName: string
  mediaId: string
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

export function multicamDuration(sources: readonly MulticamSource[]): number {
  return sources.reduce((max, source) => Math.max(max, source.durationSec), 0)
}

export function normalizeMulticamSwitches(
  switches: readonly MulticamSwitchPoint[],
  sourceCount: number,
  maxDurationSec: number,
): MulticamSwitchPoint[] {
  if (sourceCount <= 0 || maxDurationSec <= 0) return []
  const points: MulticamSwitchPoint[] = []
  for (const item of switches) {
    if (!Number.isFinite(item.timeSec)) continue
    const timeSec = round3(Math.max(0, Math.min(maxDurationSec, item.timeSec)))
    const sourceIndex = Math.max(
      0,
      Math.min(sourceCount - 1, Math.round(item.sourceIndex) || 0),
    )
    points.push({ timeSec, sourceIndex })
  }
  if (points.length === 0) return [{ timeSec: 0, sourceIndex: 0 }]
  points.sort((a, b) => a.timeSec - b.timeSec || a.sourceIndex - b.sourceIndex)
  const dedup: MulticamSwitchPoint[] = []
  for (const point of points) {
    const last = dedup[dedup.length - 1]
    if (last && Math.abs(last.timeSec - point.timeSec) < 0.001) dedup[dedup.length - 1] = point
    else dedup.push(point)
  }
  if (dedup[0]!.timeSec > 0.001) dedup.unshift({ timeSec: 0, sourceIndex: dedup[0]!.sourceIndex })
  else dedup[0] = { ...dedup[0]!, timeSec: 0 }
  return dedup
}

export function upsertMulticamSwitch(
  switches: readonly MulticamSwitchPoint[],
  timeSec: number,
  sourceIndex: number,
  sourceCount: number,
  maxDurationSec: number,
): MulticamSwitchPoint[] {
  const clampedTime = round3(Math.max(0, Math.min(maxDurationSec, timeSec)))
  const next = switches.filter((point) => Math.abs(point.timeSec - clampedTime) >= 0.001)
  next.push({ timeSec: clampedTime, sourceIndex })
  return normalizeMulticamSwitches(next, sourceCount, maxDurationSec)
}

export function buildMulticamSegments(
  sources: readonly MulticamSource[],
  switches: readonly MulticamSwitchPoint[],
): MulticamSegment[] {
  if (sources.length === 0) return []
  const duration = multicamDuration(sources)
  if (!(duration > 0)) return []
  const normalized = normalizeMulticamSwitches(switches, sources.length, duration)
  const segments: MulticamSegment[] = []
  for (let index = 0; index < normalized.length; index += 1) {
    const point = normalized[index]!
    const next = normalized[index + 1]
    const endLimit = next ? next.timeSec : duration
    const source = sources[point.sourceIndex]
    if (!source) continue
    const startSec = point.timeSec
    const rate = source.speed && source.speed > 0 ? source.speed : 1
    const mappedIn = (source.sourceInSec ?? 0) + startSec * rate
    const sourceAvailable = Math.max(0, source.durationSec - mappedIn)
    const durationSec = round3(
      Math.min(endLimit - startSec, sourceAvailable / Math.max(0.01, rate), duration - startSec),
    )
    if (!(durationSec > 0.001)) continue
    segments.push({
      sourceIndex: point.sourceIndex,
      startSec: round3(startSec),
      durationSec,
      sourceInSec: round3(mappedIn),
      sourceName: source.name,
      mediaId: source.mediaId,
    })
  }
  return segments
}
