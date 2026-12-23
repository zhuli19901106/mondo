import {
  useVisualAudioExtractionStore,
  type VisualAudioExtractionMessageKind,
} from '../../state/visualAudioExtractionStore'

function progressWidth(progress: number): string {
  return `${Math.max(0, Math.min(100, Math.round(progress)))}%`
}

export interface VisualAudioExtractionStatusViewProps {
  busy: boolean
  cancelling: boolean
  statusText: string
  progress: number
  message: string | null
  messageKind: VisualAudioExtractionMessageKind | null
  onCancel: () => void
}

export function VisualAudioExtractionStatusView({
  busy,
  cancelling,
  statusText,
  progress,
  message,
  messageKind,
  onCancel,
}: VisualAudioExtractionStatusViewProps) {
  if (!busy && !message) return null

  return (
    <div className="video-audio-extract-status" data-video-extract-status-panel>
      {busy ? (
        <div className="video-audio-extract-progress" data-video-extract-progress role="status">
          <span className="video-audio-extract-progress-label" data-video-extract-status>
            {statusText}
          </span>
          <div
            className="video-audio-extract-progress-track"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress)}
            aria-label="提取音频进度"
          >
            <div
              className="video-audio-extract-progress-fill"
              data-video-extract-progress-fill
              style={{ width: progressWidth(progress) }}
            />
          </div>
          <span className="video-audio-extract-progress-percent" data-video-extract-progress-percent>
            {Math.round(progress)}%
          </span>
          <button
            type="button"
            data-video-extract-cancel
            title="取消当前提取音频任务（保留原工程）"
            disabled={cancelling}
            onClick={onCancel}
          >
            {cancelling ? '取消中…' : '取消提取'}
          </button>
        </div>
      ) : null}
      {!busy && message ? (
        <div
          className={`video-audio-extract-message kind-${messageKind ?? 'info'}`}
          data-video-extract-shared-message
          data-video-extract-message-kind={messageKind ?? 'info'}
          role="status"
        >
          {message}
        </div>
      ) : null}
    </div>
  )
}

/** R2-A：视频内嵌音频提取的全局进度/取消与结果反馈（检查器、右键菜单、命令共用） */
export function VisualAudioExtractionStatus() {
  const busy = useVisualAudioExtractionStore((s) => s.busy)
  const cancelling = useVisualAudioExtractionStore((s) => s.cancelling)
  const statusText = useVisualAudioExtractionStore((s) => s.statusText)
  const progress = useVisualAudioExtractionStore((s) => s.progress)
  const message = useVisualAudioExtractionStore((s) => s.message)
  const messageKind = useVisualAudioExtractionStore((s) => s.messageKind)
  const cancel = useVisualAudioExtractionStore((s) => s.cancel)

  return (
    <VisualAudioExtractionStatusView
      busy={busy}
      cancelling={cancelling}
      statusText={statusText}
      progress={progress}
      message={message}
      messageKind={messageKind}
      onCancel={() => void cancel()}
    />
  )
}
