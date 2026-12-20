// 乐谱练习与读谱建议面板（A5-2）：展示难度摘要与拼写/声部/练习建议提案。
// 预览/接受/拒绝由 ScoreWorkspace 处理；本组件纯展示，不直接修改工程。

import type { ScoreCoachReport, ScoreCoachSuggestion } from '../../score/coach'

export interface ScoreCoachPanelProps {
  report: ScoreCoachReport
  acceptedIds: string[]
  previewedId: string | null
  notice: string | null
  onPreview: (suggestion: ScoreCoachSuggestion) => void
  onAccept: (suggestion: ScoreCoachSuggestion) => void
  onReject: (suggestion: ScoreCoachSuggestion) => void
  onReset: () => void
  onClose: () => void
}

const KIND_LABELS: Record<ScoreCoachSuggestion['kind'], string> = {
  spelling: '调性/拼写',
  voice: '声部/谱号',
  practice: '练习',
}

export function ScoreCoachPanel({
  report,
  acceptedIds,
  previewedId,
  notice,
  onPreview,
  onAccept,
  onReject,
  onReset,
  onClose,
}: ScoreCoachPanelProps) {
  const { difficulty, metrics, suggestions, warnings } = report
  return (
    <aside className="score-coach-panel" data-score-coach-panel>
      <div className="score-coach-head">
        <div>
          <strong>练习与读谱建议</strong>
          <span className="score-coach-sub">提案式：预览 / 接受 / 拒绝；不自动改工程</span>
        </div>
        <button
          type="button"
          className="mini-btn"
          onClick={onClose}
          title="关闭建议面板"
          data-score-coach-close
        >
          ×
        </button>
      </div>

      <div
        className="score-coach-difficulty"
        data-coach-difficulty
        data-level={difficulty.level}
        data-score={difficulty.score}
      >
        <div className="score-coach-difficulty-row">
          <span className="score-coach-level">Lv.{difficulty.level}</span>
          <strong>{difficulty.label}</strong>
          <span className="score-coach-score">{difficulty.score}/100</span>
        </div>
        <div className="score-coach-summary" data-coach-difficulty-summary>
          {difficulty.summary}
        </div>
        <ul className="score-coach-factors">
          {difficulty.factors.map((factor, index) => (
            <li key={index}>{factor}</li>
          ))}
        </ul>
        <div className="score-coach-metrics" data-coach-metrics>
          {Math.round(metrics.durationSec)}s · {metrics.barCount} 小节 ·{' '}
          {metrics.averageNotesPerBar.toFixed(1)} 音/小节 · 音域 {metrics.pitchRange} 半音
        </div>
      </div>

      {warnings.length > 0 && (
        <div className="riff-strategy-warning" data-coach-warnings>
          {warnings.join(' ')}
        </div>
      )}

      <div className="score-coach-list">
        {suggestions.length === 0 && (
          <div className="riff-empty" data-coach-empty>
            当前没有待处理的建议。
          </div>
        )}
        {suggestions.map((suggestion) => {
          const accepted = acceptedIds.includes(suggestion.id)
          const previewing = previewedId === suggestion.id
          const state = accepted ? 'accepted' : previewing ? 'preview' : 'idle'
          return (
            <div
              key={suggestion.id}
              className={`score-coach-card${accepted ? ' accepted' : ''}${
                previewing ? ' previewing' : ''
              }`}
              data-score-coach-suggestion
              data-id={suggestion.id}
              data-kind={suggestion.kind}
              data-state={state}
            >
              <div className="score-coach-card-head">
                <span className={`score-coach-kind kind-${suggestion.kind}`}>
                  {KIND_LABELS[suggestion.kind]}
                </span>
                <strong>{suggestion.title}</strong>
                <span className="score-coach-confidence">
                  置信 {Math.round(suggestion.confidence * 100)}%
                </span>
              </div>
              <div className="score-coach-desc">{suggestion.description}</div>
              <div className="score-coach-rationale">{suggestion.rationale}</div>
              {suggestion.evidence.length > 0 && (
                <div className="score-coach-evidence">
                  {suggestion.evidence.join(' · ')}
                </div>
              )}
              {suggestion.kind === 'practice' && suggestion.barRange && (
                <div className="score-coach-range" data-coach-range>
                  小节 {suggestion.barRange[0]}–{suggestion.barRange[1]} · 建议慢练{' '}
                  {suggestion.suggestedTempo ?? metrics.tempo} BPM
                </div>
              )}
              <div className="score-coach-actions">
                <button
                  type="button"
                  className={`mini-btn${previewing ? ' active' : ''}`}
                  onClick={() => onPreview(suggestion)}
                  data-coach-preview
                >
                  {previewing
                    ? '取消预览'
                    : suggestion.kind === 'practice'
                      ? '预览循环'
                      : '预览'}
                </button>
                {!accepted ? (
                  <button
                    type="button"
                    className="mini-btn primary"
                    onClick={() => onAccept(suggestion)}
                    data-coach-accept
                  >
                    接受
                  </button>
                ) : (
                  <span className="score-coach-accepted" data-coach-accepted>
                    已应用
                  </span>
                )}
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => onReject(suggestion)}
                  data-coach-reject
                >
                  {accepted ? '移除' : '拒绝'}
                </button>
              </div>
            </div>
          )
        })}
      </div>

      <div className="score-coach-footer">
        {notice && (
          <div className="score-coach-notice" data-score-coach-notice>
            {notice}
          </div>
        )}
        {acceptedIds.length > 0 && (
          <button
            type="button"
            className="mini-btn"
            onClick={onReset}
            data-score-coach-reset
          >
            重置已应用建议
          </button>
        )}
      </div>
    </aside>
  )
}
