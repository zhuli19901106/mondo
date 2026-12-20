import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createMidiNote } from '../../../audio/Clip'
import { scoreFromMidiNotes } from '../../../score/midiAdapter'
import { buildScoreLayout } from '../../../score/layout'
import { StaffView } from '../StaffView'
import { JianpuView } from '../JianpuView'

function layoutFor(view: 'staff' | 'jianpu') {
  const score = scoreFromMidiNotes(
    [
      { ...createMidiNote(60, 0, 0.5), confidence: 0.5 },
      createMidiNote(66, 0.5, 0.5),
    ],
    {
      tempo: 120,
      timeSignature: '4/4',
      grid: 'off',
      ppq: 960,
      clef: 'treble',
      key: { root: 'C', mode: 'major' },
      partName: 'Lead',
    },
  )
  return buildScoreLayout(score, { view, barsPerRow: 2, minDurationTicks: 3840 })
}

describe('score SVG views', () => {
  it('renders staff SVG with note ids, low-confidence class, accidental and cursor', () => {
    const layout = layoutFor('staff')
    const html = renderToStaticMarkup(
      <StaffView layout={layout} cursorTick={0} loopBarIndexes={new Set([0])} onSeekTick={() => {}} />,
    )
    expect(html).toContain('data-score-view="staff"')
    expect(html).toContain('data-note-id="')
    expect(html).toContain('score-note-head low')
    expect(html).toContain('score-loop-bar')
    expect(html).toContain('score-playhead')
    expect(html).toContain('score-accidental')
    expect(html).toContain('♯')
  })

  it('renders jianpu SVG with degree digits and cursor', () => {
    const layout = layoutFor('jianpu')
    const html = renderToStaticMarkup(
      <JianpuView layout={layout} cursorTick={960} onSeekTick={() => {}} />,
    )
    expect(html).toContain('data-score-view="jianpu"')
    expect(html).toContain('score-jianpu-digit low')
    expect(html).toContain('data-degree="1"')
    expect(html).toContain('data-degree="4"')
    expect(html).toContain('score-playhead')
  })
})
