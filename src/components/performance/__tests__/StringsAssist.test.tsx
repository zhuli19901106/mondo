import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildDiatonicChords } from '../../../performance/assist'
import { AssistBar } from '../AssistBar'
import { KeysSurface } from '../KeysSurface'
import { StringsSurface } from '../StringsSurface'

const noop = () => {}

describe('StringsSurface / AssistBar / KeysSurface scale highlight (SSR smoke)', () => {
  it('renders guitar 6-string and bass 4-string fretboards with active + scale cells', () => {
    const scale = new Set([0, 2, 4, 5, 7, 9, 11])
    const guitarHtml = renderToStaticMarkup(
      <StringsSurface
        layout="guitar"
        onLayoutChange={noop}
        activePitches={new Set([64])}
        scalePitchClasses={scale}
        scaleHighlight
        onNoteOn={noop}
        onNoteOff={noop}
        onMuteNote={noop}
      />,
    )
    expect(guitarHtml).toContain('data-perf-surface="strings"')
    expect(guitarHtml).toContain('data-strings-layout="guitar"')
    expect(guitarHtml).toContain('吉他 6 弦')
    expect(guitarHtml).toContain('贝斯 4 弦')
    expect(guitarHtml).toContain('闷音（简化）')
    expect((guitarHtml.match(/data-string-pitch=/g) ?? []).length).toBe(6 * 13)
    // 同一音高在不同弦/品上可能重复出现（例如 E4）：至少有一个高亮格
    expect((guitarHtml.match(/data-active="true"/g) ?? []).length).toBeGreaterThan(0)
    expect(guitarHtml).toContain('data-in-scale="true"')

    const bassHtml = renderToStaticMarkup(
      <StringsSurface
        layout="bass"
        onLayoutChange={noop}
        activePitches={new Set()}
        scalePitchClasses={scale}
        scaleHighlight={false}
        onNoteOn={noop}
        onNoteOff={noop}
        onMuteNote={noop}
      />,
    )
    expect(bassHtml).toContain('data-strings-layout="bass"')
    expect((bassHtml.match(/data-string-pitch=/g) ?? []).length).toBe(4 * 13)
    expect(bassHtml).not.toContain('data-in-scale="true"')
  })

  it('renders assist bar with 7 diatonic chords, scale toggle and latch', () => {
    const keySig = { root: 'C' as const, mode: 'major' as const }
    const chords = buildDiatonicChords(keySig)
    const html = renderToStaticMarkup(
      <AssistBar
        keySig={keySig}
        chords={chords}
        scaleHighlight
        onToggleScaleHighlight={noop}
        latchOn
        onToggleLatch={noop}
        activeChordDegree={0}
        onChordDown={noop}
        onChordUp={noop}
      />,
    )
    expect(html).toContain('data-perf-assist-bar')
    expect(html).toContain('音阶：C 大调')
    expect(html).toContain('Latch 保持')
    expect((html.match(/data-chord-degree=/g) ?? []).length).toBe(7)
    expect(html).toContain('data-chord-symbol="C"')
    expect(html).toContain('data-chord-symbol="Dm"')
    expect(html).toMatch(/active[^"]*"[^>]*data-chord-degree="0"|data-chord-degree="0"[^>]*active/)
  })

  it('marks keys in the current scale when scale highlight is enabled', () => {
    const html = renderToStaticMarkup(
      <KeysSurface
        activePitches={new Set([60])}
        scalePitchClasses={new Set([0, 2, 4, 5, 7, 9, 11])}
        scaleHighlight
        onNoteOn={noop}
        onNoteOff={noop}
      />,
    )
    expect(html).toContain('data-in-scale="true"')
    expect(html).toContain('in-scale')
    // C#4 / black key pitch 61 is not in C major scale
    expect(html).not.toMatch(/data-key-pitch="61"[^>]*data-in-scale="true"/)
  })
})
