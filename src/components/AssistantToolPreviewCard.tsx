// R0-Q AI 写工具预览卡：展示试运行 diff，等待用户接受（执行并单事务提交）或拒绝（不改工程）。
import type { PendingToolPreview } from '../state/assistantStore'
import { formatProjectDiffSummary } from '../state/transactionDiff'

export function AssistantToolPreviewCard({
  preview,
  onAccept,
  onReject,
}: {
  preview: PendingToolPreview
  onAccept: () => void
  onReject: () => void
}) {
  return (
    <div
      className="assistant-tool-preview"
      data-tool-preview
      data-preview-tool={preview.toolName}
      role="group"
      aria-label="AI 工具写操作预览"
    >
      <div className="assistant-tool-preview-head">
        <span className="assistant-tool-badge">预览</span>
        <strong className="assistant-tool-name">{preview.toolName}</strong>
        <span className="assistant-tool-preview-badge">尚未写入工程</span>
      </div>
      <div className="assistant-tool-preview-desc">{preview.description}</div>
      <div className="assistant-tool-preview-diff" data-preview-diff>
        {formatProjectDiffSummary(preview.diff)}
      </div>
      <div className="assistant-tool-preview-actions">
        <button type="button" data-preview-reject onClick={onReject}>
          拒绝
        </button>
        <button type="button" className="primary" data-preview-accept onClick={onAccept}>
          接受并执行
        </button>
      </div>
      <div className="assistant-tool-preview-hint">
        接受后作为单次可撤销事务执行并记录 agent 来源；拒绝不会修改工程。
      </div>
    </div>
  )
}
