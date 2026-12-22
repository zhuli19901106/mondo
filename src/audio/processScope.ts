// R0-BU：Process 作用域解析（当前片段 / 所选音频片段 / 当前轨全部音频片段）。纯函数，供对话框与单测使用。

export type ProcessScopeMode = 'current' | 'selected' | 'track'

export interface ProcessScopeClip {
  id: string
  kind: string
  trackId: string
  startTime: number
}

export function resolveProcessTargetClipIds(
  mode: ProcessScopeMode,
  anchorClipId: string | null,
  clips: readonly ProcessScopeClip[],
  selectedClipIds: readonly string[],
): string[] {
  const audioClips = clips.filter((clip) => clip.kind === 'audio')
  const audioById = new Map(audioClips.map((clip) => [clip.id, clip]))
  const fallback = anchorClipId && audioById.has(anchorClipId) ? [anchorClipId] : []
  if (mode === 'current') return fallback
  if (mode === 'selected') {
    const seen = new Set<string>()
    const out: string[] = []
    for (const id of selectedClipIds) {
      if (seen.has(id) || !audioById.has(id)) continue
      seen.add(id)
      out.push(id)
    }
    return out.length > 0 ? out : fallback
  }
  if (!anchorClipId) return []
  const anchor = audioById.get(anchorClipId)
  if (!anchor) return []
  return audioClips
    .filter((clip) => clip.trackId === anchor.trackId)
    .slice()
    .sort((a, b) => a.startTime - b.startTime)
    .map((clip) => clip.id)
}
