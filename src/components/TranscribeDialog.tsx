import { useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import {
  createTrack,
  isAudioClip,
  type AudioClip,
} from '../audio/Clip'
import {
  transcribeAudioBuffer,
  type TranscribeQuantize,
  type TranscribeProgress,
  type TranscriptionResult,
} from '../audio/transcribe'
import { getAudioEngine } from '../audio/AudioEngine'
import { noteName } from '../audio/theory'
import { NoteStrip } from './RiffDrawer'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'
import { ScoreDraftDialog } from './score/ScoreDraftDialog'

interface Props {
  clipId: string
  onClose: () => void
  /** 当前音频选区（片段本地时间，秒）；传入后在对话框内可选“整段 / 当前选区” */
  range?: { start: number; end: number } | null
}

const QUANTIZE_OPTIONS: Array<{ value: TranscribeQuantize; label: string }> = [
  { value: 'off', label: '不量化' },
  { value: '1/4', label: '1/4 音符' },
  { value: '1/8', label: '1/8 音符' },
  { value: '1/16', label: '1/16 音符' },
]

export function TranscribeDialog({ clipId, onClose, range }: Props) {
  const clip = useProjectStore((s) =>
    s.project.clips.find(
      (c): c is AudioClip => c.id === clipId && isAudioClip(c),
    ),
  )
  const tempo = useProjectStore((s) => s.project.tempo)
  const timeSignature = useProjectStore((s) => s.project.timeSignature)
  const acceptTranscription = useProjectStore((s) => s.acceptTranscription)

  const hasSelectionRange = Boolean(range && range.end - range.start >= 0.05)
  const [useSelection, setUseSelection] = useState(hasSelectionRange)
  const [quantize, setQuantize] = useState<TranscribeQuantize>('1/16')
  const [minPitch, setMinPitch] = useState(48)
  const [maxPitch, setMaxPitch] = useState(84)
  const [minDurationMs, setMinDurationMs] = useState(70)
  const [gateRatio, setGateRatio] = useState(0.08)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [progressStage, setProgressStage] = useState<TranscribeProgress['stage']>('resample')
  const [result, setResult] = useState<TranscriptionResult | null>(null)
  const [analyzedBuffer, setAnalyzedBuffer] = useState<AudioBuffer | null>(null)
  const [draftOpen, setDraftOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // 抓谱草稿打开时由 ScoreDraftDialog 自己处理 Esc，避免一次按键连续关闭两层
  useEscapeKey(!(draftOpen && result), onClose)
  useModalFocus(Boolean(clip) && !(draftOpen && result))

  if (!clip) return null

  const rangeStart =
    useSelection && range ? Math.max(0, Math.min(clip.duration, range.start)) : 0
  const rangeEnd =
    useSelection && range
      ? Math.max(rangeStart, Math.min(clip.duration, range.end))
      : clip.duration
  const analyzeDuration = Math.max(0.05, rangeEnd - rangeStart)
  const analyzeOffset = (clip.offset ?? 0) + rangeStart
  const acceptStartTime = clip.startTime + rangeStart

  const stageLabel =
    progressStage === 'pitch'
      ? '检测音高'
      : progressStage === 'notes'
        ? '整理音符'
        : progressStage === 'quantize'
          ? '量化'
          : '准备音频'

  const run = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    setResult(null)
    setDraftOpen(false)
    setProgress(0)
    try {
      const buffer = clip.buffer ?? getAudioEngine().getBuffer(clip.filePath)
      if (!buffer) {
        throw new Error('音频缓冲区尚未加载，无法转写；请先在工程中重新加载该音频。')
      }
      setAnalyzedBuffer(buffer)
      const lo = Math.max(0, Math.min(127, Math.round(minPitch)))
      const hi = Math.max(lo, Math.min(127, Math.round(maxPitch)))
      const res = await transcribeAudioBuffer(
        buffer,
        {
          offsetSec: analyzeOffset,
          durationSec: analyzeDuration,
          tempo,
          timeSignature,
          quantize,
          minPitch: lo,
          maxPitch: hi,
          minDurationMs: Math.max(20, Math.min(500, Math.round(minDurationMs))),
          gateRatio: Math.max(0.01, Math.min(0.5, gateRatio)),
        },
        (p) => {
          setProgress(p.progress)
          setProgressStage(p.stage)
        },
      )
      setResult(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const preview = () => {
    if (!result || result.notes.length === 0) return
    const pseudo = {
      ...createTrack(0, 'midi', '转写试听'),
      instrument: { source: 'built-in:triangle', program: 83, name: '三角波' },
    }
    getAudioEngine().previewMidiNotes(pseudo, result.notes)
  }

  const accept = () => {
    if (!result || result.notes.length === 0) return
    const maxEnd = result.notes.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0)
    acceptTranscription({
      sourceName: clip.name,
      notes: result.notes,
      startTime: acceptStartTime,
      duration: Math.max(result.duration, maxEnd),
      trackId: null,
    })
    onClose()
  }

  if (draftOpen && result) {
    return (
      <ScoreDraftDialog
        result={result}
        sourceName={clip.name}
        initialTempo={tempo}
        initialTimeSignature={timeSignature}
        onAccept={({ notes, duration }) => {
          acceptTranscription({
            sourceName: clip.name,
            notes,
            startTime: acceptStartTime,
            duration,
            trackId: null,
            label: '抓谱草稿',
          })
          onClose()
        }}
        onBack={() => setDraftOpen(false)}
        onReRecognize={() => {
          setDraftOpen(false)
          void run()
        }}
        audioBuffer={analyzedBuffer}
        audioOffsetSec={analyzeOffset}
        audioDurationSec={analyzeDuration}
      />
    )
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal transcribe-modal" onClick={(e) => e.stopPropagation()}>
        <div className="transcribe-head">
          <div>
            <h3>音频转 MIDI</h3>
            <div className="riff-sub">
              {clip.name} ·{' '}
              {useSelection && range && hasSelectionRange
                ? `选区 ${rangeStart.toFixed(2)}–${rangeEnd.toFixed(2)}s`
                : `整段 ${clip.duration.toFixed(2)}s`}{' '}
              · 单声部旋律
            </div>
          </div>
          <button type="button" className="mini-btn" onClick={onClose} title="关闭">
            ×
          </button>
        </div>

        <div className="transcribe-options">
          {hasSelectionRange && range && (
            <label className="transcribe-field wide">
              <span>分析范围</span>
              <select
                value={useSelection ? 'selection' : 'full'}
                onChange={(e) => setUseSelection(e.target.value === 'selection')}
              >
                <option value="selection">
                  当前选区（{range.start.toFixed(2)}s – {range.end.toFixed(2)}s，共{' '}
                  {(range.end - range.start).toFixed(2)}s）
                </option>
                <option value="full">整段音频（{clip.duration.toFixed(2)}s）</option>
              </select>
            </label>
          )}
          <label className="transcribe-field">
            <span>量化网格</span>
            <select
              value={quantize}
              onChange={(e) => setQuantize(e.target.value as TranscribeQuantize)}
            >
              {QUANTIZE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="transcribe-field">
            <span>最低音高</span>
            <div className="transcribe-number">
              <input
                type="number"
                min={0}
                max={127}
                value={minPitch}
                onChange={(e) =>
                  setMinPitch(Math.max(0, Math.min(127, Number(e.target.value) || 0)))
                }
              />
              <small>{noteName(minPitch)}</small>
            </div>
          </label>
          <label className="transcribe-field">
            <span>最高音高</span>
            <div className="transcribe-number">
              <input
                type="number"
                min={0}
                max={127}
                value={maxPitch}
                onChange={(e) =>
                  setMaxPitch(Math.max(0, Math.min(127, Number(e.target.value) || 0)))
                }
              />
              <small>{noteName(maxPitch)}</small>
            </div>
          </label>
          <label className="transcribe-field">
            <span>最短音符</span>
            <div className="transcribe-number">
              <input
                type="number"
                min={20}
                max={500}
                step={10}
                value={minDurationMs}
                onChange={(e) => setMinDurationMs(Number(e.target.value) || 70)}
              />
              <small>ms</small>
            </div>
          </label>
          <label className="transcribe-field wide">
            <span>噪声门限</span>
            <div className="transcribe-slider">
              <input
                type="range"
                min={0.02}
                max={0.25}
                step={0.01}
                value={gateRatio}
                onChange={(e) => setGateRatio(Number(e.target.value))}
              />
              <small>{Math.round(gateRatio * 100)}%</small>
            </div>
          </label>
        </div>

        <div className="riff-hint">
          识别单声部旋律并生成可编辑 MIDI 片段，原音频保留；适合人声、哼唱、单音乐器。
          和弦或多声部音频请等待后续 Basic Pitch 阶段。
        </div>

        {error && <div className="riff-ai-error">{error}</div>}

        {busy && (
          <div className="transcribe-progress">
            <span>
              {stageLabel}… {Math.round(progress * 100)}%
            </span>
            <div className="transcribe-bar">
              <i style={{ width: `${Math.max(0, Math.min(100, progress * 100))}%` }} />
            </div>
          </div>
        )}

        {result && (
          <div className="riff-ai-card transcribe-result">
            <div className="riff-proposal-head">
              <strong>识别结果</strong>
              <span className="riff-ai-tag">{result.notes.length} 个音符</span>
            </div>
            <div className="riff-strategy-tags">
              <span>
                {result.detectedMinPitch !== null && result.detectedMaxPitch !== null
                  ? `音域 ${noteName(result.detectedMinPitch)}–${noteName(result.detectedMaxPitch)}`
                  : '未检测到音高'}
              </span>
              <span>有声 {Math.round(result.voicedRatio * 100)}%</span>
              <span>
                量化：{QUANTIZE_OPTIONS.find((o) => o.value === result.quantize)?.label}
              </span>
              {result.averageConfidence !== null && (
                <span>平均置信度 {Math.round(result.averageConfidence * 100)}%</span>
              )}
              {result.lowConfidenceCount > 0 && (
                <span className="transcribe-low-tag">
                  低置信 {result.lowConfidenceCount} 个
                </span>
              )}
            </div>
            {result.warnings.length > 0 && (
              <div className="riff-strategy-warning">{result.warnings.join(' ')}</div>
            )}
            {result.lowConfidenceCount > 0 && (
              <div className="riff-hint transcribe-low-hint">
                黄色音符为低置信转写；写入后可在钢琴卷帘中核对，手动移动或改时值后视为已核对。
              </div>
            )}
            <NoteStrip notes={result.notes} duration={result.duration} />
            <div className="riff-proposal-actions">
              <button
                type="button"
                className="mini-btn"
                onClick={preview}
                disabled={result.notes.length === 0}
              >
                ▶ 试听
              </button>
              <button
                type="button"
                className="mini-btn"
                onClick={() => setDraftOpen(true)}
                disabled={result.notes.length === 0}
                data-transcribe-open-draft
              >
                生成谱面草稿
              </button>
              <button
                type="button"
                className="mini-btn primary"
                onClick={accept}
                disabled={result.notes.length === 0}
              >
                写入 MIDI 片段
              </button>
              <button type="button" className="mini-btn" onClick={run} disabled={busy}>
                重新识别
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
          >
            {busy ? '分析中…' : '开始识别'}
          </button>
        </div>
      </div>
    </div>
  )
}
