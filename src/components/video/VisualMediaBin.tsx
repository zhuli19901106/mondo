import { useEffect, useRef, useState, type DragEvent as ReactDragEvent } from 'react'
import type { MediaJobProgressEvent } from '../../api/mediaApi'
import { notifyWarning } from '../../state/notificationStore'
import { requestConfirm } from '../../state/confirmStore'
import { useProjectStore } from '../../state/projectStore'
import { isLongVideoMedia } from '../../video/projectDiagnostics'
import {
  addMediaToVisualTimeline,
  importDroppedVisualFiles,
  importVisualFilesToProject,
} from '../../video/workspaceActions'
import {
  DEFAULT_VIDEO_PROXY_HEIGHT,
  normalizeVideoProxyHeight,
} from '../../api/videoDefaults'
import { importSubtitleDialog } from '../../video/subtitleActions'

function formatProgress(event: MediaJobProgressEvent | null): string {
  if (!event) return ''
  const phaseLabel: Record<string, string> = {
    probing: '探测媒体',
    copying: '复制到工程媒体',
    hashing: '计算校验',
    done: '完成',
  }
  const label = phaseLabel[event.phase] ?? event.phase
  if (event.ratio !== undefined && Number.isFinite(event.ratio)) {
    return `${label} ${Math.round(event.ratio * 100)}%`
  }
  if (event.processedBytes !== undefined && event.totalBytes) {
    return `${label} ${Math.round((event.processedBytes / event.totalBytes) * 100)}%`
  }
  return label
}

export function VisualMediaBin() {
  const project = useProjectStore((s) => s.project)
  const mediaRuntime = useProjectStore((s) => s.visualMediaRuntime)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<MediaJobProgressEvent | null>(null)
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [proxyBusyId, setProxyBusyId] = useState<string | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const jobRef = useRef<string | null>(null)

  useEffect(() => {
    const off = window.mondo.onMediaJobProgress((event) => {
      if (jobRef.current && event.jobId && event.jobId !== jobRef.current) return
      setProgress(event)
    })
    return off
  }, [])

  const mediaItems = Object.values(project.media ?? {})
    .filter((media) => media.kind === 'video' || media.kind === 'image')
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))

  const handleImport = async (kind: 'video' | 'image') => {
    if (busy) return
    setBusy(true)
    setMessage(null)
    setProgress(null)
    try {
      const outcome = await importVisualFilesToProject(kind, {
        onJobStart: (jobId) => {
          jobRef.current = jobId
          setActiveJobId(jobId)
        },
        onJobDone: (jobId) => {
          if (jobRef.current === jobId) {
            jobRef.current = null
            setActiveJobId(null)
            setProgress(null)
          }
        },
      })
      if (outcome.errors.length > 0) setMessage(outcome.errors[0]!)
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err))
    } finally {
      jobRef.current = null
      setActiveJobId(null)
      setProgress(null)
      setBusy(false)
    }
  }

  const handleImportSubtitle = async () => {
    setMessage(null)
    const result = await importSubtitleDialog()
    if (!result.ok && result.error && !/取消/.test(result.error)) {
      setMessage(result.error)
    }
  }

  const handleDrop = async (event: ReactDragEvent<HTMLElement>) => {
    event.preventDefault()
    setDragActive(false)
    if (busy || proxyBusyId) return
    const files = Array.from(event.dataTransfer?.files ?? [])
    const paths = files
      .map((file) => {
        try {
          const viaWebUtils = window.mondo.getPathForFile(file)
          if (viaWebUtils) return viaWebUtils
        } catch {
          // 回退到旧版 File.path 或提示错误
        }
        return (file as File & { path?: string }).path ?? ''
      })
      .filter((path) => Boolean(path))
    if (paths.length === 0) {
      setMessage('无法读取拖入文件的本地路径，请改用导入按钮')
      return
    }
    setBusy(true)
    setMessage(null)
    setProgress(null)
    try {
      const outcome = await importDroppedVisualFiles(paths, {
        onJobStart: (jobId) => {
          jobRef.current = jobId
          setActiveJobId(jobId)
        },
        onJobDone: (jobId) => {
          if (jobRef.current === jobId) {
            jobRef.current = null
            setActiveJobId(null)
            setProgress(null)
          }
        },
      })
      if (outcome.errors.length > 0) setMessage(outcome.errors[0])
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err))
    } finally {
      jobRef.current = null
      setActiveJobId(null)
      setProgress(null)
      setBusy(false)
    }
  }

  const handleAdd = async (mediaId: string) => {
    setMessage(null)
    const result = await addMediaToVisualTimeline(mediaId)
    if (!result.ok) {
      setMessage(result.error ?? '添加片段失败')
      return
    }
    if (result.warning) notifyWarning('已添加片段', result.warning)
  }

  const handleRemove = async (mediaId: string) => {
    if (busy || proxyBusyId) return
    const store = useProjectStore.getState()
    const media = store.project.media?.[mediaId]
    if (!media) return
    const clipCount = store.project.visualClips.filter((clip) => clip.mediaId === mediaId).length
    const ok = await requestConfirm({
      title: '移除视觉媒体',
      message:
        clipCount > 0
          ? `移除“${media.name}”将同时删除时间线上 ${clipCount} 个引用片段（不删除源文件或缓存）。`
          : `从工程媒体表移除“${media.name}”？（不删除源文件或缓存）`,
      confirmLabel: '移除',
      danger: true,
    })
    if (!ok) return
    const result = useProjectStore.getState().removeVisualMedia(mediaId)
    if (!result.ok) {
      setMessage(result.error ?? '移除媒体失败')
      return
    }
    setMessage(null)
  }

  const handleProxy = async (mediaId: string) => {
    if (proxyBusyId || busy) return
    const store = useProjectStore.getState()
    const media = store.project.media?.[mediaId]
    const runtime = store.visualMediaRuntime[mediaId]
    if (!media || media.kind !== 'video') return
    if (!runtime?.runtimePath) {
      setMessage('未解析运行时路径，无法生成代理')
      return
    }
    setMessage(null)
    if (runtime.proxyUrl) {
      store.setVisualMediaRuntime(mediaId, {
        runtimePath: runtime.runtimePath,
        url: runtime.url,
        ...(runtime.thumbnailUrl ? { thumbnailUrl: runtime.thumbnailUrl } : {}),
        ...(runtime.thumbnailPath ? { thumbnailPath: runtime.thumbnailPath } : {}),
      })
      return
    }
    let proxyHeight = DEFAULT_VIDEO_PROXY_HEIGHT
    try {
      const user = await window.mondo.getUserState()
      proxyHeight = normalizeVideoProxyHeight(user.settings.videoProxyHeight)
    } catch (err) {
      console.warn('[mondo] 读取代理高度偏好失败，使用默认 720p:', err)
    }
    const jobId = `proxy-${mediaId}-${Date.now().toString(36)}`
    setProxyBusyId(mediaId)
    jobRef.current = jobId
    setActiveJobId(jobId)
    setProgress(null)
    try {
      const result = await window.mondo.generateMediaProxy(media, runtime.runtimePath, {
        height: proxyHeight,
        crf: 28,
        jobId,
      })
      const current = useProjectStore.getState().visualMediaRuntime[mediaId]
      const base = current ?? runtime
      useProjectStore.getState().setVisualMediaRuntime(mediaId, {
        runtimePath: base.runtimePath,
        url: base.url,
        ...(base.thumbnailUrl ? { thumbnailUrl: base.thumbnailUrl } : {}),
        ...(base.thumbnailPath ? { thumbnailPath: base.thumbnailPath } : {}),
        proxyUrl: result.url,
        proxyPath: result.path,
      })
    } catch (err) {
      setMessage(`代理生成失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      jobRef.current = null
      setActiveJobId(null)
      setProgress(null)
      setProxyBusyId(null)
    }
  }

  return (
    <aside
      className={`video-media-bin${dragActive ? ' drop-active' : ''}`}
      data-video-media-bin
      data-drop-active={dragActive ? 'true' : 'false'}
      onDragOver={(event) => {
        const types = Array.from(event.dataTransfer?.types ?? [])
        if (!types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        if (!dragActive) setDragActive(true)
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setDragActive(false)
      }}
      onDrop={(event) => void handleDrop(event)}
    >
      <div className="video-panel-title">项目媒体</div>
      <div className="video-media-actions">
        <button
          type="button"
          data-video-import-video
          title="从本地文件导入视频到工程"
          disabled={busy}
          onClick={() => void handleImport('video')}
        >
          导入视频
        </button>
        <button
          type="button"
          data-video-import-image
          title="从本地文件导入图片到工程"
          disabled={busy}
          onClick={() => void handleImport('image')}
        >
          导入图片
        </button>
        <button
          type="button"
          data-video-import-subtitle
          title="导入 SRT/VTT 字幕为文本片段（离线）"
          disabled={busy}
          onClick={() => void handleImportSubtitle()}
        >
          导入字幕
        </button>
      </div>
      <div className="video-media-drop-hint">可拖入本地视频/图片文件导入</div>
      {(busy || proxyBusyId) ? (
        <div className="video-media-progress" data-video-import-progress>
          {formatProgress(progress) || (proxyBusyId ? '生成代理中…' : '导入中…')}
          {activeJobId ? (
            <button
              type="button"
              data-video-cancel-job
              title="取消当前媒体导入"
              onClick={() => void window.mondo.cancelMediaJob(activeJobId)}
            >
              取消
            </button>
          ) : null}
        </div>
      ) : null}
      {message ? (
        <div className="video-media-error" data-video-media-error role="status">
          {message}
        </div>
      ) : null}
      <div className="video-media-list">
        {mediaItems.length === 0 ? (
          <div className="video-media-empty" data-video-media-empty>
            还没有视频或图片。点击上方按钮导入本地文件。
          </div>
        ) : null}
        {mediaItems.map((media) => {
          const runtime = mediaRuntime[media.id]
          const resolution =
            media.kind === 'video' && media.video
              ? `${media.video.width}×${media.video.height} · ${media.duration.toFixed(1)}s`
              : media.kind === 'image' && media.image
                ? `${media.image.width}×${media.image.height}`
                : ''
          return (
            <div
              className="video-media-card"
              data-video-media-card
              data-media-id={media.id}
              key={media.id}
              draggable
              title="拖到时间线轨道可添加片段"
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'copy'
                event.dataTransfer.setData(
                  'application/x-mondo-visual-media',
                  JSON.stringify({ mediaId: media.id }),
                )
              }}
            >
              <div className="video-media-thumb">
                {runtime?.thumbnailUrl ? (
                  <img src={runtime.thumbnailUrl} alt={`${media.name} 缩略图`} />
                ) : (
                  <span aria-hidden="true">{media.kind === 'video' ? '🎞' : '🖼'}</span>
                )}
              </div>
              <div className="video-media-meta">
                <div className="video-media-name" title={media.name}>
                  {media.name}
                </div>
                <div className="video-media-info">
                  {media.kind === 'video' ? '视频' : '图片'} · {resolution} ·{' '}
                  {media.storage === 'linked' ? '链接' : '受管'}
                  {runtime?.proxyUrl ? ' · 预览代理' : ''}
                </div>
                {media.kind === 'video' && !runtime?.proxyUrl && isLongVideoMedia(media) ? (
                  <div
                    className="video-media-info"
                    data-video-long-media-hint
                    title="长素材（≥120s）建议生成预览代理以提升预览/拖动流畅度；导出仍使用原媒体"
                  >
                    长素材 · 建议生成预览代理
                  </div>
                ) : null}
                {!runtime?.url ? (
                  <div className="video-media-missing">未解析运行时路径</div>
                ) : null}
              </div>
              {media.kind === 'video' ? (
                <button
                  type="button"
                  data-video-media-proxy
                  data-proxy-active={runtime?.proxyUrl ? 'true' : 'false'}
                  title={
                    runtime?.proxyUrl
                      ? `取消 ${media.name} 的预览代理（切回原视频）`
                      : `为 ${media.name} 生成 540/720p 预览代理（导出仍用原视频）`
                  }
                  disabled={Boolean(proxyBusyId || busy) || !runtime?.runtimePath}
                  onClick={() => void handleProxy(media.id)}
                >
                  {proxyBusyId === media.id
                    ? '生成代理中…'
                    : runtime?.proxyUrl
                      ? '用原片'
                      : '生成代理'}
                </button>
              ) : null}
              <div className="video-media-card-buttons">
                <button
                  type="button"
                  data-video-media-add
                  title={`将 ${media.name} 添加到时间线`}
                  onClick={() => void handleAdd(media.id)}
                >
                  加入时间线
                </button>
                <button
                  type="button"
                  data-video-media-remove
                  title={`从工程移除 ${media.name}（保留源文件）`}
                  disabled={Boolean(proxyBusyId || busy)}
                  onClick={() => void handleRemove(media.id)}
                >
                  移除
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </aside>
  )
}
