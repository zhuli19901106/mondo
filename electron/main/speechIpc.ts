// R2-C2：语音服务 IPC（preload 调用；密钥只在主进程解密，不回传 renderer）
import { ipcMain } from 'electron'
import type {
  SpeechAsrRequest,
  SpeechAsrResult,
  SpeechProviderInput,
  SpeechProviderPublic,
  SpeechProviderTestResult,
  SpeechTtsRequest,
  SpeechTtsResult,
  SpeechVoiceListResult,
} from '../../src/api/speechApi'
import {
  deleteSpeechProvider,
  getSpeechProviderWithKey,
  listSpeechProviders,
  saveSpeechProvider,
} from './speechStore'
import {
  listSpeechVoices,
  runSpeechAsr,
  runSpeechTts,
  testSpeechProvider,
} from './speechService'

const activeSpeechJobs = new Map<string, AbortController>()

function toUint8Array(value: unknown): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  if (Array.isArray(value)) return new Uint8Array(value)
  return new Uint8Array(0)
}

export function registerSpeechIpc(): void {
  ipcMain.handle('speech:list', async (): Promise<SpeechProviderPublic[]> => {
    return listSpeechProviders()
  })

  ipcMain.handle(
    'speech:save',
    async (_event, input: SpeechProviderInput): Promise<SpeechProviderPublic> => {
      return saveSpeechProvider(input ?? {})
    },
  )

  ipcMain.handle(
    'speech:delete',
    async (_event, id: string): Promise<SpeechProviderPublic[]> => {
      return deleteSpeechProvider(typeof id === 'string' ? id : '')
    },
  )

  ipcMain.handle(
    'speech:test',
    async (_event, id: string): Promise<SpeechProviderTestResult> => {
      const selected = await getSpeechProviderWithKey(typeof id === 'string' ? id : '')
      if (!selected) {
        return { ok: false, message: '未找到语音服务配置' }
      }
      return testSpeechProvider(selected.provider, selected.apiKey, selected.secretKey)
    },
  )

  ipcMain.handle(
    'speech:listVoices',
    async (_event, providerId?: string): Promise<SpeechVoiceListResult> => {
      return listSpeechVoices(typeof providerId === 'string' ? providerId : undefined)
    },
  )

  ipcMain.handle(
    'speech:asr',
    async (_event, request: SpeechAsrRequest): Promise<SpeechAsrResult> => {
      const jobId = typeof request?.jobId === 'string' ? request.jobId : ''
      const controller = new AbortController()
      if (jobId) {
        const previous = activeSpeechJobs.get(jobId)
        if (previous) previous.abort()
        activeSpeechJobs.set(jobId, controller)
      }
      try {
        const bytes = toUint8Array(request?.wav)
        const wavCopy = new Uint8Array(bytes.byteLength)
        wavCopy.set(bytes)
        return await runSpeechAsr(
          {
            providerId: request?.providerId,
            wav: wavCopy.buffer,
            fileName: request?.fileName,
            language: request?.language,
            durationSec: request?.durationSec,
            jobId: jobId || undefined,
          },
          controller.signal,
        )
      } finally {
        if (jobId && activeSpeechJobs.get(jobId) === controller) activeSpeechJobs.delete(jobId)
      }
    },
  )

  ipcMain.handle(
    'speech:tts',
    async (_event, request: SpeechTtsRequest): Promise<SpeechTtsResult> => {
      const jobId = typeof request?.jobId === 'string' ? request.jobId : ''
      const controller = new AbortController()
      if (jobId) {
        const previous = activeSpeechJobs.get(jobId)
        if (previous) previous.abort()
        activeSpeechJobs.set(jobId, controller)
      }
      try {
        return await runSpeechTts(
          {
            providerId: request?.providerId,
            text: request?.text,
            voice: request?.voice,
            language: request?.language,
            jobId: jobId || undefined,
          },
          controller.signal,
        )
      } finally {
        if (jobId && activeSpeechJobs.get(jobId) === controller) activeSpeechJobs.delete(jobId)
      }
    },
  )

  ipcMain.handle('speech:cancel', async (_event, jobId: string) => {
    if (typeof jobId !== 'string' || !jobId) return false
    const controller = activeSpeechJobs.get(jobId)
    if (!controller) return false
    controller.abort()
    return true
  })
}
