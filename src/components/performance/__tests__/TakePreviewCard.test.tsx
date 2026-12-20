import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PerformanceEvent, PerformanceTake } from '../../../performance/events'
import { PERFORMANCE_PRESETS, previewTrackForPreset } from '../../../performance/presets'
import { TakePreviewCard } from '../TakePreviewCard'

function makeTake(events: PerformanceEvent[]): PerformanceTake {
  return {
    id: 'take_card',
    targetTrackId: '',
    preset: PERFORMANCE_PRESETS[0]!,
    events,
    tempo: 120,
    timeSig: '4/4',
    startTime: 0,
    createdAtSec: 100,
    durationSec: 1,
  }
}

const events: PerformanceEvent[] = [
  {
    id: 'e1',
    tSec: 0,
    source: 'keyboard',
    kind: 'noteOn',
    pitch: 60,
    velocity: 96,
    pointerId: 'kb:A',
  },
  {
    id: 'e2',
    tSec: 0.5,
    source: 'keyboard',
    kind: 'noteOff',
    pitch: 60,
    pointerId: 'kb:A',
  },
]

describe('TakePreviewCard (SSR smoke)', () => {
  it('renders stats, quantization controls and accept/reject/retake/seed actions', () => {
    const take = makeTake(events)
    const html = renderToStaticMarkup(
      <TakePreviewCard
        take={take}
        targetLabel="新建 MIDI 轨 · 正弦波"
        previewTrack={previewTrackForPreset(take.preset)}
        onAccept={() => {}}
        onReject={() => {}}
        onRetake={() => {}}
        onSaveSeed={() => {}}
      />,
    )
    expect(html).toContain('data-take-card')
    expect(html).toContain('Take 预览')
    expect(html).toContain('尚未写入工程')
    expect(html).toContain('新建 MIDI 轨 · 正弦波')
    expect(html).toContain('data-take-quantize')
    expect(html).toContain('data-take-strength')
    expect(html).toContain('试听原始')
    expect(html).toContain('试听量化')
    expect(html).toContain('data-take-accept')
    expect(html).toContain('接受写入（1 音）')
    expect(html).toContain('data-take-retake')
    expect(html).toContain('重录')
    expect(html).toContain('data-take-reject')
    expect(html).toContain('拒绝 / 丢弃')
    expect(html).toContain('data-take-save-seed')
    expect(html).toContain('存为 Seed')
  })

  it('renders loop overdub metadata and per-pass layer chips', () => {
    const overdubTake: PerformanceTake = {
      ...makeTake([
        ...events,
        {
          id: 'e3',
          tSec: 1.1,
          source: 'keyboard',
          kind: 'noteOn',
          pitch: 64,
          velocity: 90,
          pointerId: 'kb:S',
        },
        {
          id: 'e4',
          tSec: 1.4,
          source: 'keyboard',
          kind: 'noteOff',
          pitch: 64,
          pointerId: 'kb:S',
        },
      ]),
      durationSec: 1.5,
      loopOverdub: { loopLengthSec: 1, passCount: 2 },
    }
    const html = renderToStaticMarkup(
      <TakePreviewCard
        take={overdubTake}
        targetLabel="新建 MIDI 轨 · 三角波"
        previewTrack={previewTrackForPreset(overdubTake.preset)}
        onAccept={() => {}}
        onReject={() => {}}
        onRetake={() => {}}
        onSaveSeed={() => {}}
      />,
    )
    expect(html).toContain('data-take-overdub="true"')
    expect(html).toContain('data-take-overdub-passes="2"')
    expect(html).toContain('data-take-overdub-length="1"')
    expect(html).toContain('data-take-overdub-meta')
    expect(html).toContain('循环叠录 · 2 遍 · 循环长度 1.00s')
    expect(html).toContain('data-take-layers')
    expect((html.match(/data-pass="/g) ?? []).length).toBe(2)
    expect(html).toContain('第 1 遍')
    expect(html).toContain('第 2 遍')
    expect(html).toContain('data-pass="0"')
    expect(html).toContain('data-pass="1"')
    expect(html).toContain('data-take-note-count="true">2<')
    expect(html).toContain('接受写入（2 音）')
  })

  it('renders optional park button when onPark is provided', () => {
    const take = makeTake(events)
    const withoutPark = renderToStaticMarkup(
      <TakePreviewCard
        take={take}
        targetLabel="Lead · 三角波"
        previewTrack={previewTrackForPreset(take.preset)}
        onAccept={() => {}}
        onReject={() => {}}
        onRetake={() => {}}
        onSaveSeed={() => {}}
      />,
    )
    expect(withoutPark).not.toContain('data-take-park')
    const withPark = renderToStaticMarkup(
      <TakePreviewCard
        take={take}
        targetLabel="Lead · 三角波"
        previewTrack={previewTrackForPreset(take.preset)}
        onAccept={() => {}}
        onReject={() => {}}
        onRetake={() => {}}
        onSaveSeed={() => {}}
        onPark={() => {}}
      />,
    )
    expect(withPark).toContain('data-take-park')
    expect(withPark).toContain('保留待选')
  })

  it('renders punch range metadata and replace accept label', () => {
    const punchTake: PerformanceTake = {
      ...makeTake(events),
      startTime: 1,
      punchRange: { startTime: 1, endTime: 2 },
    }
    const html = renderToStaticMarkup(
      <TakePreviewCard
        take={punchTake}
        targetLabel="Lead · 三角波"
        previewTrack={previewTrackForPreset(punchTake.preset)}
        onAccept={() => {}}
        onReject={() => {}}
        onRetake={() => {}}
        onSaveSeed={() => {}}
      />,
    )
    expect(html).toContain('data-take-punch="true"')
    expect(html).toContain('data-take-punch-start="1"')
    expect(html).toContain('data-take-punch-end="2"')
    expect(html).toContain('data-take-punch-meta')
    expect(html).toContain('区间替换（Punch）')
    expect(html).toContain('1.00s–2.00s')
    expect(html).toContain('区间外保留')
    expect(html).toContain('Punch 预览')
    expect(html).toContain('接受并替换区间（1 音）')
  })

  it('shows warnings and disables accept/audition for an empty take', () => {
    const take = makeTake([])
    const html = renderToStaticMarkup(
      <TakePreviewCard
        take={take}
        targetLabel="Lead · 正弦波"
        previewTrack={previewTrackForPreset(take.preset)}
        onAccept={() => {}}
        onReject={() => {}}
        onRetake={() => {}}
        onSaveSeed={() => {}}
      />,
    )
    expect(html).toContain('data-take-warnings')
    expect(html).toContain('Take 中没有演奏事件')
    expect(html).toContain('接受写入（0 音）')
    // 空 Take 的接受/试听/Seed 按钮应带 disabled
    expect(html).toMatch(/disabled[^>]*data-take-accept|data-take-accept[^>]*disabled/)
    expect(html).toMatch(/disabled[^>]*data-take-audition="original"|data-take-audition="original"[^>]*disabled/)
  })
})
