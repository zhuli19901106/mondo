// R2-C2：ASR/TTS 适配器与调用逻辑（主进程；mock 离线 + OpenAI 兼容 + 腾讯云 + 阿里云百炼）
import { createHash, createHmac } from 'node:crypto'
import type {
  SpeechAsrRequest,
  SpeechAsrResult,
  SpeechProviderTestResult,
  SpeechTranscriptionSegment,
  SpeechTtsRequest,
  SpeechTtsResult,
  SpeechVoiceInfo,
  SpeechVoiceListResult,
} from '../../src/api/speechApi'
import {
  capabilitiesForKind,
  getDefaultSpeechProvider,
  getSpeechProviderWithKey,
  type StoredSpeechProvider,
} from './speechStore'

export interface WavInfo {
  sampleRate: number
  channels: number
  bitsPerSample: number
  durationSec: number
  dataSize: number
}

export function parseWavInfo(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 44) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (offset: number): string =>
    String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!)
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null
  let channels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let dataSize = 0
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = tag(offset)
    const size = view.getUint32(offset + 4, true)
    if (id === 'fmt ' && offset + 8 + 16 <= bytes.length) {
      channels = view.getUint16(offset + 10, true)
      sampleRate = view.getUint32(offset + 12, true)
      bitsPerSample = view.getUint16(offset + 22, true)
    } else if (id === 'data') {
      dataSize = Math.min(size, Math.max(0, bytes.length - (offset + 8)))
      break
    }
    offset += 8 + size + (size % 2)
  }
  if (!(sampleRate > 0 && channels > 0 && bitsPerSample > 0)) return null
  const bytesPerSecond = sampleRate * channels * (bitsPerSample / 8)
  const durationSec = bytesPerSecond > 0 ? dataSize / bytesPerSecond : 0
  return { sampleRate, channels, bitsPerSample, durationSec, dataSize }
}

function encodePcm16Wav(samples: Float32Array, sampleRate: number, channels = 1): Uint8Array {
  const dataSize = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  const writeTag = (offset: number, text: string): void => {
    for (let i = 0; i < 4; i += 1) bytes[offset + i] = text.charCodeAt(i)
  }
  writeTag(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeTag(8, 'WAVE')
  writeTag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  writeTag(36, 'data')
  view.setUint32(40, dataSize, true)
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i]!))
    view.setInt16(44 + i * 2, Math.round(value * 32767), true)
  }
  return bytes
}

function createMockTone(text: string): { wav: Uint8Array; sampleRate: number; durationSec: number } {
  const sampleRate = 16000
  const durationSec = Math.max(0.6, Math.min(4, 0.5 + text.length * 0.05))
  const length = Math.round(sampleRate * durationSec)
  const samples = new Float32Array(length)
  let phase = 0
  const chars = Array.from(text)
  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate
    const index = Math.min(chars.length - 1, Math.floor((t / durationSec) * chars.length))
    const freq = 220 + ((chars[index]?.codePointAt(0) ?? 65) % 6) * 45
    phase += (2 * Math.PI * freq) / sampleRate
    const envelope = Math.min(1, t * 20) * Math.min(1, (durationSec - t) * 20)
    samples[i] = Math.sin(phase) * 0.22 * envelope
  }
  return { wav: encodePcm16Wav(samples, sampleRate, 1), sampleRate, durationSec }
}

function mockAsr(wav: Uint8Array, durationSec?: number): {
  text: string
  segments: SpeechTranscriptionSegment[]
} {
  const info = parseWavInfo(wav)
  const duration = Math.max(0.2, info?.durationSec || durationSec || 1)
  const count = Math.max(1, Math.min(4, Math.ceil(duration / 3)))
  const span = duration / count
  const segments: SpeechTranscriptionSegment[] = []
  for (let i = 0; i < count; i += 1) {
    segments.push({
      startSec: Math.round(i * span * 100) / 100,
      endSec: Math.round((i + 1) * span * 100) / 100,
      text: `本地模拟转写片段 ${i + 1}（离线占位，不识别真实语音）`,
    })
  }
  return { text: segments.map((segment) => segment.text).join('\n'), segments }
}

function isLocalUrl(baseUrl: string): boolean {
  try {
    const parsed = new URL(baseUrl)
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1'
    )
  } catch {
    return false
  }
}

function defaultBaseUrl(provider: StoredSpeechProvider): string {
  if (provider.baseUrl.trim()) return provider.baseUrl.trim().replace(/\/+$/, '')
  if (provider.kind === 'tencent-cloud') return 'https://asr.tencentcloudapi.com'
  if (provider.kind === 'aliyun-dashscope') return 'https://dashscope.aliyuncs.com'
  return ''
}

function validateProviderBase(
  provider: StoredSpeechProvider,
  apiKey: string,
  secretKey: string,
): void {
  if (provider.kind === 'mock') return
  if (provider.kind === 'tencent-cloud') {
    if (!apiKey.trim() || !secretKey.trim()) {
      throw new Error('腾讯云语音需要配置 SecretId 与 SecretKey')
    }
    if (provider.baseUrl.trim()) {
      if (!/^https?:\/\//i.test(provider.baseUrl)) {
        throw new Error('请先配置有效的接口地址（http:// 或 https://）')
      }
      if (!isLocalUrl(provider.baseUrl) && !/^https:/i.test(provider.baseUrl)) {
        throw new Error('腾讯云接口地址必须使用 https')
      }
    }
    return
  }
  const base = defaultBaseUrl(provider)
  if (!/^https?:\/\//i.test(base)) {
    throw new Error('请先配置有效的接口地址（http:// 或 https://）')
  }
  if (!isLocalUrl(base) && !apiKey.trim()) {
    throw new Error('该语音服务尚未配置 API Key')
  }
}

function redact(message: string, secrets: ReadonlyArray<string>): string {
  let text = message
  for (const secret of secrets) {
    if (secret) text = text.split(secret).join('***')
  }
  return text.slice(0, 400)
}

function mapHttpError(status: number, body: string): string {
  const summary = body.replace(/\s+/g, ' ').trim().slice(0, 200)
  if (status === 401) return '鉴权失败（API Key 无效或无权限）'
  if (status === 403) return '访问被拒绝（权限不足或服务未开通）'
  if (status === 404) return '接口不存在（请检查 Base URL 或模型名）'
  if (status === 413) return '音频文件过大（服务端拒绝）'
  if (status === 429) return '请求过于频繁或额度不足（限流/配额）'
  if (status >= 500) return `语音服务暂时不可用（HTTP ${status}）${summary ? `：${summary}` : ''}`
  return `语音服务返回错误（HTTP ${status}）${summary ? `：${summary}` : ''}`
}

interface FetchContext {
  provider: StoredSpeechProvider
  apiKey: string
  secretKey: string
  signal?: AbortSignal
  secrets: string[]
  label?: string
}

async function fetchWithTimeout(
  ctx: FetchContext,
  url: string,
  init: RequestInit,
): Promise<Response> {
  const { provider, apiKey, signal: externalSignal } = ctx
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, Math.max(1000, Math.min(300000, provider.timeoutMs)))
  const onAbort = (): void => controller.abort()
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort()
    else externalSignal.addEventListener('abort', onAbort, { once: true })
  }
  const headers = new Headers(init.headers ?? {})
  if (apiKey && ctx.label !== 'tencent') headers.set('Authorization', `Bearer ${apiKey}`)
  try {
    const response = await fetch(url, { ...init, headers, signal: controller.signal })
    if (!response.ok) {
      const body = await response.text().catch((err) => {
        console.warn('[mondo] 读取语音服务错误响应失败:', err)
        return ''
      })
      throw new Error(mapHttpError(response.status, body))
    }
    return response
  } catch (err) {
    if (timedOut) throw new Error(`请求超时（${Math.round(provider.timeoutMs / 1000)}s）`)
    if (externalSignal?.aborted) {
      const abortError = new Error('操作已取消')
      abortError.name = 'AbortError'
      throw abortError
    }
    const message = err instanceof Error ? redact(err.message, ctx.secrets) : String(err)
    if (
      message.startsWith('语音服务') ||
      message.startsWith('请求超时') ||
      message.startsWith('鉴权失败') ||
      message.startsWith('访问被拒绝') ||
      message.startsWith('接口不存在') ||
      message.startsWith('音频文件过大') ||
      message.startsWith('请求过于频繁') ||
      message === '操作已取消' ||
      message.startsWith('腾讯云')
    ) {
      throw new Error(message)
    }
    throw new Error(`网络请求失败：${message}`)
  } finally {
    clearTimeout(timer)
    externalSignal?.removeEventListener('abort', onAbort)
  }
}

function fallbackSegment(text: string, wav: Uint8Array): SpeechTranscriptionSegment {
  const info = parseWavInfo(wav)
  const duration = info?.durationSec ?? 0
  return {
    startSec: 0,
    endSec: Math.max(0.1, Math.round(duration * 1000) / 1000),
    text,
  }
}

function normalizeSegments(
  raw: unknown,
  text: string,
  wav: Uint8Array,
): SpeechTranscriptionSegment[] {
  const segments: SpeechTranscriptionSegment[] = []
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const seg = item as Record<string, unknown>
      const segText = typeof seg['text'] === 'string' ? seg['text'].trim() : ''
      const start = typeof seg['startSec'] === 'number' ? seg['startSec'] : Number(seg['start'])
      const end = typeof seg['endSec'] === 'number' ? seg['endSec'] : Number(seg['end'])
      if (!segText || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
      const segment: SpeechTranscriptionSegment = {
        startSec: Math.max(0, Math.round(start * 1000) / 1000),
        endSec: Math.max(0, Math.round(end * 1000) / 1000),
        text: segText,
      }
      if (typeof seg['confidence'] === 'number' && Number.isFinite(seg['confidence'])) {
        segment.confidence = Math.max(0, Math.min(1, seg['confidence']))
      }
      if (typeof seg['speaker'] === 'string' && seg['speaker'].trim()) {
        segment.speaker = seg['speaker'].trim().slice(0, 80)
      }
      segments.push(segment)
    }
  }
  if (segments.length === 0) segments.push(fallbackSegment(text, wav))
  return segments.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
}

async function openaiAsr(
  ctx: FetchContext,
  wav: Uint8Array,
  request: { fileName?: string; language?: string },
): Promise<{ text: string; segments: SpeechTranscriptionSegment[] }> {
  const { provider } = ctx
  validateProviderBase(provider, ctx.apiKey, ctx.secretKey)
  if (!provider.model.trim()) throw new Error('请先配置 ASR 模型名')
  const form = new FormData()
  const filename = request.fileName?.trim() || 'audio.wav'
  form.append('file', new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), filename)
  form.append('model', provider.model.trim())
  const language = request.language?.trim() || provider.language.trim()
  if (language) form.append('language', language)
  form.append('response_format', 'verbose_json')
  const url = `${defaultBaseUrl(provider)}/audio/transcriptions`
  const response = await fetchWithTimeout(ctx, url, { method: 'POST', body: form })
  const payload = (await response.json().catch((err) => {
    console.warn('[mondo] 解析语音服务响应 JSON 失败:', err)
    return null
  })) as Record<string, unknown> | null
  if (!payload) throw new Error('语音识别返回不是有效 JSON')
  const text = typeof payload['text'] === 'string' ? payload['text'].trim() : ''
  if (!text) throw new Error('语音识别返回了空文本')
  const segments = normalizeSegments(payload['segments'], text, wav)
  return { text, segments }
}

async function openaiTts(
  ctx: FetchContext,
  request: { text: string; voice?: string; language?: string },
): Promise<{ wav: Uint8Array; sampleRate: number; channels: number; durationSec: number }> {
  const { provider } = ctx
  validateProviderBase(provider, ctx.apiKey, ctx.secretKey)
  if (!provider.ttsModel.trim()) throw new Error('请先配置 TTS 模型名')
  const url = `${defaultBaseUrl(provider)}/audio/speech`
  const body = JSON.stringify({
    model: provider.ttsModel.trim(),
    input: request.text,
    voice: request.voice?.trim() || provider.voice.trim() || 'alloy',
    response_format: 'wav',
  })
  const response = await fetchWithTimeout(ctx, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  })
  const bytes = new Uint8Array(await response.arrayBuffer())
  const info = parseWavInfo(bytes)
  if (!info) throw new Error('TTS 返回的音频不是有效 WAV（请检查服务/模型是否支持 wav 输出）')
  return {
    wav: bytes,
    sampleRate: info.sampleRate,
    channels: info.channels,
    durationSec: info.durationSec,
  }
}

function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest()
}

async function tencentRequest(
  ctx: FetchContext,
  service: 'asr' | 'tts',
  region: string,
  action: string,
  version: string,
  payload: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { provider, apiKey, secretKey } = ctx
  validateProviderBase(provider, apiKey, secretKey)
  const baseUrl = provider.baseUrl.trim()
    ? provider.baseUrl.trim().replace(/\/+$/, '')
    : `https://${service}.tencentcloudapi.com`
  const url = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  const host = new URL(url).host
  const body = JSON.stringify(payload)
  const timestamp = Math.floor(Date.now() / 1000)
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10)
  const contentType = 'application/json; charset=utf-8'
  const signedHeaders = 'content-type;host'
  const canonicalRequest = [
    'POST',
    '/',
    '',
    `content-type:${contentType}`,
    `host:${host}`,
    '',
    signedHeaders,
    sha256Hex(body),
  ].join('\n')
  const credentialScope = `${date}/${service}/tc3_request`
  const stringToSign = [
    'TC3-HMAC-SHA256',
    String(timestamp),
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n')
  const secretDate = hmacSha256(`TC3${secretKey}`, date)
  const secretService = hmacSha256(secretDate, service)
  const secretSigning = hmacSha256(secretService, 'tc3_request')
  const signature = createHmac('sha256', secretSigning).update(stringToSign).digest('hex')
  const authorization =
    `TC3-HMAC-SHA256 Credential=${apiKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`
  const headers: Record<string, string> = {
    Authorization: authorization,
    'Content-Type': contentType,
    'X-TC-Action': action,
    'X-TC-Version': version,
    'X-TC-Timestamp': String(timestamp),
  }
  if (region) headers['X-TC-Region'] = region
  const response = await fetchWithTimeout({ ...ctx, label: 'tencent' }, url, {
    method: 'POST',
    headers,
    body,
  })
  const parsed = (await response.json().catch((err) => {
    console.warn('[mondo] 解析语音服务响应 JSON 失败:', err)
    return null
  })) as Record<string, unknown> | null
  if (!parsed) throw new Error('腾讯云语音返回不是有效 JSON')
  const res = parsed['Response'] as Record<string, unknown> | undefined
  if (!res) throw new Error('腾讯云语音返回缺少 Response')
  const error = res['Error'] as Record<string, unknown> | undefined
  if (error) {
    const code = typeof error['Code'] === 'string' ? error['Code'] : 'Unknown'
    const message = typeof error['Message'] === 'string' ? error['Message'] : ''
    throw new Error(
      redact(`腾讯云语音错误（${code}）${message ? `：${message}` : ''}`, ctx.secrets),
    )
  }
  return res
}

function parseTencentRecognitionPayload(
  payload: Record<string, unknown>,
  wav: Uint8Array,
): { text: string; segments: SpeechTranscriptionSegment[] } {
  const rawText = typeof payload['Result'] === 'string' ? payload['Result'] : ''
  let text = rawText.trim()
  let words: unknown = payload['Words']
  let resultDetail: unknown = payload['ResultDetail']
  if (rawText.trim().startsWith('{')) {
    try {
      const nested = JSON.parse(rawText) as Record<string, unknown>
      if (typeof nested['result'] === 'string') text = nested['result'].trim()
      if (Array.isArray(nested['words'])) words = nested['words']
      if (Array.isArray(nested['resultDetail'])) resultDetail = nested['resultDetail']
    } catch {
      // 结果普通字符串即可
    }
  }
  const segments: SpeechTranscriptionSegment[] = []
  if (Array.isArray(resultDetail)) {
    for (const item of resultDetail) {
      if (!item || typeof item !== 'object') continue
      const sent = item as Record<string, unknown>
      const sentText =
        typeof sent['FinalSentence'] === 'string'
          ? sent['FinalSentence'].trim()
          : typeof sent['finalSentence'] === 'string'
            ? sent['finalSentence'].trim()
            : typeof sent['sentence'] === 'string'
              ? sent['sentence'].trim()
              : ''
      if (!sentText) continue
      const startRaw = sent['StartTime'] ?? sent['start_time'] ?? sent['start']
      const endRaw = sent['EndTime'] ?? sent['end_time'] ?? sent['end']
      const startMs = Number(startRaw)
      const endMs = Number(endRaw)
      const useMs =
        sent['StartTime'] !== undefined ||
        sent['EndTime'] !== undefined ||
        sent['start_time'] !== undefined ||
        sent['end_time'] !== undefined
      const startSec = Number.isFinite(startMs) ? Math.max(0, startMs / (useMs ? 1000 : 1)) : 0
      const endSec =
        Number.isFinite(endMs) && endMs > 0
          ? Math.max(startSec + 0.05, endMs / (useMs ? 1000 : 1))
          : parseWavInfo(wav)?.durationSec ?? startSec + 1
      segments.push({ startSec, endSec, text: sentText })
    }
  }
  if (segments.length === 0 && Array.isArray(words)) {
    const info = parseWavInfo(wav)
    for (const item of words) {
      if (!item || typeof item !== 'object') continue
      const w = item as Record<string, unknown>
      const wordText =
        typeof w['Word'] === 'string'
          ? w['Word']
          : typeof w['text'] === 'string'
            ? w['text']
            : ''
      const offsetRaw = w['Offset'] ?? w['OffsetMs'] ?? w['start']
      const durRaw = w['Duration'] ?? w['DurationMs'] ?? 0
      const offset = Number(offsetRaw)
      const duration = Number(durRaw)
      if (!wordText) continue
      const useMs =
        w['Offset'] !== undefined || w['Duration'] !== undefined || offset > 60 || duration > 60
      const startSec = Number.isFinite(offset) ? Math.max(0, offset / (useMs ? 1000 : 1)) : 0
      const endSec = Math.max(
        startSec + 0.01,
        Number.isFinite(duration) && duration > 0
          ? startSec + duration / (useMs ? 1000 : 1)
          : info?.durationSec ?? startSec + 0.5,
      )
      segments.push({ startSec, endSec, text: wordText })
    }
  }
  if (segments.length === 0) {
    const info = parseWavInfo(wav)
    const duration = info?.durationSec ?? 1
    const lines = text
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
    const span = duration / Math.max(1, lines.length)
    lines.forEach((line, index) => {
      segments.push({
        startSec: Math.round(index * span * 1000) / 1000,
        endSec: Math.round((index + 1) * span * 1000) / 1000,
        text: line,
      })
    })
  }
  if (!text && segments.length > 0) text = segments.map((seg) => seg.text).join('\n')
  return {
    text,
    segments: normalizeSegments(segments, text, wav),
  }
}

async function tencentAsr(
  ctx: FetchContext,
  wav: Uint8Array,
  request: { language?: string },
): Promise<{ text: string; segments: SpeechTranscriptionSegment[] }> {
  const { provider } = ctx
  const region = provider.region.trim() || 'ap-guangzhou'
  const engine = provider.model.trim() || '16k_zh'
  const res = await tencentRequest(ctx, 'asr', region, 'SentenceRecognition', '2019-06-14', {
    EngSerViceType: engine,
    SourceType: 1,
    VoiceFormat: 'wav',
    Data: Buffer.from(wav).toString('base64'),
    DataLen: wav.byteLength,
    ProjectId: 0,
    SubServiceType: 2,
    WordInfo: 1,
    ...(request.language?.trim() ? { Lang: request.language.trim() } : {}),
  })
  const result = parseTencentRecognitionPayload(res, wav)
  if (!result.text) throw new Error('腾讯云语音识别返回了空文本')
  return result
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('操作已取消'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, Math.max(1, ms))
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('操作已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

async function tencentAsyncAsr(
  ctx: FetchContext,
  wav: Uint8Array,
  request: { language?: string },
): Promise<{ text: string; segments: SpeechTranscriptionSegment[] }> {
  const { provider } = ctx
  const region = provider.region.trim() || 'ap-guangzhou'
  const engine = provider.model.trim() || '16k_zh'
  const created = await tencentRequest(ctx, 'asr', region, 'CreateRecTask', '2019-06-14', {
    EngineModelType: engine,
    ChannelNum: 1,
    ResTextFormat: 2,
    SourceType: 1,
    Data: Buffer.from(wav).toString('base64'),
    DataLen: wav.byteLength,
    ...(request.language?.trim() ? { Lang: request.language.trim() } : {}),
  })
  const createdData = (created['Data'] ?? {}) as Record<string, unknown>
  const taskId = createdData['TaskId']
  if (taskId === undefined || taskId === null || taskId === '') {
    throw new Error('腾讯云语音异步任务未返回 TaskId')
  }
  const intervalMs = isLocalUrl(provider.baseUrl) ? 20 : 1000
  const deadline = Date.now() + Math.max(provider.timeoutMs, 120000)
  let transientFailures = 0
  for (let poll = 0; poll < 10000; poll += 1) {
    if (ctx.signal?.aborted) throw new Error('操作已取消')
    if (Date.now() > deadline) throw new Error('腾讯云语音异步识别超时')
    let res: Record<string, unknown>
    try {
      res = await tencentRequest(ctx, 'asr', region, 'DescribeTaskStatus', '2019-06-14', {
        TaskId: taskId,
      })
      transientFailures = 0
    } catch (err) {
      if (ctx.signal?.aborted) throw new Error('操作已取消')
      const message = err instanceof Error ? err.message : String(err)
      const transient = /网络请求失败|请求超时|暂时不可用|HTTP 5\d\d/.test(message)
      if (!transient || transientFailures >= 2 || Date.now() + intervalMs * 2 > deadline) throw err
      transientFailures += 1
      await sleepAbortable(intervalMs * transientFailures, ctx.signal)
      continue
    }
    const data = (res['Data'] ?? res) as Record<string, unknown>
    const status = Number(data['Status'])
    if (status === 2) {
      const result = parseTencentRecognitionPayload(data, wav)
      if (!result.text) throw new Error('腾讯云语音异步识别返回了空文本')
      return result
    }
    if (status === 3) {
      const errorMsg = typeof data['ErrorMsg'] === 'string' ? data['ErrorMsg'] : ''
      throw new Error(`腾讯云语音异步识别失败${errorMsg ? `：${errorMsg}` : ''}`)
    }
    await sleepAbortable(intervalMs, ctx.signal)
  }
  throw new Error('腾讯云语音异步识别轮询次数超过上限')
}

async function tencentTts(
  ctx: FetchContext,
  request: { text: string; voice?: string; language?: string },
): Promise<{ wav: Uint8Array; sampleRate: number; channels: number; durationSec: number }> {
  const { provider } = ctx
  const region = provider.region.trim() || 'ap-guangzhou'
  const voiceRaw = request.voice?.trim() || provider.voice.trim() || '101001'
  const voiceType = Number.parseInt(voiceRaw, 10)
  const res = await tencentRequest(ctx, 'tts', region, 'TextToVoice', '2019-08-23', {
    Text: request.text,
    SessionId: `mondo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    VoiceType: Number.isFinite(voiceType) ? voiceType : 101001,
    Codec: 'wav',
    SampleRate: 16000,
    Speed: 0,
    Volume: 0,
    ...(request.language?.trim() ? { Lang: request.language.trim() } : {}),
  })
  const audioBase64 = typeof res['Audio'] === 'string' ? res['Audio'] : ''
  if (!audioBase64) throw new Error('腾讯云语音合成返回缺少音频数据')
  const bytes = new Uint8Array(Buffer.from(audioBase64, 'base64'))
  const info = parseWavInfo(bytes)
  if (!info) throw new Error('腾讯云语音合成返回的音频不是有效 WAV')
  return {
    wav: bytes,
    sampleRate: info.sampleRate,
    channels: info.channels,
    durationSec: info.durationSec,
  }
}

async function aliyunGeneration(
  ctx: FetchContext,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { provider, apiKey, secretKey, signal } = ctx
  validateProviderBase(provider, apiKey, secretKey)
  const baseUrl = defaultBaseUrl(provider)
  const url = `${baseUrl}/api/v1/services/aigc/multimodal-generation/generation`
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`,
  }
  if (provider.workspaceId.trim()) headers['X-DashScope-WorkSpace'] = provider.workspaceId.trim()
  const response = await fetchWithTimeout(
    { ...ctx, signal },
    url,
    { method: 'POST', headers, body: JSON.stringify(body) },
  )
  const parsed = (await response.json().catch((err) => {
    console.warn('[mondo] 解析语音服务响应 JSON 失败:', err)
    return null
  })) as Record<string, unknown> | null
  if (!parsed) throw new Error('阿里云百炼语音返回不是有效 JSON')
  const code = typeof parsed['code'] === 'string' ? parsed['code'] : ''
  if (code) {
    const message = typeof parsed['message'] === 'string' ? parsed['message'] : ''
    throw new Error(redact(`阿里云百炼语音错误（${code}）${message ? `：${message}` : ''}`, ctx.secrets))
  }
  return parsed
}

function extractAliyunChoiceContent(payload: Record<string, unknown>): unknown[] {
  const output = payload['output'] as Record<string, unknown> | undefined
  const choices = output?.['choices']
  if (!Array.isArray(choices) || choices.length === 0) return []
  const first = choices[0] as Record<string, unknown>
  const message = first['message'] as Record<string, unknown> | undefined
  const content = message?.['content']
  return Array.isArray(content) ? content : []
}

async function aliyunAsr(
  ctx: FetchContext,
  wav: Uint8Array,
  request: { language?: string },
): Promise<{ text: string; segments: SpeechTranscriptionSegment[] }> {
  const { provider } = ctx
  const language = request.language?.trim() || provider.language.trim()
  const payload = await aliyunGeneration(ctx, {
    model: provider.model.trim() || 'qwen3-asr-flash',
    input: {
      messages: [
        {
          role: 'user',
          content: [
            {
              audio: `data:audio/wav;base64,${Buffer.from(wav).toString('base64')}`,
            },
          ],
        },
      ],
    },
    parameters: {
      ...(language ? { asr_options: { language } } : {}),
    },
  })
  const content = extractAliyunChoiceContent(payload)
  const texts: string[] = []
  let structuredSegments: SpeechTranscriptionSegment[] = []
  for (const item of content) {
    if (typeof item === 'string') {
      texts.push(item)
      continue
    }
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec['text'] === 'string') texts.push(rec['text'])
    if (Array.isArray(rec['sentences'])) {
      for (const sent of rec['sentences']) {
        if (!sent || typeof sent !== 'object') continue
        const s = sent as Record<string, unknown>
        const segText = typeof s['text'] === 'string' ? s['text'].trim() : ''
        const start = Number(s['begin_time'] ?? s['start_time'] ?? s['start'] ?? 0) / 1000
        const end = Number(s['end_time'] ?? s['end'] ?? 0) / 1000
        if (segText) {
          structuredSegments.push({
            startSec: Number.isFinite(start) ? start : 0,
            endSec: Number.isFinite(end) && end > start ? end : Math.max(0.1, start + 1),
            text: segText,
          })
        }
      }
    }
  }
  const output = payload['output'] as Record<string, unknown> | undefined
  if (texts.length === 0 && output) {
    if (typeof output['text'] === 'string') texts.push(output['text'])
    if (typeof output['transcription'] === 'string') texts.push(output['transcription'])
  }
  const text = texts.join('\n').trim()
  if (!text && structuredSegments.length === 0) throw new Error('阿里云百炼语音识别返回了空文本')
  const segments = normalizeSegments(structuredSegments, text, wav)
  return { text: text || segments.map((seg) => seg.text).join('\n'), segments }
}

async function downloadBinary(
  ctx: FetchContext,
  url: string,
): Promise<Uint8Array> {
  if (/^data:/i.test(url)) {
    const comma = url.indexOf(',')
    if (comma < 0) throw new Error('TTS 音频 data URL 无效')
    return new Uint8Array(Buffer.from(url.slice(comma + 1), 'base64'))
  }
  const response = await fetchWithTimeout(ctx, url, { method: 'GET' })
  return new Uint8Array(await response.arrayBuffer())
}

async function aliyunTts(
  ctx: FetchContext,
  request: { text: string; voice?: string; language?: string },
): Promise<{ wav: Uint8Array; sampleRate: number; channels: number; durationSec: number }> {
  const { provider } = ctx
  const payload = await aliyunGeneration(ctx, {
    model: provider.ttsModel.trim() || 'qwen-tts',
    input: {
      text: request.text,
      voice: request.voice?.trim() || provider.voice.trim() || 'Cherry',
      ...(request.language?.trim() ? { language_type: request.language.trim() } : {}),
    },
  })
  const output = (payload['output'] ?? {}) as Record<string, unknown>
  const audioNode = output['audio']
  let encoded = ''
  if (typeof audioNode === 'string') encoded = audioNode
  else if (audioNode && typeof audioNode === 'object') {
    const a = audioNode as Record<string, unknown>
    if (typeof a['data'] === 'string') encoded = a['data']
    else if (typeof a['url'] === 'string') encoded = a['url']
  }
  if (!encoded && typeof output['audio_data'] === 'string') encoded = output['audio_data']
  if (!encoded) throw new Error('阿里云百炼语音合成返回缺少音频数据')
  const bytes = encoded.startsWith('http') || encoded.startsWith('data:')
    ? await downloadBinary(ctx, encoded)
    : new Uint8Array(Buffer.from(encoded, 'base64'))
  const info = parseWavInfo(bytes)
  if (!info) {
    throw new Error('阿里云百炼语音合成返回的音频不是有效 WAV（请检查模型是否支持 wav 输出）')
  }
  return {
    wav: bytes,
    sampleRate: info.sampleRate,
    channels: info.channels,
    durationSec: info.durationSec,
  }
}

interface WavLayout {
  sampleRate: number
  channels: number
  bitsPerSample: number
  blockAlign: number
  dataOffset: number
  dataSize: number
}

function readPcmWavLayout(bytes: Uint8Array): WavLayout | null {
  if (bytes.length < 44) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (offset: number): string =>
    String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!)
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null
  let audioFormat = 0
  let channels = 0
  let sampleRate = 0
  let blockAlign = 0
  let bitsPerSample = 0
  let dataOffset = -1
  let dataSize = 0
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const id = tag(offset)
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (id === 'fmt ' && start + 16 <= bytes.length) {
      audioFormat = view.getUint16(start, true)
      channels = view.getUint16(start + 2, true)
      sampleRate = view.getUint32(start + 4, true)
      blockAlign = view.getUint16(start + 12, true)
      bitsPerSample = view.getUint16(start + 14, true)
    } else if (id === 'data') {
      dataOffset = start
      dataSize = Math.min(size, Math.max(0, bytes.length - start))
      break
    }
    offset = start + size + (size % 2)
  }
  if (
    audioFormat !== 1 ||
    channels <= 0 ||
    sampleRate <= 0 ||
    blockAlign <= 0 ||
    bitsPerSample !== 16 ||
    dataOffset < 0
  ) {
    return null
  }
  return { sampleRate, channels, bitsPerSample, blockAlign, dataOffset, dataSize }
}

function buildPcm16WavHeader(
  channels: number,
  sampleRate: number,
  dataSize: number,
): Uint8Array {
  const header = new Uint8Array(44)
  const view = new DataView(header.buffer)
  const writeTag = (offset: number, text: string): void => {
    for (let i = 0; i < 4; i += 1) header[offset + i] = text.charCodeAt(i)
  }
  writeTag(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeTag(8, 'WAVE')
  writeTag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * channels * 2, true)
  view.setUint16(32, channels * 2, true)
  view.setUint16(34, 16, true)
  writeTag(36, 'data')
  view.setUint32(40, dataSize, true)
  return header
}

function slicePcm16Wav(
  bytes: Uint8Array,
  layout: WavLayout,
  startFrame: number,
  frameCount: number,
): Uint8Array {
  const dataBytes = frameCount * layout.blockAlign
  const out = new Uint8Array(44 + dataBytes)
  out.set(buildPcm16WavHeader(layout.channels, layout.sampleRate, dataBytes), 0)
  const srcStart = layout.dataOffset + startFrame * layout.blockAlign
  out.set(bytes.subarray(srcStart, srcStart + dataBytes), 44)
  return out
}

function splitWavForAsr(
  bytes: Uint8Array,
  maxDurationSec: number,
): Array<{ wav: Uint8Array; offsetSec: number; durationSec: number }> | null {
  const layout = readPcmWavLayout(bytes)
  if (!layout) return null
  const totalFrames = Math.floor(layout.dataSize / layout.blockAlign)
  const maxFrames = Math.floor(Math.max(1, maxDurationSec) * layout.sampleRate)
  if (maxFrames <= 0) return null
  const chunks: Array<{ wav: Uint8Array; offsetSec: number; durationSec: number }> = []
  let cursor = 0
  while (cursor < totalFrames) {
    const frames = Math.min(maxFrames, totalFrames - cursor)
    chunks.push({
      wav: slicePcm16Wav(bytes, layout, cursor, frames),
      offsetSec: cursor / layout.sampleRate,
      durationSec: frames / layout.sampleRate,
    })
    cursor += frames
  }
  return chunks
}

function concatPcm16Wav(chunks: Uint8Array[]): Uint8Array | null {
  if (chunks.length === 0) return null
  if (chunks.length === 1) return chunks[0]!
  const layouts = chunks.map((chunk) => readPcmWavLayout(chunk))
  const first = layouts[0]
  if (!first || layouts.some((item) => !item)) return null
  if (
    layouts.some(
      (item) =>
        item!.sampleRate !== first.sampleRate ||
        item!.channels !== first.channels ||
        item!.blockAlign !== first.blockAlign,
    )
  ) {
    return null
  }
  const totalData = layouts.reduce((sum, item) => sum + item!.dataSize, 0)
  const alignedData = totalData - (totalData % first.blockAlign)
  const out = new Uint8Array(44 + alignedData)
  out.set(buildPcm16WavHeader(first.channels, first.sampleRate, alignedData), 0)
  let cursor = 44
  for (let index = 0; index < layouts.length; index += 1) {
    const item = layouts[index]!
    const usable = Math.min(item.dataSize, 44 + alignedData - cursor)
    if (usable <= 0) break
    const source = chunks[index]!
    out.set(source.subarray(item.dataOffset, item.dataOffset + usable), cursor)
    cursor += usable
  }
  return out
}

function splitTextForTts(text: string, maxChars: number): string[] {
  if (!(maxChars > 0)) return [text]
  if (text.length <= maxChars) return [text]
  const chunks: string[] = []
  let remaining = text.trim()
  const breakChars = new Set(['。', '！', '？', '；', '.', '!', '?', ';', '\n', '，', ','])
  while (remaining.length > maxChars) {
    let cut = maxChars
    const minCut = Math.max(1, Math.floor(maxChars * 0.5))
    for (let i = maxChars; i >= minCut; i -= 1) {
      const ch = remaining[i - 1]
      if (ch && breakChars.has(ch)) {
        cut = i
        break
      }
    }
    const piece = remaining.slice(0, cut).trim()
    if (piece) chunks.push(piece)
    remaining = remaining.slice(cut).trimStart()
  }
  if (remaining.trim()) chunks.push(remaining.trim())
  return chunks
}

function adapterContext(
  provider: StoredSpeechProvider,
  apiKey: string,
  secretKey: string,
  signal?: AbortSignal,
): FetchContext {
  return {
    provider,
    apiKey,
    secretKey,
    signal,
    secrets: [apiKey, secretKey].filter(Boolean),
  }
}

async function recognizeByProvider(
  ctx: FetchContext,
  wav: Uint8Array,
  request: { fileName?: string; language?: string; durationSec?: number },
): Promise<{ text: string; segments: SpeechTranscriptionSegment[] }> {
  const { provider } = ctx
  if (provider.kind === 'mock') return mockAsr(wav, request.durationSec)
  if (provider.kind === 'tencent-cloud') return tencentAsr(ctx, wav, { language: request.language })
  if (provider.kind === 'aliyun-dashscope') return aliyunAsr(ctx, wav, { language: request.language })
  return openaiAsr(ctx, wav, { fileName: request.fileName, language: request.language })
}

async function synthesizeByProvider(
  ctx: FetchContext,
  request: { text: string; voice?: string; language?: string },
): Promise<{ wav: Uint8Array; sampleRate: number; channels: number; durationSec: number }> {
  const { provider } = ctx
  if (provider.kind === 'mock') {
    const result = createMockTone(request.text)
    return { wav: result.wav, sampleRate: result.sampleRate, channels: 1, durationSec: result.durationSec }
  }
  if (provider.kind === 'tencent-cloud') return tencentTts(ctx, request)
  if (provider.kind === 'aliyun-dashscope') return aliyunTts(ctx, request)
  return openaiTts(ctx, request)
}

const MOCK_VOICES: SpeechVoiceInfo[] = [
  { id: 'mock-tone', name: '离线提示音 A', language: 'zh-CN', description: '离线模拟提示音' },
  { id: 'mock-tone-b', name: '离线提示音 B', language: 'zh-CN', description: '离线模拟提示音' },
]
const OPENAI_FALLBACK_VOICES: SpeechVoiceInfo[] = [
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
  'verse',
].map((id) => ({ id, name: id, language: 'multi' }))
const TENCENT_VOICES: SpeechVoiceInfo[] = [
  { id: '101001', name: '智瑜（女）', language: 'zh-CN' },
  { id: '101002', name: '智聆（女）', language: 'zh-CN' },
  { id: '101003', name: '智美（女）', language: 'zh-CN' },
  { id: '101004', name: '智云（男）', language: 'zh-CN' },
  { id: '101005', name: '智莉（女）', language: 'zh-CN' },
]
const ALIYUN_VOICES: SpeechVoiceInfo[] = [
  { id: 'Cherry', name: 'Cherry（女）', language: 'zh-CN' },
  { id: 'Serena', name: 'Serena（女）', language: 'zh-CN' },
  { id: 'Ethan', name: 'Ethan（男）', language: 'zh-CN' },
  { id: 'Chelsie', name: 'Chelsie（女）', language: 'zh-CN' },
  { id: 'Nofish', name: 'Nofish（男）', language: 'zh-CN' },
]

function parseDynamicVoiceList(raw: unknown): SpeechVoiceInfo[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? (() => {
          const rec = raw as Record<string, unknown>
          if (Array.isArray(rec['voices'])) return rec['voices'] as unknown[]
          if (Array.isArray(rec['data'])) return rec['data'] as unknown[]
          if (Array.isArray(rec['models'])) return rec['models'] as unknown[]
          return [] as unknown[]
        })()
      : []
  const out: SpeechVoiceInfo[] = []
  const seen = new Set<string>()
  for (const item of list) {
    if (typeof item === 'string' && item.trim()) {
      const id = item.trim().slice(0, 80)
      if (!seen.has(id)) {
        seen.add(id)
        out.push({ id, name: id })
      }
      continue
    }
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const idRaw =
      typeof rec['id'] === 'string'
        ? rec['id']
        : typeof rec['voice'] === 'string'
          ? rec['voice']
          : typeof rec['name'] === 'string'
            ? rec['name']
            : ''
    const id = idRaw.trim().slice(0, 80)
    if (!id || seen.has(id)) continue
    seen.add(id)
    const name =
      typeof rec['name'] === 'string' && rec['name'].trim()
        ? rec['name'].trim().slice(0, 120)
        : id
    const info: SpeechVoiceInfo = { id, name }
    if (typeof rec['language'] === 'string') info.language = rec['language'].slice(0, 32)
    if (typeof rec['gender'] === 'string') info.gender = rec['gender'].slice(0, 24)
    if (typeof rec['description'] === 'string') info.description = rec['description'].slice(0, 200)
    out.push(info)
  }
  return out
}

export async function listSpeechVoices(
  providerId?: string,
): Promise<SpeechVoiceListResult> {
  try {
    let selected: { provider: StoredSpeechProvider; apiKey: string; secretKey: string } | null = null
    if (providerId) selected = await getSpeechProviderWithKey(providerId)
    if (!selected) selected = await getDefaultSpeechProvider('tts')
    if (!selected) {
      return { ok: false, voices: [], dynamic: false, error: '没有可用的语音合成（TTS）服务' }
    }
    const { provider, apiKey, secretKey } = selected
    if (provider.kind === 'mock') {
      return {
        ok: true,
        voices: MOCK_VOICES,
        dynamic: false,
        message: '离线模拟内置音色',
      }
    }
    if (provider.kind === 'tencent-cloud') {
      return {
        ok: true,
        voices: TENCENT_VOICES,
        dynamic: false,
        message: '腾讯云常用音色（以控制台/官方文档可用音色为准，可手动填写 VoiceType）',
      }
    }
    if (provider.kind === 'aliyun-dashscope') {
      return {
        ok: true,
        voices: ALIYUN_VOICES,
        dynamic: false,
        message: '阿里云百炼常用音色（以账号可用模型/音色为准，可手动填写）',
      }
    }
    validateProviderBase(provider, apiKey, secretKey)
    const ctx = adapterContext(provider, apiKey, secretKey)
    try {
      const response = await fetchWithTimeout(
        {
          ...ctx,
          provider: { ...provider, timeoutMs: Math.min(provider.timeoutMs, 12000) },
        },
        `${defaultBaseUrl(provider)}/audio/voices`,
        { method: 'GET' },
      )
      const payload = await response.json().catch((err) => {
        console.warn('[mondo] 解析音色列表 JSON 失败:', err)
        return null
      })
      const voices = parseDynamicVoiceList(payload)
      if (voices.length === 0) {
        return {
          ok: true,
          voices: OPENAI_FALLBACK_VOICES,
          dynamic: false,
          message: '接口返回音色为空，已使用内置常用音色',
        }
      }
      return {
        ok: true,
        voices,
        dynamic: true,
        message: `已从接口读取 ${voices.length} 个音色`,
      }
    } catch (err) {
      const message = redact(err instanceof Error ? err.message : String(err), [apiKey, secretKey])
      if (/接口不存在|404/.test(message)) {
        return {
          ok: true,
          voices: OPENAI_FALLBACK_VOICES,
          dynamic: false,
          message: '接口未提供 /audio/voices，已使用内置常用音色（可手动填写）',
        }
      }
      return { ok: false, voices: [], dynamic: false, error: message }
    }
  } catch (err) {
    return {
      ok: false,
      voices: [],
      dynamic: false,
      error: redact(err instanceof Error ? err.message : String(err), []),
    }
  }
}

export async function testSpeechProvider(
  provider: StoredSpeechProvider,
  apiKey: string,
  secretKey = '',
): Promise<SpeechProviderTestResult> {
  const started = Date.now()
  const secrets = [apiKey, secretKey].filter(Boolean)
  try {
    if (provider.kind === 'mock') {
      return {
        ok: true,
        message: '本地模拟服务可用（离线；不识别真实语音，TTS 生成提示音）',
        latencyMs: Date.now() - started,
        capabilities: capabilitiesForKind(provider.kind),
      }
    }
    const ctx = adapterContext(provider, apiKey, secretKey)
    validateProviderBase(provider, apiKey, secretKey)
    if (provider.kind === 'openai-compatible') {
      const url = `${defaultBaseUrl(provider)}/models`
      await fetchWithTimeout(
        { ...ctx, provider: { ...provider, timeoutMs: Math.min(provider.timeoutMs, 12000) } },
        url,
        { method: 'GET' },
      )
      return {
        ok: true,
        message: '连接成功（/models 可访问）',
        latencyMs: Date.now() - started,
        capabilities: capabilitiesForKind(provider.kind),
      }
    }
    const sample = await synthesizeByProvider(
      { ...ctx, provider: { ...provider, timeoutMs: Math.min(provider.timeoutMs, 15000) } },
      { text: '你好' },
    )
    return {
      ok: true,
      message: `测试合成成功（${sample.durationSec.toFixed(2)}s / ${sample.sampleRate}Hz）；真实调用可能产生服务费用`,
      latencyMs: Date.now() - started,
      capabilities: capabilitiesForKind(provider.kind),
    }
  } catch (err) {
    return {
      ok: false,
      message: redact(err instanceof Error ? err.message : String(err), secrets),
      latencyMs: Date.now() - started,
      capabilities: capabilitiesForKind(provider.kind),
    }
  }
}

export async function runSpeechAsr(
  request: SpeechAsrRequest,
  signal?: AbortSignal,
): Promise<SpeechAsrResult> {
  const started = Date.now()
  try {
    const selected = await getDefaultSpeechProvider('asr', request.providerId)
    if (!selected) return { ok: false, error: '没有可用的语音识别（ASR）服务，请先在首选项配置' }
    const { provider, apiKey, secretKey } = selected
    if (!provider.enabled) return { ok: false, error: '所选语音识别服务已停用' }
    const caps = capabilitiesForKind(provider.kind)
    if (!caps.asr) return { ok: false, error: '所选语音服务不支持 ASR' }
    const wav = new Uint8Array(request.wav)
    if (wav.byteLength === 0) return { ok: false, error: '音频数据为空' }
    if (wav.byteLength > 100 * 1024 * 1024) {
      return { ok: false, error: '音频文件超过 100MB，请先裁剪后再识别' }
    }
    const info = parseWavInfo(wav)
    const duration = info?.durationSec ?? request.durationSec ?? 0
    const ctx = adapterContext(provider, apiKey, secretKey, signal)
    let result: { text: string; segments: SpeechTranscriptionSegment[] } | null = null
    if (
      provider.kind === 'tencent-cloud' &&
      provider.preferAsync &&
      caps.asyncAsr &&
      duration > 60
    ) {
      try {
        result = await tencentAsyncAsr(ctx, wav, { language: request.language })
      } catch (asyncErr) {
        if (signal?.aborted || /取消/.test(asyncErr instanceof Error ? asyncErr.message : '')) {
          throw asyncErr
        }
        // 异步任务创建/轮询失败时回退同步分块，避免因接口版本/权限差异阻断识别
        console.warn('[mondo] 腾讯云异步识别失败，回退同步分块:', asyncErr)
      }
    }
    if (
      !result &&
      caps.maxAsrDurationSec &&
      duration > caps.maxAsrDurationSec + 0.05 &&
      provider.kind !== 'mock'
    ) {
      const chunkLimit = Math.max(1, caps.maxAsrDurationSec - 1)
      const chunks = splitWavForAsr(wav, chunkLimit)
      if (!chunks) {
        return {
          ok: false,
          error: `音频时长 ${duration.toFixed(1)}s 超过当前服务上限 ${caps.maxAsrDurationSec}s，且当前 WAV 不是可自动分块的 16-bit PCM`,
        }
      }
      const texts: string[] = []
      const segments: SpeechTranscriptionSegment[] = []
      for (let index = 0; index < chunks.length; index += 1) {
        if (signal?.aborted) throw new Error('操作已取消')
        const chunk = chunks[index]!
        const part = await recognizeByProvider(ctx, chunk.wav, {
          fileName: request.fileName ? `${index + 1}-${request.fileName}` : undefined,
          language: request.language,
          durationSec: chunk.durationSec,
        })
        if (part.text.trim()) texts.push(part.text.trim())
        for (const segment of part.segments) {
          segments.push({
            ...segment,
            startSec: Math.round((segment.startSec + chunk.offsetSec) * 1000) / 1000,
            endSec: Math.round((segment.endSec + chunk.offsetSec) * 1000) / 1000,
          })
        }
      }
      result = {
        text: texts.join('\n'),
        segments: segments.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec),
      }
    } else if (!result) {
      result = await recognizeByProvider(ctx, wav, {
        fileName: request.fileName,
        language: request.language,
        durationSec: request.durationSec,
      })
    }
    return {
      ok: true,
      ...result,
      providerId: provider.id,
      providerName: provider.name,
      elapsedMs: Date.now() - started,
    }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    return { ok: false, error: redact(error, []) }
  }
}

export async function runSpeechTts(
  request: SpeechTtsRequest,
  signal?: AbortSignal,
): Promise<SpeechTtsResult> {
  const started = Date.now()
  try {
    const text = typeof request.text === 'string' ? request.text.trim() : ''
    if (!text) return { ok: false, error: 'TTS 文本为空' }
    const selected = await getDefaultSpeechProvider('tts', request.providerId)
    if (!selected) return { ok: false, error: '没有可用的语音合成（TTS）服务，请先在首选项配置' }
    const { provider, apiKey, secretKey } = selected
    if (!provider.enabled) return { ok: false, error: '所选语音合成服务已停用' }
    const caps = capabilitiesForKind(provider.kind)
    if (!caps.tts) return { ok: false, error: '所选语音服务不支持 TTS' }
    if (text.length > 100000) return { ok: false, error: 'TTS 文本超过 100000 字上限，请先精简或拆分' }
    const maxChars = caps.maxTtsChars ?? 5000
    const textChunks = splitTextForTts(text, maxChars)
    if (textChunks.length === 0) return { ok: false, error: 'TTS 文本为空' }
    const ctx = adapterContext(provider, apiKey, secretKey, signal)
    const outputs: Array<{ wav: Uint8Array; sampleRate: number; channels: number; durationSec: number }> = []
    for (let index = 0; index < textChunks.length; index += 1) {
      if (signal?.aborted) throw new Error('操作已取消')
      outputs.push(
        await synthesizeByProvider(ctx, { ...request, text: textChunks[index]! }),
      )
    }
    let output = outputs[0]!
    if (outputs.length > 1) {
      const joined = concatPcm16Wav(outputs.map((item) => item.wav))
      if (!joined) {
        return {
          ok: false,
          error: '分段 TTS 返回的音频格式不一致或不是 16-bit PCM WAV，无法自动拼接',
        }
      }
      const joinedInfo = parseWavInfo(joined)
      output = {
        wav: joined,
        sampleRate: joinedInfo?.sampleRate ?? output.sampleRate,
        channels: joinedInfo?.channels ?? output.channels,
        durationSec: joinedInfo?.durationSec ?? outputs.reduce((sum, item) => sum + item.durationSec, 0),
      }
    }
    const copy = new Uint8Array(output.wav.byteLength)
    copy.set(output.wav)
    return {
      ok: true,
      wav: copy.buffer,
      sampleRate: output.sampleRate,
      channels: output.channels,
      durationSec: Math.round(output.durationSec * 1000) / 1000,
      providerId: provider.id,
      providerName: provider.name,
      elapsedMs: Date.now() - started,
    }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    return { ok: false, error }
  }
}
