import { describe, expect, it } from 'vitest'
import { createProject, createTrack, createClip, createMidiClip } from '../../audio/Clip'
import { createDefaultCanvas, createVisualClip, createVisualTrack } from '../model'
import { createDefaultTextClipData } from '../textModel'
import { isFontLikelyAvailable, primaryFontFamily } from '../fontAvailability'
import {
  applyCutPlanToAudioClips,
  applyCutPlanToVisualClips,
  buildCutPlan,
  cuesFromTextClips,
  detectProofreadCandidates,
  mapTimeAfterCuts,
  subtractCutsFromInterval,
} from '../transcriptEdit'

describe('R2-C5 transcript proofreading and local CutPlan', () => {
  it('detects fillers, long pauses, duplicate repeats and repeated characters', () => {
    const track = createVisualTrack(0, '字幕', 'subtitle')
    const makeClip = (id: string, start: number, duration: number, content: string) =>
      createVisualClip({
        id,
        trackId: track.id,
        kind: 'text',
        name: id,
        startTime: start,
        duration,
        text: createDefaultTextClipData(content),
      })
    const clips = [
      makeClip('keep', 0, 1, '正常内容'),
      makeClip('pause-next', 2.8, 1, '下一句'),
      makeClip('filler', 4, 0.5, '嗯，'),
      makeClip('dup1', 5, 1, '重复句子'),
      makeClip('dup2', 6.2, 1, '重复句子'),
      makeClip('stretch', 8, 1, '等等等等'),
    ]
    const cues = cuesFromTextClips(clips)
    const candidates = detectProofreadCandidates(cues, { longPauseSec: 1 })
    expect(candidates.some((item) => item.kind === 'filler' && item.cueIds[0] === 'filler')).toBe(
      true,
    )
    expect(
      candidates.some(
        (item) =>
          item.kind === 'long-pause' &&
          item.startSec > 1 &&
          item.endSec <= 2.8 &&
          item.cueIds.includes('keep'),
      ),
    ).toBe(true)
    expect(
      candidates.some((item) => item.kind === 'repeat' && item.cueIds[0] === 'dup2'),
    ).toBe(true)
    expect(
      candidates.some(
        (item) => item.kind === 'repeat' && item.detail.includes('连续重复字符'),
      ),
    ).toBe(true)

    const selected = new Set([
      candidates.find((item) => item.cueIds[0] === 'filler')!.id,
      candidates.find((item) => item.kind === 'long-pause')!.id,
    ])
    const plan = buildCutPlan(candidates, selected)
    expect(plan.cuts.length).toBe(2)
    expect(plan.removedDurationSec).toBeGreaterThan(1)
    expect(mapTimeAfterCuts(4.5, plan.cuts)).toBeLessThan(4.5)
    expect(subtractCutsFromInterval(0, 4, plan.cuts).length).toBeGreaterThanOrEqual(2)
  })

  it('applies CutPlan to visual/audio/MIDI clips with ripple timing and source offsets', () => {
    const track = createVisualTrack(0, '视频', 'video')
    const video = createVisualClip({
      id: 'video',
      trackId: track.id,
      kind: 'video',
      name: 'clip.mp4',
      mediaId: 'm_video',
      startTime: 0,
      duration: 5,
      sourceIn: 1,
    })
    const text = createVisualClip({
      id: 'text',
      trackId: createVisualTrack(1, '字幕', 'subtitle').id,
      kind: 'text',
      name: 'text',
      startTime: 1,
      duration: 1,
      text: createDefaultTextClipData('一句'),
    })
    const cut = [{ startSec: 2, endSec: 3 }]
    const visual = applyCutPlanToVisualClips([video, text], cut)
    expect(visual.changed).toBe(true)
    expect(visual.affectedIds).toEqual(['video'])
    expect(visual.items.find((clip) => clip.id === 'video')).toMatchObject({
      startTime: 0,
      duration: 2,
    })
    expect(visual.items.find((clip) => clip.id === 'video')?.sourceIn).toBe(1)
    const secondVideoPiece = visual.items.find((clip) => clip.kind === 'video' && clip.id !== 'video')
    expect(secondVideoPiece).toMatchObject({ startTime: 2, duration: 2 })
    expect(secondVideoPiece?.sourceIn).toBeCloseTo(4, 3)

    const audioTrack = createTrack(0, 'audio', 'audio')
    const audio = createClip(audioTrack.id, 'a.wav', 'm_a', 4, 0)
    audio.offset = 0.5
    const midi = createMidiClip(audioTrack.id, [], 4, 4)
    const audioResult = applyCutPlanToAudioClips([audio, midi], cut)
    expect(audioResult.changed).toBe(true)
    const audioPieces = audioResult.items.filter((clip) => clip.kind === 'audio')
    expect(audioPieces).toHaveLength(2)
    expect(audioPieces[0]).toMatchObject({ startTime: 0, duration: 2, offset: 0.5 })
    expect(audioPieces[1]).toMatchObject({ startTime: 2, duration: 1, offset: 3.5 })
    const midiPiece = audioResult.items.find((clip) => clip.kind === 'midi')
    expect(midiPiece?.startTime).toBe(3)
    expect(applyCutPlanToAudioClips([], cut).changed).toBe(false)
  })

  it('detects likely missing fonts and parses primary family', () => {
    expect(primaryFontFamily('"Microsoft YaHei", Segoe UI, sans-serif')).toBe('Microsoft YaHei')
    expect(primaryFontFamily('serif')).toBe('serif')
    expect(isFontLikelyAvailable('serif')).toBe(true)
    // 模拟所有 fallback 都等宽（不存在字体）
    expect(isFontLikelyAvailable('NoSuchFontXYZ', { measure: () => 100 })).toBe(false)
    // 目标字体与 fallback 宽度不同
    expect(
      isFontLikelyAvailable('CustomFont', {
        measure: (font) => (font.includes('CustomFont') ? 120 : 100),
      }),
    ).toBe(true)
    expect(isFontLikelyAvailable('Arial', { measure: () => 100 })).toBe(false)
  })
})
