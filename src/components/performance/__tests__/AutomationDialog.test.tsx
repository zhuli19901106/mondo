import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createTrack } from '../../../audio/Clip'
import type { PerformanceAutomationTake } from '../../../performance/automationRecorder'
import { PERFORMANCE_PRESETS } from '../../../performance/presets'
import { AutomationDialog } from '../AutomationDialog'

const track = createTrack(0, 'midi', 'Lead')
const draft: PerformanceAutomationTake = {
  id: 'auto_1',
  targetTrackId: track.id,
  preset: PERFORMANCE_PRESETS[0]!,
  startTime: 1,
  durationSec: 2,
  tempo: 120,
  timeSig: '4/4',
  lanes: [
    {
      parameter: 'volume',
      points: [
        { timeSec: 1.1, value: 100 / 127 },
        { timeSec: 2.5, value: 0.5 },
      ],
    },
    {
      parameter: 'pan',
      points: [{ timeSec: 1.5, value: 0.5 }],
    },
  ],
  pointCount: 3,
  eventCount: 4,
  ignoredCount: 2,
  createdAtSec: 100,
}

const noopProps = {
  targetTrack: track,
  targetLabel: 'Lead',
  onAccept: () => true,
  onClose: () => {},
}

describe('AutomationDialog (SSR smoke)', () => {
  it('renders lanes, editable point rows, ignored notice and preview/accept buttons', () => {
    const html = renderToStaticMarkup(<AutomationDialog draft={draft} {...noopProps} />)
    expect(html).toContain('data-testid="automation-dialog"')
    expect(html).toContain('自动化草稿（CC7 音量 / CC10 声像）')
    expect(html).toContain('data-auto-summary')
    expect(html).toContain('有效点 3/3')
    expect(html).toContain('忽略 2')
    expect(html).toContain('data-auto-ignored-notice')
    expect(html).toContain('CC1 调制/其他 CC/弯音/触后')
    expect(html).toContain('data-auto-tools')
    expect(html).toContain('data-auto-quantize-grid')
    expect(html).toContain('data-auto-quantize')
    expect(html).toContain('量化到网格')
    expect(html).toContain('data-auto-smooth-strength')
    expect(html).toContain('data-auto-smooth')
    expect(html).toContain('平滑一次')
    expect(html).toContain('data-auto-undo')
    expect(html).toContain('data-auto-redo')
    expect(html).toContain('撤销草稿')
    expect(html).toMatch(/disabled[^>]*data-auto-undo|data-auto-undo[^>]*disabled/)
    expect(html).toMatch(/disabled[^>]*data-auto-redo|data-auto-redo[^>]*disabled/)
    expect(html).toContain('data-auto-edit-notice')
    expect(html).toContain('点击曲线添加点')
    expect(html).toContain('data-auto-lanes')
    expect(html).toContain('data-auto-lane')
    expect(html).toContain('data-param="volume"')
    expect(html).toContain('data-param="pan"')
    expect(html).toContain('音量（CC7）')
    expect(html).toContain('声像（CC10）')
    expect((html.match(/data-auto-point-row/g) ?? []).length).toBe(3)
    expect((html.match(/data-auto-curve(?=[\s=>])/g) ?? []).length).toBe(2)
    expect((html.match(/data-auto-curve-point(?=[\s=>])/g) ?? []).length).toBe(3)
    expect((html.match(/data-auto-curve-line/g) ?? []).length).toBe(2)
    expect(html).toContain('data-auto-add-point')
    expect(html).toContain('data-auto-point-value')
    expect(html).toContain('value="100"')
    expect(html).toContain('value="64"')
    expect(html).toContain('data-auto-lane-enabled')
    expect(html).toContain('data-auto-audition')
    expect(html).toContain('试听预览')
    expect(html).toContain('data-auto-accept')
    expect(html).toContain('接受写入轨自动化（3 点）')
    expect(html).toContain('data-auto-close')
    expect(html).toContain('放弃 / 关闭')
  })

  it('renders empty warning and disables preview/accept when no points exist', () => {
    const html = renderToStaticMarkup(
      <AutomationDialog
        draft={{ ...draft, lanes: [], pointCount: 0, eventCount: 0, ignoredCount: 0 }}
        {...noopProps}
      />,
    )
    expect(html).toContain('data-auto-empty')
    expect(html).toContain('没有记录到可用')
    expect(html).not.toContain('data-auto-curve')
    expect(html).toMatch(/disabled[^>]*data-auto-quantize|data-auto-quantize[^>]*disabled/)
    expect(html).toMatch(/disabled[^>]*data-auto-smooth|data-auto-smooth[^>]*disabled/)
    expect(html).toMatch(/disabled[^>]*data-auto-audition|data-auto-audition[^>]*disabled/)
    expect(html).toMatch(/disabled[^>]*data-auto-accept|data-auto-accept[^>]*disabled/)
  })

  it('renders track automation mode with empty volume/pan curves ready for manual editing', () => {
    const html = renderToStaticMarkup(
      <AutomationDialog
        mode="track"
        draft={{
          ...draft,
          lanes: [
            { parameter: 'volume', points: [] },
            { parameter: 'pan', points: [] },
          ],
          startTime: 0,
          durationSec: 4,
          pointCount: 0,
          eventCount: 0,
          ignoredCount: 0,
        }}
        {...noopProps}
      />,
    )
    expect(html).toContain('轨道自动化（CC7 音量 / CC10 声像）')
    expect(html).toContain('Lead · 区间 0.00–4.00s')
    expect(html).toContain('区间 0.00–4.00s')
    expect(html).toContain('原有 0')
    expect(html).not.toContain('data-auto-empty')
    expect(html).toContain('data-auto-lanes')
    expect((html.match(/data-auto-lane(?=[\s=>])/g) ?? []).length).toBe(2)
    expect((html.match(/data-auto-curve(?=[\s=>])/g) ?? []).length).toBe(2)
    expect(html).toContain('data-point-count="0"')
    expect(html).toContain('该参数已无自动化点')
    expect(html).toContain('直接编辑轨道音量/声像自动化（含音频轨与 MIDI 轨）')
    expect(html).toMatch(/disabled[^>]*data-auto-quantize|data-auto-quantize[^>]*disabled/)
    expect(html).toMatch(/disabled[^>]*data-auto-smooth|data-auto-smooth[^>]*disabled/)
    expect(html).toMatch(/disabled[^>]*data-auto-accept|data-auto-accept[^>]*disabled/)
  })

  it('shows clear-track action and draft undo/redo controls for existing track automation', () => {
    const html = renderToStaticMarkup(
      <AutomationDialog
        mode="track"
        draft={{
          ...draft,
          lanes: [
            { parameter: 'volume', points: [{ timeSec: 1, value: 0.5 }] },
            { parameter: 'pan', points: [] },
          ],
          pointCount: 1,
          eventCount: 1,
          ignoredCount: 0,
        }}
        targetTrack={track}
        targetLabel="Lead"
        onAccept={() => true}
        onClear={() => true}
        onClose={() => {}}
      />,
    )
    expect(html).toContain('data-auto-clear-track')
    expect(html).toContain('清除轨自动化（原有 1 点，可撤销）')
    expect(html).toContain('data-auto-undo')
    expect(html).toContain('data-auto-redo')
    expect(html).toMatch(/disabled[^>]*data-auto-undo|data-auto-undo[^>]*disabled/)
    expect(html).toMatch(/disabled[^>]*data-auto-redo|data-auto-redo[^>]*disabled/)
    expect(html).toContain('有效点 1 · 原有 1')
  })
})
