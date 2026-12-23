import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { analyzeAudioLoudness } from '../../audio/analysis'
import { detectBeatsFromBuffer, mapSourceBeatsToTimeline } from '../../audio/beatDetection'
import { isAudioClip } from '../../audio/Clip'
import {
  ANIMATABLE_PROPERTIES,
  BLEND_MODES,
  KEYFRAME_INTERPOLATIONS,
  MASK_SHAPES,
  TRANSITION_PRESETS,
  TRANSITION_TYPES,
  applyVisualFilterPreset,
  createDefaultVisualFilters,
  normalizeVisualFilters,
  type BlendMode,
  type KeyframeInterpolation,
  type MaskShape,
  type TransitionDirection,
  type TransitionEasing,
  type TransitionPlacement,
  type TransitionType,
  type VisualFilters,
} from '../../video/editingModel'
import { getClipAnimatableValue, getResolvedAnimatableValue } from '../../video/animation'
import { averageSpeedOfClip, sampleSpeedCurve, speedAtLocalTime } from '../../video/speedCurve'
import {
  clampKeyframeValue,
  collectKeyframeClipboard,
  dragKeyframes,
  ensureKeyframeIds,
  getAnimatablePropertyMeta,
  pasteKeyframesAt,
  resolveKeyframeCurveRange,
  sampleKeyframeCurve,
  snapKeyframeTimeToFrame,
  withUpdatedKeyframe,
  type KeyframeClipboard,
} from '../../video/keyframeEditor'
import {
  applyVisualClipFilterPreset,
  clearVisualAnimations,
  removeVisualKeyframe,
  removeVisualSpeedKeyframe,
  setVisualClipAudioDucking,
  setVisualClipBlendMode,
  setVisualClipChromaKey,
  setVisualClipExtraMasks,
  setVisualClipFilters,
  setVisualClipMask,
  setVisualClipSpeed,
  setVisualClipSpeedCurve,
  setVisualAnimationKeyframes,
  setVisualClipTransform,
  setVisualClipTransition,
  upsertVisualKeyframe,
  upsertVisualSpeedKeyframe,
  type VisualEditResult,
} from '../../video/timelineOps'
import type { Project } from '../../audio/Clip'
import type { VisualClip } from '../../video/model'

const FILTER_FIELDS: Array<{ key: keyof VisualFilters; label: string; min: number; max: number; step: number }> = [
  { key: 'brightness', label: '亮度', min: -1, max: 1, step: 0.01 },
  { key: 'contrast', label: '对比度', min: -1, max: 1, step: 0.01 },
  { key: 'saturation', label: '饱和度', min: -1, max: 1, step: 0.01 },
  { key: 'temperature', label: '色温', min: -1, max: 1, step: 0.01 },
  { key: 'tint', label: '色调', min: -1, max: 1, step: 0.01 },
  { key: 'blur', label: '模糊', min: 0, max: 20, step: 0.1 },
  { key: 'vignette', label: '暗角', min: 0, max: 1, step: 0.01 },
  { key: 'grain', label: '噪点', min: 0, max: 1, step: 0.01 },
]

function InlineKeyframeInput(props: {
  dataAttr: string
  label: string
  value: number
  step: number
  onCommit: (value: number) => void
}) {
  const [text, setText] = useState(String(props.value))
  useEffect(() => {
    setText(String(props.value))
  }, [props.value])
  const commit = () => {
    const parsed = Number(text)
    if (text.trim() === '' || !Number.isFinite(parsed)) {
      setText(String(props.value))
      return
    }
    props.onCommit(parsed)
  }
  return (
    <input
      type="number"
      className="video-keyframe-number"
      data-video-keyframe-field={props.dataAttr}
      aria-label={props.label}
      title={props.label}
      step={props.step}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') {
          setText(String(props.value))
          event.currentTarget.blur()
        }
      }}
    />
  )
}

export function VisualAdvancedInspector(props: {
  clip: VisualClip
  project: Project
  currentTime: number
  locked: boolean
  onReport: (result: VisualEditResult | null) => void
}) {
  const { clip, project, currentTime, locked, onReport } = props
  const transform = clip.transform
  const filters = normalizeVisualFilters(clip.filters ?? createDefaultVisualFilters())
  const [keyframeProperty, setKeyframeProperty] = useState('transform.opacity')
  const [keyframeInterpolation, setKeyframeInterpolation] = useState<KeyframeInterpolation>('linear')
  const [duckMessage, setDuckMessage] = useState<string | null>(null)
  const [beatMessage, setBeatMessage] = useState<string | null>(null)
  const [draggingKeyframe, setDraggingKeyframe] = useState<number | null>(null)
  const [selectedKeyframeIds, setSelectedKeyframeIds] = useState<string[]>([])
  const [keyframeClipboardVersion, setKeyframeClipboardVersion] = useState(0)
  const [draggingSpeedKeyframe, setDraggingSpeedKeyframe] = useState<number | null>(null)
  const keyframeEditorRef = useRef<SVGSVGElement | null>(null)
  const keyframeDragRef = useRef<{
    ids: string[]
    original: ReturnType<typeof ensureKeyframeIds>
    startPointerTime: number
    startPointerValue: number
  } | null>(null)
  const keyframeClipboardRef = useRef<KeyframeClipboard | null>(null)
  const speedCurveEditorRef = useRef<SVGSVGElement | null>(null)
  useEffect(() => {
    setKeyframeProperty('transform.opacity')
    setKeyframeInterpolation('linear')
    setDuckMessage(null)
    setBeatMessage(null)
    setDraggingKeyframe(null)
    setSelectedKeyframeIds([])
    setDraggingSpeedKeyframe(null)
    keyframeDragRef.current = null
  }, [clip.id])
  const linkedAudioClip = clip.linkedAudioClipId
    ? project.clips.find((item) => item.id === clip.linkedAudioClipId) ?? null
    : null
  const linkedAudioBuffer =
    linkedAudioClip && isAudioClip(linkedAudioClip) ? linkedAudioClip.buffer : undefined
  const loudness = useMemo(
    () => (linkedAudioBuffer ? analyzeAudioLoudness(linkedAudioBuffer) : null),
    [linkedAudioBuffer],
  )
  const beatMarkers = project.beatMarkers ?? []

  const run = (operation: Parameters<ReturnType<typeof useProjectStore.getState>['runVisualTimelineOp']>[0], coalesceKey?: string) => {
    const result = useProjectStore.getState().runVisualTimelineOp(operation, coalesceKey ? { coalesceKey } : undefined)
    onReport(result)
    return result
  }
  const updateTransform = (patch: Parameters<typeof setVisualClipTransform>[2]) =>
    run((timeline) => setVisualClipTransform(timeline, clip.id, patch), `advanced-transform:${clip.id}`)
  const updateFilters = (patch: Partial<VisualFilters>, key: string) =>
    run((timeline) => setVisualClipFilters(timeline, clip.id, patch), `filters:${clip.id}:${key}`)
  const localPlayhead = Math.max(0, Math.min(clip.duration, currentTime - clip.startTime))
  const activeTrack = clip.animations?.find((track) => track.property === keyframeProperty)
  const keyframes = activeTrack?.keyframes ?? []
  const transition = clip.transition
  const mask = clip.mask
  const chroma = clip.chromaKey
  const ducking = clip.audioDucking
  const fps = project.canvas.frameRate > 0 ? project.canvas.frameRate : 30
  const speedCurve = clip.speedCurve ?? []
  const hasSpeedCurve = speedCurve.length > 0
  const speedCurveAverage = averageSpeedOfClip(clip)
  const updateSpeedKeyframe = (
    index: number,
    patch: { timeSec?: number; value?: number; interpolation?: KeyframeInterpolation },
    coalesceKey?: string,
  ) => {
    const old = speedCurve[index]
    if (!old) return
    const frameSec = 1 / fps
    let nextTime = old.timeSec
    if (patch.timeSec !== undefined) {
      const minTime = index > 0 ? speedCurve[index - 1]!.timeSec + frameSec : 0
      const maxTime =
        index < speedCurve.length - 1 ? speedCurve[index + 1]!.timeSec - frameSec : clip.duration
      const snapped = snapKeyframeTimeToFrame(
        Math.max(0, Math.min(clip.duration, patch.timeSec)),
        fps,
      )
      nextTime = minTime > maxTime ? snapped : Math.max(minTime, Math.min(maxTime, snapped))
    }
    const nextValue =
      patch.value === undefined
        ? old.value
        : Math.max(0.25, Math.min(4, Math.round(patch.value * 1000) / 1000))
    const nextInterpolation = patch.interpolation ?? old.interpolation
    if (
      Math.abs(nextTime - old.timeSec) < 1e-7 &&
      Math.abs(nextValue - old.value) < 1e-7 &&
      nextInterpolation === old.interpolation
    ) {
      return
    }
    run((timeline) => {
      let next = timeline
      if (Math.abs(nextTime - old.timeSec) > 1e-6) {
        const removed = removeVisualSpeedKeyframe(next, clip.id, {
          ...(old.id ? { keyframeId: old.id } : { timeSec: old.timeSec }),
        })
        if (removed.changed) next = removed.state
      }
      return upsertVisualSpeedKeyframe(next, clip.id, {
        timeSec: nextTime,
        value: nextValue,
        interpolation: nextInterpolation,
        ...(old.bezier ? { bezier: old.bezier } : {}),
        ...(old.id ? { keyframeId: old.id } : {}),
      })
    }, coalesceKey)
  }
  const keyframeMeta = getAnimatablePropertyMeta(keyframeProperty)
  const selectedKeyframeSet = new Set(selectedKeyframeIds)
  const keyframeClipboard = keyframeClipboardRef.current
  const speedCurveSamples = sampleSpeedCurve(speedCurve, clip.speed ?? 1, clip.duration, 48)
  const speedCurveLeft = 8
  const speedCurveRight = 232
  const speedCurveTop = 8
  const speedCurveBottom = 58
  const speedValueToY = (value: number): number => {
    const ratio = Math.max(0, Math.min(1, (value - 0.25) / (4 - 0.25)))
    return speedCurveBottom - ratio * (speedCurveBottom - speedCurveTop)
  }
  const speedTimeToX = (timeSec: number): number => {
    const duration = Math.max(1e-9, clip.duration)
    const ratio = Math.max(0, Math.min(1, timeSec / duration))
    return speedCurveLeft + ratio * (speedCurveRight - speedCurveLeft)
  }
  const pointerToSpeedCurve = (event: {
    clientX: number
    clientY: number
  }): { timeSec: number; value: number } | null => {
    const el = speedCurveEditorRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const viewX = ((event.clientX - rect.left) / rect.width) * 240
    const viewY = ((event.clientY - rect.top) / rect.height) * 64
    const xRatio = Math.max(
      0,
      Math.min(1, (viewX - speedCurveLeft) / (speedCurveRight - speedCurveLeft)),
    )
    const yRatio = Math.max(
      0,
      Math.min(1, (viewY - speedCurveTop) / (speedCurveBottom - speedCurveTop)),
    )
    return {
      timeSec: snapKeyframeTimeToFrame(xRatio * clip.duration, fps),
      value: Math.max(0.25, Math.min(4, 4 - yRatio * (4 - 0.25))),
    }
  }
  const commitKeyframeList = (
    nextKeyframes: ReturnType<typeof ensureKeyframeIds>,
    coalesceKey?: string,
  ) => {
    run(
      (timeline) =>
        setVisualAnimationKeyframes(timeline, clip.id, keyframeProperty, nextKeyframes),
      coalesceKey,
    )
  }
  const copySelectedKeyframes = () => {
    const clipboard = collectKeyframeClipboard(
      ensureKeyframeIds(keyframes, `${clip.id}_${keyframeProperty}`),
      selectedKeyframeIds,
      keyframeProperty,
    )
    if (!clipboard) return
    keyframeClipboardRef.current = clipboard
    setKeyframeClipboardVersion((value) => value + 1)
  }
  const pasteKeyframes = () => {
    const clipboard = keyframeClipboardRef.current
    if (!clipboard) return
    const next = pasteKeyframesAt(keyframes, clipboard, localPlayhead, {
      property: keyframeProperty,
      durationSec: clip.duration,
      fps,
    })
    if (next.length === 0) return
    commitKeyframeList(next, `keyframe-paste:${clip.id}:${keyframeProperty}`)
  }
  const deleteSelectedKeyframes = () => {
    if (selectedKeyframeIds.length === 0) return
    const next = keyframes.filter((kf) => !(kf.id && selectedKeyframeSet.has(kf.id)))
    setSelectedKeyframeIds([])
    commitKeyframeList(next, `keyframe-delete-selected:${clip.id}:${keyframeProperty}`)
  }
  const staticKeyframeValue = getClipAnimatableValue(clip, keyframeProperty)
  const keyframeCurveRange = resolveKeyframeCurveRange(keyframeProperty, [
    staticKeyframeValue,
    ...keyframes.map((kf) => kf.value),
  ])
  const curveSamples = sampleKeyframeCurve(keyframes, staticKeyframeValue, clip.duration, 48)
  const curveLeft = 8
  const curveRight = 232
  const curveTop = 10
  const curveBottom = 86
  const valueToY = (value: number): number => {
    const span = Math.max(1e-9, keyframeCurveRange.max - keyframeCurveRange.min)
    const ratio = Math.max(0, Math.min(1, (value - keyframeCurveRange.min) / span))
    return curveBottom - ratio * (curveBottom - curveTop)
  }
  const timeToX = (timeSec: number): number => {
    const duration = Math.max(1e-9, clip.duration)
    const ratio = Math.max(0, Math.min(1, timeSec / duration))
    return curveLeft + ratio * (curveRight - curveLeft)
  }
  const pointerToKeyframe = (event: {
    clientX: number
    clientY: number
  }): { timeSec: number; value: number } | null => {
    const el = keyframeEditorRef.current
    if (!el) return null
    const rect = el.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return null
    const viewX = ((event.clientX - rect.left) / rect.width) * 240
    const viewY = ((event.clientY - rect.top) / rect.height) * 96
    const xRatio = Math.max(0, Math.min(1, (viewX - curveLeft) / (curveRight - curveLeft)))
    const yRatio = Math.max(0, Math.min(1, (viewY - curveTop) / (curveBottom - curveTop)))
    const timeSec = snapKeyframeTimeToFrame(xRatio * clip.duration, fps)
    const value = keyframeCurveRange.max - yRatio * (keyframeCurveRange.max - keyframeCurveRange.min)
    return { timeSec, value }
  }
  const clampKeyframeTimeNearNeighbors = (index: number, timeSec: number): number => {
    const frameSec = 1 / fps
    const minTime = index > 0 ? keyframes[index - 1]!.timeSec + frameSec : 0
    const maxTime = index < keyframes.length - 1 ? keyframes[index + 1]!.timeSec - frameSec : clip.duration
    const snapped = snapKeyframeTimeToFrame(timeSec, fps)
    if (minTime > maxTime) return Math.max(0, Math.min(clip.duration, snapped))
    return Math.max(0, minTime, Math.min(clip.duration, maxTime, snapped))
  }
  const commitKeyframeUpdate = (
    index: number,
    patch: { timeSec?: number; value?: number; interpolation?: KeyframeInterpolation },
    coalesceKey?: string,
  ) => {
    const old = keyframes[index]
    if (!old) return
    const nextTime =
      patch.timeSec === undefined
        ? old.timeSec
        : clampKeyframeTimeNearNeighbors(index, patch.timeSec)
    const nextValue =
      patch.value === undefined ? old.value : clampKeyframeValue(keyframeProperty, patch.value)
    const nextInterpolation = patch.interpolation ?? old.interpolation
    if (
      Math.abs(nextTime - old.timeSec) < 1e-7 &&
      Math.abs(nextValue - old.value) < 1e-7 &&
      nextInterpolation === old.interpolation
    ) {
      return
    }
    const updated = withUpdatedKeyframe(old, {
      timeSec: nextTime,
      value: nextValue,
      interpolation: nextInterpolation,
      ...(old.bezier ? { bezier: old.bezier } : {}),
    })
    run((timeline) => {
      let next = timeline
      if (Math.abs(updated.timeSec - old.timeSec) > 1e-6) {
        const removed = removeVisualKeyframe(next, clip.id, {
          property: keyframeProperty,
          ...(old.id ? { keyframeId: old.id } : { timeSec: old.timeSec }),
        })
        if (removed.changed) next = removed.state
      }
      return upsertVisualKeyframe(next, clip.id, {
        property: keyframeProperty,
        timeSec: updated.timeSec,
        value: updated.value,
        interpolation: updated.interpolation,
        ...(updated.bezier ? { bezier: updated.bezier } : {}),
        ...(old.id ? { keyframeId: old.id } : {}),
      })
    }, coalesceKey)
  }
  const addKeyframeAt = (timeSec: number, value?: number) => {
    const snapped = snapKeyframeTimeToFrame(Math.max(0, Math.min(clip.duration, timeSec)), fps)
    const nextValue = clampKeyframeValue(
      keyframeProperty,
      value ?? getResolvedAnimatableValue(clip, keyframeProperty, snapped),
    )
    run((timeline) =>
      upsertVisualKeyframe(timeline, clip.id, {
        property: keyframeProperty,
        timeSec: snapped,
        value: nextValue,
        interpolation: keyframeInterpolation,
      }),
    )
  }
  const finishKeyframeDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!keyframeDragRef.current) return
    try {
      keyframeEditorRef.current?.releasePointerCapture(event.pointerId)
    } catch {
      // 指针捕获可能已自动释放
    }
    keyframeDragRef.current = null
    setDraggingKeyframe(null)
  }
  const finishSpeedCurveDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (draggingSpeedKeyframe === null) return
    try {
      speedCurveEditorRef.current?.releasePointerCapture(event.pointerId)
    } catch {
      // 指针捕获可能已自动释放
    }
    setDraggingSpeedKeyframe(null)
  }

  return (
    <>
      <fieldset className="video-inspector-section" disabled={locked}>
        <legend>画面效果 / 变速</legend>
        <div className="video-inspector-grid">
          <label className="video-inspector-field">
            <span>缩放 X</span>
            <input
              type="number"
              data-video-scale-x
              step={0.05}
              min={0.01}
              max={100}
              value={transform.scaleX ?? 1}
              onChange={(event) => {
                const value = Number(event.target.value)
                if (Number.isFinite(value)) updateTransform({ scaleX: value })
              }}
            />
          </label>
          <label className="video-inspector-field">
            <span>缩放 Y</span>
            <input
              type="number"
              data-video-scale-y
              step={0.05}
              min={0.01}
              max={100}
              value={transform.scaleY ?? 1}
              onChange={(event) => {
                const value = Number(event.target.value)
                if (Number.isFinite(value)) updateTransform({ scaleY: value })
              }}
            />
          </label>
          <label className="video-inspector-field">
            <span>混合模式</span>
            <select
              data-video-blend-mode
              value={transform.blendMode ?? 'normal'}
              onChange={(event) =>
                run((timeline) => setVisualClipBlendMode(timeline, clip.id, event.target.value as BlendMode))
              }
            >
              {BLEND_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {mode}
                </option>
              ))}
            </select>
          </label>
        </div>
        {clip.kind === 'video' ? (
          <>
            <label className="video-inspector-field wide">
              <span>
                速度 {Number(clip.speed ?? 1).toFixed(2)}×
                {hasSpeedCurve ? `（曲线平均 ${speedCurveAverage.toFixed(2)}×）` : ''}
              </span>
              <input
                type="range"
                data-video-speed
                min={0.25}
                max={4}
                step={0.05}
                disabled={hasSpeedCurve}
                title={hasSpeedCurve ? '速度曲线启用中；请先移除速度曲线再调整基础速度' : '基础速度倍率'}
                value={clip.speed ?? 1}
                onChange={(event) =>
                  run(
                    (timeline) => setVisualClipSpeed(timeline, clip.id, { speed: Number(event.target.value) }),
                    `speed:${clip.id}`,
                  )
                }
              />
            </label>
            <div className="video-inspector-buttons">
              <button
                type="button"
                data-video-speed-curve-toggle
                className={hasSpeedCurve ? 'active' : ''}
                aria-pressed={hasSpeedCurve}
                title={
                  hasSpeedCurve
                    ? '移除速度曲线并恢复标量速度'
                    : '启用基础速度曲线（起止点使用当前速度）'
                }
                onClick={() => {
                  if (hasSpeedCurve) {
                    run((timeline) => setVisualClipSpeedCurve(timeline, clip.id, null))
                  } else {
                    const base = clip.speed ?? 1
                    run((timeline) =>
                      setVisualClipSpeedCurve(timeline, clip.id, [
                        { timeSec: 0, value: base, interpolation: 'linear' },
                        { timeSec: clip.duration, value: base, interpolation: 'linear' },
                      ]),
                    )
                  }
                }}
              >
                {hasSpeedCurve ? '移除速度曲线' : '＋ 速度曲线'}
              </button>
              <button
                type="button"
                data-video-reverse
                aria-pressed={clip.reverse === true}
                className={clip.reverse ? 'active' : ''}
                title="倒放视频片段（基础）"
                onClick={() => run((timeline) => setVisualClipSpeed(timeline, clip.id, { reverse: clip.reverse !== true }))}
              >
                倒放
              </button>
              <button
                type="button"
                data-video-freeze
                aria-pressed={clip.freezeFrame === true}
                className={clip.freezeFrame ? 'active' : ''}
                title="定格当前源入点帧"
                onClick={() => run((timeline) => setVisualClipSpeed(timeline, clip.id, { freezeFrame: clip.freezeFrame !== true }))}
              >
                定格帧
              </button>
            </div>
            <label className="video-inspector-check">
              <input
                type="checkbox"
                data-video-preserve-pitch
                checked={clip.preservePitch === true}
                onChange={(event) =>
                  run((timeline) =>
                    setVisualClipSpeed(timeline, clip.id, {
                      preservePitch: event.target.checked,
                    }),
                  )
                }
              />
              <span>保持音调（基础 WSOLA）</span>
            </label>
            {hasSpeedCurve ? (
              <div className="video-speed-curve" data-video-speed-curve>
                <div className="video-inspector-buttons">
                  <button
                    type="button"
                    data-video-speed-curve-add
                    title="在播放头添加速度关键帧（吸附到帧）"
                    onClick={() => {
                      const snapped = snapKeyframeTimeToFrame(localPlayhead, fps)
                      run(
                        (timeline) =>
                          upsertVisualSpeedKeyframe(timeline, clip.id, {
                            timeSec: snapped,
                            value: speedAtLocalTime(clip, snapped),
                            interpolation: 'linear',
                          }),
                        `speed-curve-add:${clip.id}`,
                      )
                    }}
                  >
                    ＋ 速度点
                  </button>
                  <span className="pref-hint">
                    速度曲线（{speedCurve.length} 点，范围 0.25×–4×；提取音频按平均速度映射）
                  </span>
                </div>
                <svg
                  ref={speedCurveEditorRef}
                  className="video-speed-curve-editor"
                  data-video-speed-curve-editor
                  viewBox="0 0 240 64"
                  preserveAspectRatio="none"
                  role="img"
                  aria-label="速度曲线编辑器"
                  onPointerMove={(event) => {
                    if (draggingSpeedKeyframe === null) return
                    const point = pointerToSpeedCurve(event)
                    if (!point) return
                    updateSpeedKeyframe(
                      draggingSpeedKeyframe,
                      { timeSec: point.timeSec, value: point.value },
                      `speed-curve-drag:${clip.id}`,
                    )
                  }}
                  onPointerUp={finishSpeedCurveDrag}
                  onPointerCancel={finishSpeedCurveDrag}
                  onDoubleClick={(event) => {
                    if (
                      (event.target as Element).getAttribute('data-video-speed-curve-point') !== null
                    ) {
                      return
                    }
                    const point = pointerToSpeedCurve(event)
                    if (!point) return
                    run((timeline) =>
                      upsertVisualSpeedKeyframe(timeline, clip.id, {
                        timeSec: point.timeSec,
                        value: point.value,
                        interpolation: 'linear',
                      }),
                    )
                  }}
                >
                  <line
                    x1={speedCurveLeft}
                    y1={speedCurveTop}
                    x2={speedCurveLeft}
                    y2={speedCurveBottom}
                    className="video-keyframe-axis"
                  />
                  <line
                    x1={speedCurveLeft}
                    y1={speedCurveBottom}
                    x2={speedCurveRight}
                    y2={speedCurveBottom}
                    className="video-keyframe-axis"
                  />
                  <line
                    x1={speedTimeToX(localPlayhead)}
                    y1={speedCurveTop}
                    x2={speedTimeToX(localPlayhead)}
                    y2={speedCurveBottom}
                    className="video-keyframe-playhead-line"
                    data-video-speed-curve-playhead
                  />
                  <polyline
                    points={speedCurveSamples
                      .map(
                        (sample) =>
                          `${speedTimeToX(sample.timeSec).toFixed(2)},${speedValueToY(sample.value).toFixed(2)}`,
                      )
                      .join(' ')}
                    className="video-keyframe-curve"
                    fill="none"
                  />
                  {speedCurve.map((kf, index) => (
                    <circle
                      key={`${kf.id ?? 'spd'}-${index}-${kf.timeSec}`}
                      data-video-speed-curve-point
                      data-speed-index={index}
                      cx={speedTimeToX(kf.timeSec)}
                      cy={speedValueToY(kf.value)}
                      r={draggingSpeedKeyframe === index ? 5 : 4}
                      className={draggingSpeedKeyframe === index ? 'selected' : ''}
                      onPointerDown={(event) => {
                        event.stopPropagation()
                        event.preventDefault()
                        setDraggingSpeedKeyframe(index)
                        try {
                          speedCurveEditorRef.current?.setPointerCapture(event.pointerId)
                        } catch {
                          // 部分宿主/测试环境不支持指针捕获
                        }
                      }}
                    >
                      <title>{`${kf.timeSec.toFixed(2)}s · ${kf.value.toFixed(2)}×`}</title>
                    </circle>
                  ))}
                </svg>
                <div className="video-keyframe-list" data-video-speed-curve-list>
                  {speedCurve.map((kf, index) => (
                    <div
                      className="video-keyframe-row"
                      data-video-speed-curve-row
                      key={`${kf.id ?? 'spd'}-${index}-${kf.timeSec}`}
                    >
                      <InlineKeyframeInput
                        dataAttr="speed-time"
                        label="速度关键帧时间（秒）"
                        value={Math.round(kf.timeSec * 1000) / 1000}
                        step={1 / fps}
                        onCommit={(value) =>
                          updateSpeedKeyframe(
                            index,
                            { timeSec: value },
                            `speed-curve-time:${clip.id}:${index}`,
                          )
                        }
                      />
                      <InlineKeyframeInput
                        dataAttr="speed-value"
                        label="速度倍率"
                        value={kf.value}
                        step={0.05}
                        onCommit={(value) =>
                          updateSpeedKeyframe(
                            index,
                            { value },
                            `speed-curve-value:${clip.id}:${index}`,
                          )
                        }
                      />
                      <span className="video-keyframe-frame">×</span>
                      <select
                        data-video-speed-curve-interpolation
                        value={kf.interpolation}
                        onChange={(event) =>
                          updateSpeedKeyframe(index, {
                            interpolation: event.target.value as KeyframeInterpolation,
                          })
                        }
                      >
                        {KEYFRAME_INTERPOLATIONS.map((item) => (
                          <option key={item} value={item}>
                            {item}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        data-video-speed-curve-delete
                        title="删除速度关键帧"
                        onClick={() =>
                          run((timeline) =>
                            removeVisualSpeedKeyframe(timeline, clip.id, {
                              ...(kf.id ? { keyframeId: kf.id } : { timeSec: kf.timeSec }),
                            }),
                          )
                        }
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </fieldset>

      <fieldset className="video-inspector-section" disabled={locked}>
        <legend>滤镜 / 基础调色</legend>
        <label className="video-inspector-field wide">
          <span>滤镜预设</span>
          <select
            data-video-filter-preset
            value="custom"
            onChange={(event) => {
              if (event.target.value === 'custom') return
              run((timeline) => applyVisualClipFilterPreset(timeline, clip.id, event.target.value))
              event.target.value = 'custom'
            }}
          >
            <option value="custom">自定义</option>
            <option value="neutral">重置</option>
            <option value="vivid">鲜明</option>
            <option value="warm">暖色</option>
            <option value="cool">冷色</option>
            <option value="cinematic">电影感</option>
            <option value="soft">柔焦</option>
            <option value="mono">黑白</option>
          </select>
        </label>
        {FILTER_FIELDS.map((field) => (
          <label className="video-inspector-field wide" key={field.key}>
            <span>
              {field.label} {filters[field.key].toFixed(2)}
            </span>
            <input
              type="range"
              data-video-filter={field.key}
              min={field.min}
              max={field.max}
              step={field.step}
              value={filters[field.key]}
              onChange={(event) =>
                updateFilters({ [field.key]: Number(event.target.value) } as Partial<VisualFilters>, field.key)
              }
            />
          </label>
        ))}
      </fieldset>

      <fieldset className="video-inspector-section" disabled={locked}>
        <legend>转场</legend>
        <label className="video-inspector-field wide">
          <span>转场预设</span>
          <select
            data-video-transition-preset
            value="custom"
            onChange={(event) => {
              const preset = TRANSITION_PRESETS.find((item) => item.id === event.target.value)
              event.currentTarget.value = 'custom'
              if (!preset) return
              run((timeline) =>
                setVisualClipTransition(timeline, clip.id, {
                  ...preset.transition,
                  durationSec: Math.min(preset.transition.durationSec, Math.max(0.05, clip.duration)),
                }),
              )
            }}
          >
            <option value="custom">自定义 / 选择预设…</option>
            {TRANSITION_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
        </label>
        <div className="video-inspector-grid">
          <label className="video-inspector-field">
            <span>类型</span>
            <select
              data-video-transition-type
              value={transition?.type ?? ''}
              onChange={(event) => {
                const value = event.target.value
                if (!value) {
                  run((timeline) => setVisualClipTransition(timeline, clip.id, null))
                } else {
                  run((timeline) =>
                    setVisualClipTransition(timeline, clip.id, {
                      type: value as TransitionType,
                      placement: transition?.placement ?? 'in',
                      durationSec: transition?.durationSec ?? Math.min(1, clip.duration),
                      direction: transition?.direction ?? 'left',
                      easing: transition?.easing ?? 'linear',
                    }),
                  )
                }
              }}
            >
              <option value="">无转场</option>
              {TRANSITION_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </label>
          <label className="video-inspector-field">
            <span>位置</span>
            <select
              data-video-transition-placement
              disabled={!transition}
              value={transition?.placement ?? 'in'}
              onChange={(event) =>
                run((timeline) =>
                  setVisualClipTransition(timeline, clip.id, { placement: event.target.value as TransitionPlacement }),
                )
              }
            >
              <option value="in">片段入场</option>
              <option value="out">片段出场</option>
            </select>
          </label>
          <label className="video-inspector-field">
            <span>时长（秒）</span>
            <input
              type="number"
              data-video-transition-duration
              disabled={!transition}
              min={0.05}
              max={10}
              step={0.05}
              value={transition?.durationSec ?? 1}
              onChange={(event) => {
                const value = Number(event.target.value)
                if (!Number.isFinite(value)) return
                run((timeline) =>
                  setVisualClipTransition(timeline, clip.id, { durationSec: value }),
                  `transition:${clip.id}:duration`,
                )
              }}
            />
          </label>
          <label className="video-inspector-field">
            <span>方向</span>
            <select
              data-video-transition-direction
              disabled={!transition}
              value={transition?.direction ?? 'left'}
              onChange={(event) =>
                run((timeline) =>
                  setVisualClipTransition(timeline, clip.id, { direction: event.target.value as TransitionDirection }),
                )
              }
            >
              {(['left', 'right', 'up', 'down'] as const).map((direction) => (
                <option key={direction} value={direction}>
                  {direction}
                </option>
              ))}
            </select>
          </label>
          <label className="video-inspector-field">
            <span>缓动</span>
            <select
              data-video-transition-easing
              disabled={!transition}
              value={transition?.easing ?? 'linear'}
              onChange={(event) =>
                run((timeline) =>
                  setVisualClipTransition(timeline, clip.id, { easing: event.target.value as TransitionEasing }),
                )
              }
            >
              {(['linear', 'easeIn', 'easeOut', 'easeInOut'] as const).map((easing) => (
                <option key={easing} value={easing}>
                  {easing}
                </option>
              ))}
            </select>
          </label>
        </div>
      </fieldset>

      <fieldset className="video-inspector-section" disabled={locked}>
        <legend>蒙版 / 色度键</legend>
        <label className="video-inspector-field wide">
          <span>蒙版形状</span>
          <select
            data-video-mask-shape
            value={mask?.shape ?? ''}
            onChange={(event) => {
              const shape = event.target.value
              if (!shape) {
                run((timeline) => setVisualClipMask(timeline, clip.id, null))
              } else {
                run((timeline) =>
                  setVisualClipMask(timeline, clip.id, {
                    shape: shape as MaskShape,
                    ...(shape === 'pen'
                      ? {
                          points: [
                            { x: 0.2, y: 0.2 },
                            { x: 0.8, y: 0.2 },
                            { x: 0.8, y: 0.8 },
                            { x: 0.2, y: 0.8 },
                          ],
                        }
                      : {}),
                  }),
                )
              }
            }}
          >
            <option value="">无蒙版</option>
            {MASK_SHAPES.map((shape) => (
              <option key={shape} value={shape}>
                {shape}
              </option>
            ))}
          </select>
        </label>
        {mask ? (
          <>
            <div className="video-inspector-grid">
              <label className="video-inspector-field">
                <span>X</span>
                <input
                  type="number"
                  data-video-mask-x
                  min={-1}
                  max={2}
                  step={0.02}
                  value={mask.x}
                  onChange={(event) =>
                    run((timeline) => setVisualClipMask(timeline, clip.id, { x: Number(event.target.value) }), `mask:${clip.id}:x`)
                  }
                />
              </label>
              <label className="video-inspector-field">
                <span>Y</span>
                <input
                  type="number"
                  data-video-mask-y
                  min={-1}
                  max={2}
                  step={0.02}
                  value={mask.y}
                  onChange={(event) =>
                    run((timeline) => setVisualClipMask(timeline, clip.id, { y: Number(event.target.value) }), `mask:${clip.id}:y`)
                  }
                />
              </label>
              <label className="video-inspector-field">
                <span>宽</span>
                <input
                  type="number"
                  data-video-mask-width
                  min={0.01}
                  max={2}
                  step={0.02}
                  value={mask.width}
                  onChange={(event) =>
                    run((timeline) => setVisualClipMask(timeline, clip.id, { width: Number(event.target.value) }), `mask:${clip.id}:w`)
                  }
                />
              </label>
              <label className="video-inspector-field">
                <span>高</span>
                <input
                  type="number"
                  data-video-mask-height
                  min={0.01}
                  max={2}
                  step={0.02}
                  value={mask.height}
                  onChange={(event) =>
                    run((timeline) => setVisualClipMask(timeline, clip.id, { height: Number(event.target.value) }), `mask:${clip.id}:h`)
                  }
                />
              </label>
            </div>
            <label className="video-inspector-field wide">
              <span>羽化 {mask.feather.toFixed(2)}</span>
              <input
                type="range"
                data-video-mask-feather
                min={0}
                max={1}
                step={0.01}
                value={mask.feather}
                onChange={(event) =>
                  run((timeline) => setVisualClipMask(timeline, clip.id, { feather: Number(event.target.value) }), `mask:${clip.id}:feather`)
                }
              />
            </label>
            <label className="video-inspector-check">
              <input
                type="checkbox"
                data-video-mask-invert
                checked={mask.invert}
                onChange={(event) => run((timeline) => setVisualClipMask(timeline, clip.id, { invert: event.target.checked }))}
              />
              <span>反转蒙版</span>
            </label>
            {mask.shape === 'pen' ? (
              <div className="video-mask-pen">
                <label className="video-inspector-field wide">
                  <span>钢笔路径点（x,y; x,y; … 归一化 0..1）</span>
                  <textarea
                    rows={2}
                    data-video-mask-points
                    value={(mask.points ?? [])
                      .map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`)
                      .join('; ')}
                    onChange={(event) => {
                      const parsed = event.target.value
                        .split(';')
                        .map((item) => item.trim().split(','))
                        .filter((pair) => pair.length === 2)
                        .map((pair) => ({ x: Number(pair[0]), y: Number(pair[1]) }))
                        .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
                      if (parsed.length < 3) return
                      run(
                        (timeline) => setVisualClipMask(timeline, clip.id, { points: parsed }),
                        `mask:${clip.id}:points`,
                      )
                    }}
                  />
                </label>
                <div className="video-inspector-buttons">
                  <button
                    type="button"
                    data-video-mask-path-keyframe
                    title="在当前片段局部时间记录钢笔路径关键帧（点上做线性形变）"
                    onClick={() =>
                      run((timeline) =>
                        setVisualClipMask(timeline, clip.id, {
                          pathKeyframes: [
                            ...(mask.pathKeyframes ?? []),
                            {
                              timeSec: Math.max(0, currentTime - clip.startTime),
                              points: (mask.points ?? []).map((point) => ({ ...point })),
                            },
                          ],
                        }),
                      )
                    }
                  >
                    记录路径关键帧（{mask.pathKeyframes?.length ?? 0}）
                  </button>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
        {mask ? (
          <div className="video-mask-combination" data-video-mask-extra-list>
            <div className="grading-subhead">多蒙版组合（追加蒙版）</div>
            {(clip.extraMasks ?? []).map((extra, index) => (
              <div className="video-mask-extra-row" data-video-mask-extra key={index}>
                <label className="video-inspector-field">
                  <span>形状</span>
                  <select
                    data-video-mask-extra-shape={index}
                    value={extra.shape}
                    onChange={(event) =>
                      run((timeline) =>
                        setVisualClipExtraMasks(
                          timeline,
                          clip.id,
                          (clip.extraMasks ?? []).map((item, itemIndex) =>
                            itemIndex === index
                              ? {
                                  ...item,
                                  shape: event.target.value as MaskShape,
                                  ...(event.target.value === 'pen' && !item.points
                                    ? {
                                        points: [
                                          { x: 0.2, y: 0.2 },
                                          { x: 0.8, y: 0.2 },
                                          { x: 0.8, y: 0.8 },
                                          { x: 0.2, y: 0.8 },
                                        ],
                                      }
                                    : {}),
                                }
                              : item,
                          ),
                        ),
                      )
                    }
                  >
                    {MASK_SHAPES.map((shape) => (
                      <option key={shape} value={shape}>
                        {shape}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="video-inspector-field">
                  <span>组合</span>
                  <select
                    data-video-mask-extra-combine={index}
                    value={extra.combine ?? 'add'}
                    onChange={(event) =>
                      run((timeline) =>
                        setVisualClipExtraMasks(
                          timeline,
                          clip.id,
                          (clip.extraMasks ?? []).map((item, itemIndex) =>
                            itemIndex === index
                              ? { ...item, combine: event.target.value as 'add' | 'subtract' | 'intersect' }
                              : item,
                          ),
                        ),
                      )
                    }
                  >
                    <option value="add">并集（add）</option>
                    <option value="subtract">减去（subtract）</option>
                    <option value="intersect">交集（intersect）</option>
                  </select>
                </label>
                <button
                  type="button"
                  data-video-mask-extra-remove={index}
                  title="移除该组合蒙版"
                  onClick={() =>
                    run((timeline) =>
                      setVisualClipExtraMasks(
                        timeline,
                        clip.id,
                        (clip.extraMasks ?? []).filter((_, itemIndex) => itemIndex !== index),
                      ),
                    )
                  }
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              data-video-mask-add
              title="追加一个椭圆组合蒙版（默认可再选形状与并/减/交）"
              onClick={() =>
                run((timeline) =>
                  setVisualClipExtraMasks(timeline, clip.id, [
                    ...(clip.extraMasks ?? []),
                    {
                      shape: 'ellipse',
                      x: 0.25,
                      y: 0.25,
                      width: 0.5,
                      height: 0.5,
                      rotation: 0,
                      feather: 0.04,
                      expansion: 0,
                      invert: false,
                      combine: 'add',
                    },
                  ]),
                )
              }
            >
              添加组合蒙版
            </button>
          </div>
        ) : null}
        <label className="video-inspector-check">
          <input
            type="checkbox"
            data-video-chroma-enabled
            checked={chroma?.enabled === true}
            onChange={(event) => {
              if (event.target.checked) {
                run((timeline) => setVisualClipChromaKey(timeline, clip.id, { enabled: true }))
              } else if (chroma) {
                run((timeline) => setVisualClipChromaKey(timeline, clip.id, { enabled: false }))
              }
            }}
          />
          <span>启用色度键</span>
        </label>
        {chroma?.enabled ? (
          <>
            <label className="video-inspector-field wide">
              <span>键控颜色</span>
              <input
                type="color"
                data-video-chroma-color
                value={chroma.color}
                onChange={(event) =>
                  run((timeline) => setVisualClipChromaKey(timeline, clip.id, { color: event.target.value }))
                }
              />
            </label>
            {(['similarity', 'smoothness', 'spill'] as const).map((key) => (
              <label className="video-inspector-field wide" key={key}>
                <span>
                  {key === 'similarity' ? '容差' : key === 'smoothness' ? '平滑' : '溢色'} {chroma[key].toFixed(2)}
                </span>
                <input
                  type="range"
                  data-video-chroma-param={key}
                  min={0}
                  max={1}
                  step={0.01}
                  value={chroma[key]}
                  onChange={(event) =>
                    run(
                      (timeline) =>
                        setVisualClipChromaKey(timeline, clip.id, { [key]: Number(event.target.value) }),
                      `chroma:${clip.id}:${key}`,
                    )
                  }
                />
              </label>
            ))}
          </>
        ) : null}
      </fieldset>

      <fieldset className="video-inspector-section" disabled={locked}>
        <legend>关键帧 / 曲线</legend>
        <label className="video-inspector-field wide">
          <span>属性（{keyframeMeta.label}）</span>
          <select
            data-video-keyframe-property
            value={keyframeProperty}
            onChange={(event) => {
              setKeyframeProperty(event.target.value)
              setDraggingKeyframe(null)
              setSelectedKeyframeIds([])
              keyframeDragRef.current = null
            }}
          >
            {ANIMATABLE_PROPERTIES.map((property) => (
              <option key={property} value={property}>
                {property}
              </option>
            ))}
          </select>
        </label>
        <div className="video-inspector-buttons">
          <button
            type="button"
            data-video-keyframe-add
            title={`在播放头（片段内 ${localPlayhead.toFixed(2)}s，吸附到帧 ${snapKeyframeTimeToFrame(localPlayhead, fps).toFixed(2)}s）添加关键帧`}
            onClick={() => addKeyframeAt(localPlayhead)}
          >
            ＋ 关键帧
          </button>
          <button
            type="button"
            data-video-keyframe-clear
            disabled={keyframes.length === 0}
            onClick={() => {
              setSelectedKeyframeIds([])
              run((timeline) => clearVisualAnimations(timeline, clip.id, keyframeProperty))
            }}
          >
            清空属性
          </button>
        </div>
        <div className="video-inspector-buttons">
          <button
            type="button"
            data-video-keyframe-copy
            disabled={keyframes.length === 0}
            title={keyframes.length === 0 ? '当前属性没有关键帧可复制' : '复制所选关键帧（无选择时复制全部）'}
            onClick={copySelectedKeyframes}
          >
            复制关键帧
          </button>
          <button
            type="button"
            data-video-keyframe-paste
            disabled={!keyframeClipboard}
            title={keyframeClipboard ? '粘贴到播放头（吸附到帧，可跨属性/片段）' : '剪贴板为空，请先复制关键帧'}
            onClick={pasteKeyframes}
          >
            粘贴到播放头
          </button>
          <button
            type="button"
            data-video-keyframe-delete-selected
            disabled={selectedKeyframeIds.length === 0}
            title={selectedKeyframeIds.length === 0 ? '先点击或 Shift 多选关键帧' : '删除所选关键帧'}
            onClick={deleteSelectedKeyframes}
          >
            删除所选
          </button>
        </div>
        {selectedKeyframeIds.length > 0 ? (
          <div className="pref-hint" data-video-keyframe-selected-count>
            已选 {selectedKeyframeIds.length} 个关键帧（拖动任一选中点可整体移动；Shift/Ctrl 点击多选）
          </div>
        ) : null}
        <label className="video-inspector-field wide">
          <span>新关键帧插值</span>
          <select
            data-video-keyframe-interpolation
            value={keyframeInterpolation}
            onChange={(event) => setKeyframeInterpolation(event.target.value as KeyframeInterpolation)}
          >
            {KEYFRAME_INTERPOLATIONS.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        <div
          className="video-keyframe-editor-wrap"
          data-video-keyframe-editor-wrap
          data-video-keyframe-clipboard-version={keyframeClipboardVersion}
          tabIndex={0}
          onKeyDown={(event) => {
            const target = event.target as HTMLElement | null
            if (
              target &&
              (target.tagName === 'INPUT' ||
                target.tagName === 'SELECT' ||
                target.tagName === 'TEXTAREA')
            ) {
              return
            }
            const mod = event.ctrlKey || event.metaKey
            if (mod && event.key.toLowerCase() === 'c') {
              event.preventDefault()
              copySelectedKeyframes()
            } else if (mod && event.key.toLowerCase() === 'v') {
              event.preventDefault()
              pasteKeyframes()
            } else if (event.key === 'Delete' || event.key === 'Backspace') {
              event.preventDefault()
              deleteSelectedKeyframes()
            }
          }}
        >
          <div className="video-keyframe-editor-head">
            <span>曲线（{keyframeMeta.label}，拖动圆点改时间/数值；Shift 多选；双击空白处添加）</span>
            <span data-video-keyframe-curve-range>
              {keyframeCurveRange.min.toFixed(2)} … {keyframeCurveRange.max.toFixed(2)}
            </span>
          </div>
          <svg
            ref={keyframeEditorRef}
            className="video-keyframe-editor"
            data-video-keyframe-editor
            viewBox="0 0 240 96"
            preserveAspectRatio="none"
            role="img"
            aria-label={`${keyframeMeta.label} 关键帧曲线编辑器`}
            onPointerMove={(event) => {
              const drag = keyframeDragRef.current
              if (!drag) return
              const point = pointerToKeyframe(event)
              if (!point) return
              const moved = dragKeyframes(
                drag.original,
                drag.ids,
                point.timeSec - drag.startPointerTime,
                point.value - drag.startPointerValue,
                {
                  property: keyframeProperty,
                  durationSec: clip.duration,
                  fps,
                },
              )
              commitKeyframeList(moved, `keyframe-drag:${clip.id}:${keyframeProperty}`)
            }}
            onPointerUp={finishKeyframeDrag}
            onPointerCancel={finishKeyframeDrag}
            onDoubleClick={(event) => {
              if ((event.target as Element).getAttribute('data-video-keyframe-point') !== null) return
              const point = pointerToKeyframe(event)
              if (!point) return
              addKeyframeAt(point.timeSec, point.value)
            }}
          >
            <line
              x1={curveLeft}
              y1={curveTop}
              x2={curveLeft}
              y2={curveBottom}
              className="video-keyframe-axis"
            />
            <line
              x1={curveLeft}
              y1={curveBottom}
              x2={curveRight}
              y2={curveBottom}
              className="video-keyframe-axis"
            />
            <line
              x1={timeToX(localPlayhead)}
              y1={curveTop}
              x2={timeToX(localPlayhead)}
              y2={curveBottom}
              className="video-keyframe-playhead-line"
              data-video-keyframe-playhead
            />
            <polyline
              points={curveSamples
                .map((sample) => `${timeToX(sample.timeSec).toFixed(2)},${valueToY(sample.value).toFixed(2)}`)
                .join(' ')}
              className="video-keyframe-curve"
              fill="none"
            />
            {keyframes.map((kf, index) => {
              const selected = Boolean(kf.id && selectedKeyframeSet.has(kf.id))
              return (
                <circle
                  key={`${kf.id ?? 'kf'}-${index}-${kf.timeSec}`}
                  data-video-keyframe-point
                  data-keyframe-index={index}
                  data-keyframe-selected={selected ? 'true' : 'false'}
                  cx={timeToX(kf.timeSec)}
                  cy={valueToY(kf.value)}
                  r={selected || draggingKeyframe === index ? 5 : 4}
                  className={selected || draggingKeyframe === index ? 'selected' : ''}
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    event.preventDefault()
                    const withIds = ensureKeyframeIds(
                      keyframes,
                      `${clip.id}_${keyframeProperty}`,
                    )
                    const target = withIds[index]
                    if (!target?.id) return
                    const factor = event.shiftKey || event.ctrlKey || event.metaKey
                    if (factor) {
                      if (keyframes.some((item) => !item.id)) {
                        commitKeyframeList(withIds, `keyframe-ids:${clip.id}:${keyframeProperty}`)
                      }
                      setSelectedKeyframeIds((previous) =>
                        previous.includes(target.id!)
                          ? previous.filter((id) => id !== target.id)
                          : [...previous, target.id!],
                      )
                      return
                    }
                    const selectedIds =
                      selectedKeyframeSet.has(target.id) && selectedKeyframeIds.length > 0
                        ? withIds
                            .filter((item) => item.id && selectedKeyframeSet.has(item.id))
                            .map((item) => item.id!)
                        : [target.id]
                    setSelectedKeyframeIds(selectedIds)
                    if (keyframes.some((item) => !item.id)) {
                      commitKeyframeList(withIds, `keyframe-ids:${clip.id}:${keyframeProperty}`)
                    }
                    const point = pointerToKeyframe(event) ?? {
                      timeSec: target.timeSec,
                      value: target.value,
                    }
                    keyframeDragRef.current = {
                      ids: selectedIds,
                      original: withIds,
                      startPointerTime: point.timeSec,
                      startPointerValue: point.value,
                    }
                    setDraggingKeyframe(index)
                    try {
                      keyframeEditorRef.current?.setPointerCapture(event.pointerId)
                    } catch {
                      // 部分宿主/测试环境不支持指针捕获
                    }
                  }}
                >
                  <title>
                    {`${kf.timeSec.toFixed(2)}s · ${kf.value}（${kf.interpolation}）${selected ? ' · 已选' : ''}`}
                  </title>
                </circle>
              )
            })}
          </svg>
        </div>
        <div className="video-keyframe-list" data-video-keyframe-list>
          {keyframes.length === 0 ? (
            <div className="pref-hint">该属性没有关键帧；在播放头位置点击“＋ 关键帧”，或在曲线上双击。</div>
          ) : (
            keyframes.map((kf, index) => (
              <div className="video-keyframe-row" data-video-keyframe-row key={`${kf.timeSec}-${index}`}>
                <InlineKeyframeInput
                  dataAttr="time"
                  label="关键帧时间（秒）"
                  value={Math.round(kf.timeSec * 1000) / 1000}
                  step={1 / fps}
                  onCommit={(value) =>
                    commitKeyframeUpdate(
                      index,
                      { timeSec: value },
                      `keyframe-time:${clip.id}:${keyframeProperty}:${index}`,
                    )
                  }
                />
                <InlineKeyframeInput
                  dataAttr="value"
                  label="关键帧数值"
                  value={kf.value}
                  step={keyframeMeta.step}
                  onCommit={(value) =>
                    commitKeyframeUpdate(
                      index,
                      { value },
                      `keyframe-value:${clip.id}:${keyframeProperty}:${index}`,
                    )
                  }
                />
                <span className="video-keyframe-frame" title="片段内帧号">
                  f{Math.round(kf.timeSec * fps)}
                </span>
                <select
                  data-video-keyframe-row-interpolation
                  value={kf.interpolation}
                  onChange={(event) =>
                    commitKeyframeUpdate(index, {
                      interpolation: event.target.value as KeyframeInterpolation,
                    })
                  }
                >
                  {KEYFRAME_INTERPOLATIONS.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  data-video-keyframe-delete
                  title="删除关键帧"
                  onClick={() =>
                    run((timeline) =>
                      removeVisualKeyframe(timeline, clip.id, {
                        property: keyframeProperty,
                        ...(kf.id ? { keyframeId: kf.id } : { timeSec: kf.timeSec }),
                      }),
                    )
                  }
                >
                  ×
                </button>
              </div>
            ))
          )}
        </div>
      </fieldset>

      <fieldset className="video-inspector-section" disabled={locked}>
        <legend>自动闪避（Ducking）</legend>
        <label className="video-inspector-check">
          <input
            type="checkbox"
            data-video-ducking-enabled
            checked={ducking?.enabled === true}
            onChange={(event) => {
              if (event.target.checked) {
                run((timeline) => setVisualClipAudioDucking(timeline, clip.id, { enabled: true }))
              } else if (ducking) {
                run((timeline) => setVisualClipAudioDucking(timeline, clip.id, null))
              }
            }}
          />
          <span>启用自动闪避（基础）</span>
        </label>
        {ducking?.enabled ? (
          <label className="video-inspector-field wide">
            <span>闪避量 {ducking.amountDb.toFixed(1)} dB</span>
            <input
              type="range"
              data-video-ducking-amount
              min={-36}
              max={0}
              step={1}
              value={ducking.amountDb}
              onChange={(event) =>
                run(
                  (timeline) =>
                    setVisualClipAudioDucking(timeline, clip.id, { amountDb: Number(event.target.value) }),
                  `ducking:${clip.id}:amount`,
                )
              }
            />
          </label>
        ) : null}
        {loudness ? (
          <div className="video-inspector-info" data-video-loudness>
            响度估算（非认证）：RMS {loudness.rmsDb.toFixed(1)} dBFS · 峰值 {loudness.peakDb.toFixed(1)}{' '}
            dBFS · ≈{loudness.lufsApprox.toFixed(1)} LUFS
          </div>
        ) : (
          <div className="pref-hint" data-video-loudness-empty>
            提取音频后显示 RMS / 峰值 / 近似 LUFS（本地估算，非认证）
          </div>
        )}
        <div className="video-inspector-buttons">
          <button
            type="button"
            data-video-ducking-apply
            disabled={!linkedAudioClip}
            title={
              linkedAudioClip
                ? '按未静音视频/MIDI 区间为该提取音频所在轨道写入可撤销音量自动化'
                : '请先提取音频，再应用自动闪避'
            }
            onClick={() => {
              if (!linkedAudioClip) return
              const result = useProjectStore
                .getState()
                .applyDuckingToAudioClip(linkedAudioClip.id)
              setDuckMessage(
                result.ok
                  ? `已写入 ${result.points ?? 0} 个音量自动化点（可撤销）`
                  : result.error ?? '自动闪避应用失败',
              )
            }}
          >
            应用闪避到提取音频
          </button>
        </div>
        {duckMessage ? (
          <div className="pref-hint" data-video-ducking-message role="status">
            {duckMessage}
          </div>
        ) : null}
      </fieldset>

      <fieldset className="video-inspector-section">
        <legend>节拍点（基础）</legend>
        <div className="video-inspector-buttons">
          <button
            type="button"
            data-video-beat-add
            title={`在播放头 ${currentTime.toFixed(2)}s 添加节拍标记（可撤销，时间线吸附可用）`}
            onClick={() => {
              const ok = useProjectStore.getState().addBeatMarker(currentTime)
              setBeatMessage(ok ? `已在 ${currentTime.toFixed(2)}s 添加节拍点` : '该位置已有节拍点或时间无效')
            }}
          >
            ＋ 播放头节拍点
          </button>
          <button
            type="button"
            data-video-beat-detect
            disabled={!linkedAudioBuffer || !linkedAudioClip || !isAudioClip(linkedAudioClip)}
            title={
              linkedAudioBuffer && linkedAudioClip && isAudioClip(linkedAudioClip)
                ? '本地基础算法从提取音频能量通量检测节拍点并映射到时间线（可撤销）'
                : '请先提取音频，再使用本地节拍检测'
            }
            onClick={() => {
              if (!linkedAudioBuffer || !linkedAudioClip || !isAudioClip(linkedAudioClip)) return
              const detected = detectBeatsFromBuffer(linkedAudioBuffer)
              const mapped = mapSourceBeatsToTimeline(linkedAudioClip, detected.timesSec)
              if (mapped.length === 0) {
                setBeatMessage(
                  detected.timesSec.length === 0
                    ? '未检测到明显节拍点（本地基础算法；可手动在播放头添加）'
                    : '检测到的节拍点不在当前片段可见源范围内',
                )
                return
              }
              const result = useProjectStore.getState().addBeatMarkers(mapped)
              setBeatMessage(
                result.added > 0
                  ? `已检测并添加 ${result.added} 个节拍点（本地基础算法${
                      detected.estimatedBpm ? `，估算约 ${detected.estimatedBpm} BPM` : ''
                    }）`
                  : '检测到的节拍点已存在',
              )
            }}
          >
            本地检测节拍点
          </button>
          <button
            type="button"
            data-video-beat-clear
            disabled={beatMarkers.length === 0}
            title={beatMarkers.length === 0 ? '尚未添加节拍点' : '清空全部节拍点（可撤销）'}
            onClick={() => {
              useProjectStore.getState().clearBeatMarkers()
              setBeatMessage('已清空节拍点')
            }}
          >
            清空节拍点
          </button>
        </div>
        <div className="video-keyframe-list" data-video-beat-list>
          {beatMarkers.length === 0 ? (
            <div className="pref-hint">暂无节拍点；播放头定位后点击“＋ 播放头节拍点”。</div>
          ) : (
            beatMarkers.map((timeSec) => (
              <div className="video-keyframe-row" data-video-beat-item key={timeSec}>
                <span>{timeSec.toFixed(2)}s</span>
                <button
                  type="button"
                  data-video-beat-delete
                  title={`删除 ${timeSec.toFixed(2)}s 节拍点`}
                  onClick={() => {
                    useProjectStore.getState().removeBeatMarker(timeSec)
                    setBeatMessage(`已删除 ${timeSec.toFixed(2)}s 节拍点`)
                  }}
                >
                  ×
                </button>
              </div>
            ))
          )}
        </div>
        {beatMessage ? (
          <div className="pref-hint" data-video-beat-message role="status">
            {beatMessage}
          </div>
        ) : null}
      </fieldset>
    </>
  )
}
