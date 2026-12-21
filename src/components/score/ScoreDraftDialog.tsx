// 抓谱草稿对话框（A3）：原始识别 → 量化/调性/拍号/速度/拼写调整 → 谱面预览 → 逐音试听修正 → 导出 MusicXML / 接受写 MIDI。
// 草稿状态仅存在本组件内，不写工程；接受由父级调用单次可撤销 store 提交。

import { useMemo, useState } from 'react'
import {
  LOW_NOTE_CONFIDENCE,
  TIME_SIGNATURES,
  createTrack,
  type MidiNote,
  type TimeSignature,
} from '../../audio/Clip'
import type { TranscribeQuantize, TranscriptionResult } from '../../audio/transcribe'
import { noteName } from '../../audio/theory'
import { getAudioEngine } from '../../audio/AudioEngine'
import {
  buildScoreDraft,
  restyleScoreDraft,
  scoreDraftToMidiNotes,
  updateScoreDraftNote,
  type BuildScoreDraftOptions,
  type DraftSpellingMode,
  type ScoreDraft,
  type UpdateScoreDraftNotePatch,
} from '../../score/draft'
import { buildScoreLayout, type ScoreViewMode } from '../../score/layout'
import { buildMusicXmlFromScore } from '../../score/musicXmlAdapter'
import { buildMxlBytes } from '../../score/mxl'
import { secToTick } from '../../score/time'
import {
  analyzeRhythmAudioBuffer,
  type RhythmEstimate,
} from '../../audio/rhythmAnalysis'
import { StaffView } from './StaffView'
import { JianpuView } from './JianpuView'
import { NoteStrip } from '../RiffDrawer'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'

export interface ScoreDraftAcceptPayload {
  notes: MidiNote[]
  duration: number
}

export interface ScoreDraftDialogProps {
  result: TranscriptionResult
  sourceName: string
  initialTempo: number
  initialTimeSignature: TimeSignature
  onAccept: (payload: ScoreDraftAcceptPayload) => void
  /** 放弃草稿并回到转写结果卡 */
  onBack: () => void
  /** 重新识别（由父级重新运行转写） */
  onReRecognize: () => void
  /** 当前分析范围对应的音频缓冲区（A4-2a：自动估计速度/拍号）；SSR/缺失时按钮禁用 */
  audioBuffer?: AudioBuffer | null
  audioOffsetSec?: number
  audioDurationSec?: number
}

const QUANTIZE_OPTIONS: Array<{ value: TranscribeQuantize; label: string }> = [
  { value: 'off', label: '不量化' },
  { value: '1/4', label: '1/4 音符' },
  { value: '1/8', label: '1/8 音符' },
  { value: '1/16', label: '1/16 音符' },
]

const SPELLING_OPTIONS: Array<{ value: DraftSpellingMode; label: string }> = [
  { value: 'auto', label: '自动（按调号）' },
  { value: 'sharps', label: '偏升号' },
  { value: 'flats', label: '偏降号' },
]

function initialConfig(
  result: TranscriptionResult,
  initialTempo: number,
  initialTimeSignature: TimeSignature,
  sourceName: string,
): BuildScoreDraftOptions {
  const tempo = Number.isFinite(initialTempo)
    ? Math.max(20, Math.min(300, Math.round(initialTempo)))
    : 120
  const timeSignature = TIME_SIGNATURES.includes(initialTimeSignature)
    ? initialTimeSignature
    : '4/4'
  const quantize: TranscribeQuantize =
    result.quantize === 'off' ? '1/16' : result.quantize
  return {
    tempo,
    timeSignature,
    quantize,
    quantizeStrength: 1,
    quantizeShift: 0,
    spellingMode: 'auto',
    sourceName,
    title: sourceName,
    partName: sourceName,
  }
}

function draftPreviewTrack() {
  return {
    ...createTrack(0, 'midi', '抓谱草稿试听'),
    instrument: { source: 'built-in:triangle', program: 83, name: '三角波' },
  }
}

function quantizeLabel(value: TranscribeQuantize): string {
  return QUANTIZE_OPTIONS.find((option) => option.value === value)?.label ?? value
}

export function ScoreDraftDialog({
  result,
  sourceName,
  initialTempo,
  initialTimeSignature,
  onAccept,
  onBack,
  onReRecognize,
  audioBuffer = null,
  audioOffsetSec = 0,
  audioDurationSec,
}: ScoreDraftDialogProps) {
  const [config, setConfig] = useState<BuildScoreDraftOptions>(() =>
    initialConfig(result, initialTempo, initialTimeSignature, sourceName),
  )
  const [draft, setDraft] = useState<ScoreDraft>(() =>
    buildScoreDraft(result, initialConfig(result, initialTempo, initialTimeSignature, sourceName)),
  )
  const [viewMode, setViewMode] = useState<ScoreViewMode>('staff')
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [rhythmEstimate, setRhythmEstimate] = useState<RhythmEstimate | null>(null)
  useEscapeKey(true, onBack)
  useModalFocus(true)

  const layout = useMemo(() => {
    const minDurationTicks = Math.max(
      0,
      secToTick(draft.duration, draft.score.ppq, draft.score.tempoMap),
    )
    return buildScoreLayout(draft.score, {
      view: viewMode,
      zoom: 0.9,
      barsPerRow: 2,
      minDurationTicks,
    })
  }, [draft.duration, draft.score, viewMode])

  const realization = useMemo(() => scoreDraftToMidiNotes(draft), [draft])

  const rebuildFromConfig = (patch: Partial<BuildScoreDraftOptions>) => {
    const nextConfig: BuildScoreDraftOptions = { ...config, ...patch }
    setConfig(nextConfig)
    setDraft(buildScoreDraft(result, nextConfig))
    setSelectedNoteId(null)
    setError(null)
    setStatus(null)
  }

  const handleKeyChange = (keyCandidateId: string) => {
    const nextConfig: BuildScoreDraftOptions = { ...config, keyCandidateId, key: undefined }
    setConfig(nextConfig)
    setDraft((current) =>
      restyleScoreDraft(current, {
        keyCandidateId,
        spellingMode: nextConfig.spellingMode,
      }),
    )
    setError(null)
    setStatus(null)
  }

  const handleSpellingChange = (spellingMode: DraftSpellingMode) => {
    const nextConfig: BuildScoreDraftOptions = { ...config, spellingMode }
    setConfig(nextConfig)
    setDraft((current) =>
      restyleScoreDraft(current, {
        keyCandidateId: current.selectedKey.id,
        spellingMode,
      }),
    )
    setError(null)
    setStatus(null)
  }

  const handleNotePatch = (noteId: string, patch: UpdateScoreDraftNotePatch) => {
    setDraft((current) => updateScoreDraftNote(current, noteId, patch))
    setStatus(null)
  }

  const previewAll = () => {
    if (realization.notes.length === 0) return
    getAudioEngine().previewMidiNotes(draftPreviewTrack(), realization.notes)
  }

  const auditionNote = (note: MidiNote) => {
    getAudioEngine().previewMidiNotes(draftPreviewTrack(), [
      { ...note, startSec: 0 },
    ])
  }

  const handleExportMusicXml = async () => {
    if (exporting) return
    setExporting(true)
    setError(null)
    setStatus(null)
    try {
      const baseName = sourceName.replace(/\.[^.]+$/, '') || 'score-draft'
      const target = await window.mondo.saveMusicXmlDialog(`${baseName} 草稿`)
      if (!target) return
      const xml = buildMusicXmlFromScore(draft.score, {
        title: draft.score.metadata?.title ?? sourceName,
      })
      if (target.toLowerCase().endsWith('.mxl')) {
        const bytes = await buildMxlBytes(xml, { compress: true })
        const arrayBuffer = bytes.buffer.slice(
          bytes.byteOffset,
          bytes.byteOffset + bytes.byteLength,
        ) as ArrayBuffer
        await window.mondo.writeFile(target, arrayBuffer)
      } else {
        await window.mondo.writeFile(target, xml)
      }
      setStatus(`已导出 MusicXML：${target}`)
    } catch (err) {
      setError(`导出 MusicXML 失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setExporting(false)
    }
  }

  const handleEstimateRhythm = () => {
    if (!audioBuffer) return
    setError(null)
    setStatus(null)
    try {
      const estimate = analyzeRhythmAudioBuffer(audioBuffer, {
        offsetSec: Math.max(0, audioOffsetSec),
        durationSec: audioDurationSec,
      })
      setRhythmEstimate(estimate)
    } catch (err) {
      setError(`估计速度/拍号失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const applyRhythmEstimate = () => {
    if (!rhythmEstimate?.bpm || !rhythmEstimate.timeSignature) return
    const nextTempo = Math.max(20, Math.min(300, Math.round(rhythmEstimate.bpm)))
    const nextConfig: BuildScoreDraftOptions = {
      ...config,
      tempo: nextTempo,
      timeSignature: rhythmEstimate.timeSignature,
    }
    setConfig(nextConfig)
    setDraft(buildScoreDraft(result, nextConfig))
    setSelectedNoteId(null)
    setError(null)
    setStatus(`已应用速度/拍号估计：${nextTempo} BPM · ${rhythmEstimate.timeSignature}`)
  }

  const handleAccept = () => {
    if (realization.notes.length === 0) return
    const maxEnd = realization.notes.reduce(
      (max, note) => Math.max(max, note.startSec + note.durationSec),
      0,
    )
    onAccept({
      notes: realization.notes,
      duration: Math.max(0.25, draft.duration, maxEnd),
    })
  }

  const keyOptions = draft.keyCandidates.some(
    (candidate) => candidate.id === draft.selectedKey.id,
  )
    ? draft.keyCandidates
    : [draft.selectedKey, ...draft.keyCandidates]
  const infoDiagnostics = draft.diagnostics.filter(
    (diagnostic) => diagnostic.severity === 'info',
  )
  const originalById = new Map(draft.originalNotes.map((note) => [note.id, note]))
  const strength = draft.adjustments.quantizeStrength ?? 1
  const spellingMode = draft.adjustments.spellingMode ?? 'auto'
  const selectedKey = draft.selectedKey

  return (
    <div className="modal-backdrop" onClick={onBack}>
      <div
        className="modal score-draft-modal"
        data-testid="score-draft-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="transcribe-head score-draft-head">
          <div>
            <h3>抓谱草稿</h3>
            <div className="riff-sub" data-draft-source>
              {sourceName} · {draft.notes.length} 个音符 · 草稿尚未写入工程
            </div>
          </div>
          <button
            type="button"
            className="mini-btn"
            onClick={onBack}
            title="放弃草稿并返回转写结果"
            data-draft-close
          >
            ×
          </button>
        </div>

        <div className="score-draft-config">
          <label className="transcribe-field">
            <span>速度（BPM）</span>
            <input
              type="number"
              min={20}
              max={300}
              step={1}
              value={config.tempo ?? 120}
              onChange={(event) => {
                const value = Number(event.target.value)
                if (Number.isFinite(value)) {
                  rebuildFromConfig({ tempo: Math.max(20, Math.min(300, Math.round(value))) })
                }
              }}
              data-draft-tempo
            />
          </label>
          <label className="transcribe-field">
            <span>拍号</span>
            <select
              value={config.timeSignature ?? '4/4'}
              onChange={(event) =>
                rebuildFromConfig({ timeSignature: event.target.value as TimeSignature })
              }
              data-draft-time-sig
            >
              {TIME_SIGNATURES.map((sig) => (
                <option key={sig} value={sig}>
                  {sig}
                </option>
              ))}
            </select>
          </label>
          <label className="transcribe-field">
            <span>量化网格</span>
            <select
              value={config.quantize ?? '1/16'}
              onChange={(event) =>
                rebuildFromConfig({ quantize: event.target.value as TranscribeQuantize })
              }
              data-draft-quantize
            >
              {QUANTIZE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="transcribe-field">
            <span>量化强度</span>
            <div className="transcribe-slider">
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={config.quantizeStrength ?? 1}
                disabled={(config.quantize ?? '1/16') === 'off'}
                onChange={(event) =>
                  rebuildFromConfig({ quantizeStrength: Number(event.target.value) })
                }
                data-draft-strength
              />
              <small>{Math.round((config.quantizeStrength ?? 1) * 100)}%</small>
            </div>
          </label>
          <label className="transcribe-field wide">
            <span>调性（theory.ts 调式分析建议，可切换）</span>
            <select
              value={selectedKey.id}
              onChange={(event) => handleKeyChange(event.target.value)}
              data-draft-key
            >
              {keyOptions.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.label}
                  {candidate.fit > 0 ? ` · 契合 ${Math.round(candidate.fit * 100)}%` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="transcribe-field">
            <span>拼写倾向</span>
            <select
              value={spellingMode}
              onChange={(event) =>
                handleSpellingChange(event.target.value as DraftSpellingMode)
              }
              data-draft-spelling
            >
              {SPELLING_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <div className="transcribe-field score-draft-view-field">
            <span>谱面视图</span>
            <div className="score-mode-toggle" role="group" aria-label="草稿谱面视图">
              <button
                type="button"
                className={viewMode === 'staff' ? 'active' : ''}
                onClick={() => setViewMode('staff')}
                data-draft-view="staff"
              >
                五线谱
              </button>
              <button
                type="button"
                className={viewMode === 'jianpu' ? 'active' : ''}
                onClick={() => setViewMode('jianpu')}
                data-draft-view="jianpu"
              >
                简谱
              </button>
            </div>
          </div>
        </div>

        <div className="score-draft-rhythm-row">
          <button
            type="button"
            className="mini-btn"
            onClick={handleEstimateRhythm}
            disabled={!audioBuffer}
            data-draft-estimate-rhythm
            title={
              audioBuffer
                ? '分析当前选区音频的能量起音与重音模式，给出速度/拍号建议（不自动修改）'
                : '当前没有可用的音频缓冲区'
            }
          >
            自动估计速度/拍号
          </button>
          {!rhythmEstimate && (
            <span className="riff-hint">
              分析当前选区音频，给出 BPM / 拍号建议，需点击「应用估计」确认。
            </span>
          )}
          {rhythmEstimate && rhythmEstimate.bpm !== null && (
            <>
              <span
                className="score-draft-rhythm-suggestion"
                data-draft-rhythm-suggestion
                data-bpm={rhythmEstimate.bpm}
                data-bpm-confidence={rhythmEstimate.bpmConfidence}
                data-time-sig={rhythmEstimate.timeSignature ?? ''}
                data-time-sig-confidence={rhythmEstimate.timeSignatureConfidence}
              >
                建议 {rhythmEstimate.bpm} BPM（置信{' '}
                {Math.round(rhythmEstimate.bpmConfidence * 100)}%）
                {rhythmEstimate.timeSignature
                  ? ` · ${rhythmEstimate.timeSignature}（置信 ${Math.round(
                      rhythmEstimate.timeSignatureConfidence * 100,
                    )}%）`
                  : ' · 拍号未确定'}
              </span>
              {rhythmEstimate.timeSignature && (
                <button
                  type="button"
                  className="mini-btn"
                  onClick={applyRhythmEstimate}
                  data-draft-apply-rhythm
                >
                  应用估计
                </button>
              )}
            </>
          )}
          {rhythmEstimate && rhythmEstimate.warnings.length > 0 && (
            <span className="riff-hint score-draft-rhythm-warning" data-draft-rhythm-warning>
              {rhythmEstimate.warnings.join(' ')}
            </span>
          )}
          {rhythmEstimate && rhythmEstimate.bpm === null && (
            <span className="riff-hint score-draft-rhythm-warning" data-draft-rhythm-warning>
              {rhythmEstimate.warnings.join(' ')}
            </span>
          )}
        </div>

        <div className="score-meta score-draft-meta" data-draft-meta>
          <strong>{selectedKey.label}</strong>
          <span>
            {draft.tempo} BPM · {draft.timeSignature} · 量化 {quantizeLabel(draft.quantize)} · 强度{' '}
            {Math.round(strength * 100)}%
          </span>
          <span>
            {layout.barCount} 小节 · {draft.notes.length} 音符
          </span>
          {draft.lowConfidenceNoteIds.length > 0 && (
            <span className="transcribe-low-tag" data-draft-low-tag>
              低置信 {draft.lowConfidenceNoteIds.length} 个
            </span>
          )}
        </div>
        <div className="riff-hint score-draft-key-hint" data-draft-key-hint>
          {selectedKey.label}：{selectedKey.explanation}
        </div>

        {draft.warnings.length > 0 && (
          <div className="riff-strategy-warning" data-draft-warnings>
            {draft.warnings.join(' ')}
          </div>
        )}
        {infoDiagnostics.map((diagnostic, index) => (
          <div key={`info-${index}`} className="riff-hint" data-draft-diagnostic="info">
            {diagnostic.message}
          </div>
        ))}

        <div className="score-scroll score-draft-score-scroll">
          <div
            className="score-page"
            data-testid="score-draft-page"
            data-view={viewMode}
            data-bar-count={layout.barCount}
            data-note-count={draft.notes.length}
            data-low-count={draft.lowConfidenceNoteIds.length}
            data-key-label={selectedKey.label}
            data-key-fifths={selectedKey.fifths}
            data-tempo={draft.tempo}
            data-time-signature={draft.timeSignature}
            data-quantize={draft.quantize}
            data-quantize-strength={strength}
            data-spelling-mode={spellingMode}
          >
            {viewMode === 'staff' ? (
              <StaffView layout={layout} cursorTick={null} onSeekTick={() => {}} />
            ) : (
              <JianpuView layout={layout} cursorTick={null} onSeekTick={() => {}} />
            )}
          </div>
        </div>

        <div className="score-draft-compare">
          <div className="score-draft-compare-item">
            <span>原始识别（量化前）</span>
            <NoteStrip
              notes={draft.originalNotes}
              duration={Math.max(0.25, draft.duration)}
            />
          </div>
          <div className="score-draft-compare-item">
            <span>当前草稿（量化/修正后）</span>
            <NoteStrip notes={draft.notes} duration={Math.max(0.25, draft.duration)} />
          </div>
        </div>

        <div className="score-draft-note-head">
          <strong>逐音核对</strong>
          <span>
            黄色为低置信音符；修改音高/起点/时值后清除置信标记。低置信 {draft.lowConfidenceNoteIds.length}{' '}
            个。
          </span>
        </div>
        <div className="score-draft-note-list" data-draft-note-list>
          {draft.notes.length === 0 && (
            <div className="riff-empty">没有可逐音核对的音符。</div>
          )}
          {draft.notes.map((note, index) => {
            const low =
              typeof note.confidence === 'number' &&
              Number.isFinite(note.confidence) &&
              note.confidence < LOW_NOTE_CONFIDENCE
            const origin = originalById.get(note.id)
            const reason = draft.diagnostics.find(
              (diagnostic) => diagnostic.noteId === note.id,
            )?.message
            const confidenceLabel =
              typeof note.confidence === 'number'
                ? `${Math.round(note.confidence * 100)}%`
                : origin?.confidence !== undefined
                  ? '已核对'
                  : ''
            return (
              <div
                key={note.id}
                className={`score-draft-note-row${low ? ' low' : ''}${
                  selectedNoteId === note.id ? ' selected' : ''
                }`}
                data-draft-note-row
                data-note-id={note.id}
                data-pitch={note.pitch}
                data-low-confidence={low ? 'true' : undefined}
                data-confidence={note.confidence ?? ''}
                onClick={() => setSelectedNoteId(note.id)}
                title={reason ?? undefined}
              >
                <span className="score-draft-note-index">{index + 1}</span>
                <span className="score-draft-note-name">{noteName(note.pitch)}</span>
                <label className="score-draft-note-field">
                  <span>音高</span>
                  <input
                    type="number"
                    min={0}
                    max={127}
                    step={1}
                    value={note.pitch}
                    data-draft-note-pitch
                    onChange={(event) => {
                      const value = Number(event.target.value)
                      if (Number.isFinite(value)) {
                        handleNotePatch(note.id, { pitch: value })
                      }
                    }}
                  />
                </label>
                <label className="score-draft-note-field">
                  <span>起点 s</span>
                  <input
                    type="number"
                    min={0}
                    step={0.01}
                    value={note.startSec}
                    data-draft-note-start
                    onChange={(event) => {
                      const value = Number(event.target.value)
                      if (Number.isFinite(value)) {
                        handleNotePatch(note.id, { startSec: value })
                      }
                    }}
                  />
                </label>
                <label className="score-draft-note-field">
                  <span>时值 s</span>
                  <input
                    type="number"
                    min={0.02}
                    step={0.01}
                    value={note.durationSec}
                    data-draft-note-duration
                    onChange={(event) => {
                      const value = Number(event.target.value)
                      if (Number.isFinite(value)) {
                        handleNotePatch(note.id, { durationSec: value })
                      }
                    }}
                  />
                </label>
                <span
                  className={`score-draft-note-conf${low ? ' low' : ''}`}
                  data-draft-note-confidence
                >
                  {low ? `低置信 ${confidenceLabel}` : confidenceLabel}
                </span>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={(event) => {
                    event.stopPropagation()
                    auditionNote(note)
                  }}
                  data-draft-note-audition
                  title="立即试听这个音"
                >
                  ▶ 试听此音
                </button>
              </div>
            )
          })}
        </div>

        {error && (
          <div className="riff-ai-error" data-draft-error>
            {error}
          </div>
        )}
        {status && (
          <div className="riff-status" data-draft-status>
            {status}
          </div>
        )}

        <div className="score-draft-actions">
          <button
            type="button"
            className="mini-btn"
            onClick={previewAll}
            disabled={realization.notes.length === 0}
            data-draft-audition
          >
            ▶ 试听草稿
          </button>
          <button
            type="button"
            className="mini-btn"
            onClick={() => void handleExportMusicXml()}
            disabled={exporting || draft.notes.length === 0}
            data-draft-export-xml
          >
            {exporting ? '导出中…' : '导出 MusicXML…'}
          </button>
          <button
            type="button"
            className="mini-btn"
            onClick={onReRecognize}
            data-draft-re-recognize
          >
            重新识别
          </button>
          <button type="button" className="mini-btn" onClick={onBack} data-draft-discard>
            放弃草稿
          </button>
          <button
            type="button"
            className="mini-btn primary"
            onClick={handleAccept}
            disabled={realization.notes.length === 0}
            data-draft-accept
            title="一次提交写入新 MIDI 片段，可撤销"
          >
            写入 MIDI 片段（草稿）
          </button>
        </div>
      </div>
    </div>
  )
}
