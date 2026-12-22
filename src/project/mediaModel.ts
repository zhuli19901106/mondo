// R1-A/R1-B：工程媒体引用、SourceMedia 元数据/校验、缺失检测、重链映射与未引用清理（纯函数，不依赖 AudioContext/IPC）。

import {
  isAudioClip,
  type AnyClip,
  type AudioClip,
  type AudioTrack,
  type SourceMedia,
} from '../audio/Clip'

export interface MediaRefSummary {
  mediaId: string
  name: string
  clipIds: string[]
}

export interface WavMetadata {
  duration: number
  sampleRate: number
  channels: number
  bitDepth: number
}

function asUint8(bytes: ArrayBuffer | Uint8Array): Uint8Array {
  return bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = ''
  for (let i = 0; i < length; i++) out += String.fromCharCode(bytes[start + i] ?? 0)
  return out
}

/** R1-B：非加密内容校验摘要（FNV-1a + 混合 32-bit 双路，16 位十六进制）用于查重。 */
export function computeMediaChecksum(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = asUint8(bytes)
  let h1 = 0x811c9dc5
  let h2 = 0x9e3779b9
  for (let i = 0; i < u8.length; i++) {
    const b = u8[i]!
    h1 = Math.imul(h1 ^ b, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ ((b + i) >>> 0), 0x85ebca6b) >>> 0
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`
}

/** 从 WAV（16/24-bit PCM）字节解析媒体元数据；非法文件返回 null。 */
export function parseWavMetadata(bytes: ArrayBuffer | Uint8Array): WavMetadata | null {
  const u8 = asUint8(bytes)
  if (u8.length < 44) return null
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  if (ascii(u8, 0, 4) !== 'RIFF' || ascii(u8, 8, 4) !== 'WAVE') return null
  let offset = 12
  let channels = 0
  let sampleRate = 0
  let bitDepth = 0
  let format = 0
  let blockAlign = 0
  let dataSize = -1
  while (offset + 8 <= u8.length) {
    const id = ascii(u8, offset, 4)
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (id === 'fmt ' && size >= 16 && start + 16 <= u8.length) {
      format = view.getUint16(start, true)
      channels = view.getUint16(start + 2, true)
      sampleRate = view.getUint32(start + 4, true)
      blockAlign = view.getUint16(start + 12, true)
      bitDepth = view.getUint16(start + 14, true)
    } else if (id === 'data') {
      dataSize = Math.min(size, Math.max(0, u8.length - start))
      break
    }
    offset = start + size + (size % 2)
  }
  if (
    format !== 1 ||
    channels <= 0 ||
    sampleRate <= 0 ||
    (bitDepth !== 16 && bitDepth !== 24) ||
    blockAlign <= 0 ||
    dataSize < 0
  ) {
    return null
  }
  const frames = Math.floor(dataSize / blockAlign)
  return {
    duration: frames / sampleRate,
    sampleRate,
    channels,
    bitDepth,
  }
}

/** 构造运行时/持久化统一的 SourceMedia 条目（bitDepth 目前为 WAV 编码 16-bit）。 */
export function createSourceMediaEntry(
  id: string,
  name: string,
  buffer: Pick<AudioBuffer, 'duration' | 'sampleRate' | 'numberOfChannels'>,
  checksum?: string,
  bitDepth = 16,
): SourceMedia {
  return {
    id,
    name: name || id,
    file: `media/${id}.wav`,
    duration: buffer.duration,
    sampleRate: buffer.sampleRate,
    channels: buffer.numberOfChannels,
    bitDepth,
    ...(checksum ? { checksum } : {}),
  }
}

export function findSourceMediaByChecksum(
  media: Record<string, SourceMedia> | undefined,
  checksum: string | undefined,
): SourceMedia | null {
  if (!media || !checksum) return null
  for (const entry of Object.values(media)) {
    if (entry.checksum && entry.checksum === checksum) return entry
  }
  return null
}

export function isSafeMediaId(value: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(value)
}

function mediaIdBaseFromRef(ref: string): string {
  const filePart = (ref.split(/[?#]/)[0] ?? ref).replace(/\\/g, '/')
  const base = filePart.split('/').pop() ?? filePart
  const stem = base.replace(/\.[^.]+$/, '')
  const safe = stem.replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 40)
  return safe || 'audio'
}

/** 生成稳定且安全的 mediaId（导入/重链时使用；优先复用安全 ID，冲突则按 checksum 区分）。 */
export function allocateSourceMediaId(
  ref: string,
  existingIds: Iterable<string>,
  checksum?: string,
): string {
  const used = existingIds instanceof Set ? existingIds : new Set(existingIds)
  if (isSafeMediaId(ref)) {
    if (!used.has(ref)) return ref
    if (checksum) {
      const withChecksum = `${ref}_${checksum.slice(0, 8)}`
      if (!used.has(withChecksum)) return withChecksum
    }
    let index = 2
    while (used.has(`${ref}_${index}`)) index++
    return `${ref}_${index}`
  }
  const base = `m_${mediaIdBaseFromRef(ref)}`
  if (!used.has(base)) return base
  if (checksum) {
    const withChecksum = `${base}_${checksum.slice(0, 8)}`
    if (!used.has(withChecksum)) return withChecksum
  }
  let index = 2
  while (used.has(`${base}_${index}`)) index++
  return `${base}_${index}`
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

/** 规范化任意历史/当前媒体条目为 v11 SourceMedia（保留可推导元数据）。 */
export function normalizeSourceMediaEntry(
  raw: unknown,
  key: string,
  fallbackSampleRate: number,
): SourceMedia {
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const id = typeof record.id === 'string' && record.id.trim() ? record.id.trim() : key
  const file =
    typeof record.file === 'string' && record.file.trim()
      ? record.file.trim()
      : `media/${id}.wav`
  const fileName = file.split(/[\\/]/).pop() ?? file
  const name =
    typeof record.name === 'string' && record.name.trim()
      ? record.name.trim()
      : fileName || id
  const sampleRate =
    positiveNumber(record.sampleRate) ??
    (positiveNumber(fallbackSampleRate) ? fallbackSampleRate : 48000)
  const channels =
    positiveNumber(record.channels) ?? positiveNumber(record.numChannels) ?? 2
  const bitRaw = record.bitDepth
  const bitDepth = bitRaw === 24 || bitRaw === 16 ? bitRaw : 16
  let duration = positiveNumber(record.duration) ?? 0
  if (duration === 0) {
    const legacyLength = positiveNumber(record.length)
    if (legacyLength && legacyLength > 44) {
      // v1–v10 的 length 是 16-bit PCM WAV 字节数，按采样率/声道估算时长
      duration = Math.max(0, (legacyLength - 44) / (sampleRate * channels * 2))
    }
  }
  const checksum =
    typeof record.checksum === 'string' && record.checksum.trim()
      ? record.checksum.trim()
      : undefined
  return {
    id,
    name,
    file,
    duration,
    sampleRate,
    channels: Math.round(channels),
    bitDepth,
    ...(checksum ? { checksum } : {}),
  }
}

export function normalizeSourceMediaTable(
  raw: unknown,
  fallbackSampleRate: number,
): Record<string, SourceMedia> {
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out: Record<string, SourceMedia> = {}
  for (const [key, value] of Object.entries(record)) {
    if (!key.trim()) continue
    out[key] = normalizeSourceMediaEntry(value, key, fallbackSampleRate)
  }
  return out
}

/** 收集音频 clip 与采样器引用的 mediaId（用于未引用媒体识别/清理）。 */
export function collectReferencedMediaIds(
  clips: readonly AnyClip[],
  tracks: readonly AudioTrack[] = [],
): Set<string> {
  const ids = new Set<string>()
  for (const clip of clips) {
    if (isAudioClip(clip) && clip.filePath.trim()) ids.add(clip.filePath.trim())
  }
  for (const track of tracks) {
    const samplerId = track.sampler?.sampleMediaId ?? track.sampler?.sampleFile
    if (samplerId && samplerId.trim()) ids.add(samplerId.trim())
  }
  return ids
}

export function collectUnreferencedSourceMedia(
  media: Record<string, SourceMedia> | undefined,
  clips: readonly AnyClip[],
  tracks: readonly AudioTrack[] = [],
): SourceMedia[] {
  if (!media) return []
  const referenced = collectReferencedMediaIds(clips, tracks)
  return Object.entries(media)
    .filter(([id]) => !referenced.has(id))
    .map(([, entry]) => entry)
}

/** 返回移除未引用媒体后的新媒体表（纯函数；不修改输入）。 */
export function pruneUnreferencedMedia(
  media: Record<string, SourceMedia> | undefined,
  clips: readonly AnyClip[],
  tracks: readonly AudioTrack[] = [],
): Record<string, SourceMedia> {
  if (!media) return {}
  const referenced = collectReferencedMediaIds(clips, tracks)
  const next: Record<string, SourceMedia> = {}
  for (const [id, entry] of Object.entries(media)) {
    if (referenced.has(id)) next[id] = entry
  }
  return next
}

/** 解析/合并媒体条目时用的非空字符串辅助。 */
export function nonEmptyName(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}

/** 按 mediaId（运行时 AudioClip.filePath / 载入后的媒体 id）聚合音频片段引用。 */
export function collectAudioMediaRefs(clips: readonly AnyClip[]): MediaRefSummary[] {
  const map = new Map<string, MediaRefSummary>()
  for (const clip of clips) {
    if (!isAudioClip(clip)) continue
    const mediaId = clip.filePath?.trim()
    if (!mediaId) continue
    const existing = map.get(mediaId)
    if (existing) {
      existing.clipIds.push(clip.id)
    } else {
      map.set(mediaId, { mediaId, name: clip.name, clipIds: [clip.id] })
    }
  }
  return Array.from(map.values())
}

/** 找出仍无可用缓冲（clip.buffer 或引擎缓冲缺失）的音频媒体引用。 */
export function findMissingMediaRefs(
  clips: readonly AnyClip[],
  hasBuffer: (clip: AudioClip) => boolean,
): MediaRefSummary[] {
  const missing = clips.filter(
    (clip): clip is AudioClip => isAudioClip(clip) && !hasBuffer(clip),
  )
  return collectAudioMediaRefs(missing)
}

/**
 * 将替换音频缓冲附着到引用指定 mediaId 的全部音频片段。
 * 保留片段 offset；若替换音频较短，将 duration 钳制到可用长度（最小 0.001s）。
 */
export function applyRelinkToClips(
  clips: readonly AnyClip[],
  mediaId: string,
  buffer: AudioBuffer,
): { clips: AnyClip[]; clipIds: string[] } {
  const clipIds: string[] = []
  const next = clips.map((clip) => {
    if (!isAudioClip(clip) || clip.filePath !== mediaId) return clip
    clipIds.push(clip.id)
    const offset = Math.max(0, clip.offset ?? 0)
    const maxDuration = Math.max(0.001, buffer.duration - offset)
    return {
      ...clip,
      buffer,
      duration: Math.min(Math.max(0.001, clip.duration), maxDuration),
    }
  })
  return { clips: next, clipIds }
}

export function mediaDisplayName(entry: MediaRefSummary): string {
  return entry.name?.trim() || entry.mediaId
}
