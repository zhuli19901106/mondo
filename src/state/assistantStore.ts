// 内置助手的会话状态与 agent 循环。
// 模型调用走主进程 IPC；工具直接操作当前渲染进程里的 Mondo 工程。

import { create } from 'zustand'
import type {
  AiChatMessage,
  AiChatToolCall,
  AiConfigPatch,
  AiPublicConfig,
  AiSessionsPayload,
  AiStoredMessage,
  AiStreamEvent,
} from '../api/mondoApi'
import { genId } from '../audio/Clip'
import {
  isToolFailureResult,
  projectSummary,
  type PreviewMondoToolOutcome,
} from '../ai/tools'
import { capabilityRuntime } from '../capabilities/runtimeRegistry'
import type { ProjectDiffSummary } from './transactionService'

export interface AssistantMessage extends AiStoredMessage {
  streaming?: boolean
}

export interface AssistantSession {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: AssistantMessage[]
}

export interface ActiveSkill {
  id: string
  name: string
  content: string
}

interface DoneResult {
  content: string
  toolCalls: AiChatToolCall[]
  finishReason: string
  aborted?: boolean
}

export interface PendingToolPreview {
  id: string
  callId: string
  toolName: string
  description: string
  diff: ProjectDiffSummary
}

interface AssistantState {
  open: boolean
  view: 'chat' | 'settings' | 'sessions'
  layout: 'float' | 'docked'
  messages: AssistantMessage[]
  sessions: AssistantSession[]
  activeSessionId: string | null
  activeSkill: ActiveSkill | null
  config: AiPublicConfig | null
  running: boolean
  error: string | null
  activeRequestId: string | null
  initialized: boolean
  pendingToolPreview: PendingToolPreview | null
  acceptPendingToolPreview: () => void
  rejectPendingToolPreview: () => void
  setOpen: (open: boolean) => void
  toggle: () => void
  setView: (view: 'chat' | 'settings' | 'sessions') => void
  setLayout: (layout: 'float' | 'docked') => void
  setActiveSkill: (skill: ActiveSkill | null) => void
  init: () => void
  loadConfig: () => Promise<void>
  loadSessions: () => Promise<void>
  newSession: () => void
  selectSession: (id: string) => void
  deleteSession: (id: string) => void
  saveConfig: (patch: AiConfigPatch) => Promise<AiPublicConfig>
  testConnection: () => Promise<{ ok: boolean; message: string }>
  clear: () => void
  send: (text: string) => Promise<void>
  stop: () => Promise<void>
}

let pending: {
  requestId: string
  resolve: (result: DoneResult) => void
  reject: (error: Error) => void
} | null = null
let activeMessageId: string | null = null
let abortRequested = false
let offAiEvent: (() => void) | null = null
let saveTimer: number | null = null
let pendingToolPreviewResolve: ((accepted: boolean) => void) | null = null

function settlePendingToolPreview(accepted: boolean): void {
  const resolver = pendingToolPreviewResolve
  pendingToolPreviewResolve = null
  useAssistantStore.setState({ pendingToolPreview: null })
  resolver?.(accepted)
}

function sessionTitle(messages: AssistantMessage[]): string {
  const first = messages.find((m) => m.role === 'user' && m.content.trim())
  if (!first) return '新对话'
  return first.content.replace(/\s+/g, ' ').trim().slice(0, 28) || '新对话'
}

function scheduleSave(): void {
  if (typeof window === 'undefined') return
  if (saveTimer !== null) window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    saveTimer = null
    const s = useAssistantStore.getState()
    const payload: AiSessionsPayload = {
      version: 1,
      activeSessionId: s.activeSessionId,
      sessions: s.sessions,
    }
    void window.mondo.aiSaveSessions(payload)
  }, 400)
}

/** 把当前 messages 写回 sessions；每轮结束 / 工具结果后调用。 */
function syncActiveSession(): void {
  const state = useAssistantStore.getState()
  if (!state.activeSessionId) return
  const title = sessionTitle(state.messages)
  const sessions = state.sessions.map((session) =>
    session.id === state.activeSessionId
      ? {
          ...session,
          title: title === '新对话' ? session.title : title,
          updatedAt: Date.now(),
          messages: state.messages,
        }
      : session,
  )
  useAssistantStore.setState({ sessions })
  scheduleSave()
}

function createSession(): AssistantSession {
  const now = Date.now()
  return {
    id: genId('asess'),
    title: '新对话',
    createdAt: now,
    updatedAt: now,
    messages: [],
  }
}

function buildApiMessages(messages: AssistantMessage[]): AiChatMessage[] {
  const out: AiChatMessage[] = []
  for (const m of messages) {
    if (m.role === 'user') {
      if (m.content.trim()) out.push({ role: 'user', content: m.content })
    } else if (m.role === 'assistant') {
      if (!m.content.trim() && !m.toolCalls?.length) continue
      out.push({
        role: 'assistant',
        content: m.content,
        ...(m.toolCalls?.length ? { tool_calls: m.toolCalls } : {}),
      })
    } else if (m.role === 'tool') {
      out.push({
        role: 'tool',
        content: m.toolResult ?? m.content,
        tool_call_id: m.toolCallId ?? '',
      })
    }
  }
  return out
}

function systemPrompt(): string {
  const extra = useAssistantStore.getState().config?.systemPrompt?.trim()
  const skill = useAssistantStore.getState().activeSkill
  return [
    '你是 Mondo 的内置音乐制作助手。Mondo 是一个本地 Electron + Web Audio 的多轨 DAW。',
    '你可以读取并修改当前工程。回答使用中文，简洁、具体。',
    '原则：',
    '1. 修改前先确认工程当前状态；不确定轨道/片段 id 时先调用 project_get_snapshot。',
    '2. 不要编造不存在的轨道、片段或音符。',
    '3. 创建 MIDI 时优先给出真正的音符（pitch、start_beat、duration_beats），不要只建空片段；改已有片段用 midi_set_notes，重复段落可用 clip_duplicate。',
    '4. 需要删除轨道或片段时用 track_delete / clip_delete（可撤销、不删除磁盘媒体）；重要删除前先确认 id。',
    '5. 配器可用 track_update 设置内置音色（sine / square / sawtooth / triangle）与 GM 鼓组 drumKit；鼓谱使用 GM 音高（36 底鼓、38 军鼓、42 闭镲、46 开镲、49 Crash 等）。',
    '6. 规则化编配可用 style_adapt（jazz / pop / bossa / funk）：保留源旋律并生成和弦轨、和弦伴奏、贝斯和 GM 鼓组；一次调用可撤销。',
    '7. 每次操作后用一句话说明你改了什么；不要输出工具调用的原始 JSON。不要一次输出过长音符数组，复杂段落可分多次写入。',
    '8. 回答可以使用 Markdown；音频 / 视频链接会被界面渲染成可播放卡片。',
    '9. 用户要求试听、播放成品或检查混音时，调用 render_audio_preview，并在回答里用 Markdown 音频链接，例如：[试听](file:///...)。',
    '10. 评价响度、动态、声场、削波或某条轨是否太响时，先调用 analyze_mix / analyze_track；所有数值必须来自工具结果，不要编造。',
    '11. 可用工具：' +
      capabilityRuntime
        .listByKind('ai-tool')
        .map((entry) => entry.name)
        .join(', '),
    ...(skill ? ['', `【已加载技能：${skill.name}】`, skill.content] : []),
    ...(extra ? ['', '用户附加要求：', extra] : []),
    '',
    '当前工程概要：',
    projectSummary(),
  ].join('\n')
}

function handleAiEvent(event: AiStreamEvent): void {
  if (!pending || event.requestId !== pending.requestId) return
  if (event.type === 'text') {
    const id = activeMessageId
    if (!id) return
    useAssistantStore.setState((s) => ({
      messages: s.messages.map((m) =>
        m.id === id ? { ...m, content: m.content + event.text } : m,
      ),
    }))
    return
  }
  if (event.type === 'done') {
    const id = activeMessageId
    if (id) {
      const emptyResponse = !event.content.trim() && event.toolCalls.length === 0
      const emptyNotice = emptyResponse
        ? `模型返回了空响应${event.finishReason ? `（finish_reason=${event.finishReason}）` : ''}。可能是最大输出 token 不足或接口未返回内容；请重试，或在模型设置里调高最大输出，也可以把任务拆小后再试。`
        : ''
      useAssistantStore.setState((s) => ({
        messages: s.messages.map((m) =>
          m.id === id
            ? {
                ...m,
                content: event.content || m.content || emptyNotice,
                toolCalls: event.toolCalls,
                streaming: false,
              }
            : m,
        ),
      }))
    }
    const result = pending
    pending = null
    result?.resolve({
      content: event.content,
      toolCalls: event.toolCalls,
      finishReason: event.finishReason,
      aborted: event.aborted,
    })
    syncActiveSession()
    return
  }
  if (event.type === 'error') {
    const id = activeMessageId
    if (id) {
      useAssistantStore.setState((s) => ({
        messages: s.messages.map((m) =>
          m.id === id ? { ...m, streaming: false, content: m.content || event.message } : m,
        ),
      }))
    }
    const result = pending
    pending = null
    result?.reject(new Error(event.message))
    syncActiveSession()
  }
}

async function callModel(apiMessages: AiChatMessage[]): Promise<DoneResult> {
  const requestId = genId('ai')
  const assistantId = genId('amsg')
  activeMessageId = assistantId
  useAssistantStore.setState((s) => ({
    activeRequestId: requestId,
    messages: [
      ...s.messages,
      {
        id: assistantId,
        role: 'assistant',
        content: '',
        streaming: true,
        createdAt: Date.now(),
      },
    ],
  }))

  return new Promise<DoneResult>((resolve, reject) => {
    pending = { requestId, resolve, reject }
    void window.mondo
      .aiChat({ requestId, messages: apiMessages, tools: capabilityRuntime.toOpenAiTools() })
      .catch((err: Error) => {
        if (pending?.requestId === requestId) pending = null
        reject(err)
      })
  })
}

export const useAssistantStore = create<AssistantState>((set, get) => ({
  open: false,
  view: 'chat',
  layout: (() => {
    try {
      return localStorage.getItem('mondo:assistant-layout') === 'docked' ? 'docked' : 'float'
    } catch {
      return 'float'
    }
  })() as 'float' | 'docked',
  messages: [],
  sessions: [],
  activeSessionId: null,
  activeSkill: null,
  config: null,
  running: false,
  error: null,
  activeRequestId: null,
  initialized: false,
  pendingToolPreview: null,

  setOpen: (open) => {
    set({ open })
    if (open) {
      void get()
        .loadConfig()
        .then(() => {
          const config = get().config
          if (config && !config.baseUrl && !config.model) set({ view: 'settings' })
        })
    }
  },
  toggle: () => get().setOpen(!get().open),
  setView: (view) => set({ view }),
  setLayout: (layout) => {
    try {
      localStorage.setItem('mondo:assistant-layout', layout)
    } catch {
      // ignore
    }
    set({ layout })
  },
  setActiveSkill: (skill) => set({ activeSkill: skill }),

  init: () => {
    if (!offAiEvent) offAiEvent = window.mondo.onAiEvent(handleAiEvent)
    set({ initialized: true })
    if (!get().config) void get().loadConfig()
    if (get().sessions.length === 0) void get().loadSessions()
  },

  loadConfig: async () => {
    try {
      const config = await window.mondo.aiGetConfig()
      set({ config })
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) })
    }
  },

  loadSessions: async () => {
    try {
      const payload = await window.mondo.aiLoadSessions()
      let sessions: AssistantSession[] = payload.sessions.map((session) => ({
        ...session,
        messages: session.messages as AssistantMessage[],
      }))
      if (sessions.length === 0) sessions = [createSession()]
      const activeId =
        payload.activeSessionId && sessions.some((s) => s.id === payload.activeSessionId)
          ? payload.activeSessionId
          : sessions[0]!.id
      const active = sessions.find((s) => s.id === activeId) ?? sessions[0]!
      set({
        sessions,
        activeSessionId: active.id,
        messages: active.messages,
      })
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) })
    }
  },

  newSession: () => {
    if (get().running) return
    syncActiveSession()
    const session = createSession()
    set((s) => ({
      sessions: [session, ...s.sessions].slice(0, 30),
      activeSessionId: session.id,
      messages: [],
      view: 'chat',
      error: null,
    }))
    scheduleSave()
  },

  selectSession: (id) => {
    if (get().running) return
    const session = get().sessions.find((s) => s.id === id)
    if (!session) return
    syncActiveSession()
    set({
      activeSessionId: session.id,
      messages: session.messages,
      view: 'chat',
      error: null,
    })
    scheduleSave()
  },

  deleteSession: (id) => {
    if (get().running) return
    const state = get()
    const remaining = state.sessions.filter((s) => s.id !== id)
    if (remaining.length === 0) {
      const session = createSession()
      set({
        sessions: [session],
        activeSessionId: session.id,
        messages: [],
        view: 'sessions',
      })
      scheduleSave()
      return
    }
    if (state.activeSessionId !== id) {
      set({ sessions: remaining })
      scheduleSave()
      return
    }
    const active = remaining[0]!
    set({
      sessions: remaining,
      activeSessionId: active.id,
      messages: active.messages,
      view: 'sessions',
    })
    scheduleSave()
  },

  saveConfig: async (patch) => {
    const config = await window.mondo.aiSaveConfig(patch)
    set({ config, error: null })
    return config
  },

  testConnection: async () => {
    return window.mondo.aiTestConnection()
  },

  clear: () => {
    void get().stop()
    set((s) => ({
      messages: [],
      error: null,
      sessions: s.sessions.map((session) =>
        session.id === s.activeSessionId
          ? { ...session, title: '新对话', messages: [], updatedAt: Date.now() }
          : session,
      ),
    }))
    scheduleSave()
  },

  acceptPendingToolPreview: () => {
    settlePendingToolPreview(true)
  },

  rejectPendingToolPreview: () => {
    settlePendingToolPreview(false)
  },

  stop: async () => {
    abortRequested = true
    settlePendingToolPreview(false)
    const requestId = get().activeRequestId
    if (requestId) await window.mondo.aiAbort(requestId)
    set({ running: false, activeRequestId: null })
  },

  send: async (text) => {
    const content = text.trim()
    if (!content || get().running) return
    await get().loadConfig()
    const config = get().config
    if (!config?.baseUrl || !config.model) {
      set({ view: 'settings', error: '请先配置模型接口地址和模型名。' })
      return
    }

    abortRequested = false
    if (!get().activeSessionId) get().newSession()
    const userMessage: AssistantMessage = {
      id: genId('umsg'),
      role: 'user',
      content,
      createdAt: Date.now(),
    }
    set((s) => ({
      messages: [...s.messages, userMessage],
      running: true,
      error: null,
      view: 'chat',
    }))
    syncActiveSession()

    try {
      const apiMessages: AiChatMessage[] = [
        { role: 'system', content: systemPrompt() },
        ...buildApiMessages(get().messages),
      ]

      for (let turn = 0; turn < 12; turn++) {
        if (abortRequested) break
        const done = await callModel(apiMessages)
        if (done.aborted || abortRequested) break

        apiMessages.push({
          role: 'assistant',
          content: done.content,
          ...(done.toolCalls.length ? { tool_calls: done.toolCalls } : {}),
        })

        if (done.toolCalls.length === 0) break

        for (const call of done.toolCalls) {
          if (abortRequested) break
          const toolName = call.function.name
          const toolArgs = call.function.arguments
          let result: unknown
          if (capabilityRuntime.aiToolRequiresPreview(toolName)) {
            const outcome = (await capabilityRuntime.previewAiTool(
              toolName,
              toolArgs,
            )) as PreviewMondoToolOutcome
            if (outcome.requiresPreview && 'error' in outcome) {
              result = { ok: false, error: outcome.error }
            } else if (
              outcome.requiresPreview &&
              'preview' in outcome &&
              !isToolFailureResult(outcome.result) &&
              outcome.preview.diff.totalChanges > 0
            ) {
              const preview = outcome.preview
              const accepted = await new Promise<boolean>((resolve) => {
                pendingToolPreviewResolve = resolve
                set({
                  pendingToolPreview: {
                    id: genId('tprev'),
                    callId: call.id,
                    toolName,
                    description: preview.description,
                    diff: preview.diff,
                  },
                })
              })
              if (abortRequested) break
              result = accepted
                ? await capabilityRuntime.executeAiTool(toolName, toolArgs)
                : { ok: false, error: '用户已拒绝该操作' }
            } else if (outcome.requiresPreview && 'result' in outcome) {
              // 工具校验失败或没有实际工程变更（例如空操作）：直接作为工具结果返回，无需打扰用户。
              result = outcome.result
            } else {
              result = { ok: false, error: '工具预览失败' }
            }
          } else {
            result = await capabilityRuntime.executeAiTool(toolName, toolArgs)
          }
          const resultText =
            typeof result === 'string' ? result : JSON.stringify(result, null, 2)
          const toolMessage: AssistantMessage = {
            id: genId('tmsg'),
            role: 'tool',
            content: '',
            toolCallId: call.id,
            toolName,
            toolArgs,
            toolResult: resultText,
            createdAt: Date.now(),
          }
          set((s) => ({ messages: [...s.messages, toolMessage] }))
          apiMessages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: resultText,
          })
        }
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) })
    } finally {
      settlePendingToolPreview(false)
      set({ running: false, activeRequestId: null })
      activeMessageId = null
      pending = null
      abortRequested = false
      syncActiveSession()
    }
  },
}))

/** App 启动时调用一次，挂上主进程的流式事件。 */
export function initAssistant(): () => void {
  useAssistantStore.getState().init()
  return () => {
    offAiEvent?.()
    offAiEvent = null
  }
}
