// 音频和弦识别对话框（A4-2b）：
// 选区/整段音频 → analyzeChordsAudioBuffer 得到和弦段建议 → 预览/试听/编辑/忽略 →
// 用户点击「写入和弦轨」才经 acceptChordProposal 单次 commit（可撤销）写入工程和弦轨。
// 识别结果只是草稿状态，不自动写工程。

import { useState } from 'react'
import { createTrack, isAudioClip, type AudioClip, type MidiNote } from '../audio/Clip'
import {
  analyzeChordsAudioBuffer,
  buildChordTrackEvents,
  normalizeChordSymbolInput,
  type ChordAnalysisResult,
  type ChordSegment,
} from '../audio/chordAnalysis'
import { chordVoicing, parseChordSymbol } from '../audio/theory'
import { getAudioEngine } from '../audio/AudioEngine'
import { useProjectStore } from '../state/projectStore'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

export interface ChordAnalysisDialogProps {
  clipId: string
  /** 当前音频选区（片段本地时间，秒）；传入后可选“当前选区 / 整段” */
  range?: { start: number; end: number } | null
  onClose: () => void
  /** 可选：直接传入音频片段（SSR/组件测试或宿主复用）；生产从工程 store 取 */
  clipOverride?: AudioClip | null
}

interface EditableChordSegment extends ChordSegment {
  id: string
  ignored: boolean
}

function previewTrack() {
  return {
    ...createTrack(0, 'midi', '和弦识别试听'),
    instrument: { source: 'built-in:triangle', program: 83, name: '三角波' },
  }
}

function chordPreviewNotes(
  segments: EditableChordSegment[],
  immediate = false,
): MidiNote[] {
  const notes: MidiNote[] = []
  let index = 0
  for (const segment of segments) {
    if (segment.ignored) continue
    const parsed = parseChordSymbol(normalizeChordSymbolInput(segment.symbol))
    if (!parsed) continue
    const pitches = chordVoicing(parsed, 3)
    const startSec = immediate ? 0 : segment.startSec
    const durationSec = immediate
      ? 0.75
      : Math.max(0.12, Math.min(segment.durationSec, 2.5) * 0.92)
    for (const pitch of pitches) {
      notes.push({
        id: `chord_analysis_preview_${index}`,
        pitch,
        velocity: 88,
        startSec,
        durationSec,
      })
      index += 1
    }
  }
  return notes
}

export function ChordAnalysisDialog({
  clipId,
  range,
  onClose,
  clipOverride = null,
}: ChordAnalysisDialogProps) {
  const storeClip = useProjectStore((s) =>
    s.project.clips.find((c): c is AudioClip => c.id === clipId && isAudioClip(c)),
  )
  const clip = clipOverride ?? storeClip
  const acceptChordProposal = useProjectStore((s) => s.acceptChordProposal)

  const hasSelectionRange = Boolean(range && range.end - range.start >= 0.05)
  const [useSelection, setUseSelection] = useState(hasSelectionRange)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ChordAnalysisResult | null>(null)
  const [segments, setSegments] = useState<EditableChordSegment[]>([])
  useEscapeKey(true, onClose)
  useModalFocus(Boolean(clip))

  if (!clip) return null

  const rangeStart =
    useSelection && range ? Math.max(0, Math.min(clip.duration, range.start)) : 0
  const rangeEnd =
    useSelection && range
      ? Math.max(rangeStart, Math.min(clip.duration, range.end))
      : clip.duration
  const analyzeDuration = Math.max(0.05, rangeEnd - rangeStart)
  const analyzeOffset = (clip.offset ?? 0) + rangeStart
  const rangeStartTime = clip.startTime + rangeStart

  const run = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    setResult(null)
    setSegments([])
    // 让 React 先绘制 busy 状态再执行同步分析
    await new Promise<void>((resolve) => setTimeout(resolve, 20))
    try {
      const buffer = clip.buffer ?? getAudioEngine().getBuffer(clip.filePath)
      if (!buffer) {
        throw new Error('音频缓冲区尚未加载，无法识别和弦；请先在工程中重新加载该音频。')
      }
      const res = analyzeChordsAudioBuffer(buffer, {
        offsetSec: analyzeOffset,
        durationSec: analyzeDuration,
      })
      setResult(res)
      setSegments(
        res.segments.map((segment, index) => ({
          ...segment,
          id: `chord_segment_${index}`,
          ignored: false,
        })),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const updateSegment = (id: string, patch: Partial<Pick<EditableChordSegment, 'symbol'>>) => {
    setSegments((current) =>
      current.map((segment) => (segment.id === id ? { ...segment, ...patch } : segment)),
    )
  }

  const toggleIgnored = (id: string) => {
    setSegments((current) =>
      current.map((segment) =>
        segment.id === id ? { ...segment, ignored: !segment.ignored } : segment,
      ),
    )
  }

  const activeSegments = segments.filter((segment) => !segment.ignored)
  const invalidCount = activeSegments.filter(
    (segment) => !parseChordSymbol(normalizeChordSymbolInput(segment.symbol)),
  ).length
  const canAccept = activeSegments.length > 0 && invalidCount === 0
  const averageConfidence = result?.averageConfidence ?? null

  const previewAll = () => {
    const notes = chordPreviewNotes(activeSegments, false)
    if (notes.length > 0) getAudioEngine().previewMidiNotes(previewTrack(), notes)
  }

  const auditionSegment = (segment: EditableChordSegment) => {
    if (segment.ignored) return
    const notes = chordPreviewNotes([segment], true)
    if (notes.length > 0) getAudioEngine().previewMidiNotes(previewTrack(), notes)
  }

  const accept = () => {
    if (!canAccept || !result) return
    const events = buildChordTrackEvents(
      activeSegments.map((segment) => ({
        startSec: segment.startSec,
        durationSec: segment.durationSec,
        symbol: segment.symbol,
        ignored: segment.ignored,
      })),
      rangeStartTime,
    )
    if (events.length === 0) return
    acceptChordProposal(events, rangeStartTime, rangeStartTime + analyzeDuration)
    useProjectStore.getState().setView('arrange')
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal chord-analysis-modal"
        data-testid="chord-analysis-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="transcribe-head chord-analysis-head">
          <div>
            <h3>识别和弦</h3>
            <div className="riff-sub">
              {clip.name} ·{' '}
              {useSelection && range && hasSelectionRange
                ? `选区 ${rangeStart.toFixed(2)}–${rangeEnd.toFixed(2)}s`
                : `整段 ${clip.duration.toFixed(2)}s`}{' '}
              · 和弦/伴奏音频（本地离线分析）
            </div>
          </div>
          <button
            type="button"
            className="mini-btn"
            onClick={onClose}
            title="关闭"
            data-chord-close
          >
            ×
          </button>
        </div>

        <div className="chord-analysis-options">
          {hasSelectionRange && range && (
            <label className="transcribe-field wide">
              <span>分析范围</span>
              <select
                value={useSelection ? 'selection' : 'full'}
                onChange={(event) => setUseSelection(event.target.value === 'selection')}
                data-chord-range
              >
                <option value="selection">
                  当前选区（{range.start.toFixed(2)}s – {range.end.toFixed(2)}s，共{' '}
                  {(range.end - range.start).toFixed(2)}s）
                </option>
                <option value="full">整段音频（{clip.duration.toFixed(2)}s）</option>
              </select>
            </label>
          )}
          <div className="riff-hint">
            检测结果只作为草稿建议：可试听、编辑符号或忽略某段；点击「写入和弦轨」才替换该范围内的现有和弦（单次提交，可撤销）。
          </div>
        </div>

        {error && (
          <div className="riff-ai-error" data-chord-error>
            {error}
          </div>
        )}

        {busy && (
          <div className="transcribe-progress" data-chord-busy>
            <span>正在分析音频和声…</span>
          </div>
        )}

        {result && (
          <div className="riff-ai-card chord-analysis-result" data-chord-result>
            <div className="riff-proposal-head">
              <strong>识别结果</strong>
              <span className="riff-ai-tag" data-chord-segment-count={segments.length}>
                {segments.length} 段
              </span>
            </div>
            <div className="riff-strategy-tags">
              <span>分析范围 {result.durationSec.toFixed(2)}s</span>
              {averageConfidence !== null && (
                <span>平均置信度 {Math.round(averageConfidence * 100)}%</span>
              )}
              <span>有效帧 {result.voicedFrameCount}/{result.frameCount}</span>
              {activeSegments.length !== segments.length && (
                <span>已忽略 {segments.length - activeSegments.length} 段</span>
              )}
            </div>
            {result.warnings.length > 0 && (
              <div className="riff-strategy-warning" data-chord-warnings>
                {result.warnings.join(' ')}
              </div>
            )}

            {segments.length > 0 && (
              <div className="chord-analysis-strip" aria-hidden="true">
                {segments.map((segment) => {
                  const left = Math.max(
                    0,
                    Math.min(100, (segment.startSec / Math.max(0.05, result.durationSec)) * 100),
                  )
                  const width = Math.max(
                    2,
                    Math.min(
                      100 - left,
                      (segment.durationSec / Math.max(0.05, result.durationSec)) * 100,
                    ),
                  )
                  return (
                    <span
                      key={segment.id}
                      className={`chord-analysis-block${segment.ignored ? ' ignored' : ''}`}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      title={`${segment.symbol} · ${segment.startSec.toFixed(2)}s · 置信 ${Math.round(segment.confidence * 100)}%`}
                    >
                      {segment.symbol || '—'}
                    </span>
                  )
                })}
              </div>
            )}

            <div className="chord-segment-list">
              <div className="chord-segment-head">
                <span>和弦</span>
                <span>起点</span>
                <span>时值</span>
                <span>置信</span>
                <span>试听</span>
                <span>忽略</span>
              </div>
              {segments.length === 0 && (
                <div className="riff-empty">没有识别到稳定和弦段。</div>
              )}
              {segments.map((segment, index) => {
                const parsed = parseChordSymbol(normalizeChordSymbolInput(segment.symbol))
                const invalid = !segment.ignored && !parsed
                return (
                  <div
                    key={segment.id}
                    className={`chord-segment-row${segment.ignored ? ' ignored' : ''}${
                      invalid ? ' invalid' : ''
                    }`}
                    data-chord-segment-row
                    data-index={index}
                    data-start={segment.startSec}
                    data-duration={segment.durationSec}
                    data-symbol={segment.symbol}
                    data-confidence={segment.confidence}
                    data-ignored={segment.ignored ? 'true' : 'false'}
                  >
                    <input
                      type="text"
                      className="chord-symbol-input"
                      value={segment.symbol}
                      onChange={(event) =>
                        updateSegment(segment.id, { symbol: event.target.value })
                      }
                      data-chord-symbol-input
                      aria-invalid={invalid}
                      title={invalid ? '和弦符号无效；请使用如 C、Am、G7、Fmaj7 等' : '可编辑和弦符号'}
                    />
                    <span>{segment.startSec.toFixed(2)}s</span>
                    <span>{segment.durationSec.toFixed(2)}s</span>
                    <span>{Math.round(segment.confidence * 100)}%</span>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => auditionSegment(segment)}
                      disabled={segment.ignored || !parsed}
                      title={
                        segment.ignored || !parsed
                          ? '该和弦已忽略或符号无效，无法试听'
                          : `试听 ${segment.symbol || '该和弦'} 片段`
                      }
                      data-chord-audition-row
                    >
                      ▶
                    </button>
                    <button
                      type="button"
                      className={`mini-btn${segment.ignored ? ' active' : ''}`}
                      onClick={() => toggleIgnored(segment.id)}
                      data-chord-toggle-ignore
                    >
                      {segment.ignored ? '恢复' : '忽略'}
                    </button>
                  </div>
                )
              })}
            </div>

            {invalidCount > 0 && (
              <div className="riff-ai-error" data-chord-invalid>
                有 {invalidCount} 段和弦符号无效，请修正或忽略后再写入。
              </div>
            )}

            <div className="riff-proposal-actions">
              <button
                type="button"
                className="mini-btn"
                onClick={previewAll}
                disabled={activeSegments.length === 0 || invalidCount > 0}
                data-chord-audition
              >
                ▶ 试听检测和弦
              </button>
              <button
                type="button"
                className="mini-btn primary"
                onClick={accept}
                disabled={!canAccept}
                data-chord-accept
                title="单次提交写入/替换当前范围的和弦轨，可撤销"
              >
                写入和弦轨
              </button>
            </div>
          </div>
        )}

        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            关闭
          </button>
          <button
            type="button"
            className="assistant-primary"
            onClick={() => void run()}
            disabled={busy}
            data-chord-analyze
          >
            {busy ? '分析中…' : result ? '重新识别' : '开始识别'}
          </button>
        </div>
      </div>
    </div>
  )
}
