import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  MediaProtocolRegistry,
  createDefaultLegacyRootResolver,
  mimeForMediaPath,
  parseByteRange,
} from '../mediaProtocol'

let tempDir = ''
let mediaPath = ''
let pngPath = ''
let legacyRoot = ''
let legacyFile = ''
const MEDIA_BYTES = Buffer.from('0123456789', 'utf8')

function getHeader(response: Response, name: string): string | null {
  return response.headers.get(name)
}

describe('R2-A media protocol registry and streaming Range responses', () => {
  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'mondo-r2-protocol-'))
    mediaPath = join(tempDir, 'sample.mp4')
    pngPath = join(tempDir, 'pic.png')
    legacyRoot = join(tempDir, 'renders')
    legacyFile = join(legacyRoot, 'preview.wav')
    mkdirSync(legacyRoot, { recursive: true })
    writeFileSync(mediaPath, MEDIA_BYTES)
    writeFileSync(pngPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    writeFileSync(legacyFile, 'RIFF-legacy')
    writeFileSync(join(tempDir, 'secret.txt'), 'secret')
  })

  afterAll(() => {
    if (tempDir) rmSync(tempDir, { recursive: true, force: true })
  })

  it('maps common MIME types and parses single byte ranges', () => {
    expect(mimeForMediaPath('a.mp4')).toBe('video/mp4')
    expect(mimeForMediaPath('a.MOV')).toBe('video/quicktime')
    expect(mimeForMediaPath('a.png')).toBe('image/png')
    expect(mimeForMediaPath('a.webp')).toBe('image/webp')
    expect(mimeForMediaPath('a.wav')).toBe('audio/wav')
    expect(mimeForMediaPath('a.bin')).toBe('application/octet-stream')

    expect(parseByteRange(null, 10)).toEqual({ kind: 'none' })
    expect(parseByteRange('', 10)).toEqual({ kind: 'none' })
    expect(parseByteRange('bytes=2-5', 10)).toEqual({ kind: 'range', start: 2, end: 5 })
    expect(parseByteRange('bytes=6-', 10)).toEqual({ kind: 'range', start: 6, end: 9 })
    expect(parseByteRange('bytes=-3', 10)).toEqual({ kind: 'range', start: 7, end: 9 })
    expect(parseByteRange('bytes=8-999', 10)).toEqual({ kind: 'range', start: 8, end: 9 })
    expect(parseByteRange('bytes=10-12', 10)).toEqual({ kind: 'invalid' })
    expect(parseByteRange('bytes=5-2', 10)).toEqual({ kind: 'invalid' })
    expect(parseByteRange('bytes=0-1,3-4', 10)).toEqual({ kind: 'invalid' })
    expect(parseByteRange('bytes=-0', 10)).toEqual({ kind: 'invalid' })
    expect(parseByteRange('items=0-1', 10)).toEqual({ kind: 'none' })
  })

  it('registers opaque tokens per file, reuses tokens and rejects collisions', () => {
    const registry = new MediaProtocolRegistry()
    const token = registry.registerFile(mediaPath)
    expect(token).toMatch(/^[0-9a-f]{32}$/)
    expect(registry.registerFile(mediaPath)).toBe(token)
    expect(registry.resolveToken(token)).toBe(mediaPath)
    expect(registry.mediaUrl(token)).toBe(`mondo-media://media/${token}`)
    expect(registry.hasToken(token)).toBe(true)

    const pngToken = registry.registerFile(pngPath, { token: 'custom_png-1' })
    expect(pngToken).toBe('custom_png-1')
    expect(() => registry.registerFile(mediaPath, { token: 'custom_png-1' })).toThrow(
      /已被其他文件占用/,
    )
    expect(() => registry.registerFile(pngPath, { token: '../bad' })).toThrow(/token/)
    expect(registry.unregisterToken(token)).toBe(true)
    expect(registry.resolveToken(token)).toBeNull()
    expect(registry.unregisterPath(pngPath)).toBe(1)
    expect(registry.hasToken('custom_png-1')).toBe(false)
    expect(registry.unregisterToken('missing')).toBe(false)
  })

  it('serves full, HEAD and Range requests from registered tokens with MIME/no-store headers', async () => {
    const registry = new MediaProtocolRegistry()
    const token = registry.registerFile(mediaPath)
    const pngToken = registry.registerFile(pngPath)

    const full = await registry.handle({ url: registry.mediaUrl(token), method: 'GET' })
    expect(full.status).toBe(200)
    expect(getHeader(full, 'content-type')).toBe('video/mp4')
    expect(getHeader(full, 'content-length')).toBe('10')
    expect(getHeader(full, 'accept-ranges')).toBe('bytes')
    expect(getHeader(full, 'cache-control')).toBe('no-store')
    expect(getHeader(full, 'access-control-allow-origin')).toBe('*')
    expect(getHeader(full, 'access-control-expose-headers')).toContain('Content-Range')
    expect(Buffer.from(await full.arrayBuffer()).toString('utf8')).toBe('0123456789')

    const head = await registry.handle({ url: registry.mediaUrl(pngToken), method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(getHeader(head, 'content-type')).toBe('image/png')
    expect(getHeader(head, 'content-length')).toBe('4')
    expect(await head.arrayBuffer()).toHaveProperty('byteLength', 0)

    const range = await registry.handle({
      url: registry.mediaUrl(token),
      method: 'GET',
      headers: { get: (name) => (name.toLowerCase() === 'range' ? 'bytes=2-5' : null) },
    })
    expect(range.status).toBe(206)
    expect(getHeader(range, 'content-range')).toBe('bytes 2-5/10')
    expect(getHeader(range, 'content-length')).toBe('4')
    expect(Buffer.from(await range.arrayBuffer()).toString('utf8')).toBe('2345')

    const suffix = await registry.handle({
      url: registry.mediaUrl(token),
      method: 'GET',
      headers: new Headers({ Range: 'bytes=-2' }),
    })
    expect(suffix.status).toBe(206)
    expect(getHeader(suffix, 'content-range')).toBe('bytes 8-9/10')
    expect(Buffer.from(await suffix.arrayBuffer()).toString('utf8')).toBe('89')

    const openEnded = await registry.handle({
      url: registry.mediaUrl(token),
      method: 'GET',
      headers: { Range: 'bytes=7-' },
    })
    expect(openEnded.status).toBe(206)
    expect(Buffer.from(await openEnded.arrayBuffer()).toString('utf8')).toBe('789')

    const invalid = await registry.handle({
      url: registry.mediaUrl(token),
      method: 'GET',
      headers: { get: () => 'bytes=99-100' },
    })
    expect(invalid.status).toBe(416)
    expect(getHeader(invalid, 'content-range')).toBe('bytes */10')

    const method = await registry.handle({ url: registry.mediaUrl(token), method: 'POST' })
    expect(method.status).toBe(405)
    expect(getHeader(method, 'allow')).toBe('GET, HEAD, OPTIONS')
    const options = await registry.handle({ url: registry.mediaUrl(token), method: 'OPTIONS' })
    expect(options.status).toBe(204)
    expect(getHeader(options, 'access-control-allow-methods')).toContain('GET')
  })

  it('rejects unknown tokens, malformed URLs, missing files and path traversal on legacy routes', async () => {
    const registry = new MediaProtocolRegistry({
      resolveLegacyRoot: (host) => (host === 'renders' ? legacyRoot : null),
    })
    expect((await registry.handle({ url: 'mondo-media://media/unknown' })).status).toBe(404)
    expect((await registry.handle({ url: 'mondo-media://media/a/b' })).status).toBe(404)
    expect((await registry.handle({ url: 'not a url' })).status).toBe(400)
    expect((await registry.handle({ url: 'mondo-media://unknown/x.wav' })).status).toBe(404)

    const token = registry.registerFile(mediaPath)
    rmSync(mediaPath)
    expect((await registry.handle({ url: registry.mediaUrl(token) })).status).toBe(404)
    writeFileSync(mediaPath, MEDIA_BYTES)

    const legacy = await registry.handle({ url: 'mondo-media://renders/preview.wav' })
    expect(legacy.status).toBe(200)
    expect(getHeader(legacy, 'content-type')).toBe('audio/wav')
    expect(await legacy.text()).toBe('RIFF-legacy')

    const traversal = await registry.handle({ url: 'mondo-media://renders/..%2fsecret.txt' })
    expect(traversal.status).toBe(403)
    const missing = await registry.handle({ url: 'mondo-media://renders/missing.wav' })
    expect(missing.status).toBe(404)

    const resolver = createDefaultLegacyRootResolver(() => ({
      rendersRoot: join(tempDir, 'renders'),
      tempRoot: join(tempDir, 'temp'),
    }))
    expect(resolver('renders')).toBe(join(tempDir, 'renders'))
    expect(resolver('temp')).toBe(join(tempDir, 'temp'))
    expect(resolver('media')).toBeNull()
  })
})
