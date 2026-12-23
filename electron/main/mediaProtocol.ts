// R2-A：mondo-media:// 受控媒体协议（token 注册表 + 流式 Range 响应 + 旧 renders/temp 只读路由）。
// 安全约束：renderer 不能通过协议读取任意路径；token 与文件映射只在主进程维护，绑定生命周期由调用方释放。

import { createReadStream, promises as fs } from 'node:fs'
import { randomBytes } from 'node:crypto'
import * as path from 'node:path'
import { Readable } from 'node:stream'

export interface MediaProtocolRequest {
  url: string
  method?: string
  headers?: { get?: (name: string) => string | null; [key: string]: unknown } | Headers
}

export type LegacyRootResolver = (host: string) => string | null | undefined

export interface MediaProtocolRegistryOptions {
  /** 兼容旧 mondo-media://renders|temp/... 只读路由（宿主到目录） */
  resolveLegacyRoot?: LegacyRootResolver
}

const SAFE_TOKEN_RE = /^[A-Za-z0-9_-]+$/

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
}

export function mimeForMediaPath(filePath: string): string {
  return MIME_BY_EXT[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

function headerValue(request: MediaProtocolRequest, name: string): string | null {
  const headers = request.headers
  if (!headers) return null
  if (typeof headers.get === 'function') return headers.get(name)
  const record = headers as Record<string, unknown>
  const lowerName = name.toLowerCase()
  for (const [key, value] of Object.entries(record)) {
    if (key.toLowerCase() !== lowerName) continue
    if (Array.isArray(value)) return value.map(String).join(', ')
    return typeof value === 'string' ? value : value === undefined || value === null ? null : String(value)
  }
  return null
}

type RangeParseResult =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'range'; start: number; end: number }

export function parseByteRange(header: string | null, size: number): RangeParseResult {
  if (!header) return { kind: 'none' }
  const raw = header.trim()
  if (!raw) return { kind: 'none' }
  if (!raw.toLowerCase().startsWith('bytes=')) return { kind: 'none' }
  const spec = raw.slice(6).trim()
  if (!spec || spec.includes(',')) return { kind: 'invalid' }
  if (!Number.isSafeInteger(size) || size < 0) return { kind: 'invalid' }
  const match = /^(\d*)-(\d*)$/.exec(spec)
  if (!match) return { kind: 'invalid' }
  const [, startRaw, endRaw] = match
  if (!startRaw && !endRaw) return { kind: 'invalid' }
  if (!startRaw) {
    const suffixLength = Number(endRaw)
    if (!Number.isFinite(suffixLength) || suffixLength <= 0 || size === 0) return { kind: 'invalid' }
    const start = Math.max(0, size - Math.floor(suffixLength))
    return { kind: 'range', start, end: size - 1 }
  }
  const start = Number(startRaw)
  if (!Number.isFinite(start) || start < 0 || start >= size) return { kind: 'invalid' }
  let end = endRaw ? Number(endRaw) : size - 1
  if (!Number.isFinite(end) || end < start) return { kind: 'invalid' }
  if (end >= size) end = size - 1
  return { kind: 'range', start: Math.floor(start), end: Math.floor(end) }
}

const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD, OPTIONS',
  'access-control-allow-headers': 'Range',
  'access-control-expose-headers': 'Content-Length, Content-Range, Accept-Ranges, Content-Type',
}

function textResponse(status: number, message: string, headers: Record<string, string> = {}): Response {
  return new Response(message, {
    status,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      ...CORS_HEADERS,
      ...headers,
    },
  })
}

export class MediaProtocolRegistry {
  private readonly tokens = new Map<string, string>()
  private readonly pathTokens = new Map<string, string>()
  private readonly resolveLegacyRoot?: LegacyRootResolver

  constructor(options: MediaProtocolRegistryOptions = {}) {
    this.resolveLegacyRoot = options.resolveLegacyRoot
  }

  /** 为真实媒体文件注册/复用 token（同一路径复用同一 token，避免无界增长）。 */
  registerFile(filePath: string, options: { token?: string } = {}): string {
    const resolved = path.resolve(filePath)
    if (options.token !== undefined) {
      if (!SAFE_TOKEN_RE.test(options.token)) {
        throw new Error('媒体协议 token 只能包含字母/数字/下划线/连字符')
      }
      const existing = this.tokens.get(options.token)
      if (existing && existing !== resolved) {
        throw new Error('媒体协议 token 已被其他文件占用')
      }
      this.tokens.set(options.token, resolved)
      this.pathTokens.set(resolved, options.token)
      return options.token
    }
    const existingToken = this.pathTokens.get(resolved)
    if (existingToken && this.tokens.has(existingToken)) return existingToken
    let token = randomBytes(16).toString('hex')
    while (this.tokens.has(token)) token = randomBytes(16).toString('hex')
    this.tokens.set(token, resolved)
    this.pathTokens.set(resolved, token)
    return token
  }

  unregisterToken(token: string): boolean {
    const filePath = this.tokens.get(token)
    if (!filePath) return false
    this.tokens.delete(token)
    if (this.pathTokens.get(filePath) === token) this.pathTokens.delete(filePath)
    return true
  }

  unregisterPath(filePath: string): number {
    const resolved = path.resolve(filePath)
    const token = this.pathTokens.get(resolved)
    if (!token) return 0
    this.unregisterToken(token)
    return 1
  }

  clear(): void {
    this.tokens.clear()
    this.pathTokens.clear()
  }

  hasToken(token: string): boolean {
    return this.tokens.has(token)
  }

  resolveToken(token: string): string | null {
    return this.tokens.get(token) ?? null
  }

  /** 暴露给渲染进程的 URL（token 不透明；绝对路径不进入 URL）。 */
  mediaUrl(token: string): string {
    return `mondo-media://media/${encodeURIComponent(token)}`
  }

  private resolveRequestFile(url: URL): { filePath: string } | { status: number; message: string } {
    const host = url.host.toLowerCase()
    if (host === 'media') {
      const tokenRaw = url.pathname.replace(/^\/+/, '')
      if (!tokenRaw || tokenRaw.includes('/') || tokenRaw.includes('\\')) {
        return { status: 404, message: '媒体不存在' }
      }
      let token: string
      try {
        token = decodeURIComponent(tokenRaw)
      } catch {
        return { status: 404, message: '媒体不存在' }
      }
      if (!SAFE_TOKEN_RE.test(token)) return { status: 404, message: '媒体不存在' }
      const filePath = this.tokens.get(token)
      if (!filePath) return { status: 404, message: '媒体不存在或授权已失效' }
      return { filePath }
    }
    const root = this.resolveLegacyRoot?.(host)
    if (!root) return { status: 404, message: '未找到媒体' }
    let relRaw: string
    try {
      relRaw = decodeURIComponent(url.pathname)
    } catch {
      return { status: 404, message: '未找到媒体' }
    }
    if (relRaw.includes('\0')) return { status: 403, message: '禁止访问' }
    const rel = relRaw.replace(/^[/\\]+/, '')
    const rootResolved = path.resolve(root)
    const filePath = path.resolve(rootResolved, rel)
    if (filePath !== rootResolved && !filePath.startsWith(rootResolved + path.sep)) {
      return { status: 403, message: '禁止访问' }
    }
    return { filePath }
  }

  async handle(request: MediaProtocolRequest): Promise<Response> {
    const method = (request.method ?? 'GET').toUpperCase()
    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...CORS_HEADERS } })
    }
    if (method !== 'GET' && method !== 'HEAD') {
      return textResponse(405, 'Method Not Allowed', { allow: 'GET, HEAD, OPTIONS' })
    }
    let url: URL
    try {
      url = new URL(request.url)
    } catch {
      return textResponse(400, 'Bad Request')
    }
    const resolved = this.resolveRequestFile(url)
    if ('status' in resolved) return textResponse(resolved.status, resolved.message)
    const filePath = resolved.filePath
    let stat: Awaited<ReturnType<typeof fs.stat>>
    try {
      stat = await fs.stat(filePath)
    } catch {
      return textResponse(404, '媒体文件缺失或不可读')
    }
    if (!stat.isFile()) return textResponse(404, '媒体不存在')
    const size = stat.size
    const mime = mimeForMediaPath(filePath)
    const rangeHeader = headerValue(request, 'range')
    const parsedRange = parseByteRange(rangeHeader, size)
    if (parsedRange.kind === 'invalid') {
      return textResponse(416, '请求的范围无效', {
        'content-range': `bytes */${size}`,
        'accept-ranges': 'bytes',
      })
    }
    const isRange = parsedRange.kind === 'range'
    const start = isRange ? parsedRange.start : 0
    const end = isRange ? parsedRange.end : Math.max(0, size - 1)
    const length = size === 0 ? 0 : end - start + 1
    const headers: Record<string, string> = {
      'content-type': mime,
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'content-length': String(length),
      ...CORS_HEADERS,
    }
    if (isRange) headers['content-range'] = `bytes ${start}-${end}/${size}`
    const status = isRange ? 206 : 200
    if (method === 'HEAD' || length === 0) {
      return new Response(null, { status, headers })
    }
    const nodeStream = createReadStream(filePath, { start, end })
    const webStream = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>
    return new Response(webStream, { status, headers })
  }
}

/** 兼容旧 audio/renders 路由：按当前工程目录或临时预览目录解析。 */
export function createDefaultLegacyRootResolver(getRoots: () => {
  rendersRoot: string
  tempRoot: string
}): LegacyRootResolver {
  return (host: string) => {
    const roots = getRoots()
    if (host === 'renders') return roots.rendersRoot
    if (host === 'temp') return roots.tempRoot
    return null
  }
}
