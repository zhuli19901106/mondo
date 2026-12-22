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
  SamplerSettings,
  isAudioClip,
  type EffectInstance,
  type TimeSignature,
  type ProjectKey,
  type SeedCard,
  type ChordEvent,
  type TrackAutomationLane,
  type SourceMedia,
} from '../audio/Clip'
import {
  computeMediaChecksum,
  normalizeSourceMediaTable,
  parseWavMetadata,
} from './mediaModel'
import {
  isMetronomeSoundId,
  normalizeMetronomePattern,
  type MetronomeAccent,
  type MetronomeSoundId,
} from '../audio/Metronome'
import { normalizeTrackAutomation } from '../audio/automation'

// L8 schema v7：加拍号 / 调号 / 节拍器开关
// M1 schema v8：加 masterGain / clip fade
// B4-2 schema v9：加 track automation（CC7 音量 / CC10 声像；旧工程迁移 automation 缺省为空）
// 录音输入设备 schema v10：加 track inputDeviceId（可选；旧工程默认跟随系统默认输入设备）
// R1-B schema v11：媒体提升为显式 SourceMedia（id/name/file/duration/sampleRate/channels/bitDepth/checksum），
// clip 持久化仍只引用 mediaId；旧 v1–v10 media 元数据迁移补全。
export const PROJECT_SCHEMA_VERSION = 11

function normalizePersistedInputDeviceId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed === 'default') return undefined
  return trimmed
}

export interface PersistedInstrument {
  source: string
  program: number
  name?: string
}

export interface PersistedUi {
  trackHeight?: 'S' | 'M' | 'L'
  /** L7 */
  view?: 'arrange' | 'detail' | 'score' | 'performance' | 'mixer'
  reverbBusEnabled?: boolean
  reverbBusLevel?: number
}

export interface PersistedTrackSends {
  reverb?: number
}

export interface PersistedSnapping {
  enabled?: boolean
  grid?: boolean
  clipEdges?: boolean
  playhead?: boolean
  /** M1 */
  gridDivision?: 'bar' | 'beat' | 'half' | 'sixteenth'
}

export interface PersistedSourceMedia extends SourceMedia {}

/** 兼容旧命名；v11 起与 SourceMedia 一致。 */
export type PersistedMedia = PersistedSourceMedia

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
  /** M1 v8 */
  fadeIn?: number
  fadeOut?: number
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
  /** v10: 音频轨录音输入设备 deviceId（undefined = 系统默认输入设备） */
  inputDeviceId?: string
  /** L7: MIDI 音色引用 */
  instrument?: PersistedInstrument
  /** 采样乐器 */
  sampler?: SamplerSettings
  /** 风格改编的 GM 鼓组轨 */
  drumKit?: boolean
  /** L7: per-track sends */
  sends?: PersistedTrackSends
  /** L6: 插入效果链 */
  effects?: EffectInstance[]
  /** B4-2: 轨道自动化（可选；旧工程缺省为空） */
  automation?: TrackAutomationLane[]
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
  metronomeMuted?: boolean
  metronomePattern?: MetronomeAccent[]
  metronomeSound?: MetronomeSoundId
  metronomeGain?: number
  // v8 新增
  masterGain?: number
  /** 创作工作流：种子卡与和弦轨（可选，向后兼容） */
  seeds?: SeedCard[]
  chords?: ChordEvent[]
}

export interface MediaBufferEntry {
  mediaId: string
  name: string
  buffer: ArrayBuffer
  /** R1-B：可由 AudioBuffer/编码结果直接提供的 SourceMedia 元数据（缺失时从 WAV 解析） */
  duration?: number
  sampleRate?: number
  channels?: number
  bitDepth?: number
  checksum?: string
}

function sampleBaseName(path: string): string {
  const clean = (path.split(/[?#]/)[0] ?? path).replace(/\\/g, '/')
  const base = clean.split('/').pop() ?? clean
  return decodeURIComponent(base)
}

/** 旧工程 / 换路径后，用 sample 文件名或采样名找回工程 mediaId。 */
function findSamplerMediaId(
  sampler: SamplerSettings,
  media: Record<string, { name?: string; file?: string }>,
): string | undefined {
  if (sampler.sampleMediaId) return sampler.sampleMediaId
  const base = sampleBaseName(sampler.sampleFile).toLowerCase()
  const stem = base.replace(/\.[^.]+$/, '')
  const name = sampler.sampleName.toLowerCase()
  for (const [id, entry] of Object.entries(media)) {
    const entryName = (entry.name ?? '').toLowerCase()
    const file = (entry.file ?? '').toLowerCase()
    if (entryName === name) return id
    if (stem && (id.toLowerCase().includes(stem) || file.includes(stem))) return id
    if (base && (file.includes(base) || entryName.includes(base))) return id
  }
  return undefined
}

export function toPersisted(
  project: Project,
  mediaEntries: Record<string, MediaBufferEntry>,
  opts?: {
    ui?: PersistedUi
    snapping?: PersistedSnapping
    favorites?: string[]
    /** 原始 filePath → 安全的 mediaId 映射（保存时生成） */
    mediaIdMap?: Record<string, string>
  },
): PersistedProject {
  const mediaOut: Record<string, PersistedMedia> = {}
  let maxEnd = 0
  for (const id of Object.keys(mediaEntries)) {
    const entry = mediaEntries[id]
    if (!entry) continue
    const mediaId = entry.mediaId || id
    const parsed = parseWavMetadata(entry.buffer)
    const duration =
      typeof entry.duration === 'number' && Number.isFinite(entry.duration)
        ? Math.max(0, entry.duration)
        : parsed?.duration ?? 0
    const sampleRate =
      typeof entry.sampleRate === 'number' && entry.sampleRate > 0
        ? entry.sampleRate
        : parsed?.sampleRate ?? 0
    const channels =
      typeof entry.channels === 'number' && entry.channels > 0
        ? Math.round(entry.channels)
        : parsed?.channels ?? 0
    const bitDepth =
      entry.bitDepth === 24 || entry.bitDepth === 16 ? entry.bitDepth : parsed?.bitDepth ?? 16
    const checksum =
      entry.checksum ??
      (entry.buffer.byteLength > 0 ? computeMediaChecksum(entry.buffer) : undefined)
    mediaOut[mediaId] = {
      id: mediaId,
      file: `media/${mediaId}.wav`,
      name: entry.name || mediaId,
      duration,
      sampleRate,
      channels,
      bitDepth,
      ...(checksum ? { checksum } : {}),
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
      inputDeviceId: normalizePersistedInputDeviceId(track.inputDeviceId),
      instrument: track.instrument
        ? {
            source: track.instrument.source,
            program: track.instrument.program,
            name: track.instrument.name,
          }
        : undefined,
      sampler: track.sampler
        ? {
            ...track.sampler,
            sampleMediaId:
              opts?.mediaIdMap?.[track.sampler.sampleFile] ??
              track.sampler.sampleMediaId ??
              findSamplerMediaId(track.sampler, mediaEntries),
          }
        : undefined,
      drumKit: track.drumKit,
      sends: track.sends
        ? { reverb: track.sends.reverb ?? 0 }
        : undefined,
      effects: track.effects ?? [],
      automation: (() => {
        const normalized = normalizeTrackAutomation(track.automation)
        return normalized.length > 0 ? normalized : undefined
      })(),
      clips: clips.map((c) => ({
        id: c.id,
        mediaId: opts?.mediaIdMap?.[c.filePath] ?? c.filePath,
        name: c.name,
        startTime: c.startTime,
        duration: c.duration,
        offset: c.offset,
        gain: c.gain,
        color: c.color,
        locked: c.locked,
        fadeIn: c.fadeIn,
        fadeOut: c.fadeOut,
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
  // R1-B：合并运行时媒体表（保留缺失媒体占位元数据），并按“仅持久化被引用媒体”策略清理
  for (const [runtimeId, media] of Object.entries(project.media ?? {})) {
    const persistedId = opts?.mediaIdMap?.[runtimeId] ?? runtimeId
    if (mediaOut[persistedId]) continue
    mediaOut[persistedId] = {
      id: persistedId,
      file: media.file || `media/${persistedId}.wav`,
      name: media.name || persistedId,
      duration: media.duration,
      sampleRate: media.sampleRate,
      channels: media.channels,
      ...(media.bitDepth ? { bitDepth: media.bitDepth } : {}),
      ...(media.checksum ? { checksum: media.checksum } : {}),
    }
  }
  const referencedPersistedMedia = new Set<string>()
  for (const track of persistedTracks) {
    for (const clip of track.clips) {
      if (clip.mediaId) referencedPersistedMedia.add(clip.mediaId)
    }
    const samplerId = track.sampler?.sampleMediaId
    if (samplerId) referencedPersistedMedia.add(samplerId)
  }
  for (const id of Object.keys(mediaOut)) {
    if (!referencedPersistedMedia.has(id)) delete mediaOut[id]
  }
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
    metronomeMuted: project.metronomeMuted,
    metronomePattern: project.metronomePattern,
    metronomeSound: project.metronomeSound,
    metronomeGain: project.metronomeGain,
    masterGain: project.masterGain,
    seeds: project.seeds ?? [],
    chords: project.chords ?? [],
  }
}

export function fromPersisted(
  persisted: PersistedProject,
  mediaBuffers: Record<string, AudioBuffer>,
): { project: Project; ui: { trackHeight: 'S' | 'M' | 'L'; view: 'arrange' | 'detail' | 'score' | 'performance' | 'mixer'; reverbBusEnabled: boolean; reverbBusLevel: number }; snapping: { enabled: boolean; grid: boolean; clipEdges: boolean; playhead: boolean; gridDivision: 'bar' | 'beat' | 'half' | 'sixteenth' }; favorites: string[] } {
  // v1 → v2 → v3 → v4 → v5 → v6 → v7 → v8 → v9 迁移
  const m1 = migrateV1ToV2(persisted)
  const m2 = migrateV2ToV3(m1)
  const m3 = migrateV3ToV4(m2)
  const m4 = migrateV4ToV5(m3)
  const m5 = migrateV5ToV6(m4)
  const m6 = migrateV6ToV7(m5)
  const m7 = migrateV7ToV8(m6)
  const m8 = migrateV8ToV9(m7)
  const m9 = migrateV10ToV11(migrateV9ToV10(m8))
  const tracks: AudioTrack[] = []
  const clips: AnyClip[] = []
  for (const pt of m9.tracks) {
    const instrument: InstrumentRef | undefined = pt.instrument
      ? {
          source: pt.instrument.source,
          program: pt.instrument.program,
          name: pt.instrument.name,
        }
      : undefined
    const sampler = pt.sampler
      ? {
          ...pt.sampler,
          sampleMediaId:
            pt.sampler.sampleMediaId ?? findSamplerMediaId(pt.sampler, m9.media),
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
      inputDeviceId: normalizePersistedInputDeviceId(pt.inputDeviceId),
      instrument,
      sampler,
      drumKit: pt.drumKit,
      sends: pt.sends ? { reverb: pt.sends.reverb ?? 0 } : undefined,
      effects: pt.effects ?? [],
      automation: (() => {
        const normalized = normalizeTrackAutomation(pt.automation)
        return normalized.length > 0 ? normalized : undefined
      })(),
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
        fadeIn: pc.fadeIn,
        fadeOut: pc.fadeOut,
      }
      clips.push(clip)
    }
  }
  for (const { trackId, clip: mc } of m9.midiClips) {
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
  const groups: ClipGroup[] = (m9.groups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    clipIds: g.clipIds,
    color: g.color,
  }))
  return {
    project: {
      name: m9.name,
      sampleRate: m9.sampleRate,
      tempo: m9.tempo,
      masterGain: m9.masterGain ?? 1,
      timeSignature: m9.timeSignature ?? '4/4',
      key: m9.key ?? { root: 'C', mode: 'major' },
      metronomeEnabled: m9.metronomeEnabled ?? false,
      metronomeMuted: m9.metronomeMuted ?? false,
      metronomePattern: normalizeMetronomePattern(
        m9.metronomePattern,
        m9.timeSignature ?? '4/4',
      ),
      metronomeSound: isMetronomeSoundId(m9.metronomeSound) ? m9.metronomeSound : 'beep',
      metronomeGain:
        typeof m9.metronomeGain === 'number'
          ? Math.max(0, Math.min(1.5, m9.metronomeGain))
          : 0.6,
      tracks,
      clips,
      media: { ...m9.media },
      groups,
      seeds: m9.seeds ?? [],
      chords: m9.chords ?? [],
    },
    ui: {
      trackHeight: m9.ui?.trackHeight ?? 'M',
      view: m9.ui?.view ?? 'arrange',
      reverbBusEnabled: m9.ui?.reverbBusEnabled ?? true,
      reverbBusLevel: m9.ui?.reverbBusLevel ?? 0.5,
    },
    snapping: {
      enabled: m9.snapping?.enabled ?? true,
      grid: m9.snapping?.grid ?? true,
      clipEdges: m9.snapping?.clipEdges ?? true,
      playhead: m9.snapping?.playhead ?? false,
      gridDivision: m9.snapping?.gridDivision ?? 'sixteenth',
    },
    favorites: m9.favorites ?? [],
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

// v7 → v8: 补 masterGain（clip fade 是可选字段，不需要回填）
function migrateV7ToV8(p: PersistedProject): PersistedProject {
  if (p.version >= 8) return p
  return { ...p, version: 8, masterGain: p.masterGain ?? 1 }
}

// v8 → v9: B4-2 轨道 automation（可选字段，旧工程缺省无自动化，保持兼容）
function migrateV8ToV9(p: PersistedProject): PersistedProject {
  if (p.version >= 9) return p
  return {
    ...p,
    version: 9,
    tracks: p.tracks.map((t) => ({
      ...t,
      automation: normalizeTrackAutomation(t.automation).length > 0
        ? normalizeTrackAutomation(t.automation)
        : undefined,
    })),
  }
}

// v9 → v10: 音频轨输入设备 deviceId（可选；旧工程默认跟随系统默认输入设备）
function migrateV9ToV10(p: PersistedProject): PersistedProject {
  if (p.version >= 10) return p
  return {
    ...p,
    version: 10,
    tracks: p.tracks.map((t) => ({
      ...t,
      inputDeviceId: normalizePersistedInputDeviceId(t.inputDeviceId),
    })),
  }
}

// v10 → v11: 媒体提升为显式 SourceMedia；旧 media 表补全 id/duration/sampleRate/channels/bitDepth
function migrateV10ToV11(p: PersistedProject): PersistedProject {
  const sampleRate = typeof p.sampleRate === 'number' && p.sampleRate > 0 ? p.sampleRate : 48000
  const media = normalizeSourceMediaTable(p.media, sampleRate)
  return {
    ...p,
    version: 11,
    media,
    tracks: p.tracks.map((t) => ({
      ...t,
      clips: t.clips.map((c) => ({
        ...c,
        mediaId: typeof c.mediaId === 'string' ? c.mediaId : '',
      })),
    })),
  }
}

export function emptyMediaBufferEntry(): MediaBufferEntry {
  return { mediaId: '', name: '', buffer: new ArrayBuffer(0) }
}
