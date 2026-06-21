import { useEffect, useRef } from 'react'
import WaveSurfer from 'wavesurfer.js'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { audioBufferToWavBlob } from '../audio/wavEncoder'

export function DetailView() {
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const clip = useProjectStore((s) => s.project.clips.find((c) => c.id === s.currentClipId))
  const currentTime = useProjectStore((s) => s.currentTime)
  const selectClip = useProjectStore((s) => s.selectClip)
  const setCurrentTime = useProjectStore((s) => s.setCurrentTime)

  const containerRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const playheadRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!clip?.buffer || !containerRef.current) return

    const ws = WaveSurfer.create({
      container: containerRef.current,
      waveColor: '#5a8fd0',
      progressColor: '#6ea1e0',
      cursorColor: 'transparent',
      cursorWidth: 0,
      barWidth: 2,
      barGap: 1,
      barRadius: 1,
      height: 120,
      normalize: true,
      interact: true,
    })
    wsRef.current = ws

    const blob = audioBufferToWavBlob(clip.buffer)
    void ws.loadBlob(blob)

    const onClick = (relativeX: number) => {
      const dur = clip.buffer!.duration
      const t = Math.max(0, Math.min(dur, relativeX * dur))
      const projectT = clip.startTime + t
      setCurrentTime(projectT)
      const tracks = useProjectStore.getState().project.tracks
      const clips = useProjectStore.getState().project.clips
      void getAudioEngine().seek(tracks, clips, projectT)
    }

    const subClick = ws.on('click', (relX) => onClick(relX))

    return () => {
      subClick()
      ws.destroy()
      wsRef.current = null
    }
  }, [clip, setCurrentTime])

  useEffect(() => {
    if (!clip || !playheadRef.current) return
    const dur = clip.duration
    if (dur <= 0) return
    const localT = Math.max(0, currentTime - clip.startTime)
    const ratio = Math.max(0, Math.min(1, localT / dur))
    const wrap = playheadRef.current.parentElement
    if (wrap) {
      const w = wrap.clientWidth
      playheadRef.current.style.transform = `translateX(${ratio * w}px)`
    }
  }, [currentTime, clip])

  if (!clip) {
    return (
      <div className="detail-view">
        <div className="detail-header">
          <div className="name">No clip selected</div>
        </div>
        <div className="detail-body">
          <div className="empty">Select a clip in the Arrange view above.</div>
        </div>
      </div>
    )
  }

  return (
    <div className="detail-view">
      <div className="detail-header">
        <div className="name">{clip.name}</div>
        <div className="meta">
          {clip.duration.toFixed(2)}s · starts at {clip.startTime.toFixed(2)}s
        </div>
        <div className="spacer" />
        <button onClick={() => selectClip(null)}>Close</button>
      </div>
      <div className="detail-body">
        <div className="ws-wrap" style={{ position: 'relative' }}>
          <div ref={containerRef} style={{ width: '100%', height: 120 }} />
          <div
            ref={playheadRef}
            className="playhead-overlay"
            style={{ top: 0, bottom: 0, height: 120 }}
          />
        </div>
      </div>
    </div>
  )
}