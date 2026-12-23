import { useEffect, useState } from 'react'
import type {
  SpeechProviderInput,
  SpeechProviderKind,
  SpeechProviderPublic,
} from '../api/speechApi'

interface Draft {
  id?: string
  name: string
  kind: SpeechProviderKind
  baseUrl: string
  region: string
  workspaceId: string
  model: string
  ttsModel: string
  voice: string
  language: string
  timeoutMs: string
  enabled: boolean
  defaultAsr: boolean
  defaultTts: boolean
  preferAsync: boolean
  apiKey: string
  secretKey: string
  clearApiKey: boolean
  clearSecretKey: boolean
}

const KIND_LABELS: Record<SpeechProviderKind, string> = {
  mock: '本地模拟（离线）',
  'openai-compatible': 'OpenAI 兼容音频',
  'tencent-cloud': '腾讯云语音',
  'aliyun-dashscope': '阿里云百炼 / 千问',
}

function emptyDraft(): Draft {
  return {
    name: 'OpenAI 兼容语音服务',
    kind: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    region: '',
    workspaceId: '',
    model: 'whisper-1',
    ttsModel: 'tts-1',
    voice: 'alloy',
    language: 'zh-CN',
    timeoutMs: '60000',
    enabled: true,
    defaultAsr: false,
    defaultTts: false,
    preferAsync: false,
    apiKey: '',
    secretKey: '',
    clearApiKey: false,
    clearSecretKey: false,
  }
}

function draftFromProvider(provider: SpeechProviderPublic): Draft {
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
    timeoutMs: String(provider.timeoutMs),
    enabled: provider.enabled,
    defaultAsr: provider.defaultAsr,
    defaultTts: provider.defaultTts,
    preferAsync: provider.preferAsync,
    apiKey: '',
    secretKey: '',
    clearApiKey: false,
    clearSecretKey: false,
  }
}

export function SpeechServicePanel() {
  const [providers, setProviders] = useState<SpeechProviderPublic[]>([])
  const [draft, setDraft] = useState<Draft>(() => emptyDraft())
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = async () => {
    try {
      const list = await window.mondo.speechListProviders()
      setProviders(list)
    } catch (err) {
      setMessage(`读取语音服务配置失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  const save = async () => {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const input: SpeechProviderInput = {
        ...(draft.id ? { id: draft.id } : {}),
        name: draft.name,
        kind: draft.kind,
        baseUrl: draft.baseUrl,
        region: draft.region,
        workspaceId: draft.workspaceId,
        model: draft.model,
        ttsModel: draft.ttsModel,
        voice: draft.voice,
        language: draft.language,
        timeoutMs: Number(draft.timeoutMs) || 60000,
        enabled: draft.enabled,
        defaultAsr: draft.defaultAsr,
        defaultTts: draft.defaultTts,
        preferAsync: draft.preferAsync,
        ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
        ...(draft.secretKey.trim() ? { secretKey: draft.secretKey.trim() } : {}),
        ...(draft.clearApiKey ? { clearApiKey: true } : {}),
        ...(draft.clearSecretKey ? { clearSecretKey: true } : {}),
      }
      const saved = await window.mondo.speechSaveProvider(input)
      setDraft(draftFromProvider(saved))
      await load()
      setMessage(`已保存语音服务：${saved.name}`)
    } catch (err) {
      setMessage(`保存语音服务失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id: string) => {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const list = await window.mondo.speechDeleteProvider(id)
      setProviders(list)
      if (draft.id === id) setDraft(emptyDraft())
      setMessage('已删除语音服务配置')
    } catch (err) {
      setMessage(`删除语音服务失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const test = async (id: string) => {
    if (busy) return
    setBusy(true)
    setMessage(null)
    try {
      const result = await window.mondo.speechTestProvider(id)
      setMessage(result.message)
    } catch (err) {
      setMessage(`测试语音服务失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-speech-panel>
      <div className="pref-section-title">语音服务（ASR / TTS）</div>
      <p className="pref-hint">
        独立于 AI 助手；离线本地模拟默认可用（不识别真实语音/TTS 生成提示音），也可配置 OpenAI 兼容音频接口（可指向本地网关或本地 Whisper 服务）。
        仅在点击测试或执行识别/合成时发送对应音频/文本；密钥只在主进程使用，优先系统 safeStorage 加密，不可用时明确降级本地编码，不写入工程、不回传渲染进程。
      </p>
      <div className="pref-actions">
        <button
          type="button"
          data-speech-new
          disabled={busy}
          onClick={() => {
            setDraft(emptyDraft())
            setMessage('新建语音服务配置（未保存）')
          }}
        >
          新增服务
        </button>
        <button type="button" disabled={busy} onClick={() => void load()}>
          刷新
        </button>
      </div>
      <div className="speech-provider-list" data-speech-provider-list>
        {providers.map((provider) => (
          <div
            className={`speech-provider-card${draft.id === provider.id ? ' active' : ''}`}
            data-speech-provider
            data-speech-provider-id={provider.id}
            data-speech-provider-kind={provider.kind}
            key={provider.id}
          >
            <div className="speech-provider-head">
              <strong>{provider.name}</strong>
              <span className="pref-hint">
                {KIND_LABELS[provider.kind]}
                {provider.enabled ? '' : ' · 已停用'}
                {provider.defaultAsr ? ' · 默认 ASR' : ''}
                {provider.defaultTts ? ' · 默认 TTS' : ''}
              </span>
            </div>
            <div className="pref-hint">
              {provider.kind === 'openai-compatible'
                ? `${provider.baseUrl || '未配置 URL'} · ASR ${provider.model || '-'} · TTS ${provider.ttsModel || '-'} / ${provider.voice || '-'}`
                : provider.kind === 'tencent-cloud'
                  ? `${provider.region || 'ap-guangzhou'} · ASR ${provider.model || '-'} · TTS ${provider.voice || '-'}`
                  : provider.kind === 'aliyun-dashscope'
                    ? `${provider.workspaceId || '默认业务空间'} · ASR ${provider.model || '-'} · TTS ${provider.ttsModel || '-'} / ${provider.voice || '-'}`
                    : `${provider.model} / ${provider.ttsModel}`}
            </div>
            <div className="pref-hint">
              {provider.kind === 'tencent-cloud'
                ? `SecretId：${provider.hasApiKey ? provider.secretIdMasked : '未配置'} · SecretKey：${provider.hasSecretKey ? provider.secretKeyMasked : '未配置'}`
                : `密钥：${provider.hasApiKey ? provider.apiKeyMasked : '未配置'}`}
              {provider.secretStorage === 'fallback'
                ? '（系统加密不可用，已降级本地编码保存）'
                : provider.secretStorage === 'safeStorage'
                  ? '（safeStorage 加密）'
                  : ''}
            </div>
            <div className="pref-actions">
              <button
                type="button"
                data-speech-provider-action="edit"
                disabled={busy}
                onClick={() => {
                  setDraft(draftFromProvider(provider))
                  setMessage(`编辑语音服务：${provider.name}`)
                }}
              >
                编辑
              </button>
              <button
                type="button"
                data-speech-provider-action="test"
                disabled={busy}
                onClick={() => void test(provider.id)}
              >
                测试连接
              </button>
              <button
                type="button"
                data-speech-provider-action="delete"
                disabled={busy}
                onClick={() => void remove(provider.id)}
              >
                删除
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="pref-section-title">{draft.id ? '编辑语音服务' : '新增语音服务'}</div>
      <div className="speech-provider-form" data-speech-form>
        <label className="pref-check">
          <span>名称</span>
          <input
            type="text"
            data-speech-field="name"
            value={draft.name}
            disabled={busy}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </label>
        <label className="pref-check">
          <span>类型</span>
          <select
            data-speech-field="kind"
            value={draft.kind}
            disabled={busy}
            onChange={(event) => {
              const kind = event.target.value as SpeechProviderKind
              const presets: Record<SpeechProviderKind, Partial<Draft>> = {
                mock: { name: '本地模拟（离线）', model: 'mock-asr', ttsModel: 'mock-tts', voice: 'mock-tone' },
                'openai-compatible': {
                  name: 'OpenAI 兼容语音服务',
                  baseUrl: draft.baseUrl || 'https://api.openai.com/v1',
                  model: 'whisper-1',
                  ttsModel: 'tts-1',
                  voice: 'alloy',
                },
                'tencent-cloud': {
                  name: '腾讯云语音',
                  baseUrl: '',
                  region: 'ap-guangzhou',
                  model: '16k_zh',
                  ttsModel: 'tts-basic',
                  voice: '101001',
                },
                'aliyun-dashscope': {
                  name: '阿里云百炼语音',
                  baseUrl: 'https://dashscope.aliyuncs.com',
                  region: '',
                  workspaceId: '',
                  model: 'qwen3-asr-flash',
                  ttsModel: 'qwen-tts',
                  voice: 'Cherry',
                },
              }
              setDraft({ ...draft, ...presets[kind], kind })
            }}
          >
            <option value="openai-compatible">OpenAI 兼容音频接口</option>
            <option value="tencent-cloud">腾讯云语音（SecretId / SecretKey）</option>
            <option value="aliyun-dashscope">阿里云百炼 / 千问（DashScope）</option>
            <option value="mock">本地模拟（离线）</option>
          </select>
        </label>
        {draft.kind === 'openai-compatible' || draft.kind === 'aliyun-dashscope' ? (
          <label className="pref-check">
            <span>Base URL</span>
            <input
              type="text"
              data-speech-field="baseUrl"
              value={draft.baseUrl}
              disabled={busy}
              placeholder={draft.kind === 'aliyun-dashscope' ? 'https://dashscope.aliyuncs.com' : 'https://api.openai.com/v1'}
              onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
            />
          </label>
        ) : null}
        {draft.kind === 'tencent-cloud' ? (
          <>
            <label className="pref-check">
              <span>地域（Region）</span>
              <input
                type="text"
                data-speech-field="region"
                value={draft.region}
                disabled={busy}
                placeholder="ap-guangzhou"
                onChange={(event) => setDraft({ ...draft, region: event.target.value })}
              />
            </label>
            <label className="pref-check">
              <span>自定义接口地址（可选；本地 mock 测试用）</span>
              <input
                type="text"
                data-speech-field="baseUrl"
                value={draft.baseUrl}
                disabled={busy}
                placeholder="留空使用官方 https://asr.tencentcloudapi.com"
                onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })}
              />
            </label>
          </>
        ) : null}
        {draft.kind === 'aliyun-dashscope' ? (
          <label className="pref-check">
            <span>业务空间 WorkspaceId（可选）</span>
            <input
              type="text"
              data-speech-field="workspaceId"
              value={draft.workspaceId}
              disabled={busy}
              onChange={(event) => setDraft({ ...draft, workspaceId: event.target.value })}
            />
          </label>
        ) : null}
        <label className="pref-check">
          <span>ASR 模型</span>
          <input
            type="text"
            data-speech-field="model"
            value={draft.model}
            disabled={busy}
            onChange={(event) => setDraft({ ...draft, model: event.target.value })}
          />
        </label>
        <label className="pref-check">
          <span>TTS 模型</span>
          <input
            type="text"
            data-speech-field="ttsModel"
            value={draft.ttsModel}
            disabled={busy}
            onChange={(event) => setDraft({ ...draft, ttsModel: event.target.value })}
          />
        </label>
        <label className="pref-check">
          <span>默认音色</span>
          <input
            type="text"
            data-speech-field="voice"
            value={draft.voice}
            disabled={busy}
            onChange={(event) => setDraft({ ...draft, voice: event.target.value })}
          />
        </label>
        <label className="pref-check">
          <span>语言</span>
          <input
            type="text"
            data-speech-field="language"
            value={draft.language}
            disabled={busy}
            onChange={(event) => setDraft({ ...draft, language: event.target.value })}
          />
        </label>
        <label className="pref-check">
          <span>超时（ms）</span>
          <input
            type="number"
            data-speech-field="timeoutMs"
            min={1000}
            max={300000}
            step={1000}
            value={draft.timeoutMs}
            disabled={busy}
            onChange={(event) => setDraft({ ...draft, timeoutMs: event.target.value })}
          />
        </label>
        <label className="pref-check">
          <span>
            {draft.kind === 'tencent-cloud' ? 'SecretId' : draft.kind === 'aliyun-dashscope' ? 'DashScope API Key' : 'API Key'}
            （{draft.id ? '留空保持不变' : '可选；本地服务可留空'}）
          </span>
          <input
            type="password"
            data-speech-field="apiKey"
            value={draft.apiKey}
            disabled={busy}
            autoComplete="off"
            onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
          />
        </label>
        {draft.kind === 'tencent-cloud' ? (
          <label className="pref-check">
            <span>SecretKey（{draft.id ? '留空保持不变' : '必填'}）</span>
            <input
              type="password"
              data-speech-field="secretKey"
              value={draft.secretKey}
              disabled={busy}
              autoComplete="off"
              onChange={(event) => setDraft({ ...draft, secretKey: event.target.value })}
            />
          </label>
        ) : null}
        {draft.id ? (
          <>
            <label className="pref-check">
              <input
                type="checkbox"
                data-speech-field="clearApiKey"
                checked={draft.clearApiKey}
                disabled={busy}
                onChange={(event) => setDraft({ ...draft, clearApiKey: event.target.checked })}
              />
              <span>{draft.kind === 'tencent-cloud' ? '清除已保存的 SecretId' : '清除已保存的 API Key'}</span>
            </label>
            {draft.kind === 'tencent-cloud' ? (
              <label className="pref-check">
                <input
                  type="checkbox"
                  data-speech-field="clearSecretKey"
                  checked={draft.clearSecretKey}
                  disabled={busy}
                  onChange={(event) => setDraft({ ...draft, clearSecretKey: event.target.checked })}
                />
                <span>清除已保存的 SecretKey</span>
              </label>
            ) : null}
          </>
        ) : null}
        <label className="pref-check">
          <input
            type="checkbox"
            data-speech-field="enabled"
            checked={draft.enabled}
            disabled={busy}
            onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })}
          />
          <span>启用该服务</span>
        </label>
        <label className="pref-check">
          <input
            type="checkbox"
            data-speech-field="defaultAsr"
            checked={draft.defaultAsr}
            disabled={busy}
            onChange={(event) => setDraft({ ...draft, defaultAsr: event.target.checked })}
          />
          <span>设为默认 ASR</span>
        </label>
        <label className="pref-check">
          <input
            type="checkbox"
            data-speech-field="defaultTts"
            checked={draft.defaultTts}
            disabled={busy}
            onChange={(event) => setDraft({ ...draft, defaultTts: event.target.checked })}
          />
          <span>设为默认 TTS</span>
        </label>
        {draft.kind === 'tencent-cloud' ? (
          <label className="pref-check">
            <input
              type="checkbox"
              data-speech-field="preferAsync"
              checked={draft.preferAsync}
              disabled={busy}
              onChange={(event) => setDraft({ ...draft, preferAsync: event.target.checked })}
            />
            <span>长音频优先异步任务（CreateRecTask 轮询；失败回退同步分块）</span>
          </label>
        ) : null}
      </div>
      <div className="pref-actions">
        <button type="button" data-speech-save disabled={busy} onClick={() => void save()}>
          保存语音服务
        </button>
      </div>
      {message ? (
        <p className="pref-hint" data-speech-message role="status">
          {message}
        </p>
      ) : null}
    </div>
  )
}
