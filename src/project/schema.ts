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
  normalizeSourceMediaEntry,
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
import { normalizeAudioClipRate } from '../audio/playback'
import type { CanvasSettings, PersistedVisualTrack } from '../video/model'
import {
  groupVisualClipsIntoTracks,
  normalizeCanvasSettings,
  normalizePersistedVisualTracks,
  normalizePrecomps,
  unpackPersistedVisualTracks,
  type VisualSequence,
} from '../video/model'
import {
  normalizeTranscriptDocuments,
  type TranscriptDocument,
} from '../video/transcriptModel'
import { normalizeColorLuts, type ColorLut3D } from '../video/colorGrading'

// L8 schema v7：加拍号 / 调号 / 节拍器开关
// M1 schema v8：加 masterGain / clip fade
// B4-2 schema v9：加 track automation（CC7 音量 / CC10 声像；旧工程迁移 automation 缺省为空）
// 录音输入设备 schema v10：加 track inputDeviceId（可选；旧工程默认跟随系统默认输入设备）
// R1-B schema v11：媒体提升为显式 SourceMedia（id/name/file/duration/sampleRate/channels/bitDepth/checksum），
// clip 持久化仍只引用 mediaId；旧 v1–v10 media 元数据迁移补全。
// R2-A schema v12：独立视觉域 canvas/visualTracks（持久化嵌套 clips）/Project.visualClips（运行时扁平）；
// SourceMedia 增加 kind/video/image/storage/origin；旧音频/MIDI tracks/clips 结构不变。
// R2-B schema v13：视觉片段可选扩展字段（非等比缩放/混合模式/滤镜/转场/蒙版/色度键/关键帧/变速/ducking）。
// R2-C schema v14：文本/字幕轨与文本片段样式（VisualTrack kind subtitle / VisualClip kind text + text 数据）。
export const PROJECT_SCHEMA_VERSION = 14

function normalizeBeatMarkers(raw: unknown): number[] {
  if (!Array.isArray(raw)) return []
  const out: number[] = []
  for (const item of raw) {
    if (typeof item !== 'number' || !Number.isFinite(item) || item < 0) continue
    const rounded = Math.round(item * 1000) / 1000
    if (out.length === 0 || Math.abs(out[out.length - 1]! - rounded) > 1e-6) out.push(rounded)
  }
  return out.sort((a, b) => a - b)
}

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
  view?: 'arrange' | 'detail' | 'score' | 'performance' | 'mixer' | 'video'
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
  /** R2-B v13：提取/映射音频播放速率与倒放（可选） */
  playbackRate?: number
  reverse?: boolean
  /** R2-B：变速保持音调（基础 WSOLA） */
  preservePitch?: boolean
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

export interface PersistedVisualSequence {
  id: string
  name: string
  canvas?: CanvasSettings
  visualTracks?: PersistedVisualTrack[]
  /** R2-F/G：序列独立音频/MIDI 轨与片段（可选；旧序列缺省为空） */
  audioTracks?: PersistedTrack[]
  midiClips?: { trackId: string; clip: PersistedMidiClip }[]
}

export interface PersistedPrecomp {
  id: string
  name: string
  canvas?: CanvasSettings
  visualTracks?: PersistedVisualTrack[]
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
  // v12 新增：独立视觉域（旧 v1–v11 缺省迁移为默认画布 / 空视觉轨）
  canvas?: CanvasSettings
  /** 持久化形状：视觉片段嵌套在各自轨道的 clips 内（运行时扁平化为 Project.visualClips） */
  visualTracks?: PersistedVisualTrack[]
  /** R2-B v13：手动/基础节拍标记（工程时间线秒，升序） */
  beatMarkers?: number[]
  /** R2-C v14：ASR 转写文档（可选；接受识别结果时写入） */
  transcripts?: TranscriptDocument[]
  /** R2-D：工程级 3D LUT 库（可选） */
  colorLuts?: ColorLut3D[]
  /** R2-D：复合片段/预合成（可选；旧工程缺省为空） */
  precomps?: PersistedPrecomp[]
  /** R2-D：多视觉序列（可选；当前活动序列仍在 canvas/visualTracks） */
  visualSequences?: PersistedVisualSequence[]
  activeSequenceId?: string
  activeSequenceName?: string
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
  const persistedVisualTracks = groupVisualClipsIntoTracks(
    project.visualTracks ?? [],
    project.visualClips ?? [],
  )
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
    const meta = normalizeSourceMediaEntry(
      { ...(project.media?.[mediaId] ?? {}), id: mediaId },
      mediaId,
      project.sampleRate,
    )
    mediaOut[mediaId] = {
      ...meta,
      id: mediaId,
      file: `media/${mediaId}.wav`,
      name: entry.name || mediaId,
      duration,
      sampleRate,
      channels,
      bitDepth,
      kind: 'audio',
      checksumAlgo: 'fnv1a32x2',
      ...(checksum ? { checksum } : {}),
    }
  }
  for (const clip of project.clips) {
    const end = clip.startTime + clip.duration
    if (end > maxEnd) maxEnd = end
  }
  for (const clip of project.visualClips ?? []) {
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
        ...(typeof c.playbackRate === 'number' &&
        Number.isFinite(c.playbackRate) &&
        Math.abs(normalizeAudioClipRate(c.playbackRate) - 1) > 1e-6
          ? { playbackRate: normalizeAudioClipRate(c.playbackRate) }
          : {}),
        ...(c.reverse === true ? { reverse: true } : {}),
        ...(c.preservePitch === true ? { preservePitch: true } : {}),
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
    mediaOut[persistedId] = normalizeSourceMediaEntry(
      { ...media, id: persistedId },
      persistedId,
      project.sampleRate,
    )
  }
  const referencedPersistedMedia = new Set<string>()
  for (const track of persistedTracks) {
    for (const clip of track.clips) {
      if (clip.mediaId) referencedPersistedMedia.add(clip.mediaId)
    }
    const samplerId = track.sampler?.sampleMediaId
    if (samplerId) referencedPersistedMedia.add(samplerId)
  }
  for (const track of persistedVisualTracks) {
    for (const clip of track.clips) {
      if (clip.mediaId) referencedPersistedMedia.add(clip.mediaId)
    }
  }
  for (const precomp of project.precomps ?? []) {
    for (const clip of precomp.clips ?? []) {
      if (clip.mediaId) referencedPersistedMedia.add(clip.mediaId)
    }
  }
  for (const sequence of project.visualSequences ?? []) {
    for (const clip of sequence.clips ?? []) {
      if (clip.mediaId) referencedPersistedMedia.add(clip.mediaId)
    }
    for (const track of sequence.audioTracks ?? []) {
      if (track.sampler?.sampleMediaId) referencedPersistedMedia.add(track.sampler.sampleMediaId)
    }
    for (const clip of sequence.audioClips ?? []) {
      if (isAudioClip(clip) && clip.filePath) {
        referencedPersistedMedia.add(opts?.mediaIdMap?.[clip.filePath] ?? clip.filePath)
      }
    }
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
    canvas: normalizeCanvasSettings(project.canvas),
    visualTracks: persistedVisualTracks,
    ...(normalizeBeatMarkers(project.beatMarkers).length > 0
      ? { beatMarkers: normalizeBeatMarkers(project.beatMarkers) }
      : {}),
    ...(normalizeTranscriptDocuments(project.transcripts).length > 0
      ? { transcripts: normalizeTranscriptDocuments(project.transcripts) }
      : {}),
    ...(normalizeColorLuts(project.colorLuts).length > 0
      ? { colorLuts: normalizeColorLuts(project.colorLuts) }
      : {}),
    ...(project.precomps && project.precomps.length > 0
      ? {
          precomps: project.precomps.slice(0, 32).map((precomp) => ({
            id: precomp.id,
            name: precomp.name,
            canvas: normalizeCanvasSettings(precomp.canvas),
            visualTracks: groupVisualClipsIntoTracks(precomp.tracks, precomp.clips),
          })),
        }
      : {}),
    ...(project.visualSequences && project.visualSequences.length > 0
      ? {
          visualSequences: project.visualSequences.slice(0, 8).map((sequence) => {
            const seqProject: Project = {
              ...project,
              canvas: normalizeCanvasSettings(sequence.canvas),
              tracks: sequence.audioTracks ?? [],
              clips: sequence.audioClips ?? [],
              visualTracks: sequence.tracks ?? [],
              visualClips: sequence.clips ?? [],
              visualSequences: undefined,
              activeSequenceId: undefined,
              activeSequenceName: undefined,
            }
            const inner = toPersisted(seqProject, {}, { mediaIdMap: opts?.mediaIdMap })
            return {
              id: sequence.id,
              name: sequence.name,
              canvas: normalizeCanvasSettings(sequence.canvas),
              visualTracks: groupVisualClipsIntoTracks(sequence.tracks, sequence.clips),
              ...(inner.tracks.length > 0 ? { audioTracks: inner.tracks } : {}),
              ...(inner.midiClips.length > 0 ? { midiClips: inner.midiClips } : {}),
            }
          }),
        }
      : {}),
    ...(project.activeSequenceId ? { activeSequenceId: project.activeSequenceId } : {}),
    ...(project.activeSequenceName ? { activeSequenceName: project.activeSequenceName } : {}),
  }
}

function normalizePersistedVisualSequences(raw: unknown): PersistedVisualSequence[] {
  if (!Array.isArray(raw)) return []
  const out: PersistedVisualSequence[] = []
  const seen = new Set<string>()
  raw.forEach((item, index) => {
    if (out.length >= 8) return
    const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
    let id = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : `seq_${index + 1}`
    let suffix = 2
    while (seen.has(id)) {
      id = `${id}_${suffix}`
      suffix += 1
    }
    seen.add(id)
    const name =
      typeof record.name === 'string' && record.name.trim() ? record.name.trim() : `序列 ${index + 2}`
    out.push({
      id,
      name,
      canvas: normalizeCanvasSettings(record.canvas),
      visualTracks: normalizePersistedVisualTracks(record.visualTracks),
      ...(Array.isArray(record.audioTracks)
        ? { audioTracks: record.audioTracks as PersistedTrack[] }
        : {}),
      ...(Array.isArray(record.midiClips)
        ? { midiClips: record.midiClips as { trackId: string; clip: PersistedMidiClip }[] }
        : {}),
    })
  })
  return out
}

function persistedVisualSequencesToRuntime(
  raw: readonly PersistedVisualSequence[] | undefined,
  base: PersistedProject,
  mediaBuffers: Record<string, AudioBuffer>,
): VisualSequence[] {
  if (!raw || raw.length === 0) return []
  return raw.slice(0, 8).map((sequence) => {
    const synthetic: PersistedProject = {
      ...base,
      canvas: normalizeCanvasSettings(sequence.canvas),
      visualTracks: sequence.visualTracks,
      tracks: sequence.audioTracks ?? [],
      midiClips: sequence.midiClips ?? [],
      visualSequences: undefined,
      precomps: undefined,
      activeSequenceId: undefined,
      activeSequenceName: undefined,
    }
    const loaded = fromPersisted(synthetic, mediaBuffers).project
    return {
      id: sequence.id,
      name: sequence.name,
      canvas: normalizeCanvasSettings(sequence.canvas),
      tracks: loaded.visualTracks,
      clips: loaded.visualClips,
      audioTracks: loaded.tracks,
      audioClips: loaded.clips,
    }
  })
}

function normalizePersistedPrecomps(raw: unknown): PersistedPrecomp[] {
  if (!Array.isArray(raw)) return []
  const out: PersistedPrecomp[] = []
  const seen = new Set<string>()
  raw.forEach((item, index) => {
    if (out.length >= 32) return
    const record = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
    let id = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : `precomp_${index + 1}`
    let suffix = 2
    while (seen.has(id)) {
      id = `${id}_${suffix}`
      suffix += 1
    }
    seen.add(id)
    const name =
      typeof record.name === 'string' && record.name.trim() ? record.name.trim() : `复合片段 ${index + 1}`
    const rawTracks = Array.isArray(record.visualTracks)
      ? record.visualTracks
      : Array.isArray(record.tracks)
        ? record.tracks
        : []
    out.push({
      id,
      name,
      canvas: normalizeCanvasSettings(record.canvas),
      visualTracks: normalizePersistedVisualTracks(rawTracks),
    })
  })
  return out
}

export function fromPersisted(
  persisted: PersistedProject,
  mediaBuffers: Record<string, AudioBuffer>,
): { project: Project; ui: { trackHeight: 'S' | 'M' | 'L'; view: 'arrange' | 'detail' | 'score' | 'performance' | 'mixer' | 'video'; reverbBusEnabled: boolean; reverbBusLevel: number }; snapping: { enabled: boolean; grid: boolean; clipEdges: boolean; playhead: boolean; gridDivision: 'bar' | 'beat' | 'half' | 'sixteenth' }; favorites: string[] } {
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
  const m10 = migrateV11ToV12(m9)
  const m11 = migrateV12ToV13(m10)
  const m12 = migrateV13ToV14(m11)
  const visualState = unpackPersistedVisualTracks(m12.visualTracks)
  const visualSequencesRuntime = persistedVisualSequencesToRuntime(
    m12.visualSequences,
    m12,
    mediaBuffers,
  )
  const tracks: AudioTrack[] = []
  const clips: AnyClip[] = []
  for (const pt of m12.tracks) {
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
            pt.sampler.sampleMediaId ?? findSamplerMediaId(pt.sampler, m12.media),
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
        ...(typeof pc.playbackRate === 'number' && Number.isFinite(pc.playbackRate)
          ? { playbackRate: normalizeAudioClipRate(pc.playbackRate) }
          : {}),
        ...(pc.reverse === true ? { reverse: true } : {}),
        ...(pc.preservePitch === true ? { preservePitch: true } : {}),
      }
      clips.push(clip)
    }
  }
  for (const { trackId, clip: mc } of m12.midiClips) {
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
  const groups: ClipGroup[] = (m12.groups ?? []).map((g) => ({
    id: g.id,
    name: g.name,
    clipIds: g.clipIds,
    color: g.color,
  }))
  return {
    project: {
      name: m12.name,
      sampleRate: m12.sampleRate,
      tempo: m12.tempo,
      masterGain: m12.masterGain ?? 1,
      timeSignature: m12.timeSignature ?? '4/4',
      key: m12.key ?? { root: 'C', mode: 'major' },
      metronomeEnabled: m12.metronomeEnabled ?? false,
      metronomeMuted: m12.metronomeMuted ?? false,
      metronomePattern: normalizeMetronomePattern(
        m12.metronomePattern,
        m12.timeSignature ?? '4/4',
      ),
      metronomeSound: isMetronomeSoundId(m12.metronomeSound) ? m12.metronomeSound : 'beep',
      metronomeGain:
        typeof m12.metronomeGain === 'number'
          ? Math.max(0, Math.min(1.5, m12.metronomeGain))
          : 0.6,
      tracks,
      clips,
      media: { ...m12.media },
      canvas: normalizeCanvasSettings(m12.canvas),
      visualTracks: visualState.tracks,
      visualClips: visualState.clips,
      groups,
      seeds: m12.seeds ?? [],
      chords: m12.chords ?? [],
      ...(normalizeBeatMarkers(m12.beatMarkers).length > 0
        ? { beatMarkers: normalizeBeatMarkers(m12.beatMarkers) }
        : {}),
      ...(normalizeTranscriptDocuments(m12.transcripts).length > 0
        ? { transcripts: normalizeTranscriptDocuments(m12.transcripts) }
        : {}),
      ...(normalizeColorLuts(m12.colorLuts).length > 0
        ? { colorLuts: normalizeColorLuts(m12.colorLuts) }
        : {}),
      ...(normalizePrecomps(m12.precomps).length > 0
        ? { precomps: normalizePrecomps(m12.precomps) }
        : {}),
      ...(visualSequencesRuntime.length > 0
        ? { visualSequences: visualSequencesRuntime }
        : {}),
      ...(typeof m12.activeSequenceId === 'string' && m12.activeSequenceId.trim()
        ? { activeSequenceId: m12.activeSequenceId.trim() }
        : {}),
      ...(typeof m12.activeSequenceName === 'string' && m12.activeSequenceName.trim()
        ? { activeSequenceName: m12.activeSequenceName.trim() }
        : {}),
    },
    ui: {
      trackHeight: m12.ui?.trackHeight ?? 'M',
      view: m12.ui?.view ?? 'arrange',
      reverbBusEnabled: m12.ui?.reverbBusEnabled ?? true,
      reverbBusLevel: m12.ui?.reverbBusLevel ?? 0.5,
    },
    snapping: {
      enabled: m12.snapping?.enabled ?? true,
      grid: m12.snapping?.grid ?? true,
      clipEdges: m12.snapping?.clipEdges ?? true,
      playhead: m12.snapping?.playhead ?? false,
      gridDivision: m12.snapping?.gridDivision ?? 'sixteenth',
    },
    favorites: m12.favorites ?? [],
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

// v11 → v12: SourceMedia 增加 kind/checksumAlgo（旧音频为 audio/fnv1a32x2）；新增默认 canvas 与空视觉轨；
// 旧音频/MIDI tracks/clips 结构保持不变。v12 数据再次规范化以容错缺失字段。
function migrateV11ToV12(p: PersistedProject): PersistedProject {
  const sampleRate = typeof p.sampleRate === 'number' && p.sampleRate > 0 ? p.sampleRate : 48000
  return {
    ...p,
    version: 12,
    media: normalizeSourceMediaTable(p.media, sampleRate),
    canvas: normalizeCanvasSettings(p.canvas),
    visualTracks: normalizePersistedVisualTracks(p.visualTracks),
  }
}

// v12 → v13: 视觉片段可选扩展字段规范化（缺省保持不写入以兼容 v12 数据）。
function migrateV12ToV13(p: PersistedProject): PersistedProject {
  const sampleRate = typeof p.sampleRate === 'number' && p.sampleRate > 0 ? p.sampleRate : 48000
  const beatMarkers = normalizeBeatMarkers(p.beatMarkers)
  return {
    ...p,
    version: 13,
    media: normalizeSourceMediaTable(p.media, sampleRate),
    canvas: normalizeCanvasSettings(p.canvas),
    visualTracks: normalizePersistedVisualTracks(p.visualTracks),
    ...(beatMarkers.length > 0 ? { beatMarkers } : {}),
  }
}

// v13 → v14: 新增文本/字幕轨与文本片段数据（visualTracks/visualClips 规范化；旧 v13 无文本片段兼容）
function migrateV13ToV14(p: PersistedProject): PersistedProject {
  const sampleRate = typeof p.sampleRate === 'number' && p.sampleRate > 0 ? p.sampleRate : 48000
  const beatMarkers = normalizeBeatMarkers(p.beatMarkers)
  const transcripts = normalizeTranscriptDocuments(p.transcripts)
  const colorLuts = normalizeColorLuts(p.colorLuts)
  const precomps = normalizePersistedPrecomps(p.precomps)
  const visualSequences = normalizePersistedVisualSequences(p.visualSequences)
  return {
    ...p,
    version: 14,
    media: normalizeSourceMediaTable(p.media, sampleRate),
    canvas: normalizeCanvasSettings(p.canvas),
    visualTracks: normalizePersistedVisualTracks(p.visualTracks),
    ...(beatMarkers.length > 0 ? { beatMarkers } : {}),
    ...(transcripts.length > 0 ? { transcripts } : {}),
    ...(colorLuts.length > 0 ? { colorLuts } : {}),
    ...(precomps.length > 0 ? { precomps } : {}),
    ...(visualSequences.length > 0 ? { visualSequences } : {}),
  }
}

export function emptyMediaBufferEntry(): MediaBufferEntry {
  return { mediaId: '', name: '', buffer: new ArrayBuffer(0) }
}
