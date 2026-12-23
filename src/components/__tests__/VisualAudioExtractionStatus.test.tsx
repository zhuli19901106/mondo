import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { VisualAudioExtractionStatusView } from '../video/VisualAudioExtractionStatus'

describe('R2-A VisualAudioExtractionStatusView', () => {
  it('renders progress, percentage and cancel control while extracting', () => {
    const html = renderToStaticMarkup(
      <VisualAudioExtractionStatusView
        busy
        cancelling={false}
        statusText="正在解码音频…"
        progress={55}
        message={null}
        messageKind={null}
        onCancel={vi.fn()}
      />,
    )
    expect(html).toContain('data-video-extract-progress')
    expect(html).toContain('data-video-extract-status')
    expect(html).toContain('正在解码音频…')
    expect(html).toContain('data-video-extract-progress-fill')
    expect(html).toContain('width:55%')
    expect(html).toContain('data-video-extract-cancel')
    expect(html).toContain('取消提取')
    expect(html).toContain('aria-valuenow="55"')
    expect(html).toContain('55%')
  })

  it('disables cancel while cancelling and renders result message with kind after completion', () => {
    const cancelingHtml = renderToStaticMarkup(
      <VisualAudioExtractionStatusView
        busy
        cancelling
        statusText="正在取消提取音频…"
        progress={40}
        message={null}
        messageKind={null}
        onCancel={vi.fn()}
      />,
    )
    expect(cancelingHtml).toContain('disabled')
    expect(cancelingHtml).toContain('取消中…')

    const html = renderToStaticMarkup(
      <VisualAudioExtractionStatusView
        busy={false}
        cancelling={false}
        statusText="提取完成"
        progress={100}
        message="已复制音频片段；原视频声音保留（导出时可能双声）"
        messageKind="warning"
        onCancel={vi.fn()}
      />,
    )
    expect(html).toContain('data-video-extract-shared-message')
    expect(html).toContain('data-video-extract-message-kind="warning"')
    expect(html).toContain('kind-warning')
    expect(html).not.toContain('data-video-extract-progress')
  })

  it('renders nothing when idle without a message', () => {
    expect(
      renderToStaticMarkup(
        <VisualAudioExtractionStatusView
          busy={false}
          cancelling={false}
          statusText=""
          progress={0}
          message={null}
          messageKind={null}
          onCancel={vi.fn()}
        />,
      ),
    ).toBe('')
  })
})
