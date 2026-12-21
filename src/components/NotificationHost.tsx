// R0-G 通知 Toast 容器：渲染 notificationStore 队列，不阻塞主界面交互。
import {
  useNotificationStore,
  type AppNotification,
  type NotificationKind,
} from '../state/notificationStore'

const ICONS: Record<NotificationKind, string> = {
  info: 'i',
  success: '✓',
  warning: '!',
  error: '×',
}

const KIND_LABELS: Record<NotificationKind, string> = {
  info: '提示',
  success: '成功',
  warning: '注意',
  error: '错误',
}

export function NotificationHostView({
  notifications,
  dismiss,
}: {
  notifications: AppNotification[]
  dismiss: (id: string) => void
}) {
  if (notifications.length === 0) return null

  return (
    <div
      className="notification-host"
      data-notification-host
      aria-live="polite"
      aria-label="通知"
    >
      {notifications.map((notification) => (
        <div
          key={notification.id}
          className={`notification-toast kind-${notification.kind}`}
          role={notification.kind === 'error' ? 'alert' : 'status'}
          data-notification-id={notification.id}
          data-notification-kind={notification.kind}
          title={KIND_LABELS[notification.kind]}
        >
          <span className="notification-icon" aria-hidden="true">
            {ICONS[notification.kind]}
          </span>
          <div className="notification-body">
            <div className="notification-message">{notification.message}</div>
            {notification.detail && (
              <div className="notification-detail">{notification.detail}</div>
            )}
          </div>
          <button
            type="button"
            className="notification-close"
            onClick={() => dismiss(notification.id)}
            title="关闭通知"
            aria-label="关闭通知"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}

export function NotificationHost() {
  const notifications = useNotificationStore((state) => state.notifications)
  const dismiss = useNotificationStore((state) => state.dismiss)
  return <NotificationHostView notifications={notifications} dismiss={dismiss} />
}
