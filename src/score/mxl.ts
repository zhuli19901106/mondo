// .mxl（压缩 MusicXML，ZIP 容器）读写（A2，零依赖）：
// - 读：解析 ZIP 中央目录 → META-INF/container.xml → rootfile → 支持 stored(0) / deflate(8)（DecompressionStream）
// - 写：生成合法 MXL 容器（mimetype 首项 stored、container.xml、score.musicxml；可选 deflate 压缩）
// - 环境不支持 DecompressionStream/CompressionStream 时给出可读中文错误/回退未压缩写入。

import { descendantElement, parseXmlDocument } from './xml'

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
const MIMETYPE = 'application/vnd.recordare.musicxml'
const CONTAINER_PATH = 'META-INF/container.xml'
const ROOT_FILE_PATH = 'score.musicxml'
const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container>
  <rootfiles>
    <rootfile full-path="${ROOT_FILE_PATH}" media-type="application/vnd.recordare.musicxml+xml"/>
  </rootfiles>
</container>`

interface ZipEntry {
  name: string
  method: number
  flags: number
  crc: number
  compressedSize: number
  uncompressedSize: number
  localOffset: number
}

let crcTable: Uint32Array | null = null
function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  crcTable = table
  return table
}

export function crc32(bytes: Uint8Array): number {
  const table = getCrcTable()
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    crc = table[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function readU16(data: Uint8Array, offset: number): number {
  return data[offset]! | (data[offset + 1]! << 8)
}

function readU32(data: Uint8Array, offset: number): number {
  return (
    (data[offset]! |
      (data[offset + 1]! << 8) |
      (data[offset + 2]! << 16) |
      (data[offset + 3]! << 24)) >>>
    0
  )
}

function writeU16(out: number[], value: number): void {
  out.push(value & 0xff, (value >>> 8) & 0xff)
}

function writeU32(out: number[], value: number): void {
  out.push(value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff)
}

function toUint8Array(input: Uint8Array | ArrayBuffer): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input)
}

type WebCompressionCtor = new (format: string) => {
  writable: WritableStream<Uint8Array>
  readable: ReadableStream<Uint8Array>
}

async function transformStream(
  bytes: Uint8Array,
  format: string,
  mode: 'compress' | 'decompress',
): Promise<Uint8Array> {
  const global = globalThis as unknown as {
    CompressionStream?: WebCompressionCtor
    DecompressionStream?: WebCompressionCtor
  }
  const Ctor = mode === 'compress' ? global.CompressionStream : global.DecompressionStream
  if (!Ctor) {
    throw new Error(
      mode === 'compress'
        ? '当前环境不支持 CompressionStream，无法压缩 .mxl；可导出未压缩 .musicxml'
        : '当前环境不支持 DecompressionStream，无法解压 .mxl；请改用未压缩 .xml / .musicxml',
    )
  }
  let stream: InstanceType<WebCompressionCtor>
  try {
    stream = new Ctor(format)
  } catch (err) {
    throw new Error(
      `当前环境不支持 ${format} ${mode === 'compress' ? '压缩' : '解压'}：${
        err instanceof Error ? err.message : String(err)
      }`,
    )
  }
  const writer = stream.writable.getWriter()
  void writer.write(bytes)
  void writer.close()
  const reader = stream.readable.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (value && value.length > 0) {
      chunks.push(value)
      total += value.length
    }
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function listZipEntries(data: Uint8Array): ZipEntry[] {
  if (data.length < 22 || data[0] !== 0x50 || data[1] !== 0x4b) {
    throw new Error('不是有效的 .mxl（ZIP）文件')
  }
  let eocd = -1
  const minOffset = Math.max(0, data.length - 22 - 0xffff)
  for (let i = data.length - 22; i >= minOffset; i -= 1) {
    if (readU32(data, i) === EOCD_SIGNATURE) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('不是有效的 .mxl（ZIP）文件：缺少中央目录')
  const entryCount = readU16(data, eocd + 10)
  const cdOffset = readU32(data, eocd + 16)
  if (entryCount === 0xffff || cdOffset === 0xffffffff) {
    throw new Error('暂不支持 ZIP64 格式的 .mxl')
  }
  const entries: ZipEntry[] = []
  let cursor = cdOffset
  for (let i = 0; i < entryCount; i += 1) {
    if (cursor + 46 > data.length || readU32(data, cursor) !== CENTRAL_SIGNATURE) {
      throw new Error('无效的 .mxl：中央目录损坏')
    }
    const flags = readU16(data, cursor + 8)
    const method = readU16(data, cursor + 10)
    const crc = readU32(data, cursor + 16)
    const compressedSize = readU32(data, cursor + 20)
    const uncompressedSize = readU32(data, cursor + 24)
    const nameLen = readU16(data, cursor + 28)
    const extraLen = readU16(data, cursor + 30)
    const commentLen = readU16(data, cursor + 32)
    const localOffset = readU32(data, cursor + 42)
    const nameBytes = data.slice(cursor + 46, cursor + 46 + nameLen)
    const name = new TextDecoder('utf-8').decode(nameBytes)
    entries.push({
      name,
      method,
      flags,
      crc,
      compressedSize,
      uncompressedSize,
      localOffset,
    })
    cursor += 46 + nameLen + extraLen + commentLen
  }
  return entries
}

async function readZipEntry(data: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const offset = entry.localOffset
  if (offset + 30 > data.length || readU32(data, offset) !== LOCAL_SIGNATURE) {
    throw new Error(`无效的 .mxl：本地文件头损坏（${entry.name}）`)
  }
  const nameLen = readU16(data, offset + 26)
  const extraLen = readU16(data, offset + 28)
  const start = offset + 30 + nameLen + extraLen
  const end = start + entry.compressedSize
  if (end > data.length) throw new Error(`无效的 .mxl：文件数据截断（${entry.name}）`)
  const raw = data.slice(start, end)
  if (entry.method === 0) return raw
  if (entry.method === 8) {
    const inflated = await transformStream(raw, 'deflate-raw', 'decompress')
    if (inflated.length !== entry.uncompressedSize && entry.uncompressedSize > 0) {
      // 某些 zip 写入器对大小字段置 0；不强制失败
    }
    return inflated
  }
  throw new Error(`不支持的 .mxl 压缩方式：${entry.method}（${entry.name}）`)
}

/**
 * 读取 .mxl 容器并返回其中的 MusicXML 文本。
 * 优先读取 META-INF/container.xml 指定的 rootfile；找不到时回退到第一个 XML 条目。
 */
export async function parseMxlBytes(input: Uint8Array | ArrayBuffer): Promise<string> {
  const data = toUint8Array(input)
  const entries = listZipEntries(data)
  let targetPath: string | null = null
  const container = entries.find((entry) => entry.name.toLowerCase() === CONTAINER_PATH.toLowerCase())
  if (container) {
    try {
      const containerBytes = await readZipEntry(data, container)
      const containerXml = new TextDecoder('utf-8').decode(containerBytes).replace(/^\uFEFF/, '')
      const root = parseXmlDocument(containerXml)
      const rootfile = descendantElement(root, 'rootfile')
      const fullPath = rootfile?.attrs['full-path']?.trim()
      if (fullPath) targetPath = fullPath
    } catch (err) {
      throw new Error(
        `.mxl 容器 META-INF/container.xml 无效：${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }
  let target = targetPath
    ? entries.find((entry) => entry.name === targetPath)
    : undefined
  if (!target) {
    target = entries.find(
      (entry) =>
        !entry.name.toLowerCase().startsWith('meta-inf/') &&
        /\.(xml|musicxml)$/i.test(entry.name) &&
        entry.name.toLowerCase() !== 'mimetype',
    )
  }
  if (!target) throw new Error('.mxl 中没有找到 MusicXML 乐谱文件')
  const xmlBytes = await readZipEntry(data, target)
  return new TextDecoder('utf-8').decode(xmlBytes).replace(/^\uFEFF/, '')
}

interface OuterEntryInput {
  name: string
  data: Uint8Array
  compress?: boolean
}

async function buildZip(entries: OuterEntryInput[]): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  const central: number[] = []
  const encoder = new TextEncoder()
  let outputOffset = 0
  const writeEntry = async (entry: OuterEntryInput) => {
    const original = entry.data
    const crc = crc32(original)
    let method = 0
    let payload = original
    if (entry.compress) {
      try {
        const compressed = await transformStream(original, 'deflate-raw', 'compress')
        if (compressed.length < original.length) {
          method = 8
          payload = compressed
        }
      } catch {
        // 环境不支持压缩时回退 stored；.mxl 合法
      }
    }
    const nameBytes = encoder.encode(entry.name)
    const localOffset = outputOffset
    const local: number[] = []
    writeU32(local, LOCAL_SIGNATURE)
    writeU16(local, 20)
    writeU16(local, 0x0800)
    writeU16(local, method)
    writeU16(local, 0)
    writeU16(local, 0x0021)
    writeU32(local, crc)
    writeU32(local, payload.length)
    writeU32(local, original.length)
    writeU16(local, nameBytes.length)
    writeU16(local, 0)
    const localHeader = Uint8Array.from(local)
    chunks.push(localHeader, nameBytes, payload)
    outputOffset += localHeader.length + nameBytes.length + payload.length

    writeU32(central, CENTRAL_SIGNATURE)
    writeU16(central, 20)
    writeU16(central, 20)
    writeU16(central, 0x0800)
    writeU16(central, method)
    writeU16(central, 0)
    writeU16(central, 0x0021)
    writeU32(central, crc)
    writeU32(central, payload.length)
    writeU32(central, original.length)
    writeU16(central, nameBytes.length)
    writeU16(central, 0)
    writeU16(central, 0)
    writeU16(central, 0)
    writeU16(central, 0)
    writeU32(central, 0)
    writeU32(central, localOffset)
    central.push(...nameBytes)
  }

  for (const entry of entries) await writeEntry(entry)
  const centralOffset = outputOffset
  const centralBytes = Uint8Array.from(central)
  const eocd: number[] = []
  writeU32(eocd, EOCD_SIGNATURE)
  writeU16(eocd, 0)
  writeU16(eocd, 0)
  writeU16(eocd, entries.length)
  writeU16(eocd, entries.length)
  writeU32(eocd, centralBytes.length)
  writeU32(eocd, centralOffset)
  writeU16(eocd, 0)
  chunks.push(centralBytes, Uint8Array.from(eocd))

  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

/**
 * 把 MusicXML 文本打包为 .mxl（ZIP）。
 * options.compress=true 时尝试对 score.musicxml 做 deflate-raw（依赖 CompressionStream）；不支持则回退未压缩。
 */
export async function buildMxlBytes(
  xml: string,
  options: { compress?: boolean; scorePath?: string } = {},
): Promise<Uint8Array> {
  if (typeof xml !== 'string' || xml.trim().length === 0) {
    throw new Error('无法导出 .mxl：MusicXML 内容为空')
  }
  const encoder = new TextEncoder()
  const scorePath = (options.scorePath ?? ROOT_FILE_PATH).replace(/^\/+/, '')
  const containerXml = CONTAINER_XML.replace(ROOT_FILE_PATH, scorePath)
  return buildZip([
    { name: 'mimetype', data: encoder.encode(MIMETYPE), compress: false },
    { name: CONTAINER_PATH, data: encoder.encode(containerXml), compress: false },
    { name: scorePath, data: encoder.encode(xml), compress: Boolean(options.compress) },
  ])
}

/** 是否看起来像 ZIP / .mxl 数据（PK 头）。 */
export function isMxlBytes(bytes: Uint8Array | ArrayBuffer): boolean {
  const data = toUint8Array(bytes)
  return data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b
}
