import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'
import { formatErrorMessage, notifySuccess } from '../state/notificationStore'
import {
  BUILTIN_EXPORT_PRESETS,
  batchPlanFileNameHints,
  buildBatchExportPlans,
  type ExportPresetSpec,
} from '../video/exportBatch'
import type { ExportAudioMode } from '../video/exportPlan'
import { cloneProjectForExport } from '../video/exportSnapshot'
import { runVideoExportJob } from '../video/exportRunner'

function joinPath(dir: string, file: string): string {
  const trimmed = dir.replace(/[\\/]+$/, '')
  const sep = trimmed.includes('\\') ? '\\' : '/'
  return `${trimmed}${sep}${file}`
}

export function BatchExportDialog() {
  const [open, setOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>(['small360'])
  const [audioMode, setAudioMode] = useState<ExportAudioMode>('auto')
  const [burnText, setBurnText] = useState(true)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<string[]>([])
  const [progress, setProgress] = useState(0)
  const abortRef = useRef<AbortController | null>(null)
  const modalRef = useRef<HTMLDivElement>(null)
  const project = useProjectStore((s) => s.project)
  const currentTime = useProjectStore((s) => s.currentTime)

  useEffect(() => {
    const onOpen = () => {
      setSelectedIds(['small360'])
      setAudioMode('auto')
      setBurnText(true)
      setBusy(false)
      setStatus(null)
      setError(null)
      setResults([])
      setProgress(0)
      abortRef.current = null
      setOpen(true)
    }
    window.addEventListener('mondo:openBatchExport', onOpen)
    return () => window.removeEventListener('mondo:openBatchExport', onOpen)
  }, [])

  const selectedPresets = useMemo<ExportPresetSpec[]>(
    () => BUILTIN_EXPORT_PRESETS.filter((preset) => selectedIds.includes(preset.id)),
    [selectedIds],
  )
  const planResult = useMemo(() => {
    if (selectedPresets.length === 0) {
      return { items: [], hints: [] as string[], error: null as string | null }
    }
    try {
      const items = buildBatchExportPlans(project, selectedPresets, { audioMode })
      return { items, hints: batchPlanFileNameHints(items), error: null }
    } catch (err) {
      return { items: [], hints: [], error: formatErrorMessage(err) }
    }
  }, [project, selectedPresets, audioMode])
  const totalFrames = planResult.items.reduce((sum, item) => sum + item.plan.timing.frameCount, 0)

  useEscapeKey(open, () => {
    if (!busy) setOpen(false)
  })
  useModalFocus(open, modalRef)

  if (!open) return null

  const togglePreset = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const start = async () => {
    if (busy || planResult.items.length === 0) return
    const dir = await window.mondo.pickProjectDirectory('save')
    if (!dir) return
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setError(null)
    setStatus('准备批量导出…')
    setProgress(0)
    setResults([])
    const state = useProjectStore.getState()
    const snapshot = cloneProjectForExport({
      ...state.project,
      clips: state.project.clips.map((clip) =>
        'buffer' in clip && clip.buffer ? { ...clip } : clip,
      ),
    })
    const mediaRuntime = { ...state.visualMediaRuntime }
    const reverbEnabled = state.ui.reverbBusEnabled
    const reverbLevel = state.ui.reverbBusLevel
    const done: string[] = []
    let frameOffset = 0
    try {
      for (let index = 0; index < planResult.items.length; index += 1) {
        const item = planResult.items[index]!
        const outputPath = joinPath(dir, planResult.hints[index]!)
        const baseLabel = `${index + 1}/${planResult.items.length} · ${item.preset.label}`
        const framesForItem = item.plan.timing.frameCount
        await runVideoExportJob({
          plan: item.plan,
          outputPath,
          snapshot,
          mediaRuntime,
          burnText,
          reverbEnabled,
          reverbLevel,
          signal: controller.signal,
          onStatus: (text) => setStatus(`[${baseLabel}] ${text}`),
          onProgress: (ratio) =>
            setProgress(
              totalFrames > 0 ? Math.round(((frameOffset + ratio * framesForItem) / totalFrames) * 100) : 0,
            ),
        })
        frameOffset += framesForItem
        done.push(outputPath)
        setResults([...done])
      }
      setProgress(100)
      setStatus(`批量导出完成：${done.length} 个文件`)
      notifySuccess('批量导出完成', `${done.length} 个 MP4 已写入 ${dir}`)
      setBusy(false)
    } catch (err) {
      const aborted =
        controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')
      setBusy(false)
      if (aborted) {
        setStatus(`已取消批量导出（已完成 ${done.length} 个文件）`)
      } else {
        setError(`批量导出失败：${formatErrorMessage(err)}`)
        setStatus(null)
      }
    } finally {
      abortRef.current = null
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => (busy ? null : setOpen(false))}>
      <div
        ref={modalRef}
        className="modal export-audio-dialog export-video-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="批量导出 MP4"
        data-batch-export-dialog
        onClick={(event) => event.stopPropagation()}
      >
        <h3>批量导出（多预设 / 本地队列）</h3>
        <p className="pref-hint">
          复用离线逐帧渲染 + FFmpeg 编码，对当前工程按所选预设顺序导出到同一目录；单事务不修改工程。取消会停止当前文件并保留已完成文件。
        </p>
        <div className="export-audio-grid">
          <div className="pref-check" data-batch-export-presets>
            <span>导出预设（可多选）</span>
            {BUILTIN_EXPORT_PRESETS.map((preset) => (
              <label key={preset.id} className="video-inspector-check">
                <input
                  type="checkbox"
                  data-batch-export-preset={preset.id}
                  checked={selectedIds.includes(preset.id)}
                  disabled={busy}
                  onChange={() => togglePreset(preset.id)}
                />
                <span>{preset.label}</span>
              </label>
            ))}
          </div>
          <label>
            音频
            <select
              data-batch-export-audio-mode
              value={audioMode}
              disabled={busy}
              onChange={(event) => setAudioMode(event.target.value as ExportAudioMode)}
            >
              <option value="auto">自动（有可听音频才编码 AAC）</option>
              <option value="aac">始终编码 AAC 192k</option>
              <option value="none">无音轨</option>
            </select>
          </label>
          <label className="pref-check">
            <input
              type="checkbox"
              data-batch-export-burn-text
              checked={burnText}
              disabled={busy}
              onChange={(event) => setBurnText(event.target.checked)}
            />
            <span>烧录文本/字幕到画面</span>
          </label>
        </div>
        {planResult.error ? (
          <p className="modal-error" role="alert" data-batch-export-plan-error>
            {planResult.error}
          </p>
        ) : null}
        <div className="export-audio-preview" data-batch-export-summary>
          <div>
            <strong>待导出：</strong>
            <span>
              {planResult.items.length} 个文件 · 共 {totalFrames} 帧
            </span>
          </div>
          {planResult.items.map((item, index) => (
            <div key={item.preset.id} data-batch-export-item data-batch-export-preset-id={item.preset.id}>
              <strong>{planResult.hints[index]}</strong>
              <span className="pref-hint">
                {' '}
                · {item.plan.video.width}×{item.plan.video.height} @ {item.plan.video.fps}fps ·{' '}
                {item.plan.timing.frameCount} 帧 · {item.plan.includeAudio ? 'AAC' : '无音轨'}
              </span>
            </div>
          ))}
        </div>
        {error ? (
          <p className="modal-error" role="alert" data-batch-export-error>
            {error}
          </p>
        ) : null}
        {status ? (
          <div className="video-export-progress" data-batch-export-progress role="status">
            <div className="video-export-progress-bar">
              <div
                className="video-export-progress-fill"
                style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
              />
            </div>
            <span data-batch-export-status>
              {status} {busy ? `(${Math.round(progress)}%)` : ''}
            </span>
          </div>
        ) : null}
        {results.length > 0 ? (
          <div className="pref-hint" data-batch-export-results>
            {results.map((file) => (
              <div key={file} data-batch-export-result>
                {file}
              </div>
            ))}
          </div>
        ) : null}
        <div className="modal-actions">
          {busy ? (
            <button
              type="button"
              data-batch-export-cancel
              title="取消当前批量导出（停止当前文件并保留已完成文件）"
              onClick={() => abortRef.current?.abort()}
            >
              取消批量导出
            </button>
          ) : (
            <button type="button" data-batch-export-close onClick={() => setOpen(false)}>
              关闭
            </button>
          )}
          <button
            type="button"
            className="primary"
            data-batch-export-run
            disabled={busy || planResult.items.length === 0}
            title={
              planResult.items.length === 0
                ? '请至少选择一个导出预设'
                : '选择输出目录并按所选预设顺序批量导出 MP4'
            }
            onClick={() => void start()}
          >
            {busy ? '批量导出中…' : '选择目录并批量导出'}
          </button>
        </div>
      </div>
    </div>
  )
}
