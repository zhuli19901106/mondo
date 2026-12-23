// R2-A：预览渲染器门面（自动选择 WebGL2，失败回退 Canvas2D；统一统计/释放/上下文回调）。
// 预览组件只需持有一个 canvas + PreviewRenderer；导出/离线渲染可复用相同求值与合成器。

import type { VisualEvaluationProject } from './evaluate'
import {
  renderFrameToCanvas2D,
  type RenderFrameResult,
} from './canvasCompositor'
import {
  createWebGL2Compositor,
  type WebGL2FrameCompositor,
  type WebGLCompositorRenderOptions,
  type WebGLCompositorRenderResult,
} from './webglCompositor'

export type PreviewBackend = 'webgl2' | 'canvas2d'

export interface PreviewRendererCreateOptions {
  /** 强制 Canvas2D 兼容路径（诊断/回退/测试） */
  forceCanvas2D?: boolean
  onWebGLContextLost?: () => void
  onWebGLContextRestored?: () => void
}

export interface PreviewRenderOptions extends WebGLCompositorRenderOptions {
  width?: number
  height?: number
  clear?: boolean
}

export interface PreviewFrameRenderResult extends RenderFrameResult {
  backend: PreviewBackend
  webgl: boolean
}

export class PreviewRenderer {
  readonly canvas: HTMLCanvasElement
  readonly backend: PreviewBackend
  private webgl: WebGL2FrameCompositor | null
  private ctx2d: CanvasRenderingContext2D | null
  private disposed = false

  private constructor(
    canvas: HTMLCanvasElement,
    backend: PreviewBackend,
    webgl: WebGL2FrameCompositor | null,
    ctx2d: CanvasRenderingContext2D | null,
  ) {
    this.canvas = canvas
    this.backend = backend
    this.webgl = webgl
    this.ctx2d = ctx2d
  }

  /** 创建渲染器：优先 WebGL2；不可用/失败则尝试 Canvas2D；都不可用返回 null。 */
  static create(
    canvas: HTMLCanvasElement,
    options: PreviewRendererCreateOptions = {},
  ): PreviewRenderer | null {
    if (!options.forceCanvas2D) {
      let webgl: WebGL2FrameCompositor | null = null
      try {
        webgl = createWebGL2Compositor(canvas, {
          onContextLost: options.onWebGLContextLost,
          onContextRestored: options.onWebGLContextRestored,
        })
      } catch {
        webgl = null
      }
      if (webgl) return new PreviewRenderer(canvas, 'webgl2', webgl, null)
    }
    let ctx2d: CanvasRenderingContext2D | null = null
    try {
      ctx2d = canvas.getContext('2d') as CanvasRenderingContext2D | null
    } catch {
      ctx2d = null
    }
    if (!ctx2d) return null
    return new PreviewRenderer(canvas, 'canvas2d', null, ctx2d)
  }

  isDisposed(): boolean {
    return this.disposed
  }

  render(
    project: VisualEvaluationProject,
    timeSec: number,
    options: PreviewRenderOptions,
  ): PreviewFrameRenderResult {
    if (this.disposed) throw new Error('预览渲染器已释放')
    if (this.backend === 'webgl2' && this.webgl) {
      const result: WebGLCompositorRenderResult = this.webgl.render(project, timeSec, {
        resolveSource: options.resolveSource,
        onLayerDrawn: options.onLayerDrawn,
        isLayerMissing: options.isLayerMissing,
      })
      return { ...result, backend: 'webgl2', webgl: true }
    }
    if (!this.ctx2d) throw new Error('Canvas2D 渲染上下文不可用')
    const result = renderFrameToCanvas2D(this.ctx2d, project, timeSec, {
      width: options.width,
      height: options.height,
      clear: options.clear,
      resolveSource: options.resolveSource,
      onLayerDrawn: options.onLayerDrawn,
      isLayerMissing: options.isLayerMissing,
    })
    return { ...result, backend: 'canvas2d', webgl: false }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.webgl) {
      this.webgl.dispose()
      this.webgl = null
    }
    this.ctx2d = null
  }
}

export function createPreviewRenderer(
  canvas: HTMLCanvasElement,
  options: PreviewRendererCreateOptions = {},
): PreviewRenderer | null {
  return PreviewRenderer.create(canvas, options)
}
