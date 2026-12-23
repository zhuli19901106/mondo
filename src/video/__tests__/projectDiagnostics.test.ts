import { describe, expect, it } from 'vitest'
import { createProject } from '../../audio/Clip'
import { createDefaultCanvas, createVisualClip, createVisualTrack, type SourceMedia } from '../model'
import {
  buildProjectDiagnostics,
  evaluateProxyAutoPolicy,
  isLongVideoMedia,
  visualClipsUsingHeavyEffects,
} from '../projectDiagnostics'

const shortVideo: SourceMedia = {
  id: 'vshort',
  name: 'short.mp4',
  file: 'media/short.mp4',
  kind: 'video',
  duration: 10,
  sampleRate: 48000,
  channels: 2,
  video: { width: 1280, height: 720, hasAudio: false, durationSec: 10 },
}
const longVideo: SourceMedia = {
  id: 'vlong',
  name: 'long.mp4',
  file: 'media/long.mp4',
  kind: 'video',
  duration: 300,
  sampleRate: 48000,
  channels: 2,
  video: { width: 1280, height: 720, hasAudio: false, durationSec: 300 },
}
const highResShort: SourceMedia = {
  id: 'v4k',
  name: '4k.mp4',
  file: 'media/4k.mp4',
  kind: 'video',
  duration: 20,
  sampleRate: 48000,
  channels: 2,
  video: { width: 3840, height: 2160, hasAudio: false, durationSec: 20 },
}

describe('R2-G long media policy and project diagnostics', () => {
  it('decides auto proxy for tall or long sources and respects disabled switches', () => {
    expect(isLongVideoMedia(shortVideo)).toBe(false)
    expect(isLongVideoMedia(longVideo)).toBe(true)
    expect(isLongVideoMedia({ ...longVideo, kind: 'image' })).toBe(false)
    expect(evaluateProxyAutoPolicy(shortVideo, { proxyEnabled: true, proxyHeight: 720 })).toEqual({
      expected: false,
      reason: null,
      targetHeight: 720,
    })
    expect(evaluateProxyAutoPolicy(highResShort, { proxyEnabled: true, proxyHeight: 720 })).toEqual({
      expected: true,
      reason: 'height',
      targetHeight: 720,
    })
    expect(evaluateProxyAutoPolicy(longVideo, { proxyEnabled: true, proxyHeight: 540 })).toEqual({
      expected: true,
      reason: 'height',
      targetHeight: 540,
    })
    expect(evaluateProxyAutoPolicy(longVideo, { proxyEnabled: true, proxyHeight: 720 })).toEqual({
      expected: true,
      reason: 'long-duration',
      targetHeight: 720,
    })
    expect(evaluateProxyAutoPolicy(longVideo, { proxyEnabled: false, proxyHeight: 720 })).toEqual({
      expected: false,
      reason: null,
      targetHeight: 720,
    })
    expect(
      evaluateProxyAutoPolicy(longVideo, {
        proxyEnabled: true,
        proxyHeight: 720,
        longThresholdSec: 400,
      }).expected,
    ).toBe(false)
    const lowResLong: SourceMedia = {
      ...longVideo,
      id: 'vlong360',
      video: { width: 640, height: 360, hasAudio: false, durationSec: 300 },
    }
    expect(evaluateProxyAutoPolicy(lowResLong, { proxyEnabled: true, proxyHeight: 720 })).toEqual({
      expected: true,
      reason: 'long-duration',
      targetHeight: 360,
    })
  })

  it('builds project diagnostics with proxy coverage, Canvas2D reasons and warnings', () => {
    const project = createProject()
    const track = createVisualTrack(0, 'V1')
    const textTrack = createVisualTrack(0, 'S1', 'subtitle')
    const clip = createVisualClip({
      id: 'vid',
      trackId: track.id,
      kind: 'video',
      name: 'Long',
      mediaId: 'vlong',
      startTime: 0,
      duration: 5,
      mask: {
        shape: 'rect',
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        rotation: 0,
        feather: 0,
        expansion: 0,
        invert: false,
      },
    })
    const textClip = createVisualClip({
      id: 'txt',
      trackId: textTrack.id,
      kind: 'text',
      name: 'Text',
      startTime: 0,
      duration: 2,
    })
    project.canvas = createDefaultCanvas()
    project.visualTracks = [track, textTrack]
    project.visualClips = [clip, textClip]
    project.media = { vlong: longVideo, vshort: shortVideo, v4k: highResShort }
    const diagnostics = buildProjectDiagnostics(
      project,
      {
        vlong: { url: 'mondo-media://long' },
        vshort: { url: 'mondo-media://short', proxyUrl: 'mondo-media://short-proxy' },
      },
      { totalBytes: 10, thumbs: { files: 1, bytes: 2048 }, proxies: { files: 1, bytes: 4096 } },
    )
    expect(diagnostics.summary).toMatchObject({
      sequenceName: '主序列',
      sequenceCount: 1,
      visualClipCount: 2,
      mediaCount: 3,
      compositionBackend: 'canvas2d',
    })
    expect(diagnostics.summary.durationSec).toBe(5)
    expect(diagnostics.proxy).toMatchObject({ videoCount: 3, withProxy: 1 })
    expect(diagnostics.proxy.longWithoutProxy.map((item) => item.mediaId)).toEqual(['vlong'])
    expect(diagnostics.proxy.highResWithoutProxy.map((item) => item.mediaId)).toEqual(['v4k'])
    expect(diagnostics.canvas2dReasons.join('|')).toMatch(/文本/)
    expect(diagnostics.canvas2dReasons.join('|')).toMatch(/蒙版/)
    expect(diagnostics.warnings.some((item) => /长素材/.test(item))).toBe(true)
    expect(diagnostics.warnings.some((item) => /缺少运行时路径/.test(item))).toBe(true)
    expect(diagnostics.cache?.proxies?.files).toBe(1)
    expect(visualClipsUsingHeavyEffects(project.visualClips)).toBe(1)
    expect(visualClipsUsingHeavyEffects([])).toBe(0)
  })
})
