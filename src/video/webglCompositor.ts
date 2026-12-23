// R2-A：WebGL2 合成器（预览首选；失败时调用方回退 canvasCompositor 的 Canvas2D 路径）。
// 与 evaluate.ts 共用同一 LayerGeometry：正常化可见画面 → NDC 矩阵 + 源纹理 crop/flip UV + 透明度 + 背景清屏 + 底→顶。

import {
  evaluateVisualLayers,
  type VisualEvaluationProject,
  type VisualLayerSpec,
} from './evaluate'
import type { FrameLayerSource, RenderFrameResult } from './canvasCompositor'

export interface WebGLFrameLayerSource extends FrameLayerSource {
  /** 视频帧版本标识；变化时重新上传纹理（图片可省略） */
  version?: string | number
}

export type WebGLFrameSourceResolver = (layer: VisualLayerSpec) => WebGLFrameLayerSource | null

export interface WebGLCompositorOptions {
  onContextLost?: () => void
  onContextRestored?: () => void
}

export interface WebGLCompositorRenderOptions {
  resolveSource: WebGLFrameSourceResolver
  onLayerDrawn?: (layer: VisualLayerSpec) => void
  /** 运行时媒体不可用（如缺失文件）时视为缺失占位，而非未就绪 */
  isLayerMissing?: (layer: VisualLayerSpec) => boolean
}

export interface WebGLCompositorRenderResult extends RenderFrameResult {
  usedWebGL: true
}

const VERTEX_SHADER = `#version 300 es
in vec2 a_local;
uniform mat3 u_matrix;
out vec2 v_local;
void main() {
  v_local = a_local;
  vec3 p = u_matrix * vec3(a_local, 1.0);
  gl_Position = vec4(p.xy, 0.0, 1.0);
}`

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec4 u_crop;
uniform vec2 u_flip;
uniform float u_opacity;
uniform vec4 u_filter; // brightness, contrast, saturation, temperature
uniform vec2 u_filter2; // tint, reserved
in vec2 v_local;
out vec4 outColor;
void main() {
  vec2 local = mix(v_local, 1.0 - v_local, u_flip);
  vec2 uv = u_crop.xy + u_crop.zw * local;
  vec4 color = texture(u_tex, uv);
  vec3 rgb = color.rgb;
  rgb += vec3(u_filter.w * 0.12, 0.0, -u_filter.w * 0.12);
  rgb += vec3(-u_filter2.x * 0.04, u_filter2.x * 0.08, 0.0);
  rgb = clamp(rgb, 0.0, 1.0);
  rgb = (rgb - 0.5) * (1.0 + u_filter.y) + 0.5;
  rgb = rgb * (1.0 + u_filter.x);
  float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  rgb = mix(vec3(luma), rgb, 1.0 + u_filter.z);
  outColor = vec4(clamp(rgb, 0.0, 1.0), color.a * u_opacity);
}`

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type)
  if (!shader) return null
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader)
    return null
  }
  return shader
}

function parseBackgroundColor(color: string | undefined): [number, number, number] {
  const match = typeof color === 'string' ? /^#([0-9a-fA-F]{6})$/.exec(color.trim()) : null
  if (!match) return [0, 0, 0]
  const value = Number.parseInt(match[1]!, 16)
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}

interface TextureEntry {
  texture: WebGLTexture
  version: string | number | undefined
}

export class WebGL2FrameCompositor {
  private readonly canvas: HTMLCanvasElement
  private gl: WebGL2RenderingContext
  private program: WebGLProgram | null = null
  private vertexBuffer: WebGLBuffer | null = null
  private attribLocal = -1
  private uniformMatrix: WebGLUniformLocation | null = null
  private uniformCrop: WebGLUniformLocation | null = null
  private uniformFlip: WebGLUniformLocation | null = null
  private uniformOpacity: WebGLUniformLocation | null = null
  private uniformFilter: WebGLUniformLocation | null = null
  private uniformFilter2: WebGLUniformLocation | null = null
  private uniformTex: WebGLUniformLocation | null = null
  private filterUniformsDirty = false
  private textures = new Map<CanvasImageSource, TextureEntry>()
  private readonly onContextLost?: () => void
  private readonly onContextRestored?: () => void
  private disposed = false
  private readonly handleContextLost = (event: Event): void => {
    event.preventDefault()
    this.textures.clear()
    this.program = null
    this.vertexBuffer = null
    this.onContextLost?.()
  }
  private readonly handleContextRestored = (): void => {
    this.textures.clear()
    this.program = null
    this.vertexBuffer = null
    this.initResources()
    this.onContextRestored?.()
  }

  private constructor(canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, options: WebGLCompositorOptions) {
    this.canvas = canvas
    this.gl = gl
    this.onContextLost = options.onContextLost
    this.onContextRestored = options.onContextRestored
    canvas.addEventListener('webglcontextlost', this.handleContextLost)
    canvas.addEventListener('webglcontextrestored', this.handleContextRestored)
    this.initResources()
  }

  /** 创建并初始化 WebGL2 合成器；不支持/着色器失败/上下文丢失返回 null（调用方回退 Canvas2D）。 */
  static create(
    canvas: HTMLCanvasElement,
    options: WebGLCompositorOptions = {},
  ): WebGL2FrameCompositor | null {
    let gl: WebGL2RenderingContext | null = null
    try {
      gl = canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        powerPreference: 'high-performance',
      }) as WebGL2RenderingContext | null
    } catch {
      // 浏览器/环境不提供 WebGL2 时回退 Canvas2D
      gl = null
    }
    if (!gl) return null
    const instance = new WebGL2FrameCompositor(canvas, gl, options)
    if (!instance.program || !instance.vertexBuffer || instance.attribLocal < 0) {
      instance.dispose()
      return null
    }
    return instance
  }

  private initResources(): void {
    const gl = this.gl
    const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER)
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER)
    if (!vertex || !fragment) {
      if (vertex) gl.deleteShader(vertex)
      if (fragment) gl.deleteShader(fragment)
      return
    }
    const program = gl.createProgram()
    if (!program) {
      gl.deleteShader(vertex)
      gl.deleteShader(fragment)
      return
    }
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.linkProgram(program)
    gl.deleteShader(vertex)
    gl.deleteShader(fragment)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program)
      return
    }
    this.program = program
    this.attribLocal = gl.getAttribLocation(program, 'a_local')
    this.uniformMatrix = gl.getUniformLocation(program, 'u_matrix')
    this.uniformCrop = gl.getUniformLocation(program, 'u_crop')
    this.uniformFlip = gl.getUniformLocation(program, 'u_flip')
    this.uniformOpacity = gl.getUniformLocation(program, 'u_opacity')
    this.uniformFilter = gl.getUniformLocation(program, 'u_filter')
    this.uniformFilter2 = gl.getUniformLocation(program, 'u_filter2')
    this.uniformTex = gl.getUniformLocation(program, 'u_tex')
    this.filterUniformsDirty = false

    const buffer = gl.createBuffer()
    if (!buffer) return
    this.vertexBuffer = buffer
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    // 4 个角点局部坐标 (u,v) ∈ [0,1]²，v=0 为画面顶部；TRIANGLE_FAN 顺序：左上→右上→右下→左下
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      gl.STATIC_DRAW,
    )
  }

  isContextLost(): boolean {
    return typeof this.gl.isContextLost === 'function' ? this.gl.isContextLost() : false
  }

  private getTexture(source: WebGLFrameLayerSource): WebGLTexture | null {
    const gl = this.gl
    const image = source.image
    const cached = this.textures.get(image)
    if (cached && cached.version === source.version) return cached.texture
    let texture = cached?.texture ?? null
    if (!texture) {
      texture = gl.createTexture()
      if (!texture) return null
    }
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      image as TexImageSource,
    )
    this.textures.set(image, { texture, version: source.version })
    return texture
  }

  render(
    project: VisualEvaluationProject,
    timeSec: number,
    options: WebGLCompositorRenderOptions,
  ): WebGLCompositorRenderResult {
    if (this.disposed) throw new Error('WebGL2 合成器已释放')
    const gl = this.gl
    if (this.isContextLost()) throw new Error('WebGL 上下文已丢失')
    if (!this.program || !this.vertexBuffer || !gl) {
      throw new Error('WebGL2 合成器资源不可用')
    }
    const logical = project.canvas ?? {
      width: 1920,
      height: 1080,
      frameRate: 30,
      sampleRate: 48000,
      colorSpace: 'sRGB' as const,
      background: '#000000',
    }
    const logicalWidth = Math.max(1, logical.width)
    const logicalHeight = Math.max(1, logical.height)
    const outputWidth = this.canvas.width > 0 ? this.canvas.width : logicalWidth
    const outputHeight = this.canvas.height > 0 ? this.canvas.height : logicalHeight
    const background = parseBackgroundColor(logical.background)

    gl.viewport(0, 0, outputWidth, outputHeight)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.clearColor(background[0], background[1], background[2], 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(this.program)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer)
    gl.enableVertexAttribArray(this.attribLocal)
    gl.vertexAttribPointer(this.attribLocal, 2, gl.FLOAT, false, 0, 0)
    gl.uniform1i(this.uniformTex, 0)
    gl.activeTexture(gl.TEXTURE0)

    const layers = evaluateVisualLayers(project, timeSec)
    let drawn = 0
    let missing = 0
    let unready = 0
    for (const layer of layers) {
      if (layer.kind === 'text') continue
      if (layer.missingMedia || !layer.geo || options.isLayerMissing?.(layer)) {
        missing += 1
        continue
      }
      const source = options.resolveSource(layer)
      if (!source) {
        unready += 1
        continue
      }
      const texture = this.getTexture(source)
      if (!texture) {
        unready += 1
        continue
      }
      const geo = layer.geo
      const m = geo.matrix
      const w = logicalWidth
      const h = logicalHeight
      const clean = (value: number): number => (Math.abs(value) < 1e-15 ? 0 : value)
      // 局部可见画面 (u,v) ∈ [0,1]² → NDC（y 轴翻转：v=0 为画布顶部）
      const m00 = clean((2 * m.a) / w)
      const m01 = clean((2 * m.c) / w)
      const tx = clean((2 * m.e) / w - 1)
      const m10 = clean((-2 * m.b) / h)
      const m11 = clean((-2 * m.d) / h)
      const ty = clean(1 - (2 * m.f) / h)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      // mat3 列主序：col0=(m00,m10,0), col1=(m01,m11,0), col2=(tx,ty,1)
      gl.uniformMatrix3fv(this.uniformMatrix, false, [
        m00, m10, 0,
        m01, m11, 0,
        tx, ty, 1,
      ])
      const roundUv = (value: number): number => Math.round(value * 1e6) / 1e6
      const cropW = roundUv(Math.max(1e-6, 1 - geo.crop.left - geo.crop.right))
      const cropH = roundUv(Math.max(1e-6, 1 - geo.crop.top - geo.crop.bottom))
      gl.uniform4f(this.uniformCrop, geo.crop.left, geo.crop.top, cropW, cropH)
      gl.uniform2f(this.uniformFlip, geo.flipX ? 1 : 0, geo.flipY ? 1 : 0)
      gl.uniform1f(this.uniformOpacity, Math.max(0, Math.min(1, geo.opacity)))
      const filters = layer.filters
      const brightness = filters?.brightness ?? 0
      const contrast = filters?.contrast ?? 0
      const saturation = filters?.saturation ?? 0
      const temperature = filters?.temperature ?? 0
      const tint = filters?.tint ?? 0
      const hasGpuFilter =
        Math.abs(brightness) > 1e-6 ||
        Math.abs(contrast) > 1e-6 ||
        Math.abs(saturation) > 1e-6 ||
        Math.abs(temperature) > 1e-6 ||
        Math.abs(tint) > 1e-6
      if (hasGpuFilter || this.filterUniformsDirty) {
        gl.uniform4f(this.uniformFilter, brightness, contrast, saturation, temperature)
        gl.uniform2f(this.uniformFilter2, tint, 0)
        this.filterUniformsDirty = hasGpuFilter
      }
      gl.drawArrays(gl.TRIANGLE_FAN, 0, 4)
      drawn += 1
      options.onLayerDrawn?.(layer)
    }
    return {
      usedWebGL: true,
      layersTotal: layers.length,
      layersDrawn: drawn,
      missingLayers: missing,
      unreadyLayers: unready,
      canvasWidth: outputWidth,
      canvasHeight: outputHeight,
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost)
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored)
    const gl = this.gl
    for (const entry of this.textures.values()) {
      gl.deleteTexture(entry.texture)
    }
    this.textures.clear()
    if (this.program) gl.deleteProgram(this.program)
    if (this.vertexBuffer) gl.deleteBuffer(this.vertexBuffer)
    this.program = null
    this.vertexBuffer = null
  }
}

/** 创建 WebGL2 合成器；返回 null 时调用方应回退 renderFrameToCanvas2D。 */
export function createWebGL2Compositor(
  canvas: HTMLCanvasElement,
  options: WebGLCompositorOptions = {},
): WebGL2FrameCompositor | null {
  return WebGL2FrameCompositor.create(canvas, options)
}
