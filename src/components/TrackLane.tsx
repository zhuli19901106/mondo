// Track Lane —— 渲染每个 track 上的 clip blocks
// L6 新增：多选 (Ctrl/Shift+Click) / locked / group 边框

import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { AudioClip, MidiClip, isAudioClip } from '../audio/Clip'
import { MidiClipPreview } from './waveform/MidiClipPreview'
import { snapTime } from '../state/snap'
import { TRACK_HEIGHT_PX } from '../state/projectStore'

interface Props {
  trackId: string
}

export function TrackLane({ trackId }: Props) {
  const track = useProjectStore((s) => s.project.tracks.find((t) => t.id === trackId))
  const clips = useProjectStore((s) => s.project.clips.filter((c) => c.trackId === trackId))
  const pxPerSecond = useProjectStore((s) => s.pxPerSecond)
  const trackHeight = useProjectStore((s) => s.ui.trackHeight)
  const laneHeight = TRACK_HEIGHT_PX[trackHeight]

  if (!track) return null

  return (
    <div className={`lane lane--${trackHeight.toLowerCase()}`} style={{ height: laneHeight }}>
      {clips.map((clip) =>
        isAudioClip(clip) ? (
          <ClipBlock key={clip.id} clip={clip} pxPerSecond={pxPerSecond} trackColor={track.color} />
        ) : (
          <MidiClipBlock key={clip.id} clip={clip} pxPerSecond={pxPerSecond} trackColor={track.color} />
        ),
      )}
    </div>
  )
}

interface ClipBlockProps {
  clip: AudioClip
  pxPerSecond: number
  trackColor: string
}

type DragMode = null | 'move' | 'resize-left' | 'resize-right'

function useGroupColor(clipId: string): string | undefined {
  return useProjectStore((s) =>
    (s.project.groups ?? []).find((g) => g.clipIds.includes(clipId))?.color,
  )
}

function ClipBlock({ clip, pxPerSecond, trackColor }: ClipBlockProps) {
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds)
  const selection = useProjectStore((s) => s.selection)
  const selectClip = useProjectStore((s) => s.selectClip)
  const selectClips = useProjectStore((s) => s.selectClips)
  const moveClip = useProjectStore((s) => s.moveClip)
  const resizeClipLeft = useProjectStore((s) => s.resizeClipLeft)
  const resizeClipRight = useProjectStore((s) => s.resizeClipRight)
  const splitClipAt = useProjectStore((s) => s.splitClipAt)
  const tracks = useProjectStore((s) => s.project.tracks)
  const groupColor = useGroupColor(clip.id)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const buffer = clip.buffer

  const dragState = useRef<{
    mode: DragMode
    startX: number
    startY: number
    initialStartTime: number
    initialDuration: number
    initialOffset: number
  } | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !buffer) return
    const dpr = window.devicePixelRatio || 1
    const cssWidth = Math.max(2, clip.duration * pxPerSecond)
    const cssHeight = canvas.parentElement?.clientHeight ?? 52
    canvas.width = cssWidth * dpr
    canvas.height = cssHeight * dpr
    canvas.style.width = `${cssWidth}px`
    canvas.style.height = `${cssHeight}px`

    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssWidth, cssHeight)

    const channelData = buffer.getChannelData(0)
    const startSample = Math.floor(clip.offset * buffer.sampleRate)
    const endSample = Math.min(channelData.length, Math.floor((clip.offset + clip.duration) * buffer.sampleRate))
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
      if (min > max) { min = 0; max = 0 }
      const y1 = mid - max * amp
      const y2 = mid - min * amp
      ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1))
    }
    ctx.globalAlpha = 1
  }, [buffer, pxPerSecond, clip.duration, clip.offset, trackColor, clip.gain])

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
    const dx = e.clientX - ds.startX
    const dt = dx / pxPerSecond

    if (ds.mode === 'move') {
      const rawStart = Math.max(0, ds.initialStartTime + dt)
      const snapCtx = buildSnapContext(pxPerSecond)
      const newStart = snapTime(rawStart, snapCtx)
      const laneEl = e.currentTarget.closest('.lanes')
      if (laneEl) {
        const laneRect = laneEl.getBoundingClientRect()
        const yInLanes = e.clientY - laneRect.top + (laneEl.scrollTop ?? 0)
        const curHeight = useProjectStore.getState().ui.trackHeight
        const step = curHeight === 'S' ? 40 : curHeight === 'L' ? 120 : 72
        const trackIndex = Math.max(0, Math.floor(yInLanes / step))
        const targetTrack = tracks[Math.min(trackIndex, tracks.length - 1)]
        if (targetTrack) {
          moveClip(clip.id, newStart, targetTrack.id)
        } else {
          moveClip(clip.id, newStart)
        }
      } else {
        moveClip(clip.id, newStart)
      }
    } else if (ds.mode === 'resize-left') {
      const newStart = Math.max(0, ds.initialStartTime + dt)
      const deltaT = newStart - ds.initialStartTime
      const newDuration = Math.max(0.05, ds.initialDuration - deltaT)
      const newOffset = Math.max(0, ds.initialOffset + deltaT)
      resizeClipLeft(clip.id, newOffset, newDuration, newStart)
    } else if (ds.mode === 'resize-right') {
      const newDuration = Math.max(0.05, ds.initialDuration + dt)
      resizeClipRight(clip.id, newDuration)
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragState.current) {
      try { (e.target as HTMLElement).releasePointerCapture(e.pointerId) } catch { /* */ }
      dragState.current = null
    }
  }

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (e.ctrlKey || e.metaKey) {
      selectClips([clip.id], 'toggle')
    } else if (e.shiftKey && currentClipId) {
      // 范围选：从 currentClipId 到本 clip，按 startTime 排序
      const s = useProjectStore.getState()
      const list = s.project.clips.filter((c) => c.trackId === clip.trackId).sort((a, b) => a.startTime - b.startTime)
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
  }

  const left = clip.startTime * pxPerSecond
  const width = Math.max(2, clip.duration * pxPerSecond)
  const selected = currentClipId === clip.id || selectedClipIds.includes(clip.id)
  const borderColor = groupColor ?? clip.color ?? trackColor

  return (
    <div
      className={`clip-block ${selected ? 'selected' : ''} ${isLocked ? 'locked' : ''}`}
      style={{ left, width, background: `${trackColor}33`, borderColor, outlineColor: groupColor ?? undefined }}
      onClick={handleClick}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        selectClip(clip.id)
        window.dispatchEvent(new CustomEvent('mondo:openTrackContextMenu', { detail: { trackId: clip.trackId, clipId: clip.id, x: e.clientX, y: e.clientY } }))
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        if (isLocked) {
          selectClip(clip.id)
          return
        }
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
        const xInClip = e.clientX - rect.left
        const localT = xInClip / pxPerSecond
        const atTime = clip.startTime + localT
        splitClipAt(clip.id, atTime)
      }}
      onPointerDown={(e) => onPointerDown(e, 'move')}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      title={`${clip.name}${isLocked ? ' (locked)' : ''}\nDouble-click to split at click position`}
    >
      <canvas ref={canvasRef} />
      <div className="label">{clip.name}</div>
      {selection && selection.clipId === clip.id && (
        <>
          <div
            className="selection-tick start"
            style={{ left: selection.startLocal * pxPerSecond }}
          />
          <div
            className="selection-tick end"
            style={{ left: selection.endLocal * pxPerSecond }}
          />
          <div
            className="selection-band"
            style={{
              left: selection.startLocal * pxPerSecond,
              width: (selection.endLocal - selection.startLocal) * pxPerSecond,
            }}
          />
        </>
      )}
      {isLocked && <div className="lock-indicator">🔒</div>}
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
}

// ===== L5: midi clip block =====

interface MidiClipBlockProps {
  clip: MidiClip
  pxPerSecond: number
  trackColor: string
}

function MidiClipBlock({ clip, pxPerSecond, trackColor }: MidiClipBlockProps) {
  const selectClip = useProjectStore((s) => s.selectClip)
  const selectClips = useProjectStore((s) => s.selectClips)
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds)
  const moveClip = useProjectStore((s) => s.moveClip)
  const groupColor = useGroupColor(clip.id)
  const [width, setWidth] = useState(clip.duration * pxPerSecond)
  const [height, setHeight] = useState(52)
  const ref = useRef<HTMLDivElement | null>(null)
  const drag = useRef<{ startX: number; startY: number; initialStart: number } | null>(null)

  useEffect(() => {
    setWidth(clip.duration * pxPerSecond)
  }, [clip.duration, pxPerSecond])

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setHeight(el.clientHeight)
    })
    ro.observe(el)
    setHeight(el.clientHeight)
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
    const dx = e.clientX - drag.current.startX
    const rawStart = Math.max(0, drag.current.initialStart + dx / pxPerSecond)
    const snapCtx = buildSnapContext(pxPerSecond)
    const newStart = snapTime(rawStart, snapCtx)
    moveClip(clip.id, newStart)
  }
  const onPointerUp = (e: React.PointerEvent) => {
    drag.current = null
    ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
  }

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (e.ctrlKey || e.metaKey) {
      selectClips([clip.id], 'toggle')
    } else if (e.shiftKey && currentClipId) {
      const s = useProjectStore.getState()
      const list = s.project.clips.filter((c) => c.trackId === clip.trackId).sort((a, b) => a.startTime - b.startTime)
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
  }

  const selected = currentClipId === clip.id || selectedClipIds.includes(clip.id)

  return (
    <div
      ref={ref}
      className={`clip-block midi-clip-block ${selected ? 'selected' : ''} ${isLocked ? 'locked' : ''}`}
      style={{
        left: clip.startTime * pxPerSecond,
        width: Math.max(8, width),
        borderColor: groupColor ?? clip.color ?? trackColor,
        background: (groupColor ?? trackColor) + '22',
        outlineColor: groupColor ?? undefined,
      }}
      onClick={handleClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onDoubleClick={() => selectClip(clip.id)}
      title={`${clip.name} (MIDI)${isLocked ? ' (locked)' : ''}`}
    >
      <div className="clip-name">{clip.name}</div>
      <MidiClipPreview
        clip={clip}
        pxPerSecond={pxPerSecond}
        width={Math.max(8, width)}
        height={Math.max(20, height - 16)}
        trackColor={groupColor ?? trackColor}
      />
      {isLocked && <div className="lock-indicator">🔒</div>}
    </div>
  )
}

function buildSnapContext(pxPerSecond: number): {
  snapping: ReturnType<typeof useProjectStore.getState>['snapping']
  pxPerSecond: number
  tempo: number
  currentTime: number
  otherClipBoundaries: number[]
} {
  const s = useProjectStore.getState()
  const bounds: number[] = []
  for (const c of s.project.clips) {
    bounds.push(c.startTime, c.startTime + c.duration)
  }
  return {
    snapping: s.snapping,
    pxPerSecond,
    tempo: s.project.tempo,
    currentTime: s.currentTime,
    otherClipBoundaries: bounds,
  }
}