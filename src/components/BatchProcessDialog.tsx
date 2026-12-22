import { useEffect, useRef, useState } from 'react'
import { getAudioEngine } from '../audio/AudioEngine'
import { encodeWavFromBuffer } from '../audio/wavEncoder'
import {
  applyBatchProcessing,
  buildUniqueBatchOutputPath,
  cancelPendingBatchJobs,
  normalizeBatchOptions,
  summarizeBatchJobs,
  type BatchJobStatus,
} from '../audio/batchProcess'
import { MAX_TIME_STRETCH, MAX_TIME_TRANSFORM_SEMITONES, MIN_TIME_STRETCH, MIN_TIME_TRANSFORM_SEMITONES } from '../audio/timeTransform'
import { applyProcessChain } from '../audio/processChain'
import { listProcessTemplates, useProcessTemplateStore } from '../state/processTemplateStore'
import { useNotificationStore } from '../state/notificationStore'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

interface BatchJob {
  id: string
  name: string
  sourcePath: string
  status: BatchJobStatus
  error?: string
  outputPath?: string
  inputDurationSec?: number
  outputDurationSec?: number
}

const STATUS_LABELS: Record<BatchJobStatus, string> = {
  pending: '待处理',
  running: '处理中',
  done: '完成',
  error: '失败',
  cancelled: '已取消',
}

// R0-BO / R0-BS：批量音频文件处理面板（自定义变速变调 + 可选峰值标准化，或加载 Process 处理链模板；队列顺序执行、失败报告、取消剩余、输出到指定目录）。
export function BatchProcessDialog() {
  const [open, setOpen] = useState(false)
  const [jobs, setJobs] = useState<BatchJob[]>([])
  const [outputDir, setOutputDir] = useState('')
  const [semitones, setSemitones] = useState('0')
  const [stretch, setStretch] = useState('1')
  const [normalize, setNormalize] = useState(false)
  const [templateId, setTemplateId] = useState('custom')
  const [suffix, setSuffix] = useState('_processed')
  const [running, setRunning] = useState(false)
  const [cancelRequested, setCancelRequested] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cancelRef = useRef(false)
  const jobSeq = useRef(0)
  const modalRef = useRef<HTMLDivElement>(null)
  const userTemplates = useProcessTemplateStore((state) => state.userTemplates)
  const templates = listProcessTemplates(userTemplates)

  useEffect(() => {
    const onOpen = () => {
      setJobs([])
      setOutputDir('')
      setSemitones('0')
      setStretch('1')
      setNormalize(false)
      setTemplateId('custom')
      setSuffix('_processed')
      setRunning(false)
      setCancelRequested(false)
      setError(null)
      setOpen(true)
    }
    window.addEventListener('mondo:openBatchProcess', onOpen)
    return () => window.removeEventListener('mondo:openBatchProcess', onOpen)
  }, [])

  useEscapeKey(open, () => {
    if (!running) setOpen(false)
  })
  useModalFocus(open, modalRef)

  if (!open) return null

  const summary = summarizeBatchJobs(jobs)
  const selectedTemplate =
    templateId === 'custom' ? undefined : templates.find((tpl) => tpl.id === templateId)
  const changed =
    Boolean(selectedTemplate) ||
    Math.abs(normalizeBatchOptions({
      semitones: Number(semitones),
      stretch: Number(stretch),
    }).semitones) > 0.0001 ||
    Math.abs(normalizeBatchOptions({ stretch: Number(stretch) }).stretch - 1) > 0.0001 ||
    normalize

  const addFiles = async () => {
    if (running) return
    const files = await window.mondo.openAudioFiles()
    if (!files || files.length === 0) return
    setError(null)
    setJobs((prev) => {
      const known = new Set(prev.map((job) => job.sourcePath))
      const next = [...prev]
      for (const file of files) {
        if (known.has(file.filePath)) continue
        known.add(file.filePath)
        next.push({
          id: `batch_${Date.now().toString(36)}_${++jobSeq.current}`,
          name: file.fileName,
          sourcePath: file.filePath,
          status: 'pending',
        })
      }
      return next
    })
  }

  const pickOutputDir = async () => {
    if (running) return
    const dir = await window.mondo.pickOutputDirectory()
    if (dir) setOutputDir(dir)
  }

  const runBatch = async (startJobs: BatchJob[]) => {
    const pending = startJobs.some((job) => job.status === 'pending')
    if (!pending) {
      setError('请先添加待处理音频文件')
      return
    }
    if (!outputDir.trim()) {
      setError('请先选择输出目录')
      return
    }
    const opts = normalizeBatchOptions({
      semitones: Number(semitones),
      stretch: Number(stretch),
      normalize,
    })
    const templatesNow = listProcessTemplates(useProcessTemplateStore.getState().userTemplates)
    const activeTemplate =
      templateId === 'custom'
        ? undefined
        : templatesNow.find((tpl) => tpl.id === templateId)
    let currentJobs = startJobs
    const updateJob = (id: string, patch: Partial<BatchJob>) => {
      currentJobs = currentJobs.map((job) => (job.id === id ? { ...job, ...patch } : job))
      setJobs(currentJobs)
    }
    cancelRef.current = false
    setCancelRequested(false)
    setRunning(true)
    setError(null)
    const engine = getAudioEngine()
    const usedPaths = new Set<string>()
    for (const job of startJobs) {
      if (job.outputPath) usedPaths.add(job.outputPath.toLowerCase())
    }
    for (const job of startJobs) {
      if (job.status !== 'pending') continue
      if (cancelRef.current) break
      updateJob(job.id, { status: 'running', error: undefined })
      const decodeKey = `batch_decode_${job.id}_${Date.now().toString(36)}`
      try {
        const bytes = await window.mondo.readFileBytes(job.sourcePath)
        const inputBuffer = await engine.loadWav(bytes, decodeKey, job.name)
        const channels: Float32Array[] = []
        for (let c = 0; c < inputBuffer.numberOfChannels; c++) {
          channels.push(inputBuffer.getChannelData(c))
        }
        const processed = activeTemplate
          ? applyProcessChain(channels, activeTemplate.steps)
          : applyBatchProcessing(channels, opts)
        const outputChannels = Math.max(1, processed.length)
        const outputBuffer = engine.ensureContext().createBuffer(
          outputChannels,
          Math.max(1, processed[0]?.length ?? 1),
          inputBuffer.sampleRate,
        )
        for (let c = 0; c < outputChannels; c++) {
          if (processed[c]) outputBuffer.copyToChannel(processed[c]!, c)
        }
        const outputPath = buildUniqueBatchOutputPath(outputDir, job.name, suffix, usedPaths)
        const written = await window.mondo.writeFile(
          outputPath,
          encodeWavFromBuffer(outputBuffer),
        )
        if (!written) throw new Error('写入输出文件失败')
        updateJob(job.id, {
          status: 'done',
          outputPath,
          inputDurationSec: inputBuffer.duration,
          outputDurationSec: outputBuffer.duration,
        })
      } catch (err) {
        updateJob(job.id, {
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        })
      } finally {
        engine.removeBuffer(decodeKey)
      }
    }
    if (cancelRef.current) {
      currentJobs = cancelPendingBatchJobs(currentJobs).map((job) =>
        job.status === 'running' ? { ...job, status: 'cancelled' } : job,
      )
      setJobs(currentJobs)
    }
    cancelRef.current = false
    setCancelRequested(false)
    setRunning(false)
    const finalSummary = summarizeBatchJobs(currentJobs)
    if (finalSummary.done > 0) {
      useNotificationStore.getState().notify({
        kind: 'success',
        message: `批量处理完成 ${finalSummary.done} 个文件`,
        detail: `失败 ${finalSummary.error} / 取消 ${finalSummary.cancelled}；输出目录：${outputDir}`,
      })
    }
  }

  const retryFailed = () => {
    if (running) return
    const retried = jobs.map((job) =>
      job.status === 'error' ? { ...job, status: 'pending' as const, error: undefined } : job,
    )
    setJobs(retried)
    void runBatch(retried)
  }

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!running) setOpen(false)
      }}
    >
      <div
        className="modal batch-process-modal"
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="批量处理音频文件"
        onClick={(e) => e.stopPropagation()}
      >
        <h3>批量处理音频文件</h3>
        <p className="pref-hint">
          队列顺序处理所选音频文件：离线变速变调（WSOLA + 重采样）与可选峰值标准化；输出 WAV 到指定目录。
        </p>
        <div className="pref-actions">
          <button data-batch-add onClick={() => void addFiles()} disabled={running}>
            添加音频文件…
          </button>
          <button data-batch-pick-dir onClick={() => void pickOutputDir()} disabled={running}>
            选择输出目录…
          </button>
        </div>
        <p className="pref-hint" data-batch-output-path>
          输出目录：{outputDir || '（未选择）'}
        </p>
        <div className="batch-process-options">
          <label>
            处理模板
            <select
              data-batch-template-select
              value={templateId}
              disabled={running}
              onChange={(e) => setTemplateId(e.target.value)}
            >
              <option value="custom">自定义（下方选项）</option>
              {templates.map((tpl) => (
                <option key={tpl.id} value={tpl.id}>
                  {tpl.builtin ? '预设 · ' : '用户 · '}
                  {tpl.name}
                </option>
              ))}
            </select>
          </label>
          {selectedTemplate && (
            <p className="pref-hint" data-batch-template-summary>
              已选模板：{selectedTemplate.name}（{selectedTemplate.steps.length} 步）
            </p>
          )}
          <label>
            变调（半音 {MIN_TIME_TRANSFORM_SEMITONES}..{MAX_TIME_TRANSFORM_SEMITONES}）
            <input
              data-batch-semitones
              type="number"
              step="1"
              min={MIN_TIME_TRANSFORM_SEMITONES}
              max={MAX_TIME_TRANSFORM_SEMITONES}
              value={semitones}
              disabled={running || Boolean(selectedTemplate)}
              onChange={(e) => setSemitones(e.target.value)}
            />
          </label>
          <label>
            时间倍率（{MIN_TIME_STRETCH}..{MAX_TIME_STRETCH}）
            <input
              data-batch-stretch
              type="number"
              step="0.05"
              min={MIN_TIME_STRETCH}
              max={MAX_TIME_STRETCH}
              value={stretch}
              disabled={running || Boolean(selectedTemplate)}
              onChange={(e) => setStretch(e.target.value)}
            />
          </label>
          <label>
            输出后缀
            <input
              data-batch-suffix
              type="text"
              value={suffix}
              disabled={running}
              onChange={(e) => setSuffix(e.target.value)}
            />
          </label>
          <label className="pref-check">
            <input
              data-batch-normalize
              type="checkbox"
              checked={normalize}
              disabled={running || Boolean(selectedTemplate)}
              onChange={(e) => setNormalize(e.target.checked)}
            />
            <span>峰值标准化到 -1 dBFS</span>
          </label>
        </div>
        {error && (
          <p className="modal-error" role="alert" data-batch-error>
            {error}
          </p>
        )}
        <p className="pref-hint" data-batch-summary>
          任务 {summary.total} · 待处理 {summary.pending} · 处理中 {summary.running} · 完成{' '}
          {summary.done} · 失败 {summary.error} · 取消 {summary.cancelled}
        </p>
        {jobs.length > 0 && (
          <ul className="batch-job-list" data-batch-jobs>
            {jobs.map((job) => (
              <li key={job.id} data-batch-job={job.id} data-batch-status={job.status}>
                <div className="batch-job-row">
                  <span className="batch-job-name" data-batch-job-name>
                    {job.name}
                  </span>
                  <span className={`batch-job-status status-${job.status}`} data-batch-job-status>
                    {STATUS_LABELS[job.status]}
                  </span>
                  <button
                    className="mini-btn"
                    data-batch-remove={job.id}
                    title={`移除 ${job.name}`}
                    disabled={running || job.status === 'running'}
                    onClick={() => setJobs((prev) => prev.filter((item) => item.id !== job.id))}
                  >
                    移除
                  </button>
                </div>
                {job.error && (
                  <div className="batch-job-error" role="alert" data-batch-job-error>
                    {job.error}
                  </div>
                )}
                {job.outputPath && (
                  <div className="pref-hint" data-batch-job-output>
                    → {job.outputPath}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="modal-actions">
          <button data-batch-close onClick={() => setOpen(false)} disabled={running}>
            关闭
          </button>
          {jobs.some((job) => job.status === 'error') && (
            <button data-batch-retry onClick={retryFailed} disabled={running}>
              重试失败
            </button>
          )}
          {running && (
            <button
              data-batch-cancel
              onClick={() => {
                cancelRef.current = true
                setCancelRequested(true)
              }}
              disabled={cancelRequested}
            >
              {cancelRequested ? '等待当前文件完成…' : '取消剩余'}
            </button>
          )}
          <button
            className="primary"
            data-batch-run
            onClick={() => void runBatch(jobs)}
            disabled={running || jobs.length === 0 || (!changed && !jobs.some((j) => j.status === 'pending'))}
          >
            {running ? '处理中…' : '开始处理'}
          </button>
        </div>
      </div>
    </div>
  )
}
