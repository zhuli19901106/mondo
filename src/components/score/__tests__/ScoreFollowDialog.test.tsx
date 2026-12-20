import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AudioClip } from '../../../audio/Clip'
import { createMidiNote } from '../../../audio/Clip'
import { scoreFromMidiNotes } from '../../../score/midiAdapter'
import type { ScoreFollowResult } from '../../../score/scoreFollowing'
import {
  ScoreFollowDialog,
  ScoreFollowResultCard,
  buildFollowCurvePoints,
} from '../ScoreFollowDialog'

const successResult: ScoreFollowResult = {
  success: true,
  points: [
    { audioTimeSec: 0.05, scoreTimeSec: 0.05, scoreTick: 48, confidence: 0.98 },
    { audioTimeSec: 0.55, scoreTimeSec: 0.5, scoreTick: 480, confidence: 0.93 },
    { audioTimeSec: 1.05, scoreTimeSec: 1.0, scoreTick: 960, confidence: 0.9 },
    { audioTimeSec: 1.55, scoreTimeSec: 1.5, scoreTick: 1440, confidence: 0.86 },
  ],
  offsetSec: 0,
  durationSec: 2,
  scoreDurationSec: 2,
  frameSec: 0.1,
  audioFrameCount: 20,
  scoreFrameCount: 20,
  averageConfidence: 0.92,
  minConfidence: 0.86,
  warnings: ['匹配置信度一般，仅供参考。'],
}

const failedResult: ScoreFollowResult = {
  ...successResult,
  success: false,
  points: [],
  averageConfidence: 0.42,
  warnings: ['音频与当前谱面匹配度较低（平均置信 42%）。'],
}

const fakeClip: AudioClip = {
  kind: 'audio',
  id: 'audio_1',
  trackId: 'track_1',
  name: 'take.wav',
  filePath: 'take.wav',
  startTime: 0,
  duration: 4,
  gain: 1,
  offset: 0,
}

const score = scoreFromMidiNotes(
  [60, 62, 64, 67].map((pitch, index) => createMidiNote(pitch, index * 0.5, 0.5, 90)),
  {
    tempo: 120,
    timeSignature: '4/4',
    key: { root: 'C', mode: 'major' },
    grid: 'off',
    ppq: 960,
    partName: 'Lead',
  },
)

describe('ScoreFollowDialog (SSR smoke)', () => {
  it('renders success result curve, confidence, mapping rows and warnings', () => {
    const html = renderToStaticMarkup(<ScoreFollowResultCard result={successResult} />)
    expect(html).toContain('data-follow-result')
    expect(html).toContain('data-follow-status="ok"')
    expect(html).toContain('data-follow-confidence="0.92"')
    expect(html).toContain('data-follow-curve')
    expect(html).toContain('平均置信 92%')
    expect(html).toContain('data-follow-warnings')
    expect(html).toContain('匹配置信度一般')
    expect(html).toContain('data-follow-point-row')
    expect(html).toContain('data-audio-time="0.55"')
    expect(html).toContain('data-score-time="0.5"')
    expect(html).toContain('data-score-tick="480"')
    expect(html).toContain('data-confidence="0.93"')
    expect(html).toContain('score-follow-path')
    expect(html).toContain('不修改工程数据、音符或调性')
    expect(buildFollowCurvePoints(successResult).length).toBe(4)
  })

  it('renders failed result without curve and a clear mismatch warning', () => {
    const html = renderToStaticMarkup(<ScoreFollowResultCard result={failedResult} />)
    expect(html).toContain('data-follow-status="failed"')
    expect(html).toContain('匹配失败')
    expect(html).toContain('音频与当前谱面匹配度较低')
    expect(html).toContain('未生成跟随映射')
    expect(html).not.toContain('data-follow-curve')
    expect(html).not.toContain('data-follow-point-row')
  })

  it('renders audio clip selector/actions and empty state', () => {
    const withClip = renderToStaticMarkup(
      <ScoreFollowDialog
        score={score}
        scoreName="Lead"
        onApply={() => {}}
        onClose={() => {}}
        audioClipsOverride={[fakeClip]}
      />,
    )
    expect(withClip).toContain('data-testid="score-follow-dialog"')
    expect(withClip).toContain('data-follow-target="Lead"')
    expect(withClip).toContain('data-follow-clip-select')
    expect(withClip).toContain('take.wav（4.00s')
    expect(withClip).toContain('data-follow-run')
    expect(withClip).toContain('data-follow-apply')
    expect(withClip).toMatch(/disabled[^>]*data-follow-apply|data-follow-apply[^>]*disabled/)
    expect(withClip).not.toContain('data-follow-empty')
    expect(withClip).toContain('不超过 60 秒')

    const empty = renderToStaticMarkup(
      <ScoreFollowDialog
        score={score}
        scoreName="Lead"
        onApply={() => {}}
        onClose={() => {}}
        audioClipsOverride={[]}
      />,
    )
    expect(empty).toContain('data-follow-empty')
    expect(empty).toContain('当前工程没有音频片段')
    expect(empty).toMatch(/disabled[^>]*data-follow-run|data-follow-run[^>]*disabled/)
    expect(empty).toMatch(/disabled[^>]*data-follow-clip-select|data-follow-clip-select[^>]*disabled/)
  })
})
