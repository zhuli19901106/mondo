import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { useNotificationStore } from '../state/notificationStore'
import {
  MAX_TIME_STRETCH,
  MAX_TIME_TRANSFORM_SEMITONES,
  MIN_TIME_STRETCH,
  MIN_TIME_TRANSFORM_SEMITONES,
  normalizeTimeTransformOptions,
  timeTransformDurations,
} from '../audio/timeTransform'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

// R0-BN：音频片段离线变速变调对话框（WSOLA 时间伸缩 + 重采样变调；单事务可撤销）。
export function TimeStretchDialog() {
  const [open, setOpen] = useState(false)
  const [clipId, setClipId] = useState<string | null>(null)
  const [clipName, setClipName] = useState('')
  const [sourceDuration, setSourceDuration] = useState(0)
  const [semitones, setSemitones] = useState('0')
  const [stretch, setStretch] = useState('1')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const modalRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onOpen = () => {
      const s = useProjectStore.getState()
      const clip = s.project.clips.find((c) => c.id === s.currentClipId)
      if (!clip || clip.kind !== 'audio') return
      setClipId(clip.id)
      setClipName(clip.name)
      setSourceDuration(clip.duration)
      setSemitones('0')
      setStretch('1')
      setError(null)
      setBusy(false)
      setOpen(true)
    }
    window.addEventListener('mondo:openTimeStretch', onOpen)
    return () => window.removeEventListener('mondo:openTimeStretch', onOpen)
  }, [])

  useEscapeKey(open, () => {
    if (!busy) setOpen(false)
  })
  useModalFocus(open, modalRef)

  if (!open) return null

  const parsedSemitones = Number(semitones)
  const parsedStretch = Number(stretch)
  const normalized = normalizeTimeTransformOptions({
    semitones: Number.isFinite(parsedSemitones) ? parsedSemitones : 0,
    stretch: Number.isFinite(parsedStretch) ? parsedStretch : 1,
  })
  const durations = timeTransformDurations(sourceDuration, normalized)
  const changed =
    Math.abs(normalized.semitones) > 0.0001 || Math.abs(normalized.stretch - 1) > 0.0001

  const apply = async () => {
    if (!clipId || busy) return
    setBusy(true)
    setError(null)
    const result = await useProjectStore.getState().stretchClipTimePitch(clipId, normalized)
    setBusy(false)
    if (!result.ok) {
      setError(result.error ?? '变速变调处理失败')
      return
    }
    setOpen(false)
    useNotificationStore.getState().notify({
      kind: 'success',
      message: '已应用变速变调',
      detail: `变调 ${normalized.semitones >= 0 ? '+' : ''}${normalized.semitones.toFixed(1)} 半音 / 倍率 ${normalized.stretch.toFixed(2)}×（可 Ctrl+Z 撤销）`,
    })
  }

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!busy) setOpen(false)
      }}
    >
      <div
        className="modal"
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="变速变调"
        onClick={(e) => e.stopPropagation()}
      >
        <h3>变速变调</h3>
        <p className="pref-hint">
          片段：{clipName} · 原时长 {durations.sourceSec.toFixed(2)}s → 目标{' '}
          <strong data-time-duration>{durations.targetSec.toFixed(2)}s</strong>（音高 ×
          {durations.pitchRatio.toFixed(3)}）
        </p>
        <label>
          变调（半音 {MIN_TIME_TRANSFORM_SEMITONES}..{MAX_TIME_TRANSFORM_SEMITONES}）
          <input
            data-time-semitones
            type="number"
            step="1"
            min={MIN_TIME_TRANSFORM_SEMITONES}
            max={MAX_TIME_TRANSFORM_SEMITONES}
            value={semitones}
            disabled={busy}
            onChange={(e) => setSemitones(e.target.value)}
          />
        </label>
        <label>
          时间倍率（{MIN_TIME_STRETCH}..{MAX_TIME_STRETCH}）
          <input
            data-time-stretch
            type="number"
            step="0.05"
            min={MIN_TIME_STRETCH}
            max={MAX_TIME_STRETCH}
            value={stretch}
            disabled={busy}
            onChange={(e) => setStretch(e.target.value)}
          />
        </label>
        <p className="pref-hint">
          离线处理当前音频片段（WSOLA 时间伸缩保持音高；变调保持目标时长），写入时间线媒体并可单步撤销。
        </p>
        {error && (
          <p className="modal-error" role="alert" data-time-error>
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button onClick={() => setOpen(false)} disabled={busy}>
            取消
          </button>
          <button
            className="primary"
            data-time-apply
            onClick={() => void apply()}
            disabled={busy || !changed}
          >
            {busy ? '处理中…' : '应用'}
          </button>
        </div>
      </div>
    </div>
  )
}
