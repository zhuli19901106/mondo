import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ConfirmDialog } from '../ConfirmDialog'

describe('ConfirmDialog (SSR smoke)', () => {
  it('renders alertdialog with title/message/detail, cancel/confirm and danger state', () => {
    const html = renderToStaticMarkup(
      <ConfirmDialog
        initialRequest={{
          id: 'confirm_test',
          title: '新建工程',
          message: '当前工程有未保存的改动，确定新建吗？',
          detail: '未保存内容将丢失',
          confirmLabel: '新建',
          cancelLabel: '取消',
          danger: true,
        }}
      />,
    )
    expect(html).toContain('data-testid="confirm-dialog"')
    expect(html).toContain('role="alertdialog"')
    expect(html).toContain('aria-modal="true"')
    expect(html).toContain('data-confirm-danger="true"')
    expect(html).toContain('新建工程')
    expect(html).toContain('当前工程有未保存的改动，确定新建吗？')
    expect(html).toContain('未保存内容将丢失')
    expect(html).toContain('data-confirm-cancel')
    expect(html).toContain('取消')
    expect(html).toContain('data-confirm-ok')
    expect(html).toContain('新建')
  })

  it('renders nothing when there is no request', () => {
    expect(renderToStaticMarkup(<ConfirmDialog />)).toBe('')
  })
})
