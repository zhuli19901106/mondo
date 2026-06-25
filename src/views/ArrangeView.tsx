import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { TimelineRuler } from '../components/TimelineRuler'
import { TrackLane } from '../components/TrackLane'
import { Playhead } from '../components/Playhead'
import { LevelMeter } from '../components/LevelMeter'
import { TrackHeader as TrackHeaderV2 } from '../components/TrackHeader'

export function ArrangeView() {
  const tracks = useProjectStore((s) => s.project.tracks)
  const clips = useProjectStore((s) => s.project.clips)
  const currentTime = useProjectStore((s) => s.currentTime)
  const pxPerSecond = useProjectStore((s) => s.pxPerSecond)
  const selectClip = useProjectStore((s) => s.selectClip)
  const setZoom = useProjectStore((s) => s.setZoom)
  const showTimeRuler = useProjectStore((s) => s.ui.showTimeRuler)
  const trackHeight = useProjectStore((s) => s.ui.trackHeight)
  const laneHeight = trackHeight === 'S' ? 40 : trackHeight === 'L' ? 120 : 72
  const loopStart = useProjectStore((s) => s.loopStart)
  const loopEnd = useProjectStore((s) => s.loopEnd)
  const setLoopStart = useProjectStore((s) => s.setLoopStart)
  const setLoopEnd = useProjectStore((s) => s.setLoopEnd)
  const clearLoop = useProjectStore((s) => s.clearLoop)
  const isPlaying = useProjectStore((s) => s.isPlaying)

  const lanesRef = useRef<HTMLDivElement>(null)
  const [scrollLeft, setScrollLeft] = useState(0)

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

  useEffect(() => {
    const el = lanesRef.current
    if (!el) return
    const onScroll = () => setScrollLeft(el.scrollLeft)
    el.addEventListener('scroll', onScroll)
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const el = lanesRef.current
    if (!el) return
    if (isPlaying) {
      const playheadX = currentTime * pxPerSecond
      const viewLeft = el.scrollLeft
      const viewRight = viewLeft + el.clientWidth
      if (playheadX > viewRight - 80 || playheadX < viewLeft) {
        el.scrollLeft = Math.max(0, playheadX - 80)
      }
    }
  }, [currentTime, pxPerSecond, isPlaying])

  const handleLaneClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.clip-block')) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left + (lanesRef.current?.scrollLeft ?? 0)
    const t = x / pxPerSecond
    useProjectStore.getState().setCurrentTime(Math.max(0, t))
    selectClip(null)
  }

  const handleRulerDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const t = Math.max(0, x / pxPerSecond)
    if (!loopStart || (loopStart !== null && loopEnd !== null)) {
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
    <div className="arrange-view">
      {showTimeRuler && (
      <div className="timeline-ruler">
        <div className="ruler-header">
          <button
            className="mini-btn"
            title="Set loop in (Shift+Click)"
            onClick={() => setLoopStart(currentTime)}
            style={{ margin: 4, width: 28 }}
          >
            ◀
          </button>
          <button
            className="mini-btn"
            title="Set loop out"
            onClick={() => setLoopEnd(currentTime)}
            style={{ margin: 4, width: 28 }}
          >
            ▶
          </button>
          {(loopStart !== null || loopEnd !== null) && (
            <button
              className="mini-btn"
              title="Clear loop"
              onClick={clearLoop}
              style={{ margin: 4, width: 28 }}
            >
              ×
            </button>
          )}
        </div>
        <div className="ruler-canvas-wrap" onDoubleClick={handleRulerDoubleClick}>
          <TimelineRuler
            totalDuration={totalDuration}
            pxPerSecond={pxPerSecond}
            width={Math.max(totalWidth, 800)}
            scrollLeft={scrollLeft}
          />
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
        <div className="track-list">
          {tracks.length === 0 && <div className="empty">No tracks. Click "Open WAV" to start.</div>}
          {tracks.map((track) => (
            <TrackHeaderV2 key={track.id} trackId={track.id} />
          ))}
        </div>

        <div className="lanes" ref={lanesRef} onClick={handleLaneClick}>
          <div
            className="lanes-inner"
            style={{ width: Math.max(totalWidth, 800), minHeight: tracks.length * laneHeight }}
          >
            {tracks.map((track) => (
              <TrackLane key={track.id} trackId={track.id} />
            ))}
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
        </div>
      </div>

      <input
        type="range"
        min={20}
        max={800}
        step={10}
        value={pxPerSecond}
        onChange={(e) => setZoom(Number(e.target.value))}
        style={{ position: 'absolute', bottom: 8, right: 16, width: 140, zIndex: 6 }}
        title="Zoom (px / second)"
      />
    </div>
  )
}