// R2-C2：语音服务（ASR/TTS）共享接口类型（渲染进程/主进程；密钥不进入 renderer）
export type SpeechProviderKind = 'mock' | 'openai-compatible' | 'tencent-cloud' | 'aliyun-dashscope'

export interface SpeechProviderCapabilities {
  asr: boolean
  tts: boolean
  asyncAsr?: boolean
  dynamicVoices?: boolean
  maxAsrDurationSec?: number
  maxTtsChars?: number
  notes?: string
}

export interface SpeechVoiceInfo {
  id: string
  name: string
  language?: string
  gender?: string
  description?: string
}

export interface SpeechVoiceListResult {
  ok: boolean
  voices: SpeechVoiceInfo[]
  dynamic: boolean
  message?: string
  error?: string
}

export interface SpeechProviderPublic {
  id: string
  name: string
  kind: SpeechProviderKind
  baseUrl: string
  region: string
  workspaceId: string
  model: string
  ttsModel: string
  voice: string
  language: string
  timeoutMs: number
  enabled: boolean
  defaultAsr: boolean
  defaultTts: boolean
  /** 腾讯云等支持异步长音频任务时，优先走 CreateRecTask/轮询而非同步分块 */
  preferAsync: boolean
  hasApiKey: boolean
  apiKeyMasked: string
  hasSecretKey: boolean
  secretKeyMasked: string
  secretIdMasked: string
  /** safeStorage：系统加密存储；fallback：系统加密不可用时本地 base64（UI 明示降级） */
  secretStorage: 'safeStorage' | 'fallback' | 'none'
  capabilities: SpeechProviderCapabilities
  createdAt: number
  updatedAt: number
}

export interface SpeechProviderInput {
  id?: string
  name?: string
  kind?: SpeechProviderKind
  baseUrl?: string
  region?: string
  workspaceId?: string
  model?: string
  ttsModel?: string
  voice?: string
  language?: string
  timeoutMs?: number
  enabled?: boolean
  defaultAsr?: boolean
  defaultTts?: boolean
  preferAsync?: boolean
  /** API Key（OpenAI 兼容/阿里云 DashScope）；腾讯云用于 SecretId */
  apiKey?: string
  /** 腾讯云 SecretKey（safeStorage 加密） */
  secretKey?: string
  clearApiKey?: boolean
  clearSecretKey?: boolean
}

export interface SpeechProviderTestResult {
  ok: boolean
  message: string
  latencyMs?: number
  capabilities?: SpeechProviderCapabilities
}

export interface SpeechAsrRequest {
  providerId?: string
  wav: ArrayBuffer
  fileName?: string
  language?: string
  durationSec?: number
  jobId?: string
}

export interface SpeechTranscriptionSegment {
  startSec: number
  endSec: number
  text: string
  confidence?: number
  speaker?: string
}

export type SpeechAsrResult =
  | {
      ok: true
      text: string
      segments: SpeechTranscriptionSegment[]
      providerId: string
      providerName: string
      elapsedMs: number
    }
  | { ok: false; error: string }

export interface SpeechTtsRequest {
  providerId?: string
  text: string
  voice?: string
  language?: string
  jobId?: string
}

export type SpeechTtsResult =
  | {
      ok: true
      wav: ArrayBuffer
      sampleRate: number
      channels: number
      durationSec: number
      providerId: string
      providerName: string
      elapsedMs: number
    }
  | { ok: false; error: string }
