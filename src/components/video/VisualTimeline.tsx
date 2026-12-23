import {
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useProjectStore } from '../../state/projectStore'
import { useVisualAudioExtractionStore } from '../../state/visualAudioExtractionStore'
import type { VisualClip, VisualTrack } from '../../video/model'
import { getVisualAudioExtractability } from '../../video/audioExtractEligibility'
import { sequenceEndSec } from '../../video/exportPlan'
import {
  buildSnapCandidates,
  clipFrameSpan,
  frameOf,
  snapVisualTime,
} from '../../video/timebase'
import {
  addSubtitleClip,
  addAdjustmentClip,
  addVisualTrack,
  deleteVisualClips,
  duplicateVisualClips,
  mergeTextClips,
  moveVisualClip,
  moveVisualTrack,
  pasteVisualClips,
  removeVisualTrack,
  renameVisualTrack,
  setVisualTrackHidden,
  setVisualTrackLocked,
  splitVisualClip,
  trimVisualClipEnd,
  trimVisualClipStart,
  type VisualEditResult,
} from '../../video/timelineOps'
import { addMediaToVisualTimeline } from '../../video/workspaceActions'

const DEFAULT_TIMELINE_PX = 80
const ZOOM_LEVELS = [32, 48, 64, 80, 100, 128, 160, 220] as const
const RULER_HEIGHT = 26

type DragMode = 'move' | 'trim-start' | 'trim-end'

interface DragState {
  mode: DragMode
  clipId: string
  startX: number
  origStartFrame: number
  origEndFrame: number
  targetTrackId: string
  laneEl: HTMLElement | null
  pointerId: number
}

export function VisualTimeline() {
  const project = useProjectStore((s) => s.project)
  const visualSelection = useProjectStore((s) => s.visualSelection)
  const mediaRuntime = useProjectStore((s) => s.visualMediaRuntime)
  const currentTime = useProjectStore((s) => s.currentTime)
  const [message, setMessage] = useState<string | null>(null)
  const [renamingTrackId, setRenamingTrackId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [pxPerSec, setPxPerSec] = useState<number>(DEFAULT_TIMELINE_PX)
  const [snapEnabled, setSnapEnabled] = useState(true)
  const [snapLineSec, setSnapLineSec] = useState<number | null>(null)
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; clipId: string } | null>(
    null,
  )
  const dragRef = useRef<DragState | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (event: WheelEvent) => {
      if (event.shiftKey) {
        event.preventDefault()
        el.scrollLeft += event.deltaY
      } else if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        event.preventDefault()
        el.scrollLeft += event.deltaX
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  useEffect(() => {
    const onToggleSnap = () => setSnapEnabled((value) => !value)
    window.addEventListener('mondo:toggleVideoTimelineSnap', onToggleSnap)
    return () => window.removeEventListener('mondo:toggleVideoTimelineSnap', onToggleSnap)
  }, [])
  const fps = project.canvas.frameRate > 0 ? project.canvas.frameRate : 30
  const durationSec = Math.max(sequenceEndSec(project), 0.1)
  const timelineWidth = Math.max(640, Math.ceil(durationSec * pxPerSec) + 120)
  const selectedIds = visualSelection.clipIds

  const report = (result: VisualEditResult): VisualEditResult => {
    if (!result.changed) {
      if (result.warning) setMessage(result.warning)
      return result
    }
    setMessage(result.warning ?? null)
    if (result.linkedAudioSplit && result.linkedAudioSynced) {
      setMessage('视频片段已分割；关联提取音频已同步拆分')
    } else if (result.linkedAudioSplit) {
      setMessage('视频片段已分割；关联的提取音频片段需在音频工作区手动处理')
    }
    return result
  }

  const run = (
    operation: Parameters<ReturnType<typeof useProjectStore.getState>['runVisualTimelineOp']>[0],
  ): VisualEditResult => report(useProjectStore.getState().runVisualTimelineOp(operation))

  const flashSnapLine = (lineSec: number | null) => {
    if (lineSec === null) return
    setSnapLineSec(lineSec)
    window.setTimeout(() => {
      setSnapLineSec((current) => (current === lineSec ? null : current))
    }, 700)
  }

  const snapFrameWithEdges = (
    rawFrame: number,
    excludeClipId?: string,
  ): { frame: number; lineSec: number | null } => {
    const safeRaw = Math.max(0, Math.round(rawFrame))
    if (!snapEnabled) return { frame: safeRaw, lineSec: null }
    const state = useProjectStore.getState()
    const clipEdges: number[] = []
    for (const clip of state.project.visualClips) {
      if (clip.id === excludeClipId) continue
      const span = clipFrameSpan(clip, fps)
      clipEdges.push(span.startFrame / fps, span.endFrame / fps)
    }
    const audioEdges: number[] = []
    for (const clip of state.project.clips) {
      audioEdges.push(clip.startTime, clip.startTime + clip.duration)
    }
    const markers = (state.project.beatMarkers ?? []).map((timeSec, index) => ({
      id: `beat-${index}`,
      timeSec,
      label: `节拍点 ${index + 1}`,
    }))
    const candidates = buildSnapCandidates({
      clipEdges,
      audioEdges,
      playheadSec: state.currentTime,
      includeZero: true,
      markers,
    })
    const result = snapVisualTime(safeRaw / fps, candidates, {
      fps,
      pxPerSec,
      thresholdPx: 8,
      clipEdges: true,
      audioEdges: true,
      midiEdges: false,
      playhead: true,
      markers: true,
      zero: true,
    })
    return { frame: result.frame, lineSec: result.snapped ? result.lineSec : null }
  }

  const zoomStep = (direction: -1 | 1) => {
    setPxPerSec((current) => {
      let currentIndex = ZOOM_LEVELS.findIndex((level) => level >= current)
      if (currentIndex < 0) currentIndex = ZOOM_LEVELS.length - 1
      const nextIndex = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, currentIndex + direction))
      return ZOOM_LEVELS[nextIndex]!
    })
  }

  const selectClip = (clipId: string, mode: 'replace' | 'add' | 'toggle' = 'replace') => {
    useProjectStore.getState().selectVisualClip(clipId, mode)
  }

  const seekFromEvent = (event: ReactPointerEvent<HTMLDivElement>, element: HTMLElement) => {
    if (event.button !== 0) return
    const rect = element.getBoundingClientRect()
    const time = Math.max(0, Math.min(durationSec, (event.clientX - rect.left) / pxPerSec))
    useProjectStore.getState().setCurrentTime(time)
  }

  const beginDrag = (
    event: ReactPointerEvent<HTMLElement>,
    clip: VisualClip,
    mode: DragMode,
  ) => {
    if (event.button !== 0) return
    event.stopPropagation()
    event.preventDefault()
    const target = event.currentTarget
    target.setPointerCapture?.(event.pointerId)
    const span = clipFrameSpan(clip, fps)
    selectClip(clip.id, event.shiftKey ? 'toggle' : 'replace')
    dragRef.current = {
      mode,
      clipId: clip.id,
      startX: event.clientX,
      origStartFrame: span.startFrame,
      origEndFrame: span.endFrame,
      targetTrackId: clip.trackId,
      laneEl: target.closest('[data-video-lane]') as HTMLElement | null,
      pointerId: event.pointerId,
    }
  }

  const updateDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current
    if (!drag || drag.mode !== 'move') return
    const el = document.elementFromPoint(event.clientX, event.clientY)
    const lane = el?.closest('[data-video-lane]') as HTMLElement | null
    const trackId = lane?.getAttribute('data-track-id')
    if (trackId) drag.targetTrackId = trackId
  }

  const endDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    event.stopPropagation()
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    } catch {
      // 释放指针捕获失败不影响后续提交
    }
    if (drag.mode === 'move') {
      const deltaFrames = Math.round(((event.clientX - drag.startX) / pxPerSec) * fps)
      const clip = useProjectStore
        .getState()
        .project.visualClips.find((item) => item.id === drag.clipId)
      if (!clip) return
      if (deltaFrames === 0 && drag.targetTrackId === clip.trackId) return
      const snapped = snapFrameWithEdges(drag.origStartFrame + deltaFrames, drag.clipId)
      flashSnapLine(snapped.lineSec)
      run((timeline) =>
        moveVisualClip(timeline, {
          clipId: drag.clipId,
          startFrame: Math.max(0, snapped.frame),
          targetTrackId: drag.targetTrackId,
        }),
      )
      return
    }
    const laneEl = drag.laneEl
    if (!laneEl) return
    const rect = laneEl.getBoundingClientRect()
    const rawFrame = Math.round(((event.clientX - rect.left) / pxPerSec) * fps)
    const snapped = snapFrameWithEdges(Math.max(0, rawFrame), drag.clipId)
    flashSnapLine(snapped.lineSec)
    if (drag.mode === 'trim-start') {
      run((timeline) => trimVisualClipStart(timeline, drag.clipId, snapped.frame))
    } else {
      run((timeline) => trimVisualClipEnd(timeline, drag.clipId, snapped.frame))
    }
  }

  const handleLaneDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    const types = Array.from(event.dataTransfer?.types ?? [])
    if (!types.includes('application/x-mondo-visual-media')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
  }

  const handleLaneDrop = async (event: ReactDragEvent<HTMLDivElement>, trackId: string) => {
    const raw = event.dataTransfer?.getData('application/x-mondo-visual-media')
    if (!raw) return
    event.preventDefault()
    event.stopPropagation()
    try {
      const data = JSON.parse(raw) as { mediaId?: unknown }
      const mediaId = typeof data.mediaId === 'string' ? data.mediaId : ''
      if (!mediaId) return
      const rect = event.currentTarget.getBoundingClientRect()
      const timeSec = Math.max(0, (event.clientX - rect.left) / pxPerSec)
      const result = await addMediaToVisualTimeline(mediaId, { atTimeSec: timeSec, trackId })
      if (!result.ok) setMessage(result.error ?? '拖入媒体失败')
      else if (result.warning) setMessage(result.warning)
      else setMessage(null)
    } catch {
      setMessage('拖入数据无效')
    }
  }

  const cancelDrag = () => {
    const drag = dragRef.current
    dragRef.current = null
    if (!drag?.laneEl) return
  }

  const selectedClips = project.visualClips.filter((clip) => selectedIds.includes(clip.id))
  const primary = selectedClips[0]
  const contextClip = contextMenu
    ? project.visualClips.find((clip) => clip.id === contextMenu.clipId) ?? null
    : null
  const contextExtractability = contextClip
    ? getVisualAudioExtractability(project, contextClip)
    : null

  const splitSelectedAtPlayhead = () => {
    if (!primary) {
      setMessage('请先选择一个视频/图片片段')
      return
    }
    const span = clipFrameSpan(primary, fps)
    const atFrame = frameOf(currentTime, fps)
    if (atFrame <= span.startFrame || atFrame >= span.endFrame) {
      setMessage('播放头不在所选片段内部，无法分割')
      return
    }
    run((timeline) => splitVisualClip(timeline, primary.id, atFrame))
  }

  const deleteSelected = (mode: 'delete' | 'ripple') => {
    if (selectedIds.length === 0) {
      setMessage('请先选择片段')
      return
    }
    run((timeline) => deleteVisualClips(timeline, selectedIds, mode))
  }

  const duplicateSelected = () => {
    if (selectedIds.length === 0) {
      setMessage('请先选择片段')
      return
    }
    run((timeline) => duplicateVisualClips(timeline, selectedIds))
  }

  const copySelected = () => {
    const copied = useProjectStore.getState().copyVisualSelection()
    setMessage(copied.length > 0 ? `已复制 ${copied.length} 个片段` : '请先选择片段')
  }

  const pasteAtPlayhead = () => {
    const clipboard = useProjectStore.getState().visualClipboard
    if (!clipboard) {
      setMessage('剪贴板没有片段')
      return
    }
    run((timeline) =>
      pasteVisualClips(timeline, clipboard, { atFrame: frameOf(currentTime, fps) }),
    )
  }

  const addTextAtPlayhead = () => {
    const store = useProjectStore.getState()
    const result = store.runVisualTimelineOp(
      (timeline) =>
        addSubtitleClip(timeline, {
          startFrame: frameOf(currentTime, fps),
        }),
      { selectCreated: true },
    )
    report(result)
  }

  const startRename = (track: VisualTrack) => {
    setRenamingTrackId(track.id)
    setRenameValue(track.name)
  }

  const commitRename = (trackId: string) => {
    const name = renameValue.trim()
    setRenamingTrackId(null)
    if (!name) return
    run((timeline) => renameVisualTrack(timeline, trackId, name))
  }

  const renderClip = (clip: VisualClip, track: VisualTrack) => {
    const span = clipFrameSpan(clip, fps)
    const left = span.startFrame / fps * pxPerSec
    const width = Math.max(12, span.durationFrames / fps * pxPerSec)
    const selected = selectedIds.includes(clip.id)
    const thumb = clip.kind === 'text' || clip.kind === 'adjustment' || clip.kind === 'compound' ? undefined : mediaRuntime[clip.mediaId]?.thumbnailUrl
    const clipLabel =
      clip.kind === 'text'
        ? clip.text?.content.replace(/\s+/g, ' ').trim().slice(0, 32) || clip.name
        : clip.kind === 'adjustment'
          ? `调整层 · ${clip.name}`
          : clip.kind === 'compound'
            ? `复合 · ${clip.name}`
            : clip.name
    const pointerProps = (mode: DragMode) => ({
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => beginDrag(event, clip, mode),
      onPointerMove: updateDrag,
      onPointerUp: endDrag,
      onPointerCancel: cancelDrag,
    })
    const openContextMenu = (event: ReactMouseEvent) => {
      event.preventDefault()
      event.stopPropagation()
      useProjectStore.getState().selectVisualClip(clip.id)
      setContextMenu({ x: event.clientX, y: event.clientY, clipId: clip.id })
    }
    return (
      <div
        key={clip.id}
        className={`video-clip${selected ? ' selected' : ''}${track.locked ? ' locked' : ''}`}
        data-video-clip
        data-clip-id={clip.id}
        data-clip-kind={clip.kind}
        onContextMenu={openContextMenu}
        title={`${clipLabel} · ${(span.startFrame / fps).toFixed(2)}s - ${(span.endFrame / fps).toFixed(2)}s${clip.locked ? '（已锁定）' : ''}`}
        style={{
          left: `${left}px`,
          width: `${width}px`,
          ...(thumb ? { backgroundImage: `url("${thumb}")` } : {}),
          ...(clip.color ? { borderColor: clip.color } : {}),
        }}
        {...pointerProps('move')}
      >
        <div
          className="video-clip-handle left"
          data-video-trim="start"
          data-trim-clip-id={clip.id}
          title={`裁剪 ${clip.name} 起点`}
          aria-label={`裁剪 ${clip.name} 起点`}
          {...pointerProps('trim-start')}
        />
        <span className="video-clip-label">{clipLabel}</span>
        <div
          className="video-clip-handle right"
          data-video-trim="end"
          data-trim-clip-id={clip.id}
          title={`裁剪 ${clip.name} 终点`}
          aria-label={`裁剪 ${clip.name} 终点`}
          {...pointerProps('trim-end')}
        />
      </div>
    )
  }

  const rulerStep = durationSec > 60 ? Math.ceil(durationSec / 60) : 1
  const rulerTicks: number[] = []
  for (let t = 0; t <= durationSec + 1e-6 && rulerTicks.length < 240; t += rulerStep) {
    rulerTicks.push(t)
  }

  return (
    <section
      className="video-timeline"
      data-video-timeline
      onPointerDown={() => {
        if (contextMenu) setContextMenu(null)
      }}
    >
      <div className="video-timeline-toolbar" data-video-timeline-toolbar>
        <strong>视觉时间线</strong>
        <button
          type="button"
          data-video-add-track
          title="新增一条视频轨（追加在底部）"
          onClick={() => run((timeline) => addVisualTrack(timeline))}
        >
          + 视频轨
        </button>
        <button
          type="button"
          data-video-add-subtitle-track
          title="新增一条字幕轨（顶部图层，仅放文本/字幕片段）"
          onClick={() =>
            run((timeline) => addVisualTrack(timeline, { kind: 'subtitle', index: 0 }))
          }
        >
          + 字幕轨
        </button>
        <button
          type="button"
          data-video-add-text
          title="在播放头处添加文本/字幕片段（自动创建字幕轨；可撤销）"
          onClick={addTextAtPlayhead}
        >
          + 文本
        </button>
        <button
          type="button"
          data-video-add-adjustment
          title="在播放头处添加调整层（对下方画面应用当前片段完整调色；可撤销）"
          onClick={() => {
            const result = useProjectStore.getState().runVisualTimelineOp(
              (timeline) => addAdjustmentClip(timeline, { startFrame: frameOf(currentTime, fps) }),
              { selectCreated: true },
            )
            report(result)
          }}
        >
          + 调整层
        </button>
        <button
          type="button"
          data-video-create-compound
          title="将选中视觉片段打包为复合片段/预合成（保留内部片段与效果；可撤销）"
          onClick={() => {
            const result = useProjectStore.getState().createCompoundFromSelection()
            if (!result.ok) setMessage(result.error ?? '创建复合片段失败')
            else setMessage('已创建复合片段；可在检查器进入内部编辑')
          }}
        >
          打包复合片段
        </button>
        <button
          type="button"
          data-video-split
          title="在播放头处分割选中片段"
          onClick={splitSelectedAtPlayhead}
        >
          分割
        </button>
        <button
          type="button"
          data-video-delete
          title="删除选中片段（保留空位）"
          onClick={() => deleteSelected('delete')}
        >
          删除
        </button>
        <button
          type="button"
          data-video-ripple-delete
          title="波纹删除选中片段（同轨后续片段左移）"
          onClick={() => deleteSelected('ripple')}
        >
          波纹删除
        </button>
        <button
          type="button"
          data-video-copy
          title="复制选中片段"
          onClick={copySelected}
        >
          复制
        </button>
        <button
          type="button"
          data-video-paste
          title="将剪贴板片段粘贴到播放头位置"
          onClick={pasteAtPlayhead}
        >
          粘贴
        </button>
        <button
          type="button"
          data-video-duplicate
          title="复制选中片段到其后"
          onClick={duplicateSelected}
        >
          重复
        </button>
        <button
          type="button"
          data-video-merge-subtitles
          title="合并选中的同轨文本/字幕片段（保留首段样式，文本按时间拼接）"
          onClick={() => {
            const selected = useProjectStore.getState().visualSelection.clipIds
            run((timeline) => mergeTextClips(timeline, selected))
          }}
        >
          合并字幕
        </button>
        <button
          type="button"
          data-video-zoom-out
          title="缩小时间线"
          disabled={pxPerSec <= ZOOM_LEVELS[0]}
          onClick={() => zoomStep(-1)}
        >
          −
        </button>
        <span className="video-timeline-zoom" data-video-zoom-label>
          {Math.round((pxPerSec / DEFAULT_TIMELINE_PX) * 100)}%
        </span>
        <button
          type="button"
          data-video-zoom-in
          title="放大时间线"
          disabled={pxPerSec >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
          onClick={() => zoomStep(1)}
        >
          +
        </button>
        <button
          type="button"
          data-video-snap-toggle
          className={snapEnabled ? 'active' : ''}
          title="拖动/裁剪时吸附到片段边缘、音频边缘与播放头"
          aria-pressed={snapEnabled}
          onClick={() => setSnapEnabled((value) => !value)}
        >
          吸附
        </button>
        <span className="video-timeline-message" data-video-timeline-message role="status">
          {message ?? ''}
        </span>
      </div>

      <div className="video-timeline-scroll" ref={scrollRef}>
        <div
          className="video-timeline-content"
          style={{ width: `${timelineWidth}px` }}
          data-video-timeline-content
        >
          <div className="video-timeline-ruler-row">
            <div className="video-track-head muted">时间</div>
            <div
              className="video-timeline-ruler"
              style={{ width: `${timelineWidth}px`, height: `${RULER_HEIGHT}px` }}
              data-video-ruler
              onPointerDown={(event) => seekFromEvent(event, event.currentTarget)}
            >
              {rulerTicks.map((tick) => (
                <div
                  key={tick}
                  className="video-ruler-tick"
                  style={{ left: `${tick * pxPerSec}px` }}
                >
                  <span>{tick.toFixed(0)}s</span>
                </div>
              ))}
            </div>
          </div>

          {project.visualTracks.length === 0 ? (
            <div className="video-timeline-empty" data-video-timeline-empty>
              还没有视频轨。点击“+ 视频轨”或从左侧媒体库加入视频/图片。
            </div>
          ) : null}

          {project.visualTracks.map((track, trackIndex) => (
            <div
              className="video-track-row"
              key={track.id}
              data-video-track-row
              data-track-id={track.id}
              data-track-kind={track.kind}
            >
              <div className="video-track-head" data-video-track-head>
                <span className="video-track-kind">
                  {track.kind === 'subtitle' ? '字幕' : '视频'}
                </span>
                {renamingTrackId === track.id ? (
                  <input
                    className="video-track-rename-input"
                    data-video-track-rename-input
                    autoFocus
                    value={renameValue}
                    onChange={(event) => setRenameValue(event.target.value)}
                    onBlur={() => commitRename(track.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') commitRename(track.id)
                      if (event.key === 'Escape') setRenamingTrackId(null)
                    }}
                  />
                ) : (
                  <span className="video-track-name" title={track.name}>
                    {track.name}
                  </span>
                )}
                <div className="video-track-actions">
                  <button
                    type="button"
                    data-video-track-hide
                    title={track.hidden ? `显示 ${track.name}` : `隐藏 ${track.name}`}
                    aria-label={track.hidden ? `显示 ${track.name}` : `隐藏 ${track.name}`}
                    onClick={() =>
                      run((timeline) =>
                        setVisualTrackHidden(timeline, track.id, !track.hidden),
                      )
                    }
                  >
                    {track.hidden ? '隐' : '显'}
                  </button>
                  <button
                    type="button"
                    data-video-track-lock
                    title={track.locked ? `解锁 ${track.name}` : `锁定 ${track.name}`}
                    aria-label={track.locked ? `解锁 ${track.name}` : `锁定 ${track.name}`}
                    onClick={() =>
                      run((timeline) =>
                        setVisualTrackLocked(timeline, track.id, !track.locked),
                      )
                    }
                  >
                    {track.locked ? '锁' : '开'}
                  </button>
                  <button
                    type="button"
                    data-video-track-rename
                    title={`重命名轨道 ${track.name}`}
                    onClick={() => startRename(track)}
                  >
                    ✎
                  </button>
                  <button
                    type="button"
                    data-video-track-up
                    title={`上移轨道 ${track.name}`}
                    disabled={trackIndex === 0}
                    onClick={() => run((timeline) => moveVisualTrack(timeline, track.id, trackIndex - 1))}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    data-video-track-down
                    title={`下移轨道 ${track.name}`}
                    disabled={trackIndex === project.visualTracks.length - 1}
                    onClick={() => run((timeline) => moveVisualTrack(timeline, track.id, trackIndex + 1))}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    data-video-track-delete
                    title={`删除轨道 ${track.name} 及其片段`}
                    onClick={() => run((timeline) => removeVisualTrack(timeline, track.id))}
                  >
                    ×
                  </button>
                </div>
              </div>
              <div
                className={`video-track-lane${track.hidden ? ' hidden' : ''}`}
                data-video-lane
                data-track-id={track.id}
                style={{ width: `${timelineWidth}px` }}
                onPointerDown={(event) => seekFromEvent(event, event.currentTarget)}
                onDragOver={handleLaneDragOver}
                onDrop={(event) => void handleLaneDrop(event, track.id)}
              >
                {project.visualClips
                  .filter((clip) => clip.trackId === track.id)
                  .map((clip) => renderClip(clip, track))}
              </div>
            </div>
          ))}

          {project.tracks.map((track) => (
            <div className="video-track-row audio-ref" key={`audio-${track.id}`}>
              <div className="video-track-head muted" title={`${track.name}（音频/MIDI 参考轨，编辑请到音频工作区）`}>
                <span className="video-track-name">{track.name}</span>
                <span className="video-track-kind">{track.kind === 'midi' ? 'MIDI' : '音频'}</span>
              </div>
              <div
                className="video-track-lane audio-lane"
                style={{ width: `${timelineWidth}px` }}
                data-audio-reference-lane={track.id}
                onPointerDown={(event) => seekFromEvent(event, event.currentTarget)}
              >
                {project.clips
                  .filter((clip) => clip.trackId === track.id)
                  .map((clip) => (
                    <div
                      key={clip.id}
                      className="video-audio-ref-clip"
                      style={{
                        left: `${clip.startTime * pxPerSec}px`,
                        width: `${Math.max(6, clip.duration * pxPerSec)}px`,
                      }}
                      title={`${clip.name}（音频/MIDI 参考）`}
                    >
                      {clip.name}
                    </div>
                  ))}
              </div>
            </div>
          ))}

          {(project.beatMarkers ?? []).map((timeSec, index) => (
            <div
              key={`beat-line-${index}-${timeSec}`}
              className="video-beat-marker-line"
              data-video-beat-marker-line
              style={{ left: `${timeSec * pxPerSec}px` }}
              title={`节拍点 ${timeSec.toFixed(2)}s`}
            />
          ))}
          <div
            className="video-playhead"
            data-video-playhead
            style={{ left: `${currentTime * pxPerSec}px` }}
          />
          {snapLineSec !== null ? (
            <div
              className="video-snap-line"
              data-video-snap-line
              style={{ left: `${snapLineSec * pxPerSec}px` }}
            />
          ) : null}
        </div>
      </div>
      {contextMenu ? (
        <div
          className="video-context-menu"
          data-video-context-menu
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            data-video-context-action="split"
            onClick={() => {
              setContextMenu(null)
              splitSelectedAtPlayhead()
            }}
          >
            在播放头分割
          </button>
          <button
            type="button"
            data-video-context-action="copy"
            onClick={() => {
              setContextMenu(null)
              copySelected()
            }}
          >
            复制
          </button>
          <button
            type="button"
            data-video-context-action="duplicate"
            onClick={() => {
              setContextMenu(null)
              duplicateSelected()
            }}
          >
            重复
          </button>
          {contextClip?.kind === 'video' ? (
            <button
              type="button"
              data-video-context-action="extract-audio"
              disabled={!contextExtractability?.ok}
              title={
                contextExtractability?.ok
                  ? '提取内嵌音频到独立音频轨（默认静音原视频）'
                  : contextExtractability?.reason ?? '当前视频无法提取音频'
              }
              onClick={() => {
                if (!contextClip || !contextExtractability?.ok) return
                setContextMenu(null)
                useProjectStore.getState().selectVisualClip(contextClip.id)
                void useVisualAudioExtractionStore.getState().start(contextClip.id)
              }}
            >
              提取音频
            </button>
          ) : null}
          <button
            type="button"
            data-video-context-action="delete"
            onClick={() => {
              setContextMenu(null)
              deleteSelected('delete')
            }}
          >
            删除
          </button>
          <button
            type="button"
            data-video-context-action="ripple-delete"
            onClick={() => {
              setContextMenu(null)
              deleteSelected('ripple')
            }}
          >
            波纹删除
          </button>
        </div>
      ) : null}
    </section>
  )
}
