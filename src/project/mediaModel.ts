// R1-A/R1-B：工程媒体引用、SourceMedia 元数据/校验、缺失检测、重链映射与未引用清理（纯函数，不依赖 AudioContext/IPC）。

import {
  isAudioClip,
  type AnyClip,
  type AudioClip,
  type AudioTrack,
  type SourceMedia,
} from '../audio/Clip'
import type {
  ImageMediaInfo,
  MediaChecksumAlgo,
  MediaKind,
  MediaOrigin,
  MediaStorage,
  VideoMediaInfo,
  VisualClip,
} from '../video/model'

export interface MediaRefSummary {
  mediaId: string
  name: string
  clipIds: string[]
  /** R2-A：缺失视觉媒体时为 video/image；旧音频条目保持 undefined 兼容 */
  kind?: MediaKind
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
    kind: 'audio',
    checksumAlgo: 'fnv1a32x2',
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

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function trimmedString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function normalizeChecksumAlgo(value: unknown, kind: MediaKind): MediaChecksumAlgo {
  if (value === 'fnv1a32x2' || value === 'sha256') return value
  return kind === 'audio' ? 'fnv1a32x2' : 'sha256'
}

function normalizeStorageFields(record: Record<string, unknown>): {
  storage?: MediaStorage
  linkedPath?: string
} {
  if (record.storage === 'linked') {
    const linkedPath = trimmedString(record.linkedPath)
    return { storage: 'linked', ...(linkedPath ? { linkedPath } : {}) }
  }
  if (record.storage === 'managed') return { storage: 'managed' }
  return {}
}

const ORIGIN_KINDS: ReadonlyArray<MediaOrigin['kind']> = [
  'imported',
  'recorded',
  'generated',
  'extracted',
]

function normalizeOrigin(value: unknown): MediaOrigin | undefined {
  const record = asObject(value)
  const kind = record.kind
  if (typeof kind !== 'string' || !ORIGIN_KINDS.includes(kind as MediaOrigin['kind'])) {
    return undefined
  }
  const provider = trimmedString(record.provider)
  const model = trimmedString(record.model)
  const createdAtRaw = record.createdAt
  const createdAt =
    typeof createdAtRaw === 'number' && Number.isFinite(createdAtRaw) && createdAtRaw >= 0
      ? createdAtRaw
      : undefined
  return {
    kind: kind as MediaOrigin['kind'],
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
  }
}

function normalizeVideoMediaInfo(record: Record<string, unknown>): VideoMediaInfo {
  const info = asObject(record.video)
  const widthRaw = positiveNumber(info.width) ?? positiveNumber(record.width) ?? 0
  const heightRaw = positiveNumber(info.height) ?? positiveNumber(record.height) ?? 0
  const rotationRaw = Number(info.rotation)
  const rotation =
    rotationRaw === 0 || rotationRaw === 90 || rotationRaw === 180 || rotationRaw === 270
      ? (rotationRaw as 0 | 90 | 180 | 270)
      : undefined
  const pixelAspectRatio = positiveNumber(info.pixelAspectRatio)
  const frameRate = positiveNumber(info.frameRate)
  const bitDepthRaw = positiveNumber(info.bitDepth)
  const durationSec =
    positiveNumber(info.durationSec) ?? positiveNumber(record.duration) ?? 0
  const container = trimmedString(info.container)
  const videoCodec = trimmedString(info.videoCodec)
  const audioCodec = trimmedString(info.audioCodec)
  const channels = positiveNumber(record.channels)
  const hasAudio =
    typeof info.hasAudio === 'boolean'
      ? info.hasAudio
      : Boolean(audioCodec) || (channels !== undefined && channels > 0)
  const colorPrimaries = trimmedString(info.colorPrimaries)
  const colorTransfer = trimmedString(info.colorTransfer)
  const colorMatrix = trimmedString(info.colorMatrix)
  return {
    width: Math.round(widthRaw),
    height: Math.round(heightRaw),
    ...(rotation !== undefined ? { rotation } : {}),
    ...(pixelAspectRatio !== undefined ? { pixelAspectRatio } : {}),
    ...(frameRate !== undefined ? { frameRate } : {}),
    ...(info.variableFrameRate === true ? { variableFrameRate: true } : {}),
    ...(container ? { container } : {}),
    ...(videoCodec ? { videoCodec } : {}),
    ...(audioCodec ? { audioCodec } : {}),
    hasAudio,
    durationSec,
    ...(bitDepthRaw !== undefined ? { bitDepth: Math.round(bitDepthRaw) } : {}),
    ...(colorPrimaries ? { colorPrimaries } : {}),
    ...(colorTransfer ? { colorTransfer } : {}),
    ...(colorMatrix ? { colorMatrix } : {}),
  }
}

function normalizeImageMediaInfo(record: Record<string, unknown>): ImageMediaInfo {
  const info = asObject(record.image)
  const widthRaw = positiveNumber(info.width) ?? positiveNumber(record.width) ?? 0
  const heightRaw = positiveNumber(info.height) ?? positiveNumber(record.height) ?? 0
  const format = trimmedString(info.format)
  return {
    width: Math.round(widthRaw),
    height: Math.round(heightRaw),
    ...(format ? { format } : {}),
    ...(typeof info.hasAlpha === 'boolean' ? { hasAlpha: info.hasAlpha } : {}),
  }
}

/**
 * 规范化任意历史/当前媒体条目为 v12 SourceMedia（保留可推导元数据）。
 * 旧 v1–v11 音频条目补 kind='audio' 与 checksumAlgo='fnv1a32x2'；视频/图片保持自身元数据。
 */
export function normalizeSourceMediaEntry(
  raw: unknown,
  key: string,
  fallbackSampleRate: number,
): SourceMedia {
  const record = asObject(raw)
  const id = trimmedString(record.id) ?? key
  const rawKind = record.kind
  const kind: MediaKind =
    rawKind === 'audio' || rawKind === 'video' || rawKind === 'image'
      ? rawKind
      : record.video && typeof record.video === 'object'
        ? 'video'
        : record.image && typeof record.image === 'object'
          ? 'image'
          : 'audio'
  const defaultFile = kind === 'audio' ? `media/${id}.wav` : `media/${id}`
  const file = trimmedString(record.file) ?? defaultFile
  const fileName = file.split(/[\\/]/).pop() ?? file
  const name = trimmedString(record.name) ?? (fileName || id)
  const checksum = trimmedString(record.checksum)
  const checksumAlgo = normalizeChecksumAlgo(record.checksumAlgo, kind)
  const storage = normalizeStorageFields(record)
  const origin = normalizeOrigin(record.origin)

  if (kind === 'image') {
    return {
      id,
      name,
      file,
      kind,
      duration: 0,
      sampleRate: 0,
      channels: 0,
      ...(checksum ? { checksum } : {}),
      checksumAlgo,
      image: normalizeImageMediaInfo(record),
      ...storage,
      ...(origin ? { origin } : {}),
    }
  }

  if (kind === 'video') {
    const video = normalizeVideoMediaInfo(record)
    const sampleRate = positiveNumber(record.sampleRate) ?? 0
    const channelsRaw = positiveNumber(record.channels)
    const bitDepthRaw = positiveNumber(record.bitDepth) ?? video.bitDepth
    const duration = positiveNumber(record.duration) ?? video.durationSec ?? 0
    return {
      id,
      name,
      file,
      kind,
      duration,
      sampleRate,
      channels: channelsRaw !== undefined ? Math.round(channelsRaw) : 0,
      ...(bitDepthRaw !== undefined ? { bitDepth: Math.round(bitDepthRaw) } : {}),
      ...(checksum ? { checksum } : {}),
      checksumAlgo,
      video,
      ...storage,
      ...(origin ? { origin } : {}),
    }
  }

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
  return {
    id,
    name,
    file,
    kind,
    duration,
    sampleRate,
    channels: Math.round(channels),
    bitDepth,
    ...(checksum ? { checksum } : {}),
    checksumAlgo,
    ...storage,
    ...(origin ? { origin } : {}),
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
  visualClips: readonly VisualClip[] = [],
): Set<string> {
  const ids = new Set<string>()
  for (const clip of clips) {
    if (isAudioClip(clip) && clip.filePath.trim()) ids.add(clip.filePath.trim())
  }
  for (const track of tracks) {
    const samplerId = track.sampler?.sampleMediaId ?? track.sampler?.sampleFile
    if (samplerId && samplerId.trim()) ids.add(samplerId.trim())
  }
  for (const clip of visualClips) {
    if (clip.mediaId.trim()) ids.add(clip.mediaId.trim())
  }
  return ids
}

export function collectUnreferencedSourceMedia(
  media: Record<string, SourceMedia> | undefined,
  clips: readonly AnyClip[],
  tracks: readonly AudioTrack[] = [],
  visualClips: readonly VisualClip[] = [],
): SourceMedia[] {
  if (!media) return []
  const referenced = collectReferencedMediaIds(clips, tracks, visualClips)
  return Object.entries(media)
    .filter(([id]) => !referenced.has(id))
    .map(([, entry]) => entry)
}

/** 返回移除未引用媒体后的新媒体表（纯函数；不修改输入）。 */
export function pruneUnreferencedMedia(
  media: Record<string, SourceMedia> | undefined,
  clips: readonly AnyClip[],
  tracks: readonly AudioTrack[] = [],
  visualClips: readonly VisualClip[] = [],
): Record<string, SourceMedia> {
  if (!media) return {}
  const referenced = collectReferencedMediaIds(clips, tracks, visualClips)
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

/** R2-A：找出视觉片段引用但媒体表缺失或运行时不可用的视觉媒体引用（按 mediaId 聚合） */
export function findMissingVisualMediaRefs(
  clips: readonly VisualClip[],
  mediaTable: Record<string, SourceMedia> | undefined,
  isRuntimeAvailable: (media: SourceMedia) => boolean,
): MediaRefSummary[] {
  const map = new Map<string, MediaRefSummary>()
  for (const clip of clips) {
    const mediaId = typeof clip.mediaId === 'string' ? clip.mediaId.trim() : ''
    if (!mediaId) continue
    const media = mediaTable?.[mediaId]
    const available = !!media && (media.kind === 'video' || media.kind === 'image') && isRuntimeAvailable(media)
    if (available) continue
    const existing = map.get(mediaId)
    if (existing) {
      if (!existing.clipIds.includes(clip.id)) existing.clipIds.push(clip.id)
    } else {
      map.set(mediaId, {
        mediaId,
        name: media?.name || clip.name,
        clipIds: [clip.id],
        kind: clip.kind === 'image' ? 'image' : 'video',
      })
    }
  }
  return Array.from(map.values())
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
