// 演奏台 B4-2c 轨道自动化手动编辑器宿主：
// 监听轨道头 AUTO 按钮事件，打开 AutomationDialog(mode="track")，支持任意存在轨道（音频轨 / MIDI 轨）
// 手动编辑音量/声像自动化（曲线点击加点/拖动/平滑/量化/试听/接受），接受走 acceptTrackAutomation 单次提交。

import { useEffect, useState } from 'react'
import type { AudioTrack, TrackAutomationLane } from '../../audio/Clip'
import {
  normalizeTrackAutomation,
  TRACK_AUTOMATION_PARAMETERS,
} from '../../audio/automation'
import { useProjectStore } from '../../state/projectStore'
import type { PerformanceAutomationTake } from '../../performance/automationRecorder'
import type { InstrumentPreset } from '../../performance/events'
import { AutomationDialog } from './AutomationDialog'

function ensureEditableLanes(track: AudioTrack): TrackAutomationLane[] {
  const normalized = normalizeTrackAutomation(track.automation)
  return TRACK_AUTOMATION_PARAMETERS.map((parameter) => {
    const existing = normalized.find((lane) => lane.parameter === parameter)
    return existing
      ? { parameter, points: existing.points.map((point) => ({ ...point })) }
      : { parameter, points: [] }
  })
}

function presetForTrack(track: AudioTrack): InstrumentPreset {
  let kind: InstrumentPreset['kind'] = 'synth'
  if (track.drumKit) kind = 'drumKit'
  else if (track.sampler) kind = 'sampler'
  else if (track.instrument && !track.instrument.source.startsWith('built-in:')) kind = 'sf2'
  return {
    id: `track-auto:${track.id}`,
    name: track.name,
    kind,
    trackId: track.id,
    surface: track.kind === 'audio' ? 'keys' : kind === 'drumKit' ? 'pads' : 'keys',
    source: track.instrument?.source ?? (track.drumKit ? 'gm:drums' : 'built-in:triangle'),
    program: track.instrument?.program,
    volume: Number.isFinite(track.gain) ? Math.max(0, Math.min(2, track.gain)) : 1,
    pan: Number.isFinite(track.pan) ? Math.max(-1, Math.min(1, track.pan)) : 0,
  }
}

export function TrackAutomationHost() {
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null)
  const tracks = useProjectStore((s) => s.project.tracks)
  const clips = useProjectStore((s) => s.project.clips)
  const projectTempo = useProjectStore((s) => s.project.tempo)
  const projectTimeSig = useProjectStore((s) => s.project.timeSignature)

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ trackId?: string }>).detail
      if (detail?.trackId) setEditingTrackId(detail.trackId)
    }
    window.addEventListener('mondo:openTrackAutomation', onOpen)
    return () => window.removeEventListener('mondo:openTrackAutomation', onOpen)
  }, [])

  const track = editingTrackId
    ? tracks.find((candidate) => candidate.id === editingTrackId) ?? null
    : null

  useEffect(() => {
    if (editingTrackId && !track) setEditingTrackId(null)
  }, [editingTrackId, track])

  if (!track) return null

  const lanes = ensureEditableLanes(track)
  const existingPoints = lanes.reduce((sum, lane) => sum + lane.points.length, 0)
  const trackEnd = clips
    .filter((clip) => clip.trackId === track.id)
    .reduce((max, clip) => Math.max(max, clip.startTime + clip.duration), 0)
  const lastPoint = lanes.reduce(
    (max, lane) => lane.points.reduce((inner, point) => Math.max(inner, point.timeSec), max),
    0,
  )
  const durationSec = Math.max(2, trackEnd, lastPoint + 0.5)
  const draft: PerformanceAutomationTake = {
    id: `track-auto-${track.id}`,
    targetTrackId: track.id,
    preset: presetForTrack(track),
    startTime: 0,
    durationSec,
    tempo: projectTempo,
    timeSig: projectTimeSig,
    lanes,
    pointCount: existingPoints,
    eventCount: existingPoints,
    ignoredCount: 0,
    createdAtSec: Math.floor(Date.now() / 1000),
  }

  return (
    <AutomationDialog
      key={track.id}
      mode="track"
      draft={draft}
      targetTrack={track}
      targetLabel={track.name}
      onAccept={(nextLanes) => {
        const result = useProjectStore.getState().acceptTrackAutomation({
          trackId: track.id,
          lanes: nextLanes,
        })
        if (result.ok) setEditingTrackId(null)
        return result.ok
      }}
      onClear={() => {
        const result = useProjectStore.getState().clearTrackAutomation({ trackId: track.id })
        if (result.ok) setEditingTrackId(null)
        return result.ok
      }}
      onClose={() => setEditingTrackId(null)}
    />
  )
}
