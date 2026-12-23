// R2-A：导出离线逐帧渲染（Canvas2D + 与预览完全相同的 evaluate/renderFrameToCanvas2D 求值）
// 导出不使用代理；按目标分辨率逐帧定位视频元素到源时间，读取 RGBA 像素交给主进程 FFmpeg frame-pipe。
import type { Project } from '../audio/Clip'
import type { VisualMediaRuntimeEntry } from '../state/projectStore'
import { renderFrameToCanvas2D } from './canvasCompositor'
import { evaluateAllVisualLayers, type VisualLayerSpec } from './evaluate'

export class ExportFrameError extends Error {
  readonly frameIndex: number
  constructor(frameIndex: number, message: string) {
    super(message)
    this.name = 'ExportFrameError'
    this.frameIndex = frameIndex
  }
}

interface ImageEntry {
  el: HTMLImageElement
  loaded: boolean
  promise: Promise<void>
}

interface VideoEntry {
  el: HTMLVideoElement
  url: string
  ready: Promise<void>
}

function waitOnce(target: EventTarget, events: { ok: string[]; error?: string }, timeoutMs: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let settled = false
    const cleanup = () => {
      for (const name of events.ok) target.removeEventListener(name, onOk)
      if (events.error) target.removeEventListener(events.error, onError)
      clearTimeout(timer)
    }
    const finish = (err?: Error) => {
      if (settled) return
      settled = true
      cleanup()
      if (err) reject(err)
      else resolve()
    }
    const onOk = () => finish()
    const onError = () => finish(new Error('媒体加载失败'))
    const timer = setTimeout(() => finish(new Error('媒体加载/定位超时')), timeoutMs)
    for (const name of events.ok) target.addEventListener(name, onOk, { once: true })
    if (events.error) target.addEventListener(events.error, onError, { once: true })
  })
}

export class ExportFrameRenderer {
  readonly width: number
  readonly height: number
  private readonly project: Project
  private readonly mediaRuntime: Record<string, VisualMediaRuntimeEntry>
  private readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D
  private readonly images = new Map<string, ImageEntry>()
  private readonly videos = new Map<string, VideoEntry>()
  private readonly burnText: boolean
  private disposed = false

  constructor(
    project: Project,
    mediaRuntime: Record<string, VisualMediaRuntimeEntry>,
    width: number,
    height: number,
    options: { burnText?: boolean } = {},
  ) {
    this.project = project
    this.mediaRuntime = mediaRuntime
    this.width = width
    this.height = height
    this.burnText = options.burnText !== false
    this.canvas = document.createElement('canvas')
    this.canvas.width = width
    this.canvas.height = height
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('导出渲染上下文不可用（Canvas2D 不可用）')
    this.ctx = ctx
  }

  private ensureImage(url: string, frameIndex: number): Promise<HTMLImageElement> {
    let entry = this.images.get(url)
    if (!entry) {
      const el = new Image()
      el.crossOrigin = 'anonymous'
      const promise = new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          el.onload = null
          el.onerror = null
          clearTimeout(timer)
        }
        const timer = setTimeout(() => {
          cleanup()
          reject(new ExportFrameError(frameIndex, '图片加载超时'))
        }, 15000)
        el.onload = () => {
          cleanup()
          entry!.loaded = true
          resolve()
        }
        el.onerror = () => {
          cleanup()
          reject(new ExportFrameError(frameIndex, '图片加载失败'))
        }
        el.src = url
      })
      entry = { el, loaded: false, promise }
      this.images.set(url, entry)
    }
    return entry.promise.then(() => entry!.el)
  }

  private ensureVideo(clipId: string, url: string, frameIndex: number): Promise<HTMLVideoElement> {
    let entry = this.videos.get(clipId)
    if (!entry || entry.url !== url) {
      if (entry) {
        try {
          entry.el.pause()
          entry.el.removeAttribute('src')
          entry.el.load()
        } catch {
          /* ignore */
        }
      }
      const el = document.createElement('video')
      el.muted = true
      el.playsInline = true
      el.preload = 'auto'
      el.crossOrigin = 'anonymous'
      const ready = new Promise<void>((resolve, reject) => {
        const cleanup = () => {
          el.removeEventListener('loadeddata', onReady)
          el.removeEventListener('error', onError)
          clearTimeout(timer)
        }
        const onReady = () => {
          cleanup()
          resolve()
        }
        const onError = () => {
          cleanup()
          reject(new ExportFrameError(frameIndex, '视频加载失败'))
        }
        const timer = setTimeout(() => {
          cleanup()
          reject(new ExportFrameError(frameIndex, '视频加载超时'))
        }, 20000)
        el.addEventListener('loadeddata', onReady, { once: true })
        el.addEventListener('error', onError, { once: true })
        el.src = url
        el.load()
      })
      entry = { el, url, ready }
      this.videos.set(clipId, entry)
    }
    return entry.ready.then(() => entry!.el)
  }

  private async seekVideo(
    video: HTMLVideoElement,
    targetSec: number,
    frameIndex: number,
  ): Promise<void> {
    if (video.readyState < 2) {
      await waitOnce(video, { ok: ['loadeddata'], error: 'error' }, 15000).catch(() => {
        throw new ExportFrameError(frameIndex, '视频帧尚未就绪')
      })
    }
    const duration = Number.isFinite(video.duration) ? video.duration : 0
    const maxTime = duration > 0 ? Math.max(0, duration - 0.0005) : targetSec
    const target = Math.max(0, Math.min(maxTime, targetSec))
    if (Math.abs(video.currentTime - target) > 0.0005 || video.readyState < 2) {
      await new Promise<void>((resolve, reject) => {
        let settled = false
        const cleanup = () => {
          video.removeEventListener('seeked', onSeeked)
          video.removeEventListener('error', onError)
          clearTimeout(timer)
        }
        const finish = (err?: Error) => {
          if (settled) return
          settled = true
          cleanup()
          if (err) reject(err)
          else resolve()
        }
        const onSeeked = () => finish()
        const onError = () => finish(new ExportFrameError(frameIndex, '视频帧定位失败'))
        const timer = setTimeout(
          () => finish(new ExportFrameError(frameIndex, '视频帧定位超时')),
          15000,
        )
        video.addEventListener('seeked', onSeeked, { once: true })
        video.addEventListener('error', onError, { once: true })
        try {
          video.currentTime = target
        } catch (err) {
          finish(
            new ExportFrameError(
              frameIndex,
              `视频帧定位失败：${err instanceof Error ? err.message : String(err)}`,
            ),
          )
        }
      })
    }
    // 播放中的视频可等待下一帧回调；导出使用暂停元素 seeked 后画布已更新，直接绘制避免每次等超时
    const withRvfc = video as unknown as {
      requestVideoFrameCallback?: (cb: () => void) => number
    }
    if (
      !video.paused &&
      typeof withRvfc.requestVideoFrameCallback === 'function'
    ) {
      await Promise.race([
        new Promise<void>((resolve) => {
          withRvfc.requestVideoFrameCallback!(() => resolve())
        }),
        new Promise<void>((resolve) => setTimeout(resolve, 400)),
      ])
    }
  }

  private async prepareLayers(timeSec: number, frameIndex: number): Promise<VisualLayerSpec[]> {
    const allLayers = evaluateAllVisualLayers(this.project, timeSec)
    const layers = allLayers.filter((item) => item.depth === 0).map((item) => item.layer)
    for (const { layer } of allLayers) {
      if (layer.kind === 'text' || layer.kind === 'adjustment') continue
      if (layer.kind === 'compound') {
        if (layer.missingMedia) {
          throw new ExportFrameError(
            frameIndex,
            `第 ${frameIndex + 1} 帧复合片段引用缺失或存在循环：${layer.clip.name}`,
          )
        }
        continue
      }
      if (layer.missingMedia || !layer.geo) {
        throw new ExportFrameError(
          frameIndex,
          `第 ${frameIndex + 1} 帧媒体缺失或元数据无效：${layer.clip.name}`,
        )
      }
      const url = this.mediaRuntime[layer.mediaId]?.url
      if (!url) {
        throw new ExportFrameError(
          frameIndex,
          `第 ${frameIndex + 1} 帧媒体运行时不可用：${layer.clip.name}`,
        )
      }
      try {
        if (layer.kind === 'image') {
          await this.ensureImage(url, frameIndex)
        } else {
          const video = await this.ensureVideo(layer.renderKey ?? layer.clipId, url, frameIndex)
          await this.seekVideo(video, layer.sourceTimeSec, frameIndex)
        }
      } catch (err) {
        if (err instanceof ExportFrameError) throw err
        throw new ExportFrameError(
          frameIndex,
          `第 ${frameIndex + 1} 帧媒体加载失败（${layer.clip.name}）：${
            err instanceof Error ? err.message : String(err)
          }`,
        )
      }
    }
    return layers
  }

  /** 渲染一帧并返回 top-down RGBA 像素（宽×高×4） */
  async renderFrame(timeSec: number, frameIndex = 0): Promise<Uint8ClampedArray> {
    if (this.disposed) throw new ExportFrameError(frameIndex, '导出帧渲染器已释放')
    await this.prepareLayers(timeSec, frameIndex)
    const result = renderFrameToCanvas2D(this.ctx, this.project, timeSec, {
      width: this.width,
      height: this.height,
      clear: true,
      burnText: this.burnText,
      resolveSource: (layer) => {
        if (layer.kind === 'text' || layer.kind === 'compound') return null
        const url = this.mediaRuntime[layer.mediaId]?.url
        if (!url) return null
        if (layer.kind === 'image') {
          const entry = this.images.get(url)
          if (!entry?.loaded || !entry.el.naturalWidth || !entry.el.naturalHeight) return null
          return {
            image: entry.el,
            width: entry.el.naturalWidth,
            height: entry.el.naturalHeight,
          }
        }
        const entry = this.videos.get(layer.renderKey ?? layer.clipId)
        if (!entry || entry.el.readyState < 2 || entry.el.videoWidth <= 0) return null
        return {
          image: entry.el,
          width: entry.el.videoWidth,
          height: entry.el.videoHeight,
        }
      },
    })
    if (
      result.missingLayers > 0 ||
      result.unreadyLayers > 0 ||
      result.layersDrawn !== result.layersTotal
    ) {
      throw new ExportFrameError(
        frameIndex,
        `第 ${frameIndex + 1} 帧渲染未完成（已绘制 ${result.layersDrawn}/${result.layersTotal}，缺失 ${result.missingLayers}，未就绪 ${result.unreadyLayers}）`,
      )
    }
    const imageData = this.ctx.getImageData(0, 0, this.width, this.height)
    return imageData.data
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const entry of this.images.values()) {
      entry.el.onload = null
      entry.el.onerror = null
      entry.el.src = ''
    }
    this.images.clear()
    for (const entry of this.videos.values()) {
      try {
        entry.el.pause()
        entry.el.removeAttribute('src')
        entry.el.load()
      } catch {
        /* ignore */
      }
    }
    this.videos.clear()
    this.canvas.width = 1
    this.canvas.height = 1
  }
}
