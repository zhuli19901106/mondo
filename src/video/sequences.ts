// R2-F/G：多序列/多时间线（当前活动序列使用 Project.canvas/visualTracks/visualClips
// 与 Project.tracks/clips；其余序列快照保存在 Project.visualSequences，包含视觉与音频/MIDI 域；
// 工程媒体池仍为工程级共享）。
import { isAudioClip, type AnyClip, type AudioTrack } from '../audio/Clip'
import type { Project } from '../audio/Clip'
import { cloneVisualClip, normalizeCanvasSettings, type VisualSequence } from './model'

export const DEFAULT_VISUAL_SEQUENCE_ID = 'seq_main'
export const DEFAULT_VISUAL_SEQUENCE_NAME = '主序列'
export const MAX_VISUAL_SEQUENCES = 9

export interface VisualSequenceSummary {
  id: string
  name: string
  active: boolean
  trackCount: number
  clipCount: number
  audioTrackCount: number
  audioClipCount: number
  midiClipCount: number
  durationSec: number
}

/** 快照用克隆：剥离 AudioBuffer（由引擎缓存/切换时按 filePath 重新附着），MIDI notes 深拷贝 */
export function cloneAudioClipForSequence(clip: AnyClip): AnyClip {
  if (isAudioClip(clip)) {
    const { buffer: _buffer, ...rest } = clip
    return { ...rest }
  }
  return {
    ...clip,
    notes: clip.notes.map((note) => ({ ...note })),
  }
}

export function cloneAudioTrackForSequence(track: AudioTrack): AudioTrack {
  return {
    ...track,
    effects: track.effects?.map((effect) => ({
      ...effect,
      params: { ...effect.params },
    })),
    sends: track.sends ? { ...track.sends } : undefined,
    automation: track.automation?.map((lane) => ({
      ...lane,
      points: lane.points.map((point) => ({ ...point })),
    })),
    instrument: track.instrument ? { ...track.instrument } : undefined,
    sampler: track.sampler ? { ...track.sampler } : undefined,
  }
}

export function cloneAudioClipsForSequence(clips: readonly AnyClip[]): AnyClip[] {
  return clips.map((clip) => cloneAudioClipForSequence(clip))
}

export function cloneAudioTracksForSequence(tracks: readonly AudioTrack[]): AudioTrack[] {
  return tracks.map((track) => cloneAudioTrackForSequence(track))
}

function cloneSequence(sequence: VisualSequence): VisualSequence {
  return {
    id: sequence.id,
    name: sequence.name,
    canvas: { ...sequence.canvas },
    tracks: sequence.tracks.map((track) => ({ ...track })),
    clips: sequence.clips.map((clip) => cloneVisualClip(clip)),
    audioTracks: cloneAudioTracksForSequence(sequence.audioTracks ?? []),
    audioClips: cloneAudioClipsForSequence(sequence.audioClips ?? []),
  }
}

function activeIdOf(project: Project): string {
  return project.activeSequenceId?.trim() || DEFAULT_VISUAL_SEQUENCE_ID
}

function activeNameOf(project: Project): string {
  return project.activeSequenceName?.trim() || DEFAULT_VISUAL_SEQUENCE_NAME
}

function inactiveOf(project: Project): VisualSequence[] {
  return (project.visualSequences ?? []).filter((item) => item.id !== activeIdOf(project))
}

function activeSnapshot(project: Project): VisualSequence {
  return {
    id: activeIdOf(project),
    name: activeNameOf(project),
    canvas: normalizeCanvasSettings(project.canvas),
    tracks: (project.visualTracks ?? []).map((track) => ({ ...track })),
    clips: (project.visualClips ?? []).map((clip) => cloneVisualClip(clip)),
    audioTracks: cloneAudioTracksForSequence(project.tracks ?? []),
    audioClips: cloneAudioClipsForSequence(project.clips ?? []),
  }
}

function durationOfSequence(sequence: Pick<VisualSequence, 'clips' | 'audioClips'>): number {
  let max = 0
  for (const clip of sequence.clips ?? []) {
    max = Math.max(max, clip.startTime + clip.duration)
  }
  for (const clip of sequence.audioClips ?? []) {
    max = Math.max(max, clip.startTime + clip.duration)
  }
  return max
}

function newSequenceId(existing: readonly VisualSequence[], activeId: string): string {
  let id = `seq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  let guard = 0
  while (id === activeId || existing.some((item) => item.id === id)) {
    guard += 1
    id = `seq_${Date.now().toString(36)}_${guard}_${Math.random().toString(36).slice(2, 6)}`
  }
  return id
}

function cleanName(name: string | undefined, fallback: string): string {
  const trimmed = (name ?? '').trim().slice(0, 80)
  return trimmed || fallback
}

export function listVisualSequences(project: Project): VisualSequenceSummary[] {
  const active = activeSnapshot(project)
  const all = [active, ...inactiveOf(project)]
  return all.map((sequence, index) => {
    const audioClips = sequence.audioClips ?? []
    const audioClipCount = audioClips.filter((clip) => isAudioClip(clip)).length
    return {
      id: sequence.id,
      name: sequence.name,
      active: index === 0,
      trackCount: sequence.tracks.length,
      clipCount: sequence.clips.length,
      audioTrackCount: (sequence.audioTracks ?? []).length,
      audioClipCount,
      midiClipCount: Math.max(0, audioClips.length - audioClipCount),
      durationSec: Math.round(durationOfSequence(sequence) * 1000) / 1000,
    }
  })
}

export interface VisualSequenceMutationResult {
  ok: boolean
  error?: string
  project?: Project
  sequenceId?: string
}

export function createVisualSequence(
  project: Project,
  input: { name?: string; copyCurrent?: boolean } = {},
): VisualSequenceMutationResult {
  const activeId = activeIdOf(project)
  const inactive = inactiveOf(project)
  if (inactive.length + 1 >= MAX_VISUAL_SEQUENCES) {
    return { ok: false, error: `最多支持 ${MAX_VISUAL_SEQUENCES} 个序列` }
  }
  const name = cleanName(input.name, `序列 ${inactive.length + 2}`)
  const id = newSequenceId(inactive, activeId)
  const previous = activeSnapshot(project)
  const copyCurrent = input.copyCurrent === true
  const nextCanvas = copyCurrent
    ? { ...project.canvas }
    : normalizeCanvasSettings(project.canvas)
  const nextTracks = copyCurrent ? (project.visualTracks ?? []).map((track) => ({ ...track })) : []
  const nextClips = copyCurrent
    ? (project.visualClips ?? []).map((clip) => cloneVisualClip(clip))
    : []
  const nextAudioTracks = copyCurrent
    ? cloneAudioTracksForSequence(project.tracks ?? [])
    : []
  const nextAudioClips = copyCurrent
    ? cloneAudioClipsForSequence(project.clips ?? [])
    : []
  return {
    ok: true,
    sequenceId: id,
    project: {
      ...project,
      canvas: nextCanvas,
      visualTracks: nextTracks,
      visualClips: nextClips,
      tracks: nextAudioTracks,
      clips: nextAudioClips,
      activeSequenceId: id,
      activeSequenceName: name,
      visualSequences: [...inactive, previous],
    },
  }
}

export function switchVisualSequence(
  project: Project,
  sequenceId: string,
): VisualSequenceMutationResult {
  const activeId = activeIdOf(project)
  if (sequenceId === activeId) return { ok: true, project, sequenceId }
  const inactive = inactiveOf(project)
  const target = inactive.find((item) => item.id === sequenceId)
  if (!target) return { ok: false, error: '目标序列不存在' }
  const previous = activeSnapshot(project)
  const nextInactive = inactive.map((item) => (item.id === sequenceId ? previous : item))
  return {
    ok: true,
    sequenceId,
    project: {
      ...project,
      canvas: normalizeCanvasSettings(target.canvas),
      visualTracks: target.tracks.map((track) => ({ ...track })),
      visualClips: target.clips.map((clip) => cloneVisualClip(clip)),
      tracks: cloneAudioTracksForSequence(target.audioTracks ?? []),
      clips: cloneAudioClipsForSequence(target.audioClips ?? []),
      activeSequenceId: target.id,
      activeSequenceName: target.name,
      visualSequences: nextInactive,
    },
  }
}

export function renameVisualSequence(
  project: Project,
  sequenceId: string,
  name: string,
): VisualSequenceMutationResult {
  const cleaned = name.trim().slice(0, 80)
  if (!cleaned) return { ok: false, error: '序列名称不能为空' }
  const activeId = activeIdOf(project)
  if (sequenceId === activeId) {
    if (activeNameOf(project) === cleaned) return { ok: false, error: '序列名称未变化' }
    return {
      ok: true,
      project: {
        ...project,
        activeSequenceId: activeId,
        activeSequenceName: cleaned,
      },
    }
  }
  const inactive = inactiveOf(project)
  const target = inactive.find((item) => item.id === sequenceId)
  if (!target) return { ok: false, error: '目标序列不存在' }
  if (target.name === cleaned) return { ok: false, error: '序列名称未变化' }
  return {
    ok: true,
    project: {
      ...project,
      activeSequenceId: activeId,
      activeSequenceName: activeNameOf(project),
      visualSequences: inactive.map((item) =>
        item.id === sequenceId ? { ...item, name: cleaned } : item,
      ),
    },
  }
}

export function duplicateVisualSequence(
  project: Project,
  sequenceId?: string,
): VisualSequenceMutationResult {
  const activeId = activeIdOf(project)
  const targetId = sequenceId ?? activeId
  const inactive = inactiveOf(project)
  if (inactive.length + 1 >= MAX_VISUAL_SEQUENCES) {
    return { ok: false, error: `最多支持 ${MAX_VISUAL_SEQUENCES} 个序列` }
  }
  const source =
    targetId === activeId ? activeSnapshot(project) : inactive.find((item) => item.id === targetId)
  if (!source) return { ok: false, error: '源序列不存在' }
  const id = newSequenceId(inactive, activeId)
  const copy = cloneSequence(source)
  copy.id = id
  copy.name = cleanName(`${source.name} 副本`, `序列 ${inactive.length + 2}`)
  const withActiveMeta =
    project.activeSequenceId && project.activeSequenceName
      ? project
      : {
          ...project,
          activeSequenceId: activeId,
          activeSequenceName: activeNameOf(project),
        }
  return {
    ok: true,
    sequenceId: id,
    project: {
      ...withActiveMeta,
      visualSequences: [...inactive, copy],
    },
  }
}

export function deleteVisualSequence(
  project: Project,
  sequenceId: string,
): VisualSequenceMutationResult {
  if (sequenceId === activeIdOf(project)) {
    return { ok: false, error: '不能删除当前序列；请先切换到其他序列' }
  }
  const inactive = inactiveOf(project)
  if (!inactive.some((item) => item.id === sequenceId)) {
    return { ok: false, error: '目标序列不存在' }
  }
  return {
    ok: true,
    project: {
      ...project,
      visualSequences: inactive.filter((item) => item.id !== sequenceId),
    },
  }
}
