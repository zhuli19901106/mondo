// R2-C2：语音服务（ASR/TTS）配置存储；密钥使用 safeStorage 加密，不可用时明确降级 base64
import { safeStorage } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type {
  SpeechProviderCapabilities,
  SpeechProviderInput,
  SpeechProviderKind,
  SpeechProviderPublic,
} from '../../src/api/speechApi'
import { mondoHomeDir } from './userStore'

export interface StoredSpeechProvider {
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
  preferAsync: boolean
  apiKeyEnc: string
  secretKeyEnc: string
  createdAt: number
  updatedAt: number
}

interface StoredSpeechFile {
  version: 1
  providers: StoredSpeechProvider[]
}

const MAX_PROVIDERS = 16

export function speechConfigFile(): string {
  return join(mondoHomeDir(), 'speech.json')
}

export function capabilitiesForKind(kind: SpeechProviderKind): SpeechProviderCapabilities {
  if (kind === 'mock') {
    return {
      asr: true,
      tts: true,
      maxAsrDurationSec: 600,
      maxTtsChars: 5000,
      notes: '离线模拟：不识别真实语音；TTS 生成提示音，用于流程验证',
    }
  }
  if (kind === 'tencent-cloud') {
    return {
      asr: true,
      tts: true,
      asyncAsr: true,
      maxAsrDurationSec: 60,
      maxTtsChars: 150,
      notes: '腾讯云一句话识别 TextToVoice 基础接口：SecretId/SecretKey（TC3-HMAC-SHA256 主进程签名）；支持长音频可选异步任务',
    }
  }
  if (kind === 'aliyun-dashscope') {
    return {
      asr: true,
      tts: true,
      maxAsrDurationSec: 300,
      maxTtsChars: 600,
      notes: '阿里云百炼/千问 DashScope：API Key Bearer + 可选 WorkspaceId；模型可自填当前可用版本',
    }
  }
  return {
    asr: true,
    tts: true,
    dynamicVoices: true,
    maxAsrDurationSec: 300,
    maxTtsChars: 5000,
    notes: 'OpenAI 兼容音频接口：/audio/transcriptions 与 /audio/speech（可指向本地网关/Whisper）；可选 /audio/voices',
  }
}

function maskKey(value: string): string {
  if (!value) return ''
  if (value.length <= 6) return '****'
  return `${value.slice(0, 3)}****${value.slice(-3)}`
}

function encodeKey(value: string): { encoded: string; storage: 'safeStorage' | 'fallback' } {
  if (!value) return { encoded: '', storage: 'none' as never }
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return {
        encoded: `enc:${safeStorage.encryptString(value).toString('base64')}`,
        storage: 'safeStorage',
      }
    }
  } catch {
    // fall through to explicit fallback
  }
  return { encoded: `plain:${Buffer.from(value, 'utf8').toString('base64')}`, storage: 'fallback' }
}

export function decodeProviderKey(encoded: string): string {
  if (!encoded) return ''
  try {
    if (encoded.startsWith('enc:')) {
      return safeStorage.decryptString(Buffer.from(encoded.slice(4), 'base64'))
    }
    if (encoded.startsWith('plain:')) {
      return Buffer.from(encoded.slice(6), 'base64').toString('utf8')
    }
  } catch {
    return ''
  }
  return ''
}

function storageKind(encoded: string): 'safeStorage' | 'fallback' | 'none' {
  if (encoded.startsWith('enc:')) return 'safeStorage'
  if (encoded.startsWith('plain:')) return 'fallback'
  return 'none'
}

function defaultMockProvider(now = Date.now()): StoredSpeechProvider {
  return {
    id: 'speech_mock',
    name: '本地模拟（离线）',
    kind: 'mock',
    baseUrl: '',
    region: '',
    workspaceId: '',
    model: 'mock-asr',
    ttsModel: 'mock-tts',
    voice: 'mock-tone',
    language: 'zh-CN',
    timeoutMs: 60000,
    enabled: true,
    defaultAsr: true,
    defaultTts: true,
    preferAsync: false,
    apiKeyEnc: '',
    secretKeyEnc: '',
    createdAt: now,
    updatedAt: now,
  }
}

function sanitizeProvider(raw: unknown, index = 0): StoredSpeechProvider | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id =
    typeof r['id'] === 'string' && r['id'].trim()
      ? r['id'].trim().slice(0, 80)
      : `speech_${index + 1}`
  const kind: SpeechProviderKind =
    r['kind'] === 'openai-compatible' ||
    r['kind'] === 'tencent-cloud' ||
    r['kind'] === 'aliyun-dashscope' ||
    r['kind'] === 'mock'
      ? r['kind']
      : 'mock'
  const name =
    typeof r['name'] === 'string' && r['name'].trim()
      ? r['name'].trim().slice(0, 80)
      : kind === 'mock'
        ? '本地模拟（离线）'
        : kind === 'tencent-cloud'
          ? '腾讯云语音'
          : kind === 'aliyun-dashscope'
            ? '阿里云百炼语音'
            : 'OpenAI 兼容语音服务'
  const text = (value: unknown, max: number, fallback = ''): string =>
    typeof value === 'string' ? value.trim().slice(0, max) : fallback
  const timeoutRaw = typeof r['timeoutMs'] === 'number' ? r['timeoutMs'] : 60000
  const now = Date.now()
  return {
    id,
    name,
    kind,
    baseUrl: text(r['baseUrl'], 500),
    region: text(r['region'], 80),
    workspaceId: text(r['workspaceId'], 160),
    model: text(
      r['model'],
      120,
      kind === 'mock'
        ? 'mock-asr'
        : kind === 'tencent-cloud'
          ? '16k_zh'
          : kind === 'aliyun-dashscope'
            ? 'qwen3-asr-flash'
            : 'whisper-1',
    ),
    ttsModel: text(
      r['ttsModel'],
      120,
      kind === 'mock'
        ? 'mock-tts'
        : kind === 'tencent-cloud'
          ? 'tts-basic'
          : kind === 'aliyun-dashscope'
            ? 'qwen-tts'
            : 'tts-1',
    ),
    voice: text(
      r['voice'],
      80,
      kind === 'mock'
        ? 'mock-tone'
        : kind === 'tencent-cloud'
          ? '101001'
          : kind === 'aliyun-dashscope'
            ? 'Cherry'
            : 'alloy',
    ),
    language: text(r['language'], 32, 'zh-CN'),
    timeoutMs: Math.round(Math.max(1000, Math.min(300000, timeoutRaw))),
    enabled: r['enabled'] !== false,
    defaultAsr: r['defaultAsr'] === true,
    defaultTts: r['defaultTts'] === true,
    preferAsync: r['preferAsync'] === true,
    apiKeyEnc: typeof r['apiKeyEnc'] === 'string' ? r['apiKeyEnc'] : '',
    secretKeyEnc: typeof r['secretKeyEnc'] === 'string' ? r['secretKeyEnc'] : '',
    createdAt: typeof r['createdAt'] === 'number' ? r['createdAt'] : now,
    updatedAt: typeof r['updatedAt'] === 'number' ? r['updatedAt'] : now,
  }
}

function normalizeFile(raw: unknown): StoredSpeechFile {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const list = Array.isArray(r['providers']) ? r['providers'] : []
  if (list.length === 0) return { version: 1, providers: [defaultMockProvider()] }
  const providers: StoredSpeechProvider[] = []
  const seen = new Set<string>()
  list.forEach((item, index) => {
    const provider = sanitizeProvider(item, index)
    if (!provider || seen.has(provider.id)) return
    seen.add(provider.id)
    providers.push(provider)
    if (providers.length >= MAX_PROVIDERS) return
  })
  if (providers.length === 0) return { version: 1, providers: [defaultMockProvider()] }
  const enabledAsr = providers.find((item) => item.enabled && capabilitiesForKind(item.kind).asr)
  const enabledTts = providers.find((item) => item.enabled && capabilitiesForKind(item.kind).tts)
  if (enabledAsr && !providers.some((item) => item.enabled && item.defaultAsr)) {
    enabledAsr.defaultAsr = true
  }
  if (enabledTts && !providers.some((item) => item.enabled && item.defaultTts)) {
    enabledTts.defaultTts = true
  }
  for (const provider of providers) {
    if (!provider.enabled) {
      provider.defaultAsr = false
      provider.defaultTts = false
    }
  }
  return { version: 1, providers }
}

let cache: StoredSpeechFile | null = null
let loadPromise: Promise<StoredSpeechFile> | null = null
let writeChain: Promise<unknown> = Promise.resolve()

export function _resetSpeechStoreForTests(): void {
  cache = null
  loadPromise = null
  writeChain = Promise.resolve()
}

async function readFile(): Promise<StoredSpeechFile> {
  try {
    const raw = await fs.readFile(speechConfigFile(), 'utf8')
    const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
    return normalizeFile(JSON.parse(text))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return normalizeFile({})
    console.warn('[mondo] 读取 speech.json 失败，使用默认语音服务配置:', err)
    return normalizeFile({})
  }
}

async function writeFile(data: StoredSpeechFile): Promise<void> {
  await fs.mkdir(mondoHomeDir(), { recursive: true })
  const file = speechConfigFile()
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, file)
}

async function getStoredFile(): Promise<StoredSpeechFile> {
  if (cache) return cache
  if (!loadPromise) {
    loadPromise = readFile().then((data) => {
      cache = data
      return data
    })
  }
  return loadPromise
}

function updateStoredFile(
  mutator: (data: StoredSpeechFile) => StoredSpeechFile,
): Promise<StoredSpeechFile> {
  const run = async (): Promise<StoredSpeechFile> => {
    const current = await getStoredFile()
    const next = normalizeFile(mutator(structuredClone(current)))
    cache = next
    try {
      await writeFile(next)
    } catch (err) {
      console.error('[mondo] 写入 speech.json 失败:', err)
    }
    return next
  }
  const result = writeChain.then(run, run)
  writeChain = result.catch((err) => {
    console.warn('[mondo] 语音服务配置写入队列失败:', err)
    return undefined
  })
  return result
}

export function toPublicProvider(provider: StoredSpeechProvider): SpeechProviderPublic {
  const key = decodeProviderKey(provider.apiKeyEnc)
  const secretKey = decodeProviderKey(provider.secretKeyEnc)
  const storageOf = (a: string, b: string): 'safeStorage' | 'fallback' | 'none' => {
    const first = storageKind(a)
    const second = storageKind(b)
    if (first === 'fallback' || second === 'fallback') return 'fallback'
    if (first === 'safeStorage' || second === 'safeStorage') return 'safeStorage'
    return 'none'
  }
  return {
    id: provider.id,
    name: provider.name,
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    region: provider.region,
    workspaceId: provider.workspaceId,
    model: provider.model,
    ttsModel: provider.ttsModel,
    voice: provider.voice,
    language: provider.language,
    timeoutMs: provider.timeoutMs,
    enabled: provider.enabled,
    defaultAsr: provider.defaultAsr,
    defaultTts: provider.defaultTts,
    preferAsync: provider.preferAsync,
    hasApiKey: Boolean(key),
    apiKeyMasked: maskKey(key),
    hasSecretKey: Boolean(secretKey),
    secretKeyMasked: maskKey(secretKey),
    secretIdMasked: provider.kind === 'tencent-cloud' ? maskKey(key) : '',
    secretStorage: storageOf(provider.apiKeyEnc, provider.secretKeyEnc),
    capabilities: capabilitiesForKind(provider.kind),
    createdAt: provider.createdAt,
    updatedAt: provider.updatedAt,
  }
}

export async function listSpeechProviders(): Promise<SpeechProviderPublic[]> {
  const data = await getStoredFile()
  return data.providers.map(toPublicProvider)
}

export async function getSpeechProviderWithKey(
  id: string,
): Promise<{ provider: StoredSpeechProvider; apiKey: string; secretKey: string } | null> {
  const data = await getStoredFile()
  const provider = data.providers.find((item) => item.id === id)
  if (!provider) return null
  return {
    provider,
    apiKey: decodeProviderKey(provider.apiKeyEnc),
    secretKey: decodeProviderKey(provider.secretKeyEnc),
  }
}

export async function getDefaultSpeechProvider(
  capability: 'asr' | 'tts',
  explicitId?: string,
): Promise<{ provider: StoredSpeechProvider; apiKey: string; secretKey: string } | null> {
  const data = await getStoredFile()
  const eligible = data.providers.filter(
    (item) => item.enabled && capabilitiesForKind(item.kind)[capability],
  )
  const selected = explicitId
    ? eligible.find((item) => item.id === explicitId)
    : capability === 'asr'
      ? eligible.find((item) => item.defaultAsr) ?? eligible[0]
      : eligible.find((item) => item.defaultTts) ?? eligible[0]
  if (!selected) return null
  return {
    provider: selected,
    apiKey: decodeProviderKey(selected.apiKeyEnc),
    secretKey: decodeProviderKey(selected.secretKeyEnc),
  }
}

export async function saveSpeechProvider(
  input: SpeechProviderInput,
): Promise<SpeechProviderPublic> {
  const now = Date.now()
  let savedId = ''
  await updateStoredFile((data) => {
    const existingIndex = input.id
      ? data.providers.findIndex((item) => item.id === input.id)
      : -1
    const existing = existingIndex >= 0 ? data.providers[existingIndex]! : null
    const id =
      existing?.id ??
      (input.id?.trim()
        ? input.id.trim().slice(0, 80)
        : `speech_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`)
    if (!existing && data.providers.length >= MAX_PROVIDERS) {
      throw new Error(`最多保存 ${MAX_PROVIDERS} 个语音服务配置`)
    }
    const kind: SpeechProviderKind =
      input.kind === 'openai-compatible' ||
      input.kind === 'tencent-cloud' ||
      input.kind === 'aliyun-dashscope' ||
      input.kind === 'mock'
        ? input.kind
        : existing?.kind ?? 'openai-compatible'
    const base: StoredSpeechProvider =
      existing ?? {
        id,
        name:
          kind === 'mock'
            ? '本地模拟（离线）'
            : kind === 'tencent-cloud'
              ? '腾讯云语音'
              : kind === 'aliyun-dashscope'
                ? '阿里云百炼语音'
                : 'OpenAI 兼容语音服务',
        kind,
        baseUrl: '',
        region: '',
        workspaceId: '',
        model:
          kind === 'mock'
            ? 'mock-asr'
            : kind === 'tencent-cloud'
              ? '16k_zh'
              : kind === 'aliyun-dashscope'
                ? 'qwen3-asr-flash'
                : 'whisper-1',
        ttsModel:
          kind === 'mock'
            ? 'mock-tts'
            : kind === 'tencent-cloud'
              ? 'tts-basic'
              : kind === 'aliyun-dashscope'
                ? 'qwen-tts'
                : 'tts-1',
        voice:
          kind === 'mock'
            ? 'mock-tone'
            : kind === 'tencent-cloud'
              ? '101001'
              : kind === 'aliyun-dashscope'
                ? 'Cherry'
                : 'alloy',
        language: 'zh-CN',
        timeoutMs: 60000,
        enabled: true,
        defaultAsr: false,
        defaultTts: false,
        preferAsync: false,
        apiKeyEnc: '',
        secretKeyEnc: '',
        createdAt: now,
        updatedAt: now,
      }
    const next: StoredSpeechProvider = {
      ...base,
      kind,
      name:
        typeof input.name === 'string' && input.name.trim()
          ? input.name.trim().slice(0, 80)
          : base.name,
      baseUrl:
        typeof input.baseUrl === 'string' ? input.baseUrl.trim().replace(/\/+$/, '').slice(0, 500) : base.baseUrl,
      region:
        typeof input.region === 'string' ? input.region.trim().slice(0, 80) : base.region,
      workspaceId:
        typeof input.workspaceId === 'string'
          ? input.workspaceId.trim().slice(0, 160)
          : base.workspaceId,
      model:
        typeof input.model === 'string' && input.model.trim()
          ? input.model.trim().slice(0, 120)
          : base.model,
      ttsModel:
        typeof input.ttsModel === 'string' && input.ttsModel.trim()
          ? input.ttsModel.trim().slice(0, 120)
          : base.ttsModel,
      voice:
        typeof input.voice === 'string' && input.voice.trim()
          ? input.voice.trim().slice(0, 80)
          : base.voice,
      language:
        typeof input.language === 'string' && input.language.trim()
          ? input.language.trim().slice(0, 32)
          : base.language,
      timeoutMs:
        typeof input.timeoutMs === 'number' && Number.isFinite(input.timeoutMs)
          ? Math.round(Math.max(1000, Math.min(300000, input.timeoutMs)))
          : base.timeoutMs,
      enabled: typeof input.enabled === 'boolean' ? input.enabled : base.enabled,
      defaultAsr: typeof input.defaultAsr === 'boolean' ? input.defaultAsr : base.defaultAsr,
      defaultTts: typeof input.defaultTts === 'boolean' ? input.defaultTts : base.defaultTts,
      preferAsync:
        typeof input.preferAsync === 'boolean' ? input.preferAsync : base.preferAsync,
      updatedAt: now,
    }
    if (input.clearApiKey === true) next.apiKeyEnc = ''
    else if (typeof input.apiKey === 'string' && input.apiKey.trim()) {
      next.apiKeyEnc = encodeKey(input.apiKey.trim()).encoded
    }
    if (input.clearSecretKey === true) next.secretKeyEnc = ''
    else if (typeof input.secretKey === 'string' && input.secretKey.trim()) {
      next.secretKeyEnc = encodeKey(input.secretKey.trim()).encoded
    }
    const capabilities = capabilitiesForKind(next.kind)
    if (!next.enabled) {
      next.defaultAsr = false
      next.defaultTts = false
    }
    if (next.defaultAsr && !capabilities.asr) next.defaultAsr = false
    if (next.defaultTts && !capabilities.tts) next.defaultTts = false
    if (next.defaultAsr) {
      for (const item of data.providers) item.defaultAsr = false
    }
    if (next.defaultTts) {
      for (const item of data.providers) item.defaultTts = false
    }
    if (existingIndex >= 0) data.providers[existingIndex] = next
    else data.providers.push(next)
    if (!data.providers.some((item) => item.enabled)) next.enabled = true
    if (!data.providers.some((item) => item.enabled && item.defaultAsr)) {
      const fallback = data.providers.find((item) => item.enabled && capabilitiesForKind(item.kind).asr)
      if (fallback) fallback.defaultAsr = true
    }
    if (!data.providers.some((item) => item.enabled && item.defaultTts)) {
      const fallback = data.providers.find((item) => item.enabled && capabilitiesForKind(item.kind).tts)
      if (fallback) fallback.defaultTts = true
    }
    savedId = id
    return data
  })
  const data = await getStoredFile()
  const saved = data.providers.find((item) => item.id === savedId) ?? data.providers[0]!
  return toPublicProvider(saved)
}

export async function deleteSpeechProvider(id: string): Promise<SpeechProviderPublic[]> {
  await updateStoredFile((data) => {
    const next = data.providers.filter((item) => item.id !== id)
    return { version: 1, providers: next }
  })
  return listSpeechProviders()
}
