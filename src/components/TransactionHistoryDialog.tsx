// R0-F/P Provenance 审计视图：查看最近事务日志（跨会话保留最近 100 条；来源 manual/process/agent/system、
// 状态 accepted/rejected/stale、结构化 diff 摘要与参数）。只读，写入应用级 localStorage，不写入工程 schema。

import { useEffect, useRef, useState } from 'react'
import {
  transactionService,
  type TransactionRecord,
  type TransactionSource,
} from '../state/transactionService'
import { formatProjectDiffSummary } from '../state/transactionDiff'
import { commandBus } from '../commands/bus'
import { CMD } from '../commands/ids'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

export { formatProjectDiffSummary }

const SOURCE_LABELS: Record<TransactionSource, string> = {
  manual: '手动',
  process: '处理',
  agent: 'Agent',
  system: '系统',
}

const STATUS_LABELS: Record<TransactionRecord['status'], string> = {
  accepted: '已接受',
  rejected: '已拒绝',
  stale: '已过期',
}

export function TransactionHistoryDialog({ initialOpen = false }: { initialOpen?: boolean } = {}) {
  const [open, setOpen] = useState(initialOpen)
  const [, setTick] = useState(0)
  const modalRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onOpen = () => setOpen(true)
    window.addEventListener('mondo:openTransactionHistory', onOpen)
    return () => window.removeEventListener('mondo:openTransactionHistory', onOpen)
  }, [])

  useEffect(() => {
    if (!open) return
    return transactionService.subscribe(() => setTick((value) => value + 1))
  }, [open])

  useEscapeKey(open, () => setOpen(false))
  useModalFocus(open, modalRef)

  if (!open) return null

  const entries = [...transactionService.getLog()].reverse()
  const close = () => setOpen(false)

  return (
    <div className="modal-backdrop" onClick={close}>
      <div
        ref={modalRef}
        className="modal tx-history-modal"
        data-testid="transaction-history-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="tx-history-head">
          <div>
            <h3>操作记录</h3>
            <div className="riff-sub">
              最近事务与来源日志（应用级保存，不写入工程文件） · 共 {entries.length} 条
            </div>
          </div>
          <div className="tx-history-head-actions">
            <button
              type="button"
              className="mini-btn"
              data-tx-export
              disabled={entries.length === 0}
              onClick={() => {
                void commandBus.dispatch(CMD.EDIT_EXPORT_TRANSACTION_HISTORY, {
                  source: 'button',
                })
              }}
              title="把最近事务与来源日志导出为 JSON 文件"
            >
              导出 JSON…
            </button>
            <button type="button" className="mini-btn" onClick={close} title="关闭">
              ×
            </button>
          </div>
        </div>

        {entries.length === 0 ? (
          <div className="riff-empty" data-tx-empty>
            尚无事务记录。AI 工具、导入命令、工程设置等接受后会出现在这里。
          </div>
        ) : (
          <div className="tx-history-list">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className={`tx-history-row status-${entry.status}`}
                data-tx-entry
                data-tx-id={entry.id}
                data-status={entry.status}
                data-source={entry.source}
              >
                <div className="tx-history-row-head">
                  <span className={`tx-source-badge source-${entry.source}`}>
                    {SOURCE_LABELS[entry.source] ?? entry.source}
                  </span>
                  <strong className="tx-history-label">{entry.label}</strong>
                  <span className={`tx-status-badge status-${entry.status}`}>
                    {STATUS_LABELS[entry.status] ?? entry.status}
                  </span>
                  <span className="tx-history-time">
                    {new Date(entry.resolvedAt).toLocaleTimeString('zh-CN', { hour12: false })}
                  </span>
                </div>
                {entry.description && (
                  <div className="tx-history-desc">{entry.description}</div>
                )}
                <div className="tx-history-diff">{formatProjectDiffSummary(entry.diff)}</div>
                <details className="tx-history-details">
                  <summary>参数与标识</summary>
                  <pre>
                    {JSON.stringify({ id: entry.id, details: entry.details ?? null }, null, 2)}
                  </pre>
                </details>
              </div>
            ))}
          </div>
        )}

        <div className="modal-actions">
          <button type="button" onClick={close}>
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}
