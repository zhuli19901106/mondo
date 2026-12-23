import { useEffect, useMemo, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { notifyError, notifySuccess } from '../../state/notificationStore'
import { frameOf } from '../../video/timebase'
import {
  deleteVisualClips,
  moveVisualClip,
  setTextClipContent,
  trimVisualClipEnd,
} from '../../video/timelineOps'
import {
  buildCutPlan,
  cuesFromTextClips,
  detectProofreadCandidates,
  type ProofreadCandidate,
} from '../../video/transcriptEdit'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'

function CommitNumber(props: {
  value: number
  min?: number
  step?: number
  dataAttr: string
  disabled: boolean
  onCommit: (value: number) => void
}) {
  const [text, setText] = useState(String(props.value))
  useEffect(() => {
    setText(String(props.value))
  }, [props.value])
  return (
    <input
      type="number"
      className="proofread-time-input"
      {...{ [props.dataAttr]: true }}
      value={text}
      min={props.min}
      step={props.step ?? 0.01}
      disabled={props.disabled}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        const parsed = Number(text)
        if (!Number.isFinite(parsed)) {
          setText(String(props.value))
          return
        }
        props.onCommit(parsed)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          setText(String(props.value))
          event.currentTarget.blur()
        }
      }}
    />
  )
}

export function TranscriptWorkspace({ onClose }: { onClose: () => void }) {
  const project = useProjectStore((s) => s.project)
  const modalRef = useMemo(() => ({ current: null as HTMLDivElement | null }), [])
  const [longPauseSec, setLongPauseSec] = useState('1.2')
  const [candidates, setCandidates] = useState<ProofreadCandidate[]>([])
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [message, setMessage] = useState<string | null>(null)
  useEscapeKey(true, onClose)
  useModalFocus(true, modalRef)

  const fps = project.canvas.frameRate || 30
  const textClips = useMemo(
    () =>
      project.visualClips
        .filter((clip) => clip.kind === 'text')
        .sort((a, b) => a.startTime - b.startTime),
    [project.visualClips],
  )
  const cues = useMemo(() => cuesFromTextClips(project.visualClips), [project.visualClips])
  const plan = useMemo(() => buildCutPlan(candidates, selectedIds), [candidates, selectedIds])
  const hasText = textClips.length > 0

  const clearAnalysis = () => {
    setCandidates([])
    setSelectedIds(new Set())
  }

  const runAnalysis = () => {
    const state = useProjectStore.getState()
    const threshold = Math.max(0.1, Number(longPauseSec) || 1.2)
    const found = detectProofreadCandidates(cuesFromTextClips(state.project.visualClips), {
      longPauseSec: threshold,
    })
    setCandidates(found)
    setSelectedIds(new Set(found.map((item) => item.id)))
    if (found.length === 0) {
      setMessage('未发现填充词、长停顿或重复字幕候选；可调低长停顿阈值后重试或手动编辑')
    } else {
      const kinds = {
        filler: found.filter((item) => item.kind === 'filler').length,
        'long-pause': found.filter((item) => item.kind === 'long-pause').length,
        repeat: found.filter((item) => item.kind === 'repeat').length,
      }
      setMessage(
        `检测到 ${found.length} 个候选（填充词 ${kinds.filler} / 长停顿 ${kinds['long-pause']} / 重复 ${kinds.repeat}）；均在本地规则计算，不上传数据`,
      )
    }
  }

  const toggleCandidate = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const acceptPlan = () => {
    if (plan.cuts.length === 0) {
      setMessage('没有选中的删减候选')
      return
    }
    const result = useProjectStore.getState().acceptCutPlan(plan.cuts)
    if (!result.ok) {
      setMessage(result.error ?? '应用 CutPlan 失败')
      notifyError('应用 CutPlan 失败', result.error ?? '未知错误')
      return
    }
    notifySuccess(
      '已接受字幕校对 CutPlan',
      `波纹删减 ${plan.removedDurationSec.toFixed(2)}s（单事务可撤销）`,
    )
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal transcript-workspace-modal"
        ref={modalRef}
        data-transcript-workspace
        onClick={(event) => event.stopPropagation()}
      >
        <div className="speech-workbench-head">
          <h3>字幕/转写校对与本地 CutPlan</h3>
          <button type="button" data-proofread-close title="关闭字幕校对工作区" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="pref-hint">
          本地离线规则（填充词/长停顿/重复）只生成 CutPlan 预览；接受后在单一事务中波纹裁剪/删除视频、图片、文本与音频片段，并可撤销。不上传任何内容、不依赖 LLM。
        </div>
        {!hasText ? (
          <div className="speech-workbench-warning" data-proofread-empty>
            当前时间线没有文本/字幕片段。请先导入 SRT/VTT、使用 ASR 识别或添加文本。
          </div>
        ) : (
          <>
            <div className="speech-workbench-grid">
              <label className="pref-check">
                <span>长停顿阈值（秒）</span>
                <input
                  type="number"
                  data-proofread-long-pause
                  min={0.1}
                  step={0.1}
                  value={longPauseSec}
                  onChange={(event) => setLongPauseSec(event.target.value)}
                />
              </label>
              <div className="speech-workbench-actions">
                <button
                  type="button"
                  data-proofread-analyze
                  title="运行本地规则识别填充词/长停顿/重复字幕候选"
                  onClick={runAnalysis}
                >
                  分析本地规则
                </button>
              </div>
            </div>
            {message ? (
              <div className="pref-hint" data-proofread-message role="status">
                {message}
              </div>
            ) : null}
            <div className="proofread-layout">
              <div className="proofread-cues" data-proofread-cues>
                <div className="speech-workbench-subhead">字幕/转写片段（{textClips.length}）</div>
                {textClips.map((clip) => {
                  const locked = clip.locked === true
                  return (
                    <div className="proofread-cue" data-proofread-cue key={clip.id}>
                      <div className="proofread-cue-times">
                        <span>起点</span>
                        <CommitNumber
                          value={clip.startTime}
                          min={0}
                          dataAttr="data-proofread-cue-start"
                          disabled={locked}
                          onCommit={(value) => {
                            clearAnalysis()
                            useProjectStore
                              .getState()
                              .runVisualTimelineOp((timeline) =>
                                moveVisualClip(timeline, {
                                  clipId: clip.id,
                                  startFrame: frameOf(Math.max(0, value), fps),
                                }),
                              )
                          }}
                        />
                        <span>终点</span>
                        <CommitNumber
                          value={clip.startTime + clip.duration}
                          min={0}
                          dataAttr="data-proofread-cue-end"
                          disabled={locked}
                          onCommit={(value) => {
                            clearAnalysis()
                            useProjectStore
                              .getState()
                              .runVisualTimelineOp((timeline) =>
                                trimVisualClipEnd(
                                  timeline,
                                  clip.id,
                                  frameOf(Math.max(0, value), fps),
                                ),
                              )
                          }}
                        />
                        <button
                          type="button"
                          data-proofread-cue-delete
                          title="删除该字幕片段"
                          disabled={locked}
                          onClick={() => {
                            clearAnalysis()
                            useProjectStore
                              .getState()
                              .runVisualTimelineOp((timeline) =>
                                deleteVisualClips(timeline, [clip.id], 'delete'),
                              )
                          }}
                        >
                          删除
                        </button>
                      </div>
                      <textarea
                        data-proofread-cue-text
                        rows={2}
                        disabled={locked}
                        value={clip.text?.content ?? ''}
                        onChange={(event) => {
                          clearAnalysis()
                          const content = event.target.value
                          useProjectStore
                            .getState()
                            .runVisualTimelineOp(
                              (timeline) => setTextClipContent(timeline, clip.id, content),
                              { coalesceKey: `proofread-text:${clip.id}` },
                            )
                        }}
                      />
                    </div>
                  )
                })}
              </div>
              <div className="proofread-side">
                <div className="speech-workbench-subhead">本地规则候选（{candidates.length}）</div>
                <div className="proofread-candidates" data-proofread-candidates>
                  {candidates.length === 0 ? (
                    <div className="pref-hint">点击「分析本地规则」生成候选。</div>
                  ) : null}
                  {candidates.map((candidate) => (
                    <label className="proofread-candidate" data-proofread-candidate key={candidate.id}>
                      <input
                        type="checkbox"
                        checked={selectedIds.has(candidate.id)}
                        onChange={() => toggleCandidate(candidate.id)}
                      />
                      <span>
                        <strong>{candidate.label}</strong>
                        <small>
                          {candidate.startSec.toFixed(2)}s – {candidate.endSec.toFixed(2)}s ·{' '}
                          {candidate.detail}
                        </small>
                      </span>
                    </label>
                  ))}
                </div>
                <div className="speech-workbench-subhead">CutPlan 预览</div>
                <div className="proofread-cutplan" data-proofread-cutplan>
                  {plan.cuts.length === 0 ? (
                    <div className="pref-hint">未选择删减区间</div>
                  ) : (
                    <>
                      <div data-proofread-cutplan-summary>
                        {plan.cuts.length} 个区间 · 波纹删减 {plan.removedDurationSec.toFixed(2)}s
                      </div>
                      <ul>
                        {plan.cuts.map((cut, index) => (
                          <li key={`${cut.startSec}-${cut.endSec}-${index}`}>
                            {cut.startSec.toFixed(2)}s → {cut.endSec.toFixed(2)}s（
                            {(cut.endSec - cut.startSec).toFixed(2)}s）
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
                <div className="speech-workbench-actions">
                  <button
                    type="button"
                    data-proofread-accept
                    className="primary"
                    title="接受 CutPlan 并在单事务中波纹删减片段（可撤销）"
                    disabled={plan.cuts.length === 0}
                    onClick={acceptPlan}
                  >
                    接受 CutPlan 并波纹删减
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
