// R2-D：复合片段/预合成纯函数（聚集选定片段为预合成、内部时间线编辑辅助、嵌套内嵌音频展开）
import {
  cloneVisualClip,
  createVisualClip,
  genVisualId,
  normalizePrecomps,
  type CanvasSettings,
  type PrecompDefinition,
  type VisualClip,
  type VisualTrack,
} from './model'

export interface CompoundTimelineState {
  canvas: CanvasSettings
  tracks: VisualTrack[]
  clips: VisualClip[]
  precomps?: PrecompDefinition[]
}

export interface CreateCompoundResult {
  ok: boolean
  error?: string
  state?: CompoundTimelineState
  precomp?: PrecompDefinition
  clipId?: string
}

/**
 * 将选定片段打包为一个新的复合片段（预合成）。
 * - 选定片段的原始时间范围成为复合片段时长；内部片段相对预合成起点平移；
 * - 原片段从主时间线移除，新增 kind='compound' 的片段占用原轨道与时间范围；
 * - 内部素材/字幕/调整层/效果参数完整保留；外层变换/蒙版/调色/转场可继续叠加。
 */
export function createCompoundFromClips(
  state: CompoundTimelineState,
  clipIds: readonly string[],
  name?: string,
): CreateCompoundResult {
  const uniqueIds = Array.from(new Set(clipIds.filter(Boolean)))
  if (uniqueIds.length === 0) return { ok: false, error: '未选择片段' }
  const selected: VisualClip[] = []
  for (const id of uniqueIds) {
    const clip = state.clips.find((item) => item.id === id)
    if (!clip) return { ok: false, error: `片段不存在：${id}` }
    const track = state.tracks.find((item) => item.id === clip.trackId)
    if (clip.locked === true || track?.locked === true) {
      return { ok: false, error: `片段或所在轨道已锁定：${clip.name}` }
    }
    selected.push(clip)
  }
  const withVideoTrack = selected.find((clip) => {
    const track = state.tracks.find((item) => item.id === clip.trackId)
    return track ? track.kind === 'video' : false
  })
  if (!withVideoTrack) {
    return { ok: false, error: '复合片段至少需要包含一个视频轨片段' }
  }
  const minStart = Math.min(...selected.map((clip) => clip.startTime))
  const maxEnd = Math.max(...selected.map((clip) => clip.startTime + clip.duration))
  const duration = Math.max(0.001, Math.round((maxEnd - minStart) * 1000) / 1000)
  if (!Number.isFinite(duration) || duration <= 0) {
    return { ok: false, error: '选定片段时长无效' }
  }
  const existingPrecomps = normalizePrecomps(state.precomps)
  const precompId = `precomp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  const precompName = (name ?? '').trim().slice(0, 80) || `复合片段 ${existingPrecomps.length + 1}`
  const usedTrackIds = new Set(selected.map((clip) => clip.trackId))
  const precompTracks: VisualTrack[] = state.tracks
    .filter((track) => usedTrackIds.has(track.id))
    .map((track) => ({
      id: track.id,
      kind: track.kind,
      name: track.name,
      ...(track.color ? { color: track.color } : {}),
      // 预合成内部轨道不继承主时间线锁定，便于内部编辑
    }))
  const precompClips: VisualClip[] = selected.map((clip) =>
    cloneVisualClip({
      ...clip,
      id: genVisualId('vclip'),
      startTime: Math.max(0, Math.round((clip.startTime - minStart) * 1000) / 1000),
    }),
  )
  const precomp: PrecompDefinition = {
    id: precompId,
    name: precompName,
    canvas: { ...state.canvas },
    tracks: precompTracks,
    clips: precompClips,
  }
  const removedIds = new Set(selected.map((clip) => clip.id))
  const compoundClip = createVisualClip({
    trackId: withVideoTrack.trackId,
    kind: 'compound',
    name: precompName,
    startTime: Math.round(minStart * 1000) / 1000,
    duration,
    sourceIn: 0,
    precompId,
  })
  const nextState: CompoundTimelineState = {
    ...state,
    clips: [...state.clips.filter((clip) => !removedIds.has(clip.id)), compoundClip],
    precomps: [...existingPrecomps, precomp],
  }
  return { ok: true, state: nextState, precomp, clipId: compoundClip.id }
}

/** 删除复合片段后清理不再被任何复合片段引用的孤立预合成（可选整理；不自动删除用户数据） */
export function pruneOrphanPrecomps(
  precomps: readonly PrecompDefinition[] | undefined,
  clips: readonly VisualClip[],
): PrecompDefinition[] {
  const referenced = new Set<string>()
  const visit = (list: readonly VisualClip[], active: Set<string>, seen: Set<string>) => {
    for (const clip of list) {
      if (clip.kind !== 'compound' || !clip.precompId) continue
      referenced.add(clip.precompId)
      if (active.has(clip.precompId) || seen.has(clip.precompId)) continue
      const precomp = (precomps ?? []).find((item) => item.id === clip.precompId)
      if (!precomp) continue
      const nextActive = new Set(active)
      nextActive.add(precomp.id)
      const nextSeen = new Set(seen)
      nextSeen.add(precomp.id)
      visit(precomp.clips, nextActive, nextSeen)
    }
  }
  visit(clips, new Set(), new Set())
  return (precomps ?? []).filter((item) => referenced.has(item.id))
}

interface AudioExpandContext {
  prefix: string
  toTimeline: (nestedTime: number) => number
  windowStart: number
  windowEnd: number
  active: Set<string>
  depth: number
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

/**
 * 展开视觉时间线中所有可发声的视频片段（包含复合片段内部的视频片段，按复合片段时间窗口裁切）。
 * 仅用于导出内嵌音频/判断可听音轨，不改变工程数据。
 */
export function collectVisualAudioClips(project: {
  visualClips?: VisualClip[]
  precomps?: PrecompDefinition[]
}): VisualClip[] {
  const out: VisualClip[] = []
  const precomps = project.precomps ?? []

  const visitVideo = (clip: VisualClip, ctx: AudioExpandContext): void => {
    const mappedStart = ctx.toTimeline(clip.startTime)
    const mappedEnd = ctx.toTimeline(clip.startTime + clip.duration)
    const start = Math.max(ctx.windowStart, mappedStart)
    const end = Math.min(ctx.windowEnd, mappedEnd)
    if (!(end - start > 0.0005)) return
    const trimStart = Math.max(0, start - mappedStart)
    const speed = clip.speed && clip.speed > 0 ? clip.speed : 1
    const next = cloneVisualClip(clip)
    next.id = `${ctx.prefix}${clip.id}`
    next.startTime = round3(start)
    next.duration = round3(end - start)
    next.sourceIn = round3(
      Math.max(0, (clip.sourceIn ?? 0) + (clip.reverse === true ? 0 : trimStart * speed)),
    )
    delete next.linkedAudioClipId
    out.push(next)
  }

  const visitList = (clips: readonly VisualClip[], ctx: AudioExpandContext): void => {
    if (ctx.depth > 4) return
    for (const clip of clips) {
      if (clip.kind === 'video') {
        visitVideo(clip, ctx)
        continue
      }
      if (clip.kind !== 'compound' || !clip.precompId) continue
      if (ctx.active.has(clip.precompId)) continue
      const precomp = precomps.find((item) => item.id === clip.precompId)
      if (!precomp) continue
      const compStart = ctx.toTimeline(clip.startTime)
      const compEnd = ctx.toTimeline(clip.startTime + clip.duration)
      const base = compStart - (clip.sourceIn ?? 0)
      const active = new Set(ctx.active)
      active.add(precomp.id)
      visitList(precomp.clips, {
        prefix: `${ctx.prefix}${clip.id}/`,
        toTimeline: (nestedTime) => base + nestedTime,
        windowStart: Math.max(ctx.windowStart, compStart),
        windowEnd: Math.min(ctx.windowEnd, compEnd),
        active,
        depth: ctx.depth + 1,
      })
    }
  }

  visitList(project.visualClips ?? [], {
    prefix: '',
    toTimeline: (t) => t,
    windowStart: 0,
    windowEnd: Number.POSITIVE_INFINITY,
    active: new Set(),
    depth: 0,
  })
  return out
}
