import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { useNotificationStore } from '../state/notificationStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { requestConfirm } from '../state/confirmStore'
import {
  listProcessTemplates,
  previewProcessTemplateLibrary,
  useProcessTemplateStore,
} from '../state/processTemplateStore'
import {
  effectRegistry,
  formatEffectParamValue,
  type EffectDefinition,
  type EffectParamDefinition,
  type EffectParams,
} from '../audio/effects/registry'
import {
  applyProcessChain,
  estimateProcessChainDuration,
  isProcessChainNoOp,
  type ProcessStep,
} from '../audio/processChain'
import {
  resolveProcessTargetClipIds,
  type ProcessScopeMode,
} from '../audio/processScope'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

// R0-BR / R0-BS：EffectRegistry 驱动的音频片段离线处理对话框。
// R0-BS 升级为多步处理链 + 内置/用户模板；试听预览不写工程，应用单事务可撤销。

interface DraftStep {
  uid: number
  processId: string
  inputs: Record<string, string>
}

function paramsToInputs(def: EffectDefinition, params?: EffectParams): Record<string, string> {
  const out: Record<string, string> = {}
  for (const meta of def.params) {
    const value = params && Number.isFinite(params[meta.key])
      ? params[meta.key]!
      : (def.defaults[meta.key] ?? meta.default)
    out[meta.key] = String(value)
  }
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
  const [steps, setSteps] = useState<DraftStep[]>([])
  const [scope, setScope] = useState<ProcessScopeMode>('current')
  const [templateId, setTemplateId] = useState('custom')
  const [templateName, setTemplateName] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{
    completed: number
    total: number
    processId: string | null
    clipIndex?: number
    clipTotal?: number
  } | null>(null)
  const [cancelRequested, setCancelRequested] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [previewInfo, setPreviewInfo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const modalRef = useRef<HTMLDivElement>(null)
  const previewToken = useRef(0)
  const stepSeq = useRef(0)
  const cancelRunRef = useRef(false)
  const userTemplates = useProcessTemplateStore((state) => state.userTemplates)
  const projectClips = useProjectStore((state) => state.project.clips)
  const selectedClipIds = useProjectStore((state) => state.selectedClipIds)
  const templates = listProcessTemplates(userTemplates)

  const processes = effectRegistry.processes()

  const makeDraft = (processId: string, params?: EffectParams): DraftStep => {
    const def = effectRegistry.get(processId) ?? effectRegistry.processes()[0]!
    stepSeq.current += 1
    return {
      uid: stepSeq.current,
      processId: def.id,
      inputs: paramsToInputs(def, params),
    }
  }

  useEffect(() => {
    const onOpen = () => {
      const s = useProjectStore.getState()
      const clip = s.project.clips.find((c) => c.id === s.currentClipId)
      if (!clip || clip.kind !== 'audio') return
      getAudioEngine().stopPreviewBuffer()
      previewToken.current++
      setClipId(clip.id)
      setClipName(clip.name)
      setSourceDuration(clip.duration)
      setSteps([makeDraft('process:gain')])
      setScope('current')
      setTemplateId('custom')
      setTemplateName('')
      setBusy(false)
      setProgress(null)
      setCancelRequested(false)
      setStatus(null)
      cancelRunRef.current = false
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
    cancelRunRef.current = false
    setCancelRequested(false)
    setProgress(null)
    setOpen(false)
  }

  useEscapeKey(open, () => {
    if (!busy) closeDialog()
  })
  useModalFocus(open, modalRef)

  if (!open) return null

  const stepSummaries = steps.map((draft) => {
    const def = effectRegistry.get(draft.processId) ?? processes[0]!
    const parsed = effectRegistry.normalizeParams(
      def.id,
      parseParamInputs(def, draft.inputs),
    )
    return {
      draft,
      def,
      parsed,
      noOp: effectRegistry.isProcessNoOp(def.id, parsed),
    }
  })
  const chainSteps: ProcessStep[] = stepSummaries.map((item) => ({
    processId: item.def.id,
    params: item.parsed,
  }))
  const chainNoOp = chainSteps.length === 0 || isProcessChainNoOp(chainSteps)
  const estimateDuration = estimateProcessChainDuration(sourceDuration, chainSteps)
  const chainNames = stepSummaries.map((item) => item.def.name).join(' → ')
  const targetClipIds = resolveProcessTargetClipIds(
    scope,
    clipId,
    projectClips,
    selectedClipIds,
  )
  const noTargets = targetClipIds.length === 0
  const selectedTemplate = templates.find((item) => item.id === templateId)
  const canDeleteTemplate = Boolean(selectedTemplate && !selectedTemplate.builtin)
  const descriptor = stepSummaries[0]?.def

  const clearPreview = () => {
    previewToken.current++
    getAudioEngine().stopPreviewBuffer()
    setPreviewing(false)
    setPreviewInfo(null)
  }

  const markEdited = () => {
    setTemplateId('custom')
    clearPreview()
  }

  const onStepProcessChange = (uid: number, nextId: string) => {
    const next = effectRegistry.get(nextId)
    if (!next) return
    markEdited()
    setSteps((prev) =>
      prev.map((step) =>
        step.uid === uid
          ? { ...step, processId: next.id, inputs: paramsToInputs(next) }
          : step,
      ),
    )
  }

  const onParamChange = (uid: number, meta: EffectParamDefinition, value: string) => {
    markEdited()
    setSteps((prev) =>
      prev.map((step) =>
        step.uid === uid ? { ...step, inputs: { ...step.inputs, [meta.key]: value } } : step,
      ),
    )
  }

  const addStep = () => {
    markEdited()
    setSteps((prev) => [...prev, makeDraft('process:peakNormalize')])
  }

  const removeStep = (uid: number) => {
    markEdited()
    setSteps((prev) => (prev.length <= 1 ? prev : prev.filter((step) => step.uid !== uid)))
  }

  const moveStep = (uid: number, direction: -1 | 1) => {
    markEdited()
    setSteps((prev) => {
      const index = prev.findIndex((step) => step.uid === uid)
      const target = index + direction
      if (index < 0 || target < 0 || target >= prev.length) return prev
      const next = [...prev]
      const [item] = next.splice(index, 1)
      next.splice(target, 0, item!)
      return next
    })
  }

  const selectTemplate = (id: string) => {
    clearPreview()
    setTemplateId(id)
    setError(null)
    if (id === 'custom') return
    const tpl = templates.find((item) => item.id === id)
    if (!tpl) return
    setSteps(
      tpl.steps.map((step) => makeDraft(step.processId, step.params)),
    )
  }

  const onScopeChange = (next: ProcessScopeMode) => {
    clearPreview()
    setError(null)
    setStatus(null)
    setScope(next)
  }

  const saveTemplate = () => {
    const saved = useProcessTemplateStore
      .getState()
      .saveUserTemplate(templateName, chainSteps)
    if (!saved) {
      setError('模板保存失败：请填写名称、确保步骤有效且模板库未满')
      return
    }
    setError(null)
    setTemplateId(saved.id)
    setTemplateName('')
    useNotificationStore.getState().notify({
      kind: 'success',
      message: `已保存处理模板：${saved.name}`,
      detail: `${saved.steps.length} 个步骤（应用级模板库，不写入工程）`,
    })
  }

  const deleteTemplate = async () => {
    if (!selectedTemplate || selectedTemplate.builtin) return
    const target = selectedTemplate
    const ok = await requestConfirm({
      title: '删除处理模板',
      message: `确定删除自定义处理模板“${target.name}”？`,
      confirmLabel: '删除',
      danger: true,
    })
    if (!ok) return
    useProcessTemplateStore.getState().removeUserTemplate(target.id)
    setTemplateId('custom')
    setError(null)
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
    if (!clipId || busy || chainNoOp || noTargets) return
    setError(null)
    const sliced = sliceClipChannels(targetClipIds[0] ?? clipId)
    if (!sliced) return
    let processed: Float32Array[]
    try {
      processed = applyProcessChain(sliced.channels, chainSteps)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return
    }
    const stats = previewStats(processed)
    const engine = getAudioEngine()
    const outChannels = Math.max(1, processed.length)
    const out = engine
      .ensureContext()
      .createBuffer(outChannels, Math.max(1, processed[0]?.length ?? 1), sliced.sampleRate)
    for (let c = 0; c < outChannels; c++) {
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

  const exportTemplates = async () => {
    const json = useProcessTemplateStore.getState().exportLibraryJson()
    const target = await window.mondo.saveJsonDialog('mondo-process-templates.json')
    if (!target) return
    const ok = await window.mondo.writeFile(target, json)
    if (ok) {
      useNotificationStore.getState().notify({
        kind: 'success',
        message: '已导出处理模板库',
        detail: target,
      })
    } else {
      setError('导出处理模板库失败：无法写入目标文件')
    }
  }

  const importTemplates = async (mode: 'merge' | 'replace') => {
    const picked = await window.mondo.openJsonDialog()
    if (!picked) return
    const preview = previewProcessTemplateLibrary(picked.content)
    if (!preview.ok) {
      setError(`导入处理模板库失败：${preview.error}`)
      return
    }
    const before = useProcessTemplateStore.getState().userTemplates
    const confirmed = await requestConfirm({
      title: mode === 'replace' ? '替换导入处理模板库' : '合并导入处理模板库',
      message: `文件 ${picked.fileName} 含 ${preview.templateCount} 个模板、${preview.stepCount} 个步骤。`,
      detail:
        mode === 'replace'
          ? `将清空当前 ${before.length} 个用户模板后替换。`
          : `将保留现有 ${before.length} 个用户模板，新增新模板并更新同名项。`,
      confirmLabel: mode === 'replace' ? '替换全部' : '合并导入',
      danger: mode === 'replace',
    })
    if (!confirmed) return
    const result = useProcessTemplateStore.getState().importLibrary(picked.content, mode)
    if (!result.ok) {
      setError(`导入处理模板库失败：${result.error}`)
      return
    }
    setError(null)
    setStatus(null)
    setTemplateId('custom')
    clearPreview()
    useNotificationStore.getState().notify({
      kind: 'success',
      message: '已导入处理模板库',
      detail: `新增 ${result.added}，更新 ${result.updated}，跳过 ${result.skipped}`,
    })
  }

  const requestCancelRun = () => {
    cancelRunRef.current = true
    setCancelRequested(true)
  }

  const apply = async () => {
    if (!clipId || busy || chainNoOp || chainSteps.length === 0 || noTargets) return
    setBusy(true)
    setError(null)
    setStatus(null)
    cancelRunRef.current = false
    setCancelRequested(false)
    setProgress({
      completed: 0,
      total: chainSteps.length,
      processId: chainSteps[0]?.processId ?? null,
      clipIndex: 0,
      clipTotal: targetClipIds.length,
    })
    stopPreview()
    const result = await useProjectStore
      .getState()
      .applyClipsProcessChain(targetClipIds, chainSteps, {
        onProgress: (next) => setProgress(next),
        shouldCancel: () => cancelRunRef.current,
      })
    setBusy(false)
    setProgress(null)
    setCancelRequested(false)
    if (result.cancelled) {
      setStatus('已取消处理，未修改工程')
      return
    }
    if (!result.ok) {
      setError(result.error ?? '离线处理失败')
      return
    }
    const processedCount = result.processedCount ?? targetClipIds.length
    closeDialog()
    useNotificationStore.getState().notify({
      kind: 'success',
      message: `已应用离线处理：${chainNames}`,
      detail: `${processedCount > 1 ? `处理 ${processedCount} 个片段` : clipName} → ${Number(result.duration ?? estimateDuration).toFixed(2)}s（可 Ctrl+Z 撤销）`,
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
        data-process-id={stepSummaries[0]?.def.id ?? ''}
        data-process-chain-length={steps.length}
        data-process-noop={chainNoOp ? 'true' : 'false'}
        data-process-previewing={previewing ? 'true' : 'false'}
        onClick={(e) => e.stopPropagation()}
      >
        <h3>处理片段</h3>
        <p className="pref-hint">
          片段：{clipName} · 源时长 <strong data-process-source-duration>{sourceDuration.toFixed(2)}s</strong>{' '}
          → 预计 <strong data-process-estimate>{estimateDuration.toFixed(2)}s</strong>
        </p>
        <div className="process-template-row">
          <label>
            作用域
            <select
              data-process-scope
              value={scope}
              disabled={busy}
              onChange={(e) => onScopeChange(e.target.value as ProcessScopeMode)}
            >
              <option value="current">当前片段</option>
              <option value="selected">所选音频片段</option>
              <option value="track">当前轨全部音频片段</option>
            </select>
          </label>
          <span className="pref-hint" data-process-target-summary>
            目标 {targetClipIds.length} 个音频片段
          </span>
          {scope !== 'current' && !noTargets && (
            <span className="pref-hint">（预览仅首个目标片段；应用处理全部目标）</span>
          )}
        </div>
        <div className="process-template-row">
          <label>
            模板
            <select
              data-process-template-select
              value={templateId}
              disabled={busy}
              onChange={(e) => selectTemplate(e.target.value)}
            >
              <option value="custom">自定义</option>
              {templates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.builtin ? '预设 · ' : '用户 · '}
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          {canDeleteTemplate && (
            <button
              data-process-template-delete
              disabled={busy}
              onClick={() => void deleteTemplate()}
            >
              删除模板
            </button>
          )}
          <label>
            保存为模板
            <input
              data-process-template-name
              type="text"
              value={templateName}
              placeholder="模板名称"
              disabled={busy}
              onChange={(e) => setTemplateName(e.target.value)}
            />
          </label>
          <button data-process-template-save disabled={busy} onClick={saveTemplate}>
            保存模板
          </button>
        </div>
        <div className="process-template-row">
          <button
            data-process-template-export
            disabled={busy}
            title="导出用户处理模板库 JSON"
            onClick={() => void exportTemplates()}
          >
            导出模板库…
          </button>
          <button
            data-process-template-import-merge
            disabled={busy}
            title="合并导入处理模板库 JSON"
            onClick={() => void importTemplates('merge')}
          >
            合并导入…
          </button>
          <button
            data-process-template-import-replace
            disabled={busy}
            title="替换全部导入处理模板库 JSON"
            onClick={() => void importTemplates('replace')}
          >
            替换导入…
          </button>
        </div>
        <div className="process-macro-row" data-process-macros>
          <span className="pref-hint">收藏宏：</span>
          {templates.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              className={`process-macro-chip ${templateId === tpl.id ? 'active' : ''}`}
              data-process-macro={tpl.id}
              disabled={busy}
              title={tpl.builtin ? '内置收藏宏（点击加载）' : '用户收藏宏（点击加载）'}
              onClick={() => selectTemplate(tpl.id)}
            >
              {tpl.builtin ? '★' : '☆'} {tpl.name}
            </button>
          ))}
        </div>
        <p className="pref-hint" data-process-description>
          {descriptor
            ? `${descriptor.description} · 作用域：${descriptor.scopes.join(' / ')}`
            : '未选择处理步骤'}
        </p>
        <div className="process-step-list">
          {stepSummaries.map((item, index) => (
            <div className="process-step" data-process-step={index} key={item.draft.uid}>
              <div className="process-step-head">
                <strong>步骤 {index + 1}</strong>
                <button
                  data-process-step-up
                  disabled={busy || index === 0}
                  onClick={() => moveStep(item.draft.uid, -1)}
                >
                  上移
                </button>
                <button
                  data-process-step-down
                  disabled={busy || index === steps.length - 1}
                  onClick={() => moveStep(item.draft.uid, 1)}
                >
                  下移
                </button>
                <button
                  data-process-step-remove
                  disabled={busy || steps.length <= 1}
                  onClick={() => removeStep(item.draft.uid)}
                >
                  移除
                </button>
              </div>
              <label>
                处理算法（EffectRegistry）
                <select
                  data-process-step-select
                  data-process-select={index === 0 ? '' : undefined}
                  value={item.def.id}
                  disabled={busy}
                  onChange={(e) => onStepProcessChange(item.draft.uid, e.target.value)}
                >
                  {processes.map((processDef) => (
                    <option key={processDef.id} value={processDef.id}>
                      {processDef.name}
                    </option>
                  ))}
                </select>
              </label>
              {item.def.params.length === 0 && (
                <p className="pref-hint">此处理无参数。</p>
              )}
              {item.def.params.map((meta) => {
                const raw = item.draft.inputs[meta.key] ?? String(meta.default)
                const current = item.parsed[meta.key] ?? meta.default
                return (
                  <label key={meta.key}>
                    {meta.label}（{formatEffectParamValue(meta, current)}）
                    {meta.options && meta.options.length > 0 ? (
                      <select
                        data-process-param={meta.key}
                        value={String(current)}
                        disabled={busy}
                        onChange={(e) =>
                          onParamChange(item.draft.uid, meta, e.target.value)
                        }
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
                        onChange={(e) =>
                          onParamChange(item.draft.uid, meta, e.target.value)
                        }
                      />
                    )}
                    <span className="pref-hint" data-process-param-display={meta.key}>
                      {formatEffectParamValue(meta, current)}
                    </span>
                  </label>
                )
              })}
            </div>
          ))}
        </div>
        <div className="process-step-actions">
          <button data-process-add-step disabled={busy} onClick={addStep}>
            添加步骤
          </button>
          <span className="pref-hint" data-process-chain-summary>
            链：{chainNames || '（空）'}
          </span>
        </div>
        <p className="pref-hint">
          预览试听只生成临时缓冲，不修改工程；应用按步骤异步执行（可在步骤间取消），写入片段媒体后可 Ctrl+Z 单步撤销。
        </p>
        {busy && progress && (
          <div
            className="process-progress"
            data-process-progress
            data-process-progress-value={`${progress.completed}/${progress.total}`}
          >
            <p className="pref-hint">
              处理进度：
              {progress.clipTotal && progress.clipTotal > 1
                ? `片段 ${(progress.clipIndex ?? 0) + 1}/${progress.clipTotal} · `
                : ''}
              步骤 {progress.completed}/{progress.total} ·{' '}
              {progress.processId
                ? effectRegistry.get(progress.processId)?.name ?? progress.processId
                : '准备中'}
            </p>
            <progress max={Math.max(1, progress.total)} value={progress.completed} />
          </div>
        )}
        {previewInfo && (
          <p className="pref-hint" data-process-preview-info>
            预览：{previewInfo}
          </p>
        )}
        {status && (
          <p className="pref-hint" data-process-status>
            {status}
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
            disabled={busy || chainNoOp || noTargets}
            title="试听离线处理结果（不修改工程；多片段仅预览首个目标）"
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
          {busy && (
            <button
              data-process-cancel-running
              onClick={requestCancelRun}
              disabled={cancelRequested}
              title="在下一步开始前取消处理（不修改工程）"
            >
              {cancelRequested ? '正在取消…' : '取消处理'}
            </button>
          )}
          <button data-process-cancel onClick={closeDialog} disabled={busy}>
            取消
          </button>
          <button
            className="primary"
            data-process-apply
            onClick={() => void apply()}
            disabled={busy || chainNoOp || noTargets}
          >
            {busy ? '处理中…' : '应用'}
          </button>
        </div>
      </div>
    </div>
  )
}
