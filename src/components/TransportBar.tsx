import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { LevelMeter } from './LevelMeter'
import { Recorder } from '../audio/Recorder'
import { detailClipContext, playDetailClip, seekDetailClip } from '../audio/detailTransport'
import { createClip, TIME_SIGNATURES, KEY_ROOTS } from '../audio/Clip'

export function TransportBar() {
  const isPlaying = useProjectStore((s) => s.isPlaying)
  const isPaused = useProjectStore((s) => s.isPaused)
  const setPlaying = useProjectStore((s) => s.setPlaying)
  const setPaused = useProjectStore((s) => s.setPaused)
  const currentTime = useProjectStore((s) => s.currentTime)
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const setCurrentTime = useProjectStore((s) => s.setCurrentTime)
  const isRecording = useProjectStore((s) => s.isRecording)
  const setRecording = useProjectStore((s) => s.setRecording)
  const showLevelMeters = useProjectStore((s) => s.ui.showLevelMeters)
  const view = useProjectStore((s) => s.ui.view)
  const setView = useProjectStore((s) => s.setView)
  const tempo = useProjectStore((s) => s.project.tempo)
  const timeSig = useProjectStore((s) => s.project.timeSignature)
  const key = useProjectStore((s) => s.project.key)
  const setProjectTempo = useProjectStore((s) => s.setProjectTempo)
  const setProjectTimeSignature = useProjectStore((s) => s.setProjectTimeSignature)
  const setProjectKey = useProjectStore((s) => s.setProjectKey)
  const soloCount = useProjectStore((s) => s.project.tracks.filter((t) => t.solo).length)
  const unsoloAll = useProjectStore((s) => s.unsoloAll)

  const [error, setError] = useState<string | null>(null)
  const [recorder, setRecorder] = useState<Recorder | null>(null)
  const [recElapsed, setRecElapsed] = useState(0)
  const recStartRef = useRef(0)
  const recTrimRef = useRef(0)
  const countInTimerRef = useRef<number | null>(null)

  const handlePlay = async () => {
    if (view === 'detail') {
      await playDetailClip()
      return
    }
    const state = useProjectStore.getState()
    const engine = getAudioEngine()
    try {
      await engine.play(state.project.tracks, state.project.clips, state.currentTime, {
        tempoBpm: state.project.tempo,
        timeSig: state.project.timeSignature,
        loopStart: state.loopStart,
        loopEnd: state.loopEnd,
      })
      setPlaying(true)
      setPaused(false)
      state.setPlayStartMarker(state.currentTime)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handlePause = async () => {
    const engine = getAudioEngine()
    const state = useProjectStore.getState()
    if (view === 'detail') {
      if (engine.isPlaying) {
        await engine.pause()
        setPaused(true)
        setPlaying(false)
      } else {
        await playDetailClip()
      }
      return
    }
    if (isPlaying) {
      await engine.pause()
      setPaused(true)
      setPlaying(false)
    } else {
      await engine.play(state.project.tracks, state.project.clips, state.currentTime, {
        tempoBpm: state.project.tempo,
        timeSig: state.project.timeSignature,
        loopStart: state.loopStart,
        loopEnd: state.loopEnd,
      })
      setPaused(false)
      setPlaying(true)
      state.setPlayStartMarker(state.currentTime)
    }
  }

  const handleStop = () => {
    const engine = getAudioEngine()
    const t = engine.getCurrentTime()
    engine.stop()
    setCurrentTime(t)
    setPlaying(false)
    setPaused(false)
  }

  const handleRewind = () => {
    const state = useProjectStore.getState()
    if (view === 'detail') {
      seekDetailClip(0)
      return
    }
    state.setCurrentTime(0)
    state.setPaused(false)
    state.clearPlayStartMarker()
    void getAudioEngine().seek(state.project.tracks, state.project.clips, 0)
  }

  const handleJumpEnd = () => {
    const state = useProjectStore.getState()
    if (view === 'detail') {
      const ctx = detailClipContext()
      if (ctx) seekDetailClip(ctx.clip.duration)
      return
    }
    let max = 0
    for (const c of state.project.clips) {
      const end = c.startTime + c.duration
      if (end > max) max = end
    }
    state.setCurrentTime(max)
    state.setPaused(false)
    state.clearPlayStartMarker()
    void getAudioEngine().seek(state.project.tracks, state.project.clips, max)
  }

  const handleNudge = (direction: -1 | 1, fine = false) => {
    const state = useProjectStore.getState()
    const beatsPerBar = Math.max(1, parseInt(state.project.timeSignature.split('/')[0] ?? '4', 10))
    const barSec = (60 / Math.max(1, state.project.tempo)) * beatsPerBar
    const delta = fine ? 1 : barSec
    if (view === 'detail') {
      const ctx = detailClipContext()
      if (ctx) seekDetailClip(state.currentTime - ctx.clip.startTime + direction * delta)
      return
    }
    let maxEnd = 0
    for (const c of state.project.clips) {
      maxEnd = Math.max(maxEnd, c.startTime + c.duration)
    }
    const target = Math.max(0, Math.min(maxEnd || Number.POSITIVE_INFINITY, state.currentTime + direction * delta))
    state.setCurrentTime(target)
    state.setPaused(false)
    state.clearPlayStartMarker()
    void getAudioEngine().seek(state.project.tracks, state.project.clips, target)
  }

  const handleRec = async () => {
    const engine = getAudioEngine()
    if (isRecording) {
      if (countInTimerRef.current !== null) {
        window.clearTimeout(countInTimerRef.current)
        countInTimerRef.current = null
      }
      try {
        const raw = recorder ? await recorder.stop() : null
        const buffer = raw ? trimRecordedBuffer(raw, recTrimRef.current) : null
        const state = useProjectStore.getState()
        const armed =
          state.project.tracks.find((t) => t.kind === 'audio' && t.armed) ??
          state.project.tracks.find((t) => t.kind === 'audio')
        if (buffer && armed) {
          const newId = `rec_${Date.now().toString(36)}`
          engine.setBuffer(newId, buffer, 'recording')
          const startSec = recStartRef.current
          const clip = {
            ...createClip(armed.id, '录音', newId, buffer.duration, startSec),
            buffer,
            fadeIn: 0.01,
            fadeOut: 0.01,
          }
          useProjectStore.setState((s) => ({
            project: { ...s.project, clips: [...s.project.clips, clip] },
          }))
          useProjectStore.getState().selectClip(clip.id)
          useProjectStore.getState().commit('recording')
        }
        if (recorder) await recorder.dispose()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
      engine.stop()
      setPlaying(false)
      setPaused(false)
      setRecorder(null)
      setRecording(false)
      setRecElapsed(0)
      return
    }

    const state = useProjectStore.getState()
    const armed = state.project.tracks.find((t) => t.kind === 'audio' && t.armed)
    if (!armed) {
      setError('请先在轨道头按 R 给一条音频轨录音预备')
      return
    }

    try {
      engine.stop()
      setPlaying(false)
      setPaused(false)
      const ctx = engine.ensureContext()
      const r = new Recorder()
      await r.prepare({ context: ctx, onTick: setRecElapsed })
      setRecorder(r)
      setRecording(true)
      recStartRef.current = state.currentTime

      const beatsPerBar = Math.max(1, parseInt(state.project.timeSignature.split('/')[0] ?? '4', 10))
      const secPerBeat = 60 / Math.max(1, state.project.tempo)
      const countInSec = beatsPerBar * secPerBeat
      const clickAt = ctx.currentTime + 0.1
      for (let i = 0; i < beatsPerBar; i++) {
        engine.playClickAt(clickAt + i * secPerBeat, i === 0)
      }

      countInTimerRef.current = window.setTimeout(() => {
        countInTimerRef.current = null
        r.startCapture()
        const captureStart = r.captureStartCtxTime
        const s = useProjectStore.getState()
        void engine
          .play(s.project.tracks, s.project.clips, recStartRef.current, {
            tempoBpm: s.project.tempo,
            timeSig: s.project.timeSignature,
            loopStart: null,
            loopEnd: null,
          })
          .then(() => {
            recTrimRef.current = Math.max(
              0,
              engine.getScheduledStartCtxTime() - captureStart,
            )
            useProjectStore.getState().setPlaying(true)
          })
          .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      }, Math.max(50, (countInSec + 0.1) * 1000))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setRecording(false)
      setRecorder(null)
    }
  }

  useEffect(() => {
    return () => {
      if (countInTimerRef.current !== null) window.clearTimeout(countInTimerRef.current)
      if (recorder) void recorder.dispose()
    }
  }, [recorder])

  const detailClip =
    view === 'detail'
      ? useProjectStore.getState().project.clips.find((c) => c.id === currentClipId)
      : undefined
  const displayTime = detailClip
    ? Math.max(0, Math.min(detailClip.duration, currentTime - detailClip.startTime))
    : currentTime

  return (
    <div className="transport-bar">
      <div className="transport-brand">Mondo</div>

      <div className="transport-group">
        <button className="transport-btn" onClick={handleRewind} title="回到开头（Home）">
          ⏮
        </button>
        <button
          className="transport-btn"
          onClick={(e) => handleNudge(-1, e.shiftKey)}
          title="后退一小节（按住 Shift 退 1 秒）"
        >
          ⏪
        </button>
        {isPaused ? (
          <button className="transport-btn primary" onClick={handlePause} title="继续播放">
            ▶
          </button>
        ) : isPlaying ? (
          <button className="transport-btn" onClick={handlePause} title="暂停（空格）">
            ‖
          </button>
        ) : (
          <button className="transport-btn primary" onClick={handlePlay} title="播放（空格）">
            ▶
          </button>
        )}
        <button
          className="transport-btn"
          onClick={(e) => handleNudge(1, e.shiftKey)}
          title="前进一小节（按住 Shift 前进 1 秒）"
        >
          ⏩
        </button>
        <button className="transport-btn" onClick={handleJumpEnd} title="跳到结尾（End）">
          ⏭
        </button>
        <span className="transport-sep" />
        <button className="transport-btn" onClick={handleStop} title="停止">
          ■
        </button>
        <button
          className={`transport-btn rec ${isRecording ? 'on' : ''}`}
          onClick={handleRec}
          title={isRecording ? `停止录音 ${recElapsed.toFixed(1)}s` : '录音'}
        >
          ●
        </button>
        {soloCount > 0 && (
          <button
            className="transport-btn solo-indicator"
            onClick={unsoloAll}
            title="当前有轨道处于 Solo；其他未 Solo 轨会静音。点击取消全部独奏。"
          >
            SOLO {soloCount}
          </button>
        )}
      </div>

      <div className="transport-position">
        <div className="bars" title={view === 'detail' ? '片段内时间' : '绝对时间'}>
          {formatSeconds(displayTime)}
        </div>
        <div className="seconds" title={view === 'detail' ? '片段内 小节 . 拍 . tick' : '小节 . 拍 . tick'}>
          {formatBarsBeats(displayTime, tempo, timeSig)}
        </div>
      </div>

      <div className="transport-spacer" />

      <label className="transport-field">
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
          title="速度（BPM）"
        />
        <span>BPM</span>
      </label>

      <select
        className="transport-select"
        value={timeSig}
        onChange={(e) => setProjectTimeSignature(e.target.value as typeof timeSig)}
        title="拍号"
      >
        {TIME_SIGNATURES.map((ts) => (
          <option key={ts} value={ts}>{ts}</option>
        ))}
      </select>

      <select
        className="transport-select"
        value={key.root}
        onChange={(e) => setProjectKey({ root: e.target.value as typeof key.root, mode: key.mode })}
        title="调性"
      >
        {KEY_ROOTS.map((r) => (
          <option key={r} value={r}>{r}</option>
        ))}
      </select>

      <select
        className="transport-select"
        value={key.mode}
        onChange={(e) => setProjectKey({ root: key.root, mode: e.target.value as typeof key.mode })}
        title="大调 / 小调"
      >
        <option value="major">大调</option>
        <option value="minor">小调</option>
      </select>

      <div className="transport-spacer" />

      <div className="view-switch">
        <button className={view === 'arrange' ? 'active' : ''} onClick={() => setView('arrange')}>
          编排
        </button>
        <button className={view === 'detail' ? 'active' : ''} onClick={() => setView('detail')}>
          编辑器
        </button>
      </div>

      {showLevelMeters && <LevelMeter />}
      {error && <span className="transport-error">{error}</span>}
    </div>
  )
}

function formatBarsBeats(t: number, tempo: number, timeSig: string): string {
  const secPerBeat = 60 / Math.max(1, tempo)
  const beatsPerBar = Math.max(1, parseInt(timeSig.split('/')[0] ?? '4', 10))
  const totalBeats = Math.max(0, t) / secPerBeat
  const bar = Math.floor(totalBeats / beatsPerBar) + 1
  const beat = Math.floor(totalBeats % beatsPerBar) + 1
  const tick = Math.floor((totalBeats % 1) * 960)
  return `${bar}.${beat}.${tick.toString().padStart(3, '0')}`
}

function formatSeconds(t: number): string {
  const m = Math.floor(t / 60)
  const s = Math.floor(t % 60)
  const ms = Math.floor((t % 1) * 1000)
  return `${m}:${s.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`
}

/** 丢掉录音开头的一小段（capture 起点到 transport 实际发声点）。 */
function trimRecordedBuffer(buffer: AudioBuffer, offsetSec: number): AudioBuffer {
  if (offsetSec <= 0.001) return buffer
  const start = Math.min(buffer.length - 1, Math.floor(offsetSec * buffer.sampleRate))
  if (start <= 0) return buffer
  const ctx = getAudioEngine().ensureContext()
  const length = Math.max(1, buffer.length - start)
  const out = ctx.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate)
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    out.copyToChannel(buffer.getChannelData(ch).subarray(start), ch)
  }
  return out
}
