import { useRef, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'
import { listVisualSequences } from '../../video/sequences'

export function SequenceManagerDialog({ onClose }: { onClose: () => void }) {
  const project = useProjectStore((s) => s.project)
  const [newName, setNewName] = useState('')
  const [renameId, setRenameId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const modalRef = useRef<HTMLDivElement | null>(null)
  useEscapeKey(true, onClose)
  useModalFocus(true, modalRef)
  const sequences = listVisualSequences(project)

  const create = (copyCurrent: boolean) => {
    const result = useProjectStore.getState().createVisualSequence({
      name: newName.trim() || undefined,
      copyCurrent,
    })
    if (!result.ok) setMessage(result.error ?? '新建序列失败')
    else {
      setMessage(copyCurrent ? '已复制当前序列为新序列并切换' : '已新建空白序列并切换')
      setNewName('')
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={modalRef}
        className="modal sequence-manager-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="多序列/多时间线管理"
        data-sequence-dialog
        onClick={(event) => event.stopPropagation()}
      >
        <div className="speech-workbench-head">
          <h3>多序列 / 多时间线管理（视觉 + 音频/MIDI）</h3>
          <button type="button" data-sequence-close title="关闭序列管理" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="pref-hint">
          每个序列拥有独立画布、视觉轨与视觉片段、音频/MIDI 轨与片段（可含复合片段与轨道效果/自动化）；工程媒体池共享。切换序列会重置选择与播放头，操作可撤销。
        </div>
        <div className="speech-workbench-grid">
          <label className="pref-check">
            <span>新序列名称</span>
            <input
              type="text"
              data-sequence-new-name
              placeholder={`序列 ${sequences.length + 1}`}
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
            />
          </label>
          <div className="speech-workbench-actions">
            <button
              type="button"
              data-sequence-create-blank
              title="创建空白视觉序列并切换（可撤销）"
              onClick={() => create(false)}
            >
              新建空白序列
            </button>
            <button
              type="button"
              data-sequence-create-copy
              title="复制当前序列内容（含画布/轨道/片段）为新序列并切换"
              onClick={() => create(true)}
            >
              复制当前为新序列
            </button>
          </div>
        </div>
        {message ? (
          <div className="pref-hint" data-sequence-message role="status">
            {message}
          </div>
        ) : null}
        <div className="sequence-list" data-sequence-list>
          {sequences.map((sequence) => (
            <div
              key={sequence.id}
              className={`sequence-row${sequence.active ? ' active' : ''}`}
              data-sequence-row
              data-sequence-id={sequence.id}
              data-sequence-active={sequence.active ? 'true' : 'false'}
            >
              {renameId === sequence.id ? (
                <input
                  type="text"
                  data-sequence-rename-input
                  value={renameDraft}
                  onChange={(event) => setRenameDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                  onBlur={() => {
                    const result = useProjectStore
                      .getState()
                      .renameVisualSequence(sequence.id, renameDraft)
                    if (!result.ok) setMessage(result.error ?? '重命名失败')
                    else setMessage('序列已重命名')
                    setRenameId(null)
                  }}
                />
              ) : (
                <strong>{sequence.name}</strong>
              )}
              <span className="pref-hint" data-sequence-counts>
                {sequence.active ? '当前序列' : '后台序列'} · 视觉 {sequence.trackCount} 轨/{' '}
                {sequence.clipCount} 片 · 音频 {sequence.audioTrackCount} 轨 ·{' '}
                {sequence.audioClipCount} 音片 / {sequence.midiClipCount} MIDI ·{' '}
                {sequence.durationSec.toFixed(2)}s
              </span>
              <div className="sequence-row-actions">
                {!sequence.active ? (
                  <button
                    type="button"
                    data-sequence-switch
                    title="切换到该序列"
                    onClick={() => {
                      const result = useProjectStore.getState().switchVisualSequence(sequence.id)
                      setMessage(result.ok ? `已切换到序列：${sequence.name}` : result.error ?? '切换失败')
                    }}
                  >
                    切换
                  </button>
                ) : null}
                <button
                  type="button"
                  data-sequence-rename
                  title="重命名序列"
                  onClick={() => {
                    setRenameId(sequence.id)
                    setRenameDraft(sequence.name)
                  }}
                >
                  重命名
                </button>
                <button
                  type="button"
                  data-sequence-duplicate
                  title="复制该序列为新的后台序列"
                  onClick={() => {
                    const result = useProjectStore
                      .getState()
                      .duplicateVisualSequence(sequence.id)
                    setMessage(result.ok ? '已复制序列' : result.error ?? '复制失败')
                  }}
                >
                  复制
                </button>
                {!sequence.active ? (
                  <button
                    type="button"
                    data-sequence-delete
                    title="删除该后台序列"
                    onClick={() => {
                      const result = useProjectStore.getState().deleteVisualSequence(sequence.id)
                      setMessage(result.ok ? '已删除序列' : result.error ?? '删除失败')
                    }}
                  >
                    删除
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
