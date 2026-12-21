// 内置 AI 助手的 IPC 代理。
// 渲染进程不直接拿 API Key，也不被浏览器 CORS 限制；这里统一走 OpenAI 兼容
// /chat/completions 流式接口，把文本增量和最终 tool_calls 转发回渲染进程。

import { app, ipcMain, type WebContents } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type {
  AiChatMessage,
  AiChatRequest,
  AiChatToolCall,
  AiConfigPatch,
  AiStreamEvent,
  AiModelListResult,
} from '../../src/api/mondoApi'
import {
  aiChatUrl,
  aiModelsUrl,
  getAiPublicConfig,
  getAiRuntimeConfig,
  saveAiConfig,
} from './aiStore'
import { getCurrentProjectDir } from './projectDir'

const controllers = new Map<string, AbortController>()

function sendEvent(sender: WebContents, event: AiStreamEvent): void {
  if (!sender.isDestroyed()) sender.send('ai:event', event)
}

function extractApiError(raw: string, status: number): string {
  try {
    const parsed = JSON.parse(raw) as {
      error?: { message?: string }
      message?: string
    }
    const message = parsed.error?.message ?? parsed.message
    if (message) return `模型接口错误（${status}）：${message}`
  } catch {
    // ignore
  }
  return `模型接口错误（${status}）：${raw.slice(0, 500) || '无响应内容'}`
}

async function runChat(
  sender: WebContents,
  requestId: string,
  messages: AiChatMessage[],
  tools: AiChatRequest['tools'],
  signal: AbortSignal,
): Promise<void> {
  const config = await getAiRuntimeConfig()
  const url = aiChatUrl(config.baseUrl)
  if (!url || !config.model) {
    throw new Error('还没有配置模型接口地址和模型名。请打开助手设置填写。')
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`

  const payload: Record<string, unknown> = {
    model: config.model,
    messages,
    temperature: config.temperature,
    max_tokens: config.maxTokens,
    stream: true,
  }
  if (tools.length > 0) {
    payload.tools = tools
    payload.tool_choice = 'auto'
  }

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  })
  if (!response.ok) {
    const body = await response.text()
    throw new Error(extractApiError(body, response.status))
  }
  if (!response.body) throw new Error('模型接口没有返回流式响应体。')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let finishReason = ''
  let usage: unknown
  const toolMap = new Map<number, AiChatToolCall>()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '').trim()
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
        if (!line.startsWith('data:')) continue
        const data = line.slice(5).trim()
        if (!data || data === '[DONE]') continue
        let json: {
          choices?: Array<{
            finish_reason?: string
            delta?: {
              content?: string | null
              tool_calls?: Array<{
                index?: number
                id?: string
                function?: { name?: string; arguments?: string }
              }>
            }
          }>
          usage?: unknown
        }
        try {
          json = JSON.parse(data)
        } catch {
          continue
        }
        if (json.usage) usage = json.usage
        const choice = json.choices?.[0]
        if (!choice) continue
        if (choice.finish_reason) finishReason = choice.finish_reason
        const delta = choice.delta
        if (delta?.content) {
          content += delta.content
          sendEvent(sender, { requestId, type: 'text', text: delta.content })
        }
        if (Array.isArray(delta?.tool_calls)) {
          for (const part of delta.tool_calls) {
            const index = typeof part.index === 'number' ? part.index : 0
            let acc = toolMap.get(index)
            if (!acc) {
              acc = {
                id: part.id ?? `call_${index}`,
                type: 'function',
                function: { name: '', arguments: '' },
              }
              toolMap.set(index, acc)
            }
            if (part.id) acc.id = part.id
            if (part.function?.name) acc.function.name += part.function.name
            if (part.function?.arguments) acc.function.arguments += part.function.arguments
          }
        }
      }
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
    }
  }

  sendEvent(sender, {
    requestId,
    type: 'done',
    content,
    toolCalls: Array.from(toolMap.values()),
    finishReason,
    usage,
  })
}

async function testConnection(): Promise<{ ok: boolean; message: string }> {
  const config = await getAiRuntimeConfig()
  const url = aiChatUrl(config.baseUrl)
  if (!url || !config.model) {
    return { ok: false, message: '请先填写接口地址和模型名。' }
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20_000)
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: 'Reply with exactly: OK' }],
        max_tokens: 8,
        temperature: 0,
        stream: false,
      }),
      signal: controller.signal,
    })
    const body = await response.text()
    if (!response.ok) return { ok: false, message: extractApiError(body, response.status) }
    return { ok: true, message: `连接成功：${config.model}` }
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      return { ok: false, message: '连接超时。' }
    }
    return { ok: false, message: (err as Error).message }
  } finally {
    clearTimeout(timer)
  }
}

async function listModels(): Promise<AiModelListResult> {
  const config = await getAiRuntimeConfig()
  const url = aiModelsUrl(config.baseUrl)
  if (!url) return { ok: false, models: [], message: '请先填写接口地址。' }
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (config.apiKey) headers.Authorization = `Bearer ${config.apiKey}`
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20_000)
  try {
    const response = await fetch(url, { headers, signal: controller.signal })
    const body = await response.text()
    if (!response.ok) {
      return { ok: false, models: [], message: extractApiError(body, response.status) }
    }
    let data: unknown
    try {
      data = JSON.parse(body)
    } catch {
      return { ok: false, models: [], message: '模型列表不是有效 JSON。' }
    }
    const record = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
    const raw = Array.isArray(record['data'])
      ? record['data']
      : Array.isArray(record['models'])
        ? record['models']
        : []
    const models = raw
      .map((item) => {
        if (typeof item === 'string') return { id: item }
        if (!item || typeof item !== 'object') return null
        const m = item as Record<string, unknown>
        const id = typeof m['id'] === 'string' ? m['id'] : typeof m['name'] === 'string' ? m['name'] : ''
        if (!id) return null
        const name = typeof m['name'] === 'string' ? m['name'] : id
        const ctx = m['context_length'] ?? m['context_window'] ?? m['contextWindow']
        return {
          id,
          name,
          ...(typeof ctx === 'number' && Number.isFinite(ctx) ? { contextWindow: ctx } : {}),
        }
      })
      .filter((m): m is { id: string; name: string; contextWindow?: number } => !!m)
      .sort((a, b) => a.id.localeCompare(b.id))
    return {
      ok: true,
      models,
      ...(models.length === 0 ? { message: '接口返回了空列表。' } : {}),
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') {
      return { ok: false, models: [], message: '探测超时。' }
    }
    return { ok: false, models: [], message: (err as Error).message }
  } finally {
    clearTimeout(timer)
  }
}

export function registerAiIpc(): void {
  ipcMain.handle('ai:getConfig', async () => getAiPublicConfig())

  ipcMain.handle('ai:saveConfig', async (_event, patch: AiConfigPatch) => {
    return saveAiConfig(patch ?? {})
  })

  ipcMain.handle('ai:test', async () => testConnection())
  ipcMain.handle('ai:listModels', async () => listModels())

  ipcMain.handle('ai:savePreviewMp3', async (_event, mp3: ArrayBuffer) => {
    const projectDir = getCurrentProjectDir()
    const dir = projectDir ? join(projectDir, 'renders') : join(app.getPath('temp'), 'mondo-previews')
    await fs.mkdir(dir, { recursive: true })
    const fileName = `preview-${Date.now().toString(36)}.mp3`
    const file = join(dir, fileName)
    await fs.writeFile(file, Buffer.from(mp3))
    const host = projectDir ? 'renders' : 'temp'
    return `mondo-media://${host}/${encodeURIComponent(fileName)}`
  })

  ipcMain.handle('ai:chat', async (event, request: AiChatRequest) => {
    if (!request?.requestId) return false
    const controller = new AbortController()
    controllers.set(request.requestId, controller)
    void runChat(event.sender, request.requestId, request.messages, request.tools, controller.signal)
      .catch((err: Error) => {
        if (err.name === 'AbortError') {
          sendEvent(event.sender, {
            requestId: request.requestId,
            type: 'done',
            content: '',
            toolCalls: [],
            finishReason: 'aborted',
            aborted: true,
          })
          return
        }
        sendEvent(event.sender, {
          requestId: request.requestId,
          type: 'error',
          message: err.message,
        })
      })
      .finally(() => {
        controllers.delete(request.requestId)
      })
    return true
  })

  ipcMain.handle('ai:abort', async (_event, requestId: string) => {
    const controller = controllers.get(requestId)
    if (!controller) return false
    controller.abort()
    controllers.delete(requestId)
    return true
  })
}
