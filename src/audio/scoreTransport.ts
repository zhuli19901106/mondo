// 乐谱工作区播放/定位辅助（A1）：播放当前乐谱片段区间（含其他轨同步伴奏），支持小节循环。
// 与详情页的“只播放当前轨/片段”不同：乐谱页播放整工程在该片段区间内的内容。

import { getAudioEngine } from './AudioEngine'
import type { AudioTrack, MidiClip } from './Clip'
import { useProjectStore } from '../state/projectStore'

export interface ScoreClipContext {
  clip: MidiClip
  track: AudioTrack
}

export function scoreClipContext(): ScoreClipContext | null {
  const s = useProjectStore.getState()
  const clip = s.project.clips.find((c) => c.id === s.currentClipId)
  if (!clip || clip.kind !== 'midi') return null
  const track = s.project.tracks.find((t) => t.id === clip.trackId)
  if (!track) return null
  return { clip, track }
}

export function clampScoreClipTime(clip: MidiClip, projectTime: number): number {
  const start = clip.startTime
  const end = start + clip.duration
  if (!Number.isFinite(projectTime)) return start
  return Math.max(start, Math.min(end, projectTime))
}

function activeScoreLoop(
  clip: MidiClip,
  loopStart: number | null,
  loopEnd: number | null,
): { start: number; end: number } | null {
  if (loopStart === null || loopEnd === null) return null
  if (loopEnd - loopStart < 0.05) return null
  const clipStart = clip.startTime
  const clipEnd = clipStart + clip.duration
  const start = Math.max(loopStart, clipStart)
  const end = Math.min(loopEnd, clipEnd)
  if (end - start < 0.05) return null
  return { start, end }
}

/** 播放当前乐谱片段区间；若存在落在片段内的 loop 则循环该区间。 */
export async function playScoreClip(startProjectSec?: number): Promise<boolean> {
  const ctx = scoreClipContext()
  if (!ctx) return false
  const state = useProjectStore.getState()
  const { clip } = ctx
  const clipStart = clip.startTime
  const clipEnd = clipStart + clip.duration
  let from = startProjectSec ?? state.currentTime
  if (!Number.isFinite(from) || from < clipStart || from >= clipEnd - 0.001) from = clipStart
  const loop = activeScoreLoop(clip, state.loopStart, state.loopEnd)
  const engine = getAudioEngine()
  engine.stop()
  state.setCurrentTime(from)
  state.clearPlayStartMarker()
  state.setPaused(false)
  try {
    if (loop) {
      await engine.play(state.project.tracks, state.project.clips, from, {
        tempoBpm: state.project.tempo,
        timeSig: state.project.timeSignature,
        loopStart: loop.start,
        loopEnd: loop.end,
      })
    } else {
      await engine.playRange(state.project.tracks, state.project.clips, from, clipEnd, {
        tempoBpm: state.project.tempo,
        timeSig: state.project.timeSignature,
      })
    }
  } catch (err) {
    state.setPlaying(false)
    state.setPaused(false)
    throw err
  }
  state.setPlaying(true)
  state.setPaused(false)
  state.setPlayStartMarker(from)
  return true
}

/** 定位乐谱片段内工程时间；若正在播放则按新位置重启片段区间播放。 */
export function seekScoreClip(projectTime: number): void {
  const ctx = scoreClipContext()
  if (!ctx) return
  const state = useProjectStore.getState()
  const { clip } = ctx
  const target = clampScoreClipTime(clip, projectTime)
  const engine = getAudioEngine()
  state.setCurrentTime(target)
  state.setPaused(false)
  state.clearPlayStartMarker()
  if (engine.isPlaying) {
    void playScoreClip(target).catch(() => {
      useProjectStore.getState().setPlaying(false)
      useProjectStore.getState().setPaused(false)
    })
  } else {
    void engine.seek(state.project.tracks, state.project.clips, target)
  }
}
