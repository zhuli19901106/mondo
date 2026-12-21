// 本地 AI 助手配置：接口地址 / 模型 / 温度 / 密钥。
// 密钥优先用 Electron safeStorage 加密后写入 ~/.mondo/ai.json，不落明文。

import { safeStorage } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { AiConfigPatch, AiPublicConfig } from '../../src/api/mondoApi'
import { mondoHomeDir } from './userStore'

interface StoredAiConfig {
  version: 1
  baseUrl: string
  model: string
  temperature: number
  maxTokens: number
  systemPrompt: string
  stream: boolean
  apiKey: string
}

const DEFAULT_CONFIG: StoredAiConfig = {
  version: 1,
  baseUrl: '',
  model: '',
  temperature: 0.4,
  maxTokens: 2048,
  systemPrompt: '',
  stream: true,
  apiKey: '',
}

let cache: StoredAiConfig | null = null
let writeChain: Promise<unknown> = Promise.resolve()

export function aiConfigFile(): string {
  return join(mondoHomeDir(), 'ai.json')
}

function sanitize(raw: unknown): StoredAiConfig {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const number = (v: unknown, fallback: number, min: number, max: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback
  return {
    version: 1,
    baseUrl: typeof r['baseUrl'] === 'string' ? r['baseUrl'] : '',
    model: typeof r['model'] === 'string' ? r['model'] : '',
    temperature: number(r['temperature'], DEFAULT_CONFIG.temperature, 0, 2),
    maxTokens: Math.round(number(r['maxTokens'], DEFAULT_CONFIG.maxTokens, 1, 128000)),
    systemPrompt: typeof r['systemPrompt'] === 'string' ? r['systemPrompt'] : '',
    stream: r['stream'] !== false,
    apiKey: typeof r['apiKey'] === 'string' ? r['apiKey'] : '',
  }
}

async function readConfig(): Promise<StoredAiConfig> {
  try {
    const raw = await fs.readFile(aiConfigFile(), 'utf8')
    const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
    return sanitize(JSON.parse(text))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { ...DEFAULT_CONFIG }
    console.warn('[mondo] 读取 ~/.mondo/ai.json 失败，使用默认配置:', err)
    return { ...DEFAULT_CONFIG }
  }
}

async function writeConfig(config: StoredAiConfig): Promise<void> {
  await fs.mkdir(mondoHomeDir(), { recursive: true })
  const file = aiConfigFile()
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(config, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, file)
}

async function getStored(): Promise<StoredAiConfig> {
  if (!cache) cache = await readConfig()
  return cache
}

function updateStored(mutator: (config: StoredAiConfig) => void): Promise<StoredAiConfig> {
  const run = async () => {
    const config = { ...(await getStored()) }
    mutator(config)
    cache = config
    try {
      await writeConfig(config)
    } catch (err) {
      console.error('[mondo] 写入 ~/.mondo/ai.json 失败:', err)
    }
    return cache
  }
  const result = writeChain.then(run, run)
  writeChain = result.catch((err) => {
    console.warn('[mondo] 更新 ai.json 写入队列失败:', err)
    return undefined
  })
  return result
}

function encodeKey(value: string): string {
  if (!value) return ''
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return `enc:${safeStorage.encryptString(value).toString('base64')}`
    }
  } catch {
    // fallthrough
  }
  return `plain:${Buffer.from(value, 'utf8').toString('base64')}`
}

function decodeKey(value: string): string {
  if (!value) return ''
  try {
    if (value.startsWith('enc:')) {
      return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'))
    }
    if (value.startsWith('plain:')) {
      return Buffer.from(value.slice(6), 'base64').toString('utf8')
    }
  } catch {
    // ignore
  }
  return ''
}

function toPublic(config: StoredAiConfig): AiPublicConfig {
  return {
    baseUrl: config.baseUrl,
    model: config.model,
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    systemPrompt: config.systemPrompt,
    stream: config.stream,
    hasApiKey: !!config.apiKey,
  }
}

export async function getAiPublicConfig(): Promise<AiPublicConfig> {
  return toPublic(await getStored())
}

export async function saveAiConfig(patch: AiConfigPatch): Promise<AiPublicConfig> {
  const next = await updateStored((config) => {
    if (typeof patch.baseUrl === 'string') config.baseUrl = patch.baseUrl.trim()
    if (typeof patch.model === 'string') config.model = patch.model.trim()
    if (typeof patch.systemPrompt === 'string') config.systemPrompt = patch.systemPrompt
    if (typeof patch.temperature === 'number') {
      config.temperature = Math.max(0, Math.min(2, patch.temperature))
    }
    if (typeof patch.maxTokens === 'number') {
      config.maxTokens = Math.round(Math.max(1, Math.min(128000, patch.maxTokens)))
    }
    if (typeof patch.stream === 'boolean') config.stream = patch.stream
    if (patch.clearApiKey) config.apiKey = ''
    else if (typeof patch.apiKey === 'string' && patch.apiKey.trim().length > 0) {
      config.apiKey = encodeKey(patch.apiKey.trim())
    }
  })
  return toPublic(next)
}

export async function getAiRuntimeConfig(): Promise<{
  baseUrl: string
  model: string
  temperature: number
  maxTokens: number
  systemPrompt: string
  stream: boolean
  apiKey: string
}> {
  const config = await getStored()
  return {
    baseUrl: config.baseUrl,
    model: config.model,
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    systemPrompt: config.systemPrompt,
    stream: config.stream,
    apiKey: decodeKey(config.apiKey),
  }
}

/** OpenAI 兼容端点归一化。 */
export function aiChatUrl(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '')
  if (!base) return ''
  if (base.endsWith('/chat/completions')) return base
  // v1 / v4 这类版本根路径直接接 /chat/completions（如 Z.AI 的 /api/paas/v4）
  if (/\/v\d+$/i.test(base)) return `${base}/chat/completions`
  return `${base}/v1/chat/completions`
}

/** 模型探测端点：与 chat 端点同源，替换末尾路径。 */
export function aiModelsUrl(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '')
  if (!base) return ''
  if (/\/chat\/completions$/i.test(base)) return base.replace(/\/chat\/completions$/i, '/models')
  if (/\/v\d+$/i.test(base)) return `${base}/models`
  return `${base}/v1/models`
}
