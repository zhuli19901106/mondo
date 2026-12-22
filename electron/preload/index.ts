import { contextBridge, ipcRenderer } from 'electron'
import type {
  MondoApi,
  MediaBufferPayload,
  Sf2BufferPayload,
  LoadResult,
  RecoveryInfo,
  RecoverySnapshot,
  MediaListEntry,
  MondoSettings,
  MondoUserState,
  MidiPermissionState,
  OpenFileResult,
  OpenMusicXmlResult,
  OpenMidiResult,
  RecentProjectEntry,
  ProjectTreeEntry,
  ProjectEntryResult,
  AiChatRequest,
  AiConfigPatch,
  AiStreamEvent,
  AiModelListResult,
  SkillEntry,
  SkillContent,
  AiSessionsPayload,
} from '../../src/api/mondoApi'

const api: MondoApi = {
  openWav: (): Promise<OpenFileResult | null> => ipcRenderer.invoke('dialog:openWav'),
  openAudioFiles: (): Promise<OpenFileResult[]> =>
    ipcRenderer.invoke('dialog:openAudioFiles'),
  pickOutputDirectory: (): Promise<string | null> =>
    ipcRenderer.invoke('dialog:pickOutputDirectory'),
  readFile: (filePath: string): Promise<ArrayBuffer> =>
    ipcRenderer.invoke('fs:readFile', filePath),
  pickProjectDirectory: (mode: 'save' | 'open'): Promise<string | null> =>
    ipcRenderer.invoke('dialog:pickProjectDirectory', mode),
  saveProject: (
    dirPath: string,
    projectJson: string,
    mediaBuffers: MediaBufferPayload[],
    sf2Files?: Sf2BufferPayload[],
  ): Promise<{ ok: boolean; dirPath: string }> =>
    ipcRenderer.invoke('project:save', dirPath, projectJson, mediaBuffers, sf2Files ?? []),
  loadProject: (dirPath: string): Promise<LoadResult> =>
    ipcRenderer.invoke('project:load', dirPath),
  writeRecovery: (
    projectJson: string,
    mediaBuffers: MediaBufferPayload[],
    sf2Files?: Sf2BufferPayload[],
    sourceDir?: string | null,
  ): Promise<{ ok: boolean; savedAt: string }> =>
    ipcRenderer.invoke('project:writeRecovery', projectJson, mediaBuffers, sf2Files ?? [], sourceDir ?? null),
  readRecoveryInfo: (): Promise<RecoveryInfo | null> =>
    ipcRenderer.invoke('project:readRecoveryInfo'),
  readRecovery: (): Promise<RecoverySnapshot | null> =>
    ipcRenderer.invoke('project:readRecovery'),
  clearRecovery: (): Promise<boolean> => ipcRenderer.invoke('project:clearRecovery'),
  setProjectDir: (dirPath: string | null): Promise<boolean> =>
    ipcRenderer.invoke('project:setDir', dirPath),
  listProjectTree: (): Promise<ProjectTreeEntry[]> =>
    ipcRenderer.invoke('project:tree'),
  renameProjectEntry: (entryPath: string, newName: string): Promise<ProjectEntryResult> =>
    ipcRenderer.invoke('project:entryRename', entryPath, newName),
  deleteProjectEntry: (entryPath: string): Promise<ProjectEntryResult> =>
    ipcRenderer.invoke('project:entryDelete', entryPath),
  copyProjectEntry: (entryPath: string): Promise<ProjectEntryResult> =>
    ipcRenderer.invoke('project:entryCopy', entryPath),
  createProjectFolder: (name: string): Promise<ProjectEntryResult> =>
    ipcRenderer.invoke('project:entryMkdir', name),
  revealProjectEntry: (entryPath: string): Promise<boolean> =>
    ipcRenderer.invoke('project:entryReveal', entryPath),
  openProjectEntry: (entryPath: string): Promise<boolean> =>
    ipcRenderer.invoke('project:entryOpen', entryPath),
  listMedia: (dirPath: string): Promise<MediaListEntry[]> =>
    ipcRenderer.invoke('fs:listMedia', dirPath),
  setTitle: (title: string): Promise<boolean> => ipcRenderer.invoke('app:setTitle', title),
  setDirty: (dirty: boolean): Promise<boolean> => ipcRenderer.invoke('app:setDirty', dirty),
  onMenuAction: (cb: (action: string, payload?: unknown) => void): (() => void) => {
    const listener = (_e: unknown, action: string, payload: unknown) => cb(action, payload)
    ipcRenderer.on('menu:action', listener)
    return () => ipcRenderer.removeListener('menu:action', listener)
  },

  saveWavDialog: (defaultName: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:saveWav', defaultName),
  saveMp3Dialog: (defaultName: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:saveMp3', defaultName),
  encodeMp3: (wav: ArrayBuffer, bitrate = 192): Promise<ArrayBuffer> =>
    ipcRenderer.invoke('audio:encodeMp3', wav, bitrate),
  savePreviewMp3: (mp3: ArrayBuffer): Promise<string> =>
    ipcRenderer.invoke('ai:savePreviewMp3', mp3),
  openMusicXmlDialog: (): Promise<OpenMusicXmlResult | null> =>
    ipcRenderer.invoke('dialog:openMusicXml'),
  saveMusicXmlDialog: (defaultName: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:saveMusicXml', defaultName),
  saveJsonDialog: (defaultName: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:saveJson', defaultName),
  openJsonDialog: (): Promise<{ filePath: string; fileName: string; content: string } | null> =>
    ipcRenderer.invoke('dialog:openJson'),
  writeFile: (filePath: string, contents: string | ArrayBuffer): Promise<boolean> =>
    ipcRenderer.invoke('fs:writeFile', filePath, contents),
  readFileBytes: (filePath: string): Promise<ArrayBuffer> =>
    ipcRenderer.invoke('fs:readFileBytes', filePath),

  // ===== L6 =====
  openMidiDialog: (): Promise<OpenMidiResult | null> =>
    ipcRenderer.invoke('dialog:openMidi'),
  saveMidiDialog: (defaultName: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:saveMidi', defaultName),

  // L6.5 Favorites / View 同步给主进程
  setMenuFavorites: (ids: string[]): Promise<boolean> =>
    ipcRenderer.invoke('menu:setFavorites', ids),
  setMenuEnableSnapshot: (snapshot: string): Promise<boolean> =>
    ipcRenderer.invoke('menu:setEnableSnapshot', snapshot),

  // 用户级状态（~/.mondo/state.json）
  getUserState: (): Promise<MondoUserState> => ipcRenderer.invoke('user:getState'),
  getRecentProjects: (): Promise<RecentProjectEntry[]> => ipcRenderer.invoke('user:getRecent'),
  addRecentProject: (path: string): Promise<RecentProjectEntry[]> =>
    ipcRenderer.invoke('user:addRecent', path),
  clearRecentProjects: (): Promise<RecentProjectEntry[]> =>
    ipcRenderer.invoke('user:clearRecent'),
  removeRecentProject: (path: string): Promise<RecentProjectEntry[]> =>
    ipcRenderer.invoke('user:removeRecent', path),
  projectDirExists: (dirPath: string): Promise<boolean> =>
    ipcRenderer.invoke('project:dirExists', dirPath),
  projectHasProject: (dirPath: string): Promise<boolean> =>
    ipcRenderer.invoke('project:hasProject', dirPath),
  setLastProject: (path: string | null): Promise<boolean> =>
    ipcRenderer.invoke('user:setLastProject', path),
  setUserSettings: (patch: Partial<MondoSettings>): Promise<MondoUserState> =>
    ipcRenderer.invoke('user:setSettings', patch),
  getMondoHome: (): Promise<string> => ipcRenderer.invoke('app:getMondoHome'),
  openMondoHome: (): Promise<boolean> => ipcRenderer.invoke('shell:openMondoHome'),

  // 外接 MIDI 输入权限（主进程显式策略）
  getMidiPermission: (): Promise<MidiPermissionState> =>
    ipcRenderer.invoke('midi:getPermission'),
  setMidiInputEnabled: (enabled: boolean): Promise<MondoUserState> =>
    ipcRenderer.invoke('midi:setEnabled', enabled),
  onMidiPermissionChanged: (cb: (enabled: boolean) => void): (() => void) => {
    const listener = (_e: unknown, enabled: boolean) => cb(enabled !== false)
    ipcRenderer.on('midi:permission-changed', listener)
    return () => ipcRenderer.removeListener('midi:permission-changed', listener)
  },

  // 内置 AI 助手
  aiGetConfig: () => ipcRenderer.invoke('ai:getConfig'),
  aiSaveConfig: (patch: AiConfigPatch) => ipcRenderer.invoke('ai:saveConfig', patch),
  aiTestConnection: () => ipcRenderer.invoke('ai:test'),
  aiListModels: (): Promise<AiModelListResult> => ipcRenderer.invoke('ai:listModels'),
  skillsList: (): Promise<SkillEntry[]> => ipcRenderer.invoke('skills:list'),
  skillsRead: (id: string): Promise<SkillContent | null> => ipcRenderer.invoke('skills:read', id),
  aiChat: (request: AiChatRequest) => ipcRenderer.invoke('ai:chat', request),
  aiAbort: (requestId: string) => ipcRenderer.invoke('ai:abort', requestId),
  onAiEvent: (cb: (event: AiStreamEvent) => void) => {
    const listener = (_e: unknown, event: AiStreamEvent) => cb(event)
    ipcRenderer.on('ai:event', listener)
    return () => ipcRenderer.removeListener('ai:event', listener)
  },
  aiLoadSessions: (): Promise<AiSessionsPayload> => ipcRenderer.invoke('ai:loadSessions'),
  aiSaveSessions: (payload: AiSessionsPayload): Promise<boolean> =>
    ipcRenderer.invoke('ai:saveSessions', payload),

  // L6.6 Window / Help
  newWindow: (): Promise<boolean> => ipcRenderer.invoke('window:newProject'),
  closeWindow: (): Promise<boolean> => ipcRenderer.invoke('window:close'),
  openLogsFolder: (): Promise<boolean> => ipcRenderer.invoke('shell:openLogs'),
  getErrorLogPath: (): Promise<string> => ipcRenderer.invoke('app:getErrorLogPath'),
  toggleDevTools: (): Promise<boolean> => ipcRenderer.invoke('window:devtools'),
  getVersions: (): Promise<{ app: string; electron: string; node: string; builtAt: string }> =>
    ipcRenderer.invoke('app:getVersions'),

  // L7 Instruments
  openInstrumentFile: (): Promise<{ path: string; name: string } | null> =>
    ipcRenderer.invoke('instruments:openSf2'),
  readInstrumentFile: (absPath: string): Promise<ArrayBuffer> =>
    ipcRenderer.invoke('instruments:readSf2', absPath),

  // L7 Loops
  importLoopAudio: (): Promise<{ path: string; name: string; kind: 'audio' } | null> =>
    ipcRenderer.invoke('loops:importAudio'),
  importLoopMidi: (): Promise<{ path: string; name: string; kind: 'midi' } | null> =>
    ipcRenderer.invoke('loops:importMidi'),
}

contextBridge.exposeInMainWorld('mondo', api)
