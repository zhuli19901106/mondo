// 音频跟随对齐对话框（A5-1 首切片）：选择工程音频片段 → 本地 chroma+DTW 对齐当前乐谱 →
// 预览结果曲线/置信度/映射点 → 用户点击应用到谱面跟随预览。仅预览，不修改工程数据。

import { useMemo, useState } from 'react'
import { isAudioClip, type AudioClip } from '../../audio/Clip'
import { getAudioEngine } from '../../audio/AudioEngine'
import { useProjectStore } from '../../state/projectStore'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'
import type { ScoreDocument } from '../../score/model'
import {
  analyzeScoreFollowingAudioBuffer,
  type ScoreFollowResult,
} from '../../score/scoreFollowing'

export interface ScoreFollowPreviewState {
  clipId: string
  clipName: string
  clipStartTime: number
  clipOffsetSec: number
  clipDuration: number
  result: ScoreFollowResult
}

export interface ScoreFollowDialogProps {
  score: ScoreDocument
  scoreName: string
  onApply: (preview: ScoreFollowPreviewState) => void
  onClose: () => void
  /** SSR/测试用：直接传入音频片段列表，默认从工程读取。 */
  audioClipsOverride?: AudioClip[]
}

function formatSec(sec: number): string {
  const value = Math.max(0, sec)
  return `${value.toFixed(2)}s`
}

interface CurvePoint {
  x: number
  y: number
  audioTimeSec: number
  scoreTimeSec: number
  confidence: number
}

export function buildFollowCurvePoints(
  result: ScoreFollowResult,
  width = 320,
  height = 140,
): CurvePoint[] {
  const points = result.points
  if (points.length === 0) return []
  const padding = 10
  const first = points[0]!
  const last = points[points.length - 1]!
  const audioSpan = Math.max(1e-6, last.audioTimeSec - first.audioTimeSec)
  const scoreSpan = Math.max(0.01, result.scoreDurationSec, last.scoreTimeSec)
  const stride = Math.max(1, Math.ceil(points.length / 90))
  const sampled: CurvePoint[] = []
  for (let i = 0; i < points.length; i += stride) {
    const point = points[i]!
    sampled.push({
      x: padding + ((point.audioTimeSec - first.audioTimeSec) / audioSpan) * (width - padding * 2),
      y: height - padding - (point.scoreTimeSec / scoreSpan) * (height - padding * 2),
      audioTimeSec: point.audioTimeSec,
      scoreTimeSec: point.scoreTimeSec,
      confidence: point.confidence,
    })
  }
  const lastPoint = points[points.length - 1]!
  const lastSample = sampled[sampled.length - 1]
  if (
    lastSample &&
    (Math.abs(lastSample.audioTimeSec - lastPoint.audioTimeSec) > 1e-6 ||
      Math.abs(lastSample.scoreTimeSec - lastPoint.scoreTimeSec) > 1e-6)
  ) {
    sampled.push({
      x: padding + ((lastPoint.audioTimeSec - first.audioTimeSec) / audioSpan) * (width - padding * 2),
      y: height - padding - (lastPoint.scoreTimeSec / scoreSpan) * (height - padding * 2),
      audioTimeSec: lastPoint.audioTimeSec,
      scoreTimeSec: lastPoint.scoreTimeSec,
      confidence: lastPoint.confidence,
    })
  }
  return sampled
}

export function ScoreFollowResultCard({ result }: { result: ScoreFollowResult }) {
  const averageConfidence = result.averageConfidence
  if (!result.success) {
    return (
      <div
        className="riff-ai-card score-follow-result failed"
        data-follow-result
        data-follow-status="failed"
        data-follow-confidence={averageConfidence ?? ''}
      >
        <div className="riff-proposal-head">
          <strong>无法可靠对齐</strong>
          <span className="riff-ai-tag" data-follow-status-tag>
            匹配失败
          </span>
        </div>
        <div className="riff-strategy-warning" data-follow-warnings>
          {result.warnings.join(' ') || '音频与当前谱面匹配度不足。'}
        </div>
        <div className="riff-hint">
          本次未生成跟随映射；可检查是否选择了与当前乐谱对应的演奏音频，或片段范围是否合适。
        </div>
      </div>
    )
  }
  const curvePoints = buildFollowCurvePoints(result)
  const pathD = curvePoints
    .map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`)
    .join(' ')
  const stride = Math.max(1, Math.ceil(result.points.length / 8))
  const tablePoints = result.points.filter((_, index) => index % stride === 0)
  const lastPoint = result.points[result.points.length - 1]
  if (lastPoint && tablePoints[tablePoints.length - 1] !== lastPoint) {
    tablePoints.push(lastPoint)
  }
  return (
    <div
      className="riff-ai-card score-follow-result"
      data-follow-result
      data-follow-status="ok"
      data-follow-confidence={averageConfidence ?? 0}
    >
      <div className="riff-proposal-head">
        <strong>对齐预览</strong>
        <span className="riff-ai-tag" data-follow-status-tag>
          匹配成功
        </span>
      </div>
      <div className="riff-strategy-tags">
        <span>音频 {formatSec(result.durationSec)}</span>
        <span>谱面 {formatSec(result.scoreDurationSec)}</span>
        {averageConfidence !== null && (
          <span>平均置信 {Math.round(averageConfidence * 100)}%</span>
        )}
        {result.minConfidence !== null && (
          <span>最低帧置信 {Math.round(result.minConfidence * 100)}%</span>
        )}
        <span>帧 {result.audioFrameCount}→{result.scoreFrameCount}</span>
      </div>
      {result.warnings.length > 0 && (
        <div className="riff-strategy-warning" data-follow-warnings>
          {result.warnings.join(' ')}
        </div>
      )}

      <div className="score-follow-curve-wrap">
        <svg
          className="score-follow-curve"
          viewBox="0 0 320 140"
          role="img"
          aria-label="音频时间到谱面时间的对齐曲线"
          data-follow-curve
        >
          <line x1="10" y1="130" x2="310" y2="130" className="score-follow-axis" />
          <line x1="10" y1="10" x2="10" y2="130" className="score-follow-axis" />
          <line x1="10" y1="130" x2="310" y2="10" className="score-follow-ideal" />
          <path d={pathD} className="score-follow-path" />
          {curvePoints.slice(0, 1).map((point) => (
            <circle key="start" cx={point.x} cy={point.y} r="2.5" className="score-follow-dot" />
          ))}
          {curvePoints.slice(-1).map((point) => (
            <circle key="end" cx={point.x} cy={point.y} r="2.5" className="score-follow-dot" />
          ))}
        </svg>
        <div className="score-follow-curve-labels">
          <span>横轴：音频时间 →</span>
          <span>纵轴：谱面时间 ↑</span>
        </div>
      </div>

      <div className="score-follow-points" data-follow-points>
        <div className="score-follow-point-head">
          <span>音频时间</span>
          <span>谱面时间</span>
          <span>谱面 tick</span>
          <span>置信度</span>
        </div>
        {tablePoints.map((point) => (
          <div
            key={point.audioTimeSec}
            className="score-follow-point-row"
            data-follow-point-row
            data-audio-time={point.audioTimeSec}
            data-score-time={point.scoreTimeSec}
            data-score-tick={point.scoreTick}
            data-confidence={point.confidence}
          >
            <span>{point.audioTimeSec.toFixed(2)}s</span>
            <span>{point.scoreTimeSec.toFixed(2)}s</span>
            <span>{point.scoreTick}</span>
            <span>{Math.round(point.confidence * 100)}%</span>
          </div>
        ))}
      </div>
      <div className="riff-hint">
        结果仅用于谱面光标/对齐预览；不修改工程数据、音符或调性，也不会写入撤销历史。点击下方「应用到谱面跟随预览」后可在乐谱页播放并跟随光标，随时可清除。
      </div>
    </div>
  )
}

export function ScoreFollowDialog({
  score,
  scoreName,
  onApply,
  onClose,
  audioClipsOverride,
}: ScoreFollowDialogProps) {
  const clips = useProjectStore((s) => s.project.clips)
  const storeAudioClips = useMemo(() => clips.filter(isAudioClip), [clips])
  const audioClips = audioClipsOverride ?? storeAudioClips
  const [selectedClipId, setSelectedClipId] = useState('')
  const effectiveSelectedId = audioClips.some((clip) => clip.id === selectedClipId)
    ? selectedClipId
    : audioClips[0]?.id ?? ''
  const selectedClip =
    audioClips.find((clip) => clip.id === effectiveSelectedId) ?? null
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<ScoreFollowResult | null>(null)
  useEscapeKey(true, onClose)
  useModalFocus(true)

  const run = async () => {
    if (busy || !selectedClip) return
    setBusy(true)
    setError(null)
    setResult(null)
    await new Promise<void>((resolve) => setTimeout(resolve, 20))
    try {
      const buffer = selectedClip.buffer ?? getAudioEngine().getBuffer(selectedClip.filePath)
      if (!buffer) {
        throw new Error('音频缓冲区尚未加载，无法对齐谱面；请在工程中重新载入该音频片段后再试。')
      }
      const res = analyzeScoreFollowingAudioBuffer(buffer, score, {
        offsetSec: Math.max(0, selectedClip.offset ?? 0),
        durationSec: Math.max(0.05, selectedClip.duration),
      })
      setResult(res)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const apply = () => {
    if (!selectedClip || !result?.success) return
    onApply({
      clipId: selectedClip.id,
      clipName: selectedClip.name,
      clipStartTime: selectedClip.startTime,
      clipOffsetSec: Math.max(0, selectedClip.offset ?? 0),
      clipDuration: Math.max(0.05, selectedClip.duration),
      result,
    })
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal score-follow-modal"
        data-testid="score-follow-dialog"
        data-follow-target={scoreName}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="transcribe-head score-follow-head">
          <div>
            <h3>音频跟随对齐</h3>
            <div className="riff-sub">
              {scoreName} · 本地 chroma + DTW 对齐（A5-1 首切片，不改工程）
            </div>
          </div>
          <button
            type="button"
            className="mini-btn"
            onClick={onClose}
            title="关闭"
            data-follow-close
          >
            ×
          </button>
        </div>

        <div className="score-follow-options">
          <label className="transcribe-field wide">
            <span>音频片段</span>
            <select
              value={effectiveSelectedId}
              onChange={(event) => {
                setSelectedClipId(event.target.value)
                setResult(null)
                setError(null)
              }}
              disabled={audioClips.length === 0}
              data-follow-clip-select
            >
              {audioClips.length === 0 && <option value="">（当前工程没有音频片段）</option>}
              {audioClips.map((clip) => (
                <option key={clip.id} value={clip.id}>
                  {clip.name}（{clip.duration.toFixed(2)}s，工程 {clip.startTime.toFixed(2)}s）
                </option>
              ))}
            </select>
          </label>
          {audioClips.length === 0 ? (
            <div className="riff-empty" data-follow-empty>
              当前工程没有音频片段。请先导入音频或录音，再回到乐谱页与当前谱面对齐。
            </div>
          ) : (
            <div className="riff-hint">
              将所选音频片段与当前乐谱整段做本地音高类 chroma + DTW 对齐；首切片要求音频与谱面有效时长均不超过 60 秒。匹配成功后才会生成预览，不自动修改工程。
            </div>
          )}
        </div>

        {error && (
          <div className="riff-ai-error" data-follow-error>
            {error}
          </div>
        )}
        {busy && (
          <div className="transcribe-progress" data-follow-busy>
            <span>正在分析音频并对齐谱面…</span>
          </div>
        )}

        {result && <ScoreFollowResultCard result={result} />}

        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            关闭
          </button>
          <button
            type="button"
            className="assistant-primary"
            onClick={apply}
            disabled={busy || !result?.success}
            data-follow-apply
            title={
              result?.success
                ? '把对齐结果应用到乐谱页光标跟随预览（仅预览，不改工程）'
                : '需要先成功完成对齐'
            }
          >
            应用到谱面跟随预览
          </button>
          <button
            type="button"
            className="assistant-primary"
            onClick={() => void run()}
            disabled={busy || !selectedClip}
            data-follow-run
            title={selectedClip ? '分析所选音频并与当前乐谱对齐' : '请先选择音频片段'}
          >
            {busy ? '对齐中…' : result ? '重新对齐' : '开始对齐'}
          </button>
        </div>
      </div>
    </div>
  )
}
