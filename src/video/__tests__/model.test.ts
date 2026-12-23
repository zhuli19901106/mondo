import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CANVAS_FPS,
  DEFAULT_CANVAS_HEIGHT,
  DEFAULT_CANVAS_WIDTH,
  DEFAULT_IMAGE_DURATION_SEC,
  createDefaultCanvas,
  createDefaultClipTransform,
  createVisualClip,
  createVisualTrack,
  effectiveVisualAudio,
  groupVisualClipsIntoTracks,
  normalizeCanvasSettings,
  normalizeClipTransform,
  normalizeCropRect,
  normalizePersistedVisualTracks,
  normalizeVisualClip,
  unpackPersistedVisualTracks,
} from '../model'

describe('R2-A visual model pure helpers', () => {
  it('creates and normalizes canvas settings with safe defaults/clamps', () => {
    expect(createDefaultCanvas()).toEqual({
      width: DEFAULT_CANVAS_WIDTH,
      height: DEFAULT_CANVAS_HEIGHT,
      frameRate: DEFAULT_CANVAS_FPS,
      sampleRate: 48000,
      colorSpace: 'sRGB',
      background: '#000000',
    })
    expect(normalizeCanvasSettings(undefined)).toEqual(createDefaultCanvas())
    const canvas = normalizeCanvasSettings({
      width: 1281,
      height: 721,
      frameRate: 29.97003,
      sampleRate: 44100,
      colorSpace: 'display-p3',
      background: '#AABBCC',
    })
    expect(canvas).toEqual({
      width: 1282,
      height: 722,
      frameRate: 29.97,
      sampleRate: 44100,
      colorSpace: 'sRGB',
      background: '#aabbcc',
    })
    expect(
      normalizeCanvasSettings({ width: 2, height: 99999, frameRate: -5, sampleRate: 0, background: 'red' }),
    ).toMatchObject({
      width: 16,
      height: 7680,
      frameRate: 30,
      sampleRate: 48000,
      background: '#000000',
    })
  })

  it('normalizes transform defaults and clamps crop/anchor/opacity/scale', () => {
    expect(createDefaultClipTransform()).toEqual({
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
      anchorX: 0.5,
      anchorY: 0.5,
      opacity: 1,
      crop: { left: 0, top: 0, right: 0, bottom: 0 },
      flipX: false,
      flipY: false,
      fit: 'contain',
    })
    expect(normalizeClipTransform(undefined)).toEqual(createDefaultClipTransform())
    expect(
      normalizeClipTransform({
        x: Number.NaN,
        y: 42,
        scale: 1000,
        rotation: -720,
        anchorX: -1,
        anchorY: 2,
        opacity: 3,
        flipX: true,
        flipY: 'yes',
        fit: 'cover',
        crop: { left: 0.7, top: 0.8, right: 0.6, bottom: 0.5 },
      }),
    ).toEqual({
      x: 0,
      y: 42,
      scale: 100,
      rotation: -720,
      anchorX: 0,
      anchorY: 1,
      opacity: 1,
      crop: { left: 0.7, top: 0.8, right: 0.28, bottom: 0.18 },
      flipX: true,
      flipY: false,
      fit: 'cover',
    })
    expect(normalizeCropRect({ left: 0.2, right: 0.3 })).toEqual({
      left: 0.2,
      top: 0,
      right: 0.3,
      bottom: 0,
    })
    expect(normalizeCropRect({ left: 0.9, right: 0.9, top: 0.9, bottom: 0.9 })).toEqual({
      left: 0.9,
      top: 0.9,
      right: 0.08,
      bottom: 0.08,
    })
  })

  it('normalizes visual clips for video/image and applies media-independent defaults', () => {
    const video = normalizeVisualClip(
      {
        id: ' vc1 ',
        trackId: ' vt1 ',
        kind: 'video',
        name: ' Clip.mp4 ',
        mediaId: ' m_video ',
        startTime: 2.5,
        duration: 3,
        sourceIn: 0.5,
        audio: { muted: true, gain: 12, fadeIn: 0.2, fadeOut: -1 },
        speed: 1,
        linkedAudioClipId: ' ac1 ',
        color: ' #fff ',
      },
      'fallback',
      0,
    )
    expect(video).toMatchObject({
      id: 'vc1',
      trackId: 'vt1',
      kind: 'video',
      name: 'Clip.mp4',
      mediaId: 'm_video',
      startTime: 2.5,
      duration: 3,
      sourceIn: 0.5,
      audio: { muted: true, gain: 8, fadeIn: 0.2 },
      speed: 1,
      linkedAudioClipId: 'ac1',
      color: '#fff',
    })
    expect(video.transform).toEqual(createDefaultClipTransform())

    const image = normalizeVisualClip(
      { kind: 'image', name: 'Pic', mediaId: 'm_img', trackId: 'vt1', audio: { muted: true } },
      'fallback',
      3,
    )
    expect(image.id).toBe('vclip_4')
    expect(image.duration).toBe(DEFAULT_IMAGE_DURATION_SEC)
    expect(image.audio).toBeUndefined()
    expect(image.sourceIn).toBe(0)
    expect(image.startTime).toBe(0)

    const brokenVideo = normalizeVisualClip(
      { kind: 'video', mediaId: 'm', trackId: 'vt1', duration: -4 },
      'fallback',
      0,
    )
    expect(brokenVideo.duration).toBeGreaterThan(0)
    expect(effectiveVisualAudio(brokenVideo)).toEqual({ muted: false, gain: 1 })
    expect(effectiveVisualAudio(image)).toEqual({ muted: true, gain: 0 })
  })

  it('creates tracks/clips with factories and keeps audio settings only for video', () => {
    const track = createVisualTrack(1)
    expect(track).toMatchObject({ kind: 'video', name: '视频轨 2' })
    expect(track.id).toMatch(/^vtrack_/)
    const clip = createVisualClip({
      trackId: track.id,
      kind: 'video',
      name: 'A.mp4',
      mediaId: 'm_video',
      duration: 5,
      audio: { muted: true, gain: 0.5 },
      transform: { x: 10, opacity: 0.5 },
    })
    expect(clip.id).toMatch(/^vclip_/)
    expect(clip.audio).toEqual({ muted: true, gain: 0.5 })
    expect(clip.transform.x).toBe(10)
    expect(clip.transform.opacity).toBe(0.5)
    expect(clip.transform.fit).toBe('contain')
    const image = createVisualClip({
      trackId: track.id,
      kind: 'image',
      name: 'B.png',
      mediaId: 'm_image',
      duration: 3,
    })
    expect(image.audio).toBeUndefined()
    expect(image.sourceIn).toBe(0)
  })

  it('unpacks persisted nested tracks and groups flat runtime clips back into tracks', () => {
    const persistedTracks = normalizePersistedVisualTracks([
      {
        id: 'vt',
        kind: 'video',
        name: 'Main',
        hidden: true,
        clips: [
          {
            id: 'c2',
            trackId: 'wrong-track',
            kind: 'video',
            name: 'B',
            mediaId: 'm',
            duration: 2,
          },
        ],
      },
      {
        id: 'vt',
        kind: 'video',
        name: 'Dup',
        locked: true,
        clips: [
          { id: 'c3', kind: 'image', name: 'C', mediaId: 'm2', duration: 1 },
        ],
      },
      { id: 'vt3', kind: 'video', name: 'Empty', clips: [] },
    ])
    expect(persistedTracks.map((t) => t.id)).toEqual(['vt', 'vt_2', 'vt3'])
    expect(persistedTracks[0]?.clips[0]?.trackId).toBe('vt')
    expect(persistedTracks[1]?.clips[0]?.trackId).toBe('vt_2')

    const unpacked = unpackPersistedVisualTracks(persistedTracks)
    expect(unpacked.tracks).toEqual([
      { id: 'vt', kind: 'video', name: 'Main', hidden: true },
      { id: 'vt_2', kind: 'video', name: 'Dup', locked: true },
      { id: 'vt3', kind: 'video', name: 'Empty' },
    ])
    expect(unpacked.clips.map((c) => c.id)).toEqual(['c2', 'c3'])

    const regrouped = groupVisualClipsIntoTracks(unpacked.tracks, [
      ...unpacked.clips,
      { id: 'orphan', trackId: 'missing', kind: 'image', name: 'Orphan', mediaId: 'x' },
    ])
    expect(regrouped.map((t) => t.clips.map((c) => c.id))).toEqual([['c2'], ['c3'], []])
    expect(regrouped[0]?.hidden).toBe(true)
    expect(regrouped[1]?.locked).toBe(true)
  })
})
