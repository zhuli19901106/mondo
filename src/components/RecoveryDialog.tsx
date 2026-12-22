import { useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

// R1-C：启动恢复快照提示（恢复/丢弃）。
export function RecoveryDialog() {
  const info = useProjectStore((state) => state.recoveryInfo)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const modalRef = useRef<HTMLDivElement>(null)
  const open = Boolean(info)

  const restore = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    const ok = await useProjectStore.getState().restoreRecoverySnapshot()
    setBusy(false)
    if (!ok) setError('恢复失败：恢复快照不存在或已损坏')
  }

  const discard = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await useProjectStore.getState().discardRecoverySnapshot()
    } finally {
      setBusy(false)
    }
  }

  useEscapeKey(open, () => {
    if (!busy) void discard()
  })
  useModalFocus(open, modalRef)

  if (!info) return null

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!busy) void discard()
      }}
    >
      <div
        className="modal recovery-dialog"
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="恢复未保存工程"
        data-recovery-dialog
        onClick={(e) => e.stopPropagation()}
      >
        <h3>发现未正常退出的工程</h3>
        <p className="pref-hint">
          上次会话离开时存在未保存的工程恢复快照：<strong data-recovery-name>{info.name}</strong>
        </p>
        <p className="pref-hint">
          保存时间：<span data-recovery-saved-at>{info.savedAt || '未知'}</span>
          {info.sourceDir ? ` · 来源：${info.sourceDir}` : ' · 未保存到磁盘的工程'}
        </p>
        <p className="pref-hint">
          恢复会将快照作为未保存工程载入当前窗口（不覆盖磁盘上的已保存版本）；丢弃会删除该恢复快照。
        </p>
        {error && (
          <p className="modal-error" role="alert" data-recovery-error>
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button data-recovery-discard disabled={busy} onClick={() => void discard()}>
            丢弃快照
          </button>
          <button
            className="primary"
            data-recovery-restore
            disabled={busy}
            onClick={() => void restore()}
          >
            {busy ? '恢复中…' : '恢复工程'}
          </button>
        </div>
      </div>
    </div>
  )
}
