import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { NotificationHostView } from '../NotificationHost'
import type { AppNotification } from '../../state/notificationStore'

const base = {
  createdAt: 1,
  timeoutMs: 0,
}

describe('NotificationHost (SSR smoke)', () => {
  it('renders empty state as nothing and queued notifications with kind/role/close', () => {
    expect(renderToStaticMarkup(<NotificationHostView notifications={[]} dismiss={() => {}} />)).toBe(
      '',
    )

    const notifications: AppNotification[] = [
      { ...base, id: 'n1', kind: 'warning', message: '当前工程为空', detail: '不可导出' },
      { ...base, id: 'n2', kind: 'error', message: '导出失败' },
    ]
    const html = renderToStaticMarkup(
      <NotificationHostView notifications={notifications} dismiss={() => {}} />,
    )
    expect(html).toContain('data-notification-host')
    expect(html).toContain('data-notification-kind="warning"')
    expect(html).toContain('role="status"')
    expect(html).toContain('当前工程为空')
    expect(html).toContain('不可导出')
    expect(html).toContain('data-notification-kind="error"')
    expect(html).toContain('role="alert"')
    expect(html).toContain('导出失败')
    expect(html).toContain('aria-label="关闭通知"')
  })
})
