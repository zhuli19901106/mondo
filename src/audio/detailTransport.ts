import { getAudioEngine } from './AudioEngine'
import { useProjectStore } from '../state/projectStore'
import type { AnyClip, AudioTrack } from './Clip'

export interface DetailClipContext {
  clip: AnyClip
  track: AudioTrack
}

export function detailClipContext(): DetailClipContext | null {
  const s = useProjectStore.getState()
  const clip = s.project.clips.find((c) => c.id === s.currentClipId)
  if (!clip) return null
  const track = s.project.tracks.find((t) => t.id === clip.trackId)
  if (!track) return null
  return { clip, track }
}

function clampLocal(clip: AnyClip, local: number): number {
  return Math.max(0, Math.min(clip.duration, local))
}

/** 详情页播放：只播放当前片段，不播放整首工程。 */
export async function playDetailClip(): Promise<boolean> {
  const ctx = detailClipContext()
  if (!ctx) return false
  const s = useProjectStore.getState()
  const { clip, track } = ctx
  const sel = s.selection && s.selection.clipId === clip.id ? s.selection : null
  const currentLocal = s.currentTime - clip.startTime
  const startLocal = sel
    ? clampLocal(clip, sel.startLocal)
    : currentLocal >= 0 && currentLocal < clip.duration
      ? currentLocal
      : 0
  const endLocal = sel ? clampLocal(clip, sel.endLocal) : clip.duration
  if (endLocal <= startLocal) return false

  const engine = getAudioEngine()
  engine.stop()
  s.setCurrentTime(clip.startTime + startLocal)
  s.clearPlayStartMarker()
  s.setPaused(false)
  await engine.playRange(
    [track],
    [clip],
    clip.startTime + startLocal,
    clip.startTime + endLocal,
    {
      tempoBpm: s.project.tempo,
      timeSig: s.project.timeSignature,
      loopStart: null,
      loopEnd: null,
    },
  )
  s.setPlaying(true)
  s.setPlayStartMarker(clip.startTime + startLocal)
  return true
}

/** 详情页定位：局部秒数转回工程时间，只 seek 当前片段。 */
export function seekDetailClip(localSec: number): void {
  const ctx = detailClipContext()
  if (!ctx) return
  const s = useProjectStore.getState()
  const { clip, track } = ctx
  const local = clampLocal(clip, localSec)
  const projectTime = clip.startTime + local
  s.setCurrentTime(projectTime)
  s.setPaused(false)
  s.clearPlayStartMarker()
  void getAudioEngine().seek([track], [clip], projectTime)
}
