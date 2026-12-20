import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { LevelMeter } from './LevelMeter'
import { Recorder } from '../audio/Recorder'
import {
  audioInputDeviceLabel,
  isLoopbackInputDeviceId,
} from '../audio/audioInput'
import { useAudioInputDevices } from '../audio/useAudioInputDevices'
import { useRecordingPreviewStore } from '../state/recordingPreviewStore'
import { detailClipContext, playDetailClip, seekDetailClip } from '../audio/detailTransport'
import { playScoreClip, scoreClipContext, seekScoreClip } from '../audio/scoreTransport'
import { createClip, TIME_SIGNATURES, KEY_ROOTS } from '../audio/Clip'

// 录音实时反馈 + 每轨输入设备 + 可清空 BPM 输入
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
  const [tempoDraft, setTempoDraft] = useState(String(tempo))
  const [tempoEditing, setTempoEditing] = useState(false)

  useEffect(() => {
    if (!tempoEditing) setTempoDraft(String(tempo))
  }, [tempo, tempoEditing])

  const commitTempoDraft = () => {
    const raw = tempoDraft.trim()
    const parsed = raw === '' ? Number.NaN : Number(raw)
    const previous = useProjectStore.getState().project.tempo
    if (!Number.isFinite(parsed) || parsed < 20 || parsed > 300) {
      setTempoDraft(String(previous))
      return
    }
    setProjectTempo(parsed)
    setTempoDraft(String(useProjectStore.getState().project.tempo))
  }
  const inputDevices = useAudioInputDevices()
  const armedAudioTrack = useProjectStore((s) =>
    s.project.tracks.find((t) => t.kind === 'audio' && t.armed),
  )
  const armedInputLabel = armedAudioTrack
    ? audioInputDeviceLabel(armedAudioTrack.inputDeviceId, inputDevices)
    : null
  const recordingDeviceRef = useRef<string | undefined>(undefined)
  const recStartRef = useRef(0)
  const recTrimRef = useRef(0)
  const countInTimerRef = useRef<number | null>(null)

  const handlePlay = async () => {
    if (view === 'performance') return
    if (view === 'detail') {
      await playDetailClip()
      return
    }
    if (view === 'score') {
      try {
        await playScoreClip()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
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
    if (view === 'performance') return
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
    if (view === 'score') {
      if (engine.isPlaying) {
        await engine.pause()
        setPaused(true)
        setPlaying(false)
      } else {
        try {
          await playScoreClip()
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
        }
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
    if (view === 'score') {
      const ctx = scoreClipContext()
      if (ctx) seekScoreClip(ctx.clip.startTime)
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
    if (view === 'score') {
      const ctx = scoreClipContext()
      if (ctx) seekScoreClip(ctx.clip.startTime + ctx.clip.duration)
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
    if (view === 'score') {
      seekScoreClip(state.currentTime + direction * delta)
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
          const clipName = '录音'
          const clip = {
            ...createClip(armed.id, clipName, newId, buffer.duration, startSec),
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
      useRecordingPreviewStore.getState().clear()
      return
    }

    const state = useProjectStore.getState()
    const armed = state.project.tracks.find((t) => t.kind === 'audio' && t.armed)
    if (!armed) {
      setError('请先在轨道头按 R 给一条音频轨录音预备')
      return
    }

    let pendingRecorder: Recorder | null = null
    try {
      setError(null)
      engine.stop()
      setPlaying(false)
      setPaused(false)
      const ctx = engine.ensureContext()
      const deviceId = armed.inputDeviceId
      const useLoopback = isLoopbackInputDeviceId(deviceId)
      recordingDeviceRef.current = deviceId
      recStartRef.current = state.currentTime
      recTrimRef.current = 0
      const r = new Recorder()
      pendingRecorder = r
      // 先触发输入授权/系统回环请求（保留点击手势），再等待 AudioContext 恢复
      await r.prepare({
        context: ctx,
        onTick: (elapsed) => {
          setRecElapsed(elapsed)
          if (useLoopback) {
            // 回环输入不播放工程，仍推进播放头/时间显示，提供实时录音反馈
            useProjectStore.getState().setCurrentTime(recStartRef.current + elapsed)
          }
          useRecordingPreviewStore.getState().setElapsed(elapsed)
        },
        onPeak: (peak) => useRecordingPreviewStore.getState().pushPeak(peak),
        deviceId,
        channelCount: 2,
      })
      if (ctx.state === 'suspended') await ctx.resume()
      setRecorder(r)
      setRecording(true)
      useRecordingPreviewStore.getState().start(armed.id, recStartRef.current)

      if (useLoopback) {
        // Windows 回环虚拟输入：直接捕获系统输出，不播放预备拍/工程，避免把自身输出再录进去
        r.startCapture()
        return
      }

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
      if (pendingRecorder) void pendingRecorder.dispose()
      setError(e instanceof Error ? e.message : String(e))
      setRecording(false)
      setRecorder(null)
      useRecordingPreviewStore.getState().clear()
    }
  }

  useEffect(() => {
    return () => {
      if (countInTimerRef.current !== null) window.clearTimeout(countInTimerRef.current)
      if (recorder) void recorder.dispose()
    }
  }, [recorder])

  // 仅在组件真正卸载时清理录音预览；不能在 recorder 状态切换时清，否则刚开始录音预览就被清空
  useEffect(() => {
    return () => {
      useRecordingPreviewStore.getState().clear()
    }
  }, [])

  const detailClip =
    view === 'detail' || view === 'score'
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
          title={
            isRecording
              ? `停止录音 ${recElapsed.toFixed(1)}s`
              : armedInputLabel
                ? `开始录音（输入：${armedInputLabel}）`
                : '录音（先在音频轨头按 R 预备并选择输入设备）'
          }
          data-record-input-device={isRecording ? recordingDeviceRef.current ?? '' : armedAudioTrack?.inputDeviceId ?? ''}
        >
          ●
        </button>
        {isRecording && (
          <span className="transport-rec-status" data-recording-indicator>
            ● REC {recElapsed.toFixed(1)}s
          </span>
        )}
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
        <div className="bars" title={view === 'detail' || view === 'score' ? '片段内时间' : '绝对时间'}>
          {formatSeconds(displayTime)}
        </div>
        <div className="seconds" title={view === 'detail' || view === 'score' ? '片段内 小节 . 拍 . tick' : '小节 . 拍 . tick'}>
          {formatBarsBeats(displayTime, tempo, timeSig)}
        </div>
      </div>

      <div className="transport-spacer" />

      <label className="transport-field">
        <input
          type="number"
          className="tempo-input"
          value={tempoDraft}
          min={20}
          max={300}
          onFocus={() => setTempoEditing(true)}
          onChange={(e) => setTempoDraft(e.target.value)}
          onBlur={() => {
            setTempoEditing(false)
            commitTempoDraft()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.currentTarget.blur()
            } else if (e.key === 'Escape') {
              setTempoDraft(String(useProjectStore.getState().project.tempo))
              setTempoEditing(false)
              e.currentTarget.blur()
            }
          }}
          title="速度（BPM，20–300；可清空重输，回车/失焦生效，无效回退）"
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
        <button className={view === 'score' ? 'active' : ''} onClick={() => setView('score')}>
          乐谱
        </button>
        <button
          className={view === 'performance' ? 'active' : ''}
          onClick={() => setView('performance')}
        >
          演奏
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
