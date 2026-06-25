// Shared shape of the `window.mondo` bridge exposed by preload.
// This file is the single source of truth for both renderer and preload typings.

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

export interface LoadResult {
  projectJson: unknown
  mediaFiles: MediaBufferPayload[]
}

export interface OpenMusicXmlResult {
  filePath: string
  fileName: string
  content: string
}

export interface OpenMidiResult {
  filePath: string
  fileName: string
  /** SMF 文件原始字节 */
  bytes: ArrayBuffer
}

export interface MondoApi {
  openWav: () => Promise<OpenFileResult | null>
  readFile: (filePath: string) => Promise<ArrayBuffer>
  pickProjectDirectory: (mode: 'save' | 'open') => Promise<string | null>
  saveProject: (
    dirPath: string,
    projectJson: string,
    mediaBuffers: MediaBufferPayload[],
  ) => Promise<{ ok: boolean; dirPath: string }>
  loadProject: (dirPath: string) => Promise<LoadResult>
  listMedia: (dirPath: string) => Promise<MediaListEntry[]>
  setTitle: (title: string) => Promise<boolean>
  setDirty: (dirty: boolean) => Promise<boolean>
  onMenuAction: (cb: (action: string, payload?: unknown) => void) => () => void

  // ===== L5 =====
  saveWavDialog: (defaultName: string) => Promise<string | null>
  openMusicXmlDialog: () => Promise<OpenMusicXmlResult | null>
  saveMusicXmlDialog: (defaultName: string) => Promise<string | null>
  writeFile: (filePath: string, contents: string | ArrayBuffer) => Promise<boolean>
  readFileBytes: (filePath: string) => Promise<ArrayBuffer>

  // ===== L6 =====
  openMidiDialog: () => Promise<OpenMidiResult | null>
  saveMidiDialog: (defaultName: string) => Promise<string | null>

  // L6.5 Favorites / View 同步给主进程
  setMenuFavorites: (ids: string[]) => Promise<boolean>
  setMenuEnableSnapshot: (snapshot: string) => Promise<boolean>

  // L6.6 Window / Help
  newWindow: () => Promise<boolean>
  closeWindow: () => Promise<boolean>
  openLogsFolder: () => Promise<boolean>
  toggleDevTools: () => Promise<boolean>
  getVersions: () => Promise<{ app: string; electron: string; node: string; builtAt: string }>

  // L7 Instruments
  openInstrumentFile: () => Promise<{ path: string; name: string } | null>
  readInstrumentFile: (absPath: string) => Promise<ArrayBuffer>

  // L7 Loops
  importLoopAudio: () => Promise<{ path: string; name: string; kind: 'audio' } | null>
  importLoopMidi: () => Promise<{ path: string; name: string; kind: 'midi' } | null>
}
