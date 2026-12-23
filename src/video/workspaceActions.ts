// R2-A：视频工作区共享动作（UI/命令复用）：从真实对话框导入视觉媒体入工程/运行时表，添加片段到视觉时间线。

import type { ImportVisualMediaResult, VisualImportKind } from '../api/mediaApi'
import { notifyError, notifySuccess, notifyWarning } from '../state/notificationStore'
import { formatErrorMessage } from '../state/notificationStore'
import { useProjectStore } from '../state/projectStore'
import { clipFrameSpan, frameOf } from './timebase'
import { evaluateProxyAutoPolicy } from './projectDiagnostics'
import { addVisualClip, addVisualTrack } from './timelineOps'
import {
  DEFAULT_VIDEO_DEFAULTS,
  DEFAULT_VIDEO_LONG_SOURCE_THRESHOLD_SEC,
  DEFAULT_VIDEO_PROXY_ENABLED,
  DEFAULT_VIDEO_PROXY_HEIGHT,
  DEFAULT_VIDEO_STORAGE_POLICY,
  normalizeVideoImageDuration,
  normalizeVideoLongSourceThresholdSec,
  normalizeVideoProxyEnabled,
  normalizeVideoProxyHeight,
  normalizeVideoStoragePolicy,
} from '../api/videoDefaults'

export interface ImportVisualFilesResult {
  results: ImportVisualMediaResult[]
  errors: string[]
}

export interface VisualFileEntry {
  filePath: string
  fileName?: string
  kind: VisualImportKind
}

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv', '.avi'])
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'])

export function inferVisualFileKind(fileNameOrPath: string): VisualImportKind | null {
  const base = fileNameOrPath.split(/[\\/]/).pop() ?? fileNameOrPath
  const dot = base.lastIndexOf('.')
  const ext = dot >= 0 ? base.slice(dot).toLowerCase() : ''
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  return null
}

async function importVisualEntries(
  entries: VisualFileEntry[],
  callbacks: {
    onJobStart?: (jobId: string) => void
    onJobDone?: (jobId: string) => void
  } = {},
  initialErrors: string[] = [],
): Promise<ImportVisualFilesResult> {
  const results: ImportVisualMediaResult[] = []
  const errors: string[] = [...initialErrors]
  let storagePolicy = DEFAULT_VIDEO_STORAGE_POLICY
  let proxyEnabled = DEFAULT_VIDEO_PROXY_ENABLED
  let proxyHeight = DEFAULT_VIDEO_PROXY_HEIGHT
  let longThresholdSec = DEFAULT_VIDEO_LONG_SOURCE_THRESHOLD_SEC
  try {
    const user = await window.mondo.getUserState()
    storagePolicy = normalizeVideoStoragePolicy(user.settings.videoStoragePolicy)
    proxyEnabled = normalizeVideoProxyEnabled(user.settings.videoProxyEnabled)
    proxyHeight = normalizeVideoProxyHeight(user.settings.videoProxyHeight)
    longThresholdSec = normalizeVideoLongSourceThresholdSec(
      user.settings.videoLongSourceThresholdSec,
    )
  } catch (err) {
    console.warn('[mondo] 读取视觉媒体导入偏好失败，使用受管/代理默认值:', err)
  }
  let index = 0
  for (const file of entries) {
    const kind = file.kind
    const jobId = `visual-import-${kind}-${Date.now().toString(36)}-${index++}`
    callbacks.onJobStart?.(jobId)
    try {
      const existingMedia = useProjectStore.getState().project.media
      const result = await window.mondo.importVisualMedia({
        filePath: file.filePath,
        kindHint: kind,
        storagePolicy,
        existingMedia,
        generateThumbnail: true,
        jobId,
      })
      useProjectStore.getState().registerVisualMedia(result.media, {
        runtimePath: result.runtimePath,
        url: result.url,
        ...(result.thumbnail?.url ? { thumbnailUrl: result.thumbnail.url } : {}),
        ...(result.thumbnail?.path ? { thumbnailPath: result.thumbnail.path } : {}),
      })
      results.push(result)
      if (result.reused) {
        notifySuccess('已复用已有媒体', result.media.name)
      } else {
        notifySuccess(
          kind === 'image' ? '已导入图片' : '已导入视频',
          storagePolicy === 'linked' ? `${result.media.name}（链接）` : result.media.name,
        )
      }
      if (result.thumbnailWarning) {
        notifyWarning('缩略图生成失败', result.thumbnailWarning)
      }
      // R2-G：自动代理策略（高于代理高度或长素材 ≥阈值；失败不阻断导入，预览回退原片）
      const proxyPolicy = evaluateProxyAutoPolicy(result.media, {
        proxyEnabled,
        proxyHeight,
        longThresholdSec,
      })
      if (proxyPolicy.expected) {
        try {
          const proxy = await window.mondo.generateMediaProxy(
            result.media,
            result.runtimePath,
            {
              height: proxyPolicy.targetHeight,
              crf: 28,
              jobId,
            },
          )
          const current = useProjectStore.getState().visualMediaRuntime[result.media.id]
          useProjectStore.getState().setVisualMediaRuntime(result.media.id, {
            runtimePath: current?.runtimePath ?? result.runtimePath,
            url: current?.url ?? result.url,
            ...(current?.thumbnailUrl ? { thumbnailUrl: current.thumbnailUrl } : {}),
            ...(current?.thumbnailPath ? { thumbnailPath: current.thumbnailPath } : {}),
            proxyUrl: proxy.url,
            proxyPath: proxy.path,
          })
        } catch (proxyErr) {
          notifyWarning(
            '自动生成代理失败（预览将使用原视频）',
            formatErrorMessage(proxyErr),
          )
        }
      }
    } catch (err) {
      const message = formatErrorMessage(err)
      errors.push(message)
      notifyError(kind === 'image' ? '导入图片失败' : '导入视频失败', message)
    } finally {
      callbacks.onJobDone?.(jobId)
    }
  }
  return { results, errors }
}

export async function importVisualFilesToProject(
  kind: VisualImportKind,
  callbacks: {
    onJobStart?: (jobId: string) => void
    onJobDone?: (jobId: string) => void
  } = {},
): Promise<ImportVisualFilesResult> {
  const files = await window.mondo.openVisualFiles(kind)
  return importVisualEntries(
    files.map((file) => ({ filePath: file.filePath, fileName: file.fileName, kind })),
    callbacks,
  )
}

/** R2-A：从系统拖入文件导入（按扩展名自动判断视频/图片；不支持的扩展名返回可读错误） */
export async function importDroppedVisualFiles(
  filePaths: string[],
  callbacks: {
    onJobStart?: (jobId: string) => void
    onJobDone?: (jobId: string) => void
  } = {},
): Promise<ImportVisualFilesResult> {
  const entries: VisualFileEntry[] = []
  const errors: string[] = []
  for (const filePath of filePaths) {
    if (!filePath) continue
    const kind = inferVisualFileKind(filePath)
    if (!kind) {
      const name = filePath.split(/[\\/]/).pop() ?? filePath
      errors.push(`不支持的文件类型：${name}`)
      continue
    }
    entries.push({
      filePath,
      fileName: filePath.split(/[\\/]/).pop() ?? filePath,
      kind,
    })
  }
  if (entries.length === 0) {
    return { results: [], errors }
  }
  return importVisualEntries(entries, callbacks, errors)
}

export interface AddVisualMediaToTimelineResult {
  ok: boolean
  error?: string
  warning?: string
  clipId?: string
  trackId?: string
}

export async function addMediaToVisualTimeline(
  mediaId: string,
  options: { atTimeSec?: number; trackId?: string } = {},
): Promise<AddVisualMediaToTimelineResult> {
  const initial = useProjectStore.getState()
  const media = initial.project.media?.[mediaId]
  if (!media || (media.kind !== 'video' && media.kind !== 'image')) {
    return { ok: false, error: '未找到可用的视觉媒体' }
  }
  const kind: VisualImportKind = media.kind
  let imageDurationSec = DEFAULT_VIDEO_DEFAULTS.imageDurationSec
  try {
    const user = await window.mondo.getUserState()
    imageDurationSec = normalizeVideoImageDuration(
      user.settings.videoImageDurationSec,
      DEFAULT_VIDEO_DEFAULTS.imageDurationSec,
    )
  } catch (err) {
    console.warn('[mondo] 读取图片片段默认时长失败，使用默认 4 秒:', err)
  }
  return initial.runProjectTransaction<AddVisualMediaToTimelineResult>(
    kind === 'image' ? '添加图片片段' : '添加视频片段',
    () => {
      const state = useProjectStore.getState()
      const fps = state.project.canvas.frameRate
      let trackId = options.trackId ?? state.visualSelection.trackId ?? state.project.visualTracks[0]?.id
      const existingTrack = trackId
        ? state.project.visualTracks.find((track) => track.id === trackId)
        : undefined
      if (options.trackId && !existingTrack) {
        return { ok: false, error: '目标视频轨不存在' }
      }
      if (existingTrack?.locked === true) {
        return { ok: false, error: '轨道已锁定' }
      }
      if (!existingTrack) {
        const created = state.runVisualTimelineOp((timeline) =>
          addVisualTrack(timeline, { name: `视频轨 ${state.project.visualTracks.length + 1}` }),
        )
        if (!created.changed || !created.createdTrackId) {
          return { ok: false, error: created.warning ?? '无法创建视频轨' }
        }
        trackId = created.createdTrackId
      }
      const startFrame =
        typeof options.atTimeSec === 'number' && Number.isFinite(options.atTimeSec)
          ? frameOf(options.atTimeSec, fps)
          : frameOf(state.currentTime, fps)
      const attempt = (atFrame: number) =>
        useProjectStore.getState().runVisualTimelineOp(
          (timeline, lookup) =>
            addVisualClip(
              timeline,
              {
                trackId: trackId!,
                mediaId,
                kind,
                name: media.name,
                startFrame: atFrame,
                ...(kind === 'image'
                  ? { durationFrames: Math.max(1, Math.round(imageDurationSec * fps)) }
                  : {}),
              },
              lookup,
            ),
          { selectCreated: true },
        )
      let added = attempt(startFrame)
      let warning = added.warning
      if (!added.changed && added.warning?.includes('重叠')) {
        const trackClips = useProjectStore
          .getState()
          .project.visualClips.filter((clip) => clip.trackId === trackId)
        const appendFrame = trackClips.reduce(
          (max, clip) => Math.max(max, clipFrameSpan(clip, fps).endFrame),
          0,
        )
        added = attempt(appendFrame)
        warning = added.warning
      }
      if (!added.changed) {
        return { ok: false, error: added.warning ?? '无法添加片段', warning: added.warning }
      }
      return {
        ok: true,
        clipId: added.createdClipIds?.[0],
        trackId: trackId!,
        ...(warning ? { warning } : {}),
      }
    },
    (result) => result.ok,
  )
}
