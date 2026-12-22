import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { formatErrorMessage, notifySuccess } from '../state/notificationStore'
import {
  DEFAULT_AUDIO_EXPORT_OPTIONS,
  EXPORT_BIT_DEPTHS,
  EXPORT_MP3_BITRATES,
  EXPORT_SAMPLE_RATES,
  EXPORT_SCOPES,
  buildSingleExportFileName,
  buildStemExportFileName,
  estimateAudioExportBytes,
  formatExportBytes,
  formatExportDuration,
  getStemTracks,
  joinOutputPath,
  normalizeExportBitDepth,
  normalizeExportFormat,
  normalizeExportMp3Bitrate,
  normalizeExportSampleRate,
  resolveAudioExportPlan,
  scopeSupportsStems,
  type AudioExportFormat,
  type AudioExportOptions,
  type AudioExportScope,
  type ExportMp3Bitrate,
  type ExportSampleRate,
  type WavBitDepth,
} from '../export/exportScope'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

// R1-D：音频导出对话框（范围/格式/位深/采样率/分轨/预览估计/目录选择）。
export function ExportAudioDialog() {
  const [open, setOpen] = useState(false)
  const [scope, setScope] = useState<AudioExportScope>('session')
  const [format, setFormat] = useState<AudioExportFormat>(DEFAULT_AUDIO_EXPORT_OPTIONS.format)
  const [sampleRate, setSampleRate] = useState<ExportSampleRate>(
    DEFAULT_AUDIO_EXPORT_OPTIONS.sampleRate,
  )
  const [bitDepth, setBitDepth] = useState<WavBitDepth>(DEFAULT_AUDIO_EXPORT_OPTIONS.bitDepth)
  const [mp3Bitrate, setMp3Bitrate] = useState<ExportMp3Bitrate>(
    DEFAULT_AUDIO_EXPORT_OPTIONS.mp3Bitrate,
  )
  const [stems, setStems] = useState(false)
  const [outputDir, setOutputDir] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const modalRef = useRef<HTMLDivElement>(null)

  const project = useProjectStore((s) => s.project)
  const selection = useProjectStore((s) => s.selection)
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds)
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const currentTrackId = useProjectStore((s) => s.currentTrackId)

  useEffect(() => {
    const onOpen = () => {
      setScope('session')
      setFormat('wav')
      setSampleRate(48000)
      setBitDepth(16)
      setMp3Bitrate(192)
      setStems(false)
      setOutputDir('')
      setBusy(false)
      setStatus(null)
      setError(null)
      setOpen(true)
    }
    window.addEventListener('mondo:openExportAudio', onOpen)
    return () => window.removeEventListener('mondo:openExportAudio', onOpen)
  }, [])

  const plan = useMemo(
    () =>
      resolveAudioExportPlan({
        project,
        scope,
        selection,
        selectedClipIds,
        currentClipId,
        currentTrackId,
      }),
    [project, scope, selection, selectedClipIds, currentClipId, currentTrackId],
  )

  const options: AudioExportOptions = {
    format,
    sampleRate,
    bitDepth,
    mp3Bitrate,
    channels: 2,
  }
  const stemsAvailable = scopeSupportsStems(scope)
  const stemsActive = stems && stemsAvailable
  const stemTracks = useMemo(() => (plan.valid ? getStemTracks(project, plan) : []), [project, plan])
  const projectName = project.name || '未命名'
  const singleName = buildSingleExportFileName(projectName, plan.scope, format)
  const estimatedBytes = estimateAudioExportBytes(plan, options)
  const formatSummary =
    format === 'mp3'
      ? `MP3 · ${mp3Bitrate} kbps · ${(sampleRate / 1000).toFixed(1)} kHz · 立体声`
      : `WAV · ${sampleRate} Hz · ${bitDepth}-bit PCM · 立体声`
  const stemFiles = stemsActive
    ? stemTracks.map((track) =>
        buildStemExportFileName(projectName, track.ordinal, track.name, format),
      )
    : []

  const closeDialog = () => {
    if (busy) return
    setOpen(false)
    setError(null)
    setStatus(null)
  }

  useEscapeKey(open, closeDialog)
  useModalFocus(open, modalRef)

  if (!open) return null

  const pickOutputDir = async () => {
    try {
      const dir = await window.mondo.pickOutputDirectory()
      if (dir) {
        setOutputDir(dir)
        setError(null)
      }
    } catch (err) {
      setError(`选择输出目录失败：${formatErrorMessage(err)}`)
    }
  }

  const runExport = async () => {
    if (busy || !plan.valid) return
    setBusy(true)
    setError(null)
    setStatus('正在准备导出…')
    try {
      if (stemsActive) {
        let dir: string | null = outputDir
        if (!dir) {
          dir = await window.mondo.pickOutputDirectory()
          if (!dir) {
            setBusy(false)
            setStatus(null)
            setError('请选择分轨输出目录后再导出')
            return
          }
          setOutputDir(dir)
        }
        if (stemTracks.length === 0) {
          throw new Error('当前范围内没有可导出的轨道')
        }
        const written: string[] = []
        for (const track of stemTracks) {
          setStatus(`正在导出分轨 ${written.length + 1}/${stemTracks.length}：${track.name}`)
          const bytes = await useProjectStore.getState().renderAudioExport(plan, {
            ...options,
            onlyTrackId: track.id,
          })
          const fileName = buildStemExportFileName(
            projectName,
            track.ordinal,
            track.name,
            format,
          )
          const target = joinOutputPath(dir, fileName)
          const ok = await window.mondo.writeFile(target, bytes)
          if (!ok) throw new Error(`无法写入分轨文件：${target}`)
          written.push(target)
        }
        notifySuccess(`已导出 ${written.length} 个分轨文件`, dir)
        setBusy(false)
        setStatus(null)
        setOpen(false)
        return
      }

      const target =
        format === 'mp3'
          ? await window.mondo.saveMp3Dialog(singleName)
          : await window.mondo.saveWavDialog(singleName)
      if (!target) {
        setBusy(false)
        setStatus(null)
        return
      }
      setStatus('正在离线渲染导出音频…')
      const bytes = await useProjectStore.getState().renderAudioExport(plan, options)
      const ok = await window.mondo.writeFile(target, bytes)
      if (!ok) throw new Error(`无法写入导出文件：${target}`)
      notifySuccess('已导出音频', target)
      setBusy(false)
      setStatus(null)
      setOpen(false)
    } catch (err) {
      setBusy(false)
      setStatus(null)
      setError(`导出失败：${formatErrorMessage(err)}`)
    }
  }

  return (
    <div className="modal-backdrop" onClick={closeDialog}>
      <div
        ref={modalRef}
        className="modal export-audio-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="导出音频"
        data-export-dialog
        onClick={(e) => e.stopPropagation()}
      >
        <h3>导出音频</h3>
        <p className="pref-hint">
          离线渲染当前工程的目标范围并写入文件；不会修改工程内容或撤销历史。
        </p>
        <div className="export-audio-grid">
          <label>
            导出范围
            <select
              data-export-scope
              value={scope}
              disabled={busy}
              onChange={(e) => {
                const next = e.target.value as AudioExportScope
                setScope(next)
                if (!scopeSupportsStems(next)) setStems(false)
                setError(null)
                setStatus(null)
              }}
            >
              {EXPORT_SCOPES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            格式
            <select
              data-export-format
              value={format}
              disabled={busy}
              onChange={(e) => {
                setFormat(normalizeExportFormat(e.target.value))
                setError(null)
              }}
            >
              <option value="wav">WAV</option>
              <option value="mp3">MP3</option>
            </select>
          </label>
          <label>
            采样率
            <select
              data-export-sample-rate
              value={sampleRate}
              disabled={busy}
              onChange={(e) => setSampleRate(normalizeExportSampleRate(e.target.value))}
            >
              {EXPORT_SAMPLE_RATES.map((rate) => (
                <option key={rate} value={rate}>
                  {rate} Hz
                </option>
              ))}
            </select>
          </label>
          {format === 'wav' ? (
            <label>
              WAV 位深
              <select
                data-export-bit-depth
                value={bitDepth}
                disabled={busy}
                onChange={(e) => setBitDepth(normalizeExportBitDepth(e.target.value))}
              >
                {EXPORT_BIT_DEPTHS.map((depth) => (
                  <option key={depth} value={depth}>
                    {depth}-bit PCM
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              MP3 码率
              <select
                data-export-bitrate
                value={mp3Bitrate}
                disabled={busy}
                onChange={(e) => setMp3Bitrate(normalizeExportMp3Bitrate(e.target.value))}
              >
                {EXPORT_MP3_BITRATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate} kbps
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <label className="pref-check">
          <input
            type="checkbox"
            data-export-stems
            checked={stemsActive}
            disabled={!stemsAvailable || busy}
            onChange={(e) => {
              setStems(e.target.checked)
              setError(null)
            }}
          />
          <span>
            按轨道分轨导出（每轨一个文件）{!stemsAvailable ? '（仅整个会话/所选轨道可用）' : ''}
          </span>
        </label>

        {stemsActive && (
          <div className="export-audio-output">
            <button
              type="button"
              data-export-pick-dir
              disabled={busy}
              onClick={() => void pickOutputDir()}
            >
              选择输出目录…
            </button>
            <span className="pref-hint" data-export-output-dir>
              {outputDir || '（尚未选择输出目录）'}
            </span>
          </div>
        )}

        <div className="export-audio-preview" data-export-preview>
          <div>
            <strong>范围：</strong>
            <span data-export-preview-scope>{plan.scopeLabel}</span>
            <span className="pref-hint">
              {' '}
              · {plan.clipCount} 个片段 / {plan.trackCount} 条轨道
            </span>
          </div>
          <div>
            <strong>格式：</strong>
            <span data-export-preview-format>{formatSummary}</span>
          </div>
          <div>
            <strong>时长：</strong>
            <span data-export-preview-duration>
              {plan.valid ? formatExportDuration(plan.durationSec) : '—'}
            </span>
            <span className="pref-hint">
              {' '}
              · 预计大小{' '}
              <span data-export-preview-size>
                {plan.valid ? formatExportBytes(estimatedBytes) : '—'}
              </span>
            </span>
          </div>
          <div>
            <strong>{stemsActive ? '输出目录：' : '目标文件名：'}</strong>
            <span data-export-preview-target>
              {stemsActive ? outputDir || '（导出时选择输出目录）' : singleName}
            </span>
          </div>
          {stemsActive && stemFiles.length > 0 && (
            <ul className="export-audio-files" data-export-file-list>
              {stemFiles.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          )}
        </div>

        {!plan.valid && (
          <p className="modal-error" role="alert" data-export-plan-error>
            {plan.error}
          </p>
        )}
        {error && (
          <p className="modal-error" role="alert" data-export-error>
            {error}
          </p>
        )}
        {status && (
          <p className="pref-hint" data-export-status>
            {status}
          </p>
        )}

        <div className="modal-actions">
          <button type="button" data-export-close disabled={busy} onClick={closeDialog}>
            取消
          </button>
          <button
            type="button"
            className="primary"
            data-export-run
            disabled={busy || !plan.valid || (stemsActive && stemTracks.length === 0)}
            onClick={() => void runExport()}
          >
            {busy ? '导出中…' : stemsActive ? '导出分轨' : '导出'}
          </button>
        </div>
      </div>
    </div>
  )
}
