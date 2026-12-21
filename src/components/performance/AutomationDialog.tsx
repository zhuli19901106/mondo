// 演奏台 B4-2b 自动化草稿对话框（图形曲线 + 平滑/量化）：
// 展示 CC7 音量 / CC10 声像自动化 lane 曲线与点，支持点击曲线添加点、拖动圆点调整时间/值、
// 逐点 CC 输入/删除、整 lane 忽略/恢复、草稿网格量化与邻点均值平滑、试听预览（仅目标轨临时克隆）
// 与接受写入轨自动化（单次 commit）。所有编辑只作用于内存草稿，关闭/放弃不写工程。
// 首切片 CC1/其他 CC/弯音/触后由录制器安全忽略并计数，不写入工程。

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type {
  AudioTrack,
  TrackAutomationLane,
  TrackAutomationParameter,
} from '../../audio/Clip'
import {
  addAutomationPoint,
  AUTOMATION_GRID_OPTIONS,
  automationGridSeconds,
  automationValueToMidiCc,
  deleteAutomationPoint,
  mapMidiCcValueToAutomation,
  quantizeAutomationLanes,
  smoothAutomationLanes,
  updateAutomationPoint,
  type AutomationGrid,
} from '../../audio/automation'
import { getAudioEngine } from '../../audio/AudioEngine'
import { useProjectStore } from '../../state/projectStore'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'
import type { PerformanceAutomationTake } from '../../performance/automationRecorder'

export interface AutomationDialogProps {
  draft: PerformanceAutomationTake
  targetTrack: AudioTrack | null
  targetLabel: string
  /** 'take' = 演奏台录制草稿（默认）；'track' = 轨道自动化手动编辑器（任意轨道，含音频轨） */
  mode?: 'take' | 'track'
  /** 返回是否成功写入工程（true 后父级关闭对话框） */
  onAccept: (lanes: TrackAutomationLane[]) => boolean
  /** 轨道模式可选：清除该轨已有自动化（单次提交，可撤销）；返回是否成功 */
  onClear?: () => boolean
  onClose: () => void
}

const CURVE_WIDTH = 1000
const CURVE_HEIGHT = 120
const CURVE_PAD_X = 8
const CURVE_PAD_Y = 8
const MIN_POINT_GAP_SEC = 0.02

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function laneLabel(parameter: TrackAutomationParameter): string {
  return parameter === 'volume' ? '音量（CC7）' : '声像（CC10）'
}

function cloneLanes(lanes: TrackAutomationLane[]): TrackAutomationLane[] {
  return lanes.map((lane) => ({
    parameter: lane.parameter,
    points: lane.points.map((point) => ({ ...point })),
  }))
}

export function AutomationDialog({
  draft,
  targetTrack,
  targetLabel,
  mode = 'take',
  onAccept,
  onClear,
  onClose,
}: AutomationDialogProps) {
  const [lanes, setLanes] = useState<TrackAutomationLane[]>(() => cloneLanes(draft.lanes))
  const lanesRef = useRef<TrackAutomationLane[]>(lanes)
  lanesRef.current = lanes
  const historyRef = useRef<{
    past: TrackAutomationLane[][]
    future: TrackAutomationLane[][]
  }>({ past: [], future: [] })
  const [, setHistoryTick] = useState(0)
  const dragStartRef = useRef<TrackAutomationLane[] | null>(null)
  const [ignoredParams, setIgnoredParams] = useState<TrackAutomationParameter[]>([])
  const [quantizeGrid, setQuantizeGrid] = useState<AutomationGrid>('off')
  const [smoothStrength, setSmoothStrength] = useState(0.5)
  const [editNotice, setEditNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const previewTimerRef = useRef<number | null>(null)
  const auditioningRef = useRef(false)
  const dragPointRef = useRef<{
    parameter: TrackAutomationParameter
    index: number
  } | null>(null)

  const effectiveLanes = useMemo(
    () =>
      lanes
        .filter((lane) => !ignoredParams.includes(lane.parameter) && lane.points.length > 0)
        .map((lane) => ({
          parameter: lane.parameter,
          points: lane.points.map((point) => ({ ...point })),
        })),
    [lanes, ignoredParams],
  )
  const pointCount = useMemo(
    () => effectiveLanes.reduce((sum, lane) => sum + lane.points.length, 0),
    [effectiveLanes],
  )
  const totalPointCount = useMemo(
    () => lanes.reduce((sum, lane) => sum + lane.points.length, 0),
    [lanes],
  )
  const hasAnyPoints = totalPointCount > 0
  const gridSec = automationGridSeconds(quantizeGrid, draft.tempo)

  const curveWindow = useMemo(() => {
    const start = Math.max(0, draft.startTime)
    let lastPoint = start
    for (const lane of lanes) {
      for (const point of lane.points) {
        if (point.timeSec > lastPoint) lastPoint = point.timeSec
      }
    }
    const span = Math.max(
      0.5,
      draft.durationSec > 0 ? draft.durationSec : 0.5,
      lastPoint - start + 0.05,
    )
    return { start, span, end: start + span }
  }, [draft.durationSec, draft.startTime, lanes])

  const timeToX = (timeSec: number): number => {
    const ratio = clamp01((timeSec - curveWindow.start) / curveWindow.span)
    return CURVE_PAD_X + ratio * (CURVE_WIDTH - CURVE_PAD_X * 2)
  }
  const valueToY = (value: number): number => {
    return CURVE_PAD_Y + (1 - clamp01(value)) * (CURVE_HEIGHT - CURVE_PAD_Y * 2)
  }

  const stopPreview = () => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current)
      previewTimerRef.current = null
    }
    if (auditioningRef.current) {
      auditioningRef.current = false
      try {
        getAudioEngine().stop()
      } catch {
        /* ignore */
      }
    }
    setPreviewing(false)
  }

  useEffect(() => {
    return () => {
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current)
        previewTimerRef.current = null
      }
      if (auditioningRef.current) {
        auditioningRef.current = false
        try {
          getAudioEngine().stop()
        } catch {
          /* ignore */
        }
      }
    }
  }, [])

  const canUndo = historyRef.current.past.length > 0
  const canRedo = historyRef.current.future.length > 0

  const applyLanes = (
    updater: (previous: TrackAutomationLane[]) => TrackAutomationLane[],
  ): boolean => {
    const previous = lanesRef.current
    const next = updater(previous)
    if (JSON.stringify(next) === JSON.stringify(previous)) return false
    historyRef.current.past = [
      ...historyRef.current.past.slice(-29),
      cloneLanes(previous),
    ]
    historyRef.current.future = []
    lanesRef.current = next
    setLanes(next)
    setHistoryTick((value) => value + 1)
    return true
  }

  const handleUndoDraft = () => {
    const history = historyRef.current
    const previous = history.past.pop()
    if (!previous) return
    history.future.push(cloneLanes(lanesRef.current))
    const restored = cloneLanes(previous)
    lanesRef.current = restored
    setLanes(restored)
    setEditNotice('已撤销草稿点编辑（不是工程撤销）')
    setHistoryTick((value) => value + 1)
  }

  const handleRedoDraft = () => {
    const history = historyRef.current
    const next = history.future.pop()
    if (!next) return
    history.past.push(cloneLanes(lanesRef.current))
    const restored = cloneLanes(next)
    lanesRef.current = restored
    setLanes(restored)
    setEditNotice('已重做草稿点编辑')
    setHistoryTick((value) => value + 1)
  }

  const updatePointCc = (parameter: TrackAutomationParameter, index: number, raw: string) => {
    const cc = Number(raw)
    if (!Number.isFinite(cc)) return
    const normalized = mapMidiCcValueToAutomation(parameter, cc)
    applyLanes((previous) =>
      updateAutomationPoint(previous, parameter, index, { value: normalized }),
    )
    setEditNotice(`已修改 ${laneLabel(parameter)} 点 ${index + 1} 为 CC ${Math.round(cc)}`)
  }

  const deletePoint = (parameter: TrackAutomationParameter, index: number) => {
    applyLanes((previous) => deleteAutomationPoint(previous, parameter, index))
    setEditNotice(`已删除 ${laneLabel(parameter)} 点 ${index + 1}（草稿）`)
  }

  const addCurvePoint = (
    parameter: TrackAutomationParameter,
    timeSec: number,
    value: number,
  ) => {
    const safeTime = Math.max(0, Math.round(timeSec * 1000) / 1000)
    const safeValue = clamp01(value)
    applyLanes((previous) =>
      addAutomationPoint(previous, parameter, { timeSec: safeTime, value: safeValue }),
    )
    setEditNotice(
      `已添加 ${laneLabel(parameter)} 点 ${safeTime.toFixed(2)}s · CC ${automationValueToMidiCc(parameter, safeValue)}（草稿）`,
    )
  }

  const addMidpoint = (parameter: TrackAutomationParameter) => {
    const lane = lanes.find((item) => item.parameter === parameter)
    const timeSec = curveWindow.start + curveWindow.span * 0.5
    const fallbackValue =
      lane && lane.points.length > 0 ? lane.points[lane.points.length - 1]!.value : 0.5
    addCurvePoint(parameter, timeSec, fallbackValue)
  }

  const handleCurveClick = (
    event: ReactMouseEvent<SVGRectElement>,
    parameter: TrackAutomationParameter,
  ) => {
    const svg = event.currentTarget.ownerSVGElement
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const xRatio = clamp01((event.clientX - rect.left) / rect.width)
    const yRatio = clamp01((event.clientY - rect.top) / rect.height)
    addCurvePoint(
      parameter,
      curveWindow.start + xRatio * curveWindow.span,
      1 - yRatio,
    )
  }

  const handleCurvePointerDown = (
    event: ReactPointerEvent<SVGCircleElement>,
    parameter: TrackAutomationParameter,
    index: number,
  ) => {
    event.stopPropagation()
    event.preventDefault()
    try {
      const svg = event.currentTarget.ownerSVGElement
      svg?.setPointerCapture(event.pointerId)
    } catch {
      /* ignore */
    }
    dragStartRef.current = cloneLanes(lanesRef.current)
    dragPointRef.current = { parameter, index }
  }

  const handleCurvePointerMove = (
    event: ReactPointerEvent<SVGSVGElement>,
    parameter: TrackAutomationParameter,
  ) => {
    const drag = dragPointRef.current
    if (!drag || drag.parameter !== parameter) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const xRatio = clamp01((event.clientX - rect.left) / rect.width)
    const yRatio = clamp01((event.clientY - rect.top) / rect.height)
    const rawTime = curveWindow.start + xRatio * curveWindow.span
    const value = clamp01(1 - yRatio)
    setLanes((previous) => {
      const lane = previous.find((item) => item.parameter === parameter)
      if (!lane || drag.index < 0 || drag.index >= lane.points.length) return previous
      const current = lane.points[drag.index]!
      const prevPoint = drag.index > 0 ? lane.points[drag.index - 1] : null
      const nextPoint =
        drag.index < lane.points.length - 1 ? lane.points[drag.index + 1] : null
      const minTime = prevPoint
        ? prevPoint.timeSec + MIN_POINT_GAP_SEC
        : curveWindow.start
      const maxTime = nextPoint
        ? nextPoint.timeSec - MIN_POINT_GAP_SEC
        : curveWindow.end
      const timeSec =
        minTime <= maxTime ? Math.max(minTime, Math.min(maxTime, rawTime)) : current.timeSec
      const next = updateAutomationPoint(previous, parameter, drag.index, {
        timeSec,
        value,
      })
      lanesRef.current = next
      return next
    })
  }

  const handleCurvePointerUp = (parameter: TrackAutomationParameter) => {
    const drag = dragPointRef.current
    if (!drag || drag.parameter !== parameter) return
    dragPointRef.current = null
    const start = dragStartRef.current
    dragStartRef.current = null
    if (start && JSON.stringify(start) !== JSON.stringify(lanesRef.current)) {
      historyRef.current.past = [
        ...historyRef.current.past.slice(-29),
        start,
      ]
      historyRef.current.future = []
      setHistoryTick((value) => value + 1)
    }
    setEditNotice(`已拖动调整 ${laneLabel(parameter)} 点（草稿）`)
  }

  const handleQuantize = () => {
    if (gridSec === null) return
    if (applyLanes((previous) => quantizeAutomationLanes(previous, gridSec))) {
      setEditNotice(`已量化到 ${quantizeGrid} 网格（${gridSec.toFixed(3)}s，草稿）`)
    }
  }

  const handleSmooth = () => {
    if (applyLanes((previous) => smoothAutomationLanes(previous, smoothStrength, 1))) {
      setEditNotice(`已平滑一次（强度 ${Math.round(smoothStrength * 100)}%，草稿）`)
    }
  }

  const toggleLane = (parameter: TrackAutomationParameter) => {
    setIgnoredParams((previous) =>
      previous.includes(parameter)
        ? previous.filter((value) => value !== parameter)
        : [...previous, parameter],
    )
  }

  const startPreview = () => {
    if (!targetTrack) {
      setError('目标轨不存在，无法试听预览。')
      return
    }
    if (effectiveLanes.length === 0 || pointCount === 0) return
    const project = useProjectStore.getState().project
    const trackClips = project.clips.filter((clip) => clip.trackId === targetTrack.id)
    if (trackClips.length === 0) {
      setError('目标轨当前没有片段可供试听；接受后自动化会在以后播放该轨时生效。')
      return
    }
    const engine = getAudioEngine()
    const startSec = Math.max(0, draft.startTime)
    const span = Math.max(0.5, Math.min(30, draft.durationSec > 0 ? draft.durationSec : 1))
    const endSec = startSec + span
    const previewTrack: AudioTrack = {
      ...targetTrack,
      muted: false,
      solo: false,
      automation: effectiveLanes,
    }
    setError(null)
    try {
      engine.stop()
      auditioningRef.current = true
      setPreviewing(true)
      void engine
        .playRange([previewTrack], trackClips, startSec, endSec, {
          tempoBpm: draft.tempo,
          timeSig: draft.timeSig,
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : String(err))
          setPreviewing(false)
          auditioningRef.current = false
        })
      if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current)
      previewTimerRef.current = window.setTimeout(() => {
        previewTimerRef.current = null
        auditioningRef.current = false
        setPreviewing(false)
      }, span * 1000 + 900)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setPreviewing(false)
      auditioningRef.current = false
    }
  }

  const handleAudition = () => {
    if (previewing) {
      stopPreview()
      return
    }
    startPreview()
  }

  const handleAccept = () => {
    if (effectiveLanes.length === 0 || pointCount === 0) return
    const ok = onAccept(effectiveLanes)
    if (!ok) {
      setError('目标轨不存在或自动化点无效，未能写入工程。')
    }
  }

  const showLanes = lanes.length > 0 && (mode === 'track' || hasAnyPoints)

  const closeDialog = () => {
    stopPreview()
    onClose()
  }
  useEscapeKey(true, closeDialog)
  useModalFocus(true)

  return (
    <div className="modal-backdrop" onClick={closeDialog}>
      <div
        className="modal automation-modal"
        data-testid="automation-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="transcribe-head automation-head">
          <div>
            <h3>
              {mode === 'track'
                ? '轨道自动化（CC7 音量 / CC10 声像）'
                : '自动化草稿（CC7 音量 / CC10 声像）'}
            </h3>
            <div className="riff-sub" data-auto-summary>
              {mode === 'track' ? (
                <>
                  {targetLabel} · 区间 {draft.startTime.toFixed(2)}–
                  {(draft.startTime + draft.durationSec).toFixed(2)}s · 有效点 {pointCount} · 原有{' '}
                  {draft.pointCount}
                </>
              ) : (
                <>
                  {targetLabel} · 起点 {draft.startTime.toFixed(2)}s · 录制{' '}
                  {draft.durationSec.toFixed(2)}s · 事件 {draft.eventCount} · 有效点 {pointCount}/
                  {draft.pointCount}
                  {draft.ignoredCount > 0 ? ` · 忽略 ${draft.ignoredCount}` : ''}
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            className="mini-btn"
            onClick={closeDialog}
            title="关闭并放弃自动化草稿"
            data-auto-close
          >
            ×
          </button>
        </div>

        {draft.ignoredCount > 0 && (
          <div className="riff-strategy-warning" data-auto-ignored-notice>
            已安全忽略 {draft.ignoredCount} 个不支持事件（CC1 调制/其他 CC/弯音/触后）；首切片白名单仅
            CC7 音量与 CC10 声像。
          </div>
        )}

        <div className="automation-tools" data-auto-tools>
          <label className="score-field" title="按工程 BPM 把草稿点吸附到网格（仅改草稿）">
            <span>量化网格</span>
            <select
              value={quantizeGrid}
              onChange={(event) => setQuantizeGrid(event.target.value as AutomationGrid)}
              data-auto-quantize-grid
            >
              {AUTOMATION_GRID_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="score-btn"
            onClick={handleQuantize}
            disabled={gridSec === null || !hasAnyPoints}
            data-auto-quantize
            title="把全部草稿点时间吸附到当前网格并合并同格点（可撤销仅通过放弃草稿）"
          >
            量化到网格
          </button>
          <label className="score-field" title="内部点向相邻两点均值平滑混合的强度（首末点不变）">
            <span>平滑强度</span>
            <select
              value={String(smoothStrength)}
              onChange={(event) => setSmoothStrength(Number(event.target.value))}
              data-auto-smooth-strength
            >
              <option value="0.25">25%</option>
              <option value="0.5">50%</option>
              <option value="0.75">75%</option>
            </select>
          </label>
          <button
            type="button"
            className="score-btn"
            onClick={handleSmooth}
            disabled={totalPointCount < 3}
            data-auto-smooth
            title="对每个 lane 的内部点执行一次邻点均值平滑（仅改内存草稿）"
          >
            平滑一次
          </button>
          <button
            type="button"
            className="score-btn"
            onClick={handleUndoDraft}
            disabled={!canUndo}
            data-auto-undo
            title="撤销草稿点编辑（最多 30 步；不是工程撤销）"
          >
            ↶ 撤销草稿
          </button>
          <button
            type="button"
            className="score-btn"
            onClick={handleRedoDraft}
            disabled={!canRedo}
            data-auto-redo
            title="重做草稿点编辑"
          >
            ↷ 重做
          </button>
          <span className="automation-edit-notice" data-auto-edit-notice>
            {editNotice ??
              '点击曲线添加点，拖动圆点调整时间/值；量化/平滑仅修改内存草稿'}
          </span>
        </div>

        {!showLanes ? (
          <div className="riff-empty" data-auto-empty>
            {mode === 'track'
              ? '该轨道暂无可编辑的自动化 lane。'
              : '没有记录到可用的 CC7 音量 / CC10 声像自动化点。请重新录制并移动音量/声像滑杆或外接 MIDI CC7/CC10。'}
          </div>
        ) : (
          <div className="automation-lanes" data-auto-lanes>
            {lanes.map((lane) => {
              const enabled = !ignoredParams.includes(lane.parameter)
              const polyPoints = (() => {
                if (lane.points.length === 0) return ''
                const coords: string[] = [
                  `${timeToX(curveWindow.start).toFixed(2)},${valueToY(lane.points[0]!.value).toFixed(2)}`,
                ]
                for (const point of lane.points) {
                  coords.push(
                    `${timeToX(point.timeSec).toFixed(2)},${valueToY(point.value).toFixed(2)}`,
                  )
                }
                coords.push(
                  `${timeToX(curveWindow.end).toFixed(2)},${valueToY(lane.points[lane.points.length - 1]!.value).toFixed(2)}`,
                )
                return coords.join(' ')
              })()
              return (
                <div
                  key={lane.parameter}
                  className={`automation-lane${enabled ? '' : ' ignored'}`}
                  data-auto-lane
                  data-param={lane.parameter}
                  data-enabled={enabled ? 'true' : 'false'}
                  data-point-count={lane.points.length}
                >
                  <div className="automation-lane-head">
                    <strong>{laneLabel(lane.parameter)}</strong>
                    <span className="automation-lane-count">{lane.points.length} 点</span>
                    <button
                      type="button"
                      className="mini-btn automation-add-point-btn"
                      onClick={() => addMidpoint(lane.parameter)}
                      title="在曲线时间中点添加一个自动化点"
                      data-auto-add-point
                    >
                      ＋点
                    </button>
                    <label className="perf-check automation-lane-toggle">
                      <input
                        type="checkbox"
                        checked={enabled}
                        onChange={() => toggleLane(lane.parameter)}
                        data-auto-lane-enabled
                      />
                      {enabled ? '参与接受/试听' : '已忽略'}
                    </label>
                  </div>
                  <svg
                    className="automation-curve"
                    viewBox={`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`}
                    preserveAspectRatio="none"
                    data-auto-curve
                    data-param={lane.parameter}
                    data-curve-start={curveWindow.start.toFixed(3)}
                    data-curve-end={curveWindow.end.toFixed(3)}
                    onPointerMove={(event) => handleCurvePointerMove(event, lane.parameter)}
                    onPointerUp={() => handleCurvePointerUp(lane.parameter)}
                    onPointerCancel={() => handleCurvePointerUp(lane.parameter)}
                  >
                    <rect
                      className="automation-curve-bg"
                      x={0}
                      y={0}
                      width={CURVE_WIDTH}
                      height={CURVE_HEIGHT}
                      onClick={(event) => handleCurveClick(event, lane.parameter)}
                    />
                    {[0, 0.25, 0.5, 0.75, 1].map((ratio) => (
                      <line
                        key={`h-${ratio}`}
                        className="automation-curve-grid"
                        x1={0}
                        x2={CURVE_WIDTH}
                        y1={valueToY(ratio)}
                        y2={valueToY(ratio)}
                      />
                    ))}
                    {[0, 0.25, 0.5, 0.75, 1].map((ratio) => (
                      <line
                        key={`v-${ratio}`}
                        className="automation-curve-grid"
                        x1={CURVE_PAD_X + ratio * (CURVE_WIDTH - CURVE_PAD_X * 2)}
                        x2={CURVE_PAD_X + ratio * (CURVE_WIDTH - CURVE_PAD_X * 2)}
                        y1={0}
                        y2={CURVE_HEIGHT}
                      />
                    ))}
                    {lane.points.length > 0 && (
                      <polyline
                        className="automation-curve-line"
                        points={polyPoints}
                        data-auto-curve-line
                      />
                    )}
                    {lane.points.map((point, index) => (
                      <circle
                        key={`${lane.parameter}-${index}-${point.timeSec}`}
                        className="automation-curve-point"
                        cx={timeToX(point.timeSec)}
                        cy={valueToY(point.value)}
                        r={6}
                        data-auto-curve-point
                        data-param={lane.parameter}
                        data-index={index}
                        data-time={point.timeSec}
                        data-value={point.value}
                        onClick={(event) => event.stopPropagation()}
                        onPointerDown={(event) =>
                          handleCurvePointerDown(event, lane.parameter, index)
                        }
                      />
                    ))}
                  </svg>
                  {lane.points.length === 0 ? (
                    <div className="riff-hint">该参数已无自动化点（接受时忽略）。</div>
                  ) : (
                    <div className="automation-point-list">
                      {lane.points.map((point, index) => (
                        <div
                          key={`${lane.parameter}-${index}-${point.timeSec}`}
                          className="automation-point-row"
                          data-auto-point-row
                          data-param={lane.parameter}
                          data-index={index}
                          data-time={point.timeSec}
                          data-value={point.value}
                        >
                          <span className="automation-point-time">
                            {point.timeSec.toFixed(2)}s
                            <small>（+{Math.max(0, point.timeSec - draft.startTime).toFixed(2)}s）</small>
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={127}
                            step={1}
                            value={automationValueToMidiCc(lane.parameter, point.value)}
                            onChange={(event) =>
                              updatePointCc(lane.parameter, index, event.target.value)
                            }
                            data-auto-point-value
                            aria-label={`${laneLabel(lane.parameter)} 点 ${index + 1} CC 值`}
                          />
                          <span className="automation-point-cc">CC</span>
                          <button
                            type="button"
                            className="mini-btn"
                            onClick={() => deletePoint(lane.parameter, index)}
                            title="删除该自动化点"
                            data-auto-point-delete
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {error && (
          <div className="riff-ai-error" data-auto-error>
            {error}
          </div>
        )}

        <div className="riff-hint">
          {mode === 'track'
            ? '直接编辑轨道音量/声像自动化（含音频轨与 MIDI 轨）；点击接受后单次提交写入（可撤销），不改静态轨道增益/声像，关闭/放弃不写工程。'
            : '编辑只作用于当前内存草稿；关闭/放弃不写工程。点击接受后作为该轨自动化单次提交写入（可撤销），播放与离线导出共用音量/声像映射。'}
        </div>

        <div className="modal-actions">
          {mode === 'track' && onClear && draft.pointCount > 0 && (
            <button
              type="button"
              className="score-btn"
              onClick={() => {
                setError(null)
                const ok = onClear()
                if (!ok) setError('未能清除轨道已有自动化（可能已被清除或轨道不存在）。')
              }}
              data-auto-clear-track
              title="清除该轨已有的音量/声像自动化（单次提交，可撤销；不受当前草稿编辑影响）"
            >
              清除轨自动化（原有 {draft.pointCount} 点，可撤销）
            </button>
          )}
          <button type="button" onClick={closeDialog} data-auto-discard>
            放弃 / 关闭
          </button>
          <button
            type="button"
            className="assistant-primary"
            onClick={handleAudition}
            disabled={!targetTrack || effectiveLanes.length === 0 || pointCount === 0}
            data-auto-audition
            title="仅播放目标轨并临时应用当前未接受的自动化草稿（不改工程）"
          >
            {previewing ? '■ 停止试听' : '▶ 试听预览'}
          </button>
          <button
            type="button"
            className="assistant-primary"
            onClick={handleAccept}
            disabled={effectiveLanes.length === 0 || pointCount === 0}
            data-auto-accept
            title="把当前有效自动化 lane 单次提交写入目标轨（可撤销）"
          >
            接受写入轨自动化（{pointCount} 点）
          </button>
        </div>
      </div>
    </div>
  )
}
