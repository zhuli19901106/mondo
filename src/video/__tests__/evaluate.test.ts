import { describe, expect, it } from 'vitest'
import {
  createDefaultCanvas,
  createDefaultClipTransform,
  createVisualClip,
  createVisualTrack,
  type ClipTransform,
  type SourceMedia,
  type VisualClip,
} from '../model'
import {
  applyAffineMatrix,
  computeLayerGeometry,
  evaluateVisualLayers,
  evaluateVisualLayersAtFrame,
  sourceDisplaySize,
  sourceUvAt,
} from '../evaluate'

function closePoint(actual: { x: number; y: number }, x: number, y: number): void {
  expect(actual.x).toBeCloseTo(x, 6)
  expect(actual.y).toBeCloseTo(y, 6)
}

describe('R2-A layer geometry evaluation (shared by preview/export)', () => {
  const canvas = { ...createDefaultCanvas(), width: 1920, height: 1080 }

  it('fits contain/cover to canvas and reports rect/matrix/quad', () => {
    const geo = computeLayerGeometry(createDefaultClipTransform(), { width: 640, height: 360 }, canvas)
    expect(geo).toMatchObject({
      canvasWidth: 1920,
      canvasHeight: 1080,
      sourceWidth: 640,
      sourceHeight: 360,
      fit: 'contain',
      fitScale: 3,
      layerScale: 1,
      drawWidth: 1920,
      drawHeight: 1080,
      rect: { x: 0, y: 0, width: 1920, height: 1080 },
      center: { x: 960, y: 540 },
      pivot: { x: 960, y: 540 },
      rotationDeg: 0,
      opacity: 1,
      flipX: false,
      flipY: false,
      cropPixels: { x: 0, y: 0, width: 640, height: 360 },
    })
    expect(geo.matrix).toEqual({ a: 1920, b: 0, c: 0, d: 1080, e: 0, f: 0 })
    closePoint(geo.quad[0], 0, 0)
    closePoint(geo.quad[1], 1920, 0)
    closePoint(geo.quad[2], 1920, 1080)
    closePoint(geo.quad[3], 0, 1080)
    closePoint(applyAffineMatrix(geo.matrix, 0.5, 0.5), 960, 540)

    const portrait = computeLayerGeometry(
      createDefaultClipTransform(),
      { width: 720, height: 1280 },
      canvas,
    )
    expect(portrait.fitScale).toBeCloseTo(1080 / 1280, 6)
    expect(portrait.drawWidth).toBeCloseTo(607.5, 6)
    expect(portrait.drawHeight).toBeCloseTo(1080, 6)
    expect(portrait.rect.x).toBeCloseTo(656.25, 6)
    expect(portrait.rect.y).toBeCloseTo(0, 6)

    const cover = computeLayerGeometry(
      { ...createDefaultClipTransform(), fit: 'cover' },
      { width: 640, height: 360 },
      { ...canvas, width: 1000, height: 1000 },
    )
    expect(cover.fit).toBe('cover')
    expect(cover.fitScale).toBeCloseTo(1000 / 360, 6)
    expect(cover.drawWidth).toBeCloseTo((640 * 1000) / 360, 6)
    expect(cover.drawHeight).toBeCloseTo(1000, 6)
    expect(cover.rect.x).toBeCloseTo(500 - (640 * 1000) / 360 / 2, 6)
    expect(cover.rect.y).toBeCloseTo(0, 6)

    expect(() => computeLayerGeometry(createDefaultClipTransform(), { width: 0, height: 0 }, canvas)).toThrow(
      /源媒体尺寸无效/,
    )
  })

  it('applies x/y offsets, scale, rotation around anchor and opacity', () => {
    const moved = computeLayerGeometry(
      { ...createDefaultClipTransform(), x: 100, y: -50, scale: 0.5 },
      { width: 640, height: 360 },
      canvas,
    )
    expect(moved.drawWidth).toBeCloseTo(960, 6)
    expect(moved.drawHeight).toBeCloseTo(540, 6)
    closePoint(moved.center, 1060, 490)
    expect(moved.rect).toMatchObject({ x: 580, y: 220, width: 960, height: 540 })
    expect(moved.matrix).toMatchObject({ a: 960, b: 0, c: 0, d: 540, e: 580, f: 220 })
    closePoint(moved.quad[2], 1540, 760)

    const rotated = computeLayerGeometry(
      { ...createDefaultClipTransform(), rotation: 90, opacity: 0.6 },
      { width: 640, height: 360 },
      canvas,
    )
    expect(rotated.pivot).toEqual({ x: 960, y: 540 })
    closePoint(applyAffineMatrix(rotated.matrix, 0, 0), 1500, -420)
    closePoint(applyAffineMatrix(rotated.matrix, 1, 0), 1500, 1500)
    closePoint(applyAffineMatrix(rotated.matrix, 1, 1), 420, 1500)
    closePoint(applyAffineMatrix(rotated.matrix, 0, 1), 420, -420)
    closePoint(applyAffineMatrix(rotated.matrix, 0.5, 0.5), 960, 540)
    closePoint(rotated.quad[0], 1500, -420)
    expect(rotated.opacity).toBe(0.6)

    const anchored = computeLayerGeometry(
      { ...createDefaultClipTransform(), rotation: 90, anchorX: 0, anchorY: 0 },
      { width: 640, height: 360 },
      canvas,
    )
    expect(anchored.pivot).toEqual({ x: 0, y: 0 })
    closePoint(applyAffineMatrix(anchored.matrix, 0, 0), 0, 0)
    closePoint(applyAffineMatrix(anchored.matrix, 1, 0), 0, 1920)
    closePoint(applyAffineMatrix(anchored.matrix, 0, 1), -1080, 0)
    closePoint(applyAffineMatrix(anchored.matrix, 0.5, 0.5), -540, 960)
  })

  it('applies crop insets and flip to source UV sampling', () => {
    const transform = {
      ...createDefaultClipTransform(),
      crop: { left: 0.1, top: 0.2, right: 0.2, bottom: 0.1 },
      flipX: true,
    }
    const geo = computeLayerGeometry(transform, { width: 1000, height: 500 }, {
      ...canvas,
      width: 1400,
      height: 700,
    })
    expect(geo.effectiveSourceWidth).toBeCloseTo(700, 6)
    expect(geo.effectiveSourceHeight).toBeCloseTo(350, 6)
    expect(geo.cropPixels.x).toBeCloseTo(100, 6)
    expect(geo.cropPixels.y).toBeCloseTo(100, 6)
    expect(geo.cropPixels.width).toBeCloseTo(700, 6)
    expect(geo.cropPixels.height).toBeCloseTo(350, 6)
    expect(geo.fitScale).toBeCloseTo(2, 6)
    expect(geo.drawWidth).toBeCloseTo(1400, 6)
    expect(geo.drawHeight).toBeCloseTo(700, 6)
    expect(geo.flipX).toBe(true)
    closePoint(applyAffineMatrix(geo.matrix, 0, 0), 0, 0)
    closePoint(applyAffineMatrix(geo.matrix, 1, 1), 1400, 700)

    expect(sourceUvAt(transform, 0, 0)).toEqual({ u: 0.8, v: 0.2 })
    expect(sourceUvAt(transform, 1, 0)).toEqual({ u: 0.1, v: 0.2 })
    expect(sourceUvAt(transform, 1, 1)).toEqual({ u: 0.1, v: 0.9 })
    expect(sourceUvAt({ ...transform, flipY: true }, 0, 0)).toEqual({ u: 0.8, v: 0.9 })
    expect(sourceUvAt(createDefaultClipTransform(), 0.25, 0.75)).toEqual({ u: 0.25, v: 0.75 })
  })

  it('derives display size for video rotation and images', () => {
    const base: SourceMedia = {
      id: 'm',
      name: 'm',
      file: 'media/m',
      kind: 'video',
      duration: 2,
      sampleRate: 0,
      channels: 0,
      storage: 'managed',
    }
    expect(
      sourceDisplaySize({ ...base, video: { width: 1920, height: 1080, hasAudio: false, durationSec: 2 } }),
    ).toEqual({ width: 1920, height: 1080 })
    expect(
      sourceDisplaySize({
        ...base,
        video: { width: 1920, height: 1080, rotation: 90, hasAudio: false, durationSec: 2 },
      }),
    ).toEqual({ width: 1080, height: 1920 })
    expect(
      sourceDisplaySize({
        ...base,
        video: { width: 1920, height: 1080, rotation: 270, hasAudio: false, durationSec: 2 },
      }),
    ).toEqual({ width: 1080, height: 1920 })
    expect(
      sourceDisplaySize({
        ...base,
        kind: 'image',
        image: { width: 800, height: 600 },
      }),
    ).toEqual({ width: 800, height: 600 })
    expect(sourceDisplaySize(null)).toBeNull()
    expect(sourceDisplaySize({ ...base, kind: 'image' })).toBeNull()
  })
})

describe('R2-A visual layer evaluation', () => {
  const canvas = { ...createDefaultCanvas(), width: 1280, height: 720 }

  const videoMedia: SourceMedia = {
    id: 'mv',
    name: 'v.mp4',
    file: 'media/mv.mp4',
    kind: 'video',
    duration: 10,
    sampleRate: 48000,
    channels: 2,
    storage: 'managed',
    video: { width: 1280, height: 720, hasAudio: true, durationSec: 10 },
  }
  const rotatedMedia: SourceMedia = {
    ...videoMedia,
    id: 'mvrot',
    video: { ...videoMedia.video!, rotation: 90 },
  }
  const imageMedia: SourceMedia = {
    id: 'mi',
    name: 'i.png',
    file: 'media/mi.png',
    kind: 'image',
    duration: 0,
    sampleRate: 0,
    channels: 0,
    storage: 'managed',
    image: { width: 800, height: 600, format: 'png' },
  }
  const topTrack = createVisualTrack(0, 'Top')
  const mainTrack = createVisualTrack(1, 'Main')
  const hiddenTrack = { ...createVisualTrack(2, 'Hidden'), hidden: true }
  type ClipExtra = Omit<Partial<VisualClip>, 'transform'> & { transform?: Partial<ClipTransform> }
  const makeClip = (
    id: string,
    trackId: string,
    kind: 'video' | 'image',
    mediaId: string,
    startTime: number,
    duration: number,
    extra: ClipExtra = {},
  ): VisualClip =>
    createVisualClip({
      id,
      trackId,
      kind,
      name: id,
      mediaId,
      startTime,
      duration,
      ...extra,
    })
  const clips: VisualClip[] = [
    makeClip('mainVideo', mainTrack.id, 'video', 'mv', 1, 4, { sourceIn: 2 }),
    makeClip('topImage', topTrack.id, 'image', 'mi', 2, 2, {
      transform: { x: 100, y: 50, opacity: 0.6 },
    }),
    makeClip('mainSecond', mainTrack.id, 'video', 'mv', 6, 2),
    makeClip('hiddenClip', hiddenTrack.id, 'video', 'mv', 0, 10),
    makeClip('missingClip', topTrack.id, 'video', 'missing', 5, 1),
    makeClip('rotatedClip', mainTrack.id, 'video', 'mvrot', 9, 1),
  ]
  const project = {
    canvas,
    visualTracks: [topTrack, mainTrack, hiddenTrack],
    visualClips: clips,
    media: {
      mv: videoMedia,
      mvrot: rotatedMedia,
      mi: imageMedia,
    },
  }

  it('evaluates active layers back-to-front with time/source/geometry and skips hidden/inactive clips', () => {
    expect(evaluateVisualLayers(project, 0.5)).toEqual([])
    const layers = evaluateVisualLayers(project, 2.5)
    expect(layers.map((layer) => layer.clipId)).toEqual(['mainVideo', 'topImage'])
    expect(layers.map((layer) => layer.trackIndex)).toEqual([1, 0])
    const [videoLayer, imageLayer] = layers
    expect(videoLayer).toMatchObject({
      kind: 'video',
      mediaId: 'mv',
      missingMedia: false,
      sourceTimeSec: 3.5,
      opacity: 1,
      sourceSize: { width: 1280, height: 720 },
    })
    expect(videoLayer!.geo?.drawWidth).toBeCloseTo(1280, 6)
    expect(videoLayer!.geo?.drawHeight).toBeCloseTo(720, 6)
    expect(imageLayer).toMatchObject({
      kind: 'image',
      mediaId: 'mi',
      missingMedia: false,
      sourceTimeSec: 0,
      opacity: 0.6,
      sourceSize: { width: 800, height: 600 },
    })
    expect(imageLayer!.opacity).toBe(0.6)
    expect(imageLayer!.geo!.fitScale).toBeCloseTo(1.2, 6)
    expect(imageLayer!.geo!.drawWidth).toBeCloseTo(960, 6)
    expect(imageLayer!.geo!.drawHeight).toBeCloseTo(720, 6)
    expect(imageLayer!.geo!.rect.x).toBeCloseTo(260, 6)
    expect(imageLayer!.geo!.rect.y).toBeCloseTo(50, 6)
    closePoint(imageLayer!.geo!.center, 740, 410)
    expect(imageLayer!.geo!.opacity).toBe(0.6)
    expect(evaluateVisualLayers(project, 2.5).map((layer) => layer.clipId)).not.toContain('hiddenClip')
  })

  it('uses half-open clip boundaries and handles missing media/rotated/clamped source times', () => {
    expect(evaluateVisualLayers(project, 1).map((layer) => layer.clipId)).toEqual(['mainVideo'])
    expect(evaluateVisualLayers(project, 1)[0]!.sourceTimeSec).toBe(2)
    // mainVideo 结束于 5（不含）；topImage 结束于 4；missingClip 从 5 开始
    const at5 = evaluateVisualLayers(project, 5)
    expect(at5.map((layer) => layer.clipId)).toEqual(['missingClip'])
    expect(at5[0]).toMatchObject({
      missingMedia: true,
      media: null,
      sourceSize: null,
      geo: null,
      sourceTimeSec: 0,
    })
    expect(evaluateVisualLayers(project, 3.999).map((layer) => layer.clipId)).toEqual(['mainVideo', 'topImage'])
    expect(evaluateVisualLayers(project, 6.5).map((layer) => layer.clipId)).toEqual(['mainSecond'])
    expect(evaluateVisualLayers(project, 6.5)[0]!.sourceTimeSec).toBeCloseTo(0.5, 6)

    const rotated = evaluateVisualLayers(project, 9.5)
    expect(rotated.map((layer) => layer.clipId)).toEqual(['rotatedClip'])
    expect(rotated[0]!.sourceSize).toEqual({ width: 720, height: 1280 })
    expect(rotated[0]!.geo?.fitScale).toBeCloseTo(720 / 1280, 6)
    expect(rotated[0]!.geo?.drawWidth).toBeCloseTo(405, 6)
    expect(rotated[0]!.geo?.rect.x).toBeCloseTo(640 - 202.5, 6)

    expect(evaluateVisualLayers(project, 10.5)).toEqual([])
    expect(evaluateVisualLayersAtFrame(project, 75).map((layer) => layer.clipId)).toEqual([
      'mainVideo',
      'topImage',
    ])
  })

  it('clamps source time at media duration for oversized clips', () => {
    const oversized = {
      ...project,
      visualTracks: [topTrack],
      visualClips: [makeClip('long', topTrack.id, 'video', 'mv', 8, 5, { sourceIn: 9 })],
    }
    const layer = evaluateVisualLayers(oversized, 10)[0]!
    expect(layer.sourceTimeSec).toBe(10) // sourceIn 9 + 2s 超过源 10s 上限
    expect(layer.geo).not.toBeNull()
  })
})
