import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { ensurePlayheadVisible } from '../components/playheadScroll'
import { TimelineRuler } from '../components/TimelineRuler'
import { TrackLane } from '../components/TrackLane'
import { useRecordingPreviewStore } from '../state/recordingPreviewStore'
import { Playhead } from '../components/Playhead'
import { TrackHeader as TrackHeaderV2 } from '../components/TrackHeader'
import { MetronomeTrackHeader, MetronomeTrackLane } from '../components/MetronomeTrack'
import {
  CHORD_LANE_HEIGHT,
  ChordEditorHost,
  ChordTrackHeader,
  ChordTrackLane,
} from '../components/ChordTrack'
import { RiffDrawer } from '../components/RiffDrawer'
import { StyleDrawer } from '../components/StyleDrawer'
import { computeArrangeWheel } from './arrangeNavigation'

export function ArrangeView() {
  const tracks = useProjectStore((s) => s.project.tracks)
  const clips = useProjectStore((s) => s.project.clips)
  const chords = useProjectStore((s) => s.project.chords)
  const currentTime = useProjectStore((s) => s.currentTime)
  const playStartMarker = useProjectStore((s) => s.playStartMarker)
  const pxPerSecond = useProjectStore((s) => s.pxPerSecond)
  const selectClip = useProjectStore((s) => s.selectClip)
  const showTimeRuler = useProjectStore((s) => s.ui.showTimeRuler)
  const trackHeight = useProjectStore((s) => s.ui.trackHeight)
  const laneHeight = trackHeight === 'S' ? 40 : trackHeight === 'L' ? 120 : 72
  const loopStart = useProjectStore((s) => s.loopStart)
  const loopEnd = useProjectStore((s) => s.loopEnd)
  const setLoopStart = useProjectStore((s) => s.setLoopStart)
  const setLoopEnd = useProjectStore((s) => s.setLoopEnd)
  const clearLoop = useProjectStore((s) => s.clearLoop)

  const lanesRef = useRef<HTMLDivElement>(null)
  const arrangeRef = useRef<HTMLDivElement>(null)
  const [scrollLeft, setScrollLeft] = useState(0)
  const [scrollTop, setScrollTop] = useState(0)
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const [marquee, setMarquee] = useState<{
    x1: number
    y1: number
    x2: number
    y2: number
  } | null>(null)
  const marqueeStart = useRef<{ x: number; y: number } | null>(null)
  const suppressClick = useRef(false)
  const wheelTrackHeightAccumRef = useRef(0)

  const recordingPreviewEnd = useRecordingPreviewStore((s) =>
    s.preview ? s.preview.startTime + s.preview.elapsedSec : 0,
  )

  const totalDuration = useMemo(() => {
    let max = 30
    for (const c of clips) {
      const end = c.startTime + c.duration
      if (end > max) max = end
    }
    for (const c of chords ?? []) {
      const end = c.startTime + c.duration
      if (end > max) max = end
    }
    if (recordingPreviewEnd > max) max = recordingPreviewEnd
    if (loopEnd !== null && loopEnd > max) max = loopEnd
    return max + 5
  }, [clips, chords, loopEnd, recordingPreviewEnd])

  const totalWidth = totalDuration * pxPerSecond

  // 滚轮/触摸板（Audition 风格）：多轨区双指滑动平移，双指捏合缩放，左侧轨道面板上下滑动调轨高
  useEffect(() => {
    const root = arrangeRef.current
    const lanes = lanesRef.current
    if (!root || !lanes) return
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('.riff-drawer, .style-drawer, .modal-backdrop, .assistant-panel')) return
      // 轨道头输入设备下拉/输入框保留原生交互
      if (target?.closest('.track-list select, .track-list input, .track-list textarea')) return
      const state = useProjectStore.getState()
      const rect = lanes.getBoundingClientRect()
      const result = computeArrangeWheel({
        zone: target?.closest('.track-list') ? 'trackList' : 'lanes',
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        pxPerSecond: state.pxPerSecond,
        scrollLeft: lanes.scrollLeft,
        scrollTop: lanes.scrollTop,
        maxScrollTop: Math.max(0, lanes.scrollHeight - lanes.clientHeight),
        clientX: e.clientX,
        rectLeft: rect.left,
        rectWidth: rect.width,
        trackHeight: state.ui.trackHeight,
        trackHeightAccum: wheelTrackHeightAccumRef.current,
      })
      wheelTrackHeightAccumRef.current = result.trackHeightAccum
      if (!result.preventDefault) return
      e.preventDefault()
      const action = result.action
      if (action.kind === 'trackHeight') {
        state.setTrackHeight(action.trackHeight)
      } else if (action.kind === 'zoom') {
        state.setZoom(action.pxPerSecond)
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const el = lanesRef.current
            if (el) el.scrollLeft = action.scrollLeft
          })
        })
      } else if (action.kind === 'pan') {
        lanes.scrollLeft = action.scrollLeft
        lanes.scrollTop = action.scrollTop
      }
    }
    root.addEventListener('wheel', onWheel, { passive: false })
    return () => root.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    ensurePlayheadVisible(currentTime, pxPerSecond)
  }, [currentTime, pxPerSecond])

  const handleLanesScroll = () => {
    const el = lanesRef.current
    if (!el) return
    setScrollLeft(el.scrollLeft)
    setScrollTop(el.scrollTop)
  }

  const handleLaneClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    if ((e.target as HTMLElement).closest('.clip-block')) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left + (lanesRef.current?.scrollLeft ?? 0)
    const t = x / pxPerSecond
    const state = useProjectStore.getState()
    state.setCurrentTime(Math.max(0, t))
    state.setPaused(false)
    state.clearPlayStartMarker()
    selectClip(null)
    void getAudioEngine().seek(state.project.tracks, state.project.clips, Math.max(0, t))
  }

  const handleLanePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('.clip-block')) return
    useProjectStore.getState().clearPlayStartMarker()
    const rect = e.currentTarget.getBoundingClientRect()
    marqueeStart.current = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    suppressClick.current = false
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handleLanesContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.clip-block')) return
    e.preventDefault()
    const tracks = useProjectStore.getState().project.tracks
    const rect = e.currentTarget.getBoundingClientRect()
    const y = e.clientY - rect.top + (lanesRef.current?.scrollTop ?? 0)
    const index = Math.floor((y - CHORD_LANE_HEIGHT - laneHeight) / laneHeight)
    const track = index >= 0 && index < tracks.length ? tracks[index] : undefined
    // 空轨区/空白区域右键也弹菜单，可直接新增音频轨 / MIDI 轨
    window.dispatchEvent(
      new CustomEvent('mondo:openTrackContextMenu', {
        detail: { trackId: track?.id ?? null, x: e.clientX, y: e.clientY },
      }),
    )
  }

  const handleLanePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = marqueeStart.current
    if (!start) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const moved = Math.abs(x - start.x) > 3 || Math.abs(y - start.y) > 3
    if (moved) setMarquee({ x1: start.x, y1: start.y, x2: x, y2: y })
  }

  const handleLanePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = marqueeStart.current
    marqueeStart.current = null
    if (!start) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* */
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const moved = Math.abs(x - start.x) > 3 || Math.abs(y - start.y) > 3
    if (!moved) {
      setMarquee(null)
      return
    }
    const lanes = lanesRef.current
    const scrollX = lanes?.scrollLeft ?? 0
    const scrollY = lanes?.scrollTop ?? 0
    const t1 = (Math.min(start.x, x) + scrollX) / pxPerSecond
    const t2 = (Math.max(start.x, x) + scrollX) / pxPerSecond
    const y1 = Math.min(start.y, y) + scrollY
    const y2 = Math.max(start.y, y) + scrollY
    const state = useProjectStore.getState()
    const ids = state.project.clips
      .filter((clip) => {
        const idx = state.project.tracks.findIndex((t) => t.id === clip.trackId)
        if (idx < 0) return false
        const top = CHORD_LANE_HEIGHT + laneHeight + idx * laneHeight
        const bottom = top + laneHeight
        return (
          clip.startTime < t2 &&
          clip.startTime + clip.duration > t1 &&
          bottom > y1 &&
          top < y2
        )
      })
      .map((c) => c.id)
    state.selectClips(ids, 'replace')
    suppressClick.current = true
    window.setTimeout(() => {
      suppressClick.current = false
    }, 0)
    setMarquee(null)
  }

  const handleLanesMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left + (lanesRef.current?.scrollLeft ?? 0)
    setHoverTime(Math.max(0, x / pxPerSecond))
  }

  const handleRulerMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left + scrollLeft
    setHoverTime(Math.max(0, x / pxPerSecond))
  }

  const handleRulerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left + scrollLeft
    const t = Math.max(0, x / pxPerSecond)
    const state = useProjectStore.getState()
    state.setCurrentTime(t)
    state.setPaused(false)
    state.clearPlayStartMarker()
    void getAudioEngine().seek(state.project.tracks, state.project.clips, t)
  }

  const handleRulerDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const t = Math.max(0, x / pxPerSecond)
    if (loopStart === null || loopEnd !== null) {
      setLoopStart(t)
      setLoopEnd(null)
    } else {
      if (t > loopStart) setLoopEnd(t)
      else {
        setLoopStart(t)
        setLoopEnd(loopStart)
      }
    }
  }

  return (
    <div
      className="arrange-view"
      ref={arrangeRef}
      data-track-height={trackHeight}
      data-arrange-px-per-second={pxPerSecond}
      style={{ ['--row-height' as string]: `${laneHeight}px` } as React.CSSProperties}
    >
      {showTimeRuler && (
      <div className="timeline-ruler">
        <div className="ruler-header">
          {(loopStart !== null || loopEnd !== null) && (
            <button
              className="mini-btn ruler-loop-clear"
              title="清除循环（双击标尺设置循环）"
              onClick={clearLoop}
            >
              ×
            </button>
          )}
        </div>
        <div
          className="ruler-canvas-wrap"
          onClick={handleRulerClick}
          onDoubleClick={handleRulerDoubleClick}
          onMouseMove={handleRulerMouseMove}
          onMouseLeave={() => setHoverTime(null)}
        >
          <TimelineRuler
            totalDuration={totalDuration}
            pxPerSecond={pxPerSecond}
            width={Math.max(totalWidth, 800)}
            scrollLeft={scrollLeft}
          />
          {hoverTime !== null && (
            <div
              className="hover-line ruler-hover"
              style={{ left: hoverTime * pxPerSecond - scrollLeft }}
            />
          )}
          {playStartMarker !== null && (
            <div
              className="play-start-marker ruler-start"
              style={{ left: playStartMarker * pxPerSecond - scrollLeft }}
            />
          )}
          {loopStart !== null && (
            <div
              className="loop-marker in"
              style={{ left: loopStart * pxPerSecond }}
            />
          )}
          {loopEnd !== null && (
            <div
              className="loop-marker out"
              style={{ left: loopEnd * pxPerSecond }}
            />
          )}
          {loopStart !== null && loopEnd !== null && (
            <div
              className="loop-region"
              style={{
                left: loopStart * pxPerSecond,
                width: (loopEnd - loopStart) * pxPerSecond,
              }}
            />
          )}
        </div>
      </div>
      )}

      <div className="tracks-area">
        <div
          className="track-list"
          onContextMenu={(e) => {
            if ((e.target as HTMLElement).closest('.track-header-v2')) return
            e.preventDefault()
            window.dispatchEvent(
              new CustomEvent('mondo:openTrackContextMenu', {
                detail: { trackId: null, x: e.clientX, y: e.clientY },
              }),
            )
          }}
        >
          <div
            className="track-list-inner"
            style={{ transform: `translateY(-${scrollTop}px)` }}
          >
            <ChordTrackHeader />
            <MetronomeTrackHeader />
            {tracks.map((track) => (
              <TrackHeaderV2 key={track.id} trackId={track.id} />
            ))}
          </div>
        </div>

        <div
          className="lanes"
          ref={lanesRef}
          onClick={handleLaneClick}
          onContextMenu={handleLanesContextMenu}
          onMouseMove={handleLanesMouseMove}
          onMouseLeave={() => setHoverTime(null)}
          onScroll={handleLanesScroll}
          onPointerDown={handleLanePointerDown}
          onPointerMove={handleLanePointerMove}
          onPointerUp={handleLanePointerUp}
        >
          <div
            className="lanes-inner"
            style={{
              width: Math.max(totalWidth, 800),
              minHeight: CHORD_LANE_HEIGHT + (tracks.length + 1) * laneHeight,
            }}
          >
            <ChordTrackLane width={Math.max(totalWidth, 800)} pxPerSecond={pxPerSecond} />
            <MetronomeTrackLane
              width={Math.max(totalWidth, 800)}
              laneHeight={laneHeight}
              pxPerSecond={pxPerSecond}
            />
            {tracks.map((track) => (
              <TrackLane key={track.id} trackId={track.id} />
            ))}
            {hoverTime !== null && (
              <div className="hover-line lane-hover" style={{ left: hoverTime * pxPerSecond }} />
            )}
            {playStartMarker !== null && (
              <div
                className="play-start-marker"
                style={{ left: playStartMarker * pxPerSecond }}
              />
            )}
            <Playhead time={currentTime} pxPerSecond={pxPerSecond} />
            {loopStart !== null && loopEnd !== null && (
              <div
                className="loop-region lane-region"
                style={{
                  left: loopStart * pxPerSecond,
                  width: (loopEnd - loopStart) * pxPerSecond,
                  top: 0,
                  bottom: 0,
                }}
              />
            )}
          </div>
          {marquee && (
            <div
              className="marquee-box"
              style={{
                left: Math.min(marquee.x1, marquee.x2),
                top: Math.min(marquee.y1, marquee.y2),
                width: Math.abs(marquee.x2 - marquee.x1),
                height: Math.abs(marquee.y2 - marquee.y1),
              }}
            />
          )}
        </div>
      </div>
      <RiffDrawer />
      <StyleDrawer />
      <ChordEditorHost />
    </div>
  )
}