import { describe, expect, it } from 'vitest'
import { createProject } from '../../audio/Clip'
import { createVisualClip, createVisualTrack, type SourceMedia } from '../model'
import { getVisualAudioExtractability } from '../audioExtractEligibility'

const videoMedia: SourceMedia = {
  id: 'm_video',
  name: 'clip.mp4',
  file: 'media/m_video.mp4',
  kind: 'video',
  duration: 2,
  sampleRate: 48000,
  channels: 2,
  storage: 'managed',
  video: { width: 640, height: 360, frameRate: 30, durationSec: 2, hasAudio: true },
}

function fixture() {
  const track = createVisualTrack(0, 'Main')
  const clip = createVisualClip({
    id: 'vc_video',
    trackId: track.id,
    kind: 'video',
    name: 'clip.mp4',
    mediaId: 'm_video',
    startTime: 0,
    duration: 2,
  })
  const project = {
    ...createProject(),
    media: { m_video: videoMedia },
    visualTracks: [track],
    visualClips: [clip],
  }
  return { project, track, clip }
}

describe('R2-A visual audio extraction eligibility', () => {
  it('allows a normal video clip with embedded audio', () => {
    const { project, clip } = fixture()
    expect(getVisualAudioExtractability(project, clip)).toEqual({ ok: true, reason: null })
  })

  it('rejects missing/image/locked/missing-media/silent/already-linked clips with readable reasons', () => {
    const { project, clip } = fixture()
    expect(getVisualAudioExtractability(project, null)).toMatchObject({ ok: false })
    expect(
      getVisualAudioExtractability(
        project,
        createVisualClip({
          id: 'vc_image',
          trackId: clip.trackId,
          kind: 'image',
          name: 'pic.png',
          mediaId: 'm_video',
          startTime: 0,
          duration: 2,
        }),
      ).reason,
    ).toContain('只有视频片段')

    expect(getVisualAudioExtractability(project, { ...clip, locked: true }).reason).toContain(
      '锁定',
    )
    expect(
      getVisualAudioExtractability(
        { ...project, visualTracks: project.visualTracks.map((t) => ({ ...t, locked: true })) },
        clip,
      ).reason,
    ).toContain('锁定')

    expect(
      getVisualAudioExtractability({ ...project, media: {} }, clip).reason,
    ).toContain('缺少关联的媒体元数据')
    expect(
      getVisualAudioExtractability(
        {
          ...project,
          media: {
            m_video: { ...videoMedia, video: { ...videoMedia.video!, hasAudio: false } },
          },
        },
        clip,
      ).reason,
    ).toContain('没有内嵌音频')
    expect(
      getVisualAudioExtractability(
        {
          ...project,
          clips: [{ id: 'audio_clip' } as unknown as (typeof project.clips)[number]],
        },
        { ...clip, linkedAudioClipId: 'audio_clip' },
      ).reason,
    ).toContain('已提取音频')
  })
})
