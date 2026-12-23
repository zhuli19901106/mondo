import { describe, expect, it, vi } from 'vitest'
import {
  createDefaultCanvas,
  createVisualClip,
  createVisualTrack,
  type SourceMedia,
} from '../model'
import {
  canvasImageSourceSize,
  renderFrameToCanvas2D,
  type FrameLayerSource,
} from '../canvasCompositor'

interface FakeEvent {
  type: string
  args?: unknown[]
  fillStyle?: string
  globalAlpha?: number
}

function makeFakeContext(width: number, height: number) {
  const events: FakeEvent[] = []
  let fillStyle = '#000000'
  let globalAlpha = 1
  const ctx = {
    canvas: { width, height },
    get fillStyle() {
      return fillStyle
    },
    set fillStyle(value: string) {
      fillStyle = value
    },
    get globalAlpha() {
      return globalAlpha
    },
    set globalAlpha(value: number) {
      globalAlpha = value
    },
    imageSmoothingEnabled: false,
    imageSmoothingQuality: 'low',
    save: vi.fn(() => events.push({ type: 'save' })),
    restore: vi.fn(() => events.push({ type: 'restore' })),
    setTransform: vi.fn((...args: unknown[]) => events.push({ type: 'setTransform', args })),
    transform: vi.fn((...args: unknown[]) => events.push({ type: 'transform', args })),
    clearRect: vi.fn((...args: unknown[]) => events.push({ type: 'clearRect', args })),
    fillRect: vi.fn((...args: unknown[]) =>
      events.push({ type: 'fillRect', args, fillStyle }),
    ),
    beginPath: vi.fn(() => events.push({ type: 'beginPath' })),
    rect: vi.fn((...args: unknown[]) => events.push({ type: 'rect', args })),
    clip: vi.fn(() => events.push({ type: 'clip' })),
    drawImage: vi.fn((...args: unknown[]) =>
      events.push({ type: 'drawImage', args, globalAlpha }),
    ),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, events }
}

const canvas = { ...createDefaultCanvas(), width: 1280, height: 720, background: '#112233' }
const videoMedia: SourceMedia = {
  id: 'mv',
  name: 'v.mp4',
  file: 'media/mv.mp4',
  kind: 'video',
  duration: 5,
  sampleRate: 48000,
  channels: 2,
  storage: 'managed',
  video: { width: 640, height: 360, hasAudio: true, durationSec: 5 },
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
  image: { width: 800, height: 600 },
}
const topTrack = createVisualTrack(0, 'Top')
const mainTrack = createVisualTrack(1, 'Main')
const clips = [
  createVisualClip({
    id: 'bottom',
    trackId: mainTrack.id,
    kind: 'video',
    name: 'bottom',
    mediaId: 'mv',
    startTime: 0,
    duration: 5,
  }),
  createVisualClip({
    id: 'top',
    trackId: topTrack.id,
    kind: 'image',
    name: 'top',
    mediaId: 'mi',
    startTime: 1,
    duration: 2,
    transform: {
      x: 100,
      y: 50,
      scale: 0.5,
      rotation: 90,
      opacity: 0.6,
      crop: { left: 0.1, top: 0.2, right: 0.2, bottom: 0.1 },
      flipX: true,
    },
  }),
  createVisualClip({
    id: 'missing',
    trackId: topTrack.id,
    kind: 'video',
    name: 'missing',
    mediaId: 'missing-media',
    startTime: 4,
    duration: 1,
  }),
]
const project = {
  canvas,
  visualTracks: [topTrack, mainTrack],
  visualClips: clips,
  media: { mv: videoMedia, mi: imageMedia },
}
const bottomImage = { id: 'bottom-image' } as unknown as CanvasImageSource
const topImage = { id: 'top-image' } as unknown as CanvasImageSource
const bottomSource: FrameLayerSource = { image: bottomImage, width: 640, height: 360 }
const topSource: FrameLayerSource = { image: topImage, width: 800, height: 600 }

describe('R2-A Canvas2D compositor (shared geometry fallback)', () => {
  it('draws background and active layers back-to-front with crop/flip/rotation/opacity matrix', () => {
    const { ctx, events } = makeFakeContext(1280, 720)
    const resolveSource = vi.fn((layer: { clipId: string }) =>
      layer.clipId === 'top' ? topSource : bottomSource,
    )
    const result = renderFrameToCanvas2D(ctx, project, 1.5, { resolveSource })
    expect(result).toEqual({
      layersTotal: 2,
      layersDrawn: 2,
      missingLayers: 0,
      unreadyLayers: 0,
      canvasWidth: 1280,
      canvasHeight: 720,
    })
    expect(resolveSource).toHaveBeenCalledTimes(2)
    expect(resolveSource.mock.calls.map(([layer]) => layer.clipId)).toEqual(['bottom', 'top'])

    const backgroundFill = events.find((event) => event.type === 'fillRect')
    expect(backgroundFill).toMatchObject({
      args: [0, 0, 1280, 720],
      fillStyle: '#112233',
    })
    expect(events.find((event) => event.type === 'clearRect')?.args).toEqual([0, 0, 1280, 720])

    const drawCalls = events.filter((event) => event.type === 'drawImage')
    expect(drawCalls).toHaveLength(2)
    expect(drawCalls[0]).toMatchObject({
      args: [bottomImage, 0, 0, 640, 360, 0, 0, 640, 360],
      globalAlpha: 1,
    })
    expect(drawCalls[1]).toMatchObject({
      args: [topImage, 80, 120, 560, 420, 0, 0, 560, 420],
      globalAlpha: 0.6,
    })

    const transforms = events.filter((event) => event.type === 'transform')
    expect(transforms).toHaveLength(2)
    expect(transforms[0]!.args).toEqual([2, 0, 0, 2, 0, 0])
    const topTransform = transforms[1]!.args as number[]
    // flipX + crop → 源裁剪像素到画布像素矩阵（与 evaluate.computeLayerGeometry 一致）
    expect(topTransform[0]).toBeCloseTo(0, 6)
    expect(topTransform[1]).toBeCloseTo(-480 / 560, 6)
    expect(topTransform[2]).toBeCloseTo(-360 / 420, 6)
    expect(topTransform[3]).toBeCloseTo(0, 6)
    expect(topTransform[4]).toBeCloseTo(920, 6)
    expect(topTransform[5]).toBeCloseTo(650, 6)

    // 每层 save/restore 配对；clip 逻辑画布范围
    expect(events.filter((event) => event.type === 'save')).toHaveLength(3)
    expect(events.filter((event) => event.type === 'restore')).toHaveLength(3)
    expect(events.filter((event) => event.type === 'rect').map((event) => event.args)).toEqual([
      [0, 0, 1280, 720],
      [0, 0, 1280, 720],
    ])
  })

  it('counts runtime-missing layers via isLayerMissing as missing instead of unready', () => {
    const { ctx, events } = makeFakeContext(1280, 720)
    const resolveSource = vi.fn((layer: { clipId: string }) =>
      layer.clipId === 'top' ? topSource : bottomSource,
    )
    const result = renderFrameToCanvas2D(ctx, project, 1.5, {
      resolveSource,
      isLayerMissing: (layer) => layer.clipId === 'top',
    })
    expect(result).toMatchObject({
      layersTotal: 2,
      layersDrawn: 1,
      missingLayers: 1,
      unreadyLayers: 0,
    })
    expect(resolveSource).toHaveBeenCalledTimes(1)
    expect(events.filter((event) => event.type === 'drawImage')).toHaveLength(1)
  })

  it('maps logical canvas to scaled output pixels and supports clear=false', () => {
    const { ctx, events } = makeFakeContext(640, 360)
    const result = renderFrameToCanvas2D(ctx, project, 1.5, {
      width: 640,
      height: 360,
      clear: false,
      resolveSource: (layer) => (layer.clipId === 'top' ? topSource : bottomSource),
    })
    expect(result).toMatchObject({
      canvasWidth: 640,
      canvasHeight: 360,
      layersDrawn: 2,
    })
    expect(events.some((event) => event.type === 'clearRect')).toBe(false)
    expect(events.find((event) => event.type === 'fillRect')?.args).toEqual([0, 0, 640, 360])
    const transforms = events.filter((event) => event.type === 'setTransform')
    // 背景 identity + 每层逻辑画布缩放 0.5
    expect(transforms.map((event) => event.args)).toEqual([
      [1, 0, 0, 1, 0, 0],
      [0.5, 0, 0, 0.5, 0, 0],
      [0.5, 0, 0, 0.5, 0, 0],
    ])
  })

  it('counts missing-media and unready layers separately without calling resolver for missing media', () => {
    const missingCtx = makeFakeContext(1280, 720)
    const resolver = vi.fn((layer: { clipId: string }) => {
      if (layer.clipId === 'missing') throw new Error('should not resolve missing media')
      return bottomSource
    })
    const atMissing = renderFrameToCanvas2D(missingCtx.ctx, project, 4.5, {
      resolveSource: resolver as never,
    })
    expect(atMissing).toMatchObject({
      layersTotal: 2,
      layersDrawn: 1,
      missingLayers: 1,
      unreadyLayers: 0,
    })
    expect(resolver).toHaveBeenCalledTimes(1)
    expect(resolver.mock.calls[0]![0].clipId).toBe('bottom')

    const unreadyCtx = makeFakeContext(1280, 720)
    const drawn: string[] = []
    const atUnready = renderFrameToCanvas2D(unreadyCtx.ctx, project, 1.5, {
      resolveSource: (layer) =>
        layer.clipId === 'top' ? null : bottomSource,
      onLayerDrawn: (layer) => drawn.push(layer.clipId),
    })
    expect(atUnready).toMatchObject({
      layersTotal: 2,
      layersDrawn: 1,
      missingLayers: 0,
      unreadyLayers: 1,
    })
    expect(drawn).toEqual(['bottom'])
    expect(unreadyCtx.events.filter((event) => event.type === 'drawImage')).toHaveLength(1)
  })

  it('derives intrinsic size from video/image/canvas-like sources', () => {
    expect(canvasImageSourceSize(null)).toBeNull()
    expect(canvasImageSourceSize({} as CanvasImageSource)).toBeNull()
    expect(
      canvasImageSourceSize({ videoWidth: 640, videoHeight: 360 } as unknown as CanvasImageSource),
    ).toEqual({ width: 640, height: 360 })
    expect(
      canvasImageSourceSize({ naturalWidth: 800, naturalHeight: 600 } as unknown as CanvasImageSource),
    ).toEqual({ width: 800, height: 600 })
    expect(
      canvasImageSourceSize({ width: 320, height: 180 } as unknown as CanvasImageSource),
    ).toEqual({ width: 320, height: 180 })
    expect(
      canvasImageSourceSize({ videoWidth: 0, videoHeight: 0, width: 50, height: 40 } as unknown as CanvasImageSource),
    ).toEqual({ width: 50, height: 40 })
  })
})
