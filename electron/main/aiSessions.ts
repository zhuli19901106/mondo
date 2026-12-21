// AI 助手会话历史：~/.mondo/assistant-sessions.json
// 与模型配置分开，避免密钥和聊天记录混在一个文件里。

import { ipcMain } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type {
  AiSessionsPayload,
  AiStoredMessage,
  AiStoredSession,
} from '../../src/api/mondoApi'
import { mondoHomeDir } from './userStore'

const MAX_SESSIONS = 30
const MAX_MESSAGES = 200
let writeChain: Promise<unknown> = Promise.resolve()

export function sessionsFile(): string {
  return join(mondoHomeDir(), 'assistant-sessions.json')
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function sanitizeMessage(raw: unknown): AiStoredMessage | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const role = r['role']
  if (role !== 'user' && role !== 'assistant' && role !== 'tool') return null
  const content = text(r['content'])
  if (role === 'user' && !content.trim()) return null
  const message: AiStoredMessage = {
    id: text(r['id']) || `msg_${Math.random().toString(36).slice(2)}`,
    role,
    content,
    createdAt: typeof r['createdAt'] === 'number' ? r['createdAt'] : Date.now(),
  }
  if (Array.isArray(r['toolCalls'])) message.toolCalls = r['toolCalls'] as AiStoredMessage['toolCalls']
  if (typeof r['toolCallId'] === 'string') message.toolCallId = r['toolCallId']
  if (typeof r['toolName'] === 'string') message.toolName = r['toolName']
  if (typeof r['toolArgs'] === 'string') message.toolArgs = r['toolArgs']
  if (typeof r['toolResult'] === 'string') message.toolResult = r['toolResult']
  return message
}

function sanitizeSession(raw: unknown): AiStoredSession | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = text(r['id'])
  if (!id) return null
  const messages = Array.isArray(r['messages'])
    ? r['messages']
        .map(sanitizeMessage)
        .filter((m): m is AiStoredMessage => !!m)
        .slice(-MAX_MESSAGES)
    : []
  return {
    id,
    title: text(r['title']) || '新对话',
    createdAt: typeof r['createdAt'] === 'number' ? r['createdAt'] : Date.now(),
    updatedAt: typeof r['updatedAt'] === 'number' ? r['updatedAt'] : Date.now(),
    messages,
  }
}

function sanitizePayload(raw: unknown): AiSessionsPayload {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const sessions = Array.isArray(r['sessions'])
    ? r['sessions']
        .map(sanitizeSession)
        .filter((s): s is AiStoredSession => !!s)
        .slice(0, MAX_SESSIONS)
    : []
  const active = text(r['activeSessionId'])
  return {
    version: 1,
    activeSessionId: sessions.some((s) => s.id === active) ? active : sessions[0]?.id ?? null,
    sessions,
  }
}

export async function loadSessions(): Promise<AiSessionsPayload> {
  try {
    const raw = await fs.readFile(sessionsFile(), 'utf8')
    const clean = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
    return sanitizePayload(JSON.parse(clean))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.warn('[mondo] 读取 assistant-sessions.json 失败:', err)
    }
    return { version: 1, activeSessionId: null, sessions: [] }
  }
}

export async function saveSessions(raw: AiSessionsPayload): Promise<boolean> {
  const payload = sanitizePayload(raw)
  const run = async () => {
    await fs.mkdir(mondoHomeDir(), { recursive: true })
    const file = sessionsFile()
    const tmp = `${file}.${process.pid}.tmp`
    await fs.writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
    await fs.rename(tmp, file)
    return true
  }
  const result = writeChain.then(run, run)
  writeChain = result.catch((err) => {
    console.warn('[mondo] 保存 assistant-sessions.json 写入队列失败:', err)
    return false
  })
  return result
}

export function registerAiSessionsIpc(): void {
  ipcMain.handle('ai:loadSessions', async () => loadSessions())
  ipcMain.handle('ai:saveSessions', async (_event, payload: AiSessionsPayload) =>
    saveSessions(payload),
  )
}
