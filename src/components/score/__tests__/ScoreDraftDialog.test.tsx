import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { MidiNote } from '../../../audio/Clip'
import type { TranscriptionResult } from '../../../audio/transcribe'
import { ScoreDraftDialog } from '../ScoreDraftDialog'

function result(notes: MidiNote[], overrides: Partial<TranscriptionResult> = {}): TranscriptionResult {
  return {
    notes,
    rawNotes: notes.map((note) => ({ ...note })),
    duration: 2,
    frameCount: 100,
    voicedFrames: 80,
    voicedRatio: 0.8,
    detectedMinPitch: notes.length ? Math.min(...notes.map((n) => n.pitch)) : null,
    detectedMaxPitch: notes.length ? Math.max(...notes.map((n) => n.pitch)) : null,
    quantize: '1/16',
    minPitch: 48,
    maxPitch: 84,
    lowConfidenceCount: notes.filter((n) => (n.confidence ?? 1) < 0.72).length,
    averageConfidence: notes.length ? 0.83 : null,
    lowConfidenceThreshold: 0.72,
    warnings: [],
    ...overrides,
  }
}

const props = {
  sourceName: 'vocal-take.wav',
  initialTempo: 120,
  initialTimeSignature: '4/4' as const,
  onAccept: () => {},
  onBack: () => {},
  onReRecognize: () => {},
}

describe('ScoreDraftDialog (SSR smoke)', () => {
  it('renders controls, score preview, low-confidence note row and accept/export actions', () => {
    const notes: MidiNote[] = [
      { id: 'n1', pitch: 60, velocity: 90, startSec: 0, durationSec: 0.5, confidence: 0.95 },
      { id: 'n2', pitch: 64, velocity: 90, startSec: 0.5, durationSec: 0.5, confidence: 0.52 },
      { id: 'n3', pitch: 67, velocity: 90, startSec: 1, durationSec: 0.5, confidence: 0.9 },
    ]
    const html = renderToStaticMarkup(
      <ScoreDraftDialog result={result(notes)} {...props} />,
    )
    expect(html).toContain('data-testid="score-draft-dialog"')
    expect(html).toContain('抓谱草稿')
    expect(html).toContain('草稿尚未写入工程')
    expect(html).toContain('data-draft-tempo')
    expect(html).toContain('data-draft-time-sig')
    expect(html).toContain('data-draft-quantize')
    expect(html).toContain('data-draft-strength')
    expect(html).toContain('data-draft-key')
    expect(html).toContain('data-draft-spelling')
    expect(html).toContain('data-draft-estimate-rhythm')
    expect(html).toMatch(
      /disabled[^>]*data-draft-estimate-rhythm|data-draft-estimate-rhythm[^>]*disabled/,
    )
    expect(html).toContain('data-draft-view="staff"')
    expect(html).toContain('data-draft-view="jianpu"')
    expect(html).toContain('data-testid="score-draft-page"')
    expect(html).toContain('data-note-count="3"')
    expect(html).toContain('data-low-count="1"')
    expect(html).toContain('data-draft-note-row')
    expect(html).toContain('data-low-confidence="true"')
    expect(html).toContain('score-note-head low')
    expect(html).toContain('score-draft-compare')
    expect(html).toContain('原始识别（量化前）')
    expect(html).toContain('当前草稿（量化/修正后）')
    expect(html).toContain('data-draft-audition')
    expect(html).toContain('data-draft-export-xml')
    expect(html).toContain('data-draft-re-recognize')
    expect(html).toContain('data-draft-discard')
    expect(html).toContain('data-draft-accept')
    expect(html).toContain('写入 MIDI 片段（草稿）')
    expect(html).toContain('低置信 1 个')
  })

  it('renders empty draft with warning and disabled accept/preview', () => {
    const html = renderToStaticMarkup(
      <ScoreDraftDialog
        result={result([], {
          duration: 1.2,
          warnings: ['没有检测到清晰的单声部旋律。'],
        })}
        {...props}
      />,
    )
    expect(html).toContain('data-note-count="0"')
    expect(html).toContain('data-low-count="0"')
    expect(html).toContain('data-draft-warnings')
    expect(html).toContain('没有可生成谱面的音符')
    expect(html).toMatch(/disabled[^>]*data-draft-accept|data-draft-accept[^>]*disabled/)
    expect(html).toMatch(/disabled[^>]*data-draft-audition|data-draft-audition[^>]*disabled/)
  })
})
