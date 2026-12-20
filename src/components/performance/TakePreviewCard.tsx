// Take 预览卡（B1）：试听原始/量化、调整量化网格与强度、接受/拒绝/重录、可选存为 Seed。
// 只读 Take 内存草稿；接受 / 存 Seed 由父级执行单次 store commit。

import { useEffect, useMemo, useRef, useState } from 'react'
import { getAudioEngine } from '../../audio/AudioEngine'
import type { AudioTrack, MidiNote } from '../../audio/Clip'
import type { PerformancePresetKind, PerformanceTake } from '../../performance/events'
import {
  convertTakeToMidiNotes,
  TAKE_QUANTIZE_OPTIONS,
  takeClipDuration,
  type TakeQuantizeGrid,
} from '../../performance/take'

function presetKindLabel(kind: PerformancePresetKind): string {
  switch (kind) {
    case 'drumKit':
      return 'GM 鼓组'
    case 'sampler':
      return '采样器'
    case 'sf2':
      return 'SF2 音色'
    default:
      return '内置合成器'
  }
}

function formatSec(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0)
  return `${safe.toFixed(2)}s`
}

export interface TakePreviewCardProps {
  take: PerformanceTake
  /** 目标显示名（已有轨道名 / 新建 MIDI 轨） */
  targetLabel: string
  /** 试听使用的音源（已有目标轨或由 Take 预设构造的临时轨） */
  previewTrack: AudioTrack
  onAccept: (notes: MidiNote[]) => void
  onReject: () => void
  onRetake: () => void
  onSaveSeed: (notes: MidiNote[], duration: number) => void
  /** B4-1b3 可选：保留当前 Take 到 Take 列表（不写工程）；省略时不显示按钮 */
  onPark?: () => void
  seedNotice?: string | null
}

export function TakePreviewCard({
  take,
  targetLabel,
  previewTrack,
  onAccept,
  onReject,
  onRetake,
  onSaveSeed,
  onPark,
  seedNotice,
}: TakePreviewCardProps) {
  const [quantize, setQuantize] = useState<TakeQuantizeGrid>('1/16')
  const [strengthPercent, setStrengthPercent] = useState(100)
  const [previewing, setPreviewing] = useState<'original' | 'quantized' | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [seedSaved, setSeedSaved] = useState(false)
  const [mutedPasses, setMutedPasses] = useState<number[]>([])
  const previewTimerRef = useRef<number | null>(null)

  // B4 循环叠录：每遍一个可选层；静音层仅影响本次预览/试听/接受范围
  const rawLoop = take.loopOverdub
  const loopOverdub =
    rawLoop && Number.isFinite(rawLoop.loopLengthSec) && rawLoop.loopLengthSec > 0
      ? {
          loopLengthSec: Math.max(0.05, Math.min(600, rawLoop.loopLengthSec)),
          passCount: Math.max(
            1,
            Math.min(64, Math.round(Number.isFinite(rawLoop.passCount) ? rawLoop.passCount : 1)),
          ),
        }
      : null
  const loopOverdubKey = loopOverdub
    ? `${loopOverdub.loopLengthSec}:${loopOverdub.passCount}`
    : ''
  const activePassIndices = loopOverdub
    ? Array.from({ length: loopOverdub.passCount }, (_, index) => index).filter(
        (index) => !mutedPasses.includes(index),
      )
    : []
  const activePassKey = activePassIndices.join(',')
  const rawPunch = take.punchRange
  const punchRange =
    rawPunch &&
    Number.isFinite(rawPunch.startTime) &&
    Number.isFinite(rawPunch.endTime) &&
    rawPunch.endTime > rawPunch.startTime
      ? {
          startTime: Math.max(0, rawPunch.startTime),
          endTime: Math.max(0, rawPunch.endTime),
        }
      : null

  const originalResult = useMemo(
    () =>
      convertTakeToMidiNotes(take, {
        quantize: 'off',
        ...(loopOverdub ? { loopPassIndices: activePassIndices } : {}),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [take, loopOverdubKey, activePassKey],
  )
  const quantizedResult = useMemo(
    () =>
      convertTakeToMidiNotes(take, {
        quantize,
        strength: strengthPercent / 100,
        ...(loopOverdub ? { loopPassIndices: activePassIndices } : {}),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [take, quantize, strengthPercent, loopOverdubKey, activePassKey],
  )
  const passNoteCounts = useMemo(() => {
    if (!loopOverdub) return []
    return Array.from({ length: loopOverdub.passCount }, (_, index) =>
      convertTakeToMidiNotes(take, {
        quantize,
        strength: strengthPercent / 100,
        loopPassIndices: [index],
      }).notes.length,
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [take, quantize, strengthPercent, loopOverdubKey])

  useEffect(() => {
    setSeedSaved(false)
  }, [take.id, quantize, strengthPercent])

  useEffect(() => {
    setMutedPasses([])
  }, [take.id])

  const togglePass = (index: number) => {
    setMutedPasses((previous) =>
      previous.includes(index)
        ? previous.filter((value) => value !== index)
        : [...previous, index],
    )
  }

  useEffect(() => {
    return () => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current)
      }
    }
  }, [])

  const audition = (mode: 'original' | 'quantized') => {
    const result = mode === 'original' ? originalResult : quantizedResult
    if (result.notes.length === 0) return
    getAudioEngine().previewMidiNotes(previewTrack, result.notes)
    setPreviewing(mode)
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current)
    }
    previewTimerRef.current = window.setTimeout(
      () => setPreviewing(null),
      Math.max(300, (result.stats.durationSec + 0.5) * 1000),
    )
  }

  const acceptedDuration = useMemo(
    () => takeClipDuration(take, quantizedResult.notes),
    [take, quantizedResult.notes],
  )

  const handleAccept = () => {
    if (submitting || quantizedResult.notes.length === 0) return
    setSubmitting(true)
    onAccept(quantizedResult.notes)
  }

  const handleSaveSeed = () => {
    if (quantizedResult.notes.length === 0) return
    onSaveSeed(quantizedResult.notes, acceptedDuration)
    setSeedSaved(true)
  }

  return (
    <div
      className="take-preview-card"
      data-take-card
      data-take-overdub={loopOverdub ? 'true' : undefined}
      data-take-overdub-passes={loopOverdub?.passCount}
      data-take-overdub-length={loopOverdub?.loopLengthSec}
      data-take-punch={punchRange ? 'true' : undefined}
      data-take-punch-start={punchRange?.startTime}
      data-take-punch-end={punchRange?.endTime}
    >
      <div className="take-preview-head">
        <div>
          <strong>Take 预览</strong>
          <div className="take-preview-sub">
            尚未写入工程 · {targetLabel}
          </div>
        </div>
        <span className="take-preview-badge" data-take-mode>
          {punchRange ? 'Punch 预览' : '录制完成'}
        </span>
      </div>

      <div className="take-preview-meta" data-take-meta>
        <span>
          音色：{take.preset.name}（{presetKindLabel(take.preset.kind)}）
        </span>
        <span>
          起点 {formatSec(take.startTime)} · 录制 {formatSec(take.durationSec)}
        </span>
        <span>
          事件 {take.events.length} · 音符{' '}
          <strong data-take-note-count>{quantizedResult.notes.length}</strong>
        </span>
        <span>
          量化后时长 {formatSec(acceptedDuration)}
          {quantizedResult.stats.sustainExtended > 0
            ? ` · 踏板延长 ${quantizedResult.stats.sustainExtended} 音`
            : ''}
          {quantizedResult.stats.closedAtEnd > 0
            ? ` · 结尾收尾 ${quantizedResult.stats.closedAtEnd} 音`
            : ''}
          {quantizedResult.stats.loopTruncated > 0
            ? ` · 循环末收尾 ${quantizedResult.stats.loopTruncated} 音`
            : ''}
        </span>
        {loopOverdub && (
          <span data-take-overdub-meta>
            循环叠录 · {loopOverdub.passCount} 遍 · 循环长度{' '}
            {formatSec(loopOverdub.loopLengthSec)} · 参与 {activePassIndices.length}/
            {loopOverdub.passCount} 层
          </span>
        )}
        {punchRange && (
          <span data-take-punch-meta>
            区间替换（Punch）：接受时将替换目标轨 {formatSec(punchRange.startTime)}–
            {formatSec(punchRange.endTime)} 区间内音符（区间外保留，单次提交可撤销）
          </span>
        )}
      </div>

      {quantizedResult.warnings.length > 0 && (
        <div className="take-preview-warnings" data-take-warnings>
          {quantizedResult.warnings.map((warning, index) => (
            <div key={`${warning}-${index}`}>{warning}</div>
          ))}
        </div>
      )}

      {loopOverdub && (
        <div className="take-overdub-layers" data-take-layers>
          <div className="take-overdub-head">
            <span>叠录层（点击静音/恢复，仅影响本次预览/试听/接受范围）</span>
            {mutedPasses.length > 0 && (
              <button
                type="button"
                className="score-btn"
                onClick={() => setMutedPasses([])}
                data-take-layers-restore
              >
                全部恢复
              </button>
            )}
          </div>
          <div className="take-overdub-list">
            {Array.from({ length: loopOverdub.passCount }, (_, index) => {
              const muted = mutedPasses.includes(index)
              return (
                <button
                  key={index}
                  type="button"
                  className={`take-overdub-layer${muted ? ' muted' : ''}`}
                  data-take-layer
                  data-pass={index}
                  data-muted={muted ? 'true' : 'false'}
                  onClick={() => togglePass(index)}
                  title={
                    muted
                      ? '点击恢复该遍叠录层到预览/接受范围'
                      : '点击静音该遍叠录层（不改原始 Take）'
                  }
                >
                  <span>第 {index + 1} 遍</span>
                  <small>{passNoteCounts[index] ?? 0} 音</small>
                  <em>{muted ? '已静音' : '参与'}</em>
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="take-preview-controls">
        <label className="score-field">
          <span>量化网格</span>
          <select
            value={quantize}
            onChange={(e) => setQuantize(e.target.value as TakeQuantizeGrid)}
            data-take-quantize
          >
            {TAKE_QUANTIZE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <label className="score-field take-strength-field">
          <span>强度</span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={strengthPercent}
            disabled={quantize === 'off'}
            onChange={(e) => setStrengthPercent(Number(e.target.value))}
            data-take-strength
          />
          <small>{quantize === 'off' ? '—' : `${strengthPercent}%`}</small>
        </label>
      </div>

      <div className="take-preview-audition">
        <button
          type="button"
          className={`score-btn ${previewing === 'original' ? 'active' : ''}`}
          disabled={originalResult.notes.length === 0}
          onClick={() => audition('original')}
          data-take-audition="original"
        >
          {previewing === 'original' ? '试听原始中…' : '试听原始'}
        </button>
        <button
          type="button"
          className={`score-btn ${previewing === 'quantized' ? 'active' : ''}`}
          disabled={quantizedResult.notes.length === 0}
          onClick={() => audition('quantized')}
          data-take-audition="quantized"
        >
          {previewing === 'quantized' ? '试听量化中…' : '试听量化'}
        </button>
        <span className="take-preview-audition-hint">
          试听不改工程；接受后才写入 MIDI 片段
        </span>
      </div>

      {seedNotice && (
        <div className="take-preview-notice" data-take-seed-notice>
          {seedNotice}
        </div>
      )}

      <div className="take-preview-actions">
        <button
          type="button"
          className="score-btn primary"
          disabled={submitting || quantizedResult.notes.length === 0}
          onClick={handleAccept}
          title={
            quantizedResult.notes.length === 0
              ? '空 Take 不能接受写入工程'
              : punchRange
                ? `将替换目标轨 ${formatSec(punchRange.startTime)}–${formatSec(
                    punchRange.endTime,
                  )} 区间内音符（区间外保留，单次提交、可撤销）`
                : '把量化后音符写入目标 MIDI 轨（单次提交、可撤销）'
          }
          data-take-accept
        >
          {punchRange
            ? `接受并替换区间（${quantizedResult.notes.length} 音）`
            : `接受写入（${quantizedResult.notes.length} 音）`}
        </button>
        <button
          type="button"
          className="score-btn"
          disabled={quantizedResult.notes.length === 0 || seedSaved}
          onClick={handleSaveSeed}
          title="把量化后音符存为草稿种子卡（单次提交、可撤销；不隐藏字段）"
          data-take-save-seed
        >
          {seedSaved ? '已存为 Seed' : '存为 Seed'}
        </button>
        {onPark && (
          <button
            type="button"
            className="score-btn"
            disabled={submitting || quantizedResult.notes.length === 0}
            onClick={onPark}
            title="保留当前 Take 到 Take 列表（仅内存草稿、不写工程）；稍后可回选、比较、接受或丢弃"
            data-take-park
          >
            保留待选
          </button>
        )}
        <button
          type="button"
          className="score-btn"
          onClick={onRetake}
          title="丢弃当前 Take，按当前录制设置重新开始（含预备拍）"
          data-take-retake
        >
          重录
        </button>
        <button
          type="button"
          className="score-btn"
          onClick={onReject}
          title="丢弃当前 Take，不写入工程"
          data-take-reject
        >
          拒绝 / 丢弃
        </button>
      </div>
    </div>
  )
}
