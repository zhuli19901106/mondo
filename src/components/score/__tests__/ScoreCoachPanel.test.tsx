import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createMidiNote } from '../../../audio/Clip'
import { scoreFromMidiNotes } from '../../../score/midiAdapter'
import { buildScoreCoachReport } from '../../../score/coach'
import { ScoreCoachPanel } from '../ScoreCoachPanel'

function makeReport() {
  // 宽音域 + G 大调倾向 + 两小节，确保拼写/声部/练习建议都有机会生成
  const notes = [
    createMidiNote(36, 0, 0.5, 90),
    createMidiNote(72, 0.5, 0.25, 90),
    createMidiNote(43, 0.75, 0.25, 90),
    createMidiNote(74, 1, 0.25, 90),
    createMidiNote(48, 1.25, 0.25, 90),
    createMidiNote(78, 1.5, 0.5, 90),
    createMidiNote(67, 2, 0.5, 90),
    createMidiNote(71, 2.5, 0.25, 90),
    createMidiNote(69, 2.75, 0.25, 90),
    createMidiNote(72, 3, 0.5, 90),
    createMidiNote(74, 3.5, 0.25, 90),
    createMidiNote(79, 3.75, 0.25, 90),
  ]
  const score = scoreFromMidiNotes(notes, {
    tempo: 100,
    timeSignature: '4/4',
    key: { root: 'C', mode: 'major' },
    grid: 'off',
    ppq: 960,
    clef: 'treble',
    partName: 'Coach Panel Test',
  })
  return buildScoreCoachReport(score)
}

describe('ScoreCoachPanel (SSR smoke)', () => {
  it('renders difficulty, metric summary, suggestion cards and proposal actions', () => {
    const report = makeReport()
    const first = report.suggestions[0]!
    const practice = report.suggestions.find((s) => s.kind === 'practice')
    const html = renderToStaticMarkup(
      <ScoreCoachPanel
        report={report}
        acceptedIds={[first.id]}
        previewedId={practice?.id ?? null}
        notice="已应用视图建议"
        onPreview={() => {}}
        onAccept={() => {}}
        onReject={() => {}}
        onReset={() => {}}
        onClose={() => {}}
      />,
    )
    expect(html).toContain('data-score-coach-panel')
    expect(html).toContain('data-coach-difficulty')
    expect(html).toContain('data-level=')
    expect(html).toContain('data-coach-difficulty-summary')
    expect(html).toContain('data-coach-metrics')
    expect(html).toContain('data-score-coach-suggestion')
    expect(html).toContain('data-coach-preview')
    expect(html).toContain('data-coach-accept')
    expect(html).toContain('data-coach-reject')
    expect(html).toContain('已应用')
    expect(html).toContain('data-score-coach-notice')
    expect(html).toContain('已应用视图建议')
    expect(html).toContain('data-score-coach-reset')
    expect(html).toContain('data-score-coach-close')
    expect(html).toContain('提案式：预览 / 接受 / 拒绝；不自动改工程')
    expect(html).toContain('置信 ')
    expect(html).toContain('data-id="' + first.id + '"')
    expect(html).toContain('data-state="accepted"')
    if (practice) {
      expect(html).toContain('data-coach-range')
      expect(html).toContain('建议慢练')
    }
  })

  it('renders preview state, warnings and empty state without accepted rows', () => {
    const report = makeReport()
    const preview = report.suggestions[0]!
    const html = renderToStaticMarkup(
      <ScoreCoachPanel
        report={{
          ...report,
          warnings: ['当前片段较简单，未生成额外建议。'],
          suggestions: [preview],
        }}
        acceptedIds={[]}
        previewedId={preview.id}
        notice={null}
        onPreview={() => {}}
        onAccept={() => {}}
        onReject={() => {}}
        onReset={() => {}}
        onClose={() => {}}
      />,
    )
    expect(html).toContain('data-state="preview"')
    expect(html).toContain('取消预览')
    expect(html).toContain('data-coach-warnings')
    expect(html).toContain('当前片段较简单')
    expect(html).not.toContain('data-score-coach-reset')
    expect(html).not.toContain('data-score-coach-notice')

    const emptyHtml = renderToStaticMarkup(
      <ScoreCoachPanel
        report={{ ...report, suggestions: [] }}
        acceptedIds={[]}
        previewedId={null}
        notice={null}
        onPreview={() => {}}
        onAccept={() => {}}
        onReject={() => {}}
        onReset={() => {}}
        onClose={() => {}}
      />,
    )
    expect(emptyHtml).toContain('data-coach-empty')
  })
})
