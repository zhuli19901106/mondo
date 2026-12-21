import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useAssistantStore } from '../state/assistantStore'
import type { AiConfigPatch, AiModelEntry, AiPublicConfig, SkillEntry } from '../api/mondoApi'
import { capabilityRuntime } from '../capabilities/runtimeRegistry'
import { Icon } from './Icon'
import { AssistantMarkdown } from './AssistantMarkdown'
import { AssistantToolCard } from './AssistantToolCard'
import { AssistantToolPreviewCard } from './AssistantToolPreviewCard'

const SUGGESTIONS = [
  '概括一下当前工程',
  '新建一个 4 小节 MIDI 鼓点',
  '把播放头移到第 5 小节',
  '打开节拍器，设成 4/4 强弱弱弱',
  '试听当前工程',
  '分析当前混音',
]

function estimateTokens(text: string): number {
  let cjk = 0
  let other = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    const isCjk =
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    if (isCjk) cjk++
    else other++
  }
  return Math.ceil(cjk / 1.5 + other / 4)
}

function formatTokens(value: number): string {
  if (value >= 1000000) return `${(value / 1000000).toFixed(1)}M`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}K`
  return `${value}`
}

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeStored(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore
  }
}

interface FloatPos {
  x: number
  y: number
}
interface FloatSize {
  w: number
  h: number
}

function contextBreakdown(
  messages: ReturnType<typeof useAssistantStore.getState>['messages'],
  config: AiPublicConfig | null,
  skillContent = '',
) {
  let dialog = ''
  let toolResults = ''
  let toolCalls = ''
  for (const m of messages) {
    if (m.role === 'tool') toolResults += m.toolResult ?? ''
    else dialog += m.content ?? ''
    toolCalls += (m.toolArgs ?? '') + JSON.stringify(m.toolCalls ?? [])
  }
  const system = estimateTokens('你是 Mondo 的内置音乐制作助手。'.repeat(30) + (config?.systemPrompt ?? ''))
  const tools = estimateTokens(JSON.stringify(capabilityRuntime.listAiToolDefinitions()))
  const skill = estimateTokens(skillContent)
  const result = {
    dialog: estimateTokens(dialog),
    toolResults: estimateTokens(toolResults),
    toolCalls: estimateTokens(toolCalls),
    system,
    tools,
    skill,
    total: 0,
  }
  result.total = result.dialog + result.toolResults + result.toolCalls + result.system + result.tools + result.skill
  return result
}

function formatSessionTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

function configForm(config: AiPublicConfig | null) {
  return {
    baseUrl: config?.baseUrl ?? '',
    model: config?.model ?? '',
    temperature: config?.temperature ?? 0.4,
    maxTokens: config?.maxTokens ?? 2048,
    systemPrompt: config?.systemPrompt ?? '',
    apiKey: '',
  }
}

export function AssistantPanel() {
  const open = useAssistantStore((s) => s.open)
  const view = useAssistantStore((s) => s.view)
  const layout = useAssistantStore((s) => s.layout)
  const messages = useAssistantStore((s) => s.messages)
  const sessions = useAssistantStore((s) => s.sessions)
  const activeSessionId = useAssistantStore((s) => s.activeSessionId)
  const activeSkill = useAssistantStore((s) => s.activeSkill)
  const config = useAssistantStore((s) => s.config)
  const running = useAssistantStore((s) => s.running)
  const error = useAssistantStore((s) => s.error)
  const pendingToolPreview = useAssistantStore((s) => s.pendingToolPreview)
  const acceptPendingToolPreview = useAssistantStore((s) => s.acceptPendingToolPreview)
  const rejectPendingToolPreview = useAssistantStore((s) => s.rejectPendingToolPreview)
  const setOpen = useAssistantStore((s) => s.setOpen)
  const setView = useAssistantStore((s) => s.setView)
  const setLayout = useAssistantStore((s) => s.setLayout)
  const setActiveSkill = useAssistantStore((s) => s.setActiveSkill)
  const send = useAssistantStore((s) => s.send)
  const stop = useAssistantStore((s) => s.stop)
  const clear = useAssistantStore((s) => s.clear)
  const newSession = useAssistantStore((s) => s.newSession)
  const selectSession = useAssistantStore((s) => s.selectSession)
  const deleteSession = useAssistantStore((s) => s.deleteSession)
  const saveConfig = useAssistantStore((s) => s.saveConfig)
  const testConnection = useAssistantStore((s) => s.testConnection)

  const [input, setInput] = useState('')
  const [form, setForm] = useState(() => configForm(config))
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [testState, setTestState] = useState<string>('')
  const [models, setModels] = useState<AiModelEntry[]>([])
  const [probing, setProbing] = useState(false)
  const [modelError, setModelError] = useState('')
  const [userSkills, setUserSkills] = useState<SkillEntry[]>([])
  const [skillError, setSkillError] = useState('')
  const [contextOpen, setContextOpen] = useState(false)
  const [skillsOpen, setSkillsOpen] = useState(false)
  const [modelContextWindow, setModelContextWindow] = useState(0)
  const [floatPos, setFloatPos] = useState<FloatPos | null>(() => readStored<FloatPos | null>('mondo:assistant-float-pos', null))
  const [floatSize, setFloatSize] = useState<FloatSize>(() => readStored<FloatSize>('mondo:assistant-float-size', { w: 390, h: 620 }))
  const [dockWidth, setDockWidth] = useState(() => readStored<number>('mondo:assistant-dock-width', 430))
  const [interaction, setInteraction] = useState<
    | { kind: 'move'; startX: number; startY: number; origX: number; origY: number }
    | { kind: 'float-resize'; startX: number; startY: number; origW: number; origH: number }
    | { kind: 'dock-resize'; startX: number; origW: number }
    | null
  >(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!interaction) return
    const onMove = (e: PointerEvent) => {
      if (interaction.kind === 'move') {
        const maxX = Math.max(0, window.innerWidth - floatSize.w)
        const maxY = Math.max(0, window.innerHeight - 80)
        const x = Math.min(maxX, Math.max(0, interaction.origX + e.clientX - interaction.startX))
        const y = Math.min(maxY, Math.max(0, interaction.origY + e.clientY - interaction.startY))
        const next = { x, y }
        setFloatPos(next)
        writeStored('mondo:assistant-float-pos', next)
      } else if (interaction.kind === 'float-resize') {
        const w = Math.min(Math.max(320, window.innerWidth - 20), Math.max(320, interaction.origW + e.clientX - interaction.startX))
        const h = Math.min(Math.max(320, window.innerHeight - 40), Math.max(320, interaction.origH + e.clientY - interaction.startY))
        const next = { w, h }
        setFloatSize(next)
        writeStored('mondo:assistant-float-size', next)
      } else {
        const w = Math.min(820, Math.max(320, interaction.origW - (e.clientX - interaction.startX)))
        setDockWidth(w)
        writeStored('mondo:assistant-dock-width', w)
      }
    }
    const onUp = () => setInteraction(null)
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [interaction, floatSize.w, floatSize.h])

  useEffect(() => {
    if (view === 'settings') setForm(configForm(config))
  }, [view, config])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [messages, running])

  useEffect(() => {
    if (open && view === 'chat') inputRef.current?.focus()
  }, [open, view])

  useEffect(() => {
    if (!skillsOpen) return
    if (typeof window.mondo.skillsList !== 'function') {
      setSkillError('技能加载需要重启 dev 后生效。')
      return
    }
    let cancelled = false
    void window.mondo
      .skillsList()
      .then((list) => {
        if (!cancelled) {
          setUserSkills(list)
          setSkillError('')
        }
      })
      .catch((err) => {
        if (!cancelled) setSkillError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [skillsOpen])

  const configured = !!(config?.baseUrl && config?.model)
  const modelLabel = useMemo(() => config?.model || '未配置模型', [config?.model])
  const usage = useMemo(
    () => contextBreakdown(messages, config, activeSkill?.content ?? ''),
    [messages, config, activeSkill],
  )
  const usagePct = modelContextWindow > 0 ? Math.min(1, usage.total / modelContextWindow) : 0

  const panelStyle: CSSProperties =
    layout === 'docked'
      ? { width: dockWidth, left: 'auto', right: 0, top: 72, bottom: 60 }
      : {
          width: floatSize.w,
          height: floatSize.h,
          bottom: 'auto',
          ...(floatPos
            ? { left: floatPos.x, top: floatPos.y, right: 'auto' }
            : {}),
        }

  const startMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (layout !== 'float') return
    const target = e.target as HTMLElement
    if (target.closest('button,input,textarea,select,a')) return
    const rect = e.currentTarget.getBoundingClientRect()
    const pos = floatPos ?? { x: rect.left, y: rect.top }
    if (!floatPos) setFloatPos(pos)
    setInteraction({
      kind: 'move',
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    })
    e.preventDefault()
  }

  const startFloatResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setInteraction({
      kind: 'float-resize',
      startX: e.clientX,
      startY: e.clientY,
      origW: floatSize.w,
      origH: floatSize.h,
    })
  }

  const startDockResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    setInteraction({ kind: 'dock-resize', startX: e.clientX, origW: dockWidth })
  }

  if (!open) return null

  const submit = () => {
    const text = input.trim()
    if (!text || running) return
    setInput('')
    void send(text)
  }

  const handleSave = async () => {
    setSaveState('saving')
    try {
      const patch: AiConfigPatch = {
        baseUrl: form.baseUrl,
        model: form.model,
        temperature: form.temperature,
        maxTokens: form.maxTokens,
        systemPrompt: form.systemPrompt,
      }
      if (form.apiKey.trim()) patch.apiKey = form.apiKey.trim()
      await saveConfig(patch)
      setSaveState('saved')
      setForm((f) => ({ ...f, apiKey: '' }))
    } catch {
      setSaveState('error')
    }
  }

  const handleTest = async () => {
    setTestState('正在测试…')
    try {
      await handleSave()
      const result = await testConnection()
      setTestState(result.message)
    } catch (err) {
      setTestState(err instanceof Error ? err.message : String(err))
    }
  }

  const handleProbeModels = async () => {
    if (typeof window.mondo.aiListModels !== 'function') {
      setModelError('模型探测需要重启 dev 后生效。')
      return
    }
    setProbing(true)
    setModelError('')
    try {
      await handleSave()
      const result = await window.mondo.aiListModels()
      if (!result.ok) {
        setModels([])
        setModelError(result.message ?? '探测失败')
      } else {
        setModels(result.models)
        if (result.models.length === 0) setModelError(result.message ?? '接口返回空列表')
      }
    } catch (err) {
      setModelError(err instanceof Error ? err.message : String(err))
    } finally {
      setProbing(false)
    }
  }

  const loadUserSkill = async (entry: SkillEntry) => {
    if (typeof window.mondo.skillsRead !== 'function') {
      setSkillError('技能加载需要重启 dev 后生效。')
      return
    }
    try {
      const skill = await window.mondo.skillsRead(entry.id)
      if (!skill) {
        setSkillError(`读取技能失败：${entry.id}`)
        return
      }
      setActiveSkill({ id: skill.id, name: skill.name, content: skill.content })
      setSkillError('')
      setSkillsOpen(false)
      requestAnimationFrame(() => inputRef.current?.focus())
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <aside
      className={`assistant-panel ${layout} ${interaction?.kind === 'move' ? 'dragging' : ''}`}
      style={panelStyle}
    >
      {layout === 'docked' ? (
        <div className="assistant-dock-resize" onPointerDown={startDockResize} title="拖动调整宽度" />
      ) : (
        <div className="assistant-float-resize" onPointerDown={startFloatResize} title="拖动调整大小" />
      )}
      <div className="assistant-header" onPointerDown={startMove}>
        <div className="assistant-heading">
          <span className="assistant-grip" title={layout === 'float' ? '拖动窗口' : undefined}>
            {layout === 'float' ? '⠿' : '✦'}
          </span>
          <div>
            <div className="assistant-title">Mondo 助手</div>
            <div className="assistant-model" title={modelLabel}>
              {modelLabel}
            </div>
          </div>
        </div>
        <div className="assistant-head-actions">
          <button
            className={layout === 'float' ? 'active' : ''}
            title="浮动窗口（可拖动、可调整大小）"
            onClick={() => setLayout('float')}
          >
            ◱
          </button>
          <button
            className={layout === 'docked' ? 'active' : ''}
            title="嵌入右侧（可调整宽度）"
            onClick={() => setLayout('docked')}
          >
            ▣
          </button>
          <button
            className={view === 'sessions' ? 'active' : ''}
            title="会话历史"
            onClick={() => setView(view === 'sessions' ? 'chat' : 'sessions')}
          >
            <Icon name="history" size={14} />
          </button>
          <button
            className={view === 'settings' ? 'active' : ''}
            title="模型设置"
            onClick={() => setView(view === 'settings' ? 'chat' : 'settings')}
          >
            ⚙
          </button>
          <button title="清空当前对话" onClick={() => clear()}>
            <Icon name="trash" size={13} />
          </button>
          <button title="关闭助手（Ctrl+Shift+A）" onClick={() => setOpen(false)}>
            ×
          </button>
        </div>
      </div>

      {view === 'settings' ? (
        <div className="assistant-settings">
          <p className="assistant-settings-hint">
            兼容 OpenAI 的 <code>/chat/completions</code> 接口，例如 OpenAI、DeepSeek、
            自建网关或本地模型服务。密钥保存在 <code>~/.mondo/ai.json</code>，优先使用系统安全存储加密。
          </p>

          <label className="assistant-field">
            <span>接口地址</span>
            <input
              value={form.baseUrl}
              placeholder="https://api.deepseek.com/v1"
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
            />
          </label>

          <label className="assistant-field">
            <span>模型名</span>
            <div className="assistant-model-row">
              <input
                value={form.model}
                placeholder="deepseek-chat"
                onChange={(e) => setForm({ ...form, model: e.target.value })}
              />
              <button
                type="button"
                className="assistant-probe-btn"
                onClick={() => void handleProbeModels()}
                disabled={probing}
              >
                {probing ? '探测中…' : '探测模型'}
              </button>
            </div>
          </label>
          {models.length > 0 && (
            <div className="assistant-model-list">
              <div className="assistant-model-list-head">
                <span>可用模型（{models.length}）</span>
                <button type="button" onClick={() => setModels([])}>收起</button>
              </div>
              {models.map((m) => (
                <button
                  type="button"
                  key={m.id}
                  className={form.model === m.id ? 'active' : ''}
                  onClick={() => {
                    setForm((f) => ({ ...f, model: m.id }))
                    setModelContextWindow(m.contextWindow ?? 0)
                  }}
                  title={m.name && m.name !== m.id ? m.name : m.id}
                >
                  <span>{m.id}</span>
                  {m.contextWindow ? <small>{formatTokens(m.contextWindow)} ctx</small> : null}
                </button>
              ))}
            </div>
          )}
          {modelError && <div className="assistant-model-error">{modelError}</div>}

          <label className="assistant-field">
            <span>API Key</span>
            <input
              type="password"
              value={form.apiKey}
              placeholder={config?.hasApiKey ? '已保存，留空则不修改' : '填 API Key；本地模型可留空'}
              onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
            />
          </label>

          <div className="assistant-field-row">
            <label className="assistant-field">
              <span>温度 {form.temperature.toFixed(1)}</span>
              <input
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={form.temperature}
                onChange={(e) => setForm({ ...form, temperature: Number(e.target.value) })}
              />
            </label>
            <label className="assistant-field narrow">
              <span>最大 tokens</span>
              <input
                type="number"
                min={1}
                max={128000}
                value={form.maxTokens}
                onChange={(e) => setForm({ ...form, maxTokens: Number(e.target.value) })}
              />
            </label>
          </div>

          <label className="assistant-field">
            <span>附加系统提示（可选）</span>
            <textarea
              rows={3}
              value={form.systemPrompt}
              placeholder="例如：你是我的编曲搭档，优先给出可执行的 MIDI 方案。"
              onChange={(e) => setForm({ ...form, systemPrompt: e.target.value })}
            />
          </label>

          <div className="assistant-settings-actions">
            <button className="assistant-primary" onClick={() => void handleSave()}>
              {saveState === 'saving' ? '保存中…' : '保存'}
            </button>
            <button onClick={() => void handleTest()}>测试连接</button>
            {config?.hasApiKey && (
              <button
                className="assistant-link-btn"
                onClick={() => {
                  void saveConfig({ clearApiKey: true })
                  setForm((f) => ({ ...f, apiKey: '' }))
                }}
              >
                清除 Key
              </button>
            )}
          </div>
          {saveState === 'saved' && <div className="assistant-ok">已保存</div>}
          {saveState === 'error' && <div className="assistant-error">保存失败</div>}
          {testState && <div className="assistant-test">{testState}</div>}
        </div>
      ) : view === 'sessions' ? (
        <div className="assistant-sessions">
          <div className="assistant-sessions-head">
            <div>
              <div className="assistant-sessions-title">会话历史</div>
              <div className="assistant-sessions-sub">{sessions.length} 个对话</div>
            </div>
            <button
              className="assistant-primary"
              onClick={() => newSession()}
              disabled={running}
            >
              ＋ 新建对话
            </button>
          </div>
          {sessions.map((session) => (
            <div
              key={session.id}
              className={`assistant-session-row ${
                session.id === activeSessionId ? 'active' : ''
              }`}
              onClick={() => {
                if (!running) selectSession(session.id)
              }}
            >
              <div className="assistant-session-main">
                <div className="assistant-session-title" title={session.title}>
                  {session.title}
                </div>
                <div className="assistant-session-meta">
                  {formatSessionTime(session.updatedAt)} · {session.messages.length} 条
                </div>
              </div>
              <button
                className="assistant-session-delete"
                title="删除会话"
                disabled={running}
                onClick={(e) => {
                  e.stopPropagation()
                  if (!running) deleteSession(session.id)
                }}
              >
                <Icon name="trash" size={12} />
              </button>
            </div>
          ))}
          {sessions.length === 0 && (
            <div className="assistant-empty">
              <p>还没有会话。新建一个开始。</p>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="assistant-messages" ref={scrollRef}>
            {messages.length === 0 && (
              <div className="assistant-empty">
                <div className="assistant-empty-title">让助手直接操作当前工程</div>
                <p>可以问工程状态、改速度、建轨道、写 MIDI、调节拍器，或者让它先给你一个方案。</p>
                <div className="assistant-suggestions">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} onClick={() => void send(s)} disabled={running}>
                      {s}
                    </button>
                  ))}
                </div>
                {!configured && (
                  <button
                    className="assistant-configure"
                    onClick={() => setView('settings')}
                  >
                    先配置模型 API
                  </button>
                )}
              </div>
            )}

            {messages.map((m) => {
              if (m.role === 'tool') {
                return <AssistantToolCard key={m.id} message={m} />
              }
              return (
                <div className={`assistant-msg ${m.role} ${m.streaming ? 'streaming' : ''}`} key={m.id}>
                  {m.content ? (
                    <AssistantMarkdown
                      text={m.content}
                      variant={m.role === 'user' ? 'user' : 'assistant'}
                    />
                  ) : (
                    <div className="assistant-msg-text">{m.streaming ? '…' : ''}</div>
                  )}
                  {m.toolCalls?.length ? (
                    <div className="assistant-tool-names">
                      {m.toolCalls.map((tc) => (
                        <span key={tc.id}>{tc.function.name}</span>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            })}

            {pendingToolPreview && (
              <AssistantToolPreviewCard
                preview={pendingToolPreview}
                onAccept={acceptPendingToolPreview}
                onReject={rejectPendingToolPreview}
              />
            )}

            {running && (
              <div className="assistant-running">
                <span className="assistant-pulse" />
                {pendingToolPreview ? '等待确认工具操作…' : '正在处理…'}
              </div>
            )}
            {error && <div className="assistant-error">{error}</div>}
          </div>

          <div className="assistant-composer">
            <textarea
              ref={inputRef}
              rows={2}
              value={input}
              placeholder={
                configured
                  ? '告诉助手要做什么…（Enter 发送，Shift+Enter 换行）'
                  : '先配置模型 API，或直接在右上角设置里填写'
              }
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  submit()
                }
              }}
            />
            <div className="assistant-composer-actions">
              <div className="assistant-composer-meta">
                <button
                  type="button"
                  className="assistant-model-chip"
                  title="打开模型设置"
                  onClick={() => setView('settings')}
                >
                  <span className={`assistant-status-dot ${configured ? 'on' : ''}`} />
                  <span>{modelLabel}</span>
                </button>
                <button
                  type="button"
                  className={`assistant-context-btn ${contextOpen ? 'active' : ''}`}
                  title="上下文用量（估算）"
                  onClick={() => {
                    setContextOpen((v) => !v)
                    setSkillsOpen(false)
                  }}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true">
                    <circle cx="8" cy="8" r="5.6" className="ring-bg" />
                    <circle
                      cx="8"
                      cy="8"
                      r="5.6"
                      className="ring-fg"
                      strokeDasharray={`${(usagePct || 0.03) * 35.2} 35.2`}
                    />
                  </svg>
                  <span>~{formatTokens(usage.total)}</span>
                </button>
                <div className={`assistant-skill-chip ${activeSkill ? 'loaded' : ''}`}>
                  <button
                    type="button"
                    className={`assistant-skill-btn ${skillsOpen || activeSkill ? 'active' : ''}`}
                    title={activeSkill ? `已加载技能：${activeSkill.name}` : '加载技能'}
                    onClick={() => {
                      setSkillsOpen((v) => !v)
                      setContextOpen(false)
                    }}
                  >
                    {activeSkill ? `技能：${activeSkill.name}` : '技能'}
                  </button>
                  {activeSkill ? (
                    <button
                      type="button"
                      className="assistant-skill-x"
                      title="卸载技能"
                      onClick={() => setActiveSkill(null)}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              </div>
              {running ? (
                <button className="assistant-stop" onClick={() => void stop()}>
                  停止
                </button>
              ) : (
                <button
                  className="assistant-primary"
                  onClick={submit}
                  disabled={!input.trim()}
                >
                  发送
                </button>
              )}
            </div>

            {contextOpen && (
              <div className="assistant-popover assistant-context-popover">
                <div className="assistant-popover-head">
                  <span>上下文用量</span>
                  <button type="button" title="关闭上下文用量" onClick={() => setContextOpen(false)}>×</button>
                </div>
                <div className="assistant-context-total">
                  约 <strong>{formatTokens(usage.total)}</strong> tokens
                  {modelContextWindow > 0 ? (
                    <span> / {formatTokens(modelContextWindow)}</span>
                  ) : (
                    <span className="muted"> · 窗口大小未配置</span>
                  )}
                </div>
                <div className="assistant-context-bar">
                  <span style={{ width: `${Math.max(2, usagePct * 100)}%` }} />
                </div>
                <div className="assistant-context-rows">
                  <div><span>工具结果</span><strong>{formatTokens(usage.toolResults)}</strong></div>
                  <div><span>对话消息</span><strong>{formatTokens(usage.dialog)}</strong></div>
                  <div><span>工具调用</span><strong>{formatTokens(usage.toolCalls)}</strong></div>
                  <div><span>系统提示</span><strong>{formatTokens(usage.system)}</strong></div>
                  <div><span>技能</span><strong>{formatTokens(usage.skill)}</strong></div>
                  <div><span>工具定义与其他</span><strong>{formatTokens(usage.tools)}</strong></div>
                </div>
                <div className="assistant-context-note">按字符估算；实际以模型 tokenizer 为准。</div>
              </div>
            )}

            {skillsOpen && (
              <div className="assistant-popover assistant-skills-popover">
                <div className="assistant-popover-head">
                  <span>技能</span>
                  <button type="button" title="关闭技能列表" onClick={() => setSkillsOpen(false)}>×</button>
                </div>
                {activeSkill ? (
                  <div className="assistant-active-skill">
                    <div>
                      <span>已加载技能</span>
                      <strong>{activeSkill.name}</strong>
                    </div>
                    <button type="button" onClick={() => setActiveSkill(null)}>卸载</button>
                  </div>
                ) : (
                  <div className="assistant-skills-note">
                    当前未加载技能。加载后，本对话后续消息都会把这个技能作为系统上下文，不是一次性工具调用。
                  </div>
                )}
                {activeSkill ? (
                  <div className="assistant-active-skill-hint">
                    本对话后续消息都会带上它，直到卸载。
                  </div>
                ) : null}
                {userSkills.length > 0 ? (
                  <>
                    <div className="assistant-skill-section-title">我的技能</div>
                    {userSkills.map((skill) => (
                      <button
                        type="button"
                        key={skill.id}
                        className={`assistant-skill-item ${activeSkill?.id === skill.id ? 'active' : ''}`}
                        onClick={() => void loadUserSkill(skill)}
                      >
                        <span>{skill.name}</span>
                        <small>{skill.description || skill.summary || skill.id}</small>
                      </button>
                    ))}
                  </>
                ) : (
                  <div className="assistant-skills-empty">
                    没有找到用户技能。把 <code>SKILL.md</code> 放到
                    <code>~/.mondo/skills/&lt;id&gt;/</code> 后重新打开这里。
                  </div>
                )}
                {skillError ? <div className="assistant-model-error">{skillError}</div> : null}
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  )
}
