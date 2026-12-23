import { describe, expect, it } from 'vitest'
import { createVisualClip, createVisualTrack, createDefaultCanvas } from '../model'
import { searchSubtitlesAndTranscripts } from '../transcriptSearch'

const canvas = createDefaultCanvas()
const track = createVisualTrack(0, 'S1', 'subtitle')
const clipA = createVisualClip({
  id: 'text-a',
  trackId: track.id,
  kind: 'text',
  name: '字幕 A',
  startTime: 2,
  duration: 2,
})
clipA.text = {
  ...clipA.text!,
  content: 'Hello World from Mondo',
  translation: '你好世界',
  showTranslation: true,
}
const clipB = createVisualClip({
  id: 'text-b',
  trackId: track.id,
  kind: 'text',
  name: '字幕 B',
  startTime: 5,
  duration: 1,
})
clipB.text = { ...clipB.text!, content: 'second hello line' }
const sourceClip = createVisualClip({
  id: 'video-1',
  trackId: track.id,
  kind: 'video',
  name: '视频',
  mediaId: 'mv',
  startTime: 10,
  duration: 5,
})
const project = {
  visualClips: [clipB, sourceClip, clipA],
  transcripts: [
    {
      id: 'doc1',
      mediaId: 'mv',
      sourceClipId: 'video-1',
      sourceName: 'demo.mp4',
      createdAt: 1,
      startOffsetSec: 1,
      segments: [
        { id: 's1', startSec: 0.5, endSec: 1.5, text: 'Hello from transcript' },
        { id: 's2', startSec: 2, endSec: 3, text: 'nothing here' },
      ],
    },
  ],
}

describe('R2-D local subtitle/transcript search', () => {
  it('finds subtitle, translation and transcript matches with time mapping', () => {
    const all = searchSubtitlesAndTranscripts(project, 'hello')
    expect(all.totalHits).toBe(3)
    const subtitleHits = all.hits.filter((hit) => hit.field === 'subtitle')
    expect(subtitleHits.map((hit) => hit.clipId)).toEqual(['text-a', 'text-b'])
    expect(subtitleHits[0]?.snippetMatch).toBe('Hello')
    const transcriptHit = all.hits.find((hit) => hit.field === 'transcript')
    expect(transcriptHit).toMatchObject({
      source: 'transcript',
      documentId: 'doc1',
      segmentId: 's1',
      clipId: 'video-1',
      startSec: 11.5,
      endSec: 12.5,
    })
    const translated = searchSubtitlesAndTranscripts(project, '世界')
    expect(translated.hits).toHaveLength(1)
    expect(translated.hits[0]).toMatchObject({ field: 'translation', clipId: 'text-a' })
  })

  it('supports case sensitivity, scope filters, empty query and truncation', () => {
    expect(searchSubtitlesAndTranscripts(project, 'Hello', { caseSensitive: true }).totalHits).toBe(2)
    expect(searchSubtitlesAndTranscripts(project, 'hello', { scope: 'transcripts' }).hits).toHaveLength(1)
    expect(searchSubtitlesAndTranscripts(project, 'hello', { scope: 'subtitles' }).hits).toHaveLength(2)
    expect(searchSubtitlesAndTranscripts(project, '   ').hits).toEqual([])
    const limited = searchSubtitlesAndTranscripts(project, 'hello', { maxHits: 2 })
    expect(limited.hits).toHaveLength(2)
    expect(limited.totalHits).toBe(3)
    expect(limited.truncated).toBe(true)
    const ranged = searchSubtitlesAndTranscripts(project, 'hello', { fromSec: 4.5, toSec: 5.5 })
    expect(ranged.hits.map((hit) => hit.clipId)).toEqual(['text-b'])
    const rangedNone = searchSubtitlesAndTranscripts(project, 'hello', {
      scope: 'subtitles',
      fromSec: 6,
    })
    expect(rangedNone.totalHits).toBe(0)
    const rangedTranscript = searchSubtitlesAndTranscripts(project, 'hello', {
      fromSec: 11,
      toSec: 12,
    })
    expect(rangedTranscript.hits).toHaveLength(1)
    expect(rangedTranscript.hits[0]?.field).toBe('transcript')
  })
})
