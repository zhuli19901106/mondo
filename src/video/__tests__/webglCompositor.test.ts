import { describe, expect, it, vi } from 'vitest'
import {
  createDefaultCanvas,
  createVisualClip,
  createVisualTrack,
  type SourceMedia,
} from '../model'
import { WebGL2FrameCompositor, createWebGL2Compositor } from '../webglCompositor'

interface FakeShader {
  id: number
  source?: string
}

function makeFakeGl() {
  let nextId = 1
  const shaderSources = new Map<FakeShader, string>()
  const listeners = new Map<string, Array<(event: unknown) => void>>()
  let contextLost = false
  const constants = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    TEXTURE_2D: 0x0de1,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    CLAMP_TO_EDGE: 0x812f,
    LINEAR: 0x2601,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE0: 0x84c0,
    DEPTH_TEST: 0x0b71,
    CULL_FACE: 0x0b44,
    BLEND: 0x0be2,
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    ONE: 1,
    COLOR_BUFFER_BIT: 0x4000,
    TRIANGLE_FAN: 0x0006,
  }
  const gl = {
    ...constants,
    createShader: vi.fn((type: number) => ({ id: nextId++, type }) as FakeShader),
    shaderSource: vi.fn((shader: FakeShader, source: string) => {
      shader.source = source
      shaderSources.set(shader, source)
    }),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => true),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({ id: nextId++ })),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    deleteProgram: vi.fn(),
    getAttribLocation: vi.fn(() => 0),
    getUniformLocation: vi.fn((_program: unknown, name: string) => ({ name })),
    createBuffer: vi.fn(() => ({ id: nextId++ })),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    createTexture: vi.fn(() => ({ id: nextId++ })),
    bindTexture: vi.fn(),
    pixelStorei: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    deleteTexture: vi.fn(),
    deleteBuffer: vi.fn(),
    viewport: vi.fn(),
    disable: vi.fn(),
    enable: vi.fn(),
    blendFuncSeparate: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    useProgram: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    uniform1i: vi.fn(),
    activeTexture: vi.fn(),
    uniformMatrix3fv: vi.fn(),
    uniform4f: vi.fn(),
    uniform2f: vi.fn(),
    uniform1f: vi.fn(),
    drawArrays: vi.fn(),
    isContextLost: vi.fn(() => contextLost),
    addEventListener: vi.fn((type: string, callback: (event: unknown) => void) => {
      const list = listeners.get(type) ?? []
      list.push(callback)
      listeners.set(type, list)
    }),
    removeEventListener: vi.fn((type: string, callback: (event: unknown) => void) => {
      const list = listeners.get(type) ?? []
      listeners.set(
        type,
        list.filter((item) => item !== callback),
      )
    }),
  }
  return {
    gl: gl as unknown as WebGL2RenderingContext,
    spies: gl,
    shaderSources,
    listeners,
    setContextLost: (value: boolean) => {
      contextLost = value
    },
  }
}

function makeFakeCanvas(glOrNull: WebGL2RenderingContext | null) {
  const canvasListeners = new Map<string, Array<(event: unknown) => void>>()
  const canvas = {
    width: 1280,
    height: 720,
    getContext: vi.fn((type: string) => (type === 'webgl2' ? glOrNull : null)),
    addEventListener: vi.fn((type: string, callback: (event: unknown) => void) => {
      const list = canvasListeners.get(type) ?? []
      list.push(callback)
      canvasListeners.set(type, list)
    }),
    removeEventListener: vi.fn((type: string, callback: (event: unknown) => void) => {
      const list = canvasListeners.get(type) ?? []
      canvasListeners.set(
        type,
        list.filter((item) => item !== callback),
      )
    }),
  }
  return { canvas: canvas as unknown as HTMLCanvasElement, raw: canvas, canvasListeners }
}

const canvasSettings = { ...createDefaultCanvas(), width: 1280, height: 720, background: '#112233' }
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
const project = {
  canvas: canvasSettings,
  visualTracks: [topTrack, mainTrack],
  visualClips: [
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
  ],
  media: { mv: videoMedia, mi: imageMedia },
}
const bottomImage = { id: 'bottom-image' } as unknown as CanvasImageSource
const topImage = { id: 'top-image' } as unknown as CanvasImageSource

describe('R2-A WebGL2 compositor', () => {
  it('creates from canvas, resets GL state/background, uploads textures and draws layers with NDC/UV uniforms', () => {
    const fake = makeFakeGl()
    const fakeCanvas = makeFakeCanvas(fake.gl)
    const compositor = createWebGL2Compositor(fakeCanvas.canvas)
    expect(compositor).toBeInstanceOf(WebGL2FrameCompositor)
    expect(fakeCanvas.raw.getContext).toHaveBeenCalledWith(
      'webgl2',
      expect.objectContaining({ alpha: false, premultipliedAlpha: false }),
    )
    expect(fake.spies.bufferData).toHaveBeenCalledWith(
      fake.gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      fake.gl.STATIC_DRAW,
    )

    const resolveSource = vi.fn((layer: { clipId: string }) =>
      layer.clipId === 'top'
        ? { image: topImage, width: 800, height: 600 }
        : { image: bottomImage, width: 640, height: 360, version: 1 },
    )
    const result = compositor!.render(project, 1.5, { resolveSource: resolveSource as never })
    expect(result).toEqual({
      usedWebGL: true,
      layersTotal: 2,
      layersDrawn: 2,
      missingLayers: 0,
      unreadyLayers: 0,
      canvasWidth: 1280,
      canvasHeight: 720,
    })
    expect(resolveSource.mock.calls.map(([layer]) => (layer as { clipId: string }).clipId)).toEqual([
      'bottom',
      'top',
    ])
    expect(fake.spies.viewport).toHaveBeenCalledWith(0, 0, 1280, 720)
    expect(fake.spies.clearColor).toHaveBeenCalledWith(17 / 255, 34 / 255, 51 / 255, 1)
    expect(fake.spies.clear).toHaveBeenCalledWith(fake.gl.COLOR_BUFFER_BIT)
    expect(fake.spies.enable).toHaveBeenCalledWith(fake.gl.BLEND)
    expect(fake.spies.disable).toHaveBeenCalledWith(fake.gl.DEPTH_TEST)
    expect(fake.spies.drawArrays).toHaveBeenCalledTimes(2)
    expect(fake.spies.drawArrays).toHaveBeenCalledWith(fake.gl.TRIANGLE_FAN, 0, 4)
    expect(fake.spies.texImage2D).toHaveBeenCalledTimes(2)
    expect(fake.spies.texImage2D).toHaveBeenNthCalledWith(
      1,
      fake.gl.TEXTURE_2D,
      0,
      fake.gl.RGBA,
      fake.gl.RGBA,
      fake.gl.UNSIGNED_BYTE,
      bottomImage,
    )
    expect(fake.spies.texImage2D).toHaveBeenNthCalledWith(
      2,
      fake.gl.TEXTURE_2D,
      0,
      fake.gl.RGBA,
      fake.gl.RGBA,
      fake.gl.UNSIGNED_BYTE,
      topImage,
    )
    expect(fake.spies.pixelStorei).toHaveBeenCalledWith(fake.gl.UNPACK_FLIP_Y_WEBGL, 0)

    // 底图层：全画布 contain 矩阵 → NDC
    expect(fake.spies.uniformMatrix3fv.mock.calls[0]![2]).toEqual([
      2, 0, 0,
      0, -2, 0,
      -1, 1, 1,
    ])
    expect(fake.spies.uniform4f.mock.calls[0]).toEqual([{ name: 'u_crop' }, 0, 0, 1, 1])
    expect(fake.spies.uniform2f.mock.calls[0]).toEqual([{ name: 'u_flip' }, 0, 0])
    expect(fake.spies.uniform1f.mock.calls[0]).toEqual([{ name: 'u_opacity' }, 1])

    // 顶层：旋转/锚点/缩放矩阵、crop、flipX、opacity
    const topMatrix = fake.spies.uniformMatrix3fv.mock.calls[1]![2] as number[]
    expect(topMatrix[0]).toBeCloseTo(0, 6)
    expect(topMatrix[1]).toBeCloseTo(-4 / 3, 6)
    expect(topMatrix[2]).toBe(0)
    expect(topMatrix[3]).toBeCloseTo(-720 / 1280, 6)
    expect(topMatrix[4]).toBeCloseTo(0, 6)
    expect(topMatrix[5]).toBe(0)
    expect(topMatrix[6]).toBeCloseTo(1840 / 1280 - 1, 6)
    expect(topMatrix[7]).toBeCloseTo(1 - 340 / 720, 6)
    expect(topMatrix[8]).toBe(1)
    expect(fake.spies.uniform4f.mock.calls[1]).toEqual([
      { name: 'u_crop' },
      0.1,
      0.2,
      0.7,
      0.7,
    ])
    expect(fake.spies.uniform2f.mock.calls[1]).toEqual([{ name: 'u_flip' }, 1, 0])
    expect(fake.spies.uniform1f.mock.calls[1]).toEqual([{ name: 'u_opacity' }, 0.6])

    // 再次渲染：版本未变的图片纹理缓存复用；视频版本变化时重新上传
    compositor!.render(project, 1.5, {
      resolveSource: (layer) =>
        layer.clipId === 'top'
          ? { image: topImage, width: 800, height: 600 }
          : { image: bottomImage, width: 640, height: 360, version: 2 },
    })
    expect(fake.spies.createTexture).toHaveBeenCalledTimes(2)
    expect(fake.spies.texImage2D).toHaveBeenCalledTimes(3)
    expect(fake.spies.drawArrays).toHaveBeenCalledTimes(4)

    compositor!.dispose()
    expect(fakeCanvas.raw.removeEventListener).toHaveBeenCalledWith(
      'webglcontextlost',
      expect.any(Function),
    )
    expect(fake.spies.deleteTexture).toHaveBeenCalledTimes(2)
    expect(fake.spies.deleteProgram).toHaveBeenCalled()
    expect(fake.spies.deleteBuffer).toHaveBeenCalled()
    expect(() => compositor!.render(project, 1.5, { resolveSource: () => null })).toThrow(
      /WebGL2 合成器已释放/,
    )
  })

  it('applies basic color filters via shader uniforms and resets them for the next layer', () => {
    const fake = makeFakeGl()
    const fakeCanvas = makeFakeCanvas(fake.gl)
    const compositor = createWebGL2Compositor(fakeCanvas.canvas)
    const filteredProject = {
      ...project,
      visualClips: project.visualClips!.map((clip) =>
        clip.id === 'bottom'
          ? {
              ...clip,
              filters: {
                brightness: 0.2,
                contrast: -0.1,
                saturation: 0.3,
                temperature: 0.1,
                tint: 0.05,
                blur: 0,
                vignette: 0,
                grain: 0,
              },
            }
          : clip,
      ),
    }
    const resolveSource = (layer: { clipId: string }) =>
      layer.clipId === 'top'
        ? { image: topImage, width: 800, height: 600 }
        : { image: bottomImage, width: 640, height: 360 }
    compositor!.render(filteredProject, 1.5, { resolveSource: resolveSource as never })
    const filterCalls = fake.spies.uniform4f.mock.calls.filter(
      (call) => (call[0] as { name?: string })?.name === 'u_filter',
    )
    expect(filterCalls).toHaveLength(2)
    expect(filterCalls[0]).toEqual([{ name: 'u_filter' }, 0.2, -0.1, 0.3, 0.1])
    expect(filterCalls[1]).toEqual([{ name: 'u_filter' }, 0, 0, 0, 0])
    const tintCalls = fake.spies.uniform2f.mock.calls.filter(
      (call) => (call[0] as { name?: string })?.name === 'u_filter2',
    )
    expect(tintCalls).toEqual([
      [{ name: 'u_filter2' }, 0.05, 0],
      [{ name: 'u_filter2' }, 0, 0],
    ])
    compositor!.dispose()
  })

  it('counts missing media and unready sources like the Canvas2D fallback', () => {
    const fake = makeFakeGl()
    const fakeCanvas = makeFakeCanvas(fake.gl)
    const compositor = createWebGL2Compositor(fakeCanvas.canvas)!
    const resolver = vi.fn((layer: { clipId: string }) => {
      if (layer.clipId === 'missing') throw new Error('should not resolve missing media')
      return { image: bottomImage, width: 640, height: 360 }
    })
    const missingResult = compositor.render(project, 4.5, { resolveSource: resolver as never })
    expect(missingResult).toMatchObject({
      usedWebGL: true,
      layersTotal: 2,
      layersDrawn: 1,
      missingLayers: 1,
      unreadyLayers: 0,
    })
    expect(resolver).toHaveBeenCalledTimes(1)

    const unready = compositor.render(project, 1.5, {
      resolveSource: (layer) =>
        layer.clipId === 'top'
          ? null
          : { image: bottomImage, width: 640, height: 360 },
    })
    expect(unready).toMatchObject({ layersTotal: 2, layersDrawn: 1, unreadyLayers: 1 })
    compositor.dispose()
  })

  it('returns null when WebGL2 is unavailable or shader compilation fails', () => {
    const unavailable = makeFakeCanvas(null)
    expect(createWebGL2Compositor(unavailable.canvas)).toBeNull()

    const fake = makeFakeGl()
    fake.spies.getShaderParameter.mockReturnValue(false)
    const fakeCanvas = makeFakeCanvas(fake.gl)
    expect(createWebGL2Compositor(fakeCanvas.canvas)).toBeNull()
    expect(fake.spies.deleteShader).toHaveBeenCalledTimes(2)
  })

  it('notifies context loss/restore listeners, reinitializes resources and refuses render while lost', () => {
    const fake = makeFakeGl()
    const fakeCanvas = makeFakeCanvas(fake.gl)
    const onContextLost = vi.fn()
    const onContextRestored = vi.fn()
    const compositor = createWebGL2Compositor(fakeCanvas.canvas, {
      onContextLost,
      onContextRestored,
    })!
    compositor.render(project, 1.5, {
      resolveSource: (layer) =>
        layer.clipId === 'top'
          ? { image: topImage, width: 800, height: 600 }
          : { image: bottomImage, width: 640, height: 360 },
    })
    expect(fake.spies.texImage2D).toHaveBeenCalledTimes(2)

    // 模拟浏览器 webglcontextlost 事件
    fake.setContextLost(true)
    for (const callback of fakeCanvas.canvasListeners.get('webglcontextlost') ?? []) {
      callback({ preventDefault: vi.fn() })
    }
    expect(onContextLost).toHaveBeenCalledTimes(1)
    expect(() =>
      compositor.render(project, 1.5, { resolveSource: () => null }),
    ).toThrow(/WebGL 上下文已丢失/)

    // 恢复：重新初始化程序/缓冲并清空纹理缓存
    fake.setContextLost(false)
    for (const callback of fakeCanvas.canvasListeners.get('webglcontextrestored') ?? []) {
      callback({})
    }
    expect(onContextRestored).toHaveBeenCalledTimes(1)
    expect(fake.spies.createProgram).toHaveBeenCalledTimes(2)
    const restored = compositor.render(project, 1.5, {
      resolveSource: (layer) =>
        layer.clipId === 'top'
          ? { image: topImage, width: 800, height: 600 }
          : { image: bottomImage, width: 640, height: 360 },
    })
    expect(restored.layersDrawn).toBe(2)
    expect(fake.spies.texImage2D).toHaveBeenCalledTimes(4) // 恢复后重新上传两张纹理
    compositor.dispose()
  })
})
