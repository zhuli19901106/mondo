import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { ensurePlayheadVisible } from '../components/playheadScroll'
import { TimelineRuler } from '../components/TimelineRuler'
import { TrackLane } from '../components/TrackLane'
import { Playhead } from '../components/Playhead'
import { TrackHeader as TrackHeaderV2 } from '../components/TrackHeader'
import { MetronomeTrackHeader, MetronomeTrackLane } from '../components/MetronomeTrack'

export function ArrangeView() {
  const tracks = useProjectStore((s) => s.project.tracks)
  const clips = useProjectStore((s) => s.project.clips)
  const currentTime = useProjectStore((s) => s.currentTime)
  const playStartMarker = useProjectStore((s) => s.playStartMarker)
  const pxPerSecond = useProjectStore((s) => s.pxPerSecond)
  const setZoom = useProjectStore((s) => s.setZoom)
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

  const totalDuration = useMemo(() => {
    let max = 30
    for (const c of clips) {
      const end = c.startTime + c.duration
      if (end > max) max = end
    }
    if (loopEnd !== null && loopEnd > max) max = loopEnd
    return max + 5
  }, [clips, loopEnd])

  const totalWidth = totalDuration * pxPerSecond

  // 滚轮 / 触摸板捏合缩放：以鼠标位置为锚点
  useEffect(() => {
    const root = arrangeRef.current
    const lanes = lanesRef.current
    if (!root || !lanes) return
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null
      const scrollVertical = (delta: number) => {
        const max = Math.max(0, lanes.scrollHeight - lanes.clientHeight)
        lanes.scrollTop = Math.max(0, Math.min(max, lanes.scrollTop + delta))
      }
      // Ctrl + 滚轮：纵向滚动轨道；两条滚动容器同步
      if (e.ctrlKey) {
        e.preventDefault()
        scrollVertical(e.deltaY !== 0 ? e.deltaY : e.deltaX)
        return
      }
      if (target?.closest('.track-list')) return
      e.preventDefault()
      const absX = Math.abs(e.deltaX)
      const absY = Math.abs(e.deltaY)
      // Shift + 滚轮 / 触摸板横向双指：水平平移
      if (e.shiftKey || absX > absY) {
        const delta = e.shiftKey
          ? absY >= absX
            ? e.deltaY
            : e.deltaX
          : e.deltaX
        lanes.scrollLeft = Math.max(0, lanes.scrollLeft + delta)
        return
      }
      const rect = lanes.getBoundingClientRect()
      const localX = Math.max(0, Math.min(rect.width, e.clientX - rect.left))
      const timeAtMouse = (lanes.scrollLeft + localX) / pxPerSecond
      const factor = Math.exp(-e.deltaY * 0.0015)
      const next = Math.max(20, Math.min(800, pxPerSecond * factor))
      if (Math.abs(next - pxPerSecond) < 0.01) return
      setZoom(next)
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const el = lanesRef.current
          if (!el) return
          el.scrollLeft = Math.max(0, timeAtMouse * next - localX)
        })
      })
    }
    root.addEventListener('wheel', onWheel, { passive: false })
    return () => root.removeEventListener('wheel', onWheel)
  }, [pxPerSecond, setZoom])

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
    if (tracks.length === 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const y = e.clientY - rect.top + (lanesRef.current?.scrollTop ?? 0)
    const index = Math.floor((y - laneHeight) / laneHeight)
    if (index < 0 || index >= tracks.length) return
    const track = tracks[index]
    if (!track) return
    window.dispatchEvent(
      new CustomEvent('mondo:openTrackContextMenu', {
        detail: { trackId: track.id, x: e.clientX, y: e.clientY },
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
        const top = laneHeight + idx * laneHeight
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
          onWheel={(e) => {
            const lanes = lanesRef.current
            if (!lanes) return
            e.preventDefault()
            const max = Math.max(0, lanes.scrollHeight - lanes.clientHeight)
            lanes.scrollTop = Math.max(0, Math.min(max, lanes.scrollTop + e.deltaY))
          }}
        >
          <div
            className="track-list-inner"
            style={{ transform: `translateY(-${scrollTop}px)` }}
          >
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
            style={{ width: Math.max(totalWidth, 800), minHeight: (tracks.length + 1) * laneHeight }}
          >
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
    </div>
  )
}