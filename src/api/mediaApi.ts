// R2-A：主进程媒体服务与协议 IPC 的共享类型（渲染进程 / preload / electron main 共用）。

import type { SourceMedia } from '../video/model'

export type VisualImportKind = 'video' | 'image'
export type MediaStoragePolicy = 'managed' | 'linked'
export type MediaJobOperation = 'import' | 'thumbnail' | 'proxy' | 'extract-audio'

export interface MediaJobProgressEvent {
  jobId?: string
  operation: MediaJobOperation
  phase: string
  processedBytes?: number
  totalBytes?: number
  ratio?: number
  mediaId?: string
}

export interface ImportVisualMediaRequest {
  filePath: string
  kindHint?: VisualImportKind
  /** 缺省 managed（工程自包含/未保存时暂存）；linked 仅记录路径（移动/缺失风险由 UI 提示） */
  storagePolicy?: MediaStoragePolicy
  /** 当前工程媒体表（用于相同内容按 sha256 复用，不重复复制） */
  existingMedia?: Record<string, SourceMedia>
  /** 渲染进程生成的任务 id（供进度事件与取消匹配） */
  jobId?: string
  /** 导入完成后是否顺带生成缩略图（失败不使导入失败，返回 thumbnailWarning） */
  generateThumbnail?: boolean
}

export interface MediaThumbnailResult {
  path: string
  token: string
  url: string
  cached: boolean
}

export interface ImportVisualMediaResult {
  media: SourceMedia
  reused: boolean
  /** 真实可读文件路径（staging / 工程 media / linked 源）；不写入 project.json */
  runtimePath: string
  token: string
  url: string
  thumbnail?: MediaThumbnailResult
  thumbnailWarning?: string
}

export interface MediaThumbnailOptions {
  atSec?: number
  maxWidth?: number
  jobId?: string
}

export interface MediaProxyOptions {
  /** 目标高度（自动策略可用非 540/720 值；主进程钳制为偶数 120..2160） */
  height?: number
  crf?: number
  jobId?: string
}

export interface MediaProxyResult {
  path: string
  token: string
  url: string
  height: number
  cached: boolean
}

export interface ExtractEmbeddedAudioOptions {
  jobId?: string
}

export interface AdoptExtractedAudioOptions {
  jobId?: string
}

export interface ExtractedAudioCacheResult {
  path: string
  token: string
  url: string
  bytes: number
  durationSec: number
  sampleRate: number
  channels: number
  bitDepth: number
  cached: boolean
}

export interface AdoptExtractedAudioResult {
  media: SourceMedia
  runtimePath: string
  token: string
  url: string
  reused: boolean
}

/** R2-A：保存工程时随工程复制/校验的视觉媒体清单条目（渲染进程从运行期路径映射生成） */
export interface ProjectMediaAsset {
  mediaId: string
  /** 相对工程根的媒体文件路径（如 media/m_xxx.mp4） */
  file: string
  kind?: VisualImportKind
  storage?: MediaStoragePolicy
  sourcePath?: string
}

export interface SaveProjectVisualMediaResult {
  copied: string[]
  skipped: string[]
  missing: string[]
}

/** R2-A：加载/恢复工程时解析并注册工程内媒体文件（返回可播放 URL/缩略图） */
export interface ResolvedProjectMediaEntry {
  mediaId: string
  ok: boolean
  runtimePath?: string
  token?: string
  url?: string
  thumbnailPath?: string
  thumbnailUrl?: string
  error?: string
}

export type ResolveProjectMediaResult = ResolvedProjectMediaEntry[]

export type MediaCacheTarget = 'thumbs' | 'proxies' | 'audioExtract'

export interface MediaCacheBucketStats {
  files: number
  bytes: number
}

export interface MediaCacheStats {
  thumbs: MediaCacheBucketStats
  proxies: MediaCacheBucketStats
  audioExtract: MediaCacheBucketStats
  total: MediaCacheBucketStats
}

export interface MediaCacheClearResult {
  ok: true
  removedFiles: number
  removedBytes: number
  stats: MediaCacheStats
}

export interface MediaCachePruneResult {
  removedFiles: number
  removedBytes: number
  stats: MediaCacheStats
}

export interface MediaToolchainInfo {
  ok: boolean
  tools?: Array<{
    name: 'ffmpeg' | 'ffprobe'
    version: string
    path: string
    source: 'env' | 'resources' | 'node_modules'
  }>
  error?: string
}
