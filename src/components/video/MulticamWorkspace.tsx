import { useMemo, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { notifyError, notifySuccess } from '../../state/notificationStore'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'
import {
  buildMulticamSegments,
  multicamDuration,
  normalizeMulticamSwitches,
  upsertMulticamSwitch,
  type MulticamSource,
  type MulticamSwitchPoint,
} from '../../video/multicam'
import type { VisualClip } from '../../video/model'

export function MulticamWorkspace({ onClose }: { onClose: () => void }) {
  const project = useProjectStore((s) => s.project)
  const visualSelection = useProjectStore((s) => s.visualSelection)
  const currentTime = useProjectStore((s) => s.currentTime)
  const [switches, setSwitches] = useState<MulticamSwitchPoint[]>([
    { timeSec: 0, sourceIndex: 0 },
  ])
  const [cutTime, setCutTime] = useState(String(Math.round(currentTime * 100) / 100))
  const [message, setMessage] = useState<string | null>(null)
  useEscapeKey(true, onClose)
  useModalFocus(true)

  const allVideoClips = useMemo(
    () => project.visualClips.filter((clip) => clip.kind === 'video' && clip.mediaId),
    [project.visualClips],
  )
  const selected = useMemo(() => {
    const selectedSet = new Set(visualSelection.clipIds)
    const chosen = allVideoClips.filter((clip) => selectedSet.has(clip.id))
    return chosen.length >= 2 ? chosen : allVideoClips
  }, [allVideoClips, visualSelection.clipIds])

  const sources: MulticamSource[] = useMemo(
    () =>
      selected.map((clip: VisualClip) => ({
        id: clip.id,
        name: clip.name,
        mediaId: clip.mediaId,
        durationSec: clip.duration,
        sourceInSec: clip.sourceIn,
        speed: clip.speed ?? 1,
      })),
    [selected],
  )
  const duration = multicamDuration(sources)
  const normalizedSwitches = normalizeMulticamSwitches(
    switches,
    Math.max(1, sources.length),
    Math.max(0.01, duration),
  )
  const segments = useMemo(
    () => buildMulticamSegments(sources, normalizedSwitches),
    [sources, normalizedSwitches],
  )

  const pickAngle = (sourceIndex: number) => {
    if (sources.length < 2) return
    const parsed = Number(cutTime)
    const time = Number.isFinite(parsed) ? parsed : 0
    setSwitches(
      upsertMulticamSwitch(
        switches,
        time,
        sourceIndex,
        sources.length,
        Math.max(0.01, duration),
      ),
    )
    setMessage(`已在 ${Math.max(0, Math.min(duration, time)).toFixed(2)}s 选择机位 ${sourceIndex + 1}`)
  }

  const apply = () => {
    if (sources.length < 2) {
      setMessage('至少需要两个视频片段作为机位源')
      return
    }
    const result = useProjectStore.getState().applyMulticamSwitch({
      sources,
      switches,
    })
    if (!result.ok) {
      setMessage(result.error ?? '生成多机位切换失败')
      notifyError('生成多机位切换失败', result.error ?? '未知错误')
      return
    }
    notifySuccess(
      '已生成多机位切换轨',
      `${segments.length} 个切换片段已加入新视频轨（单事务可撤销）`,
    )
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal multicam-workspace-modal"
        data-multicam-workspace
        onClick={(event) => event.stopPropagation()}
      >
        <div className="speech-workbench-head">
          <h3>多机位基础手动切换</h3>
          <button type="button" data-multicam-close title="关闭多机位工作台" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="pref-hint">
          选择时间线上的视频片段作为机位源（选中 ≥2 个时仅用所选，否则使用全部视频片段），设置切点时间并点击机位按钮记录切换；接受后在新视频轨生成对应机位片段（单事务可撤销）。基础手动切换不包含自动声音对齐/多机位实时监看。
        </div>
        {sources.length < 2 ? (
          <div className="speech-workbench-warning" data-multicam-empty>
            当前时间线至少需要两个视频片段作为机位源（图片/文本/调整层不参与）。
          </div>
        ) : (
          <>
            <div className="speech-workbench-grid">
              <label className="pref-check">
                <span>切点时间（秒，0 – {duration.toFixed(2)}）</span>
                <input
                  type="number"
                  data-multicam-cut-time
                  min={0}
                  max={duration}
                  step={0.05}
                  value={cutTime}
                  onChange={(event) => setCutTime(event.target.value)}
                />
              </label>
              <div className="speech-workbench-actions">
                <span className="pref-hint">点击机位记录切点：</span>
                {sources.map((source, index) => (
                  <button
                    key={source.id}
                    type="button"
                    data-multicam-angle={index}
                    title={`在 ${cutTime}s 切换到机位 ${index + 1}：${source.name}`}
                    onClick={() => pickAngle(index)}
                  >
                    机位 {index + 1} · {source.name}
                  </button>
                ))}
              </div>
            </div>
            {message ? (
              <div className="pref-hint" data-multicam-message role="status">
                {message}
              </div>
            ) : null}
            <div className="multicam-layout">
              <div data-multicam-switches>
                <div className="grading-subhead">切换点（{normalizedSwitches.length}）</div>
                {normalizedSwitches.map((point, index) => (
                  <div className="multicam-switch-row" data-multicam-switch key={index}>
                    <span>{point.timeSec.toFixed(2)}s</span>
                    <span>机位 {point.sourceIndex + 1}</span>
                    {index > 0 ? (
                      <button
                        type="button"
                        data-multicam-switch-remove={index}
                        title="删除该切换点"
                        onClick={() =>
                          setSwitches(
                            normalizeMulticamSwitches(
                              switches.filter((_, itemIndex) => itemIndex !== index),
                              sources.length,
                              duration,
                            ),
                          )
                        }
                      >
                        ×
                      </button>
                    ) : (
                      <span className="pref-hint">起始</span>
                    )}
                  </div>
                ))}
              </div>
              <div data-multicam-segments>
                <div className="grading-subhead">输出片段预览（{segments.length}）</div>
                {segments.map((segment, index) => (
                  <div className="multicam-segment" data-multicam-segment key={index}>
                    {segment.startSec.toFixed(2)}s – {(segment.startSec + segment.durationSec).toFixed(2)}s
                    {' · '}机位 {segment.sourceIndex + 1} · {segment.sourceName}
                  </div>
                ))}
              </div>
            </div>
            <div className="speech-workbench-actions">
              <button
                type="button"
                className="primary"
                data-multicam-apply
                disabled={segments.length === 0}
                title="按当前切换点在新视频轨生成多机位切换片段（单事务可撤销）"
                onClick={apply}
              >
                生成多机位切换轨
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
