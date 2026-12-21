// Track Lane —— 渲染每个 track 上的 clip blocks
// L6 新增：多选 (Ctrl/Shift+Click) / locked / group 边框

import {
  memo,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
} from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useProjectStore } from '../state/projectStore'
import { AudioClip, MidiClip, isAudioClip } from '../audio/Clip'
import { MidiClipPreview } from './waveform/MidiClipPreview'
import { snapTime } from '../state/snap'
import { TRACK_HEIGHT_PX } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import {
  useRecordingPreviewStore,
  type RecordingPreviewState,
} from '../state/recordingPreviewStore'
import { arrangeScrollStore } from '../views/arrangeScrollStore'

interface Props {
  trackId: string
  laneTop: number
}

const OVERSCAN_X_PX = 120
const OVERSCAN_Y_PX = 40

export const TrackLane = memo(function TrackLane({ trackId, laneTop }: Props) {
  const track = useProjectStore((s) => s.project.tracks.find((t) => t.id === trackId))
  const clips = useProjectStore(
    useShallow((s) => s.project.clips.filter((c) => c.trackId === trackId)),
  )
  const trackHeight = useProjectStore((s) => s.ui.trackHeight)
  const recordingPreview = useRecordingPreviewStore(
    (s) => s.previews[trackId] ?? null,
  )
  const laneHeight = TRACK_HEIGHT_PX[trackHeight]

  // R0-AD / BUG-020：通过可见性签名订阅滚动/缩放外部 store。
  // 签名只包含“每个片段是否可见 + 当前缩放（仅当有可见片段时）”，
  // 滚动/缩放的中间帧若可见集合未变则不重渲染整条 TrackLane。
  const getVisibilityKey = (): string => {
    const snapshot = arrangeScrollStore.getSnapshot()
    const ready = snapshot.width > 0 && snapshot.height > 0
    const laneVisible =
      !ready ||
      (laneTop + laneHeight > snapshot.top - OVERSCAN_Y_PX &&
        laneTop < snapshot.top + snapshot.height + OVERSCAN_Y_PX)
    if (!ready) {
      return clips.length > 0 ? `${'1'.repeat(clips.length)}@${snapshot.pxPerSecond}` : ''
    }
    if (!laneVisible) return '0'.repeat(clips.length)
    const px = Math.max(1, snapshot.pxPerSecond)
    const viewStart = (snapshot.left - OVERSCAN_X_PX) / px
    const viewEnd = (snapshot.left + snapshot.width + OVERSCAN_X_PX) / px
    let bits = ''
    let anyVisible = false
    for (const clip of clips) {
      const visible =
        clip.startTime + clip.duration >= viewStart && clip.startTime <= viewEnd
      bits += visible ? '1' : '0'
      if (visible) anyVisible = true
    }
    return anyVisible ? `${bits}@${snapshot.pxPerSecond}` : bits
  }
  const visibilityKey = useSyncExternalStore(
    arrangeScrollStore.subscribe,
    getVisibilityKey,
    getVisibilityKey,
  )
  const flags = visibilityKey.split('@')[0] ?? ''
  const pxPerSecond = arrangeScrollStore.getSnapshot().pxPerSecond
  const hiddenElementCache = useRef(
    new Map<
      string,
      { clip: AudioClip | MidiClip; color: string; element: ReactElement }
    >(),
  )

  if (!track) return null

  // R0-AB / BUG-020：视口窗口化。离屏片段保留 DOM（测试可审计 192 个片段）但 display:none，
  // 不再参与 Chromium 对 192 个 calc 片段的布局/绘制；仅渲染可视区 + 120px/40px 过扫描。
  return (
    <div
      className={`lane lane--${trackHeight.toLowerCase()} ${recordingPreview ? 'recording-lane' : ''}`}
      style={{ height: laneHeight }}
    >
      {clips.map((clip, index) => {
        const hidden = flags[index] !== '1'
        if (hidden) {
          // R0-AD：隐藏片段复用同一 React 元素引用，缩放/滚动帧中 React 直接跳过其 diff。
          const cached = hiddenElementCache.current.get(clip.id)
          if (cached && cached.clip === clip && cached.color === track.color) {
            return cached.element
          }
          const element = isAudioClip(clip) ? (
            <ClipBlock
              key={clip.id}
              clip={clip}
              trackColor={track.color}
              hidden
              pxPerSecond={undefined}
            />
          ) : (
            <MidiClipBlock
              key={clip.id}
              clip={clip}
              trackColor={track.color}
              hidden
              pxPerSecond={undefined}
            />
          )
          hiddenElementCache.current.set(clip.id, { clip, color: track.color, element })
          return element
        }
        return isAudioClip(clip) ? (
          <ClipBlock
            key={clip.id}
            clip={clip}
            trackColor={track.color}
            hidden={false}
            pxPerSecond={pxPerSecond}
          />
        ) : (
          <MidiClipBlock
            key={clip.id}
            clip={clip}
            trackColor={track.color}
            hidden={false}
            pxPerSecond={pxPerSecond}
          />
        )
      })}
      {recordingPreview && <RecordingPreviewBlock preview={recordingPreview} />}
    </div>
  )
})

function RecordingPreviewBlock({
  preview,
}: {
  preview: RecordingPreviewState
}) {
  const pxPerSecond = useProjectStore((s) => s.pxPerSecond)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const width = Math.max(2, preview.elapsedSec * pxPerSecond)
  const peaks = preview.peaks

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const cssWidth = Math.max(2, width)
    const cssHeight = canvas.parentElement?.clientHeight ?? 52
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.max(2, Math.round(cssWidth * dpr))
    canvas.height = Math.max(1, Math.round(cssHeight * dpr))
    canvas.style.width = `${cssWidth}px`
    canvas.style.height = `${cssHeight}px`
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssWidth, cssHeight)
    if (peaks.length === 0) return
    const mid = cssHeight / 2
    const amp = (cssHeight / 2) * 0.9
    const slot = cssWidth / peaks.length
    const barWidth = Math.max(1, Math.min(3, slot))
    ctx.fillStyle = '#ffe4e8'
    ctx.globalAlpha = 0.95
    for (let i = 0; i < peaks.length; i++) {
      const level = Math.min(1, Math.pow(Math.max(0, peaks[i]!), 0.6))
      const h = Math.max(1, level * amp * 2)
      ctx.fillRect(i * slot, mid - h / 2, barWidth, h)
    }
    ctx.globalAlpha = 1
  }, [peaks, width])

  return (
    <div
      className="clip-block recording-clip-preview"
      data-recording-preview
      data-recording-blocks={preview.blockSeq}
      style={{
        left: preview.startTime * pxPerSecond,
        width,
      }}
      title="正在录音（每 250ms 录音块更新波形与滚动，停止后写入片段）"
    >
      <canvas ref={canvasRef} />
      <div className="label recording-label">● 录音中 {preview.elapsedSec.toFixed(1)}s</div>
    </div>
  )
}

interface ClipBlockProps {
  clip: AudioClip
  trackColor: string
  hidden: boolean
  pxPerSecond?: number
}

type DragMode = null | 'move' | 'resize-left' | 'resize-right'

const ClipBlock = memo(function ClipBlock({
  clip,
  trackColor,
  hidden,
  pxPerSecond,
}: ClipBlockProps) {
  const px = pxPerSecond ?? 100
  // 合并 selector：192 个片段若各挂 8 个 store 订阅，缩放触发每个订阅的 getSnapshot 检查成本明显；
  // 用 useShallow 合并为 1 个订阅，且只在选中/分组等真正变化时重渲染。
  const {
    currentClipId,
    selected,
    selection,
    selectClip,
    selectClips,
    moveClip,
    resizeClipLeft,
    resizeClipRight,
    setClipFade,
    tracks,
    groupColor,
  } = useProjectStore(
    useShallow((s) => ({
      currentClipId: s.currentClipId,
      selected: s.currentClipId === clip.id || s.selectedClipIds.includes(clip.id),
      selection: s.selection,
      selectClip: s.selectClip,
      selectClips: s.selectClips,
      moveClip: s.moveClip,
      resizeClipLeft: s.resizeClipLeft,
      resizeClipRight: s.resizeClipRight,
      setClipFade: s.setClipFade,
      tracks: s.project.tracks,
      groupColor: (s.project.groups ?? []).find((g) => g.clipIds.includes(clip.id))?.color,
    })),
  )
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const buffer = clip.buffer
  const fadeDrag = useRef<{ edge: 'in' | 'out'; startX: number; initial: number } | null>(null)

  const dragState = useRef<{
    mode: DragMode
    startX: number
    startY: number
    initialStartTime: number
    initialDuration: number
    initialOffset: number
  } | null>(null)
  const lastMoveTs = useRef(0)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !buffer) return
    let timer: number | null = null
    const draw = () => {
      if (canvas.clientWidth < 2 || canvas.clientHeight < 1) return
      const dpr = window.devicePixelRatio || 1
      const cssWidth = canvas.clientWidth
      const cssHeight = canvas.clientHeight
      canvas.width = Math.max(2, Math.round(cssWidth * dpr))
      canvas.height = Math.max(1, Math.round(cssHeight * dpr))

      const ctx = canvas.getContext('2d')!
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, cssWidth, cssHeight)

      const channelData = buffer.getChannelData(0)
      const startSample = Math.floor(clip.offset * buffer.sampleRate)
      const endSample = Math.min(
        channelData.length,
        Math.floor((clip.offset + clip.duration) * buffer.sampleRate),
      )
      const visibleSamples = endSample - startSample
      if (visibleSamples <= 0) return
      const samplesPerPixel = Math.max(1, Math.floor(visibleSamples / cssWidth))
      const mid = cssHeight / 2
      const amp = (cssHeight / 2) * 0.9 * Math.min(1, clip.gain)

      ctx.fillStyle = trackColor
      ctx.globalAlpha = 0.85
      for (let x = 0; x < cssWidth; x++) {
        const s = startSample + x * samplesPerPixel
        const e = Math.min(endSample, s + samplesPerPixel)
        let min = 1
        let max = -1
        for (let i = s; i < e; i++) {
          const v = channelData[i]!
          if (v < min) min = v
          if (v > max) max = v
        }
        if (min > max) {
          min = 0
          max = 0
        }
        const y1 = mid - max * amp
        const y2 = mid - min * amp
        ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1))
      }
      ctx.globalAlpha = 1
    }
    // 连续缩放/调整轨道高度时 ResizeObserver 持续触发：只重置延迟，稳定后再重绘位图；
    // 期间 canvas CSS 100% 直接拉伸旧位图，保持跟手。
    const schedule = () => {
      if (canvas.clientWidth < 2 || canvas.clientHeight < 1) return
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = null
        draw()
      }, 110)
    }
    const ro = new ResizeObserver(schedule)
    ro.observe(canvas)
    schedule()
    return () => {
      ro.disconnect()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [buffer, clip.duration, clip.offset, clip.gain, trackColor])

  const isLocked = !!clip.locked

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>, mode: DragMode) => {
    e.stopPropagation()
    if (mode !== null && isLocked) {
      // locked 不接受 move / resize，但仍允许选中
      selectClip(clip.id)
      return
    }
    e.preventDefault()
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    dragState.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      initialStartTime: clip.startTime,
      initialDuration: clip.duration,
      initialOffset: clip.offset,
    }
    selectClip(clip.id)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragState.current
    if (!ds || !ds.mode) return
    const now = performance.now()
    if (now - lastMoveTs.current < 12) return
    lastMoveTs.current = now
    const zoom = useProjectStore.getState().pxPerSecond
    const dx = e.clientX - ds.startX
    const dt = dx / zoom

    if (ds.mode === 'move') {
      const rawStart = Math.max(0, ds.initialStartTime + dt)
      const snapCtx = buildSnapContext(zoom, clip.id, [
        ds.initialStartTime,
        ds.initialStartTime + ds.initialDuration,
      ])
      const newStart = snapTime(rawStart, snapCtx)
      const laneEl = e.currentTarget.closest('.lanes')
      if (laneEl) {
        const laneRect = laneEl.getBoundingClientRect()
        const yInLanes = e.clientY - laneRect.top + (laneEl.scrollTop ?? 0)
        const curHeight = useProjectStore.getState().ui.trackHeight
        const step = curHeight === 'S' ? 40 : curHeight === 'L' ? 120 : 72
        // 第一行是节拍器特殊轨道，普通轨道从第二行开始
        const trackIndex = Math.floor((yInLanes - step) / step)
        const targetTrack =
          trackIndex >= 0 && trackIndex < tracks.length ? tracks[trackIndex] : undefined
        if (targetTrack) {
          moveClip(clip.id, newStart, targetTrack.id)
        } else {
          moveClip(clip.id, newStart)
        }
      } else {
        moveClip(clip.id, newStart)
      }
    } else if (ds.mode === 'resize-left') {
      const rawStart = Math.max(0, ds.initialStartTime + dt)
      const snappedStart = snapTime(
        rawStart,
        buildSnapContext(zoom, clip.id, [
          ds.initialStartTime,
          ds.initialStartTime + ds.initialDuration,
        ]),
      )
      const deltaT = snappedStart - ds.initialStartTime
      const newDuration = Math.max(0.05, ds.initialDuration - deltaT)
      const newOffset = Math.max(0, ds.initialOffset + deltaT)
      resizeClipLeft(clip.id, newOffset, newDuration, snappedStart)
    } else if (ds.mode === 'resize-right') {
      const rawEnd = ds.initialStartTime + ds.initialDuration + dt
      const snappedEnd = snapTime(
        rawEnd,
        buildSnapContext(zoom, clip.id, [
          ds.initialStartTime,
          ds.initialStartTime + ds.initialDuration,
        ]),
      )
      const newDuration = Math.max(0.05, snappedEnd - ds.initialStartTime)
      resizeClipRight(clip.id, newDuration)
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragState.current) {
      try { (e.target as HTMLElement).releasePointerCapture(e.pointerId) } catch { /* 指针捕获可能已释放，清理时忽略 */ }
      dragState.current = null
    }
  }

  const handleFadePointerDown = (e: React.PointerEvent, edge: 'in' | 'out') => {
    e.stopPropagation()
    e.preventDefault()
    if (isLocked) return
    const startX = e.clientX
    const initial = edge === 'in' ? clip.fadeIn ?? 0 : clip.fadeOut ?? 0
    fadeDrag.current = { edge, startX, initial }
    const onMove = (ev: PointerEvent) => {
      const drag = fadeDrag.current
      if (!drag) return
      const delta = (ev.clientX - drag.startX) / useProjectStore.getState().pxPerSecond
      const next = drag.edge === 'in' ? drag.initial + delta : drag.initial - delta
      setClipFade(clip.id, drag.edge, Math.max(0, next))
    }
    const onUp = () => {
      fadeDrag.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const store = useProjectStore.getState()
    const atTime = Math.max(0, clip.startTime + (e.clientX - rect.left) / store.pxPerSecond)
    if (e.ctrlKey || e.metaKey) {
      selectClips([clip.id], 'toggle')
    } else if (e.shiftKey && currentClipId) {
      // 范围选：从 currentClipId 到本 clip，按 startTime 排序
      const list = store.project.clips
        .filter((c) => c.trackId === clip.trackId)
        .sort((a, b) => a.startTime - b.startTime)
      const a = list.findIndex((c) => c.id === currentClipId)
      const b = list.findIndex((c) => c.id === clip.id)
      if (a >= 0 && b >= 0) {
        const [from, to] = a < b ? [a, b] : [b, a]
        selectClips(list.slice(from, to + 1).map((c) => c.id), 'replace')
      } else {
        selectClips([clip.id], 'replace')
      }
    } else {
      selectClip(clip.id)
    }
    store.setCurrentTime(atTime)
    store.setPaused(false)
    store.clearPlayStartMarker()
    void getAudioEngine().seek(store.project.tracks, store.project.clips, atTime)
  }

  const borderColor = groupColor ?? clip.color ?? trackColor

  return (
    <div
      className={`clip-block ${selected ? 'selected' : ''} ${isLocked ? 'locked' : ''}`}
      style={{
        // R0-AC：只给可见片段传当前 px（隐藏片段保持 undefined 不触发重渲染），
        // 不再用祖先 CSS 变量 + calc 让 Chromium 每帧重算全部 192 片段子树样式。
        left: clip.startTime * px,
        width: clip.duration * px,
        minWidth: 2,
        display: hidden ? 'none' : undefined,
        background: `${trackColor}33`,
        borderColor,
        outlineColor: groupColor ?? undefined,
      }}
      onClick={handleClick}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        const s = useProjectStore.getState()
        if (!s.selectedClipIds.includes(clip.id)) s.selectClip(clip.id)
        window.dispatchEvent(new CustomEvent('mondo:openTrackContextMenu', { detail: { trackId: clip.trackId, clipId: clip.id, x: e.clientX, y: e.clientY } }))
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        const store = useProjectStore.getState()
        store.clearPlayStartMarker()
        store.setPaused(false)
        store.selectClip(clip.id)
        store.setSelection(clip.id, 0, clip.duration)
        store.setView('detail')
      }}
      onPointerDown={(e) => onPointerDown(e, 'move')}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      title={`${clip.name}${isLocked ? '（已锁定）' : ''}\n单击：定位并选中 · 双击：选中整段波形`}
    >
      <canvas ref={canvasRef} />
      {(clip.fadeIn ?? 0) > 0 && (
        <div
          className="clip-fade-overlay in"
          style={{ width: Math.max(0, clip.fadeIn ?? 0) * px }}
        />
      )}
      {(clip.fadeOut ?? 0) > 0 && (
        <div
          className="clip-fade-overlay out"
          style={{ width: Math.max(0, clip.fadeOut ?? 0) * px }}
        />
      )}
      <div className="label">{clip.name}</div>
      {selection && selection.clipId === clip.id && (
        <>
          <div
            className="selection-tick start"
            style={{ left: selection.startLocal * px }}
          />
          <div
            className="selection-tick end"
            style={{ left: selection.endLocal * px }}
          />
          <div
            className="selection-band"
            style={{
              left: selection.startLocal * px,
              width: (selection.endLocal - selection.startLocal) * px,
            }}
          />
        </>
      )}
      {isLocked && <div className="lock-indicator">🔒</div>}
      <div
        className="fade-handle in"
        style={{ left: Math.max(0, clip.fadeIn ?? 0) * px }}
        onPointerDown={(e) => handleFadePointerDown(e, 'in')}
        title="拖动设置淡入"
      />
      <div
        className="fade-handle out"
        style={{ right: Math.max(0, clip.fadeOut ?? 0) * px }}
        onPointerDown={(e) => handleFadePointerDown(e, 'out')}
        title="拖动设置淡出"
      />
      <div
        className="resize-handle left"
        onPointerDown={(e) => onPointerDown(e, 'resize-left')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      />
      <div
        className="resize-handle right"
        onPointerDown={(e) => onPointerDown(e, 'resize-right')}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
      />
    </div>
  )
})

// ===== L5: midi clip block =====

interface MidiClipBlockProps {
  clip: MidiClip
  trackColor: string
  hidden: boolean
  pxPerSecond?: number
}

const MidiClipBlock = memo(function MidiClipBlock({
  clip,
  trackColor,
  hidden,
  pxPerSecond,
}: MidiClipBlockProps) {
  const px = pxPerSecond ?? 100
  const { selected, selectClip, selectClips, currentClipId, moveClip, groupColor } =
    useProjectStore(
      useShallow((s) => ({
        selected: s.currentClipId === clip.id || s.selectedClipIds.includes(clip.id),
        selectClip: s.selectClip,
        selectClips: s.selectClips,
        currentClipId: s.currentClipId,
        moveClip: s.moveClip,
        groupColor: (s.project.groups ?? []).find((g) => g.clipIds.includes(clip.id))?.color,
      })),
    )
  const [height, setHeight] = useState(52)
  const ref = useRef<HTMLDivElement | null>(null)
  const drag = useRef<{ startX: number; startY: number; initialStart: number } | null>(null)
  const lastMoveTs = useRef(0)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (el.clientHeight > 0) setHeight(el.clientHeight)
    })
    ro.observe(el)
    if (el.clientHeight > 0) setHeight(el.clientHeight)
    return () => ro.disconnect()
  }, [])

  const isLocked = !!clip.locked

  const onPointerDown = (e: React.PointerEvent) => {
    e.stopPropagation()
    if (isLocked) {
      selectClip(clip.id)
      return
    }
    selectClip(clip.id)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialStart: clip.startTime,
    }
  }
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current || isLocked) return
    const now = performance.now()
    if (now - lastMoveTs.current < 12) return
    lastMoveTs.current = now
    const zoom = useProjectStore.getState().pxPerSecond
    const dx = e.clientX - drag.current.startX
    const rawStart = Math.max(0, drag.current.initialStart + dx / zoom)
    const snapCtx = buildSnapContext(zoom, clip.id, [
      drag.current.initialStart,
      drag.current.initialStart + clip.duration,
    ])
    const newStart = snapTime(rawStart, snapCtx)
    moveClip(clip.id, newStart)
  }
  const onPointerUp = (e: React.PointerEvent) => {
    drag.current = null
    ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
  }

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const store = useProjectStore.getState()
    const atTime = Math.max(0, clip.startTime + (e.clientX - rect.left) / store.pxPerSecond)
    if (e.ctrlKey || e.metaKey) {
      selectClips([clip.id], 'toggle')
    } else if (e.shiftKey && currentClipId) {
      const list = store.project.clips
        .filter((c) => c.trackId === clip.trackId)
        .sort((a, b) => a.startTime - b.startTime)
      const a = list.findIndex((c) => c.id === currentClipId)
      const b = list.findIndex((c) => c.id === clip.id)
      if (a >= 0 && b >= 0) {
        const [from, to] = a < b ? [a, b] : [b, a]
        selectClips(list.slice(from, to + 1).map((c) => c.id), 'replace')
      } else {
        selectClips([clip.id], 'replace')
      }
    } else {
      selectClip(clip.id)
    }
    store.setCurrentTime(atTime)
    store.setPaused(false)
    store.clearPlayStartMarker()
    void getAudioEngine().seek(store.project.tracks, store.project.clips, atTime)
  }

  return (
    <div
      ref={ref}
      className={`clip-block midi-clip-block ${selected ? 'selected' : ''} ${isLocked ? 'locked' : ''}`}
      style={{
        left: clip.startTime * px,
        width: clip.duration * px,
        minWidth: 8,
        display: hidden ? 'none' : undefined,
        borderColor: groupColor ?? clip.color ?? trackColor,
        background: (groupColor ?? trackColor) + '22',
        outlineColor: groupColor ?? undefined,
      }}
      onClick={handleClick}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        const s = useProjectStore.getState()
        if (!s.selectedClipIds.includes(clip.id)) s.selectClip(clip.id)
        window.dispatchEvent(
          new CustomEvent('mondo:openTrackContextMenu', {
            detail: { trackId: clip.trackId, clipId: clip.id, x: e.clientX, y: e.clientY },
          }),
        )
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onDoubleClick={() => {
        const store = useProjectStore.getState()
        store.clearPlayStartMarker()
        store.setPaused(false)
        store.selectClip(clip.id)
        store.setView('detail')
      }}
      title={`${clip.name} (MIDI)${isLocked ? ' (locked)' : ''}`}
    >
      <div className="clip-name">{clip.name}</div>
      <MidiClipPreview
        clip={clip}
        height={Math.max(20, height - 16)}
        trackColor={groupColor ?? trackColor}
      />
      {isLocked && <div className="lock-indicator">🔒</div>}
    </div>
  )
})

function buildSnapContext(
  pxPerSecond: number,
  excludeClipId?: string,
  extraBoundaries: number[] = [],
): {
  snapping: ReturnType<typeof useProjectStore.getState>['snapping']
  pxPerSecond: number
  tempo: number
  timeSignature: string
  currentTime: number
  otherClipBoundaries: number[]
} {
  const s = useProjectStore.getState()
  const bounds: number[] = [...extraBoundaries]
  for (const c of s.project.clips) {
    if (excludeClipId && c.id === excludeClipId) continue
    bounds.push(c.startTime, c.startTime + c.duration)
  }
  return {
    snapping: s.snapping,
    pxPerSecond,
    tempo: s.project.tempo,
    timeSignature: s.project.timeSignature,
    currentTime: s.currentTime,
    otherClipBoundaries: bounds,
  }
}