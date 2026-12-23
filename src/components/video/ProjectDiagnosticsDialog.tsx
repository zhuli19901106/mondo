import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'
import { DEFAULT_VIDEO_LONG_SOURCE_THRESHOLD_SEC, normalizeVideoLongSourceThresholdSec } from '../../api/videoDefaults'
import { buildProjectDiagnostics, type ProjectCacheStatsLike } from '../../video/projectDiagnostics'

export function ProjectDiagnosticsDialog({ onClose }: { onClose: () => void }) {
  const project = useProjectStore((s) => s.project)
  const mediaRuntime = useProjectStore((s) => s.visualMediaRuntime)
  const [cache, setCache] = useState<ProjectCacheStatsLike | null>(null)
  const [cacheMessage, setCacheMessage] = useState('正在读取媒体缓存…')
  const [longThresholdSec, setLongThresholdSec] = useState(DEFAULT_VIDEO_LONG_SOURCE_THRESHOLD_SEC)
  const modalRef = useRef<HTMLDivElement | null>(null)
  useEscapeKey(true, onClose)
  useModalFocus(true, modalRef)

  useEffect(() => {
    let active = true
    const api = typeof window !== 'undefined' ? window.mondo : undefined
    if (!api?.getMediaCacheStats) {
      setCacheMessage('媒体缓存统计不可用')
      return
    }
    void Promise.all([
      api.getMediaCacheStats(),
      api.getUserState?.().catch((err) => {
        console.warn('[mondo] 读取诊断阈值偏好失败，使用默认阈值:', err)
        return null
      }),
    ])
      .then(([stats, user]) => {
        if (!active) return
        setCache(stats as ProjectCacheStatsLike)
        if (user?.settings) {
          setLongThresholdSec(
            normalizeVideoLongSourceThresholdSec(
              user.settings.videoLongSourceThresholdSec,
            ),
          )
        }
        setCacheMessage('')
      })
      .catch((err) => {
        if (!active) return
        setCacheMessage(`读取媒体缓存失败：${err instanceof Error ? err.message : String(err)}`)
      })
    return () => {
      active = false
    }
  }, [])

  const diagnostics = useMemo(
    () => buildProjectDiagnostics(project, mediaRuntime, cache, { longThresholdSec }),
    [project, mediaRuntime, cache, longThresholdSec],
  )
  const summary = diagnostics.summary

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={modalRef}
        className="modal project-diagnostics-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="工程性能与发布诊断"
        data-project-diagnostics
        onClick={(event) => event.stopPropagation()}
      >
        <div className="speech-workbench-head">
          <h3>工程诊断 / 长素材与性能提示</h3>
          <button type="button" data-diagnostics-close title="关闭工程诊断" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="pref-hint">
          本地静态诊断：统计当前活动序列、素材代理覆盖与 Canvas2D 同源渲染原因；长素材阈值 {longThresholdSec}s（可在首选项视频页调整）。不修改工程、不上传数据。
        </div>
        <div className="diagnostics-grid" data-diagnostics-summary>
          <div>
            <strong>活动序列：</strong>
            <span data-diagnostics-sequence>
              {summary.sequenceName}（共 {summary.sequenceCount} 个视觉序列）
            </span>
          </div>
          <div>
            <strong>轨道 / 视觉片段：</strong>
            <span data-diagnostics-counts>
              {summary.trackCount} 轨 / {summary.visualClipCount} 视觉片段
            </span>
          </div>
          <div>
            <strong>音频 / MIDI 片段：</strong>
            <span>
              {summary.audioClipCount} 音频 / {summary.midiClipCount} MIDI
            </span>
          </div>
          <div>
            <strong>时长 / 媒体数：</strong>
            <span data-diagnostics-duration>
              {summary.durationSec.toFixed(2)}s · {summary.mediaCount} 个媒体（视频{' '}
              {diagnostics.proxy.videoCount}）
            </span>
          </div>
          <div>
            <strong>合成后端：</strong>
            <span
              data-diagnostics-backend
              data-diagnostics-canvas2d-reasons={diagnostics.canvas2dReasons.join('|')}
            >
              {summary.compositionBackend === 'canvas2d'
                ? 'Canvas2D 同源路径'
                : 'WebGL2 基础路径'}
            </span>
          </div>
          <div>
            <strong>代理覆盖：</strong>
            <span data-diagnostics-proxy>
              {diagnostics.proxy.withProxy}/{diagnostics.proxy.videoCount} 视频已有预览代理
            </span>
          </div>
        </div>
        {diagnostics.canvas2dReasons.length > 0 ? (
          <div className="pref-hint" data-diagnostics-reasons>
            Canvas2D 原因：{diagnostics.canvas2dReasons.join('；')}
          </div>
        ) : null}
        {diagnostics.proxy.longWithoutProxy.length > 0 ? (
          <div className="pref-hint" data-diagnostics-long-without-proxy>
            长素材未代理：
            {diagnostics.proxy.longWithoutProxy
              .map((item) => `${item.name}（${item.durationSec}s/${item.height}p）`)
              .join('；')}
          </div>
        ) : null}
        {diagnostics.warnings.length > 0 ? (
          <div className="video-inspector-warning" data-diagnostics-warnings>
            {diagnostics.warnings.map((warning, index) => (
              <div key={index}>{warning}</div>
            ))}
          </div>
        ) : (
          <div className="pref-hint" data-diagnostics-warnings>
            未发现需要处理的性能或长素材风险。
          </div>
        )}
        {diagnostics.suggestions.length > 0 ? (
          <div className="pref-hint" data-diagnostics-suggestions>
            {diagnostics.suggestions.map((suggestion, index) => (
              <div key={index}>· {suggestion}</div>
            ))}
          </div>
        ) : null}
        <div className="pref-hint" data-diagnostics-cache>
          {cacheMessage
            ? cacheMessage
            : cache
              ? `媒体缓存：缩略图 ${cache.thumbs?.files ?? 0} 个 / ${((cache.thumbs?.bytes ?? 0) / 1024).toFixed(1)} KB · 代理 ${cache.proxies?.files ?? 0} 个 / ${((cache.proxies?.bytes ?? 0) / (1024 * 1024)).toFixed(2)} MB · 提取音频 ${cache.audioExtract?.files ?? 0} 个 / ${((cache.audioExtract?.bytes ?? 0) / (1024 * 1024)).toFixed(2)} MB`
              : '缓存统计已就绪'}
        </div>
      </div>
    </div>
  )
}
