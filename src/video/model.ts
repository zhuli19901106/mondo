// R2-A：视觉域数据模型（canvas / 视觉轨 / 视觉片段 / 基础变换）与规范化纯函数。
// 独立于现有音频/MIDI tracks/clips；持久化层把视觉片段嵌套在 visualTracks[].clips，
// 运行时 Project 使用 visualTracks（仅轨元数据/层级顺序）+ visualClips（扁平规范源）。
// 所有字段冻结见 design.md §3.2；时间单位：startTime/duration/sourceIn 为秒（帧网格由时间线操作保证）。

import type { AnyClip, AudioTrack } from '../audio/Clip'
import type { ImageMediaInfo, MediaKind, VideoMediaInfo } from './mediaInfo'
import type { TranscriptDocument } from './transcriptModel'
import {
  createDefaultTextClipData,
  normalizeTextClipData,
  type TextClipData,
} from './textModel'
import {
  isBlendMode,
  isDefaultVisualFilters,
  normalizeAnimations,
  normalizeSpeedCurve,
  normalizeVisualAudioDucking,
  normalizeVisualChromaKey,
  normalizeVisualFilters,
  normalizeVisualMask,
  normalizeVisualTransition,
  type AnimationTrack,
  type BlendMode,
  type Keyframe,
  type VisualAudioDucking,
  type VisualChromaKey,
  type VisualFilters,
  type VisualMask,
  type VisualTransition,
} from './editingModel'
import {
  isDefaultColorGrading,
  normalizeColorGrading,
  normalizeColorLuts,
  type ColorGrading,
  type ColorLut3D,
} from './colorGrading'

export type { ImageMediaInfo, MediaKind, VideoMediaInfo }

export type MediaChecksumAlgo = 'fnv1a32x2' | 'sha256'
export type MediaStorage = 'managed' | 'linked'
export type MediaOriginKind = 'imported' | 'recorded' | 'generated' | 'extracted'
export interface MediaOrigin {
  kind: MediaOriginKind
  provider?: string
  model?: string
  createdAt?: number
}

export type MediaProviderKind = MediaOriginKind

/** 工程媒体源（音频/视频/图片共用；v12 新增 kind/video/image/storage/origin 字段）。 */
export interface SourceMedia {
  id: string
  /** 原始文件名/媒体显示名（不随 clip 重命名改变） */
  name: string
  /** 工程内相对媒体路径（audio: media/<id>.wav；video/image: media/<id>.<ext>） */
  file: string
  /** 媒体时长（秒；图片为 0） */
  duration: number
  /** 实际采样率（Hz；无音频流的视频/图片为 0） */
  sampleRate: number
  /** 声道数（无音频流的视频/图片为 0） */
  channels: number
  /** 位深（PCM/视频采样位深） */
  bitDepth?: number
  /** 内容校验摘要（可用于查重） */
  checksum?: string
  /** 媒体类型（旧 v11 音频迁移为 audio） */
  kind: MediaKind
  /** 校验算法：音频旧摘要 fnv1a32x2；视频/图片流式 sha256 */
  checksumAlgo?: MediaChecksumAlgo
  /** 视频元数据（kind=video 时） */
  video?: VideoMediaInfo
  /** 图片元数据（kind=image 时） */
  image?: ImageMediaInfo
  /** 存储策略：managed 工程自包含 / linked 外链（有移动/缺失风险） */
  storage?: MediaStorage
  /** linked 模式的原始绝对路径（managed 不保存） */
  linkedPath?: string
  /** 来源/生成记录（导入/录制/提取/生成） */
  origin?: MediaOrigin
}

export type VisualTrackKind = 'video' | 'subtitle'
export type VisualClipKind = 'video' | 'image' | 'text' | 'adjustment' | 'compound'

export interface CanvasSettings {
  width: number
  height: number
  frameRate: number
  sampleRate: number
  colorSpace: 'sRGB'
  background: string
}

export const DEFAULT_CANVAS_WIDTH = 1920
export const DEFAULT_CANVAS_HEIGHT = 1080
export const DEFAULT_CANVAS_FPS = 30
export const DEFAULT_SAMPLE_RATE = 48000
export const MIN_CANVAS_EDGE = 16
export const MAX_CANVAS_EDGE = 7680
export const DEFAULT_IMAGE_DURATION_SEC = 4
export const DEFAULT_TEXT_DURATION_SEC = 3
export const MIN_CLIP_DURATION_SEC = 0.001

export function createDefaultCanvas(): CanvasSettings {
  return {
    width: DEFAULT_CANVAS_WIDTH,
    height: DEFAULT_CANVAS_HEIGHT,
    frameRate: DEFAULT_CANVAS_FPS,
    sampleRate: DEFAULT_SAMPLE_RATE,
    colorSpace: 'sRGB',
    background: '#000000',
  }
}

function asRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function evenEdge(value: unknown, fallback: number): number {
  const raw = finiteNumber(value) ?? fallback
  const rounded = Math.round(raw / 2) * 2
  return clamp(rounded, MIN_CANVAS_EDGE, MAX_CANVAS_EDGE)
}

export function normalizeCanvasSettings(raw: unknown): CanvasSettings {
  const record = asRecord(raw)
  const width = evenEdge(record.width, DEFAULT_CANVAS_WIDTH)
  const height = evenEdge(record.height, DEFAULT_CANVAS_HEIGHT)
  const fpsRaw = finiteNumber(record.frameRate)
  const frameRate =
    fpsRaw && fpsRaw > 0
      ? Math.round(clamp(fpsRaw, 1, 240) * 1000) / 1000
      : DEFAULT_CANVAS_FPS
  const sampleRateRaw = finiteNumber(record.sampleRate)
  const sampleRate =
    sampleRateRaw && sampleRateRaw > 0
      ? Math.round(clamp(sampleRateRaw, 8000, 192000))
      : DEFAULT_SAMPLE_RATE
  const background =
    typeof record.background === 'string' && /^#[0-9a-fA-F]{6}$/.test(record.background.trim())
      ? record.background.trim().toLowerCase()
      : '#000000'
  return {
    width,
    height,
    frameRate,
    sampleRate,
    colorSpace: 'sRGB',
    background,
  }
}

/** 源画面归一化裁剪：left/top/right/bottom 为四边向内裁剪比例，合计不超过 0.98。 */
export interface CropRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface ClipTransform {
  /** 相对画布中心的像素偏移（+x 向右，+y 向下） */
  x: number
  y: number
  /** 相对 contain/cover 适配后尺寸的缩放系数；1 = 基础适配 */
  scale: number
  /** 旋转角度（度；正值顺时针） */
  rotation: number
  /** 锚点：源基准矩形内归一化位置 0..1 */
  anchorX: number
  anchorY: number
  /** 不透明度 0..1 */
  opacity: number
  crop: CropRect
  flipX: boolean
  flipY: boolean
  fit: 'contain' | 'cover'
  /** R2-B schema v13：非等比缩放与混合模式（缺省不写入，兼容 v12 对象） */
  scaleX?: number
  scaleY?: number
  blendMode?: BlendMode
}

export function createDefaultClipTransform(): ClipTransform {
  return {
    x: 0,
    y: 0,
    scale: 1,
    rotation: 0,
    anchorX: 0.5,
    anchorY: 0.5,
    opacity: 1,
    crop: { left: 0, top: 0, right: 0, bottom: 0 },
    flipX: false,
    flipY: false,
    fit: 'contain',
  }
}

export const MAX_CROP_TOTAL = 0.98

export function normalizeCropRect(raw: unknown): CropRect {
  const record = asRecord(raw)
  const round = (value: number): number => Math.round(value * 1e6) / 1e6
  const norm = (value: unknown): number => round(clamp(finiteNumber(value) ?? 0, 0, 0.95))
  let left = norm(record.left)
  let right = norm(record.right)
  if (left + right > MAX_CROP_TOTAL) {
    right = Math.max(0, round(MAX_CROP_TOTAL - left))
    if (left + right > MAX_CROP_TOTAL) left = Math.max(0, round(MAX_CROP_TOTAL - right))
  }
  let top = norm(record.top)
  let bottom = norm(record.bottom)
  if (top + bottom > MAX_CROP_TOTAL) {
    bottom = Math.max(0, round(MAX_CROP_TOTAL - top))
    if (top + bottom > MAX_CROP_TOTAL) top = Math.max(0, round(MAX_CROP_TOTAL - bottom))
  }
  return { left, top, right, bottom }
}

export function normalizeClipTransform(raw: unknown): ClipTransform {
  const record = asRecord(raw)
  const x = finiteNumber(record.x)
  const y = finiteNumber(record.y)
  const scale = finiteNumber(record.scale)
  const rotation = finiteNumber(record.rotation)
  const anchorX = finiteNumber(record.anchorX)
  const anchorY = finiteNumber(record.anchorY)
  const opacity = finiteNumber(record.opacity)
  const scaleX = finiteNumber(record.scaleX)
  const scaleY = finiteNumber(record.scaleY)
  const base: ClipTransform = {
    x: x === undefined ? 0 : clamp(x, -100_000, 100_000),
    y: y === undefined ? 0 : clamp(y, -100_000, 100_000),
    scale: scale === undefined ? 1 : clamp(scale, 0.01, 100),
    rotation: rotation === undefined ? 0 : clamp(rotation, -3600, 3600),
    anchorX: anchorX === undefined ? 0.5 : clamp(anchorX, 0, 1),
    anchorY: anchorY === undefined ? 0.5 : clamp(anchorY, 0, 1),
    opacity: opacity === undefined ? 1 : clamp(opacity, 0, 1),
    crop: normalizeCropRect(record.crop),
    flipX: record.flipX === true,
    flipY: record.flipY === true,
    fit: record.fit === 'cover' ? 'cover' : 'contain',
  }
  if (scaleX !== undefined) {
    const normalized = Math.round(clamp(scaleX, 0.01, 100) * 1e6) / 1e6
    if (Math.abs(normalized - 1) > 1e-9) base.scaleX = normalized
  }
  if (scaleY !== undefined) {
    const normalized = Math.round(clamp(scaleY, 0.01, 100) * 1e6) / 1e6
    if (Math.abs(normalized - 1) > 1e-9) base.scaleY = normalized
  }
  if (isBlendMode(record.blendMode) && record.blendMode !== 'normal') {
    base.blendMode = record.blendMode
  }
  return base
}

export interface VisualAudioSettings {
  muted: boolean
  gain: number
  fadeIn?: number
  fadeOut?: number
}

export interface VisualClip {
  id: string
  trackId: string
  kind: VisualClipKind
  name: string
  mediaId: string
  startTime: number
  duration: number
  sourceIn: number
  transform: ClipTransform
  /** 视频内嵌音频基础参数（image 片段无此字段） */
  audio?: VisualAudioSettings
  /** 变速倍率（0.25..4；R2-B 支持常规速度/定格/倒放） */
  speed?: number
  /** R2-B：基础曲线变速（片段内局部时间 -> 速度倍率；存在时优先于标量 speed） */
  speedCurve?: Keyframe[]
  /** R2-B：倒放基础（源时间从片段源出点向前） */
  reverse?: boolean
  /** R2-B：定格帧（源时间停在 sourceIn） */
  freezeFrame?: boolean
  /** R2-B：变速保持音调（基础 WSOLA；预览/导出/提取音频共用） */
  preservePitch?: boolean
  /** R2-B schema v13 可选扩展（缺省不写入以兼容 v12 对象） */
  /** R2-C schema v14：文本/字幕片段数据（仅 kind='text'） */
  text?: TextClipData
  /** R2-D：复合片段/预合成引用（仅 kind='compound'；指向 Project.precomps） */
  precompId?: string
  /** R2-D：完整调色（曲线/色轮/HSL/LUT 引用；调整层或普通视觉片段均可） */
  colorGrading?: ColorGrading
  extraMasks?: VisualMask[]
  filters?: VisualFilters
  transition?: VisualTransition
  mask?: VisualMask
  chromaKey?: VisualChromaKey
  animations?: AnimationTrack[]
  audioDucking?: VisualAudioDucking
  /** 提取音频生成独立 AudioClip 后记录来源关联（不强制联动） */
  linkedAudioClipId?: string
  linkedAudioGroupId?: string
  locked?: boolean
  color?: string
}

export interface VisualSequence {
  id: string
  name: string
  canvas: CanvasSettings
  tracks: VisualTrack[]
  clips: VisualClip[]
  audioTracks: AudioTrack[]
  audioClips: AnyClip[]
}

export interface PrecompDefinition {
  id: string
  name: string
  canvas: CanvasSettings
  tracks: VisualTrack[]
  clips: VisualClip[]
}

export interface VisualTrack {
  id: string
  kind: VisualTrackKind
  name: string
  color?: string
  hidden?: boolean
  locked?: boolean
}

/** 持久化形状：视觉片段嵌套在所属轨道内（运行时扁平化到 Project.visualClips）。 */
export interface PersistedVisualTrack extends VisualTrack {
  clips: VisualClip[]
}

let visualIdCounter = 0
export function genVisualId(prefix = 'vclip'): string {
  visualIdCounter += 1
  return `${prefix}_${Date.now().toString(36)}_${visualIdCounter}`
}

export function normalizeVisualAudio(raw: unknown): VisualAudioSettings {
  const record = asRecord(raw)
  const gain = finiteNumber(record.gain)
  const fadeIn = finiteNumber(record.fadeIn)
  const fadeOut = finiteNumber(record.fadeOut)
  return {
    muted: record.muted === true,
    gain: gain === undefined ? 1 : clamp(gain, 0, 8),
    ...(fadeIn !== undefined && fadeIn > 0 ? { fadeIn: clamp(fadeIn, 0, 3600) } : {}),
    ...(fadeOut !== undefined && fadeOut > 0 ? { fadeOut: clamp(fadeOut, 0, 3600) } : {}),
  }
}

export function normalizeVisualClip(
  raw: unknown,
  fallbackTrackId = '',
  fallbackIndex = 0,
): VisualClip {
  const record = asRecord(raw)
  const kind: VisualClipKind =
    record.kind === 'image'
      ? 'image'
      : record.kind === 'text'
        ? 'text'
        : record.kind === 'adjustment'
          ? 'adjustment'
          : record.kind === 'compound'
            ? 'compound'
            : 'video'
  const id =
    typeof record.id === 'string' && record.id.trim()
      ? record.id.trim()
      : `vclip_${fallbackIndex + 1}`
  const trackId =
    typeof record.trackId === 'string' && record.trackId.trim()
      ? record.trackId.trim()
      : fallbackTrackId
  const name =
    typeof record.name === 'string' && record.name.trim()
      ? record.name.trim()
      : kind === 'image'
        ? `图片 ${fallbackIndex + 1}`
        : kind === 'text'
          ? `文本 ${fallbackIndex + 1}`
          : kind === 'adjustment'
            ? `调整层 ${fallbackIndex + 1}`
            : `视频 ${fallbackIndex + 1}`
  const mediaId = typeof record.mediaId === 'string' ? record.mediaId.trim() : ''
  const startTime = Math.max(0, finiteNumber(record.startTime) ?? 0)
  const durationRaw = finiteNumber(record.duration)
  const duration =
    durationRaw !== undefined && durationRaw > 0
      ? durationRaw
      : kind === 'image'
        ? DEFAULT_IMAGE_DURATION_SEC
        : kind === 'text'
          ? DEFAULT_TEXT_DURATION_SEC
          : kind === 'adjustment'
            ? 5
            : kind === 'compound'
              ? 5
              : MIN_CLIP_DURATION_SEC
  const sourceIn =
    kind === 'text' || kind === 'adjustment'
      ? 0
      : Math.max(0, finiteNumber(record.sourceIn) ?? 0)
  const precompId =
    kind === 'compound' && typeof record.precompId === 'string' && record.precompId.trim()
      ? record.precompId.trim()
      : undefined
  const textData =
    kind === 'text'
      ? record.text !== undefined
        ? normalizeTextClipData(record.text)
        : createDefaultTextClipData('')
      : undefined
  const speedRaw = finiteNumber(record.speed)
  const linkedAudioClipId =
    typeof record.linkedAudioClipId === 'string' && record.linkedAudioClipId.trim()
      ? record.linkedAudioClipId.trim()
      : undefined
  const linkedAudioGroupId =
    typeof record.linkedAudioGroupId === 'string' && record.linkedAudioGroupId.trim()
      ? record.linkedAudioGroupId.trim()
      : undefined
  const color =
    typeof record.color === 'string' && record.color.trim() ? record.color.trim() : undefined
  const filters = record.filters ? normalizeVisualFilters(record.filters) : undefined
  const colorGrading = record.colorGrading ? normalizeColorGrading(record.colorGrading) : undefined
  const speedCurve = normalizeSpeedCurve(record.speedCurve)
  const transition = normalizeVisualTransition(record.transition)
  const mask = normalizeVisualMask(record.mask)
  const extraMasksRaw = Array.isArray(record['extraMasks']) ? record['extraMasks'] : []
  const extraMasks = extraMasksRaw
    .map((item) => normalizeVisualMask(item))
    .filter((item): item is VisualMask => Boolean(item))
    .slice(0, 8)
  const chromaKey = normalizeVisualChromaKey(record.chromaKey)
  const animations = normalizeAnimations(record.animations)
  const audioDucking = normalizeVisualAudioDucking(record.audioDucking)
  return {
    id,
    trackId,
    kind,
    name,
    mediaId,
    startTime,
    duration,
    sourceIn,
    transform: normalizeClipTransform(record.transform),
    ...(kind === 'video' ? { audio: normalizeVisualAudio(record.audio) } : {}),
    ...(textData ? { text: textData } : {}),
    ...(precompId ? { precompId } : {}),
    ...(speedRaw !== undefined && speedRaw > 0 ? { speed: clamp(speedRaw, 0.25, 4) } : {}),
    ...(speedCurve ? { speedCurve } : {}),
    ...(record.reverse === true ? { reverse: true } : {}),
    ...(record.freezeFrame === true ? { freezeFrame: true } : {}),
    ...(record.preservePitch === true ? { preservePitch: true } : {}),
    ...(filters && !isDefaultVisualFilters(filters) ? { filters } : {}),
    ...(colorGrading && !isDefaultColorGrading(colorGrading) ? { colorGrading } : {}),
    ...(transition ? { transition } : {}),
    ...(mask ? { mask } : {}),
    ...(extraMasks.length > 0 ? { extraMasks } : {}),
    ...(chromaKey ? { chromaKey } : {}),
    ...(animations ? { animations } : {}),
    ...(audioDucking ? { audioDucking } : {}),
    ...(linkedAudioClipId ? { linkedAudioClipId } : {}),
    ...(linkedAudioGroupId ? { linkedAudioGroupId } : {}),
    ...(record.locked === true ? { locked: true } : {}),
    ...(color ? { color } : {}),
  }
}

export function normalizeVisualTrack(raw: unknown, fallbackIndex = 0): VisualTrack {
  const record = asRecord(raw)
  const kind: VisualTrackKind = record.kind === 'subtitle' ? 'subtitle' : 'video'
  const id =
    typeof record.id === 'string' && record.id.trim()
      ? record.id.trim()
      : `vtrack_${fallbackIndex + 1}`
  const name =
    typeof record.name === 'string' && record.name.trim()
      ? record.name.trim()
      : kind === 'subtitle'
        ? `字幕轨 ${fallbackIndex + 1}`
        : `视频轨 ${fallbackIndex + 1}`
  const color =
    typeof record.color === 'string' && record.color.trim() ? record.color.trim() : undefined
  return {
    id,
    kind,
    name,
    ...(color ? { color } : {}),
    ...(record.hidden === true ? { hidden: true } : {}),
    ...(record.locked === true ? { locked: true } : {}),
  }
}

/** 规范化持久化 visualTracks（嵌套 clips），保证轨道 id 唯一并强制 clip.trackId 归属所在轨。 */
export function normalizePersistedVisualTracks(raw: unknown): PersistedVisualTrack[] {
  const records = Array.isArray(raw) ? raw : []
  const tracks: PersistedVisualTrack[] = []
  const usedIds = new Set<string>()
  let clipIndex = 0
  records.forEach((rawTrack, trackIndex) => {
    const track = normalizeVisualTrack(rawTrack, trackIndex)
    let id = track.id
    let suffix = 2
    while (usedIds.has(id)) {
      id = `${track.id}_${suffix}`
      suffix += 1
    }
    usedIds.add(id)
    const rawClipsRaw = asRecord(rawTrack).clips
    const rawClips = Array.isArray(rawClipsRaw) ? rawClipsRaw : []
    const clips = rawClips.map((rawClip) => {
      const clip = normalizeVisualClip(rawClip, id, clipIndex)
      clipIndex += 1
      return { ...clip, trackId: id }
    })
    tracks.push({ ...track, id, clips })
  })
  return tracks
}

/** 持久化嵌套视觉轨 → 运行时 { visualTracks(仅轨元数据), visualClips(扁平规范源) }。 */
export function unpackPersistedVisualTracks(raw: unknown): {
  tracks: VisualTrack[]
  clips: VisualClip[]
} {
  const persisted = normalizePersistedVisualTracks(raw)
  const tracks: VisualTrack[] = []
  const clips: VisualClip[] = []
  for (const { clips: trackClips, ...track } of persisted) {
    tracks.push(track)
    clips.push(...trackClips)
  }
  return { tracks, clips }
}

/** 运行时 visualTracks + visualClips → 持久化嵌套轨道（丢弃无对应轨道的孤儿片段）。 */
export function groupVisualClipsIntoTracks(
  rawTracks: unknown,
  rawClips: unknown,
): PersistedVisualTrack[] {
  const trackRecords = Array.isArray(rawTracks) ? rawTracks : []
  const tracks: VisualTrack[] = []
  const usedIds = new Set<string>()
  trackRecords.forEach((rawTrack, index) => {
    const track = normalizeVisualTrack(rawTrack, index)
    let id = track.id
    let suffix = 2
    while (usedIds.has(id)) {
      id = `${track.id}_${suffix}`
      suffix += 1
    }
    usedIds.add(id)
    tracks.push({ ...track, id })
  })
  const clipMap = new Map<string, VisualClip[]>()
  for (const track of tracks) clipMap.set(track.id, [])
  const clipRecords = Array.isArray(rawClips) ? rawClips : []
  clipRecords.forEach((rawClip, index) => {
    const clip = normalizeVisualClip(rawClip, '', index)
    const bucket = clipMap.get(clip.trackId)
    if (bucket) bucket.push(clip)
  })
  return tracks.map((track) => ({ ...track, clips: clipMap.get(track.id) ?? [] }))
}

export function createVisualTrack(index = 0, name?: string, kind: VisualTrackKind = 'video'): VisualTrack {
  return {
    id: genVisualId('vtrack'),
    kind,
    name: name?.trim() || (kind === 'subtitle' ? `字幕轨 ${index + 1}` : `视频轨 ${index + 1}`),
  }
}

export interface CreateVisualClipParams {
  id?: string
  trackId: string
  kind: VisualClipKind
  name: string
  mediaId?: string
  startTime?: number
  duration: number
  sourceIn?: number
  transform?: Partial<ClipTransform>
  audio?: Partial<VisualAudioSettings>
  text?: TextClipData
  precompId?: string
  speed?: number
  speedCurve?: Keyframe[]
  reverse?: boolean
  freezeFrame?: boolean
  preservePitch?: boolean
  filters?: Partial<VisualFilters>
  colorGrading?: ColorGrading
  transition?: VisualTransition
  mask?: VisualMask
  extraMasks?: VisualMask[]
  chromaKey?: VisualChromaKey
  animations?: AnimationTrack[]
  audioDucking?: VisualAudioDucking
  linkedAudioClipId?: string
  linkedAudioGroupId?: string
  locked?: boolean
  color?: string
}

export function createVisualClip(params: CreateVisualClipParams): VisualClip {
  const raw = {
    id: params.id ?? genVisualId('vclip'),
    trackId: params.trackId,
    kind: params.kind,
    name: params.name,
    mediaId: params.mediaId ?? '',
    startTime: params.startTime ?? 0,
    duration: params.duration,
    sourceIn: params.sourceIn ?? 0,
    transform: params.transform ?? {},
    audio:
      params.kind === 'video'
        ? { ...(params.audio ?? {}) }
        : undefined,
    text: params.kind === 'text' ? params.text ?? createDefaultTextClipData('') : params.text,
    precompId: params.kind === 'compound' ? params.precompId : undefined,
    speed: params.speed,
    speedCurve: params.speedCurve,
    reverse: params.reverse,
    freezeFrame: params.freezeFrame,
    preservePitch: params.preservePitch,
    filters: params.filters,
    colorGrading: params.colorGrading,
    transition: params.transition,
    mask: params.mask,
    extraMasks: params.extraMasks,
    chromaKey: params.chromaKey,
    animations: params.animations,
    audioDucking: params.audioDucking,
    linkedAudioClipId: params.linkedAudioClipId,
    linkedAudioGroupId: params.linkedAudioGroupId,
    locked: params.locked,
    color: params.color,
  }
  return normalizeVisualClip(raw, params.trackId, 0)
}

export function cloneVisualClip(clip: VisualClip): VisualClip {
  return structuredClone(clip)
}

export function normalizePrecomp(raw: unknown, fallbackIndex = 0): PrecompDefinition | null {
  if (!raw || typeof raw !== 'object') return null
  const record = asRecord(raw)
  const id =
    typeof record.id === 'string' && record.id.trim()
      ? record.id.trim()
      : `precomp_${fallbackIndex + 1}`
  const name =
    typeof record.name === 'string' && record.name.trim()
      ? record.name.trim()
      : `复合片段 ${fallbackIndex + 1}`
  const rawTracks = Array.isArray(record.tracks)
    ? record.tracks
    : Array.isArray(record.visualTracks)
      ? record.visualTracks
      : []
  const unpacked = unpackPersistedVisualTracks(rawTracks)
  return {
    id,
    name,
    canvas: normalizeCanvasSettings(record.canvas),
    tracks: unpacked.tracks,
    clips: unpacked.clips,
  }
}

export function normalizePrecomps(raw: unknown): PrecompDefinition[] {
  if (!Array.isArray(raw)) return []
  const out: PrecompDefinition[] = []
  const seen = new Set<string>()
  raw.forEach((item, index) => {
    if (out.length >= 32) return
    const precomp = normalizePrecomp(item, index)
    if (!precomp) return
    let id = precomp.id
    let suffix = 2
    while (seen.has(id)) {
      id = `${precomp.id}_${suffix}`
      suffix += 1
    }
    precomp.id = id
    seen.add(id)
    out.push(precomp)
  })
  return out
}

/** 运行时复合片段解析：检测缺失/循环引用，返回 null 表示不可渲染（不崩溃） */
export function findRenderablePrecomp(
  precomps: readonly PrecompDefinition[] | undefined,
  precompId: string | undefined,
  activeStack: readonly string[] = [],
): PrecompDefinition | null {
  if (!precompId) return null
  if (activeStack.includes(precompId)) return null
  if (activeStack.length >= 4) return null
  return (precomps ?? []).find((item) => item.id === precompId) ?? null
}

/** 读取视频片段内嵌音频有效参数（图片/无设置时返回静音 0 增益，调用方仍应按 kind 判断）。 */
export function effectiveVisualAudio(clip: VisualClip): VisualAudioSettings {
  if (clip.kind !== 'video') return { muted: true, gain: 0 }
  return normalizeVisualAudio(clip.audio)
}
