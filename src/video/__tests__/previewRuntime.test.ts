import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createDefaultCanvas,
  createVisualClip,
  createVisualTrack,
  type SourceMedia,
  type VisualClip,
} from '../model'

const rendererMock = vi.hoisted(() => ({ createPreviewRenderer: vi.fn() }))
vi.mock('../previewRenderer', () => ({
  createPreviewRenderer: rendererMock.createPreviewRenderer,
}))

import { evaluateVisualLayers } from '../evaluate'
import {
  PreviewRuntime,
  createPreviewRuntime,
  type PreviewImageElementLike,
  type PreviewRuntimeStatus,
  type PreviewVideoElementLike,
} from '../previewRuntime'

function createScheduler() {
  let nextId = 1
  const pending = new Map<number, (nowMs: number) => void>()
  const requestFrame = vi.fn((cb: (nowMs: number) => void) => {
    const id = nextId++
    pending.set(id, cb)
    return id
  })
  const cancelFrame = vi.fn((id: number) => {
    pending.delete(id)
  })
  return {
    requestFrame,
    cancelFrame,
    pendingCount: () => pending.size,
    flush: () => {
      const entries = [...pending.entries()]
      pending.clear()
      for (const [, cb] of entries) cb(0)
    },
  }
}

function makeFakeElements() {
  const images: PreviewImageElementLike[] = []
  const videos: Array<
    PreviewVideoElementLike & {
      play: ReturnType<typeof vi.fn>
      pause: ReturnType<typeof vi.fn>
      load: ReturnType<typeof vi.fn>
      removeAttribute: ReturnType<typeof vi.fn>
    }
  > = []
  const factory = {
    createImage: () => {
      const img: PreviewImageElementLike = {
        src: '',
        complete: false,
        naturalWidth: 0,
        naturalHeight: 0,
        onload: null,
        onerror: null,
      }
      images.push(img)
      return img
    },
    createVideo: () => {
      let paused = true
      const video = {
        src: '',
        muted: false,
        playsInline: false,
        preload: '',
        readyState: 0,
        videoWidth: 0,
        videoHeight: 0,
        duration: 5,
        currentTime: 0,
        playbackRate: 1,
        get paused() {
          return paused
        },
        set paused(value: boolean) {
          paused = value
        },
        play: vi.fn(() => {
          paused = false
          return Promise.resolve()
        }),
        pause: vi.fn(() => {
          paused = true
        }),
        load: vi.fn(),
        removeAttribute: vi.fn((name: string) => {
          if (name === 'src') video.src = ''
        }),
      }
      videos.push(video)
      return video
    },
  }
  return { images, videos, factory }
}

function makeRenderer(backend: 'webgl2' | 'canvas2d' = 'webgl2', failRender?: Error) {
  const resolved: Array<{ clipId: string; width: number; height: number; version?: string }> = []
  const render = vi.fn(
    (
      project: Parameters<typeof evaluateVisualLayers>[0],
      timeSec: number,
      options: {
        resolveSource: (layer: ReturnType<typeof evaluateVisualLayers>[number]) => {
          image: unknown
          width: number
          height: number
          version?: string
        } | null
      },
    ) => {
      if (failRender) throw failRender
      const layers = evaluateVisualLayers(project, timeSec)
      let drawn = 0
      let missing = 0
      let unready = 0
      for (const layer of layers) {
        if (layer.missingMedia || !layer.geo) {
          missing += 1
          continue
        }
        const source = options.resolveSource(layer)
        if (!source) {
          unready += 1
          continue
        }
        drawn += 1
        resolved.push({
          clipId: layer.clipId,
          width: source.width,
          height: source.height,
          version: source.version,
        })
      }
      return {
        backend,
        webgl: backend === 'webgl2',
        layersTotal: layers.length,
        layersDrawn: drawn,
        missingLayers: missing,
        unreadyLayers: unready,
        canvasWidth: 640,
        canvasHeight: 360,
      }
    },
  )
  const dispose = vi.fn()
  return { renderer: { backend, render, dispose }, render, dispose, resolved }
}

const canvas = { width: 640, height: 360 } as unknown as HTMLCanvasElement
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

function makeProject(clips?: VisualClip[]) {
  const track = createVisualTrack(0, 'Main')
  const project = {
    name: 'Preview',
    sampleRate: 48000,
    tempo: 120,
    masterGain: 1,
    timeSignature: '4/4' as const,
    key: { root: 'C' as const, mode: 'major' as const },
    tracks: [],
    clips: [],
    media: { mi: imageMedia, mv: videoMedia },
    canvas: { ...createDefaultCanvas(), width: 640, height: 360, frameRate: 30 },
    visualTracks: [track],
    visualClips:
      clips ??
      [
        createVisualClip({
          id: 'imgClip',
          trackId: track.id,
          kind: 'image',
          name: 'img',
          mediaId: 'mi',
          startTime: 0,
          duration: 2,
        }),
        createVisualClip({
          id: 'vidClip',
          trackId: track.id,
          kind: 'video',
          name: 'vid',
          mediaId: 'mv',
          startTime: 2,
          duration: 3,
          sourceIn: 0.5,
        }),
      ],
  }
  return project
}

const mediaRuntime = {
  mi: { url: 'mondo-media://media/img-token' },
  mv: { url: 'mondo-media://media/vid-token' },
}

describe('R2-A PreviewRuntime media cache, video sync and lifecycle', () => {
  beforeEach(() => {
    rendererMock.createPreviewRenderer.mockReset()
  })

  it('loads images via element factory, renders when loaded, reports status/missing/errors and schedules refresh', () => {
    const mock = makeRenderer('webgl2')
    rendererMock.createPreviewRenderer.mockReturnValue(mock.renderer)
    const scheduler = createScheduler()
    const elements = makeFakeElements()
    const statuses: PreviewRuntimeStatus[] = []
    const errors: string[] = []
    const backends: string[] = []
    const times: number[] = []
    const states: boolean[] = []
    const runtime = createPreviewRuntime(canvas, {
      project: makeProject(),
      mediaRuntime,
      elementFactory: elements.factory,
      clockOptions: {
        getWallTimeSec: () => 100,
        requestFrame: scheduler.requestFrame,
        cancelFrame: scheduler.cancelFrame,
      },
      onBackend: (backend) => backends.push(backend),
      onStatus: (status) => statuses.push(status),
      onError: (message) => errors.push(message),
      onTime: (time) => times.push(time),
      onStateChange: (playing) => states.push(playing),
    })
    expect(runtime).toBeInstanceOf(PreviewRuntime)
    expect(backends).toEqual(['webgl2'])
    expect(runtime!.backend).toBe('webgl2')
    expect(rendererMock.createPreviewRenderer).toHaveBeenCalledWith(
      canvas,
      expect.objectContaining({ forceCanvas2D: undefined }),
    )

    runtime!.refresh()
    expect(elements.images).toHaveLength(1)
    expect(elements.images[0]!.src).toBe('mondo-media://media/img-token')
    expect(mock.render).toHaveBeenCalledTimes(1)
    expect(statuses[statuses.length - 1]).toEqual({
      backend: 'webgl2',
      layersTotal: 1,
      layersDrawn: 0,
      missingLayers: 0,
      unreadyLayers: 1,
    })
    expect(scheduler.pendingCount()).toBe(1) // 等待图片/轮询刷新

    const img = elements.images[0]!
    img.complete = true
    img.naturalWidth = 800
    img.naturalHeight = 600
    img.onload?.()
    scheduler.flush()
    expect(mock.resolved).toEqual([{ clipId: 'imgClip', width: 800, height: 600, version: undefined }])
    expect(statuses[statuses.length - 1]).toMatchObject({
      layersDrawn: 1,
      unreadyLayers: 0,
    })
    expect(scheduler.pendingCount()).toBe(0)

    // 缺失媒体：不创建图片元素，计 missingLayers，不循环刷新
    const missingProject = makeProject([
      {
        ...createVisualClip({
          id: 'missingClip',
          trackId: 'vtrack_missing',
          kind: 'video',
          name: 'missing',
          mediaId: 'missing-media',
          startTime: 0,
          duration: 1,
        }),
      },
    ])
    const missingTrack = { id: 'vtrack_missing', kind: 'video' as const, name: 'Main' }
    missingProject.visualTracks = [missingTrack]
    missingProject.visualClips[0]!.trackId = missingTrack.id
    runtime!.setProject(missingProject)
    expect(statuses[statuses.length - 1]).toMatchObject({
      layersTotal: 1,
      layersDrawn: 0,
      missingLayers: 1,
      unreadyLayers: 0,
    })
    expect(scheduler.pendingCount()).toBe(0)

    // 图片加载失败：回调一次错误
    const badProject = makeProject()
    runtime!.setProject(badProject)
    const badImg = elements.images[0]!
    badImg.complete = false
    badImg.naturalWidth = 0
    badImg.onload = () => {}
    runtime!.refresh()
    const errImg = elements.images[elements.images.length - 1]!
    errImg.onerror?.()
    errImg.onerror?.()
    expect(errors.filter((message) => message.startsWith('图片加载失败')).length).toBe(1)

    runtime!.dispose()
    expect(runtime!.isDisposed()).toBe(true)
    expect(mock.dispose).toHaveBeenCalledTimes(1)
    expect(scheduler.pendingCount()).toBe(0)
  })

  it('syncs video elements for paused seek/playbackRate drift/seek fallback/pause and releases inactive sources', () => {
    const mock = makeRenderer('webgl2')
    rendererMock.createPreviewRenderer.mockReturnValue(mock.renderer)
    const scheduler = createScheduler()
    const elements = makeFakeElements()
    let wall = 100
    const runtime = createPreviewRuntime(canvas, {
      project: makeProject(),
      mediaRuntime,
      elementFactory: elements.factory,
      clockOptions: {
        getWallTimeSec: () => wall,
        requestFrame: scheduler.requestFrame,
        cancelFrame: scheduler.cancelFrame,
      },
    })!
    runtime.seek(2.5)
    expect(elements.videos).toHaveLength(1)
    const video = elements.videos[0]!
    expect(video).toMatchObject({
      src: 'mondo-media://media/vid-token',
      muted: true,
      playsInline: true,
      preload: 'auto',
      playbackRate: 1,
      paused: true,
    })
    expect(video.load).toHaveBeenCalled()
    expect(mock.resolved).toEqual([]) // readyState 0 → unready

    // 元数据就绪后暂停定位到 sourceTime = sourceIn + (2.5 - startTime) = 1.0
    video.readyState = 2
    video.videoWidth = 640
    video.videoHeight = 360
    video.duration = 5
    runtime.refresh()
    expect(video.currentTime).toBeCloseTo(1.0, 6)
    expect(mock.resolved).toEqual([
      { clipId: 'vidClip', width: 640, height: 360, version: '1' },
    ])

    runtime.seek(3.5)
    expect(video.currentTime).toBeCloseTo(2.0, 6)

    runtime.play()
    expect(mock.render).toHaveBeenCalled()
    expect(video.play).toHaveBeenCalledTimes(1)
    expect(video.paused).toBe(false)
    expect(scheduler.pendingCount()).toBeGreaterThan(0)

    // 视频稍滞后 0.2s（<=0.25s）→ playbackRate 微调至上限 1.06
    wall = 100.2
    scheduler.flush()
    expect(video.playbackRate).toBe(1.06)

    // 大漂移 >0.25s → 直接 seek 到期望源时间（wall=100.4 → 时间 3.9 → 源时间 2.4）
    video.currentTime = 1
    video.paused = false
    wall = 100.4
    scheduler.flush()
    expect(video.currentTime).toBeCloseTo(2.4, 6)

    runtime.pause()
    expect(video.paused).toBe(true)
    expect(video.playbackRate).toBe(1)
    expect(runtime.isPlaying()).toBe(false)

    // 离开视频片段 → 释放视频元素（pause/removeAttribute src/load）
    runtime.seek(0.5)
    expect(video.pause.mock.calls.length).toBeGreaterThan(0)
    expect(video.removeAttribute).toHaveBeenCalledWith('src')
    expect(video.src).toBe('')
    // 再次进入片段重新创建元素
    runtime.seek(2.5)
    expect(elements.videos).toHaveLength(2)

    runtime.dispose()
    expect(elements.videos[1]!.removeAttribute).toHaveBeenCalledWith('src')
    expect(mock.dispose).toHaveBeenCalled()
  })

  it('handles WebGL context lost/restored callbacks, render errors and null renderer', () => {
    const scheduler = createScheduler()
    const errors: string[] = []
    const mock = makeRenderer('webgl2')
    rendererMock.createPreviewRenderer.mockReturnValue(mock.renderer)
    const runtime = createPreviewRuntime(canvas, {
      project: makeProject(),
      mediaRuntime,
      elementFactory: makeFakeElements().factory,
      clockOptions: { requestFrame: scheduler.requestFrame, cancelFrame: scheduler.cancelFrame },
      onError: (message) => errors.push(message),
    })!
    const options = rendererMock.createPreviewRenderer.mock.calls[0]![1] as {
      onWebGLContextLost: () => void
      onWebGLContextRestored: () => void
    }
    runtime.play()
    const callsBefore = mock.render.mock.calls.length
    options.onWebGLContextLost()
    expect(errors.some((message) => message.includes('WebGL 上下文丢失'))).toBe(true)
    expect(runtime.isPlaying()).toBe(false)
    runtime.refresh()
    expect(mock.render.mock.calls.length).toBe(callsBefore)
    options.onWebGLContextRestored()
    expect(mock.render.mock.calls.length).toBeGreaterThan(callsBefore)

    const failing = makeRenderer('canvas2d', new Error('boom'))
    rendererMock.createPreviewRenderer.mockReturnValue(failing.renderer)
    const runtime2 = createPreviewRuntime(canvas, {
      project: makeProject(),
      mediaRuntime,
      elementFactory: makeFakeElements().factory,
      clockOptions: { requestFrame: scheduler.requestFrame, cancelFrame: scheduler.cancelFrame },
      onError: (message) => errors.push(message),
    })!
    runtime2.refresh()
    runtime2.refresh()
    expect(errors.filter((message) => message.includes('预览渲染失败：boom')).length).toBe(1)

    rendererMock.createPreviewRenderer.mockReturnValue(null)
    expect(
      createPreviewRuntime(canvas, { project: makeProject(), mediaRuntime }),
    ).toBeNull()
    runtime.dispose()
    runtime2.dispose()
  })
})
