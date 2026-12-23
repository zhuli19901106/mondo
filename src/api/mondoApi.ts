// Shared shape of the `window.mondo` bridge exposed by preload.
// This file is the single source of truth for both renderer and preload typings.

import type {
  AudioInputChannelMap,
  AudioLatencyMode,
} from '../audio/audioHardwareOptions'
import type {
  VideoExportStartRequest,
  VideoExportStartResult,
  VideoExportFrameResult,
  VideoExportFinishResult,
} from './videoExportApi'
import type { ExportFfmpegPlan } from '../video/exportContract'
import type {
  SpeechAsrRequest,
  SpeechAsrResult,
  SpeechProviderInput,
  SpeechProviderPublic,
  SpeechProviderTestResult,
  SpeechTtsRequest,
  SpeechTtsResult,
  SpeechVoiceListResult,
} from './speechApi'
import type { SourceMedia } from '../video/model'
import type {
  AdoptExtractedAudioOptions,
  AdoptExtractedAudioResult,
  ExtractEmbeddedAudioOptions,
  ExtractedAudioCacheResult,
  MediaCacheClearResult,
  MediaCacheStats,
  MediaCacheTarget,
  MediaToolchainInfo,
  ImportVisualMediaRequest,
  ImportVisualMediaResult,
  MediaJobProgressEvent,
  MediaProxyOptions,
  MediaProxyResult,
  MediaThumbnailOptions,
  MediaThumbnailResult,
  ProjectMediaAsset,
  ResolveProjectMediaResult,
  VisualImportKind,
} from './mediaApi'
import type { VideoExportFps, VideoExportHeight, VideoProxyHeight, VideoStoragePolicy } from './videoDefaults'

export interface OpenFileResult {
  filePath: string
  fileName: string
  size: number
  fileUrl: string
}

export interface MediaListEntry {
  name: string
  path: string
  size: number
  mtimeMs: number
}

export interface MediaBufferPayload {
  mediaId: string
  name: string
  buffer: ArrayBuffer
}

export interface Sf2BufferPayload {
  name: string
  buffer: ArrayBuffer
}

export interface LoadResult {
  projectJson: unknown
  mediaFiles: MediaBufferPayload[]
  /** R0-AF：工程 media/instruments 下的 SF2 原始字节（重开工程重新绑定） */
  sf2Files?: Sf2BufferPayload[]
}

export interface RecoveryInfo {
  savedAt: string
  sourceDir: string | null
  name: string
}

export interface RecoverySnapshot extends LoadResult {
  savedAt: string
  sourceDir: string | null
}

export interface OpenMusicXmlResult {
  filePath: string
  fileName: string
  content: string
  /** .mxl 压缩容器时提供原始 ZIP 字节（渲染进程用 DecompressionStream 解包） */
  bytes?: ArrayBuffer
}

export interface OpenMidiResult {
  filePath: string
  fileName: string
  /** SMF 文件原始字节 */
  bytes: ArrayBuffer
}

export interface ProjectTreeEntry {
  name: string
  path: string
  relativePath: string
  kind: 'file' | 'directory'
  size: number
  mtimeMs: number
  children?: ProjectTreeEntry[]
}

export interface ProjectEntryResult {
  ok: boolean
  path?: string
  error?: string
}

/** ~/.mondo/state.json 中的最近工程条目。 */
export interface RecentProjectEntry {
  path: string
  name: string
  openedAt: number
}

export interface MondoWindowState {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}

export interface MondoSettings {
  /** 启动时自动打开上次的工程 */
  restoreLastProject: boolean
  /** 允许演奏台连接外接 MIDI 输入（Web MIDI；不请求 SysEx） */
  midiInputEnabled: boolean
  /** R0-AL：首选项音频硬件页持久化的默认输出设备（null=系统默认） */
  audioOutputDeviceId?: string | null
  /** R0-AL：首选项音频硬件页持久化的默认输入设备（null=系统默认） */
  audioInputDeviceId?: string | null
  /** R0-AM：首选项禁用的输入设备 id 列表 */
  disabledAudioInputIds?: string[]
  /** R0-AM：首选项禁用的输出设备 id 列表 */
  disabledAudioOutputIds?: string[]
  /** R0-BK：延迟模式偏好（AudioContext latencyHint：interactive/playback），写 ~/.mondo/state.json */
  audioLatencyMode?: AudioLatencyMode
  /** R0-BK：录音输入声道映射偏好（auto/swap/left-both/right-both） */
  audioInputChannelMap?: AudioInputChannelMap
  /** R1-C：自动写入崩溃恢复快照（默认开启） */
  autoRecoveryEnabled?: boolean
  /** R1-C：恢复快照防抖间隔 ms（500..10000，默认 1200） */
  autoRecoveryIntervalMs?: number
  /** R2-A：默认视频导出分辨率（高度 1080/720/540/360） */
  videoExportHeight?: VideoExportHeight
  /** R2-A：默认视频导出帧率（24/25/30/60） */
  videoExportFps?: VideoExportFps
  /** R2-A：默认视频导出 CRF（0..51，默认 18） */
  videoExportCrf?: number
  /** R2-A：图片片段默认时长（秒，0.5..60，默认 4） */
  videoImageDurationSec?: number
  /** R2-A：导入大于代理高度的视频时自动生成代理 */
  videoProxyEnabled?: boolean
  /** R2-A：代理输出高度（540/720，默认 720） */
  videoProxyHeight?: VideoProxyHeight
  /** R2-G：长素材自动代理阈值（秒，10..3600，默认 120） */
  videoLongSourceThresholdSec?: number
  /** R2-A：视觉媒体默认导入存储策略（managed/linked） */
  videoStoragePolicy?: VideoStoragePolicy
  /** R2-A：媒体缓存磁盘上限（MB，32..65536，默认 2048；超出按最旧访问时间清理） */
  mediaCacheLimitMb?: number
  /** R2-A：新工程默认画布宽/高（偶数 16..7680，默认 1920×1080） */
  videoCanvasWidth?: number
  videoCanvasHeight?: number
  /** R2-A：新工程默认画布帧率（1..240，默认 30） */
  videoCanvasFps?: number
}

export interface MidiPermissionState {
  enabled: boolean
  sysexAllowed: boolean
}

export interface MondoUserState {
  version: number
  recent: RecentProjectEntry[]
  lastProjectPath: string | null
  lastOpenedAt: number | null
  window: MondoWindowState | null
  settings: MondoSettings
}

// ===== 内置 AI 助手 =====
export interface AiPublicConfig {
  baseUrl: string
  model: string
  temperature: number
  maxTokens: number
  systemPrompt: string
  hasApiKey: boolean
  stream: boolean
}

export interface AiConfigPatch {
  baseUrl?: string
  model?: string
  temperature?: number
  maxTokens?: number
  systemPrompt?: string
  apiKey?: string
  clearApiKey?: boolean
  stream?: boolean
}

export interface AiModelEntry {
  id: string
  name?: string
  contextWindow?: number
}

export interface AiModelListResult {
  ok: boolean
  models: AiModelEntry[]
  message?: string
}

export interface SkillEntry {
  id: string
  name: string
  description: string
  summary?: string
}

export interface SkillContent extends SkillEntry {
  content: string
}

export interface AiChatToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

export interface AiChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_calls?: AiChatToolCall[]
  tool_call_id?: string
  name?: string
}

export interface AiToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface AiChatRequest {
  requestId: string
  messages: AiChatMessage[]
  tools: AiToolDefinition[]
}

export type AiStreamEvent =
  | { requestId: string; type: 'text'; text: string }
  | {
      requestId: string
      type: 'done'
      content: string
      toolCalls: AiChatToolCall[]
      finishReason: string
      usage?: unknown
      aborted?: boolean
    }
  | { requestId: string; type: 'error'; message: string }

export interface AiStoredMessage {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  toolCalls?: AiChatToolCall[]
  toolCallId?: string
  toolName?: string
  toolArgs?: string
  toolResult?: string
  createdAt: number
}

export interface AiStoredSession {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: AiStoredMessage[]
}

export interface AiSessionsPayload {
  version: number
  activeSessionId: string | null
  sessions: AiStoredSession[]
}

export interface MondoApi {
  openWav: () => Promise<OpenFileResult | null>
  /** R0-BO：批量处理多选音频文件 */
  openAudioFiles: () => Promise<OpenFileResult[]>
  /** R2-A：选择并导入视频/图片文件（真实对话框，返回本机路径供主进程流式导入） */
  openVisualFiles: (kind: VisualImportKind) => Promise<OpenFileResult[]>
  /** R2-A：Electron webUtils 解析拖入 File 的本地路径（避免依赖已弃用的 File.path） */
  getPathForFile: (file: File) => string
  /** R2-A：主进程流式导入视觉媒体到 staging/工程 media（或 linked），进度/取消/查重复用 */
  importVisualMedia: (request: ImportVisualMediaRequest) => Promise<ImportVisualMediaResult>
  cancelMediaJob: (jobId: string) => Promise<boolean>
  onMediaJobProgress: (cb: (event: MediaJobProgressEvent) => void) => () => void
  generateMediaThumbnail: (
    media: SourceMedia,
    runtimePath: string,
    options?: MediaThumbnailOptions,
  ) => Promise<MediaThumbnailResult>
  generateMediaProxy: (
    media: SourceMedia,
    runtimePath: string,
    options?: MediaProxyOptions,
  ) => Promise<MediaProxyResult>
  extractEmbeddedAudio: (
    media: SourceMedia,
    runtimePath: string,
    options?: ExtractEmbeddedAudioOptions,
  ) => Promise<ExtractedAudioCacheResult>
  adoptExtractedAudio: (
    videoMedia: SourceMedia,
    extracted: ExtractedAudioCacheResult,
    options?: AdoptExtractedAudioOptions,
  ) => Promise<AdoptExtractedAudioResult>
  /** R0-BO：选择批量处理输出目录 */
  pickOutputDirectory: () => Promise<string | null>
  readFile: (filePath: string) => Promise<ArrayBuffer>
  pickProjectDirectory: (mode: 'save' | 'open') => Promise<string | null>
  saveProject: (
    dirPath: string,
    projectJson: string,
    mediaBuffers: MediaBufferPayload[],
    sf2Files?: Sf2BufferPayload[],
    visualAssets?: ProjectMediaAsset[],
  ) => Promise<{ ok: boolean; dirPath: string; missingVisualMedia?: string[] }>
  resolveProjectMedia: (
    dirPath: string | null,
    mediaList: SourceMedia[],
  ) => Promise<ResolveProjectMediaResult>
  getMediaCacheStats: () => Promise<MediaCacheStats>
  clearMediaCache: (targets: MediaCacheTarget[]) => Promise<MediaCacheClearResult>
  getMediaToolchainInfo: () => Promise<MediaToolchainInfo>
  setMediaCacheLimit: (limitMb: number) => Promise<MediaCacheStats>
  /** R2-A：视频导出（MP4 frame-pipe 作业） */
  saveVideoDialog: (defaultName: string) => Promise<string | null>
  exportVideoStart: (
    jobId: string,
    plan: ExportFfmpegPlan,
    request: VideoExportStartRequest,
  ) => Promise<VideoExportStartResult>
  exportVideoFrame: (jobId: string, rgba: ArrayBuffer) => Promise<VideoExportFrameResult>
  exportVideoFinish: (jobId: string) => Promise<VideoExportFinishResult>
  exportVideoCancel: (jobId: string) => Promise<boolean>
  loadProject: (dirPath: string) => Promise<LoadResult>
  writeRecovery: (
    projectJson: string,
    mediaBuffers: MediaBufferPayload[],
    sf2Files?: Sf2BufferPayload[],
    sourceDir?: string | null,
  ) => Promise<{ ok: boolean; savedAt: string }>
  readRecoveryInfo: () => Promise<RecoveryInfo | null>
  readRecovery: () => Promise<RecoverySnapshot | null>
  clearRecovery: () => Promise<boolean>
  setProjectDir: (dirPath: string | null) => Promise<boolean>
  listMedia: (dirPath: string) => Promise<MediaListEntry[]>
  listProjectTree: () => Promise<ProjectTreeEntry[]>
  renameProjectEntry: (entryPath: string, newName: string) => Promise<ProjectEntryResult>
  deleteProjectEntry: (entryPath: string) => Promise<ProjectEntryResult>
  copyProjectEntry: (entryPath: string) => Promise<ProjectEntryResult>
  createProjectFolder: (name: string) => Promise<ProjectEntryResult>
  revealProjectEntry: (entryPath: string) => Promise<boolean>
  openProjectEntry: (entryPath: string) => Promise<boolean>
  setTitle: (title: string) => Promise<boolean>
  setDirty: (dirty: boolean) => Promise<boolean>
  onMenuAction: (cb: (action: string, payload?: unknown) => void) => () => void

  // ===== L5 =====
  saveWavDialog: (defaultName: string) => Promise<string | null>
  saveMp3Dialog: (defaultName: string) => Promise<string | null>
  encodeMp3: (wav: ArrayBuffer, bitrate?: number) => Promise<ArrayBuffer>
  savePreviewMp3: (mp3: ArrayBuffer) => Promise<string>
  openMusicXmlDialog: () => Promise<OpenMusicXmlResult | null>
  saveMusicXmlDialog: (defaultName: string) => Promise<string | null>
  saveJsonDialog: (defaultName: string) => Promise<string | null>
  openJsonDialog: () => Promise<{ filePath: string; fileName: string; content: string } | null>
  openSubtitleDialog: () => Promise<{ filePath: string; fileName: string; content: string } | null>
  openLutDialog: () => Promise<{ filePath: string; fileName: string; content: string } | null>
  openFontFile: () => Promise<{ filePath: string; fileName: string; bytes: ArrayBuffer } | null>
  saveSubtitleDialog: (defaultName: string, extension: 'srt' | 'vtt') => Promise<string | null>
  writeFile: (filePath: string, contents: string | ArrayBuffer) => Promise<boolean>
  readFileBytes: (filePath: string) => Promise<ArrayBuffer>

  // ===== L6 =====
  openMidiDialog: () => Promise<OpenMidiResult | null>
  saveMidiDialog: (defaultName: string) => Promise<string | null>

  // L6.5 Favorites / View 同步给主进程
  setMenuFavorites: (ids: string[]) => Promise<boolean>
  setMenuEnableSnapshot: (snapshot: string) => Promise<boolean>

  // 用户级状态（~/.mondo/state.json）
  getUserState: () => Promise<MondoUserState>
  getRecentProjects: () => Promise<RecentProjectEntry[]>
  addRecentProject: (path: string) => Promise<RecentProjectEntry[]>
  clearRecentProjects: () => Promise<RecentProjectEntry[]>
  removeRecentProject: (path: string) => Promise<RecentProjectEntry[]>
  projectDirExists: (dirPath: string) => Promise<boolean>
  projectHasProject: (dirPath: string) => Promise<boolean>
  setLastProject: (path: string | null) => Promise<boolean>
  setUserSettings: (patch: Partial<MondoSettings>) => Promise<MondoUserState>
  getMondoHome: () => Promise<string>
  openMondoHome: () => Promise<boolean>

  // 外接 MIDI 输入权限（Electron 主进程显式策略）
  getMidiPermission: () => Promise<MidiPermissionState>
  setMidiInputEnabled: (enabled: boolean) => Promise<MondoUserState>
  onMidiPermissionChanged: (cb: (enabled: boolean) => void) => () => void

  // R2-C2 语音服务（ASR/TTS；配置/密钥仅主进程管理，密钥不回传）
  speechListProviders: () => Promise<SpeechProviderPublic[]>
  speechSaveProvider: (input: SpeechProviderInput) => Promise<SpeechProviderPublic>
  speechDeleteProvider: (id: string) => Promise<SpeechProviderPublic[]>
  speechTestProvider: (id: string) => Promise<SpeechProviderTestResult>
  speechListVoices: (providerId?: string) => Promise<SpeechVoiceListResult>
  speechAsr: (request: SpeechAsrRequest) => Promise<SpeechAsrResult>
  speechTts: (request: SpeechTtsRequest) => Promise<SpeechTtsResult>
  speechCancel: (jobId: string) => Promise<boolean>

  // 内置 AI 助手
  aiGetConfig: () => Promise<AiPublicConfig>
  aiSaveConfig: (patch: AiConfigPatch) => Promise<AiPublicConfig>
  aiTestConnection: () => Promise<{ ok: boolean; message: string }>
  aiListModels: () => Promise<AiModelListResult>
  skillsList: () => Promise<SkillEntry[]>
  skillsRead: (id: string) => Promise<SkillContent | null>
  aiChat: (request: AiChatRequest) => Promise<boolean>
  aiAbort: (requestId: string) => Promise<boolean>
  onAiEvent: (cb: (event: AiStreamEvent) => void) => () => void
  aiLoadSessions: () => Promise<AiSessionsPayload>
  aiSaveSessions: (payload: AiSessionsPayload) => Promise<boolean>

  // L6.6 Window / Help
  newWindow: () => Promise<boolean>
  closeWindow: () => Promise<boolean>
  openLogsFolder: () => Promise<boolean>
  getErrorLogPath: () => Promise<string>
  toggleDevTools: () => Promise<boolean>
  getVersions: () => Promise<{ app: string; electron: string; node: string; builtAt: string }>

  // L7 Instruments
  openInstrumentFile: () => Promise<{ path: string; name: string } | null>
  readInstrumentFile: (absPath: string) => Promise<ArrayBuffer>

  // L7 Loops
  importLoopAudio: () => Promise<{ path: string; name: string; kind: 'audio' } | null>
  importLoopMidi: () => Promise<{ path: string; name: string; kind: 'midi' } | null>
}
