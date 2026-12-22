// Shared shape of the `window.mondo` bridge exposed by preload.
// This file is the single source of truth for both renderer and preload typings.

import type {
  AudioInputChannelMap,
  AudioLatencyMode,
} from '../audio/audioHardwareOptions'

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
  /** R0-BO：选择批量处理输出目录 */
  pickOutputDirectory: () => Promise<string | null>
  readFile: (filePath: string) => Promise<ArrayBuffer>
  pickProjectDirectory: (mode: 'save' | 'open') => Promise<string | null>
  saveProject: (
    dirPath: string,
    projectJson: string,
    mediaBuffers: MediaBufferPayload[],
    sf2Files?: Sf2BufferPayload[],
  ) => Promise<{ ok: boolean; dirPath: string }>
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
