import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createDefaultCanvas, createVisualClip, createVisualTrack } from '../model'
import type { WebGLCompositorRenderOptions, WebGL2FrameCompositor } from '../webglCompositor'

const webglFactory = vi.hoisted(() => ({
  createWebGL2Compositor: vi.fn(),
}))
vi.mock('../webglCompositor', () => ({
  createWebGL2Compositor: webglFactory.createWebGL2Compositor,
}))

import { PreviewRenderer, createPreviewRenderer } from '../previewRenderer'

function makeFake2dContext(width: number, height: number) {
  const calls: Array<{ type: string; args?: unknown[] }> = []
  const ctx = {
    canvas: { width, height },
    fillStyle: '',
    globalAlpha: 1,
    imageSmoothingEnabled: false,
    imageSmoothingQuality: 'low',
    save: vi.fn(() => calls.push({ type: 'save' })),
    restore: vi.fn(() => calls.push({ type: 'restore' })),
    setTransform: vi.fn((...args: unknown[]) => calls.push({ type: 'setTransform', args })),
    transform: vi.fn((...args: unknown[]) => calls.push({ type: 'transform', args })),
    clearRect: vi.fn((...args: unknown[]) => calls.push({ type: 'clearRect', args })),
    fillRect: vi.fn((...args: unknown[]) => calls.push({ type: 'fillRect', args })),
    beginPath: vi.fn(() => calls.push({ type: 'beginPath' })),
    rect: vi.fn((...args: unknown[]) => calls.push({ type: 'rect', args })),
    clip: vi.fn(() => calls.push({ type: 'clip' })),
    drawImage: vi.fn((...args: unknown[]) => calls.push({ type: 'drawImage', args })),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

const project = {
  canvas: { ...createDefaultCanvas(), width: 640, height: 360, background: '#224466' },
  visualTracks: [createVisualTrack(0, 'Main')],
  visualClips: [
    createVisualClip({
      id: 'vc',
      trackId: 'vtrack',
      kind: 'image',
      name: 'img',
      mediaId: 'mi',
      startTime: 0,
      duration: 2,
    }),
  ],
  media: {
    mi: {
      id: 'mi',
      name: 'i.png',
      file: 'media/mi.png',
      kind: 'image' as const,
      duration: 0,
      sampleRate: 0,
      channels: 0,
      storage: 'managed' as const,
      image: { width: 640, height: 360 },
    },
  },
}
// 修正 clip 的 trackId 为实际 track id
project.visualClips[0]!.trackId = project.visualTracks[0]!.id
const imageSource = { id: 'img-src' } as unknown as CanvasImageSource
const resolveSource = () => ({ image: imageSource, width: 640, height: 360 })

function makeCanvas(contexts: {
  webgl2?: WebGL2RenderingContext | null | Error
  '2d'?: CanvasRenderingContext2D | null | Error
}) {
  return {
    width: 640,
    height: 360,
    getContext: vi.fn((type: string) => {
      if (type === 'webgl2') {
        if (contexts.webgl2 instanceof Error) throw contexts.webgl2
        return contexts.webgl2 ?? null
      }
      if (type === '2d') {
        if (contexts['2d'] instanceof Error) throw contexts['2d']
        return contexts['2d'] ?? null
      }
      return null
    }),
  } as unknown as HTMLCanvasElement
}

describe('R2-A PreviewRenderer backend selection and fallback', () => {
  beforeEach(() => {
    webglFactory.createWebGL2Compositor.mockReset()
  })

  it('uses WebGL2 when available, forwards options/resolver and disposes compositor', () => {
    const render = vi.fn((_project: unknown, _time: number, _opts: WebGLCompositorRenderOptions) => ({
      usedWebGL: true,
      layersTotal: 1,
      layersDrawn: 1,
      missingLayers: 0,
      unreadyLayers: 0,
      canvasWidth: 640,
      canvasHeight: 360,
    }))
    const dispose = vi.fn()
    const fakeCompositor = { render, dispose } as unknown as WebGL2FrameCompositor
    webglFactory.createWebGL2Compositor.mockReturnValue(fakeCompositor)
    const canvas = makeCanvas({ webgl2: {} as WebGL2RenderingContext })
    const onLost = vi.fn()
    const onRestored = vi.fn()
    const renderer = createPreviewRenderer(canvas, {
      onWebGLContextLost: onLost,
      onWebGLContextRestored: onRestored,
    })
    expect(renderer).toBeInstanceOf(PreviewRenderer)
    expect(renderer!.backend).toBe('webgl2')
    expect(canvas.getContext).not.toHaveBeenCalledWith('2d')
    expect(webglFactory.createWebGL2Compositor).toHaveBeenCalledWith(canvas, {
      onContextLost: onLost,
      onContextRestored: onRestored,
    })

    const onLayerDrawn = vi.fn()
    const result = renderer!.render(project, 1.2, { resolveSource, onLayerDrawn })
    expect(result).toMatchObject({
      backend: 'webgl2',
      webgl: true,
      layersTotal: 1,
      layersDrawn: 1,
    })
    expect(render).toHaveBeenCalledWith(project, 1.2, { resolveSource, onLayerDrawn })

    renderer!.dispose()
    expect(renderer!.isDisposed()).toBe(true)
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(() => renderer!.render(project, 0, { resolveSource })).toThrow(/已释放/)
    renderer!.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('falls back to Canvas2D when WebGL2 is unavailable/fails or forceCanvas2D is set', () => {
    webglFactory.createWebGL2Compositor.mockReturnValue(null)
    const fake2d = makeFake2dContext(640, 360)
    const canvas = makeCanvas({ webgl2: null, '2d': fake2d.ctx })
    const renderer = createPreviewRenderer(canvas)
    expect(renderer!.backend).toBe('canvas2d')
    const result = renderer!.render(project, 0.5, { resolveSource })
    expect(result).toEqual({
      backend: 'canvas2d',
      webgl: false,
      layersTotal: 1,
      layersDrawn: 1,
      missingLayers: 0,
      unreadyLayers: 0,
      canvasWidth: 640,
      canvasHeight: 360,
    })
    expect(fake2d.calls.some((call) => call.type === 'fillRect')).toBe(true)
    expect(fake2d.calls.some((call) => call.type === 'drawImage')).toBe(true)
    renderer!.dispose()
    expect(webglFactory.createWebGL2Compositor).toHaveBeenCalledTimes(1)

    // forceCanvas2D 不尝试 WebGL2
    webglFactory.createWebGL2Compositor.mockClear()
    const forcedCanvas = makeCanvas({ webgl2: {} as WebGL2RenderingContext, '2d': fake2d.ctx })
    const forced = createPreviewRenderer(forcedCanvas, { forceCanvas2D: true })
    expect(forced!.backend).toBe('canvas2d')
    expect(webglFactory.createWebGL2Compositor).not.toHaveBeenCalled()
    forced!.dispose()

    // WebGL 工厂抛异常也回退 Canvas2D
    webglFactory.createWebGL2Compositor.mockImplementation(() => {
      throw new Error('webgl init failed')
    })
    const throwingCanvas = makeCanvas({ '2d': fake2d.ctx })
    const rescued = createPreviewRenderer(throwingCanvas)
    expect(rescued!.backend).toBe('canvas2d')
    rescued!.dispose()
  })

  it('returns null when neither WebGL2 nor Canvas2D is available', () => {
    webglFactory.createWebGL2Compositor.mockReturnValue(null)
    const canvas = makeCanvas({ webgl2: null, '2d': null })
    expect(createPreviewRenderer(canvas)).toBeNull()

    webglFactory.createWebGL2Compositor.mockReturnValue(null)
    const throwing2d = makeCanvas({ webgl2: null, '2d': new Error('2d blocked') })
    expect(createPreviewRenderer(throwing2d)).toBeNull()
  })
})
