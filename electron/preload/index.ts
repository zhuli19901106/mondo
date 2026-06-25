import { contextBridge, ipcRenderer } from 'electron'
import type {
  MondoApi,
  MediaBufferPayload,
  LoadResult,
  MediaListEntry,
  OpenFileResult,
  OpenMusicXmlResult,
  OpenMidiResult,
} from '../../src/api/mondoApi'

const api: MondoApi = {
  openWav: (): Promise<OpenFileResult | null> => ipcRenderer.invoke('dialog:openWav'),
  readFile: (filePath: string): Promise<ArrayBuffer> =>
    ipcRenderer.invoke('fs:readFile', filePath),
  pickProjectDirectory: (mode: 'save' | 'open'): Promise<string | null> =>
    ipcRenderer.invoke('dialog:pickProjectDirectory', mode),
  saveProject: (
    dirPath: string,
    projectJson: string,
    mediaBuffers: MediaBufferPayload[],
  ): Promise<{ ok: boolean; dirPath: string }> =>
    ipcRenderer.invoke('project:save', dirPath, projectJson, mediaBuffers),
  loadProject: (dirPath: string): Promise<LoadResult> =>
    ipcRenderer.invoke('project:load', dirPath),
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
  openMusicXmlDialog: (): Promise<OpenMusicXmlResult | null> =>
    ipcRenderer.invoke('dialog:openMusicXml'),
  saveMusicXmlDialog: (defaultName: string): Promise<string | null> =>
    ipcRenderer.invoke('dialog:saveMusicXml', defaultName),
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

  // L6.6 Window / Help
  newWindow: (): Promise<boolean> => ipcRenderer.invoke('window:newProject'),
  closeWindow: (): Promise<boolean> => ipcRenderer.invoke('window:close'),
  openLogsFolder: (): Promise<boolean> => ipcRenderer.invoke('shell:openLogs'),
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
