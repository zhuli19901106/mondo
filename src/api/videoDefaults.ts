// R2-A：视频编辑/导出默认偏好（~/.mondo/state.json 持久化；纯函数可在主进程/渲染进程共享）
export const VIDEO_EXPORT_HEIGHTS = [1080, 720, 540, 360] as const
export type VideoExportHeight = (typeof VIDEO_EXPORT_HEIGHTS)[number]

export const VIDEO_EXPORT_FPS_OPTIONS = [24, 25, 30, 60] as const
export type VideoExportFps = (typeof VIDEO_EXPORT_FPS_OPTIONS)[number]

export const VIDEO_PROXY_HEIGHTS = [540, 720] as const
export type VideoProxyHeight = (typeof VIDEO_PROXY_HEIGHTS)[number]

export const VIDEO_STORAGE_POLICIES = ['managed', 'linked'] as const
export type VideoStoragePolicy = (typeof VIDEO_STORAGE_POLICIES)[number]

export interface VideoDefaults {
  exportHeight: VideoExportHeight
  exportFps: VideoExportFps
  exportCrf: number
  imageDurationSec: number
}

export const DEFAULT_VIDEO_DEFAULTS: VideoDefaults = {
  exportHeight: 1080,
  exportFps: 30,
  exportCrf: 18,
  imageDurationSec: 4,
}

export const DEFAULT_VIDEO_PROXY_ENABLED = true
export const DEFAULT_VIDEO_PROXY_HEIGHT: VideoProxyHeight = 720
export const DEFAULT_VIDEO_STORAGE_POLICY: VideoStoragePolicy = 'managed'
export const DEFAULT_MEDIA_CACHE_LIMIT_MB = 2048
export const DEFAULT_VIDEO_LONG_SOURCE_THRESHOLD_SEC = 120
export const MIN_VIDEO_LONG_SOURCE_THRESHOLD_SEC = 10
export const MAX_VIDEO_LONG_SOURCE_THRESHOLD_SEC = 3600
export const DEFAULT_VIDEO_CANVAS_WIDTH = 1920
export const DEFAULT_VIDEO_CANVAS_HEIGHT = 1080
export const DEFAULT_VIDEO_CANVAS_FPS = 30
export const VIDEO_CANVAS_FPS_OPTIONS = [24, 25, 30, 50, 60] as const

export function normalizeVideoCanvasWidth(value: unknown, fallback = DEFAULT_VIDEO_CANVAS_WIDTH): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  const even = Math.round(Math.max(16, Math.min(7680, num)) / 2) * 2
  return even
}

export function normalizeVideoCanvasHeight(value: unknown, fallback = DEFAULT_VIDEO_CANVAS_HEIGHT): number {
  return normalizeVideoCanvasWidth(value, fallback)
}

export function normalizeVideoCanvasFps(value: unknown, fallback = DEFAULT_VIDEO_CANVAS_FPS): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.round(Math.max(1, Math.min(240, num)) * 1000) / 1000
}

export function normalizeVideoProxyEnabled(value: unknown, fallback = DEFAULT_VIDEO_PROXY_ENABLED): boolean {
  return typeof value === 'boolean' ? value : fallback
}

export function normalizeVideoProxyHeight(
  value: unknown,
  fallback: VideoProxyHeight = DEFAULT_VIDEO_PROXY_HEIGHT,
): VideoProxyHeight {
  const num = typeof value === 'number' ? value : Number(value)
  return (VIDEO_PROXY_HEIGHTS as readonly number[]).includes(num)
    ? (num as VideoProxyHeight)
    : fallback
}

export function normalizeVideoStoragePolicy(
  value: unknown,
  fallback: VideoStoragePolicy = DEFAULT_VIDEO_STORAGE_POLICY,
): VideoStoragePolicy {
  return value === 'linked' || value === 'managed' ? value : fallback
}

export function normalizeMediaCacheLimitMb(value: unknown, fallback = DEFAULT_MEDIA_CACHE_LIMIT_MB): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(32, Math.min(65536, Math.round(num)))
}

export function normalizeVideoExportHeight(value: unknown, fallback: VideoExportHeight = 1080): VideoExportHeight {
  const num = typeof value === 'number' ? value : Number(value)
  return (VIDEO_EXPORT_HEIGHTS as readonly number[]).includes(num)
    ? (num as VideoExportHeight)
    : fallback
}

export function normalizeVideoExportFps(value: unknown, fallback: VideoExportFps = 30): VideoExportFps {
  const num = typeof value === 'number' ? value : Number(value)
  return (VIDEO_EXPORT_FPS_OPTIONS as readonly number[]).includes(num)
    ? (num as VideoExportFps)
    : fallback
}

export function normalizeVideoExportCrf(value: unknown, fallback = 18): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(0, Math.min(51, Math.round(num)))
}

export function normalizeVideoImageDuration(value: unknown, fallback = 4): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.round(Math.max(0.5, Math.min(60, num)) * 10) / 10
}

export function normalizeVideoLongSourceThresholdSec(
  value: unknown,
  fallback = DEFAULT_VIDEO_LONG_SOURCE_THRESHOLD_SEC,
): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.round(
    Math.max(MIN_VIDEO_LONG_SOURCE_THRESHOLD_SEC, Math.min(MAX_VIDEO_LONG_SOURCE_THRESHOLD_SEC, num)),
  )
}
