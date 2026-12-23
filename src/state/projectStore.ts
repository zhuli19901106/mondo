import { create } from 'zustand'
import {
  AudioClip,
  AudioTrack,
  Project,
  AnyClip,
  MidiClip,
  MidiNote,
  TrackKind,
  isAudioClip,
  isMidiClip,
  createProject,
  DEFAULT_SAMPLE_RATE,
  createTrack,
  createClip,
  createMidiClip,
  createMidiNote,
  quantizeNotes,
  type TimeSignature,
  type ProjectKey,
  type SeedCard,
  type ChordEvent,
  type TrackAutomationLane,
} from '../audio/Clip'
import { normalizeTrackAutomation } from '../audio/automation'
import { normalizeInputDeviceId } from '../audio/audioInput'
import { UNDO_COALESCE_MS, UNDO_MAX_ENTRIES } from './undo'
import { getAudioEngine } from '../audio/AudioEngine'
import { loadSf2 } from '../audio/SoundFontLoader'
import { formatErrorMessage, notifyError, notifySuccess, notifyWarning } from './notificationStore'
import { removeNotesInPunchRange } from '../performance/punch'
import { useAudioHardwareStore } from './audioHardwareStore'
import { useAssistantStore } from './assistantStore'
import type { PersistedProject, MediaBufferEntry } from '../project/schema'
import {
  allocateSourceMediaId,
  applyRelinkToClips,
  computeMediaChecksum,
  createSourceMediaEntry,
  findMissingMediaRefs,
  findMissingVisualMediaRefs,
  findSourceMediaByChecksum,
  type MediaRefSummary,
} from '../project/mediaModel'
import { toPersisted, fromPersisted } from '../project/schema'
import type {
  MediaBufferPayload,
  MondoSettings,
  RecentProjectEntry,
  Sf2BufferPayload,
  RecoveryInfo,
  RecoverySnapshot,
} from '../api/mondoApi'
import {
  normalizeVideoCanvasFps,
  normalizeVideoCanvasHeight,
  normalizeVideoCanvasWidth,
} from '../api/videoDefaults'
import type { ProjectMediaAsset, ResolvedProjectMediaEntry } from '../api/mediaApi'
import { encodeWavFromBuffer } from '../audio/wavEncoder'
import {
  projectForAudioExport,
  type AudioExportOptions,
  type AudioExportPlan,
} from '../export/exportScope'
import {
  normalizeTimeTransformOptions,
  processTimePitch,
} from '../audio/timeTransform'
import { trackReactivityEnabled } from './reactivity'
import {
  sliceAudioBuffer,
  deleteRange,
  copyRange,
  pasteAtOffset,
  type ClipboardPayload,
} from '../audio/bufferOps'
import { genId } from '../audio/Clip'
import type { ClipGroup, EffectInstance, InstrumentRef, SamplerSettings } from '../audio/Clip'
import { TRACK_COLORS } from '../audio/Clip'
import { defaultParams, type EffectParams, type EffectType } from '../audio/effects'
import { effectRegistry } from '../audio/effects/registry'
import {
  applyProcessChainAsync,
  isProcessChainNoOp,
  normalizeProcessSteps,
  type ProcessChainProgress,
  type ProcessStep,
} from '../audio/processChain'
import { BUILT_IN_LOOPS, getBuiltinNotes, type Loop } from '../audio/Loop'
import {
  defaultMetronomePattern,
  normalizeMetronomePattern,
  type MetronomeAccent,
  type MetronomeSoundId,
} from '../audio/Metronome'
import type { InstrumentPreset } from '../performance/events'
import { builtInProgramForSource } from '../performance/presets'
import {
  cloneVisualClip,
  createVisualClip,
  createVisualTrack,
  normalizeCanvasSettings,
  type CanvasSettings,
  type SourceMedia,
} from '../video/model'
import {
  buildMulticamSegments,
  normalizeMulticamSwitches,
  type MulticamSource,
  type MulticamSwitchPoint,
} from '../video/multicam'
import {
  copyVisualClips,
  importSubtitleCues,
  pasteVisualClips,
  type PasteVisualClipsOptions,
  type VisualClipClipboard,
  type VisualEditResult,
  type VisualMediaLookup,
  type VisualTimelineState,
} from '../video/timelineOps'
import type { SubtitleCue } from '../video/subtitles'
import { normalizeColorLuts, type ColorLut3D } from '../video/colorGrading'
import {
  applyCutPlanToAudioClips,
  applyCutPlanToVisualClips,
  normalizeCutRanges,
  type CutRange,
} from '../video/transcriptEdit'
import { createCompoundFromClips } from '../video/precomps'
import {
  cloneAudioClipsForSequence,
  cloneAudioTracksForSequence,
  createVisualSequence as createVisualSequenceProject,
  deleteVisualSequence as deleteVisualSequenceProject,
  duplicateVisualSequence as duplicateVisualSequenceProject,
  renameVisualSequence as renameVisualSequenceProject,
  switchVisualSequence as switchVisualSequenceProject,
} from '../video/sequences'
import {
  normalizeTranscriptDocuments,
  type TranscriptDocument,
  type TranscriptSegment,
} from '../video/transcriptModel'
import {
  buildExtractedAudioClip,
  syncLinkedAudioAfterVisualEdit,
} from '../video/linkedAudio'
import {
  buildDuckingEnvelope,
  collectPrimaryIntervals,
  mergeDuckingIntoAutomation,
  type DuckingInterval,
} from '../video/ducking'
import {
  addBeatMarker as addBeatMarkerToList,
  clearBeatMarkers as clearBeatMarkerList,
  removeBeatMarker as removeBeatMarkerFromList,
} from '../audio/beatMarkers'

export interface VisualSelection {
  clipIds: string[]
  currentClipId: string | null
  trackId: string | null
}

/** 当前会话视觉媒体运行时解析信息（不写 schema；加载工程后由 B1-8.2 重新注册） */
export interface VisualMediaRuntimeEntry {
  runtimePath: string
  url: string
  thumbnailUrl?: string
  thumbnailPath?: string
  proxyUrl?: string
  proxyPath?: string
}

export interface ExtractAudioFromVisualClipResult {
  ok: boolean
  error?: string
  audioClipId?: string
  trackId?: string
  mediaId?: string
  reusedMedia?: boolean
  /** split-independent（默认）/audio-only 为 true：原视频内嵌音频已静音；linked-copy 保留原声为 false */
  mutedOriginal?: boolean
  /** R2-B：提取时按视频速度/倒放/定格映射产生的提示 */
  warning?: string
}

function emptyVisualSelection(): VisualSelection {
  return { clipIds: [], currentClipId: null, trackId: null }
}

function sanitizeVisualSelection(
  selection: VisualSelection,
  project: Project,
): VisualSelection {
  const clips = project.visualClips ?? []
  const tracks = project.visualTracks ?? []
  const clipIds = selection.clipIds.filter((id) => clips.some((clip) => clip.id === id))
  const currentClipId =
    selection.currentClipId && clipIds.includes(selection.currentClipId)
      ? selection.currentClipId
      : clipIds[0] ?? null
  const trackId =
    selection.trackId && tracks.some((track) => track.id === selection.trackId)
      ? selection.trackId
      : currentClipId
        ? clips.find((clip) => clip.id === currentClipId)?.trackId ?? null
        : null
  return { clipIds, currentClipId, trackId }
}

function visualMediaLookup(media: Record<string, SourceMedia> | undefined): VisualMediaLookup {
  const out: NonNullable<VisualMediaLookup> = {}
  for (const [id, entry] of Object.entries(media ?? {})) {
    if (!entry) continue
    out[id] = { kind: entry.kind, duration: entry.duration, name: entry.name }
  }
  return out
}

function visualRuntimeFromResolved(
  entries: ResolvedProjectMediaEntry[],
): Record<string, VisualMediaRuntimeEntry> {
  const runtime: Record<string, VisualMediaRuntimeEntry> = {}
  for (const entry of entries) {
    if (!entry?.ok || !entry.runtimePath || !entry.url) continue
    runtime[entry.mediaId] = {
      runtimePath: entry.runtimePath,
      url: entry.url,
      ...(entry.thumbnailPath ? { thumbnailPath: entry.thumbnailPath } : {}),
      ...(entry.thumbnailUrl ? { thumbnailUrl: entry.thumbnailUrl } : {}),
    }
  }
  return runtime
}

async function resolveProjectVisualRuntime(
  dirPath: string | null,
  media: Record<string, SourceMedia> | undefined,
): Promise<{ runtime: Record<string, VisualMediaRuntimeEntry>; missingIds: string[] }> {
  const list = Object.values(media ?? {}).filter(
    (item) => item && (item.kind === 'video' || item.kind === 'image'),
  )
  if (list.length === 0) return { runtime: {}, missingIds: [] }
  if (typeof window === 'undefined' || typeof window.mondo?.resolveProjectMedia !== 'function') {
    return { runtime: {}, missingIds: [] }
  }
  const resolved = await window.mondo.resolveProjectMedia(dirPath, list)
  const runtime = visualRuntimeFromResolved(resolved)
  const okIds = new Set(resolved.filter((item) => item.ok).map((item) => item.mediaId))
  const missingIds = list.filter((item) => !okIds.has(item.id)).map((item) => item.id)
  return { runtime, missingIds }
}

function missingVisualNames(
  media: Record<string, SourceMedia> | undefined,
  missingIds: string[],
  visualClips: readonly { mediaId: string; name: string }[],
): string[] {
  const names: string[] = []
  for (const id of missingIds) {
    const name = media?.[id]?.name || visualClips.find((clip) => clip.mediaId === id)?.name || id
    if (!names.includes(name)) names.push(name)
  }
  return names
}

// ===== L6.5 View / Snapping / Favorites =====

/** 音频片段只能落在音频轨，MIDI 片段只能落在 MIDI 轨。 */
function trackAcceptsClip(track: AudioTrack | undefined, clip: AnyClip): boolean {
  return !!track && track.kind === clip.kind
}

export type TrackHeight = 'S' | 'M' | 'L'

export interface UiState {
  showTimeRuler: boolean
  showMiniMap: boolean
  showHeaderDetails: boolean
  showMediaBrowser: boolean
  showLevelMeters: boolean
  trackHeight: TrackHeight
  /** L7: 当前主视图（R2-A 增加 video 视频剪辑工作区） */
  view: 'arrange' | 'detail' | 'score' | 'performance' | 'mixer' | 'video'
  /** L7: Reverb Bus 总开关 */
  reverbBusEnabled: boolean
  /** L7: Reverb Bus 全局电平 */
  reverbBusLevel: number
  /** 创作工作流：草稿抽屉开关 */
  riffOpen: boolean
  /** 风格改编抽屉开关 */
  styleOpen: boolean
}

export type SnapGridDivision = 'bar' | 'beat' | 'half' | 'sixteenth'

export interface SnappingState {
  enabled: boolean
  grid: boolean
  clipEdges: boolean
  playhead: boolean
  gridDivision: SnapGridDivision
}

export const DEFAULT_UI: UiState = {
  showTimeRuler: true,
  showMiniMap: true,
  showHeaderDetails: true,
  showMediaBrowser: true,
  showLevelMeters: true,
  trackHeight: 'M',
  view: 'arrange',
  reverbBusEnabled: true,
  reverbBusLevel: 0.5,
  riffOpen: false,
  styleOpen: false,
}

export const DEFAULT_SNAPPING: SnappingState = {
  enabled: true,
  grid: true,
  clipEdges: true,
  playhead: false,
  gridDivision: 'sixteenth',
}

export const TRACK_HEIGHT_PX: Record<TrackHeight, number> = {
  S: 40,
  M: 72,
  L: 120,
}

export const SNAP_THRESHOLD_PX = 4

interface ProjectState {
  project: Project
  currentClipId: string | null
  currentTime: number
  /** 编排视图的播放头位置；进入详情页时暂存，返回时恢复。 */
  arrangeTime: number
  /** 最近一次播放开始的位置；用于校对的红色虚线。用户点击轨道后清除。 */
  playStartMarker: number | null
  isPlaying: boolean
  isPaused: boolean
  pxPerSecond: number

  loopStart: number | null
  loopEnd: number | null

  // ===== L3 additions =====
  past: Project[]
  future: Project[]
  isDirty: boolean
  projectPath: string | null
  recentProjects: RecentProjectEntry[]
  removeRecentProject: (path: string) => Promise<void>
  /** R1-A：当前工程缺失媒体条目（按 mediaId 聚合引用片段） */
  missingMedia: MediaRefSummary[]
  /** R1-C：启动检测到未正常退出时的恢复快照信息（null=无） */
  recoveryInfo: RecoveryInfo | null
  /** 启动时正在恢复上次工程 */
  sessionRestoring: boolean
  sessionRestored: boolean
  _lastLabel: string | null
  _lastCommitAt: number

  // ===== L4 single-file editor =====
  selection: { clipId: string; startLocal: number; endLocal: number } | null
  editorTool: 'select' | 'razor' | 'zoom'
  viewport: { startLocal: number; endLocal: number } | null
  clipboard: ClipboardPayload | null

  // ===== L6 多选 =====
  selectedClipIds: string[]
  currentTrackId: string | null

  // ===== R2-A schema v12 视觉域（独立于音频/MIDI 选择） =====
  visualSelection: VisualSelection
  visualClipboard: VisualClipClipboard | null
  selectVisualClips: (ids: string[], mode?: 'replace' | 'add' | 'toggle') => void
  selectVisualClip: (clipId: string | null, mode?: 'replace' | 'add' | 'toggle') => void
  selectVisualTrack: (trackId: string | null) => void
  clearVisualSelection: () => void
  copyVisualSelection: () => string[]
  pasteVisualClipboard: (options?: PasteVisualClipsOptions) => VisualEditResult
  /** 在统一 store/撤销历史上执行视觉时间线纯函数操作（失败不提交；成功后清理失效选择） */
  runVisualTimelineOp: (
    operation: (timeline: VisualTimelineState, media: VisualMediaLookup) => VisualEditResult,
    options?: { selectCreated?: boolean; coalesceKey?: string },
  ) => VisualEditResult
  setVisualCanvas: (patch: Partial<CanvasSettings>) => boolean
  /** 将主进程导入的视觉媒体登记到 Project.media（可撤销；已存在则返回 false 不新增提交） */
  registerVisualMedia: (media: SourceMedia, runtime?: VisualMediaRuntimeEntry) => boolean
  /** R2-A：从工程移除视觉媒体（同事务删除引用片段；不删除源文件/缓存）；可撤销 */
  removeVisualMedia: (mediaId: string) => { ok: boolean; error?: string; removedClipIds?: string[] }
  visualMediaRuntime: Record<string, VisualMediaRuntimeEntry>
  setVisualMediaRuntime: (mediaId: string, runtime: VisualMediaRuntimeEntry | null) => void
  /**
   * R2-A 视频→音频桥：从含音频视频片段提取真实 AudioClip（默认 split-independent：新音频轨 + 原视频内嵌音频静音；
   * linkedCopy=true 保留原视频声音并警告可能双声），单事务可撤销，并切到音频选择域。
   */
  extractAudioFromVisualClip: (
    clipId: string,
    options?: {
      linkedCopy?: boolean
      mode?: 'split-independent' | 'linked-copy' | 'audio-only'
      targetTrackId?: string | null
      linkedAudioGroupId?: string
      jobId?: string
      signal?: AbortSignal
      onStage?: (stage: 'extracting' | 'decoding' | 'adopting' | 'committing') => void
    },
  ) => Promise<ExtractAudioFromVisualClipResult>
  /** R2-B4：按主/语音区间为音频片段所在轨生成 ducking 音量自动化（单事务可撤销） */
  applyDuckingToAudioClip: (
    clipId: string,
    options?: {
      amountDb?: number
      attackSec?: number
      releaseSec?: number
      primaryIntervals?: DuckingInterval[]
    },
  ) => { ok: boolean; error?: string; trackId?: string; points?: number }
  /** R2-B4：手动/基础节拍标记（工程秒；单事务可撤销） */
  addBeatMarker: (timeSec: number) => boolean
  addBeatMarkers: (timesSec: readonly number[]) => { added: number; total: number }
  removeBeatMarker: (timeSec: number, toleranceSec?: number) => boolean
  clearBeatMarkers: () => boolean
  /** R2-C3：接受语音识别结果（单事务写入字幕轨 + TranscriptDocument；可撤销） */
  acceptSpeechTranscript: (input: {
    cues: readonly SubtitleCue[]
    transcript: {
      mediaId: string
      sourceClipId?: string
      sourceName?: string
      language?: string
      provider?: string
      model?: string
      startOffsetSec?: number
      segments: readonly TranscriptSegment[]
    }
    startOffsetSec?: number
    trackName?: string
    trackId?: string
  }) => {
    ok: boolean
    error?: string
    clipIds?: string[]
    trackId?: string
    transcriptId?: string
  }
  /** R2-C4：接受 TTS 配音（解码 WAV 后单事务写入音频轨/片段/生成来源记录；可撤销） */
  acceptSpeechTts: (input: {
    wav: ArrayBuffer
    name?: string
    startTime?: number
    provider?: string
    model?: string
    voice?: string
    textClipId?: string
  }) => Promise<{
    ok: boolean
    error?: string
    clipId?: string
    trackId?: string
    mediaId?: string
    durationSec?: number
  }>
  /** R2-C5：接受字幕校对 CutPlan（单事务波纹删除/裁剪视觉与音频片段；可撤销） */
  acceptCutPlan: (cuts: readonly CutRange[]) => {
    ok: boolean
    error?: string
    removedDurationSec?: number
    affectedClipIds?: string[]
  }
  /** R2-D：登记工程级 3D LUT（.cube 解析结果；可撤销） */
  registerColorLut: (lut: Omit<ColorLut3D, 'id'> & { id?: string }) => ColorLut3D | null
  /** R2-D：将选中视觉片段打包为复合片段/预合成（单事务可撤销） */
  createCompoundFromSelection: (input?: {
    clipIds?: string[]
    name?: string
  }) => { ok: boolean; error?: string; clipId?: string }
  /** R2-D：在复合片段内部时间线上执行现有视觉片段操作（单事务可撤销） */
  runPrecompTimelineOp: (
    precompId: string,
    operation: (timeline: VisualTimelineState, media: VisualMediaLookup) => VisualEditResult,
    options?: { coalesceKey?: string },
  ) => VisualEditResult
  /** R2-D：重命名复合片段/预合成 */
  renamePrecomp: (precompId: string, name: string) => boolean
  /** R2-D: multi visual sequences */
  createVisualSequence: (input?: {
    name?: string
    copyCurrent?: boolean
  }) => { ok: boolean; error?: string; sequenceId?: string }
  switchVisualSequence: (sequenceId: string) => { ok: boolean; error?: string }
  renameVisualSequence: (sequenceId: string, name: string) => { ok: boolean; error?: string }
  duplicateVisualSequence: (
    sequenceId?: string,
  ) => { ok: boolean; error?: string; sequenceId?: string }
  deleteVisualSequence: (sequenceId: string) => { ok: boolean; error?: string }
  /** R2-D3：基础多机位手动切换输出（新机位切换轨，单事务可撤销） */
  applyMulticamSwitch: (input: {
    sources: readonly MulticamSource[]
    switches: readonly MulticamSwitchPoint[]
    trackName?: string
  }) => { ok: boolean; error?: string; trackId?: string; clipIds?: string[] }
  selectTrack: (trackId: string | null) => void
  /** 片段剪贴板（相对 anchor 的起点） */
  clipClipboard: { clips: AnyClip[]; anchor: number } | null
  copySelectedClips: () => void
  pasteClipsAtPlayhead: () => void
  deleteSelectedClips: () => void
  nudgeSelectedClips: (deltaSec: number, deltaTrack: -1 | 0 | 1) => void
  splitAllAtPlayhead: () => void

  // ===== L6 Effect Rack =====
  effectRackOpen: boolean

  // ===== L6.5 View / Snapping / Favorites =====
  ui: UiState
  snapping: SnappingState
  favorites: string[]

  // ===== L6.6 Help dialogs =====
  helpOpen: 'documentation' | 'shortcuts' | 'about' | null

  // ===== L8 Piano Roll =====
  pianoRollViewport: { startLocal: number; endLocal: number } | null
  pianoRollSelection: { noteIds: string[]; pitchMin: number; pitchMax: number } | null
  pianoRollTool: 'select' | 'draw' | 'erase'
  scaleHighlightEnabled: boolean

  toggleUi: (key: keyof Omit<UiState, 'trackHeight' | 'view' | 'reverbBusEnabled' | 'reverbBusLevel'>) => void
  /** R2-A：同步用户视频偏好（新工程默认画布/帧率） */
  applyVideoSettingsDefaults: (settings: Pick<MondoSettings, 'videoCanvasWidth' | 'videoCanvasHeight' | 'videoCanvasFps'>) => void
  setView: (v: 'arrange' | 'detail' | 'score' | 'performance' | 'mixer' | 'video') => void
  setReverbBusEnabled: (enabled: boolean) => void
  setReverbBusLevel: (level: number) => void
  setMasterGain: (value: number) => void
  setTrackSend: (trackId: string, amount: number) => void
  setClipFade: (clipId: string, edge: 'in' | 'out', seconds: number) => void
  setTrackHeight: (h: TrackHeight) => void
  toggleSnapping: (key: 'enabled' | 'grid' | 'clipEdges' | 'playhead') => void
  setSnapGridDivision: (division: SnapGridDivision) => void
  addFavorite: (id: string) => void
  removeFavorite: (id: string) => void
  openHelp: (which: 'documentation' | 'shortcuts' | 'about') => void
  closeHelp: () => void

  // ===== L8 Transport / 节拍器 =====
  setProjectTempo: (bpm: number) => void
  setProjectTimeSignature: (ts: TimeSignature) => void
  setProjectKey: (k: ProjectKey) => void
  toggleMetronome: () => void
  toggleMetronomeMute: () => void
  setMetronomeMute: (muted: boolean) => void
  setMetronomeEnabled: (enabled: boolean) => void
  setMetronomeGain: (gain: number) => void
  setMetronomeSound: (sound: MetronomeSoundId) => void
  setMetronomePattern: (pattern: MetronomeAccent[]) => void

  // ===== L8 Piano Roll =====
  setPianoRollViewport: (start: number, end: number) => void
  setPianoRollTool: (t: 'select' | 'draw' | 'erase') => void
  setPianoRollSelection: (sel: { noteIds: string[]; pitchMin: number; pitchMax: number } | null) => void
  toggleScaleHighlight: () => void

  addMidiNote: (
    clipId: string,
    pitch: number,
    startSec: number,
    durationSec: number,
    velocity?: number,
  ) => string
  removeMidiNotes: (clipId: string, noteIds: string[]) => void
  moveMidiNotes: (
    clipId: string,
    noteIds: string[],
    deltaSec: number,
    deltaPitch: number,
  ) => void
  resizeMidiNotes: (
    clipId: string,
    noteIds: string[],
    newDuration: number,
    edge: 'left' | 'right',
  ) => void
  setMidiNoteVelocity: (clipId: string, noteIds: string[], velocity: number) => void
  selectAllNotes: (clipId: string) => void

  // ===== L8.3 多选 / 量化 / 复制粘贴 =====
  quantizeMidiNotes: (
    clipId: string,
    noteIds: string[],
    grid: 'bar' | 'beat' | 'half' | 'sixteenth',
  ) => void
  pianoRollClipboard: { notes: import('../audio/Clip').MidiNote[]; earliestStartSec: number } | null
  copyMidiNotes: (clipId: string, noteIds: string[]) => void
  pasteMidiNotes: (targetClipId: string) => void
  /** L7: 设置 MIDI Track 的音色（undefined = 清除） */
  setInstrument: (trackId: string, instrument: import('../audio/Clip').InstrumentRef | undefined) => void
  /** 设置/取消 GM 鼓组模式 */
  setDrumKit: (trackId: string, drumKit: boolean) => void
  /** L7: 用户导入的 Loop 列表 */
  userLoops: import('../audio/Loop').Loop[]
  addUserLoop: (loop: import('../audio/Loop').Loop) => void
  /** L7: 把 Loop 拖入 Arrange；targetTrackId 为 null 时新建 Track */
  addLoopToArrange: (loopId: string, targetTrackId: string | null, startSec: number) => void

  // UI actions
  selectClip: (id: string | null) => void
  selectClips: (ids: string[], mode?: 'replace' | 'toggle' | 'add') => void
  setCurrentTime: (t: number) => void
  setPlayStartMarker: (t: number | null) => void
  clearPlayStartMarker: () => void
  setPlaying: (playing: boolean) => void
  setPaused: (paused: boolean) => void
  setZoom: (px: number) => void
  setLoopStart: (t: number | null) => void
  setLoopEnd: (t: number | null) => void
  clearLoop: () => void

  // Project mutators
  addTrackWithClip: (
    fileName: string,
    filePath: string,
    duration: number,
  ) => AudioTrack
  addTrack: (kind: 'audio' | 'midi', name?: string) => AudioTrack
  createSamplerTrack: (
    source: { filePath: string; name: string },
    opts?: Partial<SamplerSettings>,
  ) => AudioTrack
  updateSampler: (trackId: string, patch: Partial<SamplerSettings>) => void
  removeTrack: (trackId: string) => void
  duplicateTrack: (trackId: string) => void
  renameTrack: (trackId: string, name: string) => void
  toggleMute: (trackId: string) => void
  toggleSolo: (trackId: string) => void
  setTrackGain: (trackId: string, gain: number) => void
  setTrackPan: (trackId: string, pan: number) => void
  setTrackColor: (trackId: string, color: string) => void
  setTrackArmed: (trackId: string, armed: boolean) => void
  setTrackInputDevice: (trackId: string, deviceId?: string) => void
  setTrackMute: (trackId: string, muted: boolean) => void
  setTrackSolo: (trackId: string, solo: boolean) => void
  bulkSetMuted: (muted: boolean) => void
  unsoloAll: () => void
  duplicateSelection: () => void
  setProjectName: (name: string) => void

  moveClip: (clipId: string, newStartTime: number, newTrackId?: string) => void
  renameClip: (clipId: string, name: string) => void
  setClipColor: (clipId: string, color: string) => void
  setClipGain: (clipId: string, gain: number) => void
  /** R0-BN：离线变速变调当前音频片段（WSOLA 时间伸缩 + 重采样变调；单事务可撤销） */
  stretchClipTimePitch: (
    clipId: string,
    opts: { semitones: number; stretch: number },
  ) => Promise<{ ok: boolean; error?: string; duration?: number }>
  /** R0-BR：按 EffectRegistry Process 定义离线处理当前音频片段（单事务可撤销） */
  applyClipProcess: (
    clipId: string,
    processId: string,
    params?: EffectParams,
  ) => Promise<{ ok: boolean; changed?: boolean; error?: string; duration?: number }>
  /** R0-BS/R0-BT：按 Process 多步链离线处理当前音频片段（单事务可撤销；支持声道数变化；步骤级进度/取消） */
  applyClipProcessChain: (
    clipId: string,
    steps: readonly ProcessStep[],
    options?: {
      onProgress?: (progress: ProcessChainProgress) => void
      shouldCancel?: () => boolean
    },
  ) => Promise<{
    ok: boolean
    changed?: boolean
    cancelled?: boolean
    error?: string
    duration?: number
  }>
  /** R0-BU：多片段顺序离线处理（单事务更新；步骤级进度/取消；支持声道数变化） */
  applyClipsProcessChain: (
    clipIds: readonly string[],
    steps: readonly ProcessStep[],
    options?: {
      onProgress?: (
        progress: ProcessChainProgress & { clipIndex: number; clipTotal: number },
      ) => void
      shouldCancel?: () => boolean
    },
  ) => Promise<{
    ok: boolean
    changed?: boolean
    cancelled?: boolean
    error?: string
    duration?: number
    processedCount?: number
  }>
  toggleClipLock: (clipId: string) => void
  groupSelectedClips: () => string | null
  ungroupSelectedClips: () => void
  snapClipToZeroCrossings: (clipId: string) => void
  splitSelectedAtPlayhead: () => void
  resizeClipLeft: (
    clipId: string,
    newOffset: number,
    newDuration: number,
    newStartTime: number,
  ) => void
  resizeClipRight: (clipId: string, newDuration: number) => void
  splitClipAt: (clipId: string, atTime: number) => void

  attachBufferToClip: (
    clipId: string,
    buffer: AudioBuffer,
  ) => { mediaId: string; reused: boolean } | null
  /** R1-A：重新扫描缺失媒体（按 clip.buffer / engine buffer 判定） */
  refreshMissingMedia: () => void
  /** R1-A：重链指定缺失媒体到替换音频文件（解码后附着到所有引用 clip；可撤销） */
  relinkMissingMedia: (
    mediaId: string,
    filePath: string,
    fileName?: string,
  ) => Promise<{ ok: boolean; error?: string; clipIds?: string[] }>
  /** R1-C：写入应用级恢复快照（不写目标工程目录，不提示） */
  writeRecoverySnapshot: () => Promise<boolean>
  /** R1-C：从恢复快照恢复工程（保持未保存脏状态，清理快照） */
  restoreRecoverySnapshot: () => Promise<boolean>
  /** R1-C：丢弃恢复快照 */
  discardRecoverySnapshot: () => Promise<void>
  getClip: (clipId: string) => AnyClip | undefined
  getTrack: (trackId: string) => AudioTrack | undefined

  // Undo/redo
  commit: (label: string) => void
  undo: () => Project | null
  redo: () => Project | null
  canUndo: () => boolean
  canRedo: () => boolean
  /** R0：TransactionService 接受提案时单次提交工程并进入撤销历史（可撤销） */
  applyProjectTransaction: (project: Project, label: string) => void
  /**
   * R0-E：把任意一串 store 写动作合并成单个撤销步骤。
   * - 嵌套调用并入最外层事务；
   * - 抛出异常或 shouldCommit(result)===false 时回滚到事务前工程；
   * - 工程无变化时不写撤销历史；
   * - 仅事务提交时更新 history，期间各动作的 commit 被折叠。
   */
  runProjectTransaction: <T>(
    label: string,
    fn: () => T | Promise<T>,
    shouldCommit?: (result: T) => boolean,
  ) => Promise<T>
  /**
   * R0-Q：AI 工具预览用“试运行事务”：执行写操作并捕获变更后快照，随后立即回滚
   * （不写撤销历史、不改 dirty、不记 Provenance），用于生成接受/拒绝前的 diff 预览。
   */
  previewProjectTransaction: <T>(
    label: string,
    fn: () => T | Promise<T>,
  ) => Promise<{ result: T; after: Project }>
  markClean: () => void
  setProjectPath: (path: string | null) => void
  pushRecent: (path: string) => void
  loadRecentFromStorage: () => void
  /** 启动时从 ~/.mondo 恢复最近工程 / 上次工程 */
  restoreSession: () => Promise<void>
  clearRecentProjects: () => Promise<void>

  // Persistence
  saveProject: (
    dirPath?: string,
  ) => Promise<{ ok: boolean; dirPath: string | null; error?: string }>
  loadProject: (dirPath: string, opts?: { silent?: boolean }) => Promise<boolean>
  newProject: () => Promise<void>

  // ===== L4 single-file editor actions =====
  setSelection: (clipId: string, startLocal: number, endLocal: number) => void
  clearSelection: () => void
  setEditorTool: (tool: 'select' | 'razor' | 'zoom') => void
  setViewport: (startLocal: number, endLocal: number) => void
  splitAtPlayhead: () => void
  splitSelection: () => void
  deleteSelection: () => void
  trimSelection: () => void
  copySelection: () => void
  pasteAtPlayhead: () => void
  zoomSelection: () => void
  zoomToFit: () => void

  // ===== L5 additions =====
  // MIDI
  addMidiTrack: (name?: string) => AudioTrack
  addMidiClip: (trackId: string, notes?: MidiNote[], duration?: number) => MidiClip
  setMidiClipNotes: (clipId: string, notes: MidiNote[]) => void
  setMidiClipDuration: (clipId: string, duration: number) => void
  /** 一次提交地替换 MIDI 片段音符，可选同时设置片段时长 */
  replaceMidiClipNotes: (clipId: string, notes: MidiNote[], duration?: number) => MidiClip | null
  /** 复制片段到指定时间/轨道（可撤销） */
  duplicateClipAt: (
    clipId: string,
    opts?: { startTime?: number; trackId?: string; name?: string },
  ) => AnyClip | null
  removeClip: (clipId: string) => boolean
  // 创作工作流：种子 / 和弦轨 / 建议接受
  addSeed: (input: {
    name: string
    notes: MidiNote[]
    duration: number
    sourceClipId?: string
  }) => SeedCard
  removeSeed: (seedId: string) => void
  acceptMidiProposal: (input: {
    name: string
    notes: MidiNote[]
    duration: number
    startTime: number
    trackId?: string | null
  }) => MidiClip
  acceptChordProposal: (events: ChordEvent[], rangeStart: number, rangeEnd: number) => void
  setChords: (chords: ChordEvent[]) => void
  acceptStrategyProposal: (input: {
    name: string
    notes: MidiNote[]
    duration: number
    startTime: number
    trackId?: string | null
    chords: ChordEvent[]
    chordRange?: { start: number; end: number } | null
  }) => MidiClip
  acceptTranscription: (input: {
    sourceName: string
    notes: MidiNote[]
    startTime: number
    duration: number
    trackId?: string | null
    /** 新轨/片段名称前缀，默认“转写”（A3 抓谱草稿传“抓谱草稿”） */
    label?: string
  }) => MidiClip
  /** 接受演奏 Take：单次 commit 写入目标 MIDI clip（无目标轨时新建轨 + 按预设写入音色）。 */
  acceptPerformanceTake: (input: {
    name?: string
    /** 目标 MIDI 轨 id；null/空字符串/已不存在时新建 MIDI 轨 */
    targetTrackId: string | null
    preset: InstrumentPreset
    notes: MidiNote[]
    startTime: number
    duration: number
    /** B4 Punch：仅替换目标 MIDI 轨在 [startTime,endTime) 内的旧音符，区间外保留；不写工程 schema */
    punchRange?: { startTime: number; endTime: number } | null
  }) => {
    clip: MidiClip
    trackId: string
    trackName: string
    createdTrack: boolean
    punch?: {
      startTime: number
      endTime: number
      removedNotes: number
      trimmedNotes: number
      removedClips: number
    }
  }
  /** B4-2/B4-2c 接受轨道自动化：单次 commit 替换任意已存在轨（MIDI/音频）automation（schema v9，可撤销）；不改动 track gain/pan 静态值。 */
  acceptTrackAutomation: (input: {
    trackId: string
    lanes: TrackAutomationLane[]
    label?: string
  }) => { ok: boolean; pointCount: number }
  /** B4-2d 清除轨道已有自动化：单次 commit 移除 automation（可撤销）；无自动化/缺失轨不提交。 */
  clearTrackAutomation: (input: { trackId: string }) => {
    ok: boolean
    removedPoints: number
  }
  acceptStyleAdaptation: (input: {
    styleName: string
    sourceClipId?: string
    startTime: number
    duration: number
    chords: ChordEvent[]
    chordRange: { start: number; end: number } | null
    replaceChords: boolean
    muteTrackIds?: string[]
    layers: Array<{
      name: string
      notes: MidiNote[]
      instrument?: InstrumentRef
      drumKit?: boolean
    }>
  }) => { trackIds: string[]; clipIds: string[] }
  // Import (SMF / MusicXML)
  importMidiClip: (trackId: string, name: string, notes: MidiNote[], duration: number) => MidiClip
  // Recording
  isRecording: boolean
  setRecording: (b: boolean) => void
  // Bounce
  isBouncing: boolean
  bounceProgress: number
  bounceProjectToWav: (opts: {
    startSec: number
    endSec: number
    sampleRate?: number
    channels?: number
    reverbEnabled?: boolean
    reverbLevel?: number
  }) => Promise<ArrayBuffer>
  bounceProjectToMp3: (opts: {
    startSec: number
    endSec: number
    sampleRate?: number
    channels?: number
    bitrate?: number
    reverbEnabled?: boolean
    reverbLevel?: number
  }) => Promise<ArrayBuffer>
  /** R1-D：按解析后的导出范围/格式渲染字节（单轨可选 onlyTrackId 用于分轨） */
  renderAudioExport: (
    plan: AudioExportPlan,
    options: AudioExportOptions & { onlyTrackId?: string | null },
  ) => Promise<ArrayBuffer>
  /** 把 MIDI 片段用当前音色 / 效果 / 发送渲染成音频片段，放到新建音频轨。 */
  renderMidiClipToAudio: (clipId: string) => Promise<{ trackId: string; clipId: string } | null>
  // ===== L6 Effect Rack toggle =====
  toggleEffectRack: () => void

  // ===== L6 Effects =====
  addEffect: (trackId: string, type: EffectType) => string | null
  removeEffect: (trackId: string, effectId: string) => void
  setEffectEnabled: (trackId: string, effectId: string, enabled: boolean) => void
  setEffectParam: (trackId: string, effectId: string, key: string, value: number) => void
  applyEffectParams: (trackId: string, effectId: string, params: EffectParams) => void
  copyEffectsToAllTracks: (sourceTrackId: string) => number
  setAllEffectsEnabled: (trackId: string, enabled: boolean) => void
  bypassAllEffects: (trackId: string) => void
  removeAllEffects: (trackId: string) => void
}

const updateTrack = (
  tracks: AudioTrack[],
  trackId: string,
  patch: Partial<AudioTrack>,
): AudioTrack[] => tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t))

/** 在 ch 数组 samplePos 附近 5ms 内搜最近过零点；找不到返回 samplePos */
function nearestZeroCrossing(
  ch: Float32Array,
  samplePos: number,
  sampleRate = 48000,
): number {
  const range = Math.floor(0.005 * Math.max(1, sampleRate))
  for (let d = 0; d <= range; d++) {
    for (const sign of [-1, 1]) {
      const p = samplePos + sign * d
      if (p < 1 || p >= ch.length) continue
      const a = ch[p - 1]!
      const b = ch[p]!
      if ((a <= 0 && b >= 0) || (a >= 0 && b <= 0)) return p
    }
  }
  return samplePos
}

const RECENT_KEY = 'mondo.recentProjects'
const RECENT_MAX = 12

function recentName(projectPath: string): string {
  const parts = projectPath.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? projectPath
}

/** 旧版本 localStorage 迁移用。 */
function readLegacyRecentProjects(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    const parsed = raw ? JSON.parse(raw) : null
    if (!Array.isArray(parsed)) return []
    return parsed.filter((value): value is string => typeof value === 'string' && value.length > 0)
  } catch {
    return []
  }
}

/** 撤销快照不携带 AudioBuffer：音频始终由 engine 缓存持有；视觉数组独立克隆避免泄漏引用。 */
function snapshotProject(project: Project): Project {
  const visualTracks = (project.visualTracks ?? []).map((track) => ({ ...track }))
  const visualClips = (project.visualClips ?? []).map((clip) => cloneVisualClip(clip))
  return {
    ...project,
    canvas: { ...project.canvas },
    visualTracks,
    visualClips,
    ...(project.precomps
      ? { precomps: structuredClone(project.precomps) }
      : {}),
    ...(project.visualSequences
      ? {
          visualSequences: project.visualSequences.map((sequence) => ({
            id: sequence.id,
            name: sequence.name,
            canvas: { ...sequence.canvas },
            tracks: sequence.tracks.map((track) => ({ ...track })),
            clips: sequence.clips.map((clip) => cloneVisualClip(clip)),
            audioTracks: cloneAudioTracksForSequence(sequence.audioTracks ?? []),
            audioClips: cloneAudioClipsForSequence(sequence.audioClips ?? []),
          })),
        }
      : {}),
    clips: project.clips.map((c) =>
      isAudioClip(c) && c.buffer ? { ...c, buffer: undefined } : c,
    ),
  }
}

let visualCommitCounter = 0

// 保存时同一段 AudioBuffer 只编码一次，避免自动保存反复编码几十 MB 的 WAV。
const encodedWavCache = new WeakMap<AudioBuffer, ArrayBuffer>()

function encodeWavCached(buffer: AudioBuffer): ArrayBuffer {
  let encoded = encodedWavCache.get(buffer)
  if (!encoded) {
    encoded = encodeWavFromBuffer(buffer)
    encodedWavCache.set(buffer, encoded)
  }
  return encoded
}

function rehydrateProject(project: Project): Project {
  const engine = getAudioEngine()
  return {
    ...project,
    clips: project.clips.map((c) =>
      isAudioClip(c) && !c.buffer ? { ...c, buffer: engine.getBuffer(c.filePath) } : c,
    ),
  }
}

function basenameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path
}

function sanitizeMediaIdBase(path: string): string {
  const base = basenameOf(path).replace(/\.[^.]+$/, '')
  const safe = base.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40)
  return safe || 'audio'
}

function isSafeMediaId(value: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(value)
}

const initialProject = createProject()
let newProjectCanvasDefaults: Partial<CanvasSettings> = {}

function applyCanvasDefaultsFromSettings(
  settings: Pick<MondoSettings, 'videoCanvasWidth' | 'videoCanvasHeight' | 'videoCanvasFps'>,
): void {
  newProjectCanvasDefaults = {
    width: normalizeVideoCanvasWidth(settings.videoCanvasWidth),
    height: normalizeVideoCanvasHeight(settings.videoCanvasHeight),
    frameRate: normalizeVideoCanvasFps(settings.videoCanvasFps),
  }
}

export const useProjectStore = create<ProjectState>((set, get) => {
  // 最近一次已提交到历史的工程快照。commit 在 mutation 之后调用，
  // 所以历史里存的是“上一次 mutation 后”的状态，undo 才能回到上一版。
  let lastCommittedProject: Project = snapshotProject(initialProject)
  // R0-E 事务批处理：事务内各动作的 commit 只标记 dirty，不逐条写撤销历史。
  let transactionDepth = 0
  let transactionBase: Project | null = null
  let transactionWasDirty = false

  const commit = (label: string) => {
    if (transactionDepth > 0) {
      set({ isDirty: true })
      return
    }
    const now = Date.now()
    const state = get()
    const coalesce =
      state._lastLabel === label && now - state._lastCommitAt < UNDO_COALESCE_MS
    set({
      past: coalesce
        ? state.past
        : [
            ...state.past.slice(-UNDO_MAX_ENTRIES + 1),
            structuredClone(lastCommittedProject),
          ],
      future: [],
      isDirty: true,
      _lastLabel: label,
      _lastCommitAt: now,
    })
    // 浅快照即可：后续 mutation 都是不可变更新，不会改到旧对象的数组内容。
    lastCommittedProject = snapshotProject(get().project)
  }

  // Helper to push commit + project update + (when playing) live engine update.
  const updateProject = (label: string, mutator: (project: Project) => Project) => {
    set((s) => ({ project: mutator(s.project) }))
    commit(label)
    if (trackReactivityEnabled()) {
      const tracks = get().project.tracks
      getAudioEngine().applyLiveTrackChanges(tracks)
    }
  }

  // 仅更新文档 + 提交撤销，不触碰 engine（用于拖动 / 裁剪等高频操作）
  const updateProjectQuiet = (label: string, mutator: (project: Project) => Project) => {
    set((s) => ({ project: mutator(s.project) }))
    commit(label)
  }

  // L6: effect 列表结构变更（增删 / enabled 切换）走这个，
  // 不仅更新参数，还重建 effect chain
  const updateEffects = (label: string, mutator: (project: Project) => Project) => {
    set((s) => ({ project: mutator(s.project) }))
    commit(label)
    if (trackReactivityEnabled()) {
      const tracks = get().project.tracks
      getAudioEngine().rebuildAllEffects(tracks)
    }
  }

  const syncMetronomeToEngine = () => {
    const p = get().project
    getAudioEngine().setMetronomeConfig({
      enabled: p.metronomeEnabled === true && p.metronomeMuted !== true,
      pattern: normalizeMetronomePattern(p.metronomePattern, p.timeSignature),
      sound: p.metronomeSound ?? 'beep',
      gain: p.metronomeGain ?? 0.6,
    })
  }

  const buildPersistencePayload = (
    state: ProjectState,
  ): {
    projectJson: string
    mediaBuffers: MediaBufferPayload[]
    sf2Files: Sf2BufferPayload[]
    visualAssets: ProjectMediaAsset[]
  } => {
    const engine = getAudioEngine()
    const mediaMap: Record<string, MediaBufferEntry> = {}
    const mediaIdMap: Record<string, string> = {}
    const usedIds = new Set<string>()
    const projectMedia = state.project.media ?? {}
    for (const id of Object.keys(projectMedia)) usedIds.add(id)
    let mediaIndex = 0
    for (const clip of state.project.clips) {
      if (!isAudioClip(clip)) continue
      if (mediaIdMap[clip.filePath]) continue
      const buf = clip.buffer ?? engine.getBuffer(clip.filePath)
      if (!buf) continue
      const existingMedia = projectMedia[clip.filePath]
      let mediaId: string
      if (existingMedia) {
        mediaId = clip.filePath
      } else if (isSafeMediaId(clip.filePath) && !usedIds.has(clip.filePath)) {
        mediaId = clip.filePath
      } else {
        const base = sanitizeMediaIdBase(clip.filePath)
        mediaId = `m${String(mediaIndex++).padStart(3, '0')}_${base}`
        while (usedIds.has(mediaId)) {
          mediaId = `m${String(mediaIndex++).padStart(3, '0')}_${base}`
        }
      }
      usedIds.add(mediaId)
      mediaIdMap[clip.filePath] = mediaId
      const bytes = encodeWavCached(buf)
      const checksum = computeMediaChecksum(bytes)
      mediaMap[mediaId] = {
        mediaId,
        name: existingMedia?.name || clip.name || basenameOf(clip.filePath),
        buffer: bytes,
        duration: buf.duration,
        sampleRate: buf.sampleRate,
        channels: buf.numberOfChannels,
        bitDepth: 16,
        checksum,
      }
    }
    const persisted: PersistedProject = toPersisted(state.project, mediaMap, {
      ui: {
        trackHeight: state.ui.trackHeight,
        view: state.ui.view,
        reverbBusEnabled: state.ui.reverbBusEnabled,
        reverbBusLevel: state.ui.reverbBusLevel,
      },
      snapping: { ...state.snapping },
      favorites: [...state.favorites],
      mediaIdMap,
    })
    const mediaBuffers: MediaBufferPayload[] = Object.values(mediaMap).map((m) => ({
      mediaId: m.mediaId,
      name: m.name,
      buffer: m.buffer,
    }))
    const sf2Files: Sf2BufferPayload[] = []
    const seenSf2 = new Set<string>()
    for (const track of state.project.tracks) {
      const source = track.instrument?.source
      if (!source || !source.startsWith('file:') || seenSf2.has(source)) continue
      const bytes = engine.getInstrumentBytes(source)
      if (!bytes) continue
      const name = source.slice('file:'.length).trim()
      if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) continue
      seenSf2.add(source)
      sf2Files.push({ name, buffer: bytes })
    }
    const visualAssets: ProjectMediaAsset[] = []
    for (const media of Object.values(state.project.media ?? {})) {
      if (!media || (media.kind !== 'video' && media.kind !== 'image')) continue
      const runtime = state.visualMediaRuntime[media.id]
      const storage = media.storage === 'linked' ? 'linked' : 'managed'
      const sourcePath =
        storage === 'linked'
          ? media.linkedPath || runtime?.runtimePath
          : runtime?.runtimePath
      visualAssets.push({
        mediaId: media.id,
        file: media.file,
        kind: media.kind,
        storage,
        ...(sourcePath ? { sourcePath } : {}),
      })
    }
    return {
      projectJson: JSON.stringify(persisted),
      mediaBuffers,
      sf2Files,
      visualAssets,
    }
  }

  return {
    project: initialProject,
    currentClipId: null,
    currentTime: 0,
    arrangeTime: 0,
    playStartMarker: null,
    isPlaying: false,
    isPaused: false,
    pxPerSecond: 100,

    loopStart: null,
    loopEnd: null,

    past: [],
    future: [],
    isDirty: false,
    projectPath: null,
    recentProjects: [],
    missingMedia: [],
    recoveryInfo: null,
    sessionRestoring: false,
    sessionRestored: false,
    _lastLabel: null,
    _lastCommitAt: 0,

    selection: null,
    editorTool: 'select',
    viewport: null,
    clipboard: null,

    selectedClipIds: [],
    currentTrackId: null,
    visualSelection: emptyVisualSelection(),
    visualClipboard: null,
    visualMediaRuntime: {},
    clipClipboard: null,
    effectRackOpen: false,

    ui: { ...DEFAULT_UI },
    snapping: { ...DEFAULT_SNAPPING },
    favorites: [],

    pianoRollViewport: null,
    pianoRollSelection: null,
    pianoRollTool: 'select',
    scaleHighlightEnabled: false,
    pianoRollClipboard: null,
    helpOpen: null,
    userLoops: [],

    selectClip: (id) =>
      set((s) => ({
        currentClipId: id,
        selectedClipIds: id ? [id] : [],
        currentTrackId: id
          ? s.project.clips.find((c) => c.id === id)?.trackId ?? s.currentTrackId
          : s.currentTrackId,
      })),
    selectTrack: (trackId) => set({ currentTrackId: trackId }),
    selectClips: (ids, mode = 'replace') =>
      set((s) => {
        if (mode === 'replace') {
          return {
            selectedClipIds: ids,
            currentClipId: ids[0] ?? null,
            currentTrackId:
              s.project.clips.find((c) => c.id === ids[0])?.trackId ?? s.currentTrackId,
          }
        }
        if (mode === 'add') {
          const merged = Array.from(new Set([...s.selectedClipIds, ...ids]))
          return { selectedClipIds: merged, currentClipId: merged[0] ?? s.currentClipId }
        }
        // toggle
        const cur = new Set(s.selectedClipIds)
        for (const id of ids) {
          if (cur.has(id)) cur.delete(id)
          else cur.add(id)
        }
        const arr = Array.from(cur)
        return { selectedClipIds: arr, currentClipId: arr[0] ?? null }
      }),
    selectVisualClips: (ids, mode = 'replace') => {
      set((s) => {
        const validIds = ids.filter((id) =>
          s.project.visualClips.some((clip) => clip.id === id),
        )
        const cur = s.visualSelection
        let nextIds: string[]
        if (mode === 'replace') {
          nextIds = Array.from(new Set(validIds))
        } else if (mode === 'add') {
          nextIds = Array.from(new Set([...cur.clipIds, ...validIds]))
        } else {
          const nextSet = new Set(cur.clipIds)
          for (const id of validIds) {
            if (nextSet.has(id)) nextSet.delete(id)
            else nextSet.add(id)
          }
          nextIds = Array.from(nextSet)
        }
        const currentClipId = nextIds[0] ?? null
        const currentClip = currentClipId
          ? s.project.visualClips.find((clip) => clip.id === currentClipId)
          : undefined
        return {
          visualSelection: {
            clipIds: nextIds,
            currentClipId,
            trackId: currentClip?.trackId ?? cur.trackId,
          },
        }
      })
    },
    selectVisualClip: (clipId, mode = 'replace') => {
      if (!clipId) {
        get().clearVisualSelection()
        return
      }
      get().selectVisualClips([clipId], mode)
    },
    selectVisualTrack: (trackId) =>
      set((s) => ({
        visualSelection: {
          ...s.visualSelection,
          trackId:
            trackId && s.project.visualTracks.some((track) => track.id === trackId)
              ? trackId
              : null,
        },
      })),
    clearVisualSelection: () => set({ visualSelection: emptyVisualSelection() }),
    copyVisualSelection: () => {
      const state = get()
      const ids =
        state.visualSelection.clipIds.length > 0
          ? state.visualSelection.clipIds
          : state.visualSelection.currentClipId
            ? [state.visualSelection.currentClipId]
            : []
      const timeline: VisualTimelineState = {
        canvas: state.project.canvas,
        tracks: state.project.visualTracks ?? [],
        clips: state.project.visualClips ?? [],
      }
      const result = copyVisualClips(timeline, ids)
      if (!result.clipboard) return []
      set({ visualClipboard: result.clipboard })
      return result.clipIds
    },
    pasteVisualClipboard: (options) => {
      const state = get()
      const clipboard = state.visualClipboard
      return state.runVisualTimelineOp(
        (timeline) => pasteVisualClips(timeline, clipboard, options),
        { selectCreated: true },
      )
    },
    runVisualTimelineOp: (operation, options) => {
      const state = get()
      const timeline: VisualTimelineState = {
        canvas: state.project.canvas,
        tracks: state.project.visualTracks ?? [],
        clips: state.project.visualClips ?? [],
      }
      let result = operation(timeline, visualMediaLookup(state.project.media))
      if (!result.changed) return result
      const linkedSync = syncLinkedAudioAfterVisualEdit(
        state.project.visualClips ?? [],
        result.state.clips,
        state.project.clips,
        result.linkedAudioSplit,
      )
      if (linkedSync.synced) {
        result = {
          ...result,
          state: { ...result.state, clips: linkedSync.visualClips },
          linkedAudioSynced: true,
        }
      }
      const nextProject: Project = {
        ...state.project,
        canvas: result.state.canvas,
        visualTracks: result.state.tracks,
        visualClips: result.state.clips,
        clips: linkedSync.clips,
      }
      let nextSelection = sanitizeVisualSelection(state.visualSelection, nextProject)
      if (options?.selectCreated && result.createdClipIds && result.createdClipIds.length > 0) {
        const createdIds = result.createdClipIds.filter((id) =>
          nextProject.visualClips.some((clip) => clip.id === id),
        )
        const firstClip = createdIds[0]
          ? nextProject.visualClips.find((clip) => clip.id === createdIds[0])
          : undefined
        nextSelection = {
          clipIds: createdIds,
          currentClipId: createdIds[0] ?? null,
          trackId: firstClip?.trackId ?? nextSelection.trackId,
        }
      }
      set({ project: nextProject, visualSelection: nextSelection })
      commit(options?.coalesceKey ?? `${result.label}#${++visualCommitCounter}`)
      return result
    },
    setVisualCanvas: (patch) => {
      const state = get()
      const next = normalizeCanvasSettings({ ...state.project.canvas, ...patch })
      if (JSON.stringify(next) === JSON.stringify(state.project.canvas)) return false
      set({ project: { ...state.project, canvas: next } })
      commit(`修改画布设置#${++visualCommitCounter}`)
      return true
    },
    registerVisualMedia: (media, runtime) => {
      const state = get()
      if (!media || !media.id) return false
      if (runtime) {
        set((s) => ({
          visualMediaRuntime: { ...s.visualMediaRuntime, [media.id]: runtime },
        }))
      }
      const existing = state.project.media?.[media.id]
      if (existing) return false
      set({
        project: {
          ...state.project,
          media: { ...(state.project.media ?? {}), [media.id]: media },
        },
      })
      commit(`导入媒体#${++visualCommitCounter}`)
      return true
    },
    removeVisualMedia: (mediaId) => {
      const state = get()
      const media = mediaId ? state.project.media?.[mediaId] : undefined
      if (!media) return { ok: false, error: '未找到要移除的媒体' }
      const clipIds = state.project.visualClips
        .filter((clip) => clip.mediaId === mediaId)
        .map((clip) => clip.id)
      updateProject('移除视觉媒体', (p) => {
        const mediaTable = { ...(p.media ?? {}) }
        delete mediaTable[mediaId]
        return {
          ...p,
          media: mediaTable,
          visualClips: p.visualClips.filter((clip) => clip.mediaId !== mediaId),
        }
      })
      // 保留运行时映射以便撤销后立即恢复预览 URL/token；工程媒体表已移除，后续保存不会持久化该媒体
      set((s) => ({
        visualSelection: sanitizeVisualSelection(s.visualSelection, s.project),
      }))
      return { ok: true, removedClipIds: clipIds }
    },
    setVisualMediaRuntime: (mediaId, runtime) => {
      if (!mediaId) return
      set((s) => {
        const next = { ...s.visualMediaRuntime }
        if (runtime) next[mediaId] = runtime
        else delete next[mediaId]
        return { visualMediaRuntime: next }
      })
    },
    extractAudioFromVisualClip: async (clipId, options = {}) => {
      const state = get()
      const canceled = (): ExtractAudioFromVisualClipResult => ({
        ok: false,
        error: '提取已取消',
      })
      const isCanceled = (): boolean => options.signal?.aborted === true
      if (isCanceled()) return canceled()
      const clip = state.project.visualClips.find((item) => item.id === clipId)
      if (!clip) return { ok: false, error: '未找到视频片段' }
      if (clip.kind !== 'video') return { ok: false, error: '只有视频片段可以提取音频' }
      const visualTrack = state.project.visualTracks.find((item) => item.id === clip.trackId)
      if (clip.locked === true || visualTrack?.locked === true) {
        return { ok: false, error: '片段或所在轨道已锁定' }
      }
      const videoMedia = state.project.media?.[clip.mediaId]
      if (!videoMedia || videoMedia.kind !== 'video') {
        return { ok: false, error: '视频片段缺少关联的媒体元数据' }
      }
      if (videoMedia.video?.hasAudio === false) {
        return { ok: false, error: '该视频没有内嵌音频' }
      }
      if (
        clip.linkedAudioClipId &&
        state.project.clips.some((item) => item.id === clip.linkedAudioClipId)
      ) {
        return { ok: false, error: '该视频片段已提取音频，可在音频工作区编辑' }
      }
      const runtime = state.visualMediaRuntime[clip.mediaId]
      if (!runtime?.runtimePath) {
        return { ok: false, error: '媒体运行时路径不可用，请重新导入或加载工程' }
      }
      if (options.targetTrackId) {
        const target = state.project.tracks.find((track) => track.id === options.targetTrackId)
        if (!target || target.kind !== 'audio') {
          return { ok: false, error: '目标音频轨不存在' }
        }
      }
      const api = typeof window !== 'undefined' && window.mondo ? window.mondo : null
      if (
        !api ||
        typeof api.extractEmbeddedAudio !== 'function' ||
        typeof api.adoptExtractedAudio !== 'function' ||
        typeof api.readFile !== 'function'
      ) {
        return { ok: false, error: '媒体服务不可用' }
      }
      const jobId = options.jobId ?? `extract_${clip.id}_${Date.now().toString(36)}`
      let extracted: Awaited<ReturnType<typeof api.extractEmbeddedAudio>>
      options.onStage?.('extracting')
      try {
        extracted = await api.extractEmbeddedAudio(videoMedia, runtime.runtimePath, { jobId })
      } catch (err) {
        if (isCanceled() || /取消/.test(formatErrorMessage(err))) return canceled()
        return { ok: false, error: formatErrorMessage(err) }
      }
      if (isCanceled()) return canceled()
      if (!get().project.visualClips.some((item) => item.id === clipId)) {
        return { ok: false, error: '视频片段已不存在，提取已取消' }
      }
      options.onStage?.('decoding')
      try {
        const bytes = await api.readFile(extracted.path)
        if (isCanceled()) return canceled()
        const engine = getAudioEngine()
        const ctx = engine.ensureContext()
        const buffer = await ctx.decodeAudioData(bytes.slice(0))
        if (isCanceled()) return canceled()
        if (!get().project.visualClips.some((item) => item.id === clipId)) {
          return { ok: false, error: '视频片段已不存在，提取已取消' }
        }
        options.onStage?.('adopting')
        const adopted = await api.adoptExtractedAudio(videoMedia, extracted, { jobId })
        if (isCanceled()) return canceled()
        if (!get().project.visualClips.some((item) => item.id === clipId)) {
          return { ok: false, error: '视频片段已不存在，提取已取消' }
        }
        options.onStage?.('committing')
        const result = await get().runProjectTransaction('提取音频', () => {
          const current = get()
          const targetClip = current.project.visualClips.find((item) => item.id === clipId)
          if (!targetClip) {
            return { ok: false, error: '视频片段已不存在，提取已取消' } satisfies ExtractAudioFromVisualClipResult
          }
          if (
            targetClip.linkedAudioClipId &&
            current.project.clips.some((item) => item.id === targetClip.linkedAudioClipId)
          ) {
            return { ok: false, error: '该视频片段已提取音频，可在音频工作区编辑' } satisfies ExtractAudioFromVisualClipResult
          }
          let track: AudioTrack
          let tracks: AudioTrack[]
          const targetTrackId = options.targetTrackId
          if (targetTrackId) {
            const existing = current.project.tracks.find((item) => item.id === targetTrackId)
            if (!existing || existing.kind !== 'audio') {
              return { ok: false, error: '目标音频轨不存在' } satisfies ExtractAudioFromVisualClipResult
            }
            track = existing
            tracks = current.project.tracks
          } else {
            track = createTrack(current.project.tracks.length, 'audio', `${targetClip.name} 音频`)
            tracks = [...current.project.tracks, track]
          }
          let nextTracks = tracks
          const duckCfg = targetClip.audioDucking
          if (duckCfg?.enabled === true) {
            const intervals = collectPrimaryIntervals(current.project, {
              excludeVisualClipId: clipId,
            })
            const rangeStart = targetClip.startTime
            const rangeEnd = targetClip.startTime + targetClip.duration
            const overlaps = intervals.some(
              (item) => item.startSec < rangeEnd - 1e-6 && item.endSec > rangeStart + 1e-6,
            )
            if (overlaps) {
              const envelope = buildDuckingEnvelope(intervals, {
                amountDb: duckCfg.amountDb,
                attackSec: duckCfg.attackSec,
                releaseSec: duckCfg.releaseSec,
                rangeStartSec: rangeStart,
                rangeEndSec: rangeEnd,
              })
              nextTracks = tracks.map((item) =>
                item.id === track.id
                  ? {
                      ...item,
                      automation: mergeDuckingIntoAutomation(item.automation, envelope),
                    }
                  : item,
              )
            }
          }
          const audioSettings = targetClip.audio ?? { muted: false, gain: 1 }
          const extracted = buildExtractedAudioClip({
            id: genId('clip'),
            trackId: track.id,
            name: adopted.media.name,
            filePath: adopted.media.id,
            buffer,
            visualClip: targetClip,
            audioSettings,
          })
          const audioClip = extracted.clip
          const extractMode = options.mode ?? (options.linkedCopy === true ? 'linked-copy' : 'split-independent')
          const linkedCopy = extractMode === 'linked-copy'
          const audioOnly = extractMode === 'audio-only'
          const nextVisualClips = current.project.visualClips.map((item) =>
            item.id === clipId
              ? {
                  ...item,
                  audio: { ...audioSettings, muted: linkedCopy ? false : true },
                  ...(audioOnly ? {} : { linkedAudioClipId: audioClip.id }),
                  ...(options.linkedAudioGroupId
                    ? { linkedAudioGroupId: options.linkedAudioGroupId }
                    : {}),
                }
              : item,
          )
          set({
            project: {
              ...current.project,
              tracks: nextTracks,
              clips: [...current.project.clips, audioClip],
              media: { ...(current.project.media ?? {}), [adopted.media.id]: adopted.media },
              visualClips: nextVisualClips,
            },
          })
          return {
            ok: true,
            audioClipId: audioClip.id,
            trackId: track.id,
            mediaId: adopted.media.id,
            reusedMedia: adopted.reused,
            mutedOriginal: !linkedCopy,
            ...(extracted.warning ? { warning: extracted.warning } : {}),
          } satisfies ExtractAudioFromVisualClipResult
        })
        if (!result.ok) return result
        engine.setBuffer(adopted.media.id, buffer, adopted.media.name)
        set({
          selectedClipIds: [result.audioClipId!],
          currentClipId: result.audioClipId!,
          currentTrackId: result.trackId!,
        })
        return result
      } catch (err) {
        if (isCanceled()) return canceled()
        return { ok: false, error: formatErrorMessage(err) }
      }
    },
    acceptSpeechTranscript: (input) => {
      const state = get()
      const offset =
        typeof input.startOffsetSec === 'number' && Number.isFinite(input.startOffsetSec)
          ? Math.max(0, input.startOffsetSec)
          : typeof input.transcript.startOffsetSec === 'number' &&
              Number.isFinite(input.transcript.startOffsetSec)
            ? Math.max(0, input.transcript.startOffsetSec)
            : 0
      const shiftedCues: SubtitleCue[] = input.cues.map((cue) => ({
        startSec: Math.max(0, cue.startSec) + offset,
        endSec: Math.max(0, cue.endSec) + offset,
        text: cue.text,
      }))
      if (shiftedCues.length === 0) return { ok: false, error: '没有可接受的字幕条目' }
      const timeline: VisualTimelineState = {
        canvas: state.project.canvas,
        tracks: state.project.visualTracks ?? [],
        clips: state.project.visualClips ?? [],
      }
      const result = importSubtitleCues(timeline, shiftedCues, {
        trackId: input.trackId,
        trackName: input.trackName,
      })
      if (!result.changed) {
        return { ok: false, error: result.warning ?? '无法写入字幕轨' }
      }
      const current = get()
      const now = Date.now()
      const transcript: TranscriptDocument = {
        id: genId('tr'),
        mediaId: input.transcript.mediaId,
        ...(input.transcript.sourceClipId ? { sourceClipId: input.transcript.sourceClipId } : {}),
        ...(input.transcript.sourceName ? { sourceName: input.transcript.sourceName } : {}),
        ...(input.transcript.language ? { language: input.transcript.language } : {}),
        ...(input.transcript.provider ? { provider: input.transcript.provider } : {}),
        ...(input.transcript.model ? { model: input.transcript.model } : {}),
        ...(offset > 0 ? { startOffsetSec: offset } : {}),
        createdAt: now,
        segments: input.transcript.segments.map((segment) => ({ ...segment })),
      }
      const transcripts = normalizeTranscriptDocuments([...(current.project.transcripts ?? []), transcript])
      const createdIds = result.createdClipIds ?? []
      set({
        project: {
          ...current.project,
          visualTracks: result.state.tracks,
          visualClips: result.state.clips,
          transcripts,
        },
        visualSelection: {
          clipIds: createdIds,
          currentClipId: createdIds[0] ?? null,
          trackId: result.createdTrackId ?? result.affectedTrackIds[0] ?? current.visualSelection.trackId,
        },
      })
      commit('接受语音转写')
      return {
        ok: true,
        clipIds: createdIds,
        trackId: result.createdTrackId ?? result.affectedTrackIds[0],
        transcriptId: transcript.id,
      }
    },
    acceptSpeechTts: async (input) => {
      if (!(input.wav instanceof ArrayBuffer) || input.wav.byteLength < 44) {
        return { ok: false, error: 'TTS 音频数据无效' }
      }
      let buffer: AudioBuffer
      try {
        const engine = getAudioEngine()
        const ctx = engine.ensureContext()
        buffer = await ctx.decodeAudioData(input.wav.slice(0))
      } catch (err) {
        return { ok: false, error: `解码 TTS 音频失败：${formatErrorMessage(err)}` }
      }
      if (!buffer || !(buffer.duration > 0)) return { ok: false, error: 'TTS 音频时长无效' }
      const bytes = encodeWavCached(buffer)
      const checksum = computeMediaChecksum(bytes)
      const state = get()
      const existing = state.project.media ?? {}
      const mediaId = allocateSourceMediaId(
        `tts_${input.provider ?? 'speech'}`,
        Object.keys(existing),
        checksum,
      )
      const name =
        input.name?.trim() ||
        `配音 · ${input.provider ?? 'TTS'}${input.voice ? ` / ${input.voice}` : ''}`
      const startTime =
        typeof input.startTime === 'number' && Number.isFinite(input.startTime)
          ? Math.max(0, input.startTime)
          : get().currentTime
      return get().runProjectTransaction(
        '生成 TTS 配音',
        () => {
          const current = get()
          const track = createTrack(
            current.project.tracks.length,
            'audio',
            `配音 · ${input.provider ?? 'TTS'}`,
          )
          const clip = createClip(track.id, name, mediaId, buffer.duration, startTime)
          const mediaEntry = {
            ...createSourceMediaEntry(mediaId, name, buffer, checksum, 16),
            origin: {
              kind: 'generated' as const,
              provider: input.provider,
              model: input.model,
              createdAt: Date.now(),
            },
          }
          set({
            project: {
              ...current.project,
              tracks: [...current.project.tracks, track],
              clips: [...current.project.clips, clip],
              media: { ...(current.project.media ?? {}), [mediaId]: mediaEntry },
            },
            selectedClipIds: [clip.id],
            currentClipId: clip.id,
            currentTrackId: track.id,
          })
          getAudioEngine().setBuffer(mediaId, buffer, name)
          return {
            ok: true,
            clipId: clip.id,
            trackId: track.id,
            mediaId,
            durationSec: buffer.duration,
          }
        },
        (result) => result.ok,
      )
    },
    registerColorLut: (lut) => {
      const state = get()
      const existing = normalizeColorLuts(state.project.colorLuts)
      const duplicate = existing.find(
        (item) =>
          item.name === lut.name &&
          item.size === lut.size &&
          item.data.length === lut.data.length &&
          item.data.every((value, index) => value === lut.data[index]),
      )
      if (duplicate) return duplicate
      const id =
        lut.id?.trim() ||
        `lut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`
      const normalized = normalizeColorLuts([{ ...lut, id }])[0]
      if (!normalized) return null
      set({
        project: {
          ...state.project,
          colorLuts: [...existing, normalized],
        },
      })
      commit('导入 LUT')
      return normalized
    },
    acceptCutPlan: (cuts) => {
      const normalized = normalizeCutRanges(cuts)
      if (normalized.length === 0) return { ok: false, error: '没有可应用的删减区间' }
      const state = get()
      const visual = applyCutPlanToVisualClips(state.project.visualClips ?? [], normalized)
      const audio = applyCutPlanToAudioClips(state.project.clips, normalized)
      if (!visual.changed && !audio.changed) {
        return { ok: false, error: '删减区间未覆盖任何时间线片段' }
      }
      const affectedClipIds = [...visual.affectedIds, ...audio.affectedIds]
      const nextVisualIds = new Set(visual.items.map((clip) => clip.id))
      set({
        project: {
          ...state.project,
          visualClips: visual.items,
          clips: audio.items,
        },
        visualSelection: {
          clipIds: state.visualSelection.clipIds.filter((id) => nextVisualIds.has(id)),
          currentClipId:
            state.visualSelection.currentClipId &&
            nextVisualIds.has(state.visualSelection.currentClipId)
              ? state.visualSelection.currentClipId
              : null,
          trackId: state.visualSelection.trackId,
        },
        selectedClipIds: state.selectedClipIds.filter((id) =>
          audio.items.some((clip) => clip.id === id),
        ),
        currentClipId:
          state.currentClipId && audio.items.some((clip) => clip.id === state.currentClipId)
            ? state.currentClipId
            : null,
      })
      commit('应用字幕校对 CutPlan')
      return {
        ok: true,
        removedDurationSec: normalized.reduce(
          (sum, cut) => sum + (cut.endSec - cut.startSec),
          0,
        ),
        affectedClipIds,
      }
    },
    createVisualSequence: (input) => {
      const state = get()
      const result = createVisualSequenceProject(state.project, input)
      if (!result.ok || !result.project) return { ok: false, error: result.error ?? '新建序列失败' }
      getAudioEngine().resetTracks()
      set({
        project: rehydrateProject(result.project),
        visualSelection: emptyVisualSelection(),
        visualClipboard: null,
        selectedClipIds: [],
        currentClipId: null,
        currentTrackId: null,
        selection: null,
        viewport: null,
        currentTime: 0,
        arrangeTime: 0,
        playStartMarker: null,
        isPlaying: false,
        isPaused: false,
        loopStart: null,
        loopEnd: null,
      })
      commit('新建序列')
      get().refreshMissingMedia()
      return { ok: true, sequenceId: result.sequenceId }
    },
    switchVisualSequence: (sequenceId) => {
      const state = get()
      const result = switchVisualSequenceProject(state.project, sequenceId)
      if (!result.ok || !result.project) return { ok: false, error: result.error ?? '切换序列失败' }
      if (result.project === state.project) return { ok: true }
      getAudioEngine().resetTracks()
      set({
        project: rehydrateProject(result.project),
        visualSelection: emptyVisualSelection(),
        visualClipboard: null,
        selectedClipIds: [],
        currentClipId: null,
        currentTrackId: null,
        selection: null,
        viewport: null,
        currentTime: 0,
        arrangeTime: 0,
        playStartMarker: null,
        isPlaying: false,
        isPaused: false,
        loopStart: null,
        loopEnd: null,
      })
      commit('切换序列')
      get().refreshMissingMedia()
      return { ok: true }
    },
    renameVisualSequence: (sequenceId, name) => {
      const state = get()
      const result = renameVisualSequenceProject(state.project, sequenceId, name)
      if (!result.ok || !result.project) return { ok: false, error: result.error }
      set({ project: result.project })
      commit('重命名视觉序列')
      return { ok: true }
    },
    duplicateVisualSequence: (sequenceId) => {
      const state = get()
      const result = duplicateVisualSequenceProject(state.project, sequenceId)
      if (!result.ok || !result.project) return { ok: false, error: result.error }
      set({ project: result.project })
      commit('复制视觉序列')
      return { ok: true, sequenceId: result.sequenceId }
    },
    deleteVisualSequence: (sequenceId) => {
      const state = get()
      const result = deleteVisualSequenceProject(state.project, sequenceId)
      if (!result.ok || !result.project) return { ok: false, error: result.error }
      set({ project: result.project })
      commit('删除视觉序列')
      return { ok: true }
    },
    createCompoundFromSelection: (input) => {
      const state = get()
      const ids =
        input?.clipIds && input.clipIds.length > 0
          ? input.clipIds
          : state.visualSelection.clipIds.length > 0
            ? state.visualSelection.clipIds
            : state.visualSelection.currentClipId
              ? [state.visualSelection.currentClipId]
              : []
      const timeline = {
        canvas: state.project.canvas,
        tracks: state.project.visualTracks ?? [],
        clips: state.project.visualClips ?? [],
        precomps: state.project.precomps ?? [],
      }
      const result = createCompoundFromClips(timeline, ids, input?.name)
      if (!result.ok || !result.state || !result.clipId) {
        return { ok: false, error: result.error ?? '创建复合片段失败' }
      }
      const nextClip = result.state.clips.find((clip) => clip.id === result.clipId)
      set({
        project: {
          ...state.project,
          visualClips: result.state.clips,
          precomps: result.state.precomps,
        },
        visualSelection: {
          clipIds: [result.clipId],
          currentClipId: result.clipId,
          trackId: nextClip?.trackId ?? state.visualSelection.trackId,
        },
      })
      commit('创建复合片段')
      return { ok: true, clipId: result.clipId }
    },
    runPrecompTimelineOp: (precompId, operation, options) => {
      const state = get()
      const precomps = state.project.precomps ?? []
      const index = precomps.findIndex((item) => item.id === precompId)
      if (index < 0) {
        return {
          changed: false,
          label: '编辑复合片段',
          state: {
            canvas: state.project.canvas,
            tracks: state.project.visualTracks ?? [],
            clips: state.project.visualClips ?? [],
          },
          affectedClipIds: [],
          affectedTrackIds: [],
          warning: '复合片段不存在',
        }
      }
      const precomp = precomps[index]!
      const timeline: VisualTimelineState = {
        canvas: precomp.canvas,
        tracks: precomp.tracks,
        clips: precomp.clips,
      }
      const result = operation(timeline, visualMediaLookup(state.project.media))
      if (!result.changed) return result
      const nextPrecomps = precomps.map((item) =>
        item.id === precompId
          ? {
              ...item,
              canvas: result.state.canvas,
              tracks: result.state.tracks,
              clips: result.state.clips,
            }
          : item,
      )
      set({
        project: {
          ...state.project,
          precomps: nextPrecomps,
        },
      })
      commit(options?.coalesceKey ?? `${result.label}#${++visualCommitCounter}`)
      return result
    },
    renamePrecomp: (precompId, name) => {
      const trimmed = name.trim().slice(0, 80)
      if (!trimmed) return false
      const state = get()
      const precomps = state.project.precomps ?? []
      const index = precomps.findIndex((item) => item.id === precompId)
      if (index < 0) return false
      if (precomps[index]!.name === trimmed) return false
      const nextPrecomps = precomps.map((item) =>
        item.id === precompId ? { ...item, name: trimmed } : item,
      )
      set({ project: { ...state.project, precomps: nextPrecomps } })
      commit('重命名复合片段')
      return true
    },
    applyMulticamSwitch: (input) => {
      const state = get()
      if (input.sources.length < 2) {
        return { ok: false, error: '至少需要两个机位源片段' }
      }
      const maxDuration = input.sources.reduce(
        (max, item) => Math.max(max, item.durationSec),
        0,
      )
      if (!(maxDuration > 0)) return { ok: false, error: '多机位源时长无效' }
      const switches = normalizeMulticamSwitches(
        input.switches,
        input.sources.length,
        maxDuration,
      )
      const segments = buildMulticamSegments(input.sources, switches)
      if (segments.length === 0) return { ok: false, error: '没有可生成的多机位片段' }
      const track = createVisualTrack(0, input.trackName?.trim() || '多机位切换', 'video')
      const clips = segments.map((segment) =>
        createVisualClip({
          trackId: track.id,
          kind: 'video',
          name: `机位${segment.sourceIndex + 1} · ${segment.sourceName}`,
          mediaId: segment.mediaId,
          startTime: segment.startSec,
          duration: segment.durationSec,
          sourceIn: segment.sourceInSec,
        }),
      )
      set({
        project: {
          ...state.project,
          visualTracks: [track, ...(state.project.visualTracks ?? [])],
          visualClips: [...(state.project.visualClips ?? []), ...clips],
        },
        visualSelection: {
          clipIds: clips.map((clip) => clip.id),
          currentClipId: clips[0]?.id ?? null,
          trackId: track.id,
        },
      })
      commit('生成多机位切换')
      return { ok: true, trackId: track.id, clipIds: clips.map((clip) => clip.id) }
    },
    applyDuckingToAudioClip: (clipId, options = {}) => {
      const state = get()
      const clip = state.project.clips.find((item) => item.id === clipId)
      if (!clip || clip.kind !== 'audio') return { ok: false, error: '未找到要应用自动闪避的音频片段' }
      if (clip.locked === true) return { ok: false, error: '音频片段已锁定' }
      const track = state.project.tracks.find((item) => item.id === clip.trackId)
      if (!track || track.kind !== 'audio') return { ok: false, error: '音频片段所在轨道不存在' }
      const linkedVisual = state.project.visualClips.find((item) => item.linkedAudioClipId === clipId)
      const cfg = {
        amountDb: options.amountDb ?? linkedVisual?.audioDucking?.amountDb ?? -12,
        attackSec: options.attackSec ?? linkedVisual?.audioDucking?.attackSec ?? 0.08,
        releaseSec: options.releaseSec ?? linkedVisual?.audioDucking?.releaseSec ?? 0.25,
      }
      const intervals =
        options.primaryIntervals ??
        collectPrimaryIntervals(state.project, {
          excludeAudioClipId: clipId,
          excludeVisualClipId: linkedVisual?.id,
        })
      const rangeStart = clip.startTime
      const rangeEnd = clip.startTime + clip.duration
      const overlaps = intervals.some(
        (item) => item.startSec < rangeEnd - 1e-6 && item.endSec > rangeStart + 1e-6,
      )
      if (!overlaps) {
        return { ok: false, error: '所选范围内没有可触发闪避的主音频/MIDI 片段' }
      }
      const envelope = buildDuckingEnvelope(intervals, {
        ...cfg,
        rangeStartSec: rangeStart,
        rangeEndSec: rangeEnd,
      })
      const nextAutomation = mergeDuckingIntoAutomation(track.automation, envelope)
      if (JSON.stringify(nextAutomation) === JSON.stringify(normalizeTrackAutomation(track.automation))) {
        return { ok: false, error: '自动闪避结果未变化' }
      }
      set({
        project: {
          ...state.project,
          tracks: state.project.tracks.map((item) =>
            item.id === track.id ? { ...item, automation: nextAutomation } : item,
          ),
        },
      })
      commit('应用自动闪避')
      const points = nextAutomation.find((lane) => lane.parameter === 'volume')?.points.length ?? 0
      return { ok: true, trackId: track.id, points }
    },
    addBeatMarker: (timeSec) => {
      if (!Number.isFinite(timeSec) || timeSec < 0) return false
      const state = get()
      const current = state.project.beatMarkers ?? []
      const next = addBeatMarkerToList(current, timeSec)
      if (next.length === current.length) return false
      set({ project: { ...state.project, beatMarkers: next } })
      commit('添加节拍点')
      return true
    },
    addBeatMarkers: (timesSec) => {
      const state = get()
      const current = state.project.beatMarkers ?? []
      let next = current
      for (const timeSec of timesSec) next = addBeatMarkerToList(next, timeSec)
      const added = next.length - current.length
      if (added <= 0) return { added: 0, total: current.length }
      set({ project: { ...state.project, beatMarkers: next } })
      commit('添加节拍点')
      return { added, total: next.length }
    },
    removeBeatMarker: (timeSec, toleranceSec) => {
      const state = get()
      const current = state.project.beatMarkers ?? []
      const next = removeBeatMarkerFromList(current, timeSec, toleranceSec)
      if (next.length === current.length) return false
      set({
        project: {
          ...state.project,
          ...(next.length > 0 ? { beatMarkers: next } : { beatMarkers: undefined }),
        },
      })
      commit('删除节拍点')
      return true
    },
    clearBeatMarkers: () => {
      const state = get()
      if (!state.project.beatMarkers || state.project.beatMarkers.length === 0) return false
      set({ project: { ...state.project, beatMarkers: undefined } })
      commit('清空节拍点')
      return true
    },
    setCurrentTime: (t) => set({ currentTime: Math.max(0, t) }),
    setPlayStartMarker: (t) => set({ playStartMarker: t === null ? null : Math.max(0, t) }),
    clearPlayStartMarker: () => set({ playStartMarker: null }),
    setPlaying: (playing) => set({ isPlaying: playing }),
    setPaused: (paused) => set({ isPaused: paused }),
    setZoom: (px) => set({ pxPerSecond: Math.max(20, Math.min(800, px)) }),

    copySelectedClips: () => {
      const st = get()
      const ids =
        st.selectedClipIds.length > 0
          ? st.selectedClipIds
          : st.currentClipId
            ? [st.currentClipId]
            : []
      const clips = st.project.clips.filter((c) => ids.includes(c.id))
      if (clips.length === 0) return
      const anchor = Math.min(...clips.map((c) => c.startTime))
      set({
        clipClipboard: {
          anchor,
          clips: clips.map((c) =>
            c.kind === 'midi'
              ? { ...c, notes: c.notes.map((n) => ({ ...n })) }
              : { ...c },
          ),
        },
      })
    },

    pasteClipsAtPlayhead: () => {
      const st = get()
      const cb = st.clipClipboard
      if (!cb || cb.clips.length === 0) return
      const targetTime = st.currentTime
      const tracks = st.project.tracks
      const newClips: AnyClip[] = []
      for (const c of cb.clips) {
        const preferred = tracks.find((t) => t.id === c.trackId && t.kind === c.kind)
        const fallback = tracks.find((t) => t.kind === c.kind)
        const trackId = (preferred ?? fallback)?.id
        if (!trackId) continue
        const startTime = Math.max(0, targetTime + (c.startTime - cb.anchor))
        if (c.kind === 'midi') {
          newClips.push({
            ...c,
            id: genId('mclip'),
            trackId,
            startTime,
            notes: c.notes.map((n) => ({ ...n, id: genId('note') })),
          })
        } else {
          newClips.push({
            ...c,
            id: genId('clip'),
            trackId,
            startTime,
            buffer: c.buffer ?? getAudioEngine().getBuffer(c.filePath),
          })
        }
      }
      if (newClips.length === 0) return
      const ids = newClips.map((c) => c.id)
      set((s) => ({
        project: { ...s.project, clips: [...s.project.clips, ...newClips] },
        selectedClipIds: ids,
        currentClipId: ids[0] ?? null,
      }))
      commit('pasteClips')
    },

    deleteSelectedClips: () => {
      const st = get()
      const ids = new Set(
        st.selectedClipIds.length > 0
          ? st.selectedClipIds
          : st.currentClipId
            ? [st.currentClipId]
            : [],
      )
      if (ids.size === 0) return
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.filter((c) => !ids.has(c.id)),
        },
        selectedClipIds: [],
        currentClipId: null,
      }))
      commit('deleteClips')
    },

    nudgeSelectedClips: (deltaSec, deltaTrack) => {
      const st = get()
      const ids = new Set(
        st.selectedClipIds.length > 0
          ? st.selectedClipIds
          : st.currentClipId
            ? [st.currentClipId]
            : [],
      )
      if (ids.size === 0) return
      const tracks = st.project.tracks
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) => {
            if (!ids.has(c.id)) return c
            let trackId = c.trackId
            if (deltaTrack !== 0) {
              const idx = tracks.findIndex((t) => t.id === c.trackId)
              let next = idx
              do {
                next += deltaTrack
              } while (
                next >= 0 &&
                next < tracks.length &&
                tracks[next]!.kind !== c.kind
              )
              if (next >= 0 && next < tracks.length) trackId = tracks[next]!.id
            }
            return {
              ...c,
              trackId,
              startTime: Math.max(0, c.startTime + deltaSec),
            }
          }),
        },
      }))
      commit('nudgeClips')
    },

    splitAllAtPlayhead: () => {
      const st = get()
      const t = st.currentTime
      const targets = st.project.clips.filter(
        (c) => c.startTime + 0.01 < t && c.startTime + c.duration - 0.01 > t,
      )
      for (const c of targets) {
        get().splitClipAt(c.id, t)
      }
    },
    setLoopStart: (t) => set({ loopStart: t }),
    setLoopEnd: (t) => set({ loopEnd: t }),
    clearLoop: () => set({ loopStart: null, loopEnd: null }),

    addTrackWithClip: (fileName, filePath, duration) => {
      const state = get()
      const trackIndex = state.project.tracks.length
      const track = createTrack(trackIndex, 'audio', fileName.replace(/\.[^.]+$/, ''))
      const clip = createClip(track.id, fileName, filePath, duration, 0)
      set({
        project: {
          ...state.project,
          tracks: [...state.project.tracks, track],
          clips: [...state.project.clips, clip],
        },
      })
      commit('addTrackWithClip')
      return track
    },

    addTrack: (kind, name) => {
      const state = get()
      const index = state.project.tracks.length
      const track = createTrack(
        index,
        kind,
        name ?? `${kind === 'midi' ? 'MIDI' : '音频'} ${index + 1}`,
      )
      set({
        project: { ...state.project, tracks: [...state.project.tracks, track] },
      })
      commit('addTrack')
      return track
    },

    createSamplerTrack: (source, opts) => {
      const state = get()
      const index = state.project.tracks.length
      const baseName = source.name.replace(/\.[^.]+$/, '')
      const track = createTrack(index, 'midi', `${baseName} 采样`)
      track.sampler = {
        sampleFile: source.filePath,
        sampleName: source.name,
        rootNote: 60,
        keyLow: 24,
        keyHigh: 96,
        attack: 0.005,
        decay: 0.08,
        sustain: 0.8,
        release: 0.2,
        cutoff: 12000,
        gain: 0.9,
        ...opts,
      }
      set({
        project: { ...state.project, tracks: [...state.project.tracks, track] },
      })
      commit('createSamplerTrack')
      return track
    },

    updateSampler: (trackId, patch) => {
      updateProject('updateSampler', (p) => ({
        ...p,
        tracks: p.tracks.map((t) =>
          t.id === trackId && t.sampler
            ? { ...t, sampler: { ...t.sampler, ...patch } }
            : t,
        ),
      }))
    },

    removeTrack: (trackId) => {
      // 只从工程数据里移除轨道和引用，不触碰磁盘媒体文件；
      // removeTrack 会进入撤销历史，Ctrl+Z 可恢复。
      set((s) => ({
        project: {
          ...s.project,
          tracks: s.project.tracks.filter((t) => t.id !== trackId),
          clips: s.project.clips.filter((c) => c.trackId !== trackId),
        },
      }))
      commit('removeTrack')
    },

    duplicateTrack: (trackId) => {
      const state = get()
      const track = state.project.tracks.find((t) => t.id === trackId)
      if (!track) return
      const newTrack: AudioTrack = {
        ...track,
        id: genId('track'),
        name: `${track.name} 副本`,
        armed: false,
      }
      const clips = state.project.clips
        .filter((c) => c.trackId === trackId)
        .map((c) =>
          c.kind === 'midi'
            ? {
                ...c,
                id: genId('mclip'),
                trackId: newTrack.id,
                notes: c.notes.map((n) => ({ ...n, id: genId('note') })),
              }
            : {
                ...c,
                id: genId('clip'),
                trackId: newTrack.id,
                buffer: c.buffer ?? getAudioEngine().getBuffer(c.filePath),
              },
        )
      set((s) => ({
        project: {
          ...s.project,
          tracks: [...s.project.tracks, newTrack],
          clips: [...s.project.clips, ...clips],
        },
      }))
      commit('duplicateTrack')
    },

    renameTrack: (trackId, name) => {
      updateProject('renameTrack', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { name }),
      }))
    },

    toggleMute: (trackId) => {
      const state = get()
      const track = state.project.tracks.find((t) => t.id === trackId)
      if (!track) return
      updateProject('toggleMute', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { muted: !track.muted }),
      }))
    },

    toggleSolo: (trackId) => {
      const state = get()
      const track = state.project.tracks.find((t) => t.id === trackId)
      if (!track) return
      updateProject('toggleSolo', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { solo: !track.solo }),
      }))
    },

    setTrackGain: (trackId, gain) => {
      // Coalesced: many onChange ticks during a slider drag collapse to one entry
      updateProject('setTrackGain', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { gain }),
      }))
    },

    setTrackPan: (trackId, pan) => {
      updateProject('setTrackPan', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { pan }),
      }))
    },

    setTrackColor: (trackId, color) => {
      updateProject('setTrackColor', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { color }),
      }))
    },

    setTrackArmed: (trackId, armed) => {
      updateProject('setTrackArmed', (p) => {
        const target = p.tracks.find((t) => t.id === trackId)
        if (!target || target.kind !== 'audio') return p
        // R0-BJ 多轨录音：每条音频轨独立 R 预备，不再自动取消其他轨
        return {
          ...p,
          tracks: updateTrack(p.tracks, trackId, { armed }),
        }
      })
    },

    setTrackInputDevice: (trackId, deviceId) => {
      const normalized = normalizeInputDeviceId(deviceId)
      // 不同轨/不同设备的选择各自形成独立撤销步骤，不被 500ms 合并窗口吞掉
      updateProject(`setTrackInputDevice:${trackId}:${normalized ?? 'default'}`, (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { inputDeviceId: normalized }),
      }))
    },

    setTrackMute: (trackId, muted) => {
      updateProject('setTrackMute', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { muted }),
      }))
    },

    setTrackSolo: (trackId, solo) => {
      updateProject('setTrackSolo', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { solo }),
      }))
    },

    bulkSetMuted: (muted) => {
      updateProject('bulkSetMuted', (p) => ({
        ...p,
        tracks: p.tracks.map((t) => ({ ...t, muted })),
      }))
    },

    unsoloAll: () => {
      updateProject('unsoloAll', (p) => ({
        ...p,
        tracks: p.tracks.map((t) => ({ ...t, solo: false })),
      }))
    },

    duplicateSelection: () => {
      const state = get()
      const ids =
        state.selectedClipIds.length > 0
          ? state.selectedClipIds
          : state.currentClipId
            ? [state.currentClipId]
            : []
      const clips = state.project.clips.filter((c) => ids.includes(c.id))
      if (clips.length === 0) return
      const minStart = Math.min(...clips.map((c) => c.startTime))
      const maxEnd = Math.max(...clips.map((c) => c.startTime + c.duration))
      const offset = maxEnd - minStart + 0.1
      const engine = getAudioEngine()
      const copies: AnyClip[] = clips.map((c) => {
        if (c.kind === 'midi') {
          return {
            ...c,
            id: genId('mclip'),
            startTime: c.startTime + offset,
            notes: c.notes.map((n) => ({ ...n, id: genId('note') })),
          }
        }
        const buf = c.buffer ?? engine.getBuffer(c.filePath)
        return {
          ...c,
          id: genId('clip'),
          startTime: c.startTime + offset,
          buffer: buf,
        }
      })
      const newIds = copies.map((c) => c.id)
      set((s) => ({
        project: { ...s.project, clips: [...s.project.clips, ...copies] },
        selectedClipIds: newIds,
        currentClipId: newIds[0] ?? null,
      }))
      commit('duplicateSelection')
    },

    setProjectName: (name) => {
      updateProject('setProjectName', (p) => ({ ...p, name }))
    },

    // ===== L8 Transport =====
    setProjectTempo: (bpm) => {
      if (!Number.isFinite(bpm)) return
      const clamped = Math.max(20, Math.min(300, Math.round(bpm)))
      updateProject('setProjectTempo', (p) => ({ ...p, tempo: clamped }))
      // 同步 metronome bus gain（如有需要），但节拍器 v1 在下次 play 时生效
    },
    setProjectTimeSignature: (ts) => {
      if (!['4/4', '3/4', '6/8', '7/8'].includes(ts)) return
      updateProject('setProjectTimeSignature', (p) => ({
        ...p,
        timeSignature: ts,
        metronomePattern: normalizeMetronomePattern(p.metronomePattern, ts),
      }))
      syncMetronomeToEngine()
    },
    setProjectKey: (k) => {
      if (!k || !k.root || !k.mode) return
      updateProject('setProjectKey', (p) => ({ ...p, key: { root: k.root, mode: k.mode } }))
    },
    toggleMetronome: () => {
      const next = !get().project.metronomeEnabled
      updateProject('toggleMetronome', (p) => ({ ...p, metronomeEnabled: next }))
      syncMetronomeToEngine()
    },
    toggleMetronomeMute: () => {
      const next = !get().project.metronomeMuted
      updateProject('toggleMetronomeMute', (p) => ({ ...p, metronomeMuted: next }))
      syncMetronomeToEngine()
    },
    setMetronomeMute: (muted) => {
      updateProject('setMetronomeMute', (p) => ({ ...p, metronomeMuted: muted }))
      syncMetronomeToEngine()
    },
    setMetronomeEnabled: (enabled) => {
      updateProject('setMetronomeEnabled', (p) => ({ ...p, metronomeEnabled: enabled }))
      syncMetronomeToEngine()
    },
    setMetronomeGain: (gain) => {
      updateProject('setMetronomeGain', (p) => ({
        ...p,
        metronomeGain: Math.max(0, Math.min(1.5, gain)),
      }))
      syncMetronomeToEngine()
    },
    setMetronomeSound: (sound) => {
      updateProject('setMetronomeSound', (p) => ({ ...p, metronomeSound: sound }))
      syncMetronomeToEngine()
    },
    setMetronomePattern: (pattern) => {
      updateProject('setMetronomePattern', (p) => ({
        ...p,
        metronomePattern: normalizeMetronomePattern(pattern, p.timeSignature),
      }))
      syncMetronomeToEngine()
    },

    // ===== L8 Piano Roll =====
    setPianoRollViewport: (start, end) => {
      const a = Math.max(0, Math.min(start, end))
      const b = Math.max(start, end)
      set({ pianoRollViewport: { startLocal: a, endLocal: b } })
    },
    setPianoRollTool: (t) => set({ pianoRollTool: t }),
    setPianoRollSelection: (sel) => set({ pianoRollSelection: sel }),
    toggleScaleHighlight: () =>
      set((s) => ({ scaleHighlightEnabled: !s.scaleHighlightEnabled })),

    addMidiNote: (clipId, pitch, startSec, durationSec, velocity = 96) => {
      const np = Math.max(0, Math.min(127, Math.round(pitch)))
      const ns = Math.max(0, startSec)
      const nd = Math.max(0.02, durationSec)
      const nv = Math.max(1, Math.min(127, Math.round(velocity)))
      const newNote = createMidiNote(np, ns, nd, nv)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi'
              ? { ...c, notes: [...c.notes, newNote], duration: Math.max(c.duration, ns + nd) }
              : c,
          ),
        },
      }))
      commit('addMidiNote')
      // 不在 playing 时也调 updateMidiClip 是 no-op；播放中会重建调度
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (clip && clip.kind === 'midi') {
        getAudioEngine().updateMidiClip(clip.trackId, clipId, clip.notes, clip.duration)
      }
      return newNote.id
    },

    removeMidiNotes: (clipId, noteIds) => {
      if (noteIds.length === 0) return
      const idSet = new Set(noteIds)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi'
              ? { ...c, notes: c.notes.filter((n) => !idSet.has(n.id)) }
              : c,
          ),
        },
        pianoRollSelection:
          s.pianoRollSelection &&
          s.pianoRollSelection.noteIds.some((id) => idSet.has(id))
            ? {
                noteIds: s.pianoRollSelection.noteIds.filter((id) => !idSet.has(id)),
                pitchMin: 0,
                pitchMax: 0,
              }
            : s.pianoRollSelection,
      }))
      commit('removeMidiNotes')
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (clip && clip.kind === 'midi') {
        getAudioEngine().updateMidiClip(clip.trackId, clipId, clip.notes, clip.duration)
      }
    },

    moveMidiNotes: (clipId, noteIds, deltaSec, deltaPitch) => {
      if (noteIds.length === 0) return
      const idSet = new Set(noteIds)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) => {
            if (c.id !== clipId || c.kind !== 'midi') return c
            const updated = c.notes.map((n) =>
              idSet.has(n.id)
                ? {
                    ...n,
                    startSec: Math.max(0, n.startSec + deltaSec),
                    pitch: Math.max(0, Math.min(127, n.pitch + deltaPitch)),
                    // 手动改音高/位置后视为已核对，不再保留转写置信度
                    confidence: undefined,
                  }
                : n,
            )
            const maxEnd = updated.reduce(
              (m, n) => Math.max(m, n.startSec + n.durationSec),
              c.duration,
            )
            return { ...c, notes: updated, duration: Math.max(c.duration, maxEnd) }
          }),
        },
      }))
      commit('moveMidiNotes')
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (clip && clip.kind === 'midi') {
        getAudioEngine().updateMidiClip(clip.trackId, clipId, clip.notes, clip.duration)
      }
    },

    resizeMidiNotes: (clipId, noteIds, newDuration, edge) => {
      if (noteIds.length === 0) return
      const nd = Math.max(0.02, newDuration)
      const idSet = new Set(noteIds)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) => {
            if (c.id !== clipId || c.kind !== 'midi') return c
            const updated = c.notes.map((n) => {
              if (!idSet.has(n.id)) return n
              if (edge === 'right') {
                return { ...n, durationSec: nd, confidence: undefined }
              } else {
                // left edge: keep right edge fixed, adjust start + duration
                const rightEdge = n.startSec + n.durationSec
                const newStart = Math.max(0, rightEdge - nd)
                return { ...n, startSec: newStart, durationSec: rightEdge - newStart, confidence: undefined }
              }
            })
            const maxEnd = updated.reduce(
              (m, n) => Math.max(m, n.startSec + n.durationSec),
              c.duration,
            )
            return { ...c, notes: updated, duration: Math.max(c.duration, maxEnd) }
          }),
        },
      }))
      commit('resizeMidiNotes')
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (clip && clip.kind === 'midi') {
        getAudioEngine().updateMidiClip(clip.trackId, clipId, clip.notes, clip.duration)
      }
    },

    setMidiNoteVelocity: (clipId, noteIds, velocity) => {
      if (noteIds.length === 0) return
      const nv = Math.max(1, Math.min(127, Math.round(velocity)))
      const idSet = new Set(noteIds)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi'
              ? {
                  ...c,
                  notes: c.notes.map((n) => (idSet.has(n.id) ? { ...n, velocity: nv } : n)),
                }
              : c,
          ),
        },
      }))
      commit('setMidiNoteVelocity')
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (clip && clip.kind === 'midi') {
        getAudioEngine().updateMidiClip(clip.trackId, clipId, clip.notes, clip.duration)
      }
    },

    selectAllNotes: (clipId) => {
      const clip = get().project.clips.find((c) => c.id === clipId)
      if (!clip || clip.kind !== 'midi' || clip.notes.length === 0) {
        set({ pianoRollSelection: { noteIds: [], pitchMin: 0, pitchMax: 0 } })
        return
      }
      let pMin = 127
      let pMax = 0
      for (const n of clip.notes) {
        if (n.pitch < pMin) pMin = n.pitch
        if (n.pitch > pMax) pMax = n.pitch
      }
      set({
        pianoRollSelection: {
          noteIds: clip.notes.map((n) => n.id),
          pitchMin: pMin,
          pitchMax: pMax,
        },
      })
    },

    // ===== L8.3 =====
    quantizeMidiNotes: (clipId, noteIds, grid) => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (!clip || clip.kind !== 'midi' || clip.notes.length === 0) return
      const secPerBeat = 60 / state.project.tempo
      const idSet = noteIds.length > 0 ? new Set(noteIds) : null
      const updated = quantizeNotes(
        clip.notes,
        grid,
        secPerBeat,
        state.project.timeSignature,
      ).map((n) => {
        if (idSet && !idSet.has(n.id)) return n
        return n
      })
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi' ? { ...c, notes: updated } : c,
          ),
        },
      }))
      commit('quantizeMidiNotes')
      getAudioEngine().updateMidiClip(clip.trackId, clipId, updated, clip.duration)
    },

    copyMidiNotes: (clipId, noteIds) => {
      const clip = get().project.clips.find((c) => c.id === clipId)
      if (!clip || clip.kind !== 'midi') return
      const idSet = new Set(noteIds)
      const copied = clip.notes.filter((n) => idSet.has(n.id)).map((n) => ({ ...n }))
      if (copied.length === 0) return
      let earliest = Infinity
      for (const n of copied) {
        if (n.startSec < earliest) earliest = n.startSec
      }
      set({ pianoRollClipboard: { notes: copied, earliestStartSec: earliest } })
    },

    pasteMidiNotes: (targetClipId) => {
      const state = get()
      const cb = state.pianoRollClipboard
      if (!cb || cb.notes.length === 0) return
      const target = state.project.clips.find((c) => c.id === targetClipId)
      if (!target || target.kind !== 'midi') return
      const secPerBeat = 60 / state.project.tempo
      const offset = secPerBeat // +1 beat 偏移
      const newNotes: MidiNote[] = cb.notes.map((n) => {
        const newStart = n.startSec - cb.earliestStartSec + offset
        return createMidiNote(
          n.pitch,
          newStart,
          n.durationSec,
          n.velocity,
        )
      })
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) => {
            if (c.id !== targetClipId || c.kind !== 'midi') return c
            const merged = [...c.notes, ...newNotes]
            const maxEnd = merged.reduce(
              (m, n) => Math.max(m, n.startSec + n.durationSec),
              c.duration,
            )
            return { ...c, notes: merged, duration: Math.max(c.duration, maxEnd) }
          }),
        },
        pianoRollSelection: {
          noteIds: newNotes.map((n) => n.id),
          pitchMin: Math.min(...newNotes.map((n) => n.pitch)),
          pitchMax: Math.max(...newNotes.map((n) => n.pitch)),
        },
      }))
      commit('pasteMidiNotes')
    },

    moveClip: (clipId, newStartTime, newTrackId) => {
      // 若该 clip 属于某 group，整组一起平移（保留组内相对位置）
      const state = get()
      const group = (state.project.groups ?? []).find((g) => g.clipIds.includes(clipId))
      const main = state.project.clips.find((c) => c.id === clipId)
      if (!main) return
      const requestedTrack = newTrackId
        ? state.project.tracks.find((t) => t.id === newTrackId)
        : undefined

      if (!group) {
        const targetTrackId = trackAcceptsClip(requestedTrack, main)
          ? requestedTrack!.id
          : main.trackId
        updateProjectQuiet('moveClip', (p) => ({
          ...p,
          clips: p.clips.map((c) =>
            c.id === clipId
              ? { ...c, startTime: Math.max(0, newStartTime), trackId: targetTrackId }
              : c,
          ),
        }))
        return
      }

      const delta = newStartTime - main.startTime
      const groupClips = state.project.clips.filter((c) => group.clipIds.includes(c.id))
      const canRetargetGroup =
        !!requestedTrack && groupClips.every((c) => c.kind === requestedTrack.kind)
      updateProjectQuiet('moveGroup', (p) => ({
        ...p,
        clips: p.clips.map((c) =>
          group.clipIds.includes(c.id)
            ? {
                ...c,
                startTime: Math.max(0, c.startTime + delta),
                trackId: canRetargetGroup ? requestedTrack!.id : c.trackId,
              }
            : c,
        ),
      }))
    },

    renameClip: (clipId, name) => {
      updateProject('renameClip', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === clipId ? { ...c, name } : c)),
      }))
    },

    setClipColor: (clipId, color) => {
      updateProject('setClipColor', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === clipId ? { ...c, color } : c)),
      }))
    },

    setClipGain: (clipId, gain) => {
      updateProject('setClipGain', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === clipId ? { ...c, gain: Math.max(0, gain) } : c)),
      }))
    },

    stretchClipTimePitch: async (clipId, opts) => {
      const clip = get().project.clips.find((c) => c.id === clipId)
      if (!clip || !isAudioClip(clip)) return { ok: false, error: '请选择音频片段' }
      const engine = getAudioEngine()
      const srcBuffer = clip.buffer ?? engine.getBuffer(clip.filePath)
      if (!srcBuffer) return { ok: false, error: '片段缺少可用音频缓冲' }
      const normalized = normalizeTimeTransformOptions(opts)
      if (
        Math.abs(normalized.semitones) < 1e-6 &&
        Math.abs(normalized.stretch - 1) < 1e-6
      ) {
        return { ok: true, duration: clip.duration }
      }
      const sampleRate = srcBuffer.sampleRate
      const startSample = Math.max(0, Math.round((clip.offset ?? 0) * sampleRate))
      const maxLen = srcBuffer.length - startSample
      if (maxLen <= 1) return { ok: false, error: '片段长度不足，无法处理' }
      const length = Math.max(1, Math.min(maxLen, Math.round(clip.duration * sampleRate)))
      const channels: Float32Array[] = []
      for (let c = 0; c < srcBuffer.numberOfChannels; c++) {
        channels.push(srcBuffer.getChannelData(c).slice(startSample, startSample + length))
      }
      const processed = processTimePitch(channels, normalized)
      const out = engine.ensureContext().createBuffer(
        srcBuffer.numberOfChannels,
        Math.max(1, processed[0]?.length ?? 1),
        sampleRate,
      )
      for (let c = 0; c < srcBuffer.numberOfChannels; c++) {
        if (processed[c]) out.copyToChannel(processed[c]!, c)
      }
      const key = `stretch_${clip.id}_${Date.now().toString(36)}`
      engine.setBuffer(key, out, `${clip.name}_变速变调`)
      updateProject('stretchClipTimePitch', (p) => ({
        ...p,
        clips: p.clips.map((c) =>
          c.id === clipId && isAudioClip(c)
            ? { ...c, filePath: key, buffer: out, offset: 0, duration: out.duration }
            : c,
        ),
      }))
      return { ok: true, duration: out.duration }
    },

    applyClipProcess: async (clipId, processId, params) => {
      const def = effectRegistry.get(processId)
      if (!def || (def.kind !== 'process' && def.kind !== 'both') || !def.apply) {
        return { ok: false, error: `未知离线处理算法：${processId}` }
      }
      return get().applyClipProcessChain(clipId, [{ processId, params: params ?? {} }])
    },

    applyClipProcessChain: async (clipId, steps, options) =>
      get().applyClipsProcessChain([clipId], steps, options),

    applyClipsProcessChain: async (clipIds, steps, options) => {
      const uniqueIds = Array.from(new Set(clipIds))
      const targetClips: AudioClip[] = []
      for (const id of uniqueIds) {
        const clip = get().project.clips.find((c) => c.id === id)
        if (clip && isAudioClip(clip)) targetClips.push(clip)
      }
      if (targetClips.length === 0) return { ok: false, error: '请选择音频片段' }
      if (!steps || steps.length === 0) return { ok: false, error: '请至少添加一个处理步骤' }
      let normalized: ProcessStep[]
      try {
        normalized = normalizeProcessSteps(steps)
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
      if (isProcessChainNoOp(normalized)) {
        return {
          ok: true,
          changed: false,
          duration: targetClips[0]!.duration,
          processedCount: 0,
        }
      }
      const engine = getAudioEngine()
      const chainLabel = normalized
        .map((step) => effectRegistry.get(step.processId)?.name ?? step.processId)
        .join(' → ')
      const results: Array<{
        clipId: string
        key: string
        out: AudioBuffer
        label: string
      }> = []
      const total = targetClips.length
      for (let index = 0; index < total; index++) {
        const clip = targetClips[index]!
        const srcBuffer = clip.buffer ?? engine.getBuffer(clip.filePath)
        if (!srcBuffer) {
          return { ok: false, error: `片段 ${clip.name} 缺少可用音频缓冲` }
        }
        const sampleRate = srcBuffer.sampleRate
        const startSample = Math.max(0, Math.round((clip.offset ?? 0) * sampleRate))
        const maxLen = srcBuffer.length - startSample
        if (maxLen <= 1) {
          return { ok: false, error: `片段 ${clip.name} 长度不足，无法处理` }
        }
        const length = Math.max(1, Math.min(maxLen, Math.round(clip.duration * sampleRate)))
        const channels: Float32Array[] = []
        for (let c = 0; c < srcBuffer.numberOfChannels; c++) {
          channels.push(srcBuffer.getChannelData(c).slice(startSample, startSample + length))
        }
        let processed: Float32Array[]
        try {
          const outcome = await applyProcessChainAsync(channels, normalized, {
            shouldCancel: options?.shouldCancel,
            onProgress: (progress) =>
              options?.onProgress?.({
                ...progress,
                clipIndex: index,
                clipTotal: total,
              }),
          })
          if (!outcome.ok) {
            return { ok: false, cancelled: true, error: '已取消处理，未修改工程' }
          }
          processed = outcome.channels
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
        const outChannels = Math.max(1, processed.length)
        const out = engine
          .ensureContext()
          .createBuffer(outChannels, Math.max(1, processed[0]?.length ?? 1), sampleRate)
        for (let c = 0; c < outChannels; c++) {
          if (processed[c]) out.copyToChannel(processed[c]!, c)
        }
        results.push({
          clipId: clip.id,
          key: `process_chain_${clip.id}_${Date.now().toString(36)}_${index}`,
          out,
          label: `${clip.name}_${chainLabel}`,
        })
      }
      for (const result of results) {
        engine.setBuffer(result.key, result.out, result.label)
      }
      const byId = new Map(results.map((result) => [result.clipId, result]))
      updateProject('applyClipProcessChain', (p) => ({
        ...p,
        clips: p.clips.map((c) => {
          const result = byId.get(c.id)
          return result && isAudioClip(c)
            ? {
                ...c,
                filePath: result.key,
                buffer: result.out,
                offset: 0,
                duration: result.out.duration,
              }
            : c
        }),
      }))
      return {
        ok: true,
        changed: true,
        duration: results[0]?.out.duration,
        processedCount: results.length,
      }
    },

    toggleClipLock: (clipId) => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (!clip) return
      updateProject('toggleClipLock', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === clipId ? { ...c, locked: !clip.locked } : c)),
      }))
    },

    groupSelectedClips: () => {
      const state = get()
      const ids = state.selectedClipIds.length > 0 ? state.selectedClipIds : state.currentClipId ? [state.currentClipId] : []
      if (ids.length < 2) return null
      const group: ClipGroup = {
        id: genId('group'),
        name: `Group ${(state.project.groups?.length ?? 0) + 1}`,
        clipIds: [...ids],
      }
      updateProject('groupSelectedClips', (p) => ({
        ...p,
        groups: [...(p.groups ?? []), group],
      }))
      return group.id
    },

    ungroupSelectedClips: () => {
      const state = get()
      const sel = new Set(state.selectedClipIds.length > 0 ? state.selectedClipIds : state.currentClipId ? [state.currentClipId] : [])
      if (sel.size === 0) return
      updateProject('ungroupSelectedClips', (p) => ({
        ...p,
        groups: (p.groups ?? []).filter((g) => !g.clipIds.some((id) => sel.has(id))),
      }))
    },

    snapClipToZeroCrossings: (clipId) => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (!clip || !isAudioClip(clip)) return
      const buf = clip.buffer ?? getAudioEngine().getBuffer(clip.filePath)
      if (!buf) return
      const sr = buf.sampleRate
      const ch = buf.getChannelData(0)
      // 在 offset 附近搜最近过零点
      const leftSample = nearestZeroCrossing(ch, Math.floor(clip.offset * sr), sr)
      const rightSample = nearestZeroCrossing(ch, Math.floor((clip.offset + clip.duration) * sr), sr)
      const newOffset = leftSample / sr
      const newDuration = Math.max(0.001, (rightSample - leftSample) / sr)
      const deltaStart = newOffset - clip.offset
      const newStartTime = Math.max(0, clip.startTime + deltaStart)
      updateProject('snapClipToZeroCrossings', (p) => ({
        ...p,
        clips: p.clips.map((c) =>
          c.id === clipId
            ? { ...c, offset: newOffset, duration: newDuration, startTime: newStartTime }
            : c,
        ),
      }))
    },

    splitSelectedAtPlayhead: () => {
      const state = get()
      const ids = state.selectedClipIds.length > 0 ? state.selectedClipIds : state.currentClipId ? [state.currentClipId] : []
      const t = state.currentTime
      for (const id of ids) {
        get().splitClipAt(id, t)
      }
    },

    resizeClipLeft: (clipId, newOffset, newDuration, newStartTime) => {
      updateProjectQuiet('resizeClipLeft', (p) => ({
        ...p,
        clips: p.clips.map((c) =>
          c.id === clipId
            ? {
                ...c,
                offset: Math.max(0, newOffset),
                duration: Math.max(0.05, newDuration),
                startTime: Math.max(0, newStartTime),
              }
            : c,
        ),
      }))
    },

    resizeClipRight: (clipId, newDuration) => {
      updateProjectQuiet('resizeClipRight', (p) => ({
        ...p,
        clips: p.clips.map((c) =>
          c.id === clipId ? { ...c, duration: Math.max(0.05, newDuration) } : c,
        ),
      }))
    },

    splitClipAt: (clipId, atTime) => {
      set((s) => {
        const clip = s.project.clips.find((c) => c.id === clipId)
        if (!clip) return s
        const clipEnd = clip.startTime + clip.duration
        if (atTime <= clip.startTime + 0.01 || atTime >= clipEnd - 0.01) return s
        const leftDuration = atTime - clip.startTime
        if (isAudioClip(clip)) {
          const newClip: AudioClip = {
            ...clip,
            id: `${clip.id}_b_${Date.now().toString(36)}`,
            startTime: atTime,
            duration: clipEnd - atTime,
            offset: clip.offset + leftDuration,
          }
          const updatedClip: AudioClip = { ...clip, duration: leftDuration }
          return {
            project: {
              ...s.project,
              clips: s.project.clips.flatMap((c) =>
                c.id === clipId ? [updatedClip, newClip] : [c],
              ),
            },
          }
        }
        const leftNotes: MidiNote[] = []
        const rightNotes: MidiNote[] = []
        for (const note of clip.notes) {
          const absStart = note.startSec
          const absEnd = note.startSec + note.durationSec
          if (absEnd <= leftDuration) {
            leftNotes.push(note)
          } else if (absStart >= leftDuration) {
            rightNotes.push({
              ...note,
              id: genId('note'),
              startSec: absStart - leftDuration,
            })
          } else {
            leftNotes.push({
              ...note,
              durationSec: Math.max(0.01, leftDuration - absStart),
            })
            rightNotes.push({
              ...note,
              id: genId('note'),
              startSec: 0,
              durationSec: Math.max(0.01, absEnd - leftDuration),
            })
          }
        }
        const rightClip: MidiClip = {
          ...clip,
          id: genId('mclip'),
          startTime: atTime,
          duration: clipEnd - atTime,
          notes: rightNotes,
        }
        const leftClip: MidiClip = { ...clip, duration: leftDuration, notes: leftNotes }
        return {
          project: {
            ...s.project,
            clips: s.project.clips.flatMap((c) =>
              c.id === clipId ? [leftClip, rightClip] : [c],
            ),
          },
        }
      })
      commit('splitClipAt')
    },

    attachBufferToClip: (clipId, buffer) => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (!clip || !isAudioClip(clip)) return null
      const mediaTable = state.project.media ?? {}
      const bytes = encodeWavCached(buffer)
      const checksum = computeMediaChecksum(bytes)
      const current = mediaTable[clip.filePath]
      let mediaId = clip.filePath
      let reused = false
      if (current) {
        if (!current.checksum || current.checksum === checksum) {
          mediaId = clip.filePath
        } else {
          mediaId = allocateSourceMediaId(clip.filePath, Object.keys(mediaTable), checksum)
        }
      } else {
        const duplicate = findSourceMediaByChecksum(mediaTable, checksum)
        if (duplicate) {
          mediaId = duplicate.id
          reused = true
        } else {
          mediaId = allocateSourceMediaId(clip.filePath, Object.keys(mediaTable), checksum)
        }
      }
      const sourceName =
        mediaTable[mediaId]?.name || clip.name || basenameOf(clip.filePath)
      const entry = createSourceMediaEntry(mediaId, sourceName, buffer, checksum, 16)
      const clips = state.project.clips.map((c) =>
        c.id === clipId && isAudioClip(c)
          ? { ...c, filePath: mediaId, buffer, duration: buffer.duration }
          : c,
      )
      set({
        project: {
          ...state.project,
          clips,
          media: { ...mediaTable, [mediaId]: entry },
        },
      })
      getAudioEngine().setBuffer(mediaId, buffer, entry.name)
      return { mediaId, reused }
    },

    refreshMissingMedia: () => {
      const engine = getAudioEngine()
      const state = get()
      const audioMissing = findMissingMediaRefs(
        state.project.clips,
        (clip) => !!clip.buffer || !!engine.getBuffer(clip.filePath),
      )
      const visualMissing = findMissingVisualMediaRefs(
        state.project.visualClips,
        state.project.media,
        (media) => !!state.visualMediaRuntime[media.id]?.url,
      )
      set({ missingMedia: [...audioMissing, ...visualMissing] })
    },

    relinkMissingMedia: async (mediaId, filePath, fileName) => {
      const entry = get().missingMedia.find((item) => item.mediaId === mediaId)
      if (!entry) return { ok: false, error: '未找到缺失媒体条目' }
      try {
        if (entry.kind === 'video' || entry.kind === 'image') {
          const state = get()
          const referencedIds = state.project.visualClips
            .filter((clip) => clip.mediaId === mediaId)
            .map((clip) => clip.id)
          if (referencedIds.length === 0) {
            return { ok: false, error: '没有视觉片段引用该媒体' }
          }
          const imported = await window.mondo.importVisualMedia({
            filePath,
            kindHint: entry.kind,
            existingMedia: state.project.media,
            generateThumbnail: true,
          })
          if (imported.media.kind !== entry.kind) {
            return { ok: false, error: '选择的文件类型与原视觉媒体不一致' }
          }
          updateProject('relinkMissingMedia', (p) => {
            const mediaTable = { ...(p.media ?? {}) }
            delete mediaTable[mediaId]
            mediaTable[imported.media.id] = imported.media
            return {
              ...p,
              media: mediaTable,
              visualClips: p.visualClips.map((clip) =>
                clip.mediaId === mediaId ? { ...clip, mediaId: imported.media.id } : clip,
              ),
            }
          })
          set((s) => {
            const nextRuntime = { ...s.visualMediaRuntime }
            delete nextRuntime[mediaId]
            nextRuntime[imported.media.id] = {
              runtimePath: imported.runtimePath,
              url: imported.url,
              ...(imported.thumbnail?.url ? { thumbnailUrl: imported.thumbnail.url } : {}),
              ...(imported.thumbnail?.path ? { thumbnailPath: imported.thumbnail.path } : {}),
            }
            return { visualMediaRuntime: nextRuntime }
          })
          get().refreshMissingMedia()
          return { ok: true, clipIds: referencedIds }
        }
        const bytes = await window.mondo.readFileBytes(filePath)
        const engine = getAudioEngine()
        const name = fileName?.trim() || basenameOf(filePath)
        const buffer = await engine.loadWav(bytes, mediaId, name)
        const result = applyRelinkToClips(get().project.clips, mediaId, buffer)
        if (result.clipIds.length === 0) {
          return { ok: false, error: '没有音频片段引用该媒体' }
        }
        const archive = encodeWavCached(buffer)
        const checksum = computeMediaChecksum(archive)
        updateProject('relinkMissingMedia', (p) => ({
          ...p,
          clips: result.clips,
          media: {
            ...(p.media ?? {}),
            [mediaId]: createSourceMediaEntry(mediaId, name, buffer, checksum, 16),
          },
        }))
        get().refreshMissingMedia()
        return { ok: true, clipIds: result.clipIds }
      } catch (err) {
        return { ok: false, error: formatErrorMessage(err) }
      }
    },

    writeRecoverySnapshot: async () => {
      const state = get()
      if (!state.isDirty || state.recoveryInfo) return false
      try {
        const payload = buildPersistencePayload(state)
        const result = await window.mondo.writeRecovery(
          payload.projectJson,
          payload.mediaBuffers,
          payload.sf2Files,
          state.projectPath,
        )
        return result.ok
      } catch (err) {
        console.warn('[mondo] 写入恢复快照失败:', err)
        return false
      }
    },

    restoreRecoverySnapshot: async () => {
      try {
        const snapshot = await window.mondo.readRecovery()
        if (!snapshot) {
          set({ recoveryInfo: null })
          return false
        }
        const engine = getAudioEngine()
        engine.clearInstruments()
        engine.clearBuffers()
        const sf2Errors: string[] = []
        for (const f of snapshot.sf2Files ?? []) {
          try {
            const sf = await loadSf2(engine.ensureContext(), f.buffer)
            engine.setInstrument(`file:${f.name}`, sf, f.buffer)
          } catch (err) {
            sf2Errors.push(`${f.name}: ${formatErrorMessage(err)}`)
          }
        }
        const mediaBuffers: Record<string, AudioBuffer> = {}
        for (const m of snapshot.mediaFiles) {
          const buf = await engine.loadWav(m.buffer, m.mediaId, m.name)
          mediaBuffers[m.mediaId] = buf
        }
        const loaded = fromPersisted(snapshot.projectJson as PersistedProject, mediaBuffers)
        let visualRuntime: Record<string, VisualMediaRuntimeEntry> = {}
        let missingVisualIds: string[] = []
        try {
          const resolved = await resolveProjectVisualRuntime(snapshot.sourceDir, loaded.project.media)
          visualRuntime = resolved.runtime
          missingVisualIds = resolved.missingIds
        } catch {
          // 恢复时媒体协议解析失败不阻止恢复音频/时间线数据
        }
        const missingMedia = [
          ...findMissingMediaRefs(
            loaded.project.clips,
            (clip) => !!clip.buffer || !!engine.getBuffer(clip.filePath),
          ),
          ...findMissingVisualMediaRefs(
            loaded.project.visualClips,
            loaded.project.media,
            (media) => !!visualRuntime[media.id],
          ),
        ]
        engine.resetTracks()
        set({
          project: loaded.project,
          ui: {
            ...DEFAULT_UI,
            trackHeight: loaded.ui.trackHeight,
            view: loaded.ui.view === 'mixer' ? 'arrange' : loaded.ui.view ?? 'arrange',
            reverbBusEnabled: loaded.ui.reverbBusEnabled ?? true,
            reverbBusLevel: loaded.ui.reverbBusLevel ?? 0.5,
          },
          snapping: { ...DEFAULT_SNAPPING, ...loaded.snapping },
          favorites: loaded.favorites,
          helpOpen: null,
          userLoops: [],
          isDirty: true,
          projectPath: snapshot.sourceDir,
          missingMedia,
          recoveryInfo: null,
          past: [],
          future: [],
          _lastLabel: null,
          _lastCommitAt: 0,
          selection: null,
          viewport: null,
          clipboard: null,
          selectedClipIds: [],
          currentTrackId: null,
          currentClipId: null,
          currentTime: 0,
          arrangeTime: 0,
          playStartMarker: null,
          isPlaying: false,
          isPaused: false,
          loopStart: null,
          loopEnd: null,
          visualSelection: emptyVisualSelection(),
          visualClipboard: null,
          visualMediaRuntime: visualRuntime,
        })
        lastCommittedProject = snapshotProject(loaded.project)
        engine.setReverbBusEnabled(loaded.ui.reverbBusEnabled ?? true)
        engine.setReverbBusLevel(loaded.ui.reverbBusLevel ?? 0.5)
        engine.setMasterGain(loaded.project.masterGain ?? 1)
        syncMetronomeToEngine()
        for (const t of loaded.project.tracks) {
          if (t.sends?.reverb !== undefined) {
            engine.setTrackSend(t.id, t.sends.reverb)
          }
        }
        await window.mondo.clearRecovery()
        notifySuccess('已恢复未保存工程', snapshot.sourceDir ?? snapshot.savedAt)
        if (sf2Errors.length > 0) {
          notifyWarning('部分恢复 SF2 音色文件载入失败', sf2Errors.slice(0, 8).join('\n'))
        }
        if (missingVisualIds.length > 0) {
          const names = missingVisualNames(
            loaded.project.media,
            missingVisualIds,
            loaded.project.visualClips,
          )
          notifyWarning(
            '恢复的工程中部分视觉媒体文件缺失（可重新链接）',
            names.slice(0, 8).join('\n'),
          )
        }
        return true
      } catch (err) {
        notifyError('恢复工程失败', formatErrorMessage(err))
        return false
      }
    },

    discardRecoverySnapshot: async () => {
      await window.mondo.clearRecovery()
      set({ recoveryInfo: null })
    },

    getClip: (clipId) => get().project.clips.find((c) => c.id === clipId),
    getTrack: (trackId) => get().project.tracks.find((t) => t.id === trackId),

    // ===== Undo/redo =====
    commit,
    undo: () => {
      const state = get()
      if (state.past.length === 0) return null
      const previous = rehydrateProject(state.past[state.past.length - 1]!)
      if (previous.tracks !== state.project.tracks || previous.clips !== state.project.clips) {
        getAudioEngine().resetTracks()
      }
      set({
        past: state.past.slice(0, -1),
        future: [...state.future, structuredClone(snapshotProject(state.project))],
        project: previous,
        visualSelection: sanitizeVisualSelection(state.visualSelection, previous),
        isDirty: true,
        _lastLabel: null,
      })
      lastCommittedProject = snapshotProject(previous)
      syncMetronomeToEngine()
      return previous
    },
    redo: () => {
      const state = get()
      if (state.future.length === 0) return null
      const next = rehydrateProject(state.future[state.future.length - 1]!)
      if (next.tracks !== state.project.tracks || next.clips !== state.project.clips) {
        getAudioEngine().resetTracks()
      }
      set({
        future: state.future.slice(0, -1),
        past: [...state.past, structuredClone(snapshotProject(state.project))],
        project: next,
        visualSelection: sanitizeVisualSelection(state.visualSelection, next),
        isDirty: true,
        _lastLabel: null,
      })
      lastCommittedProject = snapshotProject(next)
      syncMetronomeToEngine()
      return next
    },
    canUndo: () => get().past.length > 0,
    canRedo: () => get().future.length > 0,
    applyProjectTransaction: (project, label) => {
      updateProject(label, () => rehydrateProject(project))
      set((s) => ({
        visualSelection: sanitizeVisualSelection(s.visualSelection, s.project),
      }))
      syncMetronomeToEngine()
    },
    runProjectTransaction: async <T>(
      label: string,
      fn: () => T | Promise<T>,
      shouldCommit?: (result: T) => boolean,
    ): Promise<T> => {
      if (transactionDepth > 0) {
        transactionDepth += 1
        try {
          return await fn()
        } finally {
          transactionDepth -= 1
        }
      }
      const start = get()
      transactionBase = snapshotProject(start.project)
      transactionWasDirty = start.isDirty
      transactionDepth = 1
      const rollback = () => {
        const base = transactionBase
        transactionBase = null
        if (!base) return
        set({ project: rehydrateProject(base), isDirty: transactionWasDirty })
        syncMetronomeToEngine()
      }
      let result: T
      try {
        result = await fn()
      } catch (err) {
        transactionDepth = 0
        rollback()
        throw err
      }
      transactionDepth = 0
      const base = transactionBase
      transactionBase = null
      if (!base) return result
      if (shouldCommit && !shouldCommit(result)) {
        set({ project: rehydrateProject(base), isDirty: transactionWasDirty })
        syncMetronomeToEngine()
        return result
      }
      const afterSnapshot = snapshotProject(get().project)
      if (JSON.stringify(afterSnapshot) === JSON.stringify(base)) {
        set({ isDirty: transactionWasDirty })
        return result
      }
      const state = get()
      set({
        past: [
          ...state.past.slice(-UNDO_MAX_ENTRIES + 1),
          structuredClone(base),
        ],
        future: [],
        isDirty: true,
        // 事务不参与相邻动作的 500ms 合并，避免后续同名操作误并入本事务
        _lastLabel: null,
        _lastCommitAt: Date.now(),
      })
      lastCommittedProject = snapshotProject(get().project)
      syncMetronomeToEngine()
      return result
    },
    previewProjectTransaction: async <T>(
      _label: string,
      fn: () => T | Promise<T>,
    ): Promise<{ result: T; after: Project }> => {
      if (transactionDepth > 0) {
        throw new Error('previewProjectTransaction 不能在已有事务中嵌套执行')
      }
      const start = get()
      transactionBase = snapshotProject(start.project)
      transactionWasDirty = start.isDirty
      transactionDepth = 1
      const rollback = () => {
        const base = transactionBase
        transactionBase = null
        if (!base) return
        set({ project: rehydrateProject(base), isDirty: transactionWasDirty })
        syncMetronomeToEngine()
      }
      let result: T
      try {
        result = await fn()
      } catch (err) {
        transactionDepth = 0
        rollback()
        throw err
      }
      transactionDepth = 0
      const after = snapshotProject(get().project)
      rollback()
      return { result, after }
    },
    markClean: () => set({ isDirty: false }),
    setProjectPath: (path) => set({ projectPath: path }),

    pushRecent: (path) => {
      set((s) => {
        const existing = s.recentProjects.find(
          (p) => p.path.toLowerCase() === path.toLowerCase(),
        )
        const entry: RecentProjectEntry = {
          path,
          name: existing?.name ?? recentName(path),
          openedAt: Date.now(),
        }
        return {
          recentProjects: [
            entry,
            ...s.recentProjects.filter((p) => p.path.toLowerCase() !== path.toLowerCase()),
          ].slice(0, RECENT_MAX),
        }
      })
      void window.mondo
        .addRecentProject(path)
        .then((recent) => set({ recentProjects: recent }))
        .catch(() => {
          // 忽略：最近列表只是便利功能，不应影响工程保存
        })
    },

    loadRecentFromStorage: () => {
      void window.mondo
        .getRecentProjects()
        .then((recent) => set({ recentProjects: recent }))
        .catch(() => {
          // ignore
        })
    },

    restoreSession: async () => {
      if (get().sessionRestored) return
      set({ sessionRestored: true, sessionRestoring: true })
      try {
        const user = await window.mondo.getUserState()
        // R0-AL/AM：同步音频硬件偏好；被禁用的已保存输出不应用
        useAudioHardwareStore.getState().applySettings(user.settings)
        get().applyVideoSettingsDefaults(user.settings)
        const hwPrefs = useAudioHardwareStore.getState()
        const preferredOutput =
          hwPrefs.outputDeviceId && !hwPrefs.disabledOutputIds.includes(hwPrefs.outputDeviceId)
            ? hwPrefs.outputDeviceId
            : null
        void getAudioEngine().setPreferredOutputDevice(preferredOutput)
        getAudioEngine().setPreferredLatencyMode(hwPrefs.latencyMode)
        let recent = user.recent
        let last = user.lastProjectPath

        // 旧版本把最近工程放在 localStorage；首次升级时迁移到 ~/.mondo
        if (recent.length === 0) {
          const legacy = readLegacyRecentProjects()
          if (legacy.length > 0) {
            for (const legacyPath of legacy.slice().reverse()) {
              await window.mondo.addRecentProject(legacyPath)
            }
            recent = await window.mondo.getRecentProjects()
            last = recent[0]?.path ?? null
            if (last) await window.mondo.setLastProject(last)
            try {
              localStorage.removeItem(RECENT_KEY)
            } catch {
              // ignore
            }
          }
        }

        set({ recentProjects: recent })

        // R1-C：检测上次未正常退出留下的恢复快照（仅提示，不自动覆盖当前工程）
        try {
          const recovery = await window.mondo.readRecoveryInfo()
          if (recovery) set({ recoveryInfo: recovery })
        } catch (err) {
          console.warn('[mondo] 检查恢复快照失败:', err)
        }

        if (user.settings.restoreLastProject && last) {
          const ok = await get().loadProject(last, { silent: true })
          if (!ok) {
            // 工程目录被移动或删除了：清掉“上次工程”，保留最近列表让用户手动打开
            await window.mondo.setLastProject(null)
          }
        }
        // 新建空白启动会话时应用默认画布/帧率（不触碰已加载工程或已有编辑）
        const blank = get()
        if (
          !blank.isDirty &&
          !blank.projectPath &&
          blank.project.tracks.length === 0 &&
          blank.project.clips.length === 0 &&
          blank.project.visualTracks.length === 0 &&
          blank.project.visualClips.length === 0
        ) {
          const nextProject = createProject(newProjectCanvasDefaults)
          if (JSON.stringify(nextProject.canvas) !== JSON.stringify(blank.project.canvas)) {
            const updated = { ...blank.project, canvas: nextProject.canvas }
            set({ project: updated })
            lastCommittedProject = snapshotProject(updated)
          }
        }
      } catch (err) {
        console.warn('[mondo] 恢复上次工程失败:', err)
      } finally {
        set({ sessionRestoring: false })
      }
    },

    clearRecentProjects: async () => {
      const recent = await window.mondo.clearRecentProjects()
      set({ recentProjects: recent })
      try {
        localStorage.removeItem(RECENT_KEY)
      } catch {
        // ignore
      }
    },

    removeRecentProject: async (path) => {
      const recent = await window.mondo.removeRecentProject(path)
      set({ recentProjects: recent })
    },

    // ===== Persistence =====

    saveProject: async (dirPath?: string) => {
      const state = get()
      let target = dirPath ?? state.projectPath
      if (!target) {
        target = await window.mondo.pickProjectDirectory('save')
        if (!target) return { ok: false, dirPath: null }
      }
      const payload = buildPersistencePayload(state)
      try {
        const result = await window.mondo.saveProject(
          target,
          payload.projectJson,
          payload.mediaBuffers,
          payload.sf2Files,
          payload.visualAssets,
        )
        if (result.ok) {
          let visualMediaRuntime = state.visualMediaRuntime
          let missingVisualIds: string[] = []
          try {
            const resolved = await resolveProjectVisualRuntime(target, state.project.media)
            visualMediaRuntime = { ...state.visualMediaRuntime, ...resolved.runtime }
            missingVisualIds = resolved.missingIds
          } catch {
            // 保存已成功；运行时路径刷新失败不影响落盘
          }
          set({
            isDirty: false,
            projectPath: result.dirPath,
            visualMediaRuntime,
          })
          void window.mondo.clearRecovery()
          get().pushRecent(result.dirPath)
          const missingIds = result.missingVisualMedia ?? missingVisualIds
          if (missingIds.length > 0) {
            const names = missingVisualNames(state.project.media, missingIds, state.project.visualClips)
            notifyWarning(
              '部分视觉媒体未写入工程目录（仍为缺失/链接状态）',
              names.slice(0, 8).join('\n') +
                (names.length > 8 ? `\n等 ${names.length} 个` : ''),
            )
          }
        }
        return { ok: result.ok, dirPath: result.dirPath }
      } catch (err) {
        return { ok: false, dirPath: null, error: formatErrorMessage(err) }
      }
    },

    loadProject: async (dirPath: string, opts?: { silent?: boolean }) => {
      try {
        const result = await window.mondo.loadProject(dirPath)
        const engine = getAudioEngine()
        // R0-AF：用工程内 SF2 文件重建音色缓存；旧的会话音色不跨工程泄漏。
        engine.clearInstruments()
        // R1-B：清空旧媒体缓冲，确保缺失文件不被上次会话缓存误判为可用
        engine.clearBuffers()
        const sf2LoadErrors: string[] = []
        for (const f of result.sf2Files ?? []) {
          try {
            const ctx = engine.ensureContext()
            const sf = await loadSf2(ctx, f.buffer)
            engine.setInstrument(`file:${f.name}`, sf, f.buffer)
          } catch (err) {
            sf2LoadErrors.push(`${f.name}: ${formatErrorMessage(err)}`)
          }
        }
        // Decode each media file's buffer
        const mediaBuffers: Record<string, AudioBuffer> = {}
        for (const m of result.mediaFiles) {
          const buf = await engine.loadWav(m.buffer, m.mediaId, m.name)
          mediaBuffers[m.mediaId] = buf
        }
        const loaded = fromPersisted(result.projectJson as PersistedProject, mediaBuffers)
        let visualRuntime: Record<string, VisualMediaRuntimeEntry> = {}
        let missingVisualIds: string[] = []
        try {
          const resolved = await resolveProjectVisualRuntime(dirPath, loaded.project.media)
          visualRuntime = resolved.runtime
          missingVisualIds = resolved.missingIds
        } catch {
          // 媒体协议解析失败不阻止工程打开；视觉片段将显示为缺失占位
        }
        const missingMedia = [
          ...findMissingMediaRefs(
            loaded.project.clips,
            (clip) => !!clip.buffer || !!engine.getBuffer(clip.filePath),
          ),
          ...findMissingVisualMediaRefs(
            loaded.project.visualClips,
            loaded.project.media,
            (media) => !!visualRuntime[media.id],
          ),
        ]
        engine.resetTracks()
        set({
          project: loaded.project,
          ui: {
            ...DEFAULT_UI,
            trackHeight: loaded.ui.trackHeight,
            view: loaded.ui.view === 'mixer' ? 'arrange' : loaded.ui.view ?? 'arrange',
            reverbBusEnabled: loaded.ui.reverbBusEnabled ?? true,
            reverbBusLevel: loaded.ui.reverbBusLevel ?? 0.5,
          },
          snapping: { ...DEFAULT_SNAPPING, ...loaded.snapping },
          favorites: loaded.favorites,
          helpOpen: null,
          userLoops: [],
          isDirty: false,
          projectPath: dirPath,
          missingMedia,
          past: [],
          future: [],
          _lastLabel: null,
          selection: null,
          viewport: null,
          clipboard: null,
          selectedClipIds: [],
          currentTrackId: null,
          currentTime: 0,
          arrangeTime: 0,
          playStartMarker: null,
          isPlaying: false,
          isPaused: false,
          loopStart: null,
          loopEnd: null,
          visualSelection: emptyVisualSelection(),
          visualClipboard: null,
          visualMediaRuntime: visualRuntime,
        })
        lastCommittedProject = snapshotProject(loaded.project)
        // L7: 还原后同步 Reverb Bus 状态到 engine
        getAudioEngine().setReverbBusEnabled(loaded.ui.reverbBusEnabled ?? true)
        getAudioEngine().setReverbBusLevel(loaded.ui.reverbBusLevel ?? 0.5)
        // M1: master 推子
        getAudioEngine().setMasterGain(loaded.project.masterGain ?? 1)
        // L8: 还原 Metronome 开关 / 模式 / 音色
        syncMetronomeToEngine()
        const missing = loaded.project.clips.filter(
          (c) => isAudioClip(c) && !c.buffer && !!c.filePath,
        )
        if (missing.length > 0) {
          const names = Array.from(new Set(missing.map((c) => c.name))).slice(0, 8)
          notifyWarning(
            '以下媒体文件缺失，相关 clip 将没有声音',
            names.join('\n') +
              (missing.length > names.length ? `\n… 共 ${missing.length} 个` : ''),
          )
        }
        if (missingVisualIds.length > 0) {
          const names = missingVisualNames(
            loaded.project.media,
            missingVisualIds,
            loaded.project.visualClips,
          )
          notifyWarning(
            '以下视觉媒体文件缺失，预览/导出将显示占位（可用“重新链接缺失媒体”修复）',
            names.slice(0, 8).join('\n') +
              (names.length > 8 ? `\n… 共 ${names.length} 个` : ''),
          )
        }
        const missingSf2 = loaded.project.tracks.filter(
          (t) =>
            t.instrument &&
            t.instrument.source.startsWith('file:') &&
            !engine.getInstrument(t.instrument.source),
        )
        if (missingSf2.length > 0) {
          const names = Array.from(
            new Set(missingSf2.map((t) => t.instrument?.name ?? t.instrument?.source ?? '?')),
          ).slice(0, 8)
          notifyWarning(
            '以下 SF2 音色文件缺失，相关 MIDI 轨将没有声音',
            names.join('\n') +
              (missingSf2.length > names.length ? `\n… 共 ${missingSf2.length} 个` : ''),
          )
        } else if (sf2LoadErrors.length > 0) {
          notifyWarning('部分 SF2 音色文件载入失败', sf2LoadErrors.slice(0, 8).join('\n'))
        }
        for (const t of loaded.project.tracks) {
          if (t.sends?.reverb !== undefined) {
            getAudioEngine().setTrackSend(t.id, t.sends.reverb)
          }
        }
        get().pushRecent(dirPath)
        return true
      } catch (err) {
        console.error('[mondo] 打开工程失败:', err)
        if (!opts?.silent) {
          notifyError('打开工程失败', `${dirPath}\n${formatErrorMessage(err)}`)
        }
        return false
      }
    },

    applyVideoSettingsDefaults: (settings) => {
      applyCanvasDefaultsFromSettings(settings)
    },
    newProject: async () => {
      if (typeof window !== 'undefined' && typeof window.mondo?.getUserState === 'function') {
        try {
          const user = await window.mondo.getUserState()
          applyCanvasDefaultsFromSettings(user.settings)
        } catch (err) {
          console.warn('[mondo] 读取新工程默认画布偏好失败，使用缓存/默认值:', err)
        }
      }
      if (typeof window !== 'undefined' && typeof window.mondo.setProjectDir === 'function') {
        void window.mondo.setProjectDir(null)
      }
      const fresh = createProject(newProjectCanvasDefaults)
      set({
        project: fresh,
        isDirty: false,
        projectPath: null,
        missingMedia: [],
        past: [],
        future: [],
        _lastLabel: null,
        _lastCommitAt: 0,
        currentTime: 0,
        arrangeTime: 0,
        playStartMarker: null,
        loopStart: null,
        loopEnd: null,
        currentClipId: null,
        selection: null,
        viewport: null,
        clipboard: null,
        selectedClipIds: [],
        currentTrackId: null,
        visualSelection: emptyVisualSelection(),
        visualClipboard: null,
        visualMediaRuntime: {},
        effectRackOpen: false,
        ui: { ...DEFAULT_UI },
        snapping: { ...DEFAULT_SNAPPING },
        favorites: [],
        helpOpen: null,
        userLoops: [],
      })
      lastCommittedProject = snapshotProject(fresh)
      getAudioEngine().resetTracks()
      getAudioEngine().clearInstruments()
      getAudioEngine().setMasterGain(1)
      syncMetronomeToEngine()
      // 用户主动新建 / 关闭工程后，下次启动不应再自动打开旧的工程
      void window.mondo.setLastProject(null)
    },

    // ===== L4 single-file editor actions =====

    setSelection: (clipId, startLocal, endLocal) => {
      const s = Math.max(0, Math.min(startLocal, endLocal))
      const e = Math.max(s, Math.max(startLocal, endLocal))
      set({ selection: { clipId, startLocal: s, endLocal: e } })
    },
    clearSelection: () => set({ selection: null }),
    setEditorTool: (tool) => set({ editorTool: tool }),
    setViewport: (startLocal, endLocal) => {
      const s = Math.max(0, startLocal)
      const e = Math.max(s + 0.001, endLocal)
      set({ viewport: { startLocal: s, endLocal: e } })
    },

    splitAtPlayhead: () => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!clip) return
      const local = state.currentTime - clip.startTime
      if (local <= 0.01 || local >= clip.duration - 0.01) return
      // 复用 store 已有的 splitClipAt，它对当前 clip 拆一次并 commit
      get().splitClipAt(clip.id, state.currentTime)
    },

    splitSelection: () => {
      const state = get()
      const sel = state.selection
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!sel || !clip) return
      const startLocal = sel.startLocal
      const endLocal = sel.endLocal
      if (endLocal > startLocal + 0.01) {
        // 先在 endLocal 切一刀（注意要先切 end，再切 start，否则 id 会变）
        const atEnd = clip.startTime + endLocal
        const atStart = clip.startTime + startLocal
        get().splitClipAt(clip.id, atEnd)
        get().splitClipAt(clip.id, atStart)
      } else {
        get().splitClipAt(clip.id, clip.startTime + startLocal)
      }
    },

    deleteSelection: () => {
      const state = get()
      const sel = state.selection
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!sel || !clip || !isAudioClip(clip) || !clip.buffer) return
      const startLocal = sel.startLocal
      const endLocal = sel.endLocal
      const fullCover = startLocal <= 0.001 && endLocal >= clip.duration - 0.001
      if (fullCover) {
        // 选区覆盖整段：直接删 clip
        set((s) => ({
          project: { ...s.project, clips: s.project.clips.filter((c) => c.id !== clip.id) },
        }))
        commit('deleteClip')
        set({ selection: null })
        return
      }
      const newBuffer = deleteRange(clip.buffer, startLocal, endLocal)
      const removed = endLocal - startLocal
      // 拆成两段：前段保留 offset、duration = startLocal；后段 offset += removed、duration -= removed
      const left = startLocal
      const right = clip.duration - endLocal
      set((s) => {
        const newClips = s.project.clips.filter((c) => c.id !== clip.id)
        const updated: AudioClip[] = []
        if (left > 0.001) {
          updated.push({
            ...clip,
            duration: left,
          })
        }
        if (right > 0.001) {
          updated.push({
            ...clip,
            id: `${clip.id}_r_${Date.now().toString(36)}`,
            startTime: clip.startTime + endLocal,
            offset: clip.offset + removed,
            duration: right,
            buffer: newBuffer, // 暂存，build 时再分
          })
        }
        // 上面只是占位，真实逻辑见下方 buildClips
        return s
      })
      // 上面那段写得太乱，下面用更直接的写法重做
      let createdClipIds: string[] = []
      set((s) => {
        const newClips = s.project.clips.filter((c) => c.id !== clip.id)
        // 1) 把整段 buffer 重新算出来（删区间后的全长）
        // 2) 拆 buffer：前半 left / 后半 right
        const fullBuffer = newBuffer
        const leftBuffer = left > 0.001 ? sliceAudioBuffer(fullBuffer, 0, left) : null
        const rightBuffer = right > 0.001 ? sliceAudioBuffer(fullBuffer, left, left + right) : null
        if (leftBuffer) {
          newClips.push({ ...clip, duration: left, buffer: leftBuffer })
        }
        if (rightBuffer) {
          newClips.push({
            ...clip,
            id: `${clip.id}_r_${Date.now().toString(36)}`,
            startTime: clip.startTime + endLocal,
            offset: clip.offset + removed,
            duration: right,
            buffer: rightBuffer,
          })
        }
        createdClipIds = newClips.filter((c) => c.id !== clip.id || leftBuffer).map((c) => c.id)
        return { project: { ...s.project, clips: newClips } }
      })
      for (const id of createdClipIds) {
        const binding = get().project.clips.find((c) => c.id === id)
        if (binding && isAudioClip(binding) && binding.buffer) {
          get().attachBufferToClip(id, binding.buffer)
        }
      }
      commit('deleteSelection')
      set({ selection: null })
    },

    trimSelection: () => {
      const state = get()
      const sel = state.selection
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!sel || !clip || !isAudioClip(clip) || !clip.buffer) return
      const startLocal = sel.startLocal
      const endLocal = sel.endLocal
      const newBuffer = sliceAudioBuffer(clip.buffer, startLocal, endLocal)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clip.id && isAudioClip(c)
              ? { ...c, buffer: newBuffer, duration: endLocal - startLocal, offset: c.offset + startLocal }
              : c,
          ),
        },
      }))
      // R1-B：裁剪后的内容视为新 SourceMedia（避免修改仍被其它 clip 共享的原媒体）
      get().attachBufferToClip(clip.id, newBuffer)
      commit('trimSelection')
      set({ selection: null })
    },

    copySelection: () => {
      const state = get()
      const sel = state.selection
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!sel || !clip || !isAudioClip(clip) || !clip.buffer) return
      const payload = copyRange(clip.buffer, sel.startLocal, sel.endLocal)
      set({ clipboard: { ...payload, name: clip.name } })
    },

    pasteAtPlayhead: () => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!clip || !isAudioClip(clip) || !state.clipboard) return
      const engine = getAudioEngine()
      const localPaste = state.currentTime - clip.startTime
      // 简化：paste 总是创建一个新 clip（独立于原 clip 的 buffer）
      const newId = genId('clip')
      const newBuffer = engine.ensureContext().createBuffer(
        state.clipboard.samples.length,
        state.clipboard.samples[0]?.length ?? 0,
        state.clipboard.sampleRate,
      )
      for (let c = 0; c < state.clipboard.samples.length; c++) {
        newBuffer.copyToChannel(state.clipboard.samples[c]!, c)
      }
      const newClip: AudioClip = {
        ...createClip(clip.trackId, state.clipboard.name, newId, newBuffer.duration, state.currentTime),
        id: newId,
        buffer: newBuffer,
      }
      set((s) => ({
        project: { ...s.project, clips: [...s.project.clips, newClip] },
      }))
      // R1-B：注册 SourceMedia（新 buffer 独立 mediaId）并缓存到 engine
      get().attachBufferToClip(newClip.id, newBuffer)
      engine.setBuffer(newId, newBuffer, state.clipboard.name)
      commit('pasteAtPlayhead')
    },

    zoomSelection: () => {
      const state = get()
      const sel = state.selection
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!sel || !clip) return
      set({ viewport: { startLocal: sel.startLocal, endLocal: sel.endLocal } })
    },

    zoomToFit: () => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!clip) return
      set({ viewport: { startLocal: 0, endLocal: clip.duration } })
    },

    // ===== L5 MIDI / recording / bounce =====

    addMidiTrack: (name) => {
      const state = get()
      const idx = state.project.tracks.length
      const track = createTrack(idx, 'midi', name ?? `乐器 ${idx + 1}`)
      set({
        project: { ...state.project, tracks: [...state.project.tracks, track] },
      })
      commit('addMidiTrack')
      return track
    },

    addMidiClip: (trackId, notes = [], duration = 4) => {
      const clip = createMidiClip(trackId, notes, duration, 0, 'MIDI Clip')
      set((s) => ({
        project: { ...s.project, clips: [...s.project.clips, clip] },
      }))
      commit('addMidiClip')
      return clip
    },

    setMidiClipNotes: (clipId, notes) => {
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi' ? { ...c, notes } : c,
          ),
        },
      }))
      commit('setMidiClipNotes')
    },

    setMidiClipDuration: (clipId, duration) => {
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi' ? { ...c, duration } : c,
          ),
        },
      }))
      commit('setMidiClipDuration')
    },

    replaceMidiClipNotes: (clipId, notes, duration) => {
      const clip = get().project.clips.find((c) => c.id === clipId)
      if (!clip || clip.kind !== 'midi') return null
      const maxEnd = notes.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0)
      const nextDuration = Math.max(0.25, duration ?? Math.max(clip.duration, maxEnd))
      const updated: MidiClip = { ...clip, notes, duration: nextDuration }
      updateProject('replaceMidiClipNotes', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === clipId ? updated : c)),
      }))
      getAudioEngine().updateMidiClip(clip.trackId, clipId, notes, nextDuration)
      return updated
    },

    duplicateClipAt: (clipId, opts) => {
      const state = get()
      const src = state.project.clips.find((c) => c.id === clipId)
      if (!src) return null
      const targetTrackId = opts?.trackId ?? src.trackId
      const track = state.project.tracks.find((t) => t.id === targetTrackId)
      if (!track) return null
      const startTime = Math.max(0, opts?.startTime ?? src.startTime)
      const name = opts?.name ?? `${src.name} 副本`
      let dup: AnyClip
      if (src.kind === 'midi') {
        dup = {
          ...createMidiClip(
            targetTrackId,
            src.notes.map((n) => ({ ...n, id: genId('note') })),
            src.duration,
            startTime,
            name,
          ),
          color: src.color,
          locked: false,
        }
      } else {
        dup = {
          ...src,
          id: genId('clip'),
          trackId: targetTrackId,
          startTime,
          name,
          locked: false,
          buffer: src.buffer ?? getAudioEngine().getBuffer(src.filePath),
        }
      }
      updateProject('duplicateClipAt', (p) => ({ ...p, clips: [...p.clips, dup] }))
      return dup
    },

    removeClip: (clipId) => {
      if (!get().project.clips.some((c) => c.id === clipId)) return false
      updateProject('removeClip', (p) => ({
        ...p,
        clips: p.clips.filter((c) => c.id !== clipId),
      }))
      return true
    },

    importMidiClip: (trackId, name, notes, duration) => {
      const clip = createMidiClip(trackId, notes, duration, 0, name)
      set((s) => ({
        project: { ...s.project, clips: [...s.project.clips, clip] },
      }))
      commit('importMidiClip')
      return clip
    },

    // ===== 创作工作流：种子 / 建议 / 和弦轨 =====
    addSeed: (input) => {
      const cleanNotes = input.notes.map((n) => ({
        ...n,
        id: genId('note'),
        pitch: Math.max(0, Math.min(127, Math.round(n.pitch))),
        velocity: Math.max(1, Math.min(127, Math.round(n.velocity))),
        startSec: Math.max(0, n.startSec),
        durationSec: Math.max(0.03, n.durationSec),
      }))
      const maxEnd = cleanNotes.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0)
      const seed: SeedCard = {
        id: genId('seed'),
        name: input.name.trim() || '草稿',
        notes: cleanNotes,
        duration: Math.max(0.25, input.duration, maxEnd + 0.05),
        sourceClipId: input.sourceClipId,
        createdAt: Date.now(),
      }
      updateProject('addSeed', (p) => ({ ...p, seeds: [...(p.seeds ?? []), seed] }))
      return seed
    },

    removeSeed: (seedId) => {
      updateProject('removeSeed', (p) => ({
        ...p,
        seeds: (p.seeds ?? []).filter((s) => s.id !== seedId),
      }))
    },

    acceptMidiProposal: (input) => {
      const state = get()
      const notes = input.notes.map((n) => ({ ...n, id: genId('note') }))
      const existingTrack = input.trackId
        ? state.project.tracks.find((t) => t.id === input.trackId && t.kind === 'midi')
        : undefined
      let newTrack: AudioTrack | null = null
      let trackId: string
      if (existingTrack) {
        trackId = existingTrack.id
      } else {
        newTrack = createTrack(state.project.tracks.length, 'midi', 'Riff 草稿')
        trackId = newTrack.id
      }
      const clip = createMidiClip(
        trackId,
        notes,
        Math.max(0.25, input.duration),
        Math.max(0, input.startTime),
        input.name,
      )
      updateProject('acceptMidiProposal', (p) => ({
        ...p,
        tracks: newTrack ? [...p.tracks, newTrack] : p.tracks,
        clips: [...p.clips, clip],
      }))
      set({
        currentClipId: clip.id,
        selectedClipIds: [clip.id],
        currentTrackId: trackId,
      })
      return clip
    },

    acceptChordProposal: (events, rangeStart, rangeEnd) => {
      updateProject('acceptChordProposal', (p) => {
        const kept = (p.chords ?? []).filter(
          (c) => !(c.startTime < rangeEnd && c.startTime + c.duration > rangeStart),
        )
        return { ...p, chords: [...kept, ...events] }
      })
    },

    setChords: (chords) => {
      updateProject('setChords', (p) => ({ ...p, chords }))
    },

    acceptStrategyProposal: (input) => {
      const state = get()
      const notes = input.notes.map((n) => ({ ...n, id: genId('note') }))
      const existingTrack = input.trackId
        ? state.project.tracks.find((t) => t.id === input.trackId && t.kind === 'midi')
        : undefined
      let newTrack: AudioTrack | null = null
      let trackId: string
      if (existingTrack) {
        trackId = existingTrack.id
      } else {
        newTrack = createTrack(state.project.tracks.length, 'midi', 'AI 编排方案')
        trackId = newTrack.id
      }
      const clip = createMidiClip(
        trackId,
        notes,
        Math.max(0.25, input.duration),
        Math.max(0, input.startTime),
        input.name,
      )
      updateProject('acceptStrategyProposal', (p) => {
        let chords = p.chords ?? []
        if (input.chords.length > 0) {
          const range = input.chordRange
          const kept = range
            ? chords.filter(
                (c) => !(c.startTime < range.end && c.startTime + c.duration > range.start),
              )
            : chords
          chords = [...kept, ...input.chords]
        }
        return {
          ...p,
          tracks: newTrack ? [...p.tracks, newTrack] : p.tracks,
          clips: [...p.clips, clip],
          chords,
        }
      })
      set({
        currentClipId: clip.id,
        selectedClipIds: [clip.id],
        currentTrackId: trackId,
      })
      return clip
    },

    acceptTrackAutomation: (input) => {
      const state = get()
      const target = state.project.tracks.find((track) => track.id === input.trackId)
      if (!target) return { ok: false, pointCount: 0 }
      const lanes = normalizeTrackAutomation(input.lanes)
      const pointCount = lanes.reduce((sum, lane) => sum + lane.points.length, 0)
      if (lanes.length === 0 || pointCount === 0) return { ok: false, pointCount: 0 }
      updateProject('acceptTrackAutomation', (p) => ({
        ...p,
        tracks: p.tracks.map((track) =>
          track.id === target.id
            ? {
                ...track,
                automation: lanes.map((lane) => ({
                  parameter: lane.parameter,
                  points: lane.points.map((point) => ({ ...point })),
                })),
              }
            : track,
        ),
      }))
      return { ok: true, pointCount }
    },

    clearTrackAutomation: (input) => {
      const state = get()
      const target = state.project.tracks.find((track) => track.id === input.trackId)
      if (!target) return { ok: false, removedPoints: 0 }
      const normalized = normalizeTrackAutomation(target.automation)
      const removedPoints = normalized.reduce((sum, lane) => sum + lane.points.length, 0)
      if (removedPoints === 0) return { ok: false, removedPoints: 0 }
      updateProject('clearTrackAutomation', (p) => ({
        ...p,
        tracks: p.tracks.map((track) => {
          if (track.id !== target.id) return track
          const { automation: _removed, ...rest } = track
          return rest
        }),
      }))
      return { ok: true, removedPoints }
    },

    acceptStyleAdaptation: (input) => {
      const state = get()
      const newTracks: AudioTrack[] = []
      const newClips: MidiClip[] = []
      input.layers.forEach((layer, i) => {
        const track = createTrack(state.project.tracks.length + i, 'midi', layer.name)
        if (layer.instrument) track.instrument = layer.instrument
        if (layer.drumKit) track.drumKit = true
        const notes = layer.notes.map((n) => ({ ...n, id: genId('note') }))
        const clip = createMidiClip(
          track.id,
          notes,
          Math.max(0.25, input.duration),
          Math.max(0, input.startTime),
          layer.name,
        )
        newTracks.push(track)
        newClips.push(clip)
      })
      updateProject('acceptStyleAdaptation', (p) => {
        let chords = p.chords ?? []
        if (input.replaceChords && input.chords.length > 0) {
          const range = input.chordRange
          const kept = range
            ? chords.filter(
                (c) => !(c.startTime < range.end && c.startTime + c.duration > range.start),
              )
            : chords
          chords = [...kept, ...input.chords]
        }
        const muteSet = new Set(input.muteTrackIds ?? [])
        const tracks = [...p.tracks, ...newTracks].map((t) =>
          muteSet.has(t.id) ? { ...t, muted: true, solo: false } : t,
        )
        return {
          ...p,
          tracks,
          clips: [...p.clips, ...newClips],
          chords,
        }
      })
      set({
        currentClipId: newClips[0]?.id ?? state.currentClipId,
        selectedClipIds: newClips.map((c) => c.id),
        currentTrackId: newTracks[0]?.id ?? state.currentTrackId,
      })
      return {
        trackIds: newTracks.map((t) => t.id),
        clipIds: newClips.map((c) => c.id),
      }
    },

    acceptTranscription: (input) => {
      const state = get()
      const existing = input.trackId
        ? state.project.tracks.find((t) => t.id === input.trackId && t.kind === 'midi')
        : undefined
      let track: AudioTrack | null = null
      let trackId: string
      const namePrefix = input.label || '转写'
      const trackName = `${namePrefix} · ${input.sourceName}`
      if (existing) {
        trackId = existing.id
      } else {
        track = createTrack(state.project.tracks.length, 'midi', trackName)
        track.instrument = { source: 'built-in:triangle', program: 83, name: '三角波' }
        trackId = track.id
      }
      const notes = input.notes.map((n) => ({ ...n, id: genId('note') }))
      const clip = createMidiClip(
        trackId,
        notes,
        Math.max(0.25, input.duration),
        Math.max(0, input.startTime),
        trackName,
      )
      updateProject('acceptTranscription', (p) => ({
        ...p,
        tracks: track ? [...p.tracks, track] : p.tracks,
        clips: [...p.clips, clip],
      }))
      set({
        currentClipId: clip.id,
        selectedClipIds: [clip.id],
        currentTrackId: trackId,
      })
      return clip
    },

    acceptPerformanceTake: (input) => {
      const state = get()
      const existing = input.targetTrackId
        ? state.project.tracks.find(
            (t) => t.id === input.targetTrackId && t.kind === 'midi',
          )
        : undefined
      let newTrack: AudioTrack | null = null
      let trackId: string
      let trackName: string
      if (existing) {
        trackId = existing.id
        trackName = existing.name
      } else {
        newTrack = createTrack(
          state.project.tracks.length,
          'midi',
          `演奏 · ${input.preset.name || 'Take'}`,
        )
        if (typeof input.preset.volume === 'number' && Number.isFinite(input.preset.volume)) {
          newTrack.gain = Math.max(0, Math.min(2, input.preset.volume))
        }
        if (typeof input.preset.pan === 'number' && Number.isFinite(input.preset.pan)) {
          newTrack.pan = Math.max(-1, Math.min(1, input.preset.pan))
        }
        if (input.preset.kind === 'drumKit' || input.preset.source === 'gm:drums') {
          newTrack.drumKit = true
        } else if (input.preset.kind === 'synth' || input.preset.kind === 'sf2') {
          newTrack.instrument = {
            source: input.preset.source,
            program:
              input.preset.program ?? builtInProgramForSource(input.preset.source),
            name: input.preset.name,
          }
        } else {
          // 采样预设目前不能仅从 Take 重建采样设置；回退到内置三角波并写明。
          newTrack.instrument = {
            source: 'built-in:triangle',
            program: builtInProgramForSource('built-in:triangle'),
            name: '三角波（采样预设回退）',
          }
        }
        trackId = newTrack.id
        trackName = newTrack.name
      }
      const cleanNotes = input.notes
        .filter(
          (n) =>
            Number.isFinite(n.pitch) &&
            Number.isFinite(n.velocity) &&
            Number.isFinite(n.startSec) &&
            Number.isFinite(n.durationSec),
        )
        .map((n) => ({
          ...n,
          id: genId('note'),
          pitch: Math.max(0, Math.min(127, Math.round(n.pitch))),
          velocity: Math.max(1, Math.min(127, Math.round(n.velocity))),
          startSec: Math.max(0, n.startSec),
          durationSec: Math.max(0.01, n.durationSec),
        }))
      const safeStart = Number.isFinite(input.startTime)
        ? Math.max(0, input.startTime)
        : 0
      const safeDuration = Number.isFinite(input.duration)
        ? Math.max(0.25, input.duration)
        : 0.25
      const sourcePunch = input.punchRange
      const punchStart =
        sourcePunch && Number.isFinite(sourcePunch.startTime)
          ? Math.max(0, sourcePunch.startTime)
          : null
      const punchEnd =
        sourcePunch && Number.isFinite(sourcePunch.endTime)
          ? Math.max(0, sourcePunch.endTime)
          : null
      const punchRange =
        punchStart !== null && punchEnd !== null && punchEnd > punchStart + 1e-6
          ? { startTime: punchStart, endTime: punchEnd }
          : null
      const clipStart = punchRange ? punchRange.startTime : safeStart
      const startShift = safeStart - clipStart
      const placedNotes =
        Math.abs(startShift) > 1e-9
          ? cleanNotes.map((note) => ({
              ...note,
              startSec: Math.max(0, note.startSec + startShift),
            }))
          : cleanNotes
      const maxEnd = placedNotes.reduce(
        (m, n) => Math.max(m, n.startSec + n.durationSec),
        0,
      )
      const punchLength = punchRange ? punchRange.endTime - punchRange.startTime : 0
      const clip = createMidiClip(
        trackId,
        placedNotes,
        Math.max(0.25, safeDuration, maxEnd, punchLength),
        clipStart,
        input.name?.trim() || `演奏 · ${input.preset.name || 'Take'}`,
      )
      const clearedPunch = punchRange
        ? removeNotesInPunchRange(state.project.clips, trackId, punchRange)
        : null
      updateProject('acceptPerformanceTake', (p) => ({
        ...p,
        tracks: newTrack ? [...p.tracks, newTrack] : p.tracks,
        clips: [...(clearedPunch ? clearedPunch.clips : p.clips), clip],
      }))
      set({
        currentClipId: clip.id,
        selectedClipIds: [clip.id],
        currentTrackId: trackId,
      })
      return {
        clip,
        trackId,
        trackName,
        createdTrack: Boolean(newTrack),
        ...(punchRange && clearedPunch
          ? {
              punch: {
                startTime: punchRange.startTime,
                endTime: punchRange.endTime,
                removedNotes: clearedPunch.removedNotes,
                trimmedNotes: clearedPunch.trimmedNotes,
                removedClips: clearedPunch.removedClips,
              },
            }
          : {}),
      }
    },

    isRecording: false,
    setRecording: (b) => set({ isRecording: b }),

    isBouncing: false,
    bounceProgress: 0,
    bounceProjectToWav: async (opts) => {
      set({ isBouncing: true, bounceProgress: 0 })
      try {
        const { bounceToWav } = await import('../audio/Bounce')
        const { resolveEmbeddedAudioForProject } = await import('../video/exportAudio')
        const s = get()
        const embeddedAudio = await resolveEmbeddedAudioForProject(s.project, s.visualMediaRuntime, {
          startSec: opts.startSec,
          endSec: opts.endSec,
          jobIdPrefix: 'bounce-wav',
        })
        const wav = await bounceToWav(s.project, {
          ...opts,
          reverbEnabled: opts.reverbEnabled ?? s.ui.reverbBusEnabled,
          reverbLevel: opts.reverbLevel ?? s.ui.reverbBusLevel,
          embeddedAudio,
          includeVisualAudio: true,
        })
        set({ isBouncing: false, bounceProgress: 1 })
        return wav
      } catch (e) {
        set({ isBouncing: false, bounceProgress: 0 })
        throw e
      }
    },

    bounceProjectToMp3: async (opts) => {
      set({ isBouncing: true, bounceProgress: 0 })
      try {
        const { bounceToWav } = await import('../audio/Bounce')
        const { resolveEmbeddedAudioForProject } = await import('../video/exportAudio')
        const s = get()
        const embeddedAudio = await resolveEmbeddedAudioForProject(s.project, s.visualMediaRuntime, {
          startSec: opts.startSec,
          endSec: opts.endSec,
          jobIdPrefix: 'bounce-mp3',
        })
        const wav = await bounceToWav(s.project, {
          startSec: opts.startSec,
          endSec: opts.endSec,
          sampleRate: opts.sampleRate ?? DEFAULT_SAMPLE_RATE,
          channels: opts.channels ?? 2,
          includeMidi: true,
          reverbEnabled: opts.reverbEnabled ?? s.ui.reverbBusEnabled,
          reverbLevel: opts.reverbLevel ?? s.ui.reverbBusLevel,
          embeddedAudio,
          includeVisualAudio: true,
        })
        const mp3 = await window.mondo.encodeMp3(wav, opts.bitrate ?? 192)
        set({ isBouncing: false, bounceProgress: 1 })
        return mp3
      } catch (e) {
        set({ isBouncing: false, bounceProgress: 0 })
        throw e
      }
    },

    renderAudioExport: async (plan, options) => {
      set({ isBouncing: true, bounceProgress: 0 })
      try {
        const s = get()
        const scoped = projectForAudioExport(s.project, plan, options.onlyTrackId ?? null)
        const { bounceProject } = await import('../audio/Bounce')
        const includeVisualAudio = !options.onlyTrackId
        const embeddedAudio = includeVisualAudio
          ? await (
              await import('../video/exportAudio')
            ).resolveEmbeddedAudioForProject(scoped, s.visualMediaRuntime, {
              startSec: plan.startSec,
              endSec: plan.endSec,
              jobIdPrefix: 'audio-export',
            })
          : {}
        const buffer = await bounceProject(scoped, {
          startSec: plan.startSec,
          endSec: plan.endSec,
          sampleRate: options.sampleRate,
          channels: options.channels,
          includeMidi: true,
          reverbEnabled: s.ui.reverbBusEnabled,
          reverbLevel: s.ui.reverbBusLevel,
          embeddedAudio,
          includeVisualAudio,
        })
        let bytes: ArrayBuffer
        if (options.format === 'mp3') {
          const wav = encodeWavFromBuffer(buffer)
          bytes = await window.mondo.encodeMp3(wav, options.mp3Bitrate)
        } else {
          bytes = encodeWavFromBuffer(buffer, { bitDepth: options.bitDepth })
        }
        set({ isBouncing: false, bounceProgress: 1 })
        return bytes
      } catch (err) {
        set({ isBouncing: false, bounceProgress: 0 })
        throw err
      }
    },

    renderMidiClipToAudio: async (clipId) => {
      const s = get()
      const clip = s.project.clips.find((c) => c.id === clipId)
      if (!clip || !isMidiClip(clip)) return null
      const sourceTrack = s.project.tracks.find((t) => t.id === clip.trackId)
      if (!sourceTrack) return null
      set({ isBouncing: true, bounceProgress: 0 })
      try {
        const { bounceProject } = await import('../audio/Bounce')
        const tempTrack = { ...sourceTrack, muted: false, solo: false }
        const buffer = await bounceProject(
          {
            ...s.project,
            masterGain: 1,
            tracks: [tempTrack],
            clips: [clip],
            groups: [],
          },
          {
            startSec: clip.startTime,
            endSec: clip.startTime + clip.duration + 1.5,
            sampleRate: s.project.sampleRate ?? DEFAULT_SAMPLE_RATE,
            channels: 2,
            includeMidi: true,
            reverbEnabled: s.ui.reverbBusEnabled,
            reverbLevel: s.ui.reverbBusLevel,
          },
        )
        const key = `render_${clip.id}_${Date.now().toString(36)}`
        getAudioEngine().setBuffer(key, buffer, `${clip.name}_audio`)
        const newTrack = get().addTrack('audio', `${sourceTrack.name} → 音频`)
        const audioClip = createClip(
          newTrack.id,
          `${clip.name} (Audio)`,
          key,
          buffer.duration,
          clip.startTime,
        )
        audioClip.buffer = buffer
        set((st) => ({
          project: { ...st.project, clips: [...st.project.clips, audioClip] },
          selectedClipIds: [audioClip.id],
          currentClipId: audioClip.id,
        }))
        // R1-B：把渲染输出登记为独立 SourceMedia 后再提交单步撤销
        get().attachBufferToClip(audioClip.id, buffer)
        commit('renderMidiToAudio')
        get().setTrackMute(sourceTrack.id, true)
        set({ isBouncing: false, bounceProgress: 1 })
        return { trackId: newTrack.id, clipId: audioClip.id }
      } catch (e) {
        set({ isBouncing: false, bounceProgress: 0 })
        throw e
      }
    },

    toggleEffectRack: () => set((s) => ({ effectRackOpen: !s.effectRackOpen })),

    // ===== L6.5 View / Snapping / Favorites actions =====

    toggleUi: (key) =>
      set((s) => ({ ui: { ...s.ui, [key]: !s.ui[key] } })),

    setTrackHeight: (h) =>
      set((s) => ({ ui: { ...s.ui, trackHeight: h } })),

    toggleSnapping: (key) =>
      set((s) => ({ snapping: { ...s.snapping, [key]: !s.snapping[key] } })),

    setSnapGridDivision: (division) =>
      set((s) => ({ snapping: { ...s.snapping, gridDivision: division } })),

    addFavorite: (id) =>
      set((s) =>
        s.favorites.includes(id) ? s : { favorites: [...s.favorites, id] },
      ),

    removeFavorite: (id) =>
      set((s) => ({ favorites: s.favorites.filter((f) => f !== id) })),

    openHelp: (which) => set({ helpOpen: which }),
    closeHelp: () => set({ helpOpen: null }),

    // ===== L7 =====
    setInstrument: (trackId, instrument) =>
      updateProject('setInstrument', (p) => ({
        ...p,
        tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, instrument } : t)),
      })),

    setDrumKit: (trackId, drumKit) =>
      updateProject('setDrumKit', (p) => ({
        ...p,
        tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, drumKit } : t)),
      })),

    addUserLoop: (loop) =>
      set((s) => ({ userLoops: [...s.userLoops, loop] })),

    /**
     * 把 Loop 拖入 Arrange：targetTrackId 为 null 时新建 Track，否则在该 Track 创建 Clip
     * startSec：drop 的工程时间（秒）
     */
    // ===== L7 View + Reverb Bus =====
    setView: (v) => {
      const s = get()
      if (s.ui.view === v) return
      // 编排 / 详情是两个独立的播放上下文，切换时停止当前播放。
      if (s.isPlaying || s.isPaused) getAudioEngine().stop()
      let currentTime = s.currentTime
      let arrangeTime = s.arrangeTime
      let scoreClipId: string | null = null
      let scoreTrackId: string | null = null
      if (v === 'detail') {
        // 暂存编排播放头，详情页从片段开头开始。
        if (s.ui.view === 'arrange') arrangeTime = s.currentTime
        const clip = s.project.clips.find((c) => c.id === s.currentClipId)
        if (clip) currentTime = clip.startTime
      } else if (v === 'score') {
        if (s.ui.view === 'arrange') arrangeTime = s.currentTime
        const current =
          s.project.clips.find((c) => c.id === s.currentClipId && c.kind === 'midi') ??
          s.project.clips.find((c) => c.kind === 'midi')
        if (current && current.kind === 'midi') {
          scoreClipId = current.id
          scoreTrackId = current.trackId
          currentTime = current.startTime
        }
      } else if (v === 'arrange' && (s.ui.view === 'detail' || s.ui.view === 'score')) {
        currentTime = arrangeTime
      }
      set({
        ui: { ...s.ui, view: v },
        ...(scoreClipId
          ? {
              currentClipId: scoreClipId,
              selectedClipIds: [scoreClipId],
              currentTrackId: scoreTrackId ?? s.currentTrackId,
            }
          : {}),
        currentTime,
        arrangeTime,
        isPlaying: false,
        isPaused: false,
        playStartMarker: null,
      })
    },

    setReverbBusEnabled: (enabled) => {
      set((s) => ({ ui: { ...s.ui, reverbBusEnabled: enabled } }))
      getAudioEngine().setReverbBusEnabled(enabled)
    },

    setReverbBusLevel: (level) => {
      const clamped = Math.max(0, Math.min(1, level))
      set((s) => ({ ui: { ...s.ui, reverbBusLevel: clamped } }))
      getAudioEngine().setReverbBusLevel(clamped)
    },

    setMasterGain: (value) => {
      const clamped = Math.max(0, Math.min(2, value))
      updateProject('setMasterGain', (p) => ({ ...p, masterGain: clamped }))
      getAudioEngine().setMasterGain(clamped)
    },

    setTrackSend: (trackId, amount) => {
      const clamped = Math.max(0, Math.min(1, amount))
      updateProject('setTrackSend', (p) => ({
        ...p,
        tracks: p.tracks.map((t) =>
          t.id === trackId
            ? { ...t, sends: { ...(t.sends ?? {}), reverb: clamped } }
            : t,
        ),
      }))
      getAudioEngine().setTrackSend(trackId, clamped)
    },

    setClipFade: (clipId, edge, seconds) => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (!clip || !isAudioClip(clip)) return
      const maxFade = Math.max(0, clip.duration / 2)
      const v = Math.max(0, Math.min(maxFade, seconds))
      updateProjectQuiet('setClipFade', (p) => ({
        ...p,
        clips: p.clips.map((c) =>
          c.id === clipId
            ? { ...c, ...(edge === 'in' ? { fadeIn: v } : { fadeOut: v }) }
            : c,
        ),
      }))
    },

    addLoopToArrange: (loopId, targetTrackId, startSec) => {
      const state = get()
      // 1. 找 Loop 信息（builtin 或 user）
      let loop: Loop | undefined
      let notes: MidiNote[] = []
      if (loopId.startsWith('builtin:')) {
        const id = loopId.slice('builtin:'.length)
        loop = BUILT_IN_LOOPS.find((l) => l.source === loopId)
        if (!loop) loop = BUILT_IN_LOOPS.find((l) => l.id === id)
        if (!loop) return
        notes = getBuiltinNotes(loop.id, state.project.tempo)
      } else {
        loop = state.userLoops.find((l) => l.source === loopId)
        if (!loop) return
        // v1：user loop 的 notes 暂不解析（外部 MIDI 解析放后续阶段），只建空 MidiClip
        notes = []
      }

      const secPerBeat = 60 / state.project.tempo
      const durationSec = (loop.bars ?? 1) * 4 * secPerBeat

      // 2. 决定 Track：MIDI loop 落到音频轨时，自动新建一条 MIDI 轨
      let trackId = targetTrackId
      const targetTrack = state.project.tracks.find((t) => t.id === trackId)
      const needKind = loop.kind === 'midi' ? 'midi' : 'audio'
      if (!trackId || !targetTrack || targetTrack.kind !== needKind) {
        const newTrack: AudioTrack = {
          id: genId('track'),
          kind: needKind,
          name: loop.trackName,
          color: TRACK_COLORS[state.project.tracks.length % TRACK_COLORS.length]!,
          gain: 1,
          pan: 0,
          muted: false,
          solo: false,
        }
        set((s) => ({
          project: { ...s.project, tracks: [...s.project.tracks, newTrack] },
        }))
        trackId = newTrack.id
      }

      // 3. 创建 Clip
      let newClip: AnyClip
      if (loop.kind === 'midi') {
        newClip = {
          kind: 'midi',
          id: genId('mclip'),
          trackId: trackId!,
          name: loop.name,
          startTime: startSec,
          duration: durationSec,
          notes,
        }
      } else {
        // user audio loop：filePath 暂用 source（无 buffer，留待后续阶段加载）
        newClip = {
          kind: 'audio',
          id: genId('clip'),
          trackId: trackId!,
          name: loop.name,
          filePath: loop.source,
          startTime: startSec,
          duration: durationSec,
          gain: 1,
          offset: 0,
        }
      }

      set((s) => ({
        project: { ...s.project, clips: [...s.project.clips, newClip] },
        isDirty: true,
      }))
    },

    addEffect: (trackId, type) => {
      const id = genId('fx')
      const inst: EffectInstance = {
        id,
        type,
        enabled: true,
        params: defaultParams(type),
      }
      updateEffects('addEffect', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, {
          effects: [...(p.tracks.find((t) => t.id === trackId)?.effects ?? []), inst],
        }),
      }))
      return id
    },

    removeEffect: (trackId, effectId) => {
      updateEffects('removeEffect', (p) => {
        const t = p.tracks.find((tr) => tr.id === trackId)
        if (!t) return p
        return {
          ...p,
          tracks: updateTrack(p.tracks, trackId, {
            effects: (t.effects ?? []).filter((e) => e.id !== effectId),
          }),
        }
      })
    },

    setEffectEnabled: (trackId, effectId, enabled) => {
      updateEffects('setEffectEnabled', (p) => {
        const t = p.tracks.find((tr) => tr.id === trackId)
        if (!t) return p
        return {
          ...p,
          tracks: updateTrack(p.tracks, trackId, {
            effects: (t.effects ?? []).map((e) => (e.id === effectId ? { ...e, enabled } : e)),
          }),
        }
      })
    },

    setEffectParam: (trackId, effectId, key, value) => {
      updateProject('setEffectParam', (p) => {
        const t = p.tracks.find((tr) => tr.id === trackId)
        if (!t) return p
        return {
          ...p,
          tracks: updateTrack(p.tracks, trackId, {
            effects: (t.effects ?? []).map((e) =>
              e.id === effectId ? { ...e, params: { ...e.params, [key]: value } } : e,
            ),
          }),
        }
      })
    },

    applyEffectParams: (trackId, effectId, params) => {
      updateProject('applyEffectPreset', (p) => {
        const t = p.tracks.find((tr) => tr.id === trackId)
        if (!t) return p
        return {
          ...p,
          tracks: updateTrack(p.tracks, trackId, {
            effects: (t.effects ?? []).map((e) =>
              e.id === effectId ? { ...e, params: { ...params } } : e,
            ),
          }),
        }
      })
    },

    copyEffectsToAllTracks: (sourceTrackId) => {
      const current = get().project
      const source = current.tracks.find((t) => t.id === sourceTrackId)
      const sourceEffects = source?.effects ?? []
      if (!source || sourceEffects.length === 0 || current.tracks.length <= 1) return 0
      const targetCount = current.tracks.length - 1
      updateEffects('copyEffectsToAllTracks', (p) => {
        const src = p.tracks.find((t) => t.id === sourceTrackId)
        if (!src || (src.effects ?? []).length === 0) return p
        return {
          ...p,
          tracks: p.tracks.map((t) => {
            if (t.id === sourceTrackId) return t
            return {
              ...t,
              effects: (src.effects ?? []).map((e) => ({
                ...e,
                id: genId('fx'),
                params: { ...e.params },
              })),
            }
          }),
        }
      })
      return targetCount
    },

    setAllEffectsEnabled: (trackId, enabled) => {
      updateEffects('setAllEffectsEnabled', (p) => {
        const t = p.tracks.find((tr) => tr.id === trackId)
        if (!t) return p
        const next = (t.effects ?? []).map((e) => ({ ...e, enabled }))
        return { ...p, tracks: updateTrack(p.tracks, trackId, { effects: next }) }
      })
    },

    bypassAllEffects: (trackId) => {
      updateEffects('bypassAllEffects', (p) => {
        const t = p.tracks.find((tr) => tr.id === trackId)
        if (!t) return p
        const next = (t.effects ?? []).map((e) => ({ ...e, enabled: false }))
        return { ...p, tracks: updateTrack(p.tracks, trackId, { effects: next }) }
      })
    },

    removeAllEffects: (trackId) => {
      updateEffects('removeAllEffects', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { effects: [] }),
      }))
    },
  }
})
