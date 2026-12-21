import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { useNotificationStore } from '../state/notificationStore'
import { getAudioEngine } from '../audio/AudioEngine'
import {
  effectRegistry,
  formatEffectParamValue,
  type EffectDefinition,
  type EffectParamDefinition,
  type EffectParams,
} from '../audio/effects/registry'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

// R0-BR：EffectRegistry 驱动的音频片段离线处理对话框。
// 支持选择 Process、按元数据渲染参数、试听预览（不写工程）、应用（单事务可撤销）、取消。
function paramsToInputs(def: EffectDefinition): Record<string, string> {
  const out: Record<string, string> = {}
  for (const meta of def.params) out[meta.key] = String(def.defaults[meta.key] ?? meta.default)
  return out
}

function parseParamInputs(
  def: EffectDefinition,
  inputs: Record<string, string>,
): EffectParams {
  const raw: EffectParams = {}
  for (const meta of def.params) {
    const parsed = Number(inputs[meta.key])
    raw[meta.key] = Number.isFinite(parsed) ? parsed : meta.default
  }
  return raw
}

function previewStats(channels: readonly Float32Array[]): { peak: number; rms: number } {
  let peak = 0
  let sumSq = 0
  let count = 0
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const v = channel[i] ?? 0
      const a = Math.abs(v)
      if (a > peak) peak = a
      sumSq += v * v
      count++
    }
  }
  return { peak, rms: count > 0 ? Math.sqrt(sumSq / count) : 0 }
}

export function AudioProcessDialog() {
  const [open, setOpen] = useState(false)
  const [clipId, setClipId] = useState<string | null>(null)
  const [clipName, setClipName] = useState('')
  const [sourceDuration, setSourceDuration] = useState(0)
  const [processId, setProcessId] = useState('process:gain')
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [previewInfo, setPreviewInfo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const modalRef = useRef<HTMLDivElement>(null)
  const previewToken = useRef(0)

  const processes = effectRegistry.processes()

  useEffect(() => {
    const onOpen = () => {
      const s = useProjectStore.getState()
      const clip = s.project.clips.find((c) => c.id === s.currentClipId)
      if (!clip || clip.kind !== 'audio') return
      const def = effectRegistry.get('process:gain') ?? effectRegistry.processes()[0]
      if (!def) return
      getAudioEngine().stopPreviewBuffer()
      previewToken.current++
      setClipId(clip.id)
      setClipName(clip.name)
      setSourceDuration(clip.duration)
      setProcessId(def.id)
      setInputs(paramsToInputs(def))
      setBusy(false)
      setPreviewing(false)
      setPreviewInfo(null)
      setError(null)
      setOpen(true)
    }
    const onUnmount = () => {
      previewToken.current++
      getAudioEngine().stopPreviewBuffer()
    }
    window.addEventListener('mondo:openAudioProcess', onOpen)
    window.addEventListener('beforeunload', onUnmount)
    return () => {
      window.removeEventListener('mondo:openAudioProcess', onOpen)
      window.removeEventListener('beforeunload', onUnmount)
      previewToken.current++
      getAudioEngine().stopPreviewBuffer()
    }
  }, [])

  const closeDialog = () => {
    previewToken.current++
    getAudioEngine().stopPreviewBuffer()
    setPreviewing(false)
    setOpen(false)
  }

  useEscapeKey(open, () => {
    if (!busy) closeDialog()
  })
  useModalFocus(open, modalRef)

  if (!open) return null

  const def = effectRegistry.get(processId) ?? effectRegistry.processes()[0]
  if (!def) return null

  let parsedParams: EffectParams = {}
  try {
    parsedParams = effectRegistry.normalizeParams(def.id, parseParamInputs(def, inputs))
  } catch (err) {
    parsedParams = parseParamInputs(def, inputs)
    void err
  }
  const noOp = effectRegistry.isProcessNoOp(def.id, parsedParams)
  const estimateDuration =
    def.id === 'process:timeStretch'
      ? sourceDuration * (Number(parsedParams.stretch) || 1)
      : sourceDuration

  const onProcessChange = (nextId: string) => {
    const next = effectRegistry.get(nextId)
    if (!next) return
    previewToken.current++
    getAudioEngine().stopPreviewBuffer()
    setPreviewing(false)
    setPreviewInfo(null)
    setError(null)
    setProcessId(next.id)
    setInputs(paramsToInputs(next))
  }

  const onParamChange = (meta: EffectParamDefinition, value: string) => {
    setInputs((prev) => ({ ...prev, [meta.key]: value }))
    setPreviewInfo(null)
  }

  const sliceClipChannels = (id: string): {
    channels: Float32Array[]
    numberOfChannels: number
    sampleRate: number
  } | null => {
    const state = useProjectStore.getState()
    const clip = state.project.clips.find((c) => c.id === id)
    if (!clip || clip.kind !== 'audio') {
      setError('当前片段不是音频片段')
      return null
    }
    const engine = getAudioEngine()
    const srcBuffer = clip.buffer ?? engine.getBuffer(clip.filePath)
    if (!srcBuffer) {
      setError('片段缺少可用音频缓冲')
      return null
    }
    const sampleRate = srcBuffer.sampleRate
    const startSample = Math.max(0, Math.round((clip.offset ?? 0) * sampleRate))
    const maxLen = srcBuffer.length - startSample
    if (maxLen <= 1) {
      setError('片段长度不足，无法处理')
      return null
    }
    const length = Math.max(1, Math.min(maxLen, Math.round(clip.duration * sampleRate)))
    const channels: Float32Array[] = []
    for (let c = 0; c < srcBuffer.numberOfChannels; c++) {
      channels.push(srcBuffer.getChannelData(c).slice(startSample, startSample + length))
    }
    return { channels, numberOfChannels: srcBuffer.numberOfChannels, sampleRate }
  }

  const preview = () => {
    if (!clipId || busy) return
    setError(null)
    const sliced = sliceClipChannels(clipId)
    if (!sliced) return
    const processed = effectRegistry.applyProcess(def.id, sliced.channels, parsedParams)
    const stats = previewStats(processed)
    const engine = getAudioEngine()
    const out = engine.ensureContext().createBuffer(
      sliced.numberOfChannels,
      Math.max(1, processed[0]?.length ?? 1),
      sliced.sampleRate,
    )
    for (let c = 0; c < sliced.numberOfChannels; c++) {
      if (processed[c]) out.copyToChannel(processed[c]!, c)
    }
    const token = ++previewToken.current
    setPreviewing(true)
    setPreviewInfo(
      `时长 ${out.duration.toFixed(2)}s · 峰值 ${(20 * Math.log10(Math.max(1e-6, stats.peak))).toFixed(1)} dBFS · RMS ${stats.rms.toFixed(3)}`,
    )
    engine.previewAudioBuffer(out, () => {
      if (previewToken.current === token) setPreviewing(false)
    })
  }

  const stopPreview = () => {
    previewToken.current++
    getAudioEngine().stopPreviewBuffer()
    setPreviewing(false)
  }

  const apply = async () => {
    if (!clipId || busy) return
    setBusy(true)
    setError(null)
    stopPreview()
    const result = await useProjectStore
      .getState()
      .applyClipProcess(clipId, def.id, parsedParams)
    setBusy(false)
    if (!result.ok) {
      setError(result.error ?? '离线处理失败')
      return
    }
    closeDialog()
    useNotificationStore.getState().notify({
      kind: 'success',
      message: `已应用离线处理：${def.name}`,
      detail: `${clipName} → ${Number(result.duration ?? estimateDuration).toFixed(2)}s（可 Ctrl+Z 撤销）`,
    })
  }

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!busy) closeDialog()
      }}
    >
      <div
        className="modal audio-process-modal"
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="处理片段"
        data-audio-process-dialog
        data-process-id={def.id}
        data-process-noop={noOp ? 'true' : 'false'}
        data-process-previewing={previewing ? 'true' : 'false'}
        onClick={(e) => e.stopPropagation()}
      >
        <h3>处理片段</h3>
        <p className="pref-hint">
          片段：{clipName} · 源时长 <strong data-process-source-duration>{sourceDuration.toFixed(2)}s</strong>{' '}
          → 预计 <strong data-process-estimate>{estimateDuration.toFixed(2)}s</strong>
        </p>
        <label>
          处理算法（EffectRegistry）
          <select
            data-process-select
            value={def.id}
            disabled={busy}
            onChange={(e) => onProcessChange(e.target.value)}
          >
            {processes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
        <p className="pref-hint" data-process-description>
          {def.description} · 作用域：{def.scopes.join(' / ')}
        </p>
        <div className="process-param-list">
          {def.params.length === 0 && <p className="pref-hint">此处理无参数。</p>}
          {def.params.map((meta) => {
            const raw = inputs[meta.key] ?? String(meta.default)
            const current = parsedParams[meta.key] ?? meta.default
            return (
              <label key={meta.key}>
                {meta.label}（{formatEffectParamValue(meta, current)}）
                {meta.options && meta.options.length > 0 ? (
                  <select
                    data-process-param={meta.key}
                    value={String(current)}
                    disabled={busy}
                    onChange={(e) => onParamChange(meta, e.target.value)}
                  >
                    {meta.options.map((option) => (
                      <option key={option.value} value={String(option.value)}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    data-process-param={meta.key}
                    type="number"
                    min={meta.min}
                    max={meta.max}
                    step={meta.step}
                    value={raw}
                    disabled={busy}
                    onChange={(e) => onParamChange(meta, e.target.value)}
                  />
                )}
                <span className="pref-hint" data-process-param-display={meta.key}>
                  {formatEffectParamValue(meta, current)}
                </span>
              </label>
            )
          })}
        </div>
        <p className="pref-hint">
          预览试听只生成临时缓冲，不修改工程；应用后写入片段媒体并可通过 Ctrl+Z 单步撤销。
        </p>
        {previewInfo && (
          <p className="pref-hint" data-process-preview-info>
            预览：{previewInfo}
          </p>
        )}
        {error && (
          <p className="modal-error" role="alert" data-process-error>
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button
            data-process-preview
            onClick={preview}
            disabled={busy}
            title="试听离线处理结果（不修改工程）"
          >
            试听预览
          </button>
          <button
            data-process-stop
            onClick={stopPreview}
            disabled={!previewing}
            title="停止试听预览"
          >
            停止试听
          </button>
          <button data-process-cancel onClick={closeDialog} disabled={busy}>
            取消
          </button>
          <button
            className="primary"
            data-process-apply
            onClick={() => void apply()}
            disabled={busy || noOp}
          >
            {busy ? '处理中…' : '应用'}
          </button>
        </div>
      </div>
    </div>
  )
}
