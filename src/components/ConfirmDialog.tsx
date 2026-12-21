// R0-I 统一确认弹窗：替代 window.confirm，支持标题/正文/detail/危险操作样式、
// Esc/背景取消、初始焦点在取消按钮、Tab 焦点陷阱与关闭后焦点归还。
import { useRef } from 'react'
import { useConfirmStore, type ConfirmRequest } from '../state/confirmStore'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

export function ConfirmDialog({
  initialRequest = null,
}: {
  initialRequest?: ConfirmRequest | null
} = {}) {
  const storeRequest = useConfirmStore((state) => state.request)
  const resolve = useConfirmStore((state) => state.resolve)
  const request = storeRequest ?? initialRequest
  const open = request !== null
  const modalRef = useRef<HTMLDivElement>(null)

  useModalFocus(open, modalRef, '[data-confirm-cancel]')
  useEscapeKey(open, () => resolve(false))

  if (!request) return null
  const cancel = () => resolve(false)
  const confirm = () => resolve(true)

  return (
    <div className="modal-backdrop" onClick={cancel}>
      <div
        ref={modalRef}
        className="modal confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-message"
        data-testid="confirm-dialog"
        data-confirm-id={request.id}
        data-confirm-danger={request.danger ? 'true' : undefined}
        onClick={(event) => event.stopPropagation()}
      >
        <h3 id="confirm-dialog-title">{request.title ?? '确认操作'}</h3>
        <p id="confirm-dialog-message" className="confirm-message">
          {request.message}
        </p>
        {request.detail && <p className="confirm-detail">{request.detail}</p>}
        <div className="modal-actions">
          <button type="button" data-confirm-cancel onClick={cancel}>
            {request.cancelLabel ?? '取消'}
          </button>
          <button
            type="button"
            className={`primary${request.danger ? ' danger' : ''}`}
            data-confirm-ok
            onClick={confirm}
          >
            {request.confirmLabel ?? '确定'}
          </button>
        </div>
      </div>
    </div>
  )
}
