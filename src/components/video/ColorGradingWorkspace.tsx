import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { notifyError, notifySuccess } from '../../state/notificationStore'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'
import { ColorGradingPanel } from './ColorGradingPanel'
import {
  computeScopeFromRgba,
  scopeChannelPolyline,
  scopeHistogramPolyline,
  scopeWaveformPolyline,
  type ScopeMetrics,
} from '../../video/scope'
import {
  parseVisualEffectPresetPackage,
  serializeVisualEffectPresetPackage,
} from '../../video/visualPresetPackage'
import { applyVisualEffectPreset } from '../../video/timelineOps'

export function ColorGradingWorkspace({ onClose }: { onClose: () => void }) {
  const modalRef = useRef<HTMLDivElement | null>(null)
  useEscapeKey(true, onClose)
  useModalFocus(true, modalRef)
  const project = useProjectStore((s) => s.project)
  const visualSelection = useProjectStore((s) => s.visualSelection)
  const [scope, setScope] = useState<ScopeMetrics | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [scopeRefresh, setScopeRefresh] = useState(0)

  const gradableClips = useMemo(
    () => project.visualClips.filter((clip) => clip.kind !== 'text'),
    [project.visualClips],
  )
  const selectedId =
    visualSelection.currentClipId ||
    visualSelection.clipIds.find((id) => gradableClips.some((clip) => clip.id === id)) ||
    null
  const clip =
    gradableClips.find((item) => item.id === selectedId) ?? gradableClips[0] ?? null
  const track = clip ? project.visualTracks.find((item) => item.id === clip.trackId) ?? null : null
  const locked = clip ? clip.locked === true || track?.locked === true : false

  const refreshScope = () => {
    try {
      const source = document.querySelector<HTMLCanvasElement>(
        '[data-video-preview-canvas]',
      )
      if (!source) {
        setScope(null)
        return
      }
      const width = 96
      const height = 54
      const temp = document.createElement('canvas')
      temp.width = width
      temp.height = height
      const ctx = temp.getContext('2d', { willReadFrequently: true })
      if (!ctx) return
      ctx.drawImage(source, 0, 0, width, height)
      const image = ctx.getImageData(0, 0, width, height)
      setScope(computeScopeFromRgba(image.data, width, height))
    } catch (err) {
      console.warn('[mondo] 计算示波器失败:', err)
      setScope(null)
    }
  }

  useEffect(() => {
    refreshScope()
    const timer = window.setInterval(refreshScope, 700)
    return () => window.clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip?.id, project, scopeRefresh])

  const exportPreset = async () => {
    if (!clip) return
    const api = window.mondo
    if (!api?.saveJsonDialog || !api.writeFile) {
      setMessage('预设导出服务不可用')
      return
    }
    try {
      const picked = await api.saveJsonDialog(`${clip.name || 'video'}-effect-preset.json`)
      if (!picked) return
      const target = picked.toLowerCase().endsWith('.json') ? picked : `${picked}.json`
      const content = serializeVisualEffectPresetPackage([
        {
          name: `${clip.name || '视频'}效果预设`,
          filters: clip.filters,
          ...(clip.colorGrading ? { colorGrading: clip.colorGrading } : {}),
          ...(clip.transition ? { transition: clip.transition } : {}),
          ...(clip.mask ? { mask: clip.mask } : {}),
          ...(clip.extraMasks ? { extraMasks: clip.extraMasks } : {}),
        },
      ])
      const written = await api.writeFile(target, content)
      const text = written ? `已导出效果预设：${target}` : '导出效果预设失败'
      setMessage(text)
      if (written) notifySuccess('已导出视频效果预设', target)
      else notifyError('导出视频效果预设失败', '写入文件失败')
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      setMessage(error)
      notifyError('导出视频效果预设失败', error)
    }
  }

  const importPreset = async () => {
    if (!clip || locked) return
    const api = window.mondo
    if (!api?.openJsonDialog) {
      setMessage('预设导入服务不可用')
      return
    }
    try {
      const picked = await api.openJsonDialog()
      if (!picked) return
      const parsed = parseVisualEffectPresetPackage(picked.content)
      if (!parsed.ok || parsed.presets.length === 0) {
        const error = parsed.error ?? '预设包无效'
        setMessage(error)
        notifyError('导入视频效果预设失败', error)
        return
      }
      const preset = parsed.presets[0]!
      const result = useProjectStore
        .getState()
        .runVisualTimelineOp((timeline) => applyVisualEffectPreset(timeline, clip.id, preset))
      const text = result.changed
        ? `已应用预设：${preset.name}${
            parsed.presets.length > 1 ? `（仅首个，共 ${parsed.presets.length} 个）` : ''
          }`
        : result.warning ?? '预设未产生变化'
      setMessage(text)
      if (result.changed) notifySuccess('已应用视频效果预设', preset.name)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      setMessage(error)
      notifyError('导入视频效果预设失败', error)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={modalRef}
        className="modal grading-workspace-modal"
        data-grading-workspace
        onClick={(event) => event.stopPropagation()}
      >
        <div className="speech-workbench-head">
          <h3>调色工作区 / 示波器 / 视频效果预设</h3>
          <button type="button" data-grading-workspace-close title="关闭调色工作区" onClick={onClose}>
            ×
          </button>
        </div>
        {!clip ? (
          <div className="speech-workbench-warning">当前工程没有可分级的视频/图片/调整层片段。</div>
        ) : (
          <>
            <div className="speech-workbench-grid">
              <label className="pref-check">
                <span>当前片段</span>
                <select
                  data-grading-workspace-clip
                  value={clip.id}
                  onChange={(event) =>
                    useProjectStore.getState().selectVisualClip(event.target.value)
                  }
                >
                  {gradableClips.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.kind === 'adjustment' ? `调整层 · ${item.name}` : item.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="speech-workbench-actions">
                <button
                  type="button"
                  data-grading-export-preset
                  title="导出当前片段滤镜/完整调色/转场/蒙版为本地视频效果预设包 JSON"
                  onClick={() => void exportPreset()}
                >
                  导出效果预设
                </button>
                <button
                  type="button"
                  data-grading-import-preset
                  title="导入本地视频效果预设包并应用到当前片段（单事务可撤销）"
                  disabled={locked}
                  onClick={() => void importPreset()}
                >
                  导入效果预设
                </button>
                <button
                  type="button"
                  data-grading-scope-refresh
                  title="从当前预览画布重新采样示波器"
                  onClick={() => {
                    setScopeRefresh((value) => value + 1)
                    refreshScope()
                  }}
                >
                  刷新示波器
                </button>
              </div>
            </div>
            {message ? (
              <div className="pref-hint" data-grading-workspace-message role="status">
                {message}
              </div>
            ) : null}
            <div className="grading-workspace-layout">
              <div className="grading-workspace-panel">
                <ColorGradingPanel clip={clip} locked={locked} />
              </div>
              <div className="grading-scope" data-grading-scope>
                <div className="grading-subhead">示波器（预览画布采样 · 亮度直方图 / 列波形）</div>
                <div className="pref-hint" data-grading-scope-avg>
                  {scope
                    ? `平均亮度 ${(scope.averageLuma * 100).toFixed(1)}% · ${scope.width}×${scope.height} 采样`
                    : '预览画布尚不可采样'}
                </div>
                <svg
                  className="grading-scope-svg"
                  viewBox="0 0 200 70"
                  data-grading-scope-histogram
                >
                  <polyline
                    points={scope ? scopeHistogramPolyline(scope.histogram) : ''}
                    fill="none"
                    stroke="#e4e4e4"
                    strokeWidth="1.4"
                  />
                </svg>
                <svg
                  className="grading-scope-svg"
                  viewBox="0 0 200 70"
                  data-grading-scope-waveform
                >
                  <line x1="0" y1="35" x2="200" y2="35" stroke="#444" strokeWidth="0.6" />
                  <polyline
                    points={scope ? scopeWaveformPolyline(scope.waveform) : ''}
                    fill="none"
                    stroke="#5db9d0"
                    strokeWidth="1.4"
                  />
                </svg>
                <div className="grading-subhead">RGB Parade / 矢量示波器</div>
                <svg
                  className="grading-scope-svg"
                  viewBox="0 0 200 70"
                  data-grading-scope-rgb-parade
                >
                  <polyline
                    points={scope ? scopeChannelPolyline(scope.rgbParade.red) : ''}
                    fill="none"
                    stroke="#ff6b6b"
                    strokeWidth="1.2"
                  />
                  <polyline
                    points={scope ? scopeChannelPolyline(scope.rgbParade.green) : ''}
                    fill="none"
                    stroke="#6bdc8a"
                    strokeWidth="1.2"
                  />
                  <polyline
                    points={scope ? scopeChannelPolyline(scope.rgbParade.blue) : ''}
                    fill="none"
                    stroke="#6b9cff"
                    strokeWidth="1.2"
                  />
                </svg>
                <svg
                  className="grading-scope-svg"
                  viewBox="0 0 100 100"
                  data-grading-scope-vectorscope
                >
                  <line x1="50" y1="0" x2="50" y2="100" stroke="#333" strokeWidth="0.6" />
                  <line x1="0" y1="50" x2="100" y2="50" stroke="#333" strokeWidth="0.6" />
                  {(scope?.vectorscope ?? []).map((point, index) => (
                    <rect
                      key={index}
                      x={point.x * 100 - 1.8}
                      y={point.y * 100 - 1.8}
                      width={3.6}
                      height={3.6}
                      opacity={0.2 + point.weight * 0.8}
                      fill="#5db9d0"
                    />
                  ))}
                </svg>
                <div className="pref-hint">
                  示波器基于当前预览画布缩略采样，仅作本地视觉参考；完整调色/调整层会强制 Canvas2D 同源渲染，导出像素与预览一致。
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
