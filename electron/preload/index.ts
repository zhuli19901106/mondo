import { contextBridge, ipcRenderer } from 'electron'

export interface OpenFileResult {
  filePath: string
  fileName: string
  size: number
  fileUrl: string
}

const api = {
  openWav: (): Promise<OpenFileResult | null> =>
    ipcRenderer.invoke('dialog:openWav'),
  readFile: (filePath: string): Promise<ArrayBuffer> =>
    ipcRenderer.invoke('fs:readFile', filePath),
}

contextBridge.exposeInMainWorld('mondo', api)

export type MondoApi = typeof api