import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createClip, createTrack } from '../../audio/Clip'
import { ChordAnalysisDialog } from '../ChordAnalysisDialog'

function testClip() {
  const track = createTrack(0, 'audio', '伴奏')
  return createClip(track.id, 'chords.wav', '/tmp/chords.wav', 4, 0)
}

describe('ChordAnalysisDialog (SSR smoke)', () => {
  it('renders manual chord analysis entry with range selector and analyze button', () => {
    const clip = testClip()
    const html = renderToStaticMarkup(
      <ChordAnalysisDialog
        clipId={clip.id}
        clipOverride={clip}
        range={{ start: 0.5, end: 2 }}
        onClose={() => {}}
      />,
    )
    expect(html).toContain('data-testid="chord-analysis-dialog"')
    expect(html).toContain('识别和弦')
    expect(html).toContain('data-chord-range')
    expect(html).toContain('当前选区（0.50s – 2.00s')
    expect(html).toContain('data-chord-analyze')
    expect(html).toContain('开始识别')
    expect(html).toContain('写入和弦轨')
  })

  it('renders full-audio mode when no selection is provided', () => {
    const clip = testClip()
    const html = renderToStaticMarkup(
      <ChordAnalysisDialog
        clipId={clip.id}
        clipOverride={clip}
        onClose={() => {}}
      />,
    )
    expect(html).toContain('整段 4.00s')
    expect(html).not.toContain('data-chord-range')
  })
})
