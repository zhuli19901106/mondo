import { useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'
import { frameOf } from '../../video/timebase'
import {
  addSubtitleClip,
  deleteVisualClips,
  setTextClipContent,
  setVisualClipTransform,
} from '../../video/timelineOps'

export function PrecompEditorModal({
  precompId,
  onClose,
}: {
  precompId: string
  onClose: () => void
}) {
  const project = useProjectStore((s) => s.project)
  const precomp = useMemo(
    () => (project.precomps ?? []).find((item) => item.id === precompId) ?? null,
    [project.precomps, precompId],
  )
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null)
  const [nameDraft, setNameDraft] = useState(precomp?.name ?? '')
  const [message, setMessage] = useState<string | null>(null)
  const modalRef = useRef<HTMLDivElement | null>(null)
  useEscapeKey(true, onClose)
  useModalFocus(true, modalRef)

  const selectedClip =
    precomp?.clips.find((clip) => clip.id === selectedClipId) ?? null
  const run = (
    operation: Parameters<ReturnType<typeof useProjectStore.getState>['runPrecompTimelineOp']>[1],
    coalesceKey?: string,
  ) => {
    const result = useProjectStore
      .getState()
      .runPrecompTimelineOp(precompId, operation, coalesceKey ? { coalesceKey } : undefined)
    setMessage(result.changed ? null : result.warning ?? result.label)
    return result
  }

  const addNestedText = () => {
    const result = run((timeline) =>
      addSubtitleClip(timeline, { startFrame: frameOf(0, timeline.canvas.frameRate) }),
    )
    if (result.createdClipIds && result.createdClipIds.length > 0) {
      setSelectedClipId(result.createdClipIds[0] ?? null)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={modalRef}
        className="modal precomp-editor-modal"
        data-precomp-editor
        data-precomp-id={precompId}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="speech-workbench-head">
          <h3>复合片段内部编辑 · {precomp?.name ?? '预合成缺失'}</h3>
          <button type="button" data-precomp-editor-close title="关闭复合片段编辑器" onClick={onClose}>
            ×
          </button>
        </div>
        {!precomp ? (
          <div className="speech-workbench-warning" data-precomp-missing>
            引用的预合成不存在或已被移除；主时间线将安全跳过该复合片段渲染。
          </div>
        ) : (
          <>
            <div className="speech-workbench-grid">
              <label className="pref-check">
                <span>预合成名称</span>
                <input
                  type="text"
                  data-precomp-name
                  value={nameDraft}
                  title="重命名预合成（主时间线复合片段名称不同步，可单独重命名）"
                  onChange={(event) => setNameDraft(event.target.value)}
                  onBlur={() => {
                    if (nameDraft.trim() && nameDraft.trim() !== precomp.name) {
                      useProjectStore.getState().renamePrecomp(precompId, nameDraft)
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                />
              </label>
              <div className="speech-workbench-actions">
                <button
                  type="button"
                  data-precomp-add-text
                  title="在预合成内部 0s 处添加一个文本/字幕片段（自动新建字幕轨）"
                  onClick={addNestedText}
                >
                  + 内部文本
                </button>
              </div>
            </div>
            {message ? (
              <div className="pref-hint" data-precomp-message role="status">
                {message}
              </div>
            ) : null}
            <div className="precomp-editor-layout">
              <div data-precomp-clips>
                <div className="grading-subhead">
                  内部片段（{precomp.clips.length}）· 画布 {precomp.canvas.width}×
                  {precomp.canvas.height} @ {precomp.canvas.frameRate}fps
                </div>
                {precomp.clips.length === 0 ? (
                  <div className="pref-hint">预合成当前没有片段，可添加内部文本或返回时间线重新打包。</div>
                ) : (
                  precomp.clips.map((clip) => {
                    const track = precomp.tracks.find((item) => item.id === clip.trackId)
                    const selected = clip.id === selectedClipId
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        className={`precomp-clip-row${selected ? ' selected' : ''}`}
                        data-precomp-clip
                        data-precomp-clip-id={clip.id}
                        data-clip-kind={clip.kind}
                        title={`选择内部片段 ${clip.name}`}
                        onClick={() => setSelectedClipId(clip.id)}
                      >
                        <span>{clip.name}</span>
                        <span className="pref-hint">
                          {clip.startTime.toFixed(2)}s–{(clip.startTime + clip.duration).toFixed(2)}s ·{' '}
                          {clip.kind === 'text'
                            ? '文本'
                            : clip.kind === 'adjustment'
                              ? '调整层'
                              : clip.kind === 'compound'
                                ? '复合片段'
                                : clip.kind === 'image'
                                  ? '图片'
                                  : '视频'}
                          {track ? ` · ${track.name}` : ''}
                        </span>
                      </button>
                    )
                  })
                )}
              </div>
              <div data-precomp-inspector>
                <div className="grading-subhead">内部片段参数</div>
                {!selectedClip ? (
                  <div className="pref-hint">选择左侧内部片段后可编辑文本、缩放/不透明度或删除。</div>
                ) : (
                  <div className="precomp-clip-fields">
                    <div className="pref-hint">
                      {selectedClip.name} · kind={selectedClip.kind}
                    </div>
                    {selectedClip.kind === 'text' ? (
                      <label className="pref-check">
                        <span>文本内容</span>
                        <textarea
                          rows={3}
                          data-precomp-text-content
                          defaultValue={selectedClip.text?.content ?? ''}
                          onBlur={(event) => {
                            const value = event.target.value
                            if (value !== (selectedClip.text?.content ?? '')) {
                              run((timeline) => setTextClipContent(timeline, selectedClip.id, value), `precomp-text:${selectedClip.id}`)
                            }
                          }}
                        />
                      </label>
                    ) : null}
                    {selectedClip.kind !== 'adjustment' && selectedClip.kind !== 'text' ? (
                      <>
                        <label className="pref-check">
                          <span>缩放 {selectedClip.transform.scale.toFixed(2)}</span>
                          <input
                            type="range"
                            data-precomp-scale
                            title="内部片段缩放（单事务可撤销）"
                            min={0.1}
                            max={3}
                            step={0.05}
                            value={selectedClip.transform.scale}
                            onChange={(event) =>
                              run(
                                (timeline) =>
                                  setVisualClipTransform(timeline, selectedClip.id, {
                                    scale: Number(event.target.value),
                                  }),
                                `precomp-scale:${selectedClip.id}`,
                              )
                            }
                          />
                        </label>
                        <label className="pref-check">
                          <span>不透明度 {Math.round(selectedClip.transform.opacity * 100)}%</span>
                          <input
                            type="range"
                            data-precomp-opacity
                            title="内部片段不透明度（单事务可撤销）"
                            min={0}
                            max={1}
                            step={0.01}
                            value={selectedClip.transform.opacity}
                            onChange={(event) =>
                              run(
                                (timeline) =>
                                  setVisualClipTransform(timeline, selectedClip.id, {
                                    opacity: Number(event.target.value),
                                  }),
                                `precomp-opacity:${selectedClip.id}`,
                              )
                            }
                          />
                        </label>
                      </>
                    ) : null}
                    <button
                      type="button"
                      data-precomp-delete-clip
                      title="从预合成内部删除该片段（单事务可撤销）"
                      onClick={() => {
                        const result = run((timeline) => deleteVisualClips(timeline, [selectedClip.id]))
                        if (result.changed) setSelectedClipId(null)
                      }}
                    >
                      删除内部片段
                    </button>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
