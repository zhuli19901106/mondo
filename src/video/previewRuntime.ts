// R2-A：预览运行时（DOM 侧轻量控制器）：PreviewClock + PreviewRenderer + 图片/视频源元素缓存/追帧。
// 预览 UI 只需创建 canvas、传入 project/mediaRuntime 与回调；所有渲染仍走统一求值/合成器。
// 说明：当前时钟默认墙面时钟；后续接入 AudioEngine 时通过 clockOptions.getAudioTimeSec 注入音频主时钟。

import type { Project } from '../audio/Clip'
import type { PreviewBackend, PreviewRenderer } from './previewRenderer'
import { createPreviewRenderer } from './previewRenderer'
import {
  evaluateAllVisualLayers,
  type VisualLayerSpec,
} from './evaluate'
import { sequenceEndSec } from './exportPlan'
import {
  createPreviewClock,
  type PreviewClock,
  type PreviewClockOptions,
  type PreviewLoopRange,
} from './clock'

export interface PreviewImageElementLike {
  src: string
  complete: boolean
  naturalWidth: number
  naturalHeight: number
  onload: (() => void) | null
  onerror: (() => void) | null
}

export interface PreviewVideoElementLike {
  src: string
  muted: boolean
  playsInline?: boolean
  preload?: string
  readyState: number
  videoWidth: number
  videoHeight: number
  duration: number
  currentTime: number
  playbackRate: number
  paused: boolean
  play: () => Promise<void> | void
  pause: () => void
  load?: () => void
  removeAttribute?: (name: string) => void
  addEventListener?: (type: string, listener: (...args: unknown[]) => void) => void
}

export interface PreviewElementFactory {
  createImage: () => PreviewImageElementLike
  createVideo: () => PreviewVideoElementLike
}

export interface PreviewRuntimeStatus {
  backend: PreviewBackend
  layersTotal: number
  layersDrawn: number
  missingLayers: number
  unreadyLayers: number
}

export interface PreviewRuntimeOptions {
  project: Project
  /** mediaId → 渲染 URL（对应 projectStore.visualMediaRuntime，可只有 url） */
  mediaRuntime: Record<string, { url: string }>
  forceCanvas2D?: boolean
  elementFactory?: PreviewElementFactory
  onTime?: (timeSec: number) => void
  onStateChange?: (playing: boolean) => void
  onStatus?: (status: PreviewRuntimeStatus) => void
  onBackend?: (backend: PreviewBackend) => void
  onError?: (message: string) => void
  /** 可选时钟/刷新调度注入（测试或统一 rAF 调度） */
  clockOptions?: Pick<
    PreviewClockOptions,
    'getAudioTimeSec' | 'getWallTimeSec' | 'requestFrame' | 'cancelFrame'
  >
}

interface ImageEntry {
  el: PreviewImageElementLike
  loaded: boolean
  error: boolean
}

interface VideoEntry {
  el: PreviewVideoElementLike
  url: string
  error: boolean
  pendingSeekSec?: number
}

function defaultElementFactory(): PreviewElementFactory {
  return {
    createImage: () => {
      const image = new Image()
      image.crossOrigin = 'anonymous'
      return image as unknown as PreviewImageElementLike
    },
    createVideo: () => {
      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.preload = 'auto'
      video.crossOrigin = 'anonymous'
      return video
    },
  }
}

function isAbortLike(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      ((err as { name?: unknown }).name === 'AbortError' ||
        /abort/i.test(String((err as { message?: unknown }).message ?? ''))),
  )
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

export class PreviewRuntime {
  readonly canvas: HTMLCanvasElement
  readonly renderer: PreviewRenderer
  private readonly options: PreviewRuntimeOptions
  private readonly factory: PreviewElementFactory
  private readonly clock: PreviewClock
  private readonly requestFrame: (cb: (nowMs: number) => void) => number
  private readonly cancelFrame: (handle: number) => void
  private project: Project
  private mediaRuntime: Record<string, { url: string }>
  private readonly images = new Map<string, ImageEntry>()
  private readonly videos = new Map<string, VideoEntry>()
  private readonly reportedImageErrors = new Set<string>()
  private readonly reportedRenderErrors = new Set<string>()
  private refreshHandle: number | null = null
  private lastStatusKey = ''
  private disposed = false
  private webglLost = false

  private constructor(
    canvas: HTMLCanvasElement,
    renderer: PreviewRenderer,
    options: PreviewRuntimeOptions,
  ) {
    this.canvas = canvas
    this.renderer = renderer
    this.options = options
    this.factory = options.elementFactory ?? defaultElementFactory()
    this.project = options.project
    this.mediaRuntime = options.mediaRuntime ?? {}
    const clockFrame = options.clockOptions?.requestFrame
    const clockCancel = options.clockOptions?.cancelFrame
    this.requestFrame =
      clockFrame ??
      ((cb) => {
        if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(cb)
        return setTimeout(() => cb(Date.now()), 16) as unknown as number
      })
    this.cancelFrame =
      clockCancel ??
      ((handle) => {
        if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(handle)
          return
        }
        clearTimeout(handle as unknown as ReturnType<typeof setTimeout>)
      })
    this.clock = createPreviewClock({
      durationSec: Math.max(0, sequenceEndSec(this.project)),
      fps: this.project.canvas?.frameRate ?? 30,
      ...options.clockOptions,
      requestFrame: this.requestFrame,
      cancelFrame: this.cancelFrame,
      onTime: (time) => this.handleTime(time),
      onStateChange: (playing) => this.handlePlaying(playing),
    })
    this.options.onBackend?.(renderer.backend)
  }

  static create(
    canvas: HTMLCanvasElement,
    options: PreviewRuntimeOptions,
  ): PreviewRuntime | null {
    let runtime: PreviewRuntime | null = null
    const renderer = createPreviewRenderer(canvas, {
      forceCanvas2D: options.forceCanvas2D,
      onWebGLContextLost: () => {
        runtime?.handleWebGLContextLost()
      },
      onWebGLContextRestored: () => {
        runtime?.handleWebGLContextRestored()
      },
    })
    if (!renderer) return null
    runtime = new PreviewRuntime(canvas, renderer, options)
    return runtime
  }

  get backend(): PreviewBackend {
    return this.renderer.backend
  }

  getTimeSec(): number {
    return this.clock.getTimeSec()
  }

  isPlaying(): boolean {
    return this.clock.isPlaying()
  }

  isDisposed(): boolean {
    return this.disposed
  }

  play(fromSec?: number): void {
    if (this.disposed) return
    this.clock.play(fromSec)
  }

  pause(): void {
    if (this.disposed) return
    this.clock.pause()
  }

  seek(timeSec: number): void {
    if (this.disposed) return
    this.clock.seek(timeSec)
  }

  stepFrames(deltaFrames: number): void {
    if (this.disposed) return
    this.clock.stepFrames(deltaFrames)
  }

  setLoop(range: PreviewLoopRange | null): void {
    if (this.disposed) return
    this.clock.setLoop(range)
  }

  getLoop(): PreviewLoopRange | null {
    return this.clock.getLoop()
  }

  setProject(project: Project): void {
    if (this.disposed) return
    this.project = project
    this.clock.setDuration(Math.max(0, sequenceEndSec(project)))
    this.refresh()
  }

  setMediaRuntime(mediaRuntime: Record<string, { url: string }>): void {
    if (this.disposed) return
    this.mediaRuntime = mediaRuntime ?? {}
    this.refresh()
  }

  /** 强制立即按当前时钟时间重绘（加载完成/项目变更后调用）。 */
  refresh(): void {
    if (this.disposed || this.webglLost) return
    this.cancelScheduledRefresh()
    this.renderAt(this.clock.getTimeSec())
  }

  private handleTime(timeSec: number): void {
    this.options.onTime?.(timeSec)
    this.renderAt(timeSec)
  }

  private handlePlaying(playing: boolean): void {
    this.options.onStateChange?.(playing)
    if (!playing) {
      for (const entry of this.videos.values()) {
        if (!entry.el.paused) entry.el.pause()
        entry.el.playbackRate = 1
      }
      this.renderAt(this.clock.getTimeSec())
    } else if (!this.webglLost) {
      this.renderAt(this.clock.getTimeSec())
    }
  }

  private handleWebGLContextLost(): void {
    this.webglLost = true
    if (this.clock.isPlaying()) this.clock.pause()
    this.options.onError?.('WebGL 上下文丢失，预览已暂停；可重试或切换兼容渲染')
  }

  private handleWebGLContextRestored(): void {
    this.webglLost = false
    this.reportedRenderErrors.clear()
    this.refresh()
  }

  private reportErrorOnce(key: string, message: string): void {
    if (this.reportedRenderErrors.has(key)) return
    this.reportedRenderErrors.add(key)
    this.options.onError?.(message)
  }

  private mediaUrlFor(layer: VisualLayerSpec): string | null {
    const url = this.mediaRuntime[layer.mediaId]?.url
    return typeof url === 'string' && url.trim() ? url.trim() : null
  }

  private scheduleRefresh(): void {
    if (this.disposed || this.webglLost || this.refreshHandle !== null) return
    this.refreshHandle = this.requestFrame(() => {
      this.refreshHandle = null
      if (this.disposed || this.webglLost) return
      this.renderAt(this.clock.getTimeSec())
    })
  }

  private cancelScheduledRefresh(): void {
    if (this.refreshHandle === null) return
    this.cancelFrame(this.refreshHandle)
    this.refreshHandle = null
  }

  private prepareImage(url: string): ImageEntry {
    let entry = this.images.get(url)
    if (entry) return entry
    const el = this.factory.createImage()
    entry = { el, loaded: false, error: false }
    this.images.set(url, entry)
    el.onload = () => {
      const current = this.images.get(url)
      if (!current) return
      current.loaded = true
      this.scheduleRefresh()
    }
    el.onerror = () => {
      const current = this.images.get(url)
      if (!current) return
      current.error = true
      if (!this.reportedImageErrors.has(url)) {
        this.reportedImageErrors.add(url)
        this.options.onError?.(`图片加载失败：${url}`)
      }
      this.scheduleRefresh()
    }
    el.src = url
    return entry
  }

  private videoSeek(entry: VideoEntry, desired: number): void {
    entry.pendingSeekSec = desired
    const el = entry.el
    if (el.readyState < 1) return
    const maxTime = Number.isFinite(el.duration) && el.duration > 0 ? Math.max(0, el.duration - 0.001) : undefined
    const target = maxTime !== undefined ? clamp(desired, 0, maxTime) : Math.max(0, desired)
    if (Math.abs(el.currentTime - target) > 0.001) {
      try {
        el.currentTime = target
      } catch (err) {
        this.reportErrorOnce(
          `seek:${entry.url}`,
          `视频预览定位失败：${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }
  }

  private prepareVideo(
    layer: VisualLayerSpec,
    url: string,
    timeSec: number,
    playing: boolean,
  ): VideoEntry {
    const key = layer.renderKey ?? layer.clipId
    let entry = this.videos.get(key)
    if (entry && entry.url !== url) {
      this.releaseVideoEntry(entry)
      this.videos.delete(key)
      entry = undefined
    }
    if (!entry) {
      const el = this.factory.createVideo()
      el.muted = true
      el.playsInline = true
      el.preload = 'auto'
      entry = { el, url, error: false }
      this.videos.set(key, entry)
      if (typeof el.addEventListener === 'function') {
        el.addEventListener('loadedmetadata', () => {
          if (entry!.pendingSeekSec !== undefined && !this.clock.isPlaying()) {
            this.videoSeek(entry!, entry!.pendingSeekSec)
          }
          this.scheduleRefresh()
        })
        el.addEventListener('loadeddata', () => this.scheduleRefresh())
        el.addEventListener('seeked', () => this.scheduleRefresh())
        el.addEventListener('error', () => {
          entry!.error = true
          this.reportErrorOnce(`video:${entry!.url}`, `视频加载失败：${entry!.url}`)
          this.scheduleRefresh()
        })
      }
      el.src = url
      el.load?.()
    }
    if (entry.error) return entry
    const el = entry.el
    const desired = Math.max(0, layer.sourceTimeSec)
    entry.pendingSeekSec = desired
    if (playing) {
      if (el.readyState >= 1) {
        const drift = desired - el.currentTime
        if (Math.abs(drift) > 0.25) {
          this.videoSeek(entry, desired)
        } else {
          el.playbackRate = clamp(Math.round((1 + drift * 1.5) * 100) / 100, 0.94, 1.06)
        }
      }
      if (el.paused) {
        try {
          const promise = el.play()
          if (promise && typeof promise.catch === 'function') {
            promise.catch((err: unknown) => {
              if (isAbortLike(err)) return
              entry!.error = true
              this.reportErrorOnce(
                `play:${entry!.url}`,
                `视频预览播放失败：${err instanceof Error ? err.message : String(err)}`,
              )
              this.scheduleRefresh()
            })
          }
        } catch (err) {
          if (!isAbortLike(err)) {
            entry.error = true
            this.reportErrorOnce(
              `play:${entry.url}`,
              `视频预览播放失败：${err instanceof Error ? err.message : String(err)}`,
            )
          }
        }
      }
    } else {
      if (!el.paused) el.pause()
      el.playbackRate = 1
      if (Math.abs(el.currentTime - desired) > 0.001 || el.readyState < 1) {
        this.videoSeek(entry, desired)
      }
    }
    return entry
  }

  private releaseVideoEntry(entry: VideoEntry): void {
    try {
      if (!entry.el.paused) entry.el.pause()
    } catch {
      // 释放阶段暂停失败不影响清理
    }
    try {
      entry.el.removeAttribute?.('src')
      entry.el.load?.()
    } catch {
      // 释放阶段卸载源失败不覆盖主流程
    }
  }

  private releaseInactiveVideos(activeClipIds: Set<string>): void {
    for (const [clipId, entry] of Array.from(this.videos.entries())) {
      if (activeClipIds.has(clipId)) continue
      this.releaseVideoEntry(entry)
      this.videos.delete(clipId)
    }
  }

  private resolveSource(
    layer: VisualLayerSpec,
    activeUrlByClipId: Map<string, string>,
  ): { image: CanvasImageSource; width: number; height: number; version?: string } | null {
    if (layer.kind === 'text' || layer.kind === 'compound') return null
    const key = layer.renderKey ?? layer.clipId
    const url = activeUrlByClipId.get(key)
    if (!url) return null
    if (layer.kind === 'image') {
      const entry = this.images.get(url)
      if (!entry || entry.error) return null
      if (!entry.loaded && !(entry.el.complete && entry.el.naturalWidth > 0)) return null
      if (!(entry.el.naturalWidth > 0 && entry.el.naturalHeight > 0)) return null
      return {
        image: entry.el as unknown as CanvasImageSource,
        width: entry.el.naturalWidth,
        height: entry.el.naturalHeight,
      }
    }
    const entry = this.videos.get(key)
    if (!entry || entry.error) return null
    const el = entry.el
    if (el.readyState < 2 || el.videoWidth <= 0 || el.videoHeight <= 0) return null
    return {
      image: el as unknown as CanvasImageSource,
      width: el.videoWidth,
      height: el.videoHeight,
      version: `${el.currentTime}`,
    }
  }

  private renderAt(timeSec: number): void {
    if (this.disposed || this.webglLost) return
    const project = this.project
    const playing = this.clock.isPlaying()
    const allLayers = evaluateAllVisualLayers(project, timeSec)
    const activeUrlByClipId = new Map<string, string>()
    const activeVideoIds = new Set<string>()
    for (const { layer } of allLayers) {
      if (layer.kind === 'text' || layer.kind === 'adjustment' || layer.kind === 'compound') continue
      const url = this.mediaUrlFor(layer)
      if (!url) continue
      const key = layer.renderKey ?? layer.clipId
      activeUrlByClipId.set(key, url)
      if (layer.missingMedia || !layer.geo) continue
      if (layer.kind === 'image') {
        this.prepareImage(url)
      } else {
        activeVideoIds.add(key)
        this.prepareVideo(layer, url, timeSec, playing)
      }
    }
    this.releaseInactiveVideos(activeVideoIds)
    this.cancelScheduledRefresh()

    let result: ReturnType<PreviewRenderer['render']>
    try {
      result = this.renderer.render(project, timeSec, {
        resolveSource: (layer) => {
          const source = this.resolveSource(layer, activeUrlByClipId)
          if (!source) return null
          return source as ReturnType<Parameters<PreviewRenderer['render']>[2]['resolveSource']>
        },
        isLayerMissing: (layer) =>
          layer.kind === 'text' || layer.kind === 'adjustment' || layer.kind === 'compound'
            ? false
            : !this.mediaUrlFor(layer),
      })
    } catch (err) {
      const message = `预览渲染失败：${err instanceof Error ? err.message : String(err)}`
      if (!this.reportedRenderErrors.has(message)) {
        this.reportedRenderErrors.add(message)
        this.options.onError?.(message)
      }
      return
    }
    const status: PreviewRuntimeStatus = {
      backend: result.backend,
      layersTotal: result.layersTotal,
      layersDrawn: result.layersDrawn,
      missingLayers: result.missingLayers,
      unreadyLayers: result.unreadyLayers,
    }
    const key = JSON.stringify(status)
    if (key !== this.lastStatusKey) {
      this.lastStatusKey = key
      this.options.onStatus?.(status)
    }
    // 暂停/未播放时若还有待加载/定位源，下一次刷新由事件/调度触发；这里仅在仍有未就绪源时兜底一帧
    if (
      !playing &&
      result.unreadyLayers > 0 &&
      this.hasPendingMedia(
        allLayers.map((item) => item.layer),
        activeUrlByClipId,
      )
    ) {
      this.scheduleRefresh()
    }
  }

  private hasPendingMedia(
    layers: VisualLayerSpec[],
    activeUrlByClipId: Map<string, string>,
  ): boolean {
    for (const layer of layers) {
      if (layer.kind === 'text' || layer.kind === 'adjustment' || layer.kind === 'compound') continue
      const key = layer.renderKey ?? layer.clipId
      if (!activeUrlByClipId.has(key)) continue
      if (layer.missingMedia || !layer.geo) continue
      const url = activeUrlByClipId.get(key)!
      if (layer.kind === 'image') {
        const entry = this.images.get(url)
        if (entry && !entry.loaded && !entry.error) return true
      } else {
        const entry = this.videos.get(layer.clipId)
        if (entry && !entry.error && (entry.el.readyState < 2 || entry.el.videoWidth <= 0)) {
          return true
        }
      }
    }
    return false
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.cancelScheduledRefresh()
    for (const entry of this.videos.values()) {
      this.releaseVideoEntry(entry)
    }
    this.videos.clear()
    for (const entry of this.images.values()) {
      entry.el.onload = null
      entry.el.onerror = null
    }
    this.images.clear()
    this.clock.dispose()
    this.renderer.dispose()
  }
}

export function createPreviewRuntime(
  canvas: HTMLCanvasElement,
  options: PreviewRuntimeOptions,
): PreviewRuntime | null {
  return PreviewRuntime.create(canvas, options)
}
