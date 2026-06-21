import { useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'

export function TransportBar() {
  const isPlaying = useProjectStore((s) => s.isPlaying)
  const setPlaying = useProjectStore((s) => s.setPlaying)
  const currentTime = useProjectStore((s) => s.currentTime)
  const setCurrentTime = useProjectStore((s) => s.setCurrentTime)
  const addTrackWithClip = useProjectStore((s) => s.addTrackWithClip)
  const attachBufferToClip = useProjectStore((s) => s.attachBufferToClip)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleOpen = async () => {
    setError(null)
    if (!window.mondo) {
      setError('IPC bridge unavailable')
      return
    }
    setLoading(true)
    try {
      const meta = await window.mondo.openWav()
      if (!meta) {
        setLoading(false)
        return
      }
      const buf = await window.mondo.readFile(meta.filePath)
      const engine = getAudioEngine()
      const audioBuf = await engine.loadWav(buf)
      const track = addTrackWithClip(meta.fileName, meta.filePath, audioBuf.duration)
      const state = useProjectStore.getState()
      const clip = state.project.clips.find((c) => c.trackId === track.id && c.name === meta.fileName)
      if (clip) attachBufferToClip(clip.id, audioBuf)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  const handlePlay = async () => {
    const state = useProjectStore.getState()
    const engine = getAudioEngine()
    try {
      await engine.play(state.project.tracks, state.project.clips, state.currentTime)
      setPlaying(true)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleStop = () => {
    getAudioEngine().stop()
    setPlaying(false)
  }

  const handleRewind = () => {
    setCurrentTime(0)
    const state = useProjectStore.getState()
    void getAudioEngine().seek(state.project.tracks, state.project.clips, 0)
  }

  return (
    <div className="transport-bar">
      <div className="title">mondo</div>
      <button onClick={handleRewind} title="Rewind to 0">
        ⏮
      </button>
      {!isPlaying ? (
        <button className="primary" onClick={handlePlay} disabled={loading}>
          ▶ Play
        </button>
      ) : (
        <button onClick={handleStop}>■ Stop</button>
      )}
      <button onClick={handleOpen} disabled={loading}>
        {loading ? 'Loading...' : 'Open WAV'}
      </button>

      <div className="timecode">{formatTimecode(currentTime)}</div>

      <div className="spacer" />

      {error && <div style={{ color: '#ff7878', fontSize: 12 }}>{error}</div>}
    </div>
  )
}

function formatTimecode(t: number): string {
  const totalMs = Math.floor(t * 1000)
  const m = Math.floor(totalMs / 60000)
  const s = Math.floor((totalMs % 60000) / 1000)
  const ms = totalMs % 1000
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`
}