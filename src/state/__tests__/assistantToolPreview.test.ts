import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject, createTrack } from '../../audio/Clip'
import { DEFAULT_UI, useProjectStore } from '../projectStore'
import { transactionService } from '../transactionService'
import { initAssistant, useAssistantStore } from '../assistantStore'

function resetProjectStore(): void {
  const project = createProject()
  project.tracks.push(createTrack(0, 'audio', 'Audio 1'))
  useProjectStore.setState({
    project,
    ui: { ...DEFAULT_UI },
    past: [],
    future: [],
    isDirty: false,
    projectPath: null,
    currentClipId: null,
    selectedClipIds: [],
    currentTrackId: null,
    currentTime: 0,
    arrangeTime: 0,
    isPlaying: false,
    isPaused: false,
    loopStart: null,
    loopEnd: null,
    _lastLabel: null,
    _lastCommitAt: 0,
  })
  useProjectStore.getState().commit('__test_reset__')
  useProjectStore.setState({
    past: [],
    future: [],
    isDirty: false,
    _lastLabel: null,
    _lastCommitAt: 0,
  })
}

let aiEventHandler: ((event: Record<string, unknown>) => void) | null = null
let cleanupAssistant: (() => void) | null = null

function setupWindowMock() {
  const config = {
    baseUrl: 'http://mock.local/v1',
    model: 'mock-model',
    temperature: 0.4,
    maxTokens: 2048,
    systemPrompt: '',
    hasApiKey: false,
    stream: false,
  }
  let aiChatCalls = 0
  const aiChat = vi.fn(async ({ requestId, messages }: { requestId: string; messages: Array<{ role: string }> }) => {
    aiChatCalls += 1
    const toolMessages = messages.filter((message) => message.role === 'tool')
    const emit = (event: Record<string, unknown>) => {
      globalThis.setTimeout(() => {
        aiEventHandler?.({ requestId, ...event })
      }, 0)
    }
    if (toolMessages.length === 0) {
      emit({
        type: 'done',
        content: '准备创建 MIDI 片段',
        toolCalls: [
          {
            id: 'call_1',
            type: 'function',
            function: {
              name: 'midi_create_clip',
              arguments: JSON.stringify({
                bars: 1,
                notes: [{ pitch: 69, start_beat: 0, duration_beats: 1, velocity: 100 }],
              }),
            },
          },
        ],
        finishReason: 'tool_calls',
      })
    } else {
      emit({ type: 'done', content: '已处理', toolCalls: [], finishReason: 'stop' })
    }
    return { ok: true, calls: aiChatCalls }
  })
  const windowMock = {
    mondo: {
      onAiEvent: (cb: (event: Record<string, unknown>) => void) => {
        aiEventHandler = cb
        return () => {
          if (aiEventHandler === cb) aiEventHandler = null
        }
      },
      aiGetConfig: vi.fn(async () => config),
      aiChat,
      aiAbort: vi.fn(async () => true),
      aiSaveSessions: vi.fn(async () => true),
      aiLoadSessions: vi.fn(async () => ({
        version: 1,
        activeSessionId: 'sess_test',
        sessions: [
          { id: 'sess_test', title: '新对话', createdAt: 1, updatedAt: 1, messages: [] },
        ],
      })),
    },
    // scheduleSave 的 400ms 定时器在单测中不实际触发，避免测试结束后访问已清理的 mock window。
    setTimeout: (fn: () => void, ms?: number) =>
      typeof ms === 'number' && ms >= 400 ? 0 : globalThis.setTimeout(fn, ms),
    clearTimeout: (id: number) => globalThis.clearTimeout(id),
  }
  vi.stubGlobal('window', windowMock)
  return { aiChat, windowMock }
}

function resetAssistantStore(): void {
  const session = { id: 'sess_test', title: '新对话', createdAt: 1, updatedAt: 1, messages: [] }
  useAssistantStore.setState({
    open: false,
    view: 'chat',
    layout: 'float',
    messages: [],
    sessions: [session],
    activeSessionId: session.id,
    activeSkill: null,
    config: {
      baseUrl: 'http://mock.local/v1',
      model: 'mock-model',
      temperature: 0.4,
      maxTokens: 2048,
      systemPrompt: '',
      hasApiKey: false,
      stream: false,
    },
    running: false,
    error: null,
    activeRequestId: null,
    initialized: false,
    pendingToolPreview: null,
  })
}

beforeEach(() => {
  resetProjectStore()
  resetAssistantStore()
  aiEventHandler = null
})

afterEach(() => {
  cleanupAssistant?.()
  cleanupAssistant = null
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('R0-Q assistant write-tool preview flow', () => {
  it('waits for acceptance before applying the tool, then executes as one undoable transaction', async () => {
    setupWindowMock()
    cleanupAssistant = initAssistant()
    const logBefore = transactionService.getLog().length

    const sendPromise = useAssistantStore.getState().send('创建一个 MIDI 片段')
    await vi.waitFor(() => {
      expect(useAssistantStore.getState().pendingToolPreview).not.toBeNull()
    })
    const preview = useAssistantStore.getState().pendingToolPreview!
    expect(preview.toolName).toBe('midi_create_clip')
    expect(preview.description.length).toBeGreaterThan(0)
    expect(preview.diff.tracksAdded).toHaveLength(1)
    expect(preview.diff.clipsAdded).toHaveLength(1)
    expect(useAssistantStore.getState().running).toBe(true)

    // 预览阶段尚未写入工程、未写历史、未记 Provenance
    expect(useProjectStore.getState().project.tracks.map((track) => track.name)).toEqual([
      'Audio 1',
    ])
    expect(useProjectStore.getState().project.clips).toHaveLength(0)
    expect(useProjectStore.getState().past).toHaveLength(0)
    expect(transactionService.getLog()).toHaveLength(logBefore)

    useAssistantStore.getState().acceptPendingToolPreview()
    await sendPromise

    const state = useProjectStore.getState()
    expect(state.project.tracks.map((track) => track.name)).toEqual(['Audio 1', 'AI MIDI'])
    expect(state.project.clips).toHaveLength(1)
    expect(state.past).toHaveLength(1)
    expect(transactionService.getLog()).toHaveLength(logBefore + 1)
    expect(useAssistantStore.getState().pendingToolPreview).toBeNull()
    expect(useAssistantStore.getState().running).toBe(false)
    const toolMessage = useAssistantStore
      .getState()
      .messages.find((message) => message.role === 'tool' && message.toolName === 'midi_create_clip')
    expect(toolMessage?.toolResult).toContain('"ok": true')
  })

  it('rejects the preview without modifying the project and informs the model', async () => {
    setupWindowMock()
    cleanupAssistant = initAssistant()
    const logBefore = transactionService.getLog().length

    const sendPromise = useAssistantStore.getState().send('创建一个 MIDI 片段')
    await vi.waitFor(() => {
      expect(useAssistantStore.getState().pendingToolPreview).not.toBeNull()
    })
    useAssistantStore.getState().rejectPendingToolPreview()
    await sendPromise

    expect(useProjectStore.getState().project.tracks.map((track) => track.name)).toEqual([
      'Audio 1',
    ])
    expect(useProjectStore.getState().project.clips).toHaveLength(0)
    expect(useProjectStore.getState().past).toHaveLength(0)
    expect(transactionService.getLog()).toHaveLength(logBefore)
    const toolMessage = useAssistantStore
      .getState()
      .messages.find((message) => message.role === 'tool' && message.toolName === 'midi_create_clip')
    expect(toolMessage?.toolResult).toContain('用户已拒绝该操作')
    expect(useAssistantStore.getState().pendingToolPreview).toBeNull()
    expect(useAssistantStore.getState().running).toBe(false)
  })

  it('settles a pending preview as rejected when the user stops generation', async () => {
    setupWindowMock()
    cleanupAssistant = initAssistant()

    const sendPromise = useAssistantStore.getState().send('创建一个 MIDI 片段')
    await vi.waitFor(() => {
      expect(useAssistantStore.getState().pendingToolPreview).not.toBeNull()
    })
    await useAssistantStore.getState().stop()
    await sendPromise

    expect(useAssistantStore.getState().pendingToolPreview).toBeNull()
    expect(useAssistantStore.getState().running).toBe(false)
    expect(useProjectStore.getState().project.clips).toHaveLength(0)
    expect(useProjectStore.getState().past).toHaveLength(0)
  })
})
