import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { TimelineRuler } from '../components/TimelineRuler'
import { TrackLane } from '../components/TrackLane'
import { Playhead } from '../components/Playhead'

export function ArrangeView() {
  const tracks = useProjectStore((s) => s.project.tracks)
  const clips = useProjectStore((s) => s.project.clips)
  const currentTime = useProjectStore((s) => s.currentTime)
  const pxPerSecond = useProjectStore((s) => s.pxPerSecond)
  const selectClip = useProjectStore((s) => s.selectClip)
  const setZoom = useProjectStore((s) => s.setZoom)

  const lanesRef = useRef<HTMLDivElement>(null)
  const [scrollLeft, setScrollLeft] = useState(0)

  const totalDuration = useMemo(() => {
    let max = 30
    for (const c of clips) {
      const end = c.startTime + c.duration
      if (end > max) max = end
    }
    return max + 5
  }, [clips])

  const totalWidth = totalDuration * pxPerSecond

  useEffect(() => {
    const el = lanesRef.current
    if (!el) return
    const onScroll = () => setScrollLeft(el.scrollLeft)
    el.addEventListener('scroll', onScroll)
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  const handleLaneClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.clip-block')) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left + (lanesRef.current?.scrollLeft ?? 0)
    const t = x / pxPerSecond
    useProjectStore.getState().setCurrentTime(Math.max(0, t))
    selectClip(null)
  }

  return (
    <div className="arrange-view">
      <div className="timeline-ruler">
        <div className="ruler-header" />
        <div className="ruler-canvas-wrap">
          <TimelineRuler
            totalDuration={totalDuration}
            pxPerSecond={pxPerSecond}
            width={Math.max(totalWidth, 800)}
            scrollLeft={scrollLeft}
          />
        </div>
      </div>

      <div className="tracks-area">
        <div className="track-list">
          {tracks.length === 0 && <div className="empty">No tracks. Click "Open WAV" to start.</div>}
          {tracks.map((track) => (
            <div key={track.id} className="track-header">
              <div className="meta">
                <div className="color-dot" style={{ background: track.color }} />
                <div className="name">{track.name}</div>
              </div>
              <div className="controls">
                <button
                  className={`mini-btn m ${track.muted ? 'active' : ''}`}
                  title="Mute"
                  onClick={() => {
                    const t = { ...track, muted: !track.muted }
                    useProjectStore.setState((s) => ({
                      project: { ...s.project, tracks: s.project.tracks.map((x) => (x.id === t.id ? t : x)) },
                    }))
                  }}
                >
                  M
                </button>
                <button
                  className={`mini-btn s ${track.solo ? 'active' : ''}`}
                  title="Solo"
                  onClick={() => {
                    const t = { ...track, solo: !track.solo }
                    useProjectStore.setState((s) => ({
                      project: { ...s.project, tracks: s.project.tracks.map((x) => (x.id === t.id ? t : x)) },
                    }))
                  }}
                >
                  S
                </button>
                <button
                  className="mini-btn"
                  title="Remove"
                  onClick={() => useProjectStore.getState().removeTrack(track.id)}
                >
                  ×
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="lanes" ref={lanesRef} onClick={handleLaneClick}>
          <div
            className="lanes-inner"
            style={{ width: Math.max(totalWidth, 800), minHeight: tracks.length * 60 }}
          >
            {tracks.map((track) => (
              <TrackLane key={track.id} trackId={track.id} />
            ))}
            <Playhead time={currentTime} pxPerSecond={pxPerSecond} />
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