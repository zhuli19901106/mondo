import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  SpeechProviderKind,
  SpeechProviderPublic,
  SpeechTranscriptionSegment,
  SpeechVoiceInfo,
} from '../../api/speechApi'
import { useProjectStore } from '../../state/projectStore'
import { notifyError, notifySuccess } from '../../state/notificationStore'
import { getAudioEngine } from '../../audio/AudioEngine'
import {
  getSpeechAudioSources,
  prepareSpeechAudioFromProject,
  type PreparedSpeechAudio,
} from '../../video/speechAudio'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'

type SpeechMode = 'asr' | 'tts'

interface Props {
  initialMode: SpeechMode
  initialTextClipId?: string | null
  onClose: () => void
}

interface AsrRow {
  id: string
  startSec: string
  endSec: string
  text: string
  confidence?: number
  speaker?: string
}

interface TtsPreview {
  key: string
  wav: ArrayBuffer
  durationSec: number
  sampleRate: number
  channels: number
  providerId: string
  providerName: string
  model: string
  voice: string
}

const KIND_LABELS: Record<SpeechProviderKind, string> = {
  mock: '本地模拟（离线）',
  'openai-compatible': 'OpenAI 兼容音频',
  'tencent-cloud': '腾讯云语音',
  'aliyun-dashscope': '阿里云百炼',
}

function formatSec(value: number): string {
  return (Math.round(value * 1000) / 1000).toFixed(3)
}

function providerSummary(provider: SpeechProviderPublic): string {
  const model = provider.kind === 'mock' ? provider.model : `${provider.model} / ${provider.ttsModel}`
  return `${provider.name} · ${KIND_LABELS[provider.kind]} · ${model}`
}

let previewAudioCtx: AudioContext | null = null
let previewAudioSource: AudioBufferSourceNode | null = null

function stopPreviewAudio(): void {
  try {
    previewAudioSource?.stop()
  } catch {
    /* 已停止 */
  }
  previewAudioSource = null
}

async function playWavPreview(wav: ArrayBuffer): Promise<void> {
  stopPreviewAudio()
  if (!previewAudioCtx) previewAudioCtx = new AudioContext()
  const ctx = previewAudioCtx
  if (ctx.state === 'suspended') await ctx.resume()
  const buffer = await ctx.decodeAudioData(wav.slice(0))
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.connect(ctx.destination)
  source.start()
  previewAudioSource = source
}

export function SpeechWorkbench({ initialMode, initialTextClipId = null, onClose }: Props) {
  const modalRef = useRef<HTMLDivElement | null>(null)
  const project = useProjectStore((s) => s.project)
  const mediaRuntime = useProjectStore((s) => s.visualMediaRuntime)
  const currentTime = useProjectStore((s) => s.currentTime)
  useEscapeKey(true, onClose)
  useModalFocus(true, modalRef)

  const [mode, setMode] = useState<SpeechMode>(initialMode)
  const [providers, setProviders] = useState<SpeechProviderPublic[]>([])
  const [providersMessage, setProvidersMessage] = useState<string | null>(null)

  const [asrProviderId, setAsrProviderId] = useState('')
  const [asrSourceKey, setAsrSourceKey] = useState('')
  const [asrLanguage, setAsrLanguage] = useState('zh-CN')
  const [asrBusy, setAsrBusy] = useState(false)
  const [asrCancelling, setAsrCancelling] = useState(false)
  const [asrJobId, setAsrJobId] = useState<string | null>(null)
  const [asrPrepared, setAsrPrepared] = useState<PreparedSpeechAudio | null>(null)
  const [asrRows, setAsrRows] = useState<AsrRow[]>([])
  const [asrMeta, setAsrMeta] = useState<{
    providerName: string
    elapsedMs: number
    text: string
    partialWarning?: string
  } | null>(null)
  const [asrMessage, setAsrMessage] = useState<string | null>(null)
  const [asrError, setAsrError] = useState<string | null>(null)

  const textClips = useMemo(
    () => project.visualClips.filter((clip) => clip.kind === 'text' && clip.text),
    [project.visualClips],
  )
  const initialClip = initialTextClipId
    ? textClips.find((clip) => clip.id === initialTextClipId) ?? null
    : null
  const [ttsSourceKey, setTtsSourceKey] = useState(
    initialClip ? `text:${initialClip.id}` : 'free',
  )
  const [ttsProviderId, setTtsProviderId] = useState('')
  const [ttsText, setTtsText] = useState(initialClip?.text?.content ?? '')
  const [ttsVoice, setTtsVoice] = useState('')
  const [ttsLanguage, setTtsLanguage] = useState('zh-CN')
  const [ttsBusy, setTtsBusy] = useState(false)
  const [ttsJobId, setTtsJobId] = useState<string | null>(null)
  const [ttsPreview, setTtsPreview] = useState<TtsPreview | null>(null)
  const [ttsStatus, setTtsStatus] = useState<string | null>(null)
  const [ttsError, setTtsError] = useState<string | null>(null)
  const [voices, setVoices] = useState<SpeechVoiceInfo[]>([])
  const [voicesMessage, setVoicesMessage] = useState<string | null>(null)

  const sources = useMemo(() => getSpeechAudioSources(project), [project])

  const loadProviders = async () => {
    try {
      const list = await window.mondo.speechListProviders()
      setProviders(list)
      setProvidersMessage(null)
    } catch (err) {
      setProvidersMessage(`读取语音服务配置失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  useEffect(() => {
    void loadProviders()
    return () => stopPreviewAudio()
  }, [])

  const asrProviders = useMemo(
    () => providers.filter((item) => item.enabled && item.capabilities.asr),
    [providers],
  )
  const ttsProviders = useMemo(
    () => providers.filter((item) => item.enabled && item.capabilities.tts),
    [providers],
  )

  useEffect(() => {
    if (asrProviderId && asrProviders.some((item) => item.id === asrProviderId)) return
    const next = asrProviders.find((item) => item.defaultAsr) ?? asrProviders[0]
    setAsrProviderId(next?.id ?? '')
    if (next) setAsrLanguage(next.language || 'zh-CN')
  }, [asrProviders, asrProviderId])

  useEffect(() => {
    if (ttsProviderId && ttsProviders.some((item) => item.id === ttsProviderId)) return
    const next = ttsProviders.find((item) => item.defaultTts) ?? ttsProviders[0]
    setTtsProviderId(next?.id ?? '')
    if (next) {
      setTtsVoice(next.voice || '')
      setTtsLanguage(next.language || 'zh-CN')
    }
  }, [ttsProviders, ttsProviderId])

  const loadVoices = async (providerId = ttsProviderId) => {
    if (!providerId) {
      setVoices([])
      setVoicesMessage(null)
      return
    }
    try {
      const result = await window.mondo.speechListVoices(providerId)
      if (result.ok) {
        setVoices(result.voices)
        setVoicesMessage(result.message ?? null)
      } else {
        setVoices([])
        setVoicesMessage(result.error ?? '读取音色列表失败')
      }
    } catch (err) {
      setVoices([])
      setVoicesMessage(`读取音色列表失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  useEffect(() => {
    if (ttsProviderId) void loadVoices(ttsProviderId)
  }, [ttsProviderId])

  useEffect(() => {
    if (sources.length === 0) {
      setAsrSourceKey('')
      return
    }
    if (!sources.some((item) => item.key === asrSourceKey)) {
      setAsrSourceKey(sources[0]!.key)
    }
  }, [sources, asrSourceKey])

  useEffect(() => {
    if (ttsSourceKey === 'free') return
    const clipId = ttsSourceKey.slice('text:'.length)
    const clip = textClips.find((item) => item.id === clipId)
    if (!clip) {
      setTtsSourceKey('free')
      return
    }
    setTtsText(clip.text?.content ?? '')
    setTtsPreview(null)
    setTtsStatus(null)
  }, [ttsSourceKey, textClips])

  const asrProvider = asrProviders.find((item) => item.id === asrProviderId) ?? null
  const ttsProvider = ttsProviders.find((item) => item.id === ttsProviderId) ?? null
  const selectedSource = sources.find((item) => item.key === asrSourceKey) ?? null
  const ttsCurrentKey = `${ttsProviderId}|${ttsVoice}|${ttsLanguage}|${ttsText}`
  const ttsPreviewFresh = Boolean(ttsPreview && ttsPreview.key === ttsCurrentKey)
  const selectedTextClipId =
    ttsSourceKey.startsWith('text:') ? ttsSourceKey.slice('text:'.length) : null
  const selectedTextClip = selectedTextClipId
    ? textClips.find((item) => item.id === selectedTextClipId) ?? null
    : null

  const runAsr = async () => {
    if (asrBusy || !asrProvider) return
    if (!selectedSource) {
      setAsrError('请选择包含音频的视频片段或音频片段')
      return
    }
    setAsrBusy(true)
    setAsrCancelling(false)
    setAsrError(null)
    setAsrMessage('正在准备音频…')
    setAsrRows([])
    setAsrMeta(null)
    setAsrPrepared(null)
    const jobId = `asr-ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    setAsrJobId(jobId)
    try {
      const prepared = await prepareSpeechAudioFromProject(project, mediaRuntime, asrSourceKey, {
        jobId,
      })
      setAsrPrepared(prepared)
      setAsrMessage('正在上传/识别音频…')
      const result = await window.mondo.speechAsr({
        providerId: asrProviderId,
        wav: prepared.wav,
        fileName: prepared.fileName,
        language: asrLanguage.trim() || undefined,
        durationSec: prepared.durationSec,
        jobId,
      })
      if (!result.ok) {
        if (/取消/.test(result.error)) {
          setAsrMessage('已取消识别')
        } else {
          setAsrError(result.error)
          setAsrMessage(null)
        }
        return
      }
      const rows: AsrRow[] = result.segments.map((segment, index) => ({
        id: `row_${index}_${Date.now().toString(36)}`,
        startSec: formatSec(segment.startSec),
        endSec: formatSec(segment.endSec),
        text: segment.text,
        ...(typeof segment.confidence === 'number' ? { confidence: segment.confidence } : {}),
        ...(segment.speaker ? { speaker: segment.speaker } : {}),
      }))
      setAsrRows(rows)
      setAsrMeta({
        providerName: result.providerName,
        elapsedMs: result.elapsedMs,
        text: result.text,
      })
      setAsrMessage(`识别完成：${rows.length} 条片段（${(result.elapsedMs / 1000).toFixed(1)}s）`)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (/取消/.test(message)) setAsrMessage('已取消识别')
      else {
        setAsrError(message)
        setAsrMessage(null)
      }
    } finally {
      setAsrBusy(false)
      setAsrCancelling(false)
      setAsrJobId(null)
    }
  }

  const cancelAsr = async () => {
    if (!asrJobId || asrCancelling) return
    setAsrCancelling(true)
    try {
      await window.mondo.speechCancel(asrJobId)
    } catch {
      /* 忽略取消 IPC 错误，UI 仍回到可操作状态 */
    }
  }

  const updateAsrRow = (id: string, patch: Partial<AsrRow>) => {
    setAsrRows((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)))
  }

  const discardAsr = () => {
    setAsrRows([])
    setAsrMeta(null)
    setAsrPrepared(null)
    setAsrMessage(null)
    setAsrError(null)
  }

  const acceptAsr = () => {
    if (!asrPrepared || !asrMeta) return
    const segments: SpeechTranscriptionSegment[] = []
    for (const row of asrRows) {
      const start = Number(row.startSec)
      const end = Number(row.endSec)
      const text = row.text.trim()
      if (!text) continue
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        setAsrError(`字幕时间无效：${row.text.slice(0, 18)}（结束必须大于开始）`)
        return
      }
      segments.push({
        startSec: Math.max(0, Math.round(start * 1000) / 1000),
        endSec: Math.max(0, Math.round(end * 1000) / 1000),
        text,
        ...(typeof row.confidence === 'number' ? { confidence: row.confidence } : {}),
        ...(row.speaker ? { speaker: row.speaker } : {}),
      })
    }
    if (segments.length === 0) {
      setAsrError('至少保留一条有效字幕后才能接受')
      return
    }
    const result = useProjectStore.getState().acceptSpeechTranscript({
      cues: segments.map((segment) => ({
        startSec: segment.startSec,
        endSec: segment.endSec,
        text: segment.text,
      })),
      startOffsetSec: asrPrepared.startOffsetSec,
      trackName: `字幕 · ${asrPrepared.sourceName}`,
      transcript: {
        mediaId: asrPrepared.mediaId,
        sourceClipId: asrPrepared.sourceClipId,
        sourceName: asrPrepared.sourceName,
        language: asrLanguage.trim() || undefined,
        provider: asrMeta.providerName,
        model: asrProvider?.model,
        startOffsetSec: asrPrepared.startOffsetSec,
        segments: segments.map((segment, index) => ({
          id: `seg_${index + 1}`,
          ...segment,
        })),
      },
    })
    if (!result.ok) {
      setAsrError(result.error ?? '写入字幕轨失败')
      return
    }
    notifySuccess(
      '已接受语音识别结果',
      `${segments.length} 条字幕已写入字幕轨并保存转写文档（可撤销）`,
    )
    onClose()
  }

  const invalidateTts = (patch: { text?: string; voice?: string; language?: string; providerId?: string }) => {
    if (patch.text !== undefined) setTtsText(patch.text)
    if (patch.voice !== undefined) setTtsVoice(patch.voice)
    if (patch.language !== undefined) setTtsLanguage(patch.language)
    if (patch.providerId !== undefined) setTtsProviderId(patch.providerId)
    setTtsStatus(null)
    setTtsError(null)
  }

  const synthesizeTts = async (force = false): Promise<TtsPreview | null> => {
    if (ttsBusy) return null
    if (!ttsProvider) {
      setTtsError('没有可用的语音合成（TTS）服务，请先在首选项配置')
      return null
    }
    const trimmed = ttsText.trim()
    if (!trimmed) {
      setTtsError('请输入要合成的文本或选择文本/字幕片段')
      return null
    }
    if (!force && ttsPreview && ttsPreview.key === ttsCurrentKey) return ttsPreview
    setTtsBusy(true)
    setTtsError(null)
    setTtsStatus('正在合成…')
    const jobId = `tts-ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    setTtsJobId(jobId)
    try {
      const result = await window.mondo.speechTts({
        providerId: ttsProvider.id,
        text: trimmed,
        voice: ttsVoice.trim() || undefined,
        language: ttsLanguage.trim() || undefined,
        jobId,
      })
      if (!result.ok) {
        if (/取消/.test(result.error)) {
          setTtsStatus('已取消合成')
        } else {
          setTtsError(result.error)
          setTtsStatus(null)
        }
        return null
      }
      const preview: TtsPreview = {
        key: `${ttsProvider.id}|${ttsVoice}|${ttsLanguage}|${ttsText}`,
        wav: result.wav,
        durationSec: result.durationSec,
        sampleRate: result.sampleRate,
        channels: result.channels,
        providerId: ttsProvider.id,
        providerName: result.providerName,
        model: ttsProvider.ttsModel,
        voice: ttsVoice.trim() || ttsProvider.voice,
      }
      setTtsPreview(preview)
      setTtsStatus(
        `合成完成：${result.durationSec.toFixed(2)}s · ${result.sampleRate}Hz / ${result.channels}ch（${(result.elapsedMs / 1000).toFixed(1)}s）`,
      )
      return preview
    } catch (err) {
      setTtsError(err instanceof Error ? err.message : String(err))
      setTtsStatus(null)
      return null
    } finally {
      setTtsBusy(false)
      setTtsJobId(null)
    }
  }

  const previewTts = async () => {
    if (!ttsProvider) return
    try {
      const ctx = previewAudioCtx ?? (previewAudioCtx = new AudioContext())
      if (ctx.state === 'suspended') void ctx.resume()
    } catch {
      /* 播放失败不影响合成结果 */
    }
    const preview = await synthesizeTts(false)
    if (!preview) return
    try {
      await playWavPreview(preview.wav)
    } catch (err) {
      setTtsError(`试听播放失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const playTtsPreview = async () => {
    if (!ttsPreviewFresh || !ttsPreview) return
    try {
      await playWavPreview(ttsPreview.wav)
    } catch (err) {
      setTtsError(`试听播放失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const cancelTts = async () => {
    if (!ttsJobId) return
    try {
      await window.mondo.speechCancel(ttsJobId)
    } catch {
      /* ignore */
    }
  }

  const acceptTts = async () => {
    const preview = ttsPreviewFresh ? ttsPreview : await synthesizeTts(true)
    if (!preview) return
    const name = selectedTextClip
      ? `配音 · ${selectedTextClip.name}`
      : `配音 · ${preview.providerName}`
    const result = await useProjectStore.getState().acceptSpeechTts({
      wav: preview.wav,
      name,
      startTime: selectedTextClip ? selectedTextClip.startTime : currentTime,
      provider: preview.providerName,
      model: preview.model,
      voice: preview.voice,
      textClipId: selectedTextClip?.id,
    })
    if (!result.ok) {
      setTtsError(result.error ?? '生成配音入轨失败')
      return
    }
    notifySuccess(
      '已生成 TTS 配音',
      `${name} · ${result.durationSec?.toFixed(2) ?? '?'}s 已加入音频轨（可撤销）`,
    )
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal speech-workbench-modal"
        ref={modalRef}
        data-speech-workbench
        onClick={(event) => event.stopPropagation()}
      >
        <div className="speech-workbench-head">
          <h3>语音工作台（ASR / TTS）</h3>
          <button type="button" data-speech-close title="关闭语音工作台" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="speech-workbench-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            data-speech-tab="asr"
            aria-selected={mode === 'asr'}
            title="语音识别为字幕"
            className={mode === 'asr' ? 'active' : ''}
            onClick={() => setMode('asr')}
          >
            识别字幕（ASR）
          </button>
          <button
            type="button"
            role="tab"
            data-speech-tab="tts"
            aria-selected={mode === 'tts'}
            title="文本合成语音配音"
            className={mode === 'tts' ? 'active' : ''}
            onClick={() => setMode('tts')}
          >
            文本配音（TTS）
          </button>
          <button
            type="button"
            data-speech-refresh-providers
            title="刷新语音服务配置（首选项修改后）"
            onClick={() => void loadProviders()}
          >
            刷新服务
          </button>
        </div>
        {providersMessage ? (
          <div className="pref-hint" data-speech-providers-message role="status">
            {providersMessage}
          </div>
        ) : null}

        {mode === 'asr' ? (
          <section className="speech-workbench-pane" data-speech-asr-pane>
            <div className="pref-hint">
              从视频内嵌音频或音频片段提取所选范围 WAV，显式发送到所选语音识别服务；结果先预览校对，接受后才写入工程。未配置云服务时仍可用离线模拟验证流程，或使用手动字幕/SRT/VTT。
            </div>
            {asrProviders.length === 0 ? (
              <div className="speech-workbench-warning" data-speech-asr-no-provider>
                没有可用的 ASR 服务。请到「首选项 → 语音服务」新增或启用服务（可先用离线模拟）。
              </div>
            ) : null}
            <div className="speech-workbench-grid">
              <label className="pref-check">
                <span>识别服务</span>
                <select
                  data-speech-asr-provider
                  value={asrProviderId}
                  disabled={asrBusy || asrProviders.length === 0}
                  onChange={(event) => {
                    const id = event.target.value
                    setAsrProviderId(id)
                    const next = providers.find((item) => item.id === id)
                    if (next) setAsrLanguage(next.language || 'zh-CN')
                  }}
                >
                  {asrProviders.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {providerSummary(provider)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="pref-check">
                <span>音频来源</span>
                <select
                  data-speech-asr-source
                  value={asrSourceKey}
                  disabled={asrBusy || sources.length === 0}
                  onChange={(event) => setAsrSourceKey(event.target.value)}
                >
                  {sources.length === 0 ? <option value="">（时间线暂无含音频片段）</option> : null}
                  {sources.map((source) => (
                    <option key={source.key} value={source.key}>
                      {source.kind === 'video' ? '视频' : '音频'}：{source.name} ·{' '}
                      {source.durationSec.toFixed(2)}s
                    </option>
                  ))}
                </select>
              </label>
              <label className="pref-check">
                <span>语言</span>
                <input
                  type="text"
                  data-speech-asr-language
                  value={asrLanguage}
                  disabled={asrBusy}
                  onChange={(event) => setAsrLanguage(event.target.value)}
                />
              </label>
            </div>
            <div className="speech-workbench-scope" data-speech-asr-scope>
              {selectedSource && asrProvider ? (
                <>
                  发送范围：{selectedSource.kind === 'video' ? '视频内嵌音频' : '音频片段'}「
                  {selectedSource.name}」约 {selectedSource.durationSec.toFixed(2)}s →{' '}
                  {asrProvider.name}（{asrProvider.model}）。
                  {asrProvider.kind === 'mock'
                    ? '离线模拟不发送网络，不识别真实语音。'
                    : '外部服务可能产生费用；仅发送上述音频片段。'}
                </>
              ) : (
                '请选择来源与服务（未配置服务时可先到首选项启用）。'
              )}
            </div>
            <div className="speech-workbench-actions">
              <button
                type="button"
                data-speech-asr-run
                title="准备音频并调用语音识别，结果先预览后接受"
                disabled={asrBusy || !asrProvider || !selectedSource}
                onClick={() => void runAsr()}
              >
                {asrBusy ? '识别中…' : asrRows.length > 0 ? '重新识别' : '开始识别'}
              </button>
              {asrBusy ? (
                <button
                  type="button"
                  data-speech-asr-cancel
                  title="取消进行中的语音识别任务"
                  disabled={asrCancelling}
                  onClick={() => void cancelAsr()}
                >
                  {asrCancelling ? '取消中…' : '取消'}
                </button>
              ) : null}
              {asrRows.length > 0 ? (
                <button
                  type="button"
                  data-speech-asr-discard
                  title="放弃预览结果（不写入工程）"
                  onClick={discardAsr}
                >
                  放弃结果
                </button>
              ) : null}
            </div>
            {asrMessage ? (
              <div className="pref-hint" data-speech-asr-status role="status">
                {asrMessage}
              </div>
            ) : null}
            {asrError ? (
              <div className="speech-workbench-error" data-speech-asr-error role="alert">
                {asrError}
              </div>
            ) : null}
            {asrRows.length > 0 && asrMeta && asrPrepared ? (
              <div className="speech-asr-preview" data-speech-asr-preview>
                <div className="speech-workbench-subhead">
                  识别预览 · {asrMeta.providerName} · {asrRows.length} 条 · 基准偏移{' '}
                  {asrPrepared.startOffsetSec.toFixed(2)}s
                </div>
                <div className="speech-asr-rows">
                  {asrRows.map((row, index) => (
                    <div
                      className={`speech-asr-row${
                        typeof row.confidence === 'number' && row.confidence < 0.72 ? ' low' : ''
                      }`}
                      data-speech-asr-row
                      key={row.id}
                    >
                      <span className="speech-asr-index">{index + 1}</span>
                      <input
                        type="number"
                        data-speech-asr-start
                        title="字幕起始时间（秒）"
                        step={0.01}
                        min={0}
                        value={row.startSec}
                        onChange={(event) =>
                          updateAsrRow(row.id, { startSec: event.target.value })
                        }
                      />
                      <input
                        type="number"
                        data-speech-asr-end
                        title="字幕结束时间（秒）"
                        step={0.01}
                        min={0}
                        value={row.endSec}
                        onChange={(event) =>
                          updateAsrRow(row.id, { endSec: event.target.value })
                        }
                      />
                      <textarea
                        data-speech-asr-text
                        title="字幕文本（可校对编辑）"
                        rows={2}
                        value={row.text}
                        onChange={(event) =>
                          updateAsrRow(row.id, { text: event.target.value })
                        }
                      />
                      <span className="speech-asr-meta">
                        {typeof row.confidence === 'number'
                          ? `置信 ${(row.confidence * 100).toFixed(0)}%`
                          : '段级时间'}
                        {row.speaker ? ` · ${row.speaker}` : ''}
                      </span>
                      <button
                        type="button"
                        data-speech-asr-remove-row
                        title="移除此字幕条"
                        onClick={() =>
                          setAsrRows((rows) => rows.filter((item) => item.id !== row.id))
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <div className="speech-workbench-actions">
                  <button
                    type="button"
                    data-speech-asr-accept
                    title="将校对后的字幕写入字幕轨并保存转写文档（单事务可撤销）"
                    onClick={acceptAsr}
                  >
                    接受并写入字幕轨
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        ) : (
          <section className="speech-workbench-pane" data-speech-tts-pane>
            <div className="pref-hint">
              输入文本或选择时间线文本/字幕片段，先试听，再显式接受写入音频轨；预览结果不写工程。未配置 TTS 服务时仍可手动录音/导入配音音频。
            </div>
            {ttsProviders.length === 0 ? (
              <div className="speech-workbench-warning" data-speech-tts-no-provider>
                没有可用的 TTS 服务。请到「首选项 → 语音服务」新增或启用服务（可先用离线模拟提示音）。
              </div>
            ) : null}
            <div className="speech-workbench-grid">
              <label className="pref-check">
                <span>合成服务</span>
                <select
                  data-speech-tts-provider
                  value={ttsProviderId}
                  disabled={ttsBusy || ttsProviders.length === 0}
                  onChange={(event) => {
                    const id = event.target.value
                    const next = providers.find((item) => item.id === id)
                    invalidateTts({
                      providerId: id,
                      ...(next ? { voice: next.voice || '' } : {}),
                    })
                  }}
                >
                  {ttsProviders.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {providerSummary(provider)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="pref-check">
                <span>文本来源</span>
                <select
                  data-speech-tts-source
                  value={ttsSourceKey}
                  disabled={ttsBusy}
                  onChange={(event) => {
                    const value = event.target.value
                    setTtsSourceKey(value)
                    setTtsPreview(null)
                    setTtsStatus(null)
                    setTtsError(null)
                    if (value === 'free') {
                      setTtsText('')
                    } else {
                      const clip = textClips.find((item) => `text:${item.id}` === value)
                      if (clip) setTtsText(clip.text?.content ?? '')
                    }
                  }}
                >
                  <option value="free">自由文本</option>
                  {textClips.map((clip) => (
                    <option key={clip.id} value={`text:${clip.id}`}>
                      文本片段：{clip.name} · {clip.startTime.toFixed(2)}s
                    </option>
                  ))}
                </select>
              </label>
              <label className="pref-check">
                <span>音色（provider 音色名/ID）</span>
                <input
                  type="text"
                  data-speech-tts-voice
                  list="speech-tts-voice-options"
                  value={ttsVoice}
                  disabled={ttsBusy}
                  onChange={(event) => invalidateTts({ voice: event.target.value })}
                />
                <datalist id="speech-tts-voice-options">
                  {voices.map((voice) => (
                    <option key={voice.id} value={voice.id}>
                      {voice.name}
                    </option>
                  ))}
                </datalist>
              </label>
              <label className="pref-check">
                <span>语言</span>
                <input
                  type="text"
                  data-speech-tts-language
                  value={ttsLanguage}
                  disabled={ttsBusy}
                  onChange={(event) => invalidateTts({ language: event.target.value })}
                />
              </label>
            </div>
            <div className="speech-workbench-actions">
              <button
                type="button"
                data-speech-tts-load-voices
                title="从当前 TTS 服务读取可用音色列表（静态/动态取决于服务能力）"
                disabled={ttsBusy || !ttsProvider}
                onClick={() => void loadVoices(ttsProviderId)}
              >
                刷新音色
              </button>
              <span className="pref-hint" data-speech-tts-voices-message>
                {voicesMessage ?? (voices.length > 0 ? `可用音色 ${voices.length} 个` : '')}
              </span>
            </div>
            <label className="speech-workbench-text">
              <span>待合成文本（最多 5000 字，具体上限受 provider 能力约束）</span>
              <textarea
                data-speech-tts-text
                rows={4}
                value={ttsText}
                disabled={ttsBusy}
                onChange={(event) => invalidateTts({ text: event.target.value })}
              />
            </label>
            <div className="speech-workbench-scope" data-speech-tts-scope>
              {ttsProvider ? (
                <>
                  发送范围：仅上方文本（{ttsText.trim().length} 字）→ {ttsProvider.name}（
                  {ttsProvider.ttsModel} / {ttsVoice || ttsProvider.voice}）。
                  {ttsProvider.kind === 'mock'
                    ? '离线模拟生成提示音，不发送网络/不产生费用。'
                    : '外部服务可能产生费用；合成结果先试听，接受后写入工程音频轨。'}
                </>
              ) : (
                '请选择可用的 TTS 服务（未配置时可先到首选项启用离线模拟）。'
              )}
            </div>
            <div className="speech-workbench-actions">
              <button
                type="button"
                data-speech-tts-preview
                title="调用 TTS 合成并试听（不写入工程）"
                disabled={ttsBusy || !ttsProvider || !ttsText.trim()}
                onClick={() => void previewTts()}
              >
                {ttsBusy ? '合成中…' : '试听合成'}
              </button>
              <button
                type="button"
                data-speech-tts-play
                title="再次播放当前试听结果"
                disabled={!ttsPreviewFresh}
                onClick={() => void playTtsPreview()}
              >
                播放试听
              </button>
              <button
                type="button"
                data-speech-tts-accept
                title="生成配音并写入音频轨（单事务可撤销）"
                disabled={ttsBusy || !ttsProvider || !ttsText.trim()}
                onClick={() => void acceptTts()}
              >
                生成配音入轨
              </button>
              {ttsBusy ? (
                <button
                  type="button"
                  data-speech-tts-cancel
                  title="取消进行中的语音合成任务"
                  onClick={() => void cancelTts()}
                >
                  取消
                </button>
              ) : null}
            </div>
            {ttsStatus ? (
              <div className="pref-hint" data-speech-tts-status role="status">
                {ttsStatus}
              </div>
            ) : null}
            {ttsError ? (
              <div className="speech-workbench-error" data-speech-tts-error role="alert">
                {ttsError}
              </div>
            ) : null}
            {ttsPreviewFresh && ttsPreview ? (
              <div className="pref-hint" data-speech-tts-result>
                试听结果：{ttsPreview.durationSec.toFixed(2)}s · {ttsPreview.sampleRate}Hz ·{' '}
                {ttsPreview.channels}ch · 音色 {ttsPreview.voice}（未写入工程）
              </div>
            ) : null}
          </section>
        )}
      </div>
    </div>
  )
}
