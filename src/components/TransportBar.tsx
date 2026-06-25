import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { LevelMeter } from './LevelMeter'
import { Recorder } from '../audio/Recorder'
import { createClip, TIME_SIGNATURES, KEY_ROOTS } from '../audio/Clip'

export function TransportBar() {
  const isPlaying = useProjectStore((s) => s.isPlaying)
  const isPaused = useProjectStore((s) => s.isPaused)
  const setPlaying = useProjectStore((s) => s.setPlaying)
  const setPaused = useProjectStore((s) => s.setPaused)
  const currentTime = useProjectStore((s) => s.currentTime)
  const setCurrentTime = useProjectStore((s) => s.setCurrentTime)
  const addTrackWithClip = useProjectStore((s) => s.addTrackWithClip)
  const addMidiTrack = useProjectStore((s) => s.addMidiTrack)
  const attachBufferToClip = useProjectStore((s) => s.attachBufferToClip)
  const splitClipAt = useProjectStore((s) => s.splitClipAt)
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const isRecording = useProjectStore((s) => s.isRecording)
  const setRecording = useProjectStore((s) => s.setRecording)
  const showLevelMeters = useProjectStore((s) => s.ui.showLevelMeters)
  const view = useProjectStore((s) => s.ui.view)
  const setView = useProjectStore((s) => s.setView)
  // L8: transport / 节拍器
  const tempo = useProjectStore((s) => s.project.tempo)
  const timeSig = useProjectStore((s) => s.project.timeSignature)
  const key = useProjectStore((s) => s.project.key)
  const metronomeEnabled = useProjectStore((s) => s.project.metronomeEnabled === true)
  const setProjectTempo = useProjectStore((s) => s.setProjectTempo)
  const setProjectTimeSignature = useProjectStore((s) => s.setProjectTimeSignature)
  const setProjectKey = useProjectStore((s) => s.setProjectKey)
  const toggleMetronome = useProjectStore((s) => s.toggleMetronome)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [recorder, setRecorder] = useState<Recorder | null>(null)
  const [recElapsed, setRecElapsed] = useState(0)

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
      const audioBuf = await engine.loadWav(buf, meta.filePath, meta.fileName)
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
      await engine.play(state.project.tracks, state.project.clips, state.currentTime, {
        tempoBpm: state.project.tempo,
        timeSig: state.project.timeSignature,
      })
      setPlaying(true)
      setPaused(false)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handlePause = async () => {
    const engine = getAudioEngine()
    const state = useProjectStore.getState()
    if (isPaused) {
      await engine.resume(state.project.tracks, state.project.clips)
      setPaused(false)
      setPlaying(true)
    } else {
      await engine.pause()
      setPaused(true)
    }
  }

  const handleStop = () => {
    getAudioEngine().stop()
    setPlaying(false)
    setPaused(false)
  }

  const handleRewind = () => {
    setCurrentTime(0)
    const state = useProjectStore.getState()
    void getAudioEngine().seek(state.project.tracks, state.project.clips, 0)
  }

  const handleJumpEnd = () => {
    const state = useProjectStore.getState()
    let max = 0
    for (const c of state.project.clips) {
      const end = c.startTime + c.duration
      if (end > max) max = end
    }
    setCurrentTime(max)
    void getAudioEngine().seek(state.project.tracks, state.project.clips, max)
  }

  const handleSplit = () => {
    if (!currentClipId) {
      setError('Select a clip first')
      return
    }
    splitClipAt(currentClipId, currentTime)
  }

  const handleAddMidiTrack = () => {
    addMidiTrack()
  }

  const handleRec = async () => {
    if (isRecording) {
      // stop
      try {
        const buffer = await recorder!.stop()
        if (buffer) {
          const state = useProjectStore.getState()
          const engine = getAudioEngine()
          // 找最近一个 audio track，没有就建
          let targetTrack = state.project.tracks.find((t) => t.kind === 'audio')
          if (!targetTrack) {
            targetTrack = state.addTrackWithClip('Recording', '__rec', buffer.duration)
            // 把 track 的 kind 强制 audio
          }
          // 用 newId 作为 filePath
          const newId = `rec_${Date.now().toString(36)}`
          engine.setBuffer(newId, buffer, 'recording')
          const clip = createClip(targetTrack.id, 'recording', newId, buffer.duration, state.currentTime)
          useProjectStore.setState((s) => ({
            project: { ...s.project, clips: [...s.project.clips, { ...clip, buffer }] },
          }))
          useProjectStore.getState().commit('recording')
        }
        await recorder!.dispose()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
      setRecorder(null)
      setRecording(false)
      setRecElapsed(0)
    } else {
      try {
        const r = new Recorder()
        await r.start({
          onTick: (s) => setRecElapsed(s),
        })
        setRecorder(r)
        setRecording(true)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }
  }

  useEffect(() => {
    return () => {
      if (recorder) void recorder.dispose()
    }
  }, [recorder])

  return (
    <div className="transport-bar">
      <div className="title">mondo</div>
      <button onClick={handleRewind} title="Jump to start">⏮</button>
      <button onClick={handleJumpEnd} title="Jump to end">⏭</button>
      {isPaused ? (
        <button className="primary" onClick={handlePause} disabled={loading}>
          ▶ Resume
        </button>
      ) : isPlaying ? (
        <button onClick={handlePause}>‖ Pause</button>
      ) : (
        <button className="primary" onClick={handlePlay} disabled={loading}>
          ▶ Play
        </button>
      )}
      <button onClick={handleStop}>■ Stop</button>
      <button onClick={handleOpen} disabled={loading}>
        {loading ? 'Loading...' : 'Open WAV'}
      </button>
      <button onClick={handleSplit} title="Split selected clip at playhead">
        ✂ Split
      </button>
      <button onClick={handleAddMidiTrack} title="Add empty MIDI track">
        ＋ MIDI
      </button>
      <button
        onClick={handleRec}
        className={isRecording ? 'recording' : ''}
        title={isRecording ? `Stop recording (${recElapsed.toFixed(1)}s)` : 'Start recording'}
      >
        {isRecording ? `■ Rec ${recElapsed.toFixed(1)}s` : '● Rec'}
      </button>

      <div className="timecode">{formatTimecode(currentTime)}</div>

      <div className="spacer" />

      <div className="transport-controls">
        <input
          type="number"
          className="tempo-input"
          value={tempo}
          min={20}
          max={300}
          onChange={(e) => {
            const v = Number(e.target.value)
            if (Number.isFinite(v)) setProjectTempo(v)
          }}
          title="Tempo (BPM)"
        />
        <span className="bpm-label">BPM</span>

        <select
          className="time-sig-select"
          value={timeSig}
          onChange={(e) => setProjectTimeSignature(e.target.value as typeof timeSig)}
          title="Time Signature"
        >
          {TIME_SIGNATURES.map((ts) => (
            <option key={ts} value={ts}>{ts}</option>
          ))}
        </select>

        <select
          className="key-root-select"
          value={key.root}
          onChange={(e) =>
            setProjectKey({ root: e.target.value as typeof key.root, mode: key.mode })
          }
          title="Key Root"
        >
          {KEY_ROOTS.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
        <select
          className="key-mode-select"
          value={key.mode}
          onChange={(e) =>
            setProjectKey({ root: key.root, mode: e.target.value as typeof key.mode })
          }
          title="Key Mode"
        >
          <option value="major">Maj</option>
          <option value="minor">Min</option>
        </select>

        <button
          className={`metro-btn ${metronomeEnabled ? 'metro-on' : 'metro-off'}`}
          onClick={toggleMetronome}
          title="Toggle Metronome (M)"
        >
          {metronomeEnabled ? 'Metronome ON' : 'Metronome OFF'}
        </button>
      </div>

      <div className="view-switch">
        <button
          className={view === 'arrange' ? 'active' : ''}
          onClick={() => setView('arrange')}
          title="Arrange View"
        >Arrange</button>
        <button
          className={view === 'detail' ? 'active' : ''}
          onClick={() => setView('detail')}
          title="Detail View"
        >Detail</button>
        <button
          className={view === 'mixer' ? 'active' : ''}
          onClick={() => setView('mixer')}
          title="Mixer View"
        >Mixer</button>
      </div>

      {showLevelMeters && <LevelMeter />}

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