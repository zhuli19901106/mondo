import {
  Project,
  AudioTrack,
  AnyClip,
  AudioClip,
  MidiClip,
  MidiNote,
  TrackKind,
  ClipGroup,
  InstrumentRef,
  isAudioClip,
  type TimeSignature,
  type ProjectKey,
} from '../audio/Clip'

// L8 schema v7：加拍号 / 调号 / 节拍器开关
export const PROJECT_SCHEMA_VERSION = 7

export interface PersistedInstrument {
  source: string
  program: number
  name?: string
}

export interface PersistedUi {
  trackHeight?: 'S' | 'M' | 'L'
  /** L7 */
  view?: 'arrange' | 'detail' | 'mixer'
  reverbBusEnabled?: boolean
  reverbBusLevel?: number
}

export interface PersistedTrackSends {
  reverb?: number
}

export interface PersistedSnapping {
  grid?: boolean
  clipEdges?: boolean
  playhead?: boolean
}

export interface PersistedMedia {
  file: string
  name: string
  sampleRate: number
  numChannels: number
  length: number
}

export interface PersistedClip {
  id: string
  mediaId: string
  name: string
  startTime: number
  duration: number
  offset: number
  gain: number
  /** L6 v3 */
  color?: string
  locked?: boolean
}

export interface PersistedMidiClip {
  id: string
  name: string
  startTime: number
  duration: number
  notes: MidiNote[]
  /** L6 v3 */
  color?: string
  locked?: boolean
}

export interface PersistedTrack {
  id: string
  kind: TrackKind
  name: string
  color: string
  gain: number
  pan: number
  muted: boolean
  solo: boolean
  armed?: boolean
  /** L7: MIDI 音色引用 */
  instrument?: PersistedInstrument
  /** L7: per-track sends */
  sends?: PersistedTrackSends
  clips: PersistedClip[]
}

export interface PersistedGroup {
  id: string
  name: string
  clipIds: string[]
  color?: string
}

export interface PersistedProject {
  version: number
  name: string
  sampleRate: number
  tempo: number
  duration: number
  media: Record<string, PersistedMedia>
  tracks: PersistedTrack[]
  // v2 新增
  midiClips: { trackId: string; clip: PersistedMidiClip }[]
  // v3 新增
  groups?: PersistedGroup[]
  // v5 新增
  ui?: PersistedUi
  snapping?: PersistedSnapping
  favorites?: string[]
  // v7 新增
  timeSignature?: TimeSignature
  key?: ProjectKey
  metronomeEnabled?: boolean
}

export interface MediaBufferEntry {
  mediaId: string
  name: string
  buffer: ArrayBuffer
}

export function toPersisted(
  project: Project,
  mediaEntries: Record<string, MediaBufferEntry>,
  opts?: { ui?: PersistedUi; snapping?: PersistedSnapping; favorites?: string[] },
): PersistedProject {
  const mediaOut: Record<string, PersistedMedia> = {}
  let maxEnd = 0
  for (const id of Object.keys(mediaEntries)) {
    const entry = mediaEntries[id]
    if (!entry) continue
    mediaOut[id] = {
      file: `media/${id}.wav`,
      name: entry.name,
      sampleRate: 0,
      numChannels: 0,
      length: entry.buffer.byteLength,
    }
  }
  for (const clip of project.clips) {
    const end = clip.startTime + clip.duration
    if (end > maxEnd) maxEnd = end
  }
  const clipsByTrack = new Map<string, AudioClip[]>()
  const midiByTrack = new Map<string, MidiClip[]>()
  for (const clip of project.clips) {
    if (isAudioClip(clip)) {
      const arr = clipsByTrack.get(clip.trackId) ?? []
      arr.push(clip)
      clipsByTrack.set(clip.trackId, arr)
    } else {
      const arr = midiByTrack.get(clip.trackId) ?? []
      arr.push(clip)
      midiByTrack.set(clip.trackId, arr)
    }
  }
  const persistedTracks: PersistedTrack[] = project.tracks.map((track) => {
    const clips = clipsByTrack.get(track.id) ?? []
    return {
      id: track.id,
      kind: track.kind,
      name: track.name,
      color: track.color,
      gain: track.gain,
      pan: track.pan,
      muted: track.muted,
      solo: track.solo,
      armed: track.armed,
      instrument: track.instrument
        ? {
            source: track.instrument.source,
            program: track.instrument.program,
            name: track.instrument.name,
          }
        : undefined,
      sends: track.sends
        ? { reverb: track.sends.reverb ?? 0 }
        : undefined,
      clips: clips.map((c) => ({
        id: c.id,
        mediaId: c.filePath,
        name: c.name,
        startTime: c.startTime,
        duration: c.duration,
        offset: c.offset,
        gain: c.gain,
        color: c.color,
        locked: c.locked,
      })),
    }
  })
  const midiClips: { trackId: string; clip: PersistedMidiClip }[] = []
  for (const [trackId, list] of midiByTrack.entries()) {
    for (const c of list) {
      midiClips.push({
        trackId,
        clip: {
          id: c.id,
          name: c.name,
          startTime: c.startTime,
          duration: c.duration,
          notes: c.notes,
          color: c.color,
          locked: c.locked,
        },
      })
    }
  }
  const groups: PersistedGroup[] = (project.groups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    clipIds: g.clipIds,
    color: g.color,
  }))
  return {
    version: PROJECT_SCHEMA_VERSION,
    name: project.name,
    sampleRate: project.sampleRate,
    tempo: project.tempo,
    duration: maxEnd,
    media: mediaOut,
    tracks: persistedTracks,
    midiClips,
    groups,
    ui: opts?.ui,
    snapping: opts?.snapping,
    favorites: opts?.favorites,
    timeSignature: project.timeSignature,
    key: project.key,
    metronomeEnabled: project.metronomeEnabled,
  }
}

export function fromPersisted(
  persisted: PersistedProject,
  mediaBuffers: Record<string, AudioBuffer>,
): { project: Project; ui: { trackHeight: 'S' | 'M' | 'L'; view: 'arrange' | 'detail' | 'mixer'; reverbBusEnabled: boolean; reverbBusLevel: number }; snapping: { grid: boolean; clipEdges: boolean; playhead: boolean }; favorites: string[] } {
  // v1 → v2 → v3 → v4 → v5 → v6 → v7 迁移
  const m1 = migrateV1ToV2(persisted)
  const m3 = migrateV2ToV3(m1)
  const m4 = migrateV3ToV4(m3)
  const m5 = migrateV4ToV5(m4)
  const m6 = migrateV5ToV6(m5)
  const m7 = migrateV6ToV7(m6)
  const tracks: AudioTrack[] = []
  const clips: AnyClip[] = []
  for (const pt of m6.tracks) {
    const instrument: InstrumentRef | undefined = pt.instrument
      ? {
          source: pt.instrument.source,
          program: pt.instrument.program,
          name: pt.instrument.name,
        }
      : undefined
    tracks.push({
      kind: pt.kind,
      id: pt.id,
      name: pt.name,
      color: pt.color,
      gain: pt.gain,
      pan: pt.pan,
      muted: pt.muted,
      solo: pt.solo,
      armed: pt.armed,
      instrument,
      sends: pt.sends ? { reverb: pt.sends.reverb ?? 0 } : undefined,
    })
    for (const pc of pt.clips) {
      const buffer = mediaBuffers[pc.mediaId]
      const clip: AudioClip = {
        kind: 'audio',
        id: pc.id,
        trackId: pt.id,
        name: pc.name,
        filePath: pc.mediaId,
        startTime: pc.startTime,
        duration: pc.duration,
        offset: pc.offset,
        gain: pc.gain,
        buffer,
        color: pc.color,
        locked: pc.locked,
      }
      clips.push(clip)
    }
  }
  for (const { trackId, clip: mc } of m5.midiClips) {
    clips.push({
      kind: 'midi',
      id: mc.id,
      trackId,
      name: mc.name,
      startTime: mc.startTime,
      duration: mc.duration,
      notes: mc.notes,
      color: mc.color,
      locked: mc.locked,
    })
  }
  const groups: ClipGroup[] = (m5.groups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    clipIds: g.clipIds,
    color: g.color,
  }))
  return {
    project: {
      name: m7.name,
      sampleRate: m7.sampleRate,
      tempo: m7.tempo,
      timeSignature: m7.timeSignature ?? '4/4',
      key: m7.key ?? { root: 'C', mode: 'major' },
      metronomeEnabled: m7.metronomeEnabled ?? false,
      tracks,
      clips,
      groups,
    },
    ui: {
      trackHeight: m5.ui?.trackHeight ?? 'M',
      view: m5.ui?.view ?? 'arrange',
      reverbBusEnabled: m5.ui?.reverbBusEnabled ?? true,
      reverbBusLevel: m5.ui?.reverbBusLevel ?? 0.5,
    },
    snapping: {
      grid: m5.snapping?.grid ?? true,
      clipEdges: m5.snapping?.clipEdges ?? true,
      playhead: m5.snapping?.playhead ?? false,
    },
    favorites: m5.favorites ?? [],
  }
}

// 把 v1 形状（无 kind / 无 midiClips）升级到 v2
function migrateV1ToV2(p: PersistedProject): PersistedProject {
  if (p.version >= 2) return p
  return {
    ...p,
    version: 2,
    tracks: p.tracks.map((t) => ({ ...t, kind: 'audio' as TrackKind })),
    midiClips: [],
  }
}

// 把 v2 升级到 v3：补 groups: []
function migrateV2ToV3(p: PersistedProject): PersistedProject {
  if (p.version >= 3) return p
  return {
    ...p,
    version: 3,
    groups: [],
  }
}

// v3 → v4: 保留效应 effects（phase 4 引入；这里仅保证不丢字段）
function migrateV3ToV4(p: PersistedProject): PersistedProject {
  if (p.version >= 4) return p
  return { ...p, version: 4 }
}

// v4 → v5: 补 ui / snapping / favorites 三个可选字段
function migrateV4ToV5(p: PersistedProject): PersistedProject {
  if (p.version >= 5) return p
  return {
    ...p,
    version: 5,
    ui: p.ui ?? { trackHeight: 'M' },
    snapping: p.snapping ?? { grid: true, clipEdges: true, playhead: false },
    favorites: p.favorites ?? [],
  }
}

// v5 → v6: 补 track.instrument（默认 undefined，前向兼容）
function migrateV5ToV6(p: PersistedProject): PersistedProject {
  if (p.version >= 6) return p
  return {
    ...p,
    version: 6,
    tracks: p.tracks.map((t) => ({ ...t, instrument: t.instrument ?? undefined })),
  }
}

// v6 → v7: 补拍号 / 调号 / 节拍器开关
function migrateV6ToV7(p: PersistedProject): PersistedProject {
  if (p.version >= 7) return p
  return {
    ...p,
    version: 7,
    timeSignature: '4/4',
    key: { root: 'C', mode: 'major' },
    metronomeEnabled: false,
  }
}

export function emptyMediaBufferEntry(): MediaBufferEntry {
  return { mediaId: '', name: '', buffer: new ArrayBuffer(0) }
}
