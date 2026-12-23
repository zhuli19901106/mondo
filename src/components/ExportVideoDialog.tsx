import { useEffect, useMemo, useRef, useState } from 'react'
import type { Project } from '../audio/Clip'
import { isAudioClip } from '../audio/Clip'
import { useProjectStore } from '../state/projectStore'
import { formatErrorMessage, notifySuccess } from '../state/notificationStore'
import {
  ExportPlanError,
  buildExportPlan,
  computeSequenceEndFrame,
  exportRangeFromSeconds,
  sequenceEndSec,
  type ExportAudioMode,
  type ExportHardwareMode,
  type ExportPlan,
  type ExportQualityMode,
} from '../video/exportPlan'
import { renderExportAudioWav } from '../video/exportAudio'
import { summarizeProjectLoudness } from '../audio/analysis'
import { ExportFrameError, ExportFrameRenderer } from '../video/frameExport'
import { cloneProjectForExport } from '../video/exportSnapshot'
import { serializeSrt, serializeVtt, textClipsToSubtitleCues } from '../video/subtitles'
import {
  normalizeVideoExportCrf,
  normalizeVideoExportFps,
  normalizeVideoExportHeight,
} from '../api/videoDefaults'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

const RESOLUTIONS = [
  { value: '1080', label: '1920×1080 基准（1080p）', height: 1080 },
  { value: '720', label: '720p', height: 720 },
  { value: '540', label: '540p', height: 540 },
  { value: '360', label: '360p（快速）', height: 360 },
] as const

const FPS_OPTIONS = [24, 25, 30, 60] as const

const EXPORT_PRESETS = [
  { id: 'custom', label: '自定义', resolution: '', fps: 0, crf: 0 },
  { id: 'high1080', label: '1080p30 高质量', resolution: '1080', fps: 30, crf: 18 },
  { id: 'fast720', label: '720p30 快速分享', resolution: '720', fps: 30, crf: 23 },
  { id: 'smooth60', label: '1080p60 流畅', resolution: '1080', fps: 60, crf: 20 },
  { id: 'small360', label: '360p 预览小样', resolution: '360', fps: 30, crf: 28 },
] as const

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0.00 s'
  if (sec < 60) return `${sec.toFixed(2)} s`
  const minutes = Math.floor(sec / 60)
  const rest = sec - minutes * 60
  return `${minutes}:${rest.toFixed(2).padStart(5, '0')}`
}

export function ExportVideoDialog() {
  const [open, setOpen] = useState(false)
  const [scope, setScope] = useState<'sequence' | 'fromPlayhead'>('sequence')
  const [resolution, setResolution] = useState<string>('1080')
  const [fps, setFps] = useState<number>(30)
  const [qualityMode, setQualityMode] = useState<ExportQualityMode>('crf')
  const [crf, setCrf] = useState(18)
  const [presetId, setPresetId] = useState<string>('custom')
  const [bitrateKbps, setBitrateKbps] = useState(8000)
  const [audioMode, setAudioMode] = useState<ExportAudioMode>('auto')
  const [burnSubtitles, setBurnSubtitles] = useState(true)
  const [sidecarFormat, setSidecarFormat] = useState<'srt' | 'vtt' | 'none'>('srt')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const modalRef = useRef<HTMLDivElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const prefsRequestRef = useRef(0)

  const project = useProjectStore((s) => s.project)
  const currentTime = useProjectStore((s) => s.currentTime)

  useEffect(() => {
    const onOpen = () => {
      const store = useProjectStore.getState()
      const canvasFps = store.project.canvas.frameRate || 30
      setScope('sequence')
      setResolution('1080')
      setFps(FPS_OPTIONS.includes(canvasFps as (typeof FPS_OPTIONS)[number]) ? canvasFps : 30)
      setQualityMode('crf')
      setCrf(18)
      setPresetId('custom')
      setBitrateKbps(8000)
      setAudioMode('auto')
      setBurnSubtitles(true)
      setSidecarFormat('srt')
      setBusy(false)
      setStatus(null)
      setError(null)
      setProgress(0)
      abortRef.current = null
      setOpen(true)
      const requestId = ++prefsRequestRef.current
      void window.mondo
        .getUserState()
        .then((user) => {
          if (prefsRequestRef.current !== requestId) return
          setResolution(String(normalizeVideoExportHeight(user.settings.videoExportHeight, 1080)))
          setFps(normalizeVideoExportFps(user.settings.videoExportFps, 30))
          setCrf(normalizeVideoExportCrf(user.settings.videoExportCrf, 18))
        })
        .catch((err) => {
          console.warn('[mondo] 读取视频默认偏好失败，使用默认值:', err)
        })
    }
    window.addEventListener('mondo:openExportVideo', onOpen)
    return () => window.removeEventListener('mondo:openExportVideo', onOpen)
  }, [])

  const planResult = useMemo((): { plan: ExportPlan | null; error: string | null } => {
    try {
      const sequenceFps = project.canvas.frameRate > 0 ? project.canvas.frameRate : 30
      const range =
        scope === 'fromPlayhead'
          ? exportRangeFromSeconds(
              currentTime,
              sequenceEndSec(project),
              sequenceFps,
              computeSequenceEndFrame(project),
            )
          : null
      const height = RESOLUTIONS.find((item) => item.value === resolution)?.height ?? 1080
      const hardware: ExportHardwareMode = 'off'
      const plan = buildExportPlan(project, {
        range,
        height,
        fps,
        quality:
          qualityMode === 'bitrate'
            ? { mode: 'bitrate', bitrateKbps }
            : { mode: 'crf', crf },
        audioMode,
        hardware,
      })
      return { plan, error: null }
    } catch (err) {
      return {
        plan: null,
        error: err instanceof ExportPlanError ? err.message : formatErrorMessage(err),
      }
    }
  }, [project, currentTime, scope, resolution, fps, qualityMode, crf, bitrateKbps, audioMode])

  const loudness = useMemo(() => summarizeProjectLoudness(project), [project])
  const plan = planResult.plan
  const durationSec = plan?.timing.durationSec ?? 0
  const estimatedBytes = plan
    ? Math.max(
        64 * 1024,
        Math.round(
          (durationSec *
            ((plan.video.quality.mode === 'bitrate' ? plan.video.quality.bitrateKbps : 6000) +
              (plan.includeAudio ? plan.audio.bitrateKbps : 0)) *
            1000) /
            8,
        ),
      )
    : 0

  const cancelRunning = async () => {
    const controller = abortRef.current
    if (!controller) return
    if (!controller.signal.aborted) controller.abort()
    setStatus('正在取消导出…')
  }

  const closeDialog = () => {
    if (busy) return
    setOpen(false)
    setError(null)
    setStatus(null)
    setProgress(0)
  }

  useEscapeKey(open, closeDialog)
  useModalFocus(open, modalRef)

  if (!open) return null

  const runExport = async () => {
    if (busy || !plan) return
    const picked = await window.mondo.saveVideoDialog(plan.fileNameHint)
    if (!picked) return
    const outputPath = picked.toLowerCase().endsWith('.mp4') ? picked : `${picked}.mp4`
    const jobId = `export-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    void window.mondo
      .setUserSettings({
        videoExportHeight: Number(resolution) as 1080 | 720 | 540 | 360,
        videoExportFps: fps as 24 | 25 | 30 | 60,
        videoExportCrf: crf,
      })
      .catch((err) => console.warn('[mondo] 保存视频导出偏好失败:', err))
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setError(null)
    setStatus('准备导出…')
    setProgress(1)
    let started = false
    let frameRenderer: ExportFrameRenderer | null = null
    const state = useProjectStore.getState()
    const snapshot = cloneProjectForExport(state.project)
    const mediaRuntime = { ...state.visualMediaRuntime }
    const reverbEnabled = state.ui.reverbBusEnabled
    const reverbLevel = state.ui.reverbBusLevel
    try {
      let audioWav: ArrayBuffer | undefined
      if (plan.includeAudio && plan.audio.mode === 'aac') {
        setStatus('离线渲染时间线音频…')
        const rendered = await renderExportAudioWav(snapshot, plan, mediaRuntime, {
          reverbEnabled,
          reverbLevel,
          signal: controller.signal,
          jobId,
          onProgress: (phase, ratio) => {
            if (controller.signal.aborted) return
            setStatus(phase === 'preparing-audio' ? '准备视频内嵌音频…' : '离线渲染时间线音频…')
            if (typeof ratio === 'number') setProgress(1 + ratio * 4)
          },
        })
        if (rendered) audioWav = rendered.wav
      }
      if (controller.signal.aborted) {
        const err = new Error('操作已取消')
        err.name = 'AbortError'
        throw err
      }
      setStatus('启动 FFmpeg 编码器…')
      setProgress(6)
      const startedResult = await window.mondo.exportVideoStart(jobId, plan, {
        outputPath,
        ...(audioWav ? { audioWav } : {}),
      })
      if (!startedResult.ok) throw new Error(startedResult.error)
      started = true
      frameRenderer = new ExportFrameRenderer(
        snapshot,
        mediaRuntime,
        plan.video.width,
        plan.video.height,
        { burnText: burnSubtitles },
      )
      const totalFrames = plan.timing.frameCount
      for (let index = 0; index < totalFrames; index += 1) {
        if (controller.signal.aborted) {
          const err = new Error('操作已取消')
          err.name = 'AbortError'
          throw err
        }
        setStatus(`逐帧渲染 ${index + 1}/${totalFrames}…`)
        const timeSec = plan.timing.startSec + index / plan.video.fps
        const rgba = await frameRenderer.renderFrame(timeSec, index)
        if (controller.signal.aborted) {
          const err = new Error('操作已取消')
          err.name = 'AbortError'
          throw err
        }
        const frameResult = await window.mondo.exportVideoFrame(
          jobId,
          rgba.buffer as ArrayBuffer,
        )
        if (!frameResult.ok) {
          const err = new Error(frameResult.error)
          if (frameResult.cancelled) err.name = 'AbortError'
          throw err
        }
        setProgress(6 + Math.round(((index + 1) / totalFrames) * 90))
      }
      frameRenderer.dispose()
      frameRenderer = null
      if (controller.signal.aborted) {
        const err = new Error('操作已取消')
        err.name = 'AbortError'
        throw err
      }
      setStatus('正在编码并写入目标文件…')
      setProgress(98)
      const finished = await window.mondo.exportVideoFinish(jobId)
      started = false
      if (!finished.ok) {
        const err = new Error(finished.error)
        if (finished.cancelled) err.name = 'AbortError'
        throw err
      }
      setProgress(100)
      let sidecarPath: string | null = null
      if (!burnSubtitles && sidecarFormat !== 'none') {
        const cues = textClipsToSubtitleCues(snapshot.visualClips)
        if (cues.length > 0) {
          const base = finished.outputPath.replace(/\.mp4$/i, '')
          const target = `${base}.${sidecarFormat}`
          const content =
            sidecarFormat === 'vtt' ? serializeVtt(cues) : serializeSrt(cues)
          const written = await window.mondo.writeFile(target, content)
          if (!written) throw new Error('字幕 sidecar 写入失败')
          sidecarPath = target
        }
      }
      notifySuccess(
        '已导出 MP4 视频',
        sidecarPath ? `${finished.outputPath}（字幕 sidecar：${sidecarPath}）` : finished.outputPath,
      )
      setBusy(false)
      setStatus(null)
      setOpen(false)
      setProgress(0)
    } catch (err) {
      if (started) {
        try {
          await window.mondo.exportVideoCancel(jobId)
        } catch (cancelError) {
          console.warn('[mondo] 取消导出任务失败:', cancelError)
        }
      }
      const message = formatErrorMessage(err)
      const aborted =
        controller.signal.aborted ||
        (err instanceof Error && err.name === 'AbortError') ||
        /取消/.test(message)
      setBusy(false)
      setProgress(0)
      if (aborted) {
        setError(null)
        setStatus('已取消导出（未修改目标文件）')
      } else {
        setStatus(null)
        setError(`导出失败：${message}`)
      }
    } finally {
      if (frameRenderer) frameRenderer.dispose()
      abortRef.current = null
    }
  }

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!busy) closeDialog()
      }}
    >
      <div
        ref={modalRef}
        className="modal export-audio-dialog export-video-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="导出视频 MP4"
        data-export-video-dialog
        onClick={(event) => event.stopPropagation()}
      >
        <h3>导出视频（MP4）</h3>
        <p className="pref-hint">
          使用离线逐帧渲染 + FFmpeg H.264/AAC 编码；导出期间使用工程快照，不修改工程或撤销历史。
        </p>
        <div className="export-audio-grid">
          <label>
            导出预设
            <select
              data-video-export-preset
              value={presetId}
              disabled={busy}
              onChange={(event) => {
                const next = event.target.value
                setPresetId(next)
                const preset = EXPORT_PRESETS.find((item) => item.id === next)
                if (!preset || preset.id === 'custom') return
                setResolution(preset.resolution)
                setFps(preset.fps)
                setQualityMode('crf')
                setCrf(preset.crf)
              }}
            >
              {EXPORT_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            导出范围
            <select
              data-video-export-scope
              value={scope}
              disabled={busy}
              onChange={(event) => setScope(event.target.value as typeof scope)}
            >
              <option value="sequence">整序列</option>
              <option value="fromPlayhead">从播放头到序列末尾</option>
            </select>
          </label>
          <label>
            分辨率
            <select
              data-video-export-resolution
              value={resolution}
              disabled={busy}
              onChange={(event) => {
                setResolution(event.target.value)
                setPresetId('custom')
              }}
            >
              {RESOLUTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            帧率
            <select
              data-video-export-fps
              value={String(fps)}
              disabled={busy}
              onChange={(event) => {
                setFps(Number(event.target.value))
                setPresetId('custom')
              }}
            >
              {FPS_OPTIONS.map((item) => (
                <option key={item} value={item}>
                  {item} fps
                </option>
              ))}
            </select>
          </label>
          <label>
            音频
            <select
              data-video-export-audio-mode
              value={audioMode}
              disabled={busy}
              onChange={(event) => setAudioMode(event.target.value as ExportAudioMode)}
            >
              <option value="auto">自动（有可听音频时 AAC 192k）</option>
              <option value="aac">始终编码 AAC 192k</option>
              <option value="none">无音轨</option>
            </select>
          </label>
          <label>
            质量模式
            <select
              data-video-export-quality-mode
              value={qualityMode}
              disabled={busy}
              onChange={(event) => setQualityMode(event.target.value as ExportQualityMode)}
            >
              <option value="crf">恒定质量 CRF（默认 18）</option>
              <option value="bitrate">目标码率</option>
            </select>
          </label>
          <label className="pref-check">
            <input
              type="checkbox"
              data-video-export-burn-text
              checked={burnSubtitles}
              disabled={busy}
              onChange={(event) => setBurnSubtitles(event.target.checked)}
            />
            <span>烧录文本/字幕到画面</span>
          </label>
          {!burnSubtitles ? (
            <label>
              字幕 sidecar
              <select
                data-video-export-sidecar
                value={sidecarFormat}
                disabled={busy}
                onChange={(event) =>
                  setSidecarFormat(event.target.value as 'srt' | 'vtt' | 'none')
                }
              >
                <option value="srt">同时导出 SRT sidecar</option>
                <option value="vtt">同时导出 VTT sidecar</option>
                <option value="none">不导出 sidecar（仅无字幕画面）</option>
              </select>
            </label>
          ) : null}
          {qualityMode === 'crf' ? (
            <label>
              CRF（0–51，越小越清晰）
              <input
                type="number"
                data-video-export-crf
                min={0}
                max={51}
                step={1}
                value={crf}
                disabled={busy}
                onChange={(event) => {
                  setCrf(Number(event.target.value))
                  setPresetId('custom')
                }}
              />
            </label>
          ) : (
            <label>
              视频码率（kbps）
              <input
                type="number"
                data-video-export-bitrate
                min={100}
                max={200000}
                step={100}
                value={bitrateKbps}
                disabled={busy}
                onChange={(event) => setBitrateKbps(Number(event.target.value))}
              />
            </label>
          )}
        </div>

        <div className="export-audio-preview" data-video-export-summary>
          {plan ? (
            <>
              <div>
                <strong>输出：</strong>
                <span data-video-export-target>
                  {plan.video.width}×{plan.video.height} · {plan.video.fps} fps · H.264{' '}
                  {plan.video.quality.mode === 'crf'
                    ? `CRF ${plan.video.quality.crf}`
                    : `${plan.video.quality.bitrateKbps} kbps`}
                </span>
              </div>
              <div>
                <strong>音频：</strong>
                <span data-video-export-audio-summary>
                  {plan.includeAudio
                    ? `AAC ${plan.audio.bitrateKbps} kbps · ${plan.audio.sampleRate} Hz 立体声`
                    : '无音轨（-an）'}
                </span>
              </div>
              <div>
                <strong>时长 / 帧数：</strong>
                <span data-video-export-duration>{formatDuration(plan.timing.durationSec)}</span>
                <span className="pref-hint">
                  {' '}
                  · <span data-video-export-frames>{plan.timing.frameCount}</span> 帧 · 预计{' '}
                  {formatBytes(estimatedBytes)}
                </span>
              </div>
              <div>
                <strong>文件名：</strong>
                <span>{plan.fileNameHint}</span>
              </div>
              <div data-video-export-loudness>
                <strong>响度估算（非认证）：</strong>
                <span>
                  {loudness
                    ? `≈ ${loudness.lufsApprox.toFixed(1)} LUFS · RMS ${loudness.rmsDb.toFixed(1)} dBFS · 峰值 ${loudness.peakDb.toFixed(1)} dBFS${loudness.clippedSamples > 0 ? ` · 削波样本 ${loudness.clippedSamples}` : ''}`
                    : '暂无已缓存音频缓冲（近似 LUFS 仅作本地提示，非认证）'}
                </span>
              </div>
            </>
          ) : null}
        </div>

        {planResult.error ? (
          <p className="modal-error" role="alert" data-video-export-plan-error>
            {planResult.error}
          </p>
        ) : null}
        {error ? (
          <p className="modal-error" role="alert" data-video-export-error>
            {error}
          </p>
        ) : null}
        {busy || status ? (
          <div className="video-export-progress" data-video-export-progress role="status">
            <div className="video-export-progress-bar">
              <div
                className="video-export-progress-fill"
                style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
              />
            </div>
            <span data-video-export-status>
              {status ?? '导出中…'} {busy ? `(${Math.round(progress)}%)` : ''}
            </span>
          </div>
        ) : null}

        <div className="modal-actions">
          {busy ? (
            <button
              type="button"
              data-video-export-cancel
              onClick={() => void cancelRunning()}
            >
              取消导出
            </button>
          ) : (
            <button type="button" data-video-export-close onClick={closeDialog}>
              关闭
            </button>
          )}
          <button
            type="button"
            className="primary"
            data-video-export-run
            disabled={busy || !plan}
            onClick={() => void runExport()}
          >
            {busy ? '导出中…' : '导出 MP4…'}
          </button>
        </div>
      </div>
    </div>
  )
}
