// 演奏工作区（B0/B1）：目标轨/临时预设、Keys/Pads 演奏面、调试模式 + Take 录制/预览/接受。
// 录制仅在用户接受 Take 时单次 commit 写入 MIDI 片段；调试/预览/拒绝均不写工程。

import { useEffect, useMemo, useRef, useState } from 'react'
import { getAudioEngine } from '../../audio/AudioEngine'
import { metronomeBeatsPerBar, normalizeMetronomePattern } from '../../audio/Metronome'
import type {
  MidiNote,
  Project,
  TimeSignature,
  TrackAutomationLane,
} from '../../audio/Clip'
import { MAX_LIVE_VOICES } from '../../audio/LiveInstrumentRuntime'
import { useProjectStore } from '../../state/projectStore'
import {
  liveInputRouter,
  type PerformanceTarget,
} from '../../performance/inputRouter'
import type {
  InstrumentPreset,
  PerformancePresetKind,
  PerformanceSource,
  PerformanceTake,
} from '../../performance/events'
import {
  describeTrackInstrument,
  PERFORMANCE_KEYBOARD_HINT,
  PERFORMANCE_KEYBOARD_SEMITONES,
  presetSurfaceLabel,
  previewTrackForPreset,
  stringsLayoutForPreset,
  type StringsLayout,
} from '../../performance/presets'
import { buildPerformancePresetCatalog } from '../../performance/presetCatalog'
import {
  buildDiatonicChords,
  scalePitchClassesForProjectKey,
} from '../../performance/assist'
import { PerformanceTakeRecorder } from '../../performance/recorder'
import { convertTakeToMidiNotes, takeClipDuration } from '../../performance/take'
import {
  STEP_GRID_OPTIONS,
  StepInputController,
  type StepGrid,
  type StepInputSnapshot,
} from '../../performance/stepInput'
import {
  addRetainedTake,
  isStepTake,
  MAX_RETAINED_TAKES,
  removeRetainedTake,
  selectRetainedTake,
  type RetainedTakeEntry,
} from '../../performance/takeLibrary'
import {
  PerformanceAutomationRecorder,
  type PerformanceAutomationTake,
} from '../../performance/automationRecorder'
import { AutomationDialog } from './AutomationDialog'
import { liveMidiInput, midiInputStatusText } from '../../performance/midiInput'
import {
  MidiClockTracker,
  type MidiClockSnapshot,
} from '../../performance/midiClock'
import type { MidiClockMessage } from '../../performance/midiMessages'
import {
  COMMON_CC_LABELS,
  defaultControllerMappings,
  findControllerMappingConflicts,
  normalizeControllerMappings,
  type ControllerMapping,
} from '../../performance/controllerMapping'
import { KeysSurface } from './KeysSurface'
import { PadsSurface } from './PadsSurface'
import { StringsSurface } from './StringsSurface'
import { AssistBar } from './AssistBar'
import { TakePreviewCard } from './TakePreviewCard'

type SurfaceTab = 'keys' | 'pads' | 'strings'

interface LatchedNote {
  rawPitch: number
  pointerId: string
  transpose: boolean
  source: PerformanceSource
  kind: string
}

interface HeldChord {
  degree: number
  notes: Array<{ pitch: number; pointerId: string }>
}
type RecordPhase = 'idle' | 'countin' | 'recording'

interface RecordSession {
  targetTrackId: string
  preset: InstrumentPreset
  tempo: number
  timeSig: TimeSignature
  startTime: number
  targetLabel: string
  loopLength: number | null
  /** B4 循环叠录：多遍录制直到手动停止，后续遍监听已录层 */
  overdub: boolean
  /** B4 Punch 区间替换：复用循环起止单遍录制，接受时替换目标轨区间内旧音符 */
  punch: boolean
  createdAtSec: number
}

interface AcceptedInfo {
  clipId: string
  clipName: string
  trackName: string
  createdTrack: boolean
  punchRange?: { startTime: number; endTime: number }
  punchRemovedNotes?: number
  punchTrimmedNotes?: number
}

function presetKindLabel(kind: PerformancePresetKind): string {
  switch (kind) {
    case 'drumKit':
      return '鼓组'
    case 'sampler':
      return '采样器'
    case 'sf2':
      return 'SF2 音色'
    default:
      return '内置合成器'
  }
}

function isTextEntryTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName.toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  return Boolean(target.closest('.assistant-panel, .modal-backdrop'))
}

/** 录制期间覆盖节拍器配置（不写工程字段）；停止后恢复为工程当前设置。 */
function applyRecordingMetronome(enabled: boolean, project: Project): void {
  getAudioEngine().setMetronomeConfig({
    enabled,
    pattern: normalizeMetronomePattern(project.metronomePattern, project.timeSignature),
    sound: project.metronomeSound ?? 'beep',
    gain: project.metronomeGain ?? 0.6,
  })
}

function restoreProjectMetronome(): void {
  const project = useProjectStore.getState().project
  getAudioEngine().setMetronomeConfig({
    enabled: project.metronomeEnabled === true && project.metronomeMuted !== true,
    pattern: normalizeMetronomePattern(project.metronomePattern, project.timeSignature),
    sound: project.metronomeSound ?? 'beep',
    gain: project.metronomeGain ?? 0.6,
  })
}

export function PerformanceWorkspace() {
  const tracks = useProjectStore((s) => s.project.tracks)
  const projectKey = useProjectStore((s) => s.project.key)
  const projectTempo = useProjectStore((s) => s.project.tempo)
  const projectTimeSig = useProjectStore((s) => s.project.timeSignature)
  const loopStart = useProjectStore((s) => s.loopStart)
  const loopEnd = useProjectStore((s) => s.loopEnd)
  const isPlaying = useProjectStore((s) => s.isPlaying)
  const isPaused = useProjectStore((s) => s.isPaused)
  const [surface, setSurface] = useState<SurfaceTab>('keys')
  const [stringsLayout, setStringsLayout] = useState<StringsLayout>('guitar')
  const [scaleHighlight, setScaleHighlight] = useState(false)
  const [latchOn, setLatchOn] = useState(false)
  const [activeChordDegree, setActiveChordDegree] = useState<number | null>(null)
  const [snap, setSnap] = useState(() => liveInputRouter.getSnapshot())
  const [midi, setMidi] = useState(() => liveMidiInput.getSnapshot())
  const midiClockRef = useRef<MidiClockTracker | null>(null)
  if (!midiClockRef.current) midiClockRef.current = new MidiClockTracker()
  const midiClock = midiClockRef.current
  const [clockSyncEnabled, setClockSyncEnabled] = useState(false)
  const [clockSnapshot, setClockSnapshot] = useState<MidiClockSnapshot>(() =>
    midiClock.getSnapshot(),
  )
  const [clockNotice, setClockNotice] = useState<string | null>(null)
  const [controllerMappings, setControllerMappings] = useState<ControllerMapping[]>(() =>
    defaultControllerMappings(),
  )

  const [take, setTake] = useState<PerformanceTake | null>(null)
  const [retainedTakes, setRetainedTakes] = useState<RetainedTakeEntry[]>([])
  const [recordPhase, setRecordPhase] = useState<RecordPhase>('idle')
  const [countInBars, setCountInBars] = useState<0 | 1 | 2>(1)
  const [metronomeOn, setMetronomeOn] = useState(true)
  const [playBacking, setPlayBacking] = useState(true)
  const [loopOnce, setLoopOnce] = useState(false)
  const [loopOverdub, setLoopOverdub] = useState(false)
  const [punchEnabled, setPunchEnabled] = useState(false)
  const [stepMode, setStepMode] = useState(false)
  const [stepGrid, setStepGrid] = useState<StepGrid>('1/8')
  const [stepNoteGrid, setStepNoteGrid] = useState<StepGrid>('1/8')
  const [stepVelocity, setStepVelocity] = useState(100)
  const [overdubMonitorLayers, setOverdubMonitorLayers] = useState(0)
  const [recordElapsed, setRecordElapsed] = useState(0)
  const [countInRemaining, setCountInRemaining] = useState(0)
  const [recordError, setRecordError] = useState<string | null>(null)
  const [seedNotice, setSeedNotice] = useState<string | null>(null)
  const [lastAccepted, setLastAccepted] = useState<AcceptedInfo | null>(null)
  const [autoRecording, setAutoRecording] = useState(false)
  const [autoDraft, setAutoDraft] = useState<PerformanceAutomationTake | null>(null)
  const [autoElapsed, setAutoElapsed] = useState(0)
  const [autoVolume, setAutoVolume] = useState(127)
  const [autoPan, setAutoPan] = useState(64)
  const [autoError, setAutoError] = useState<string | null>(null)
  const [autoNotice, setAutoNotice] = useState<string | null>(null)
  const [loopStartText, setLoopStartText] = useState(() =>
    loopStart !== null ? String(loopStart) : '',
  )
  const [loopEndText, setLoopEndText] = useState(() =>
    loopEnd !== null ? String(loopEnd) : '',
  )

  const phaseRef = useRef<RecordPhase>('idle')
  const mountedRef = useRef(true)
  const pendingSessionRef = useRef<RecordSession | null>(null)
  const countInTimerRef = useRef<number | null>(null)
  const autoStopTimerRef = useRef<number | null>(null)
  const countInEndsAtRef = useRef(0)
  const enginePlaybackOwnedRef = useRef(false)
  const clockPlaybackOwnedRef = useRef(false)
  const takeRef = useRef<PerformanceTake | null>(null)
  takeRef.current = take
  const autoRecordingRef = useRef(false)
  autoRecordingRef.current = autoRecording
  // B4 循环叠录：已录层监听（循环边界播放已捕获 passes，停止即释放）
  const overdubTimerRef = useRef<number | null>(null)
  const overdubHandlesRef = useRef<Array<{ stop: () => void }>>([])
  const overdubAnchorRef = useRef(0)
  const overdubNextBoundaryRef = useRef(1)
  const latchOnRef = useRef(false)
  const latchedNotesRef = useRef<Map<string, LatchedNote>>(new Map())
  const heldChordsRef = useRef<Map<string, HeldChord>>(new Map())
  const latchedChordRef = useRef<HeldChord | null>(null)
  const chordPointerSeqRef = useRef(1)

  // Recorder 延迟读取 AudioContext 时钟（只在点击录制后的手势内创建/使用上下文）
  const recorderRef = useRef<PerformanceTakeRecorder | null>(null)
  if (!recorderRef.current) {
    recorderRef.current = new PerformanceTakeRecorder(() =>
      getAudioEngine().ensureContext().currentTime,
    )
  }
  const recorder = recorderRef.current
  const stepInputRef = useRef<StepInputController | null>(null)
  if (!stepInputRef.current) {
    stepInputRef.current = new StepInputController({
      tempo: projectTempo,
      stepGrid: '1/8',
      noteGrid: '1/8',
      velocity: 100,
    })
  }
  const stepInput = stepInputRef.current
  const [stepSnapshot, setStepSnapshot] = useState<StepInputSnapshot>(() =>
    stepInput.getSnapshot(),
  )
  const stepTakeIdRef = useRef<string | null>(null)
  const automationRecorderRef = useRef<PerformanceAutomationRecorder | null>(null)
  if (!automationRecorderRef.current) {
    automationRecorderRef.current = new PerformanceAutomationRecorder()
  }
  const automationRecorder = automationRecorderRef.current

  const updatePhase = (phase: RecordPhase) => {
    phaseRef.current = phase
    setRecordPhase(phase)
  }
  const phaseIs = (phase: RecordPhase): boolean => phaseRef.current === phase

  const midiTracks = useMemo(
    () => tracks.filter((track) => track.kind === 'midi'),
    [tracks],
  )
  const trackSignature = useMemo(
    () =>
      midiTracks
        .map(
          (track) =>
            `${track.id}:${track.drumKit ? 'drum' : ''}:${track.sampler?.sampleName ?? ''}:${
              track.instrument?.source ?? ''
            }:${track.instrument?.program ?? ''}`,
        )
        .join('|'),
    [midiTracks],
  )
  const validLoopRange =
    loopStart !== null &&
    loopEnd !== null &&
    Number.isFinite(loopStart) &&
    Number.isFinite(loopEnd) &&
    loopEnd - loopStart >= 0.25

  const diatonicChords = useMemo(
    () => buildDiatonicChords(projectKey),
    [projectKey.root, projectKey.mode],
  )
  const scalePitchClasses = useMemo(
    () => scalePitchClassesForProjectKey(projectKey),
    [projectKey.root, projectKey.mode],
  )
  const presetCatalog = useMemo(() => buildPerformancePresetCatalog({ tracks }), [tracks])

  // ===== B3 音符/和弦 Latch 与滑音/闷音共享处理 =====
  const releaseChordNotes = (chord: HeldChord) => {
    for (const note of chord.notes) {
      liveInputRouter.noteOff('touch', note.pitch, { pointerId: note.pointerId })
    }
  }

  /** 释放所有 Latch 保持的音符与和弦（通过路由发出 noteOff，录制中会记录抬手）。 */
  const releaseLatchedNotes = () => {
    for (const entry of latchedNotesRef.current.values()) {
      liveInputRouter.noteOff(entry.source, entry.rawPitch, {
        pointerId: entry.pointerId,
        transpose: entry.transpose,
      })
    }
    latchedNotesRef.current.clear()
    if (latchedChordRef.current) {
      releaseChordNotes(latchedChordRef.current)
      latchedChordRef.current = null
      if (mountedRef.current) setActiveChordDegree(null)
    }
  }

  /** 只清空本地 Latch/按住和弦跟踪（随后由 router.allNotesOff 统一发 noteOff）。 */
  const clearLatchedTracking = () => {
    latchedNotesRef.current.clear()
    heldChordsRef.current.clear()
    latchedChordRef.current = null
    if (mountedRef.current) setActiveChordDegree(null)
  }

  const handleSurfaceNoteOn = (
    kind: string,
    source: PerformanceSource,
    rawPitch: number,
    velocity: number,
    pointerId: string,
    transpose = true,
  ) => {
    const key = `${kind}:${transpose ? 't' : 'n'}:${rawPitch}`
    if (latchOnRef.current) {
      const existing = latchedNotesRef.current.get(key)
      if (existing) {
        liveInputRouter.noteOff(existing.source, existing.rawPitch, {
          pointerId: existing.pointerId,
          transpose: existing.transpose,
        })
        latchedNotesRef.current.delete(key)
        return
      }
      const latchedPointer = `${pointerId}:latch:${kind}`
      liveInputRouter.noteOn(source, rawPitch, velocity, {
        pointerId: latchedPointer,
        transpose,
      })
      latchedNotesRef.current.set(key, {
        rawPitch,
        pointerId: latchedPointer,
        transpose,
        source,
        kind,
      })
      return
    }
    liveInputRouter.noteOn(source, rawPitch, velocity, { pointerId, transpose })
  }

  const handleSurfaceNoteOff = (
    source: PerformanceSource,
    rawPitch: number,
    pointerId: string,
    transpose = true,
  ) => {
    if (latchOnRef.current) return
    liveInputRouter.noteOff(source, rawPitch, { pointerId, transpose })
  }

  const handleToggleLatch = () => {
    const next = !latchOnRef.current
    if (!next) releaseLatchedNotes()
    latchOnRef.current = next
    setLatchOn(next)
  }

  const handlePanic = () => {
    clearLatchedTracking()
    liveMidiInput.resetPerformanceState()
    liveInputRouter.allNotesOff()
  }

  const changeSurface = (next: SurfaceTab) => {
    if (next === surface) return
    clearLatchedTracking()
    liveInputRouter.allNotesOff()
    setSurface(next)
  }

  const startChordNotes = (degree: number, token: string): HeldChord | null => {
    const chord = diatonicChords.find((item) => item.degree === degree)
    if (!chord) return null
    const notes = chord.pitches.map((pitch, index) => {
      const pointerId = `chord:${degree}:${token}:${index}`
      liveInputRouter.noteOn('touch', pitch, 96, { pointerId })
      return { pitch, pointerId }
    })
    return { degree, notes }
  }

  const handleChordDown = (degree: number, pointerId: string) => {
    if (latchOnRef.current) {
      const existing = latchedChordRef.current
      if (existing && existing.degree === degree) {
        releaseChordNotes(existing)
        latchedChordRef.current = null
        setActiveChordDegree(null)
        return
      }
      if (existing) {
        releaseChordNotes(existing)
        latchedChordRef.current = null
      }
      const chord = startChordNotes(degree, `latch${++chordPointerSeqRef.current}`)
      if (chord) {
        latchedChordRef.current = chord
        setActiveChordDegree(degree)
      }
      return
    }
    if (heldChordsRef.current.has(pointerId)) return
    const chord = startChordNotes(degree, `p${pointerId}`)
    if (chord) heldChordsRef.current.set(pointerId, chord)
  }

  const handleChordUp = (_degree: number, pointerId: string) => {
    if (latchOnRef.current) return
    const held = heldChordsRef.current.get(pointerId)
    if (!held) return
    heldChordsRef.current.delete(pointerId)
    releaseChordNotes(held)
  }

  const clearRecordTimers = () => {
    if (countInTimerRef.current !== null) {
      window.clearTimeout(countInTimerRef.current)
      countInTimerRef.current = null
    }
    if (autoStopTimerRef.current !== null) {
      window.clearTimeout(autoStopTimerRef.current)
      autoStopTimerRef.current = null
    }
  }

  const stopOverdubMonitorOutputs = (resetLayers = true) => {
    if (overdubTimerRef.current !== null) {
      window.clearTimeout(overdubTimerRef.current)
      overdubTimerRef.current = null
    }
    for (const handle of overdubHandlesRef.current) {
      try {
        handle.stop()
      } catch {
        /* ignore */
      }
    }
    overdubHandlesRef.current = []
    overdubAnchorRef.current = 0
    overdubNextBoundaryRef.current = 1
    if (resetLayers && mountedRef.current) setOverdubMonitorLayers(0)
  }

  function scheduleOverdubMonitorPass() {
    const session = pendingSessionRef.current
    if (!session || !session.overdub || session.loopLength === null || !phaseIs('recording')) {
      return
    }
    const engine = getAudioEngine()
    const ctx = engine.ensureContext()
    const loopLength = session.loopLength
    const boundaryIndex = overdubNextBoundaryRef.current
    const boundaryCtxTime = overdubAnchorRef.current + boundaryIndex * loopLength
    const snapshot = recorder.peek()
    if (snapshot) {
      const includedPasses = Array.from({ length: boundaryIndex }, (_, index) => index)
      const monitorNotes = convertTakeToMidiNotes(snapshot, {
        quantize: 'off',
        loopPassIndices: includedPasses,
      }).notes
      if (monitorNotes.length > 0) {
        const tracksNow = useProjectStore.getState().project.tracks
        const existing = session.targetTrackId
          ? tracksNow.find((track) => track.id === session.targetTrackId)
          : undefined
        const monitorTrack = existing ?? previewTrackForPreset(session.preset)
        try {
          const handle = engine.schedulePreviewMidiNotes(
            monitorTrack,
            monitorNotes,
            Math.max(boundaryCtxTime, ctx.currentTime + 0.005),
          )
          overdubHandlesRef.current.push(handle)
          if (mountedRef.current) setOverdubMonitorLayers(boundaryIndex)
        } catch {
          /* 监听失败不影响录制本身 */
        }
      }
    }
    const nextIndex = boundaryIndex + 1
    overdubNextBoundaryRef.current = nextIndex
    const nextBoundaryCtx = overdubAnchorRef.current + nextIndex * loopLength
    const delayMs = Math.max(0, (nextBoundaryCtx - ctx.currentTime) * 1000 + 5)
    overdubTimerRef.current = window.setTimeout(() => {
      overdubTimerRef.current = null
      scheduleOverdubMonitorPass()
    }, delayMs)
  }

  const startOverdubMonitor = (anchor: number, loopLength: number) => {
    stopOverdubMonitorOutputs()
    overdubAnchorRef.current = anchor
    overdubNextBoundaryRef.current = 1
    const ctx = getAudioEngine().ensureContext()
    const delayMs = Math.max(0, (anchor + loopLength - ctx.currentTime) * 1000 + 5)
    overdubTimerRef.current = window.setTimeout(() => {
      overdubTimerRef.current = null
      scheduleOverdubMonitorPass()
    }, delayMs)
  }

  useEffect(() => {
    let alive = true
    const update = () => {
      if (alive) setSnap(liveInputRouter.getSnapshot())
    }
    const unsubscribe = liveInputRouter.subscribe(update)
    liveInputRouter.refreshTargetValidity()
    update()
    const voiceTimer = window.setInterval(update, 200)
    return () => {
      alive = false
      window.clearInterval(voiceTimer)
      unsubscribe()
      liveInputRouter.allNotesOff()
    }
  }, [recorder])

  // Step 草稿订阅与配置同步（B4-1b2）
  useEffect(() => {
    const update = () => setStepSnapshot(stepInput.getSnapshot())
    update()
    return stepInput.subscribe(update)
  }, [stepInput])

  useEffect(() => {
    stepInput.setConfig({
      tempo: projectTempo,
      stepGrid,
      noteGrid: stepNoteGrid,
      velocity: stepVelocity,
    })
  }, [stepInput, projectTempo, stepGrid, stepNoteGrid, stepVelocity])

  // 路由事件出口：Step 输入模式交给 StepInputController，否则交给 B1/B4 TakeRecorder
  useEffect(() => {
    liveInputRouter.setEventSink(stepMode ? stepInput : recorder)
    return () => {
      liveInputRouter.setEventSink(null)
    }
  }, [recorder, stepInput, stepMode])

  // B4-2：自动化事件出口（CC7/CC10 与界面滑杆）；录制器未录制时安全忽略
  useEffect(() => {
    liveInputRouter.setAutomationSink(automationRecorder)
    return () => {
      liveInputRouter.setAutomationSink(null)
    }
  }, [automationRecorder])

  useEffect(() => {
    if (!autoRecording) {
      setAutoElapsed(0)
      return
    }
    const tick = () => {
      if (mountedRef.current) setAutoElapsed(automationRecorder.getElapsedSec())
    }
    tick()
    const id = window.setInterval(tick, 100)
    return () => window.clearInterval(id)
  }, [autoRecording, automationRecorder])

  useEffect(() => {
    return () => {
      automationRecorder.cancel()
    }
  }, [automationRecorder])

  // B4-3 控制器映射：会话内存配置同步到 InputRouter（不写工程）
  useEffect(() => {
    liveInputRouter.setControllerMappings(controllerMappings)
  }, [controllerMappings])

  const runExternalClockTransport = async (message: 'start' | 'continue' | 'stop') => {
    const state = useProjectStore.getState()
    const engine = getAudioEngine()
    try {
      if (message === 'start') {
        engine.stop()
        await engine.play(state.project.tracks, state.project.clips, 0, {
          tempoBpm: state.project.tempo,
          timeSig: state.project.timeSignature,
          loopStart: state.loopStart,
          loopEnd: state.loopEnd,
        })
        state.setCurrentTime(0)
        state.setPlaying(true)
        state.setPaused(false)
        state.setPlayStartMarker?.(0)
        clockPlaybackOwnedRef.current = true
        setClockNotice(null)
      } else if (message === 'continue') {
        if (!engine.isPlaying) {
          await engine.play(state.project.tracks, state.project.clips, state.currentTime, {
            tempoBpm: state.project.tempo,
            timeSig: state.project.timeSignature,
            loopStart: state.loopStart,
            loopEnd: state.loopEnd,
          })
          state.setPlaying(true)
          state.setPaused(false)
          state.setPlayStartMarker?.(state.currentTime)
          clockPlaybackOwnedRef.current = true
        }
        setClockNotice(null)
      } else {
        const t = engine.getCurrentTime()
        engine.stop()
        state.setCurrentTime(t)
        state.setPlaying(false)
        state.setPaused(false)
        clockPlaybackOwnedRef.current = false
        setClockNotice(null)
      }
    } catch (err) {
      setClockNotice(err instanceof Error ? err.message : String(err))
    }
  }

  // B4-3 外部 MIDI Clock：追踪器挂到 liveMidiInput 实时消息出口；仅在手动启用时处理并驱动传输
  useEffect(() => {
    const tracker = midiClockRef.current
    if (!tracker) return
    const handleClockMessage = (message: MidiClockMessage) => {
      if (!tracker.isEnabled()) return
      const snap = tracker.handleMessage(message)
      setClockSnapshot(snap)
      if (message === 'clock') return
      if (phaseRef.current !== 'idle' || takeRef.current !== null || autoRecordingRef.current) {
        setClockNotice('录制 / Take 预览 / 自动化进行中：外部时钟仅监控，不驱动工程传输。')
        return
      }
      void runExternalClockTransport(message)
    }
    liveMidiInput.setClockSink(handleClockMessage)
    const unsubscribe = tracker.subscribe(() => setClockSnapshot(tracker.getSnapshot()))
    return () => {
      unsubscribe()
      liveMidiInput.setClockSink(null)
    }
  }, [])

  useEffect(() => {
    if (!clockSyncEnabled) return
    const tick = () => {
      if (mountedRef.current) setClockSnapshot(midiClockRef.current!.getSnapshot())
    }
    tick()
    const id = window.setInterval(tick, 100)
    return () => window.clearInterval(id)
  }, [clockSyncEnabled])

  const handleToggleClockSync = (enabled: boolean) => {
    const tracker = midiClockRef.current
    if (!tracker) return
    setClockNotice(null)
    tracker.setEnabled(enabled)
    setClockSyncEnabled(enabled)
    setClockSnapshot(tracker.getSnapshot())
    if (!enabled && clockPlaybackOwnedRef.current) {
      const state = useProjectStore.getState()
      const engine = getAudioEngine()
      const t = engine.getCurrentTime()
      engine.stop()
      state.setCurrentTime(t)
      state.setPlaying(false)
      state.setPaused(false)
      clockPlaybackOwnedRef.current = false
      setClockNotice('已关闭外部时钟同步并停止外部驱动的播放（播放头保留）。')
    }
  }

  const handleToggleMpe = (enabled: boolean) => {
    liveMidiInput.setMpeEnabled(enabled)
    setMidi(liveMidiInput.getSnapshot())
  }

  const handleApplyClockBpm = () => {
    const bpm = clockSnapshot.bpm
    if (bpm === null) return
    const rounded = Math.max(20, Math.min(300, Math.round(bpm)))
    useProjectStore.getState().setProjectTempo(rounded)
    setClockNotice(`已将工程 BPM 设为 ${rounded}（可撤销）。`)
  }

  const updateControllerMapping = (id: string, patch: Partial<ControllerMapping>) => {
    setControllerMappings((previous) =>
      normalizeControllerMappings(
        previous.map((mapping) =>
          mapping.id === id ? { ...mapping, ...patch } : mapping,
        ),
      ),
    )
  }

  const resetControllerMappings = () => {
    setControllerMappings(defaultControllerMappings())
  }

  useEffect(() => {
    liveInputRouter.refreshTargetValidity()
    setSnap(liveInputRouter.getSnapshot())
  }, [trackSignature])

  // B2 外接 MIDI：进入演奏台自动尝试连接；权限变化/离开页面/关闭时断开并全部停音
  useEffect(() => {
    let alive = true
    const update = () => {
      if (alive) setMidi(liveMidiInput.getSnapshot())
    }
    const unsubscribe = liveMidiInput.subscribe(update)
    update()
    void liveMidiInput.connect()
    let offPermission: (() => void) | null = null
    try {
      offPermission =
        window.mondo?.onMidiPermissionChanged?.((enabled) => {
          liveMidiInput.handlePermissionChanged(enabled)
        }) ?? null
    } catch {
      offPermission = null
    }
    const onPageHide = () => {
      clearLatchedTracking()
      liveMidiInput.disconnect()
      liveInputRouter.allNotesOff()
    }
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('beforeunload', onPageHide)
    return () => {
      alive = false
      unsubscribe()
      offPermission?.()
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('beforeunload', onPageHide)
      clearLatchedTracking()
      liveMidiInput.disconnect()
      liveInputRouter.allNotesOff()
    }
  }, [])

  useEffect(() => {
    if (loopOnce && !validLoopRange) setLoopOnce(false)
    if (loopOverdub && !validLoopRange) setLoopOverdub(false)
    if (punchEnabled && !validLoopRange) setPunchEnabled(false)
  }, [loopOnce, loopOverdub, punchEnabled, validLoopRange])

  useEffect(() => {
    if (recordPhase === 'idle') {
      setRecordElapsed(0)
      setCountInRemaining(0)
      return
    }
    const tick = () => {
      if (recordPhase === 'recording') {
        setRecordElapsed(recorder.getElapsedSec())
      } else if (recordPhase === 'countin') {
        setCountInRemaining(
          Math.max(0, (countInEndsAtRef.current - performance.now()) / 1000),
        )
      }
    }
    tick()
    const id = window.setInterval(tick, 100)
    return () => window.clearInterval(id)
  }, [recordPhase, recorder])

  // 电脑键盘映射：输入框/助手/弹窗获得焦点时不抢键；失焦全部停音
  useEffect(() => {
    const held = new Map<string, number>()
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      if (isTextEntryTarget(e.target)) return
      const semitone = PERFORMANCE_KEYBOARD_SEMITONES[e.code]
      if (semitone === undefined) return
      e.preventDefault()
      if (held.has(e.code)) return
      const pitch = 60 + semitone
      held.set(e.code, pitch)
      handleSurfaceNoteOn('key', 'keyboard', pitch, 100, `kb:${e.code}`, true)
    }
    const onKeyUp = (e: KeyboardEvent) => {
      const pitch = held.get(e.code)
      if (pitch === undefined) return
      held.delete(e.code)
      handleSurfaceNoteOff('keyboard', pitch, `kb:${e.code}`, true)
    }
    const onBlur = () => {
      held.clear()
      clearLatchedTracking()
      liveMidiInput.resetPerformanceState()
      liveInputRouter.allNotesOff()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
      held.clear()
      clearLatchedTracking()
      liveInputRouter.allNotesOff()
    }
  }, [])

  // 卸载清理：取消预备拍/录制，停掉本页启动的伴奏并恢复工程节拍器设置
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (countInTimerRef.current !== null) {
        window.clearTimeout(countInTimerRef.current)
        countInTimerRef.current = null
      }
      if (autoStopTimerRef.current !== null) {
        window.clearTimeout(autoStopTimerRef.current)
        autoStopTimerRef.current = null
      }
      stopOverdubMonitorOutputs(false)
      pendingSessionRef.current = null
      phaseRef.current = 'idle'
      recorder.cancel()
      midiClockRef.current?.setEnabled(false)
      if (clockPlaybackOwnedRef.current) {
        const engine = getAudioEngine()
        const store = useProjectStore.getState()
        const t = engine.getCurrentTime()
        engine.stop()
        store.setCurrentTime(t)
        store.setPlaying(false)
        store.setPaused(false)
        clockPlaybackOwnedRef.current = false
      }
      if (enginePlaybackOwnedRef.current) {
        getAudioEngine().stop()
        enginePlaybackOwnedRef.current = false
        const store = useProjectStore.getState()
        store.setPlaying(false)
        store.setPaused(false)
        restoreProjectMetronome()
      }
      clearLatchedTracking()
      liveInputRouter.setEventSink(null)
      liveInputRouter.allNotesOff()
    }
  }, [recorder])

  const targetValue = snap.target
    ? snap.target.kind === 'track'
      ? `track:${snap.target.trackId}`
      : `preset:${snap.target.presetId}`
    : ''

  const idleRecordTarget = useMemo(() => {
    const target = snap.target
    if (!target || !snap.preset) return { label: '未选择目标', trackId: '' }
    if (target.kind === 'track') {
      const track = tracks.find(
        (t) => t.id === target.trackId && t.kind === 'midi',
      )
      if (track) {
        return { label: `${track.name} · ${snap.preset.name}`, trackId: track.id }
      }
    }
    return { label: `新建 MIDI 轨（${snap.preset.name}）`, trackId: '' }
  }, [snap.target, snap.preset, tracks])

  const recordTargetLabel =
    recordPhase !== 'idle'
      ? pendingSessionRef.current?.targetLabel ?? idleRecordTarget.label
      : idleRecordTarget.label

  const previewTargetLabel = useMemo(() => {
    if (!take) return ''
    const existing = take.targetTrackId
      ? tracks.find((t) => t.id === take.targetTrackId && t.kind === 'midi')
      : undefined
    return existing
      ? `${existing.name} · ${take.preset.name}`
      : `新建 MIDI 轨 · ${take.preset.name}`
  }, [take, tracks])

  const previewTrack = useMemo(() => {
    if (!take) return null
    const existing = take.targetTrackId
      ? tracks.find((t) => t.id === take.targetTrackId && t.kind === 'midi')
      : undefined
    return existing ?? previewTrackForPreset(take.preset)
  }, [take, tracks])

  const autoTargetTrack = useMemo(() => {
    const target = snap.target
    if (!target || target.kind !== 'track') return null
    return tracks.find((track) => track.id === target.trackId && track.kind === 'midi') ?? null
  }, [snap.target, tracks])

  const handleTargetChange = (value: string) => {
    if (recordPhase !== 'idle' || autoRecording) return
    const sep = value.indexOf(':')
    if (sep <= 0) return
    const kind = value.slice(0, sep)
    const id = value.slice(sep + 1)
    const target: PerformanceTarget =
      kind === 'track'
        ? { kind: 'track', trackId: id }
        : { kind: 'preset', presetId: id }
    if (kind !== 'track') setPunchEnabled(false)
    clearLatchedTracking()
    liveInputRouter.setTarget(target)
    const next = liveInputRouter.getSnapshot()
    setSnap(next)
    if (next.presetKind === 'drumKit' || next.preset?.surface === 'pads') {
      if (surface !== 'pads') setSurface('pads')
    } else if (next.preset?.surface === 'strings') {
      setStringsLayout(stringsLayoutForPreset(next.preset))
      if (surface !== 'strings') setSurface('strings')
    } else if (next.preset?.surface === 'keys') {
      if (surface !== 'keys') setSurface('keys')
    }
  }

  const handleKeysNoteOn = (
    pitch: number,
    velocity: number,
    source: 'touch',
    pointerId: string,
  ) => {
    handleSurfaceNoteOn('key', source, pitch, velocity, pointerId, true)
  }
  const handleKeysNoteOff = (pitch: number, source: 'touch', pointerId: string) => {
    handleSurfaceNoteOff(source, pitch, pointerId, true)
  }
  const handlePadNoteOn = (
    pitch: number,
    velocity: number,
    source: 'touch',
    pointerId: string,
  ) => {
    handleSurfaceNoteOn('pad', source, pitch, velocity, pointerId, false)
  }
  const handlePadNoteOff = (pitch: number, source: 'touch', pointerId: string) => {
    handleSurfaceNoteOff(source, pitch, pointerId, false)
  }
  const handlePadRepeat = (pitch: number, velocity: number) => {
    liveInputRouter.triggerOneShot('touch', pitch, velocity, {
      transpose: false,
      durationSec: 0.08,
    })
  }
  const handleStringsNoteOn = (
    pitch: number,
    velocity: number,
    _source: 'touch',
    pointerId: string,
  ) => {
    handleSurfaceNoteOn('string', 'touch', pitch, velocity, pointerId, true)
  }
  const handleStringsNoteOff = (pitch: number, _source: 'touch', pointerId: string) => {
    handleSurfaceNoteOff('touch', pitch, pointerId, true)
  }
  const handleStringsMute = (pitch: number, velocity: number) => {
    liveInputRouter.triggerOneShot('touch', pitch, Math.max(1, velocity), {
      durationSec: 0.09,
    })
  }

  // ===== B1 Take 录制 =====

  const finishTakeRecording = (forcedDurationSec?: number) => {
    clearRecordTimers()
    stopOverdubMonitorOutputs()
    clearLatchedTracking()
    const finishingSession = pendingSessionRef.current
    // 先通过路由释放仍按住的键/踏板：录制器能在停止时刻收到对应 noteOff
    liveInputRouter.allNotesOff()
    const result = recorder.stop(forcedDurationSec)
    getAudioEngine().stop()
    enginePlaybackOwnedRef.current = false
    const store = useProjectStore.getState()
    store.setPlaying(false)
    store.setPaused(false)
    restoreProjectMetronome()
    pendingSessionRef.current = null
    updatePhase('idle')
    if (result) {
      if (finishingSession?.punch && finishingSession.loopLength !== null) {
        result.punchRange = {
          startTime: finishingSession.startTime,
          endTime: finishingSession.startTime + finishingSession.loopLength,
        }
      }
      setTake(result)
      setSeedNotice(null)
    }
  }

  const cancelCountIn = () => {
    if (countInTimerRef.current !== null) {
      window.clearTimeout(countInTimerRef.current)
      countInTimerRef.current = null
    }
    stopOverdubMonitorOutputs()
    getAudioEngine().stop()
    pendingSessionRef.current = null
    restoreProjectMetronome()
    clearLatchedTracking()
    liveInputRouter.allNotesOff()
    updatePhase('idle')
    setRecordError(null)
  }

  const beginTakeRecording = async (
    session: RecordSession,
    shouldPlayBacking: boolean,
  ) => {
    const engine = getAudioEngine()
    try {
      const live = useProjectStore.getState()
      const loopActive = session.loopLength !== null
      await engine.play(
        shouldPlayBacking ? live.project.tracks : [],
        shouldPlayBacking ? live.project.clips : [],
        session.startTime,
        {
          tempoBpm: session.tempo,
          timeSig: session.timeSig,
          loopStart: shouldPlayBacking && loopActive ? session.startTime : null,
          loopEnd:
            shouldPlayBacking && loopActive
              ? session.startTime + (session.loopLength ?? 0)
              : null,
        },
      )
      if (
        !mountedRef.current ||
        !phaseIs('countin') ||
        pendingSessionRef.current !== session
      ) {
        engine.stop()
        restoreProjectMetronome()
        return
      }
      enginePlaybackOwnedRef.current = true
      const anchor = engine.getScheduledStartCtxTime()
      recorder.start(
        {
          targetTrackId: session.targetTrackId,
          preset: session.preset,
          tempo: session.tempo,
          timeSig: session.timeSig,
          startTime: session.startTime,
          createdAtSec: session.createdAtSec,
          overdubLoopLengthSec:
            session.overdub && session.loopLength !== null ? session.loopLength : undefined,
        },
        anchor,
      )
      updatePhase('recording')
      if (session.overdub && session.loopLength !== null) {
        // B4 循环叠录：不自动停止；循环边界监听已录层，用户手动停止后进入预览
        startOverdubMonitor(anchor, session.loopLength)
      } else if (session.loopLength !== null) {
        const ctx = engine.ensureContext()
        const delay = Math.max(
          0,
          (anchor + session.loopLength - ctx.currentTime) * 1000 + 5,
        )
        autoStopTimerRef.current = window.setTimeout(() => {
          autoStopTimerRef.current = null
          finishTakeRecording(session.loopLength ?? undefined)
        }, delay)
      }
    } catch (err) {
      stopOverdubMonitorOutputs()
      engine.stop()
      enginePlaybackOwnedRef.current = false
      restoreProjectMetronome()
      pendingSessionRef.current = null
      updatePhase('idle')
      setRecordError(err instanceof Error ? err.message : String(err))
    }
  }

  const startTakeRecording = async () => {
    if (phaseRef.current !== 'idle') return
    const routerSnap = liveInputRouter.getSnapshot()
    const preset = routerSnap.preset
    const routerTarget = routerSnap.target
    if (!routerTarget || !preset) {
      setRecordError('请先选择有效的演奏目标再录制。')
      return
    }
    const storeState = useProjectStore.getState()
    const project = storeState.project
    const tempo = Math.max(
      20,
      Math.min(300, Number.isFinite(project.tempo) && project.tempo > 0 ? project.tempo : 120),
    )
    const timeSig: TimeSignature = project.timeSignature || '4/4'
    const targetTrackId =
      routerTarget.kind === 'track' &&
      project.tracks.some(
        (t) => t.id === routerTarget.trackId && t.kind === 'midi',
      )
        ? routerTarget.trackId
        : ''
    const trackName = targetTrackId
      ? project.tracks.find((t) => t.id === targetTrackId)?.name ?? ''
      : ''
    const targetLabel = targetTrackId
      ? `${trackName} · ${preset.name}`
      : `新建 MIDI 轨（${preset.name}）`

    const sLoopStart = storeState.loopStart
    const sLoopEnd = storeState.loopEnd
    const validLoop =
      sLoopStart !== null &&
      sLoopEnd !== null &&
      Number.isFinite(sLoopStart) &&
      Number.isFinite(sLoopEnd) &&
      sLoopEnd - sLoopStart >= 0.25
    if ((loopOnce || loopOverdub || punchEnabled) && !validLoop) {
      setRecordError('循环区间无效：请设置循环终点大于起点（至少 0.25 秒）。')
      return
    }
    const useOverdub = loopOverdub && validLoop
    const usePunch = punchEnabled && validLoop
    if (usePunch && !targetTrackId) {
      setRecordError('区间替换（Punch）需要选择已有 MIDI 轨作为录制目标。')
      return
    }
    const useLoop = (loopOnce || loopOverdub || punchEnabled) && validLoop
    const startTime = useLoop
      ? Math.max(0, sLoopStart!)
      : Math.max(
          0,
          Number.isFinite(storeState.currentTime) ? storeState.currentTime : 0,
        )
    const loopLength = useLoop ? sLoopEnd! - sLoopStart! : null

    setRecordError(null)
    setSeedNotice(null)
    setLastAccepted(null)
    updatePhase('countin')
    const engine = getAudioEngine()
    try {
      engine.stop()
      storeState.setPlaying(false)
      storeState.setPaused(false)
      clearLatchedTracking()
      liveInputRouter.allNotesOff()
      const ctx = engine.ensureContext()
      if (ctx.state === 'suspended') await ctx.resume()
      if (!mountedRef.current || !phaseIs('countin')) return

      const beatsPerBar = metronomeBeatsPerBar(timeSig)
      const beatInterval =
        timeSig === '6/8' ? 60 / tempo / 2 : 60 / tempo
      const countInBeats = beatsPerBar * countInBars
      const countInSec = countInBeats * beatInterval
      if (countInBeats > 0) {
        const clickAt = ctx.currentTime + 0.1
        for (let i = 0; i < countInBeats; i += 1) {
          engine.playClickAt(
            clickAt + i * beatInterval,
            i % beatsPerBar === 0,
          )
        }
      }

      const session: RecordSession = {
        targetTrackId,
        preset: { ...preset, trackId: targetTrackId || undefined },
        tempo,
        timeSig,
        startTime,
        targetLabel,
        loopLength,
        overdub: useOverdub,
        punch: usePunch,
        createdAtSec: Math.floor(Date.now() / 1000),
      }
      pendingSessionRef.current = session
      applyRecordingMetronome(metronomeOn, project)
      countInEndsAtRef.current =
        performance.now() + (countInBeats > 0 ? (0.1 + countInSec) * 1000 : 0)

      if (countInBeats > 0) {
        countInTimerRef.current = window.setTimeout(() => {
          countInTimerRef.current = null
          if (!mountedRef.current) return
          void beginTakeRecording(session, playBacking)
        }, Math.max(0, (0.1 + countInSec) * 1000))
      } else {
        void beginTakeRecording(session, playBacking)
      }
    } catch (err) {
      clearRecordTimers()
      pendingSessionRef.current = null
      restoreProjectMetronome()
      clearLatchedTracking()
      liveInputRouter.allNotesOff()
      updatePhase('idle')
      setRecordError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleRecordClick = () => {
    if (recordPhase === 'recording') {
      finishTakeRecording()
      return
    }
    if (recordPhase === 'countin') {
      cancelCountIn()
      return
    }
    if (take) return
    void startTakeRecording()
  }

  const handleToggleStepMode = (enabled: boolean) => {
    if (recordPhase !== 'idle' || take !== null) return
    liveInputRouter.allNotesOff()
    if (!enabled) {
      stepInput.clearPending()
      clearLatchedTracking()
    }
    setRecordError(null)
    setStepMode(enabled)
  }

  const startAutomationRecording = () => {
    if (recordPhase !== 'idle' || take !== null || stepMode || autoDraft !== null) {
      setAutoError('请先结束 Take 预览/Step 模式或录制，再开始自动化录制。')
      return
    }
    const routerSnap = liveInputRouter.getSnapshot()
    const target = routerSnap.target
    const preset = routerSnap.preset
    if (!target || target.kind !== 'track' || !preset) {
      setAutoError('自动化录制需要已有 MIDI 轨目标（临时预设无工程轨可写入自动化）。')
      return
    }
    const storeState = useProjectStore.getState()
    const project = storeState.project
    const track = project.tracks.find(
      (candidate) => candidate.id === target.trackId && candidate.kind === 'midi',
    )
    if (!track) {
      setAutoError('自动化录制目标 MIDI 轨不存在。')
      return
    }
    const tempo = Math.max(
      20,
      Math.min(300, Number.isFinite(project.tempo) && project.tempo > 0 ? project.tempo : 120),
    )
    const timeSig: TimeSignature = project.timeSignature || '4/4'
    automationRecorder.start({
      targetTrackId: track.id,
      preset: { ...preset, trackId: track.id },
      tempo,
      timeSig,
      startTime: Math.max(
        0,
        Number.isFinite(storeState.currentTime) ? storeState.currentTime : 0,
      ),
    })
    setAutoError(null)
    setAutoNotice(null)
    setAutoDraft(null)
    setAutoElapsed(0)
    setAutoRecording(true)
  }

  const finishAutomationRecording = () => {
    if (!automationRecorder.isRecording) {
      setAutoRecording(false)
      return
    }
    const result = automationRecorder.stop()
    setAutoRecording(false)
    setAutoElapsed(0)
    if (result) {
      setAutoDraft(result)
    }
  }

  const handleToggleAutomation = () => {
    if (autoRecording) finishAutomationRecording()
    else startAutomationRecording()
  }

  const handleAutoSlider = (controller: 7 | 10, value: number) => {
    const cc = Math.max(0, Math.min(127, Math.round(Number.isFinite(value) ? value : 0)))
    if (controller === 7) setAutoVolume(cc)
    else setAutoPan(cc)
    liveInputRouter.handleControlChange(controller, cc)
  }

  const handleAcceptAutomation = (lanes: TrackAutomationLane[]): boolean => {
    if (!autoDraft) return false
    const storeState = useProjectStore.getState()
    const trackName =
      storeState.project.tracks.find((track) => track.id === autoDraft.targetTrackId)?.name ??
      autoDraft.preset.name
    const result = storeState.acceptTrackAutomation({
      trackId: autoDraft.targetTrackId,
      lanes,
    })
    if (!result.ok) return false
    const parts = lanes.map((lane) =>
      lane.parameter === 'volume' ? '音量 CC7' : '声像 CC10',
    )
    setAutoDraft(null)
    setAutoError(null)
    setAutoNotice(
      `已写入轨自动化：${result.pointCount} 点（${parts.join(' / ')}）→ ${trackName}`,
    )
    return true
  }

  const handleStepToTake = () => {
    const routerSnap = liveInputRouter.getSnapshot()
    const preset = routerSnap.preset
    const target = routerSnap.target
    if (!target || !preset) {
      setRecordError('请先选择有效的演奏目标再生成 Step Take。')
      return
    }
    const storeState = useProjectStore.getState()
    const project = storeState.project
    const tempo = Math.max(
      20,
      Math.min(300, Number.isFinite(project.tempo) && project.tempo > 0 ? project.tempo : 120),
    )
    const timeSig: TimeSignature = project.timeSignature || '4/4'
    const targetTrackId =
      target.kind === 'track' &&
      project.tracks.some((t) => t.id === target.trackId && t.kind === 'midi')
        ? target.trackId
        : ''
    const stepTake = stepInput.buildTake({
      targetTrackId,
      preset: { ...preset, trackId: targetTrackId || undefined },
      tempo,
      timeSig,
      startTime: Math.max(
        0,
        Number.isFinite(storeState.currentTime) ? storeState.currentTime : 0,
      ),
    })
    if (!stepTake) {
      setRecordError('Step 草稿还没有音符，请先按键录入。')
      return
    }
    stepInput.clearPending()
    stepTakeIdRef.current = stepTake.id
    setRecordError(null)
    setSeedNotice(null)
    setLastAccepted(null)
    setTake(stepTake)
  }

  const handleAcceptTake = (notes: MidiNote[]) => {
    if (!take) return
    const fromStep = stepTakeIdRef.current === take.id
    const duration = takeClipDuration(take, notes)
    const result = useProjectStore.getState().acceptPerformanceTake({
      name: `演奏 · ${take.preset.name}`,
      targetTrackId: take.targetTrackId || null,
      preset: take.preset,
      notes,
      startTime: take.startTime,
      duration,
      punchRange: take.punchRange ?? null,
    })
    if (fromStep) {
      stepTakeIdRef.current = null
      stepInput.clear()
    }
    setTake(null)
    setSeedNotice(null)
    setRecordError(null)
    setLastAccepted({
      clipId: result.clip.id,
      clipName: result.clip.name,
      trackName: result.trackName,
      createdTrack: result.createdTrack,
      ...(result.punch
        ? {
            punchRange: {
              startTime: result.punch.startTime,
              endTime: result.punch.endTime,
            },
            punchRemovedNotes: result.punch.removedNotes,
            punchTrimmedNotes: result.punch.trimmedNotes,
          }
        : {}),
    })
  }

  const handleRejectTake = () => {
    if (take && stepTakeIdRef.current === take.id) stepTakeIdRef.current = null
    setTake(null)
    setSeedNotice(null)
    setRecordError(null)
  }

  const handleParkTake = () => {
    if (!take) return
    const fromStep = stepTakeIdRef.current === take.id
    setRetainedTakes((previous) => addRetainedTake(previous, take))
    if (fromStep) {
      stepTakeIdRef.current = null
      stepInput.clear()
    }
    setTake(null)
    setSeedNotice(null)
    setRecordError(null)
  }

  const handleSelectRetainedTake = (id: string) => {
    const result = selectRetainedTake(retainedTakes, id, take)
    if (!result) return
    const activeFromStep = take !== null && stepTakeIdRef.current === take?.id
    if (activeFromStep) stepInput.clear()
    setRetainedTakes(result.nextList)
    const selectedTake = result.selected.take
    stepTakeIdRef.current = isStepTake(selectedTake) ? selectedTake.id : null
    setTake(selectedTake)
    setSeedNotice(null)
    setRecordError(null)
  }

  const handleDeleteRetainedTake = (id: string) => {
    setRetainedTakes((previous) => removeRetainedTake(previous, id))
  }

  const handleClearRetainedTakes = () => {
    setRetainedTakes([])
  }

  const handleRetake = () => {
    if (recordPhase !== 'idle') return
    if (take && stepTakeIdRef.current === take.id) {
      stepTakeIdRef.current = null
      stepInput.clear()
      setTake(null)
      setSeedNotice(null)
      setRecordError(null)
      setLastAccepted(null)
      return
    }
    setTake(null)
    setSeedNotice(null)
    setRecordError(null)
    setLastAccepted(null)
    void startTakeRecording()
  }

  const handleSaveSeed = (notes: MidiNote[], duration: number) => {
    if (!take) return
    const seed = useProjectStore.getState().addSeed({
      name: `演奏 Take · ${take.preset.name}`,
      notes,
      duration,
    })
    setSeedNotice(
      `已存为草稿种子「${seed.name}」（${notes.length} 个音符，单次提交、可撤销）`,
    )
  }

  const openAcceptedInPianoRoll = () => {
    if (!lastAccepted) return
    const storeState = useProjectStore.getState()
    const clip = storeState.project.clips.find((c) => c.id === lastAccepted.clipId)
    if (!clip) {
      setLastAccepted(null)
      setRecordError('该片段已被撤销或移除，无法打开钢琴卷帘。')
      return
    }
    storeState.selectClip(clip.id)
    storeState.setView('detail')
  }

  const commitLoopStartText = (text: string) => {
    setLoopStartText(text)
    const storeState = useProjectStore.getState()
    const trimmed = text.trim()
    if (trimmed === '') {
      storeState.setLoopStart(null)
      return
    }
    const value = Number(trimmed)
    if (Number.isFinite(value)) storeState.setLoopStart(Math.max(0, value))
  }

  const commitLoopEndText = (text: string) => {
    setLoopEndText(text)
    const storeState = useProjectStore.getState()
    const trimmed = text.trim()
    if (trimmed === '') {
      storeState.setLoopEnd(null)
      return
    }
    const value = Number(trimmed)
    if (Number.isFinite(value)) storeState.setLoopEnd(Math.max(0, value))
  }

  const clearLoopRange = () => {
    setLoopStartText('')
    setLoopEndText('')
    setLoopOnce(false)
    setLoopOverdub(false)
    setPunchEnabled(false)
    useProjectStore.getState().clearLoop()
  }

  const activeSet = useMemo(() => new Set(snap.activePitches), [snap.activePitches])
  const boundPresetByTrackId = useMemo(
    () => new Map(presetCatalog.bound.map((preset) => [preset.trackId, preset])),
    [presetCatalog],
  )
  const presetSurface = snap.preset ? presetSurfaceLabel(snap.preset.surface) : '—'
  const presetVolume =
    typeof snap.preset?.volume === 'number' && Number.isFinite(snap.preset.volume)
      ? snap.preset.volume
      : 0.8
  const presetPanValue =
    typeof snap.preset?.pan === 'number' && Number.isFinite(snap.preset.pan)
      ? snap.preset.pan
      : 0
  const presetPanLabel =
    Math.abs(presetPanValue) < 0.01
      ? 'C'
      : presetPanValue < 0
        ? `L${Math.round(Math.abs(presetPanValue) * 100)}`
        : `R${Math.round(presetPanValue * 100)}`
  const midiStatusText = midiInputStatusText(midi)
  const midiConnectDisabled =
    midi.phase === 'connecting' || midi.phase === 'unsupported' || midi.phase === 'disabled'
  const midiConnectLabel =
    midi.phase === 'connecting'
      ? '连接中…'
      : midi.phase === 'ready'
        ? '重新连接'
        : '连接 MIDI'
  const midiSourceLabel =
    midi.phase === 'ready'
      ? midi.devices.length > 0
        ? `外接 MIDI（${midi.devices.length} 个输入）`
        : '外接 MIDI（无设备）'
      : midi.phase === 'disabled'
        ? '外接 MIDI（已关闭）'
        : midi.phase === 'unsupported'
          ? '外接 MIDI（不支持）'
          : '外接 MIDI（未连接）'
  const pitchBendLabel =
    midi.pitchBend === null
      ? '—'
      : `${midi.pitchBend >= 0 ? '+' : ''}${midi.pitchBend.toFixed(2)}`
  const clockBpmLabel =
    clockSnapshot.bpm === null ? '—' : clockSnapshot.bpm.toFixed(1)
  const clockTransportLabel =
    clockSnapshot.transportState === 'running'
      ? '运行中'
      : clockSnapshot.transportState === 'stopped'
        ? '已停止'
        : '已接收（未 Start）'
  const mpeChannelLabel =
    midi.mpe.lastMemberChannel !== null
      ? `ch${midi.mpe.lastMemberChannel + 1}`
      : '通道 —'
  const mpeBendLabel =
    midi.mpe.lastPitchBend === null
      ? '—'
      : `${midi.mpe.lastPitchBend >= 0 ? '+' : ''}${midi.mpe.lastPitchBend.toFixed(2)}`
  const mpePressureLabel =
    midi.mpe.lastPressure === null ? '—' : String(midi.mpe.lastPressure)
  const controllerMappingConflicts = findControllerMappingConflicts(controllerMappings)
  const recordControlsLocked = recordPhase !== 'idle'
  const activeLoopSession = pendingSessionRef.current
  const activeOverdubLoopLength =
    recordPhase === 'recording' &&
    activeLoopSession?.overdub === true &&
    activeLoopSession.loopLength !== null
      ? activeLoopSession.loopLength
      : null
  const activeOverdubPass =
    activeOverdubLoopLength !== null
      ? Math.min(
          64,
          Math.floor(recordElapsed / Math.max(0.05, activeOverdubLoopLength)) + 1,
        )
      : 0
  const activePunch =
    recordPhase === 'recording' &&
    activeLoopSession?.punch === true &&
    activeLoopSession.loopLength !== null
  const modeState =
    recordPhase === 'recording'
      ? 'recording'
      : recordPhase === 'countin'
        ? 'countin'
        : take
          ? 'preview'
          : 'debug'
  const recordButtonLabel =
    recordPhase === 'recording'
      ? '■ 停止录制'
      : recordPhase === 'countin'
        ? '■ 取消预备拍'
        : '● 录制 Take'
  const recordStateLabel =
    recordPhase === 'recording'
      ? activePunch
        ? `● Punch 录制中 · ${recordElapsed.toFixed(1)}s`
        : activeOverdubLoopLength !== null
          ? `● 叠录中 · 第 ${activeOverdubPass} 遍 · ${recordElapsed.toFixed(1)}s`
          : `● 录制中 ${recordElapsed.toFixed(1)}s`
      : recordPhase === 'countin'
        ? `预备拍… ${countInRemaining.toFixed(1)}s`
        : take
          ? 'Take 预览（尚未写入工程）'
          : '空闲 · 调试模式'

  return (
    <div className="perf-workspace" data-performance-workspace>
      <div className="perf-toolbar">
        <label className="score-field" title="选择演奏目标：工程 MIDI 轨或临时预设（不绑定轨道）">
          <span>目标</span>
          <select
            value={targetValue}
            disabled={recordControlsLocked || autoRecording}
            onChange={(e) => handleTargetChange(e.target.value)}
            data-perf-target
          >
            {targetValue === '' && <option value="">（请选择目标）</option>}
            {midiTracks.length > 0 && (
              <optgroup label="工程 MIDI 轨（绑定预设）">
                {midiTracks.map((track) => {
                  const bound = boundPresetByTrackId.get(track.id)
                  return (
                    <option
                      key={track.id}
                      value={`track:${track.id}`}
                      title={
                        bound
                          ? `${presetKindLabel(bound.kind)} · ${presetSurfaceLabel(bound.surface)} · 来源 ${bound.source} · 音量 ${Math.round((bound.volume ?? 1) * 100)}%`
                          : undefined
                      }
                    >
                      {track.name} · {describeTrackInstrument(track)} ·{' '}
                      {presetSurfaceLabel(
                        bound?.surface ??
                          (track.drumKit ? 'pads' : 'keys'),
                      )}
                    </option>
                  )
                })}
              </optgroup>
            )}
            <optgroup label="内置临时预设（不绑定轨道）">
              {presetCatalog.builtIns.map((preset) => (
                <option key={preset.id} value={`preset:${preset.id}`}>
                  临时 · {preset.name} · {presetSurfaceLabel(preset.surface)}
                </option>
              ))}
            </optgroup>
          </select>
        </label>

        <div className="perf-seg" role="group" aria-label="演奏面">
          <button
            type="button"
            className={surface === 'keys' ? 'active' : ''}
            onClick={() => changeSurface('keys')}
            data-perf-surface-tab="keys"
          >
            键盘
          </button>
          <button
            type="button"
            className={surface === 'pads' ? 'active' : ''}
            onClick={() => changeSurface('pads')}
            data-perf-surface-tab="pads"
          >
            鼓垫
          </button>
          <button
            type="button"
            className={surface === 'strings' ? 'active' : ''}
            onClick={() => changeSurface('strings')}
            data-perf-surface-tab="strings"
          >
            弦乐
          </button>
        </div>

        <label className="score-field" title="八度移调（键盘/电脑键盘；鼓垫不受影响）">
          <span>八度</span>
          <select
            value={snap.octave}
            onChange={(e) => liveInputRouter.setOctave(Number(e.target.value))}
            data-perf-octave
          >
            {[-2, -1, 0, 1, 2].map((v) => (
              <option key={v} value={v}>
                {v > 0 ? `+${v}` : v}
              </option>
            ))}
          </select>
        </label>

        <label className="score-field" title="半音移调（-24..+24；鼓垫不受影响）">
          <span>移调</span>
          <input
            type="number"
            min={-24}
            max={24}
            step={1}
            value={snap.transpose}
            onChange={(e) => liveInputRouter.setTranspose(Number(e.target.value) || 0)}
            className="perf-number"
            data-perf-transpose
          />
        </label>

        <label className="score-field" title="力度曲线：轻触更容易响 / 标准 / 重触需要更大原始力度">
          <span>力度</span>
          <select
            value={String(snap.velocityCurve)}
            onChange={(e) => liveInputRouter.setVelocityCurve(Number(e.target.value))}
            data-perf-velocity-curve
          >
            <option value="0.65">轻触</option>
            <option value="1">标准</option>
            <option value="1.45">重触</option>
          </select>
        </label>

        <label className="score-field perf-volume-field" title="监听音量（仅影响演奏台试听）">
          <span>监听</span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.02}
            value={snap.volume}
            onChange={(e) => liveInputRouter.setVolume(Number(e.target.value))}
            data-perf-volume
          />
        </label>

        <button
          type="button"
          className={`score-btn ${snap.sustainDown ? 'active' : ''}`}
          onClick={() => liveInputRouter.setSustain(!snap.sustainDown)}
          title="延音踏板开关（noteOff 延迟到抬起/全部停音；录制时合并进 Take）"
          data-perf-sustain
        >
          延音踏板
        </button>
        <button
          type="button"
          className="score-btn"
          onClick={handlePanic}
          title="立即释放全部正在发声的音符（含 Latch 保持）"
          data-perf-panic
        >
          全部停音
        </button>

        <div className="perf-toolbar-spacer" />
        <span
          className={`perf-mode-badge mode-${modeState}`}
          data-perf-mode
          data-perf-mode-state={modeState}
        >
          {recordPhase === 'recording'
            ? '录制中 · 未写入工程'
            : recordPhase === 'countin'
              ? '预备拍 · 未写入工程'
              : take
                ? 'Take 预览 · 未写入工程'
                : '调试模式 · 不写入工程'}
        </span>
      </div>

      <div className="perf-meta">
        <strong data-perf-target-label>{snap.targetLabel || '未选择目标'}</strong>
        <span>
          音色：{snap.presetName || '—'}（{presetKindLabel(snap.presetKind)}）
        </span>
        <span>
          活动键 {snap.activePitches.length} · 复音 {snap.voiceCount}/{MAX_LIVE_VOICES}
        </span>
        <span
          className="perf-preset-meta"
          data-perf-preset-info
          title={`预设来源：${snap.preset?.source ?? '—'}`}
        >
          预设：{presetSurface} · 音量 {Math.round(presetVolume * 100)}% · 声像 {presetPanLabel}
        </span>
        <span>输入源：屏幕多点 / 电脑键盘 / {midiSourceLabel}</span>
        {snap.error && <span className="score-error">{snap.error}</span>}
      </div>

      <div
        className="perf-midi-bar"
        data-perf-midi-bar
        data-perf-midi-phase={midi.phase}
      >
        <span className={`perf-midi-status phase-${midi.phase}`} data-perf-midi-status>
          <i className="perf-midi-dot" />
          MIDI：{midiStatusText}
        </span>
        <button
          type="button"
          className="score-btn"
          disabled={midiConnectDisabled}
          onClick={() => void liveMidiInput.connect()}
          title="通过 Web MIDI 连接外接输入设备（仅非 SysEx；不请求 SysEx）"
          data-perf-midi-connect
        >
          {midiConnectLabel}
        </button>
        <label className="score-field" title="选择外接 MIDI 输入设备（全部输入 / 单个设备）">
          <span>设备</span>
          <select
            value={midi.selectedInput}
            disabled={midi.phase !== 'ready' || midi.devices.length === 0}
            onChange={(e) => liveMidiInput.setSelectedInput(e.target.value)}
            data-perf-midi-device
          >
            <option value="all">全部输入（{midi.devices.length}）</option>
            {midi.devices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name}
                {device.manufacturer ? ` · ${device.manufacturer}` : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="score-field" title="只响应当前 MIDI 通道（1–16）；切换会释放当前外接音">
          <span>通道</span>
          <select
            value={
              midi.channelFilter === 'all' ? 'all' : String(midi.channelFilter)
            }
            disabled={midi.phase !== 'ready'}
            onChange={(e) =>
              liveMidiInput.setChannelFilter(
                e.target.value === 'all' ? 'all' : Number(e.target.value),
              )
            }
            data-perf-midi-channel
          >
            <option value="all">全部</option>
            {Array.from({ length: 16 }, (_, i) => (
              <option key={i} value={i}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
        <span className="perf-midi-monitor" data-perf-midi-monitor>
          CC1 {midi.modWheel ?? '—'} · 弯音 {pitchBendLabel} · 触后{' '}
          {midi.lastAftertouch ?? '—'} · 消息 {midi.messageCount}
          {midi.ignoredCount > 0 ? ` · 忽略 ${midi.ignoredCount}` : ''}
        </span>
        {midi.lastMessage && (
          <span className="perf-midi-last" data-perf-midi-last title={midi.lastMessage}>
            {midi.lastMessage}
          </span>
        )}
        {midi.error && (
          <span className="score-error perf-midi-error" data-perf-midi-error>
            {midi.error}
          </span>
        )}
      </div>

      <div
        className="perf-sync-bar"
        data-perf-midi-clock-bar
        data-clock-enabled={clockSyncEnabled ? 'true' : 'false'}
        data-clock-receiving={clockSnapshot.receiving ? 'true' : 'false'}
        data-clock-state={clockSnapshot.transportState}
      >
        <span className="perf-sync-title">外部时钟</span>
        <label
          className="perf-check"
          title="启用后接收 MIDI Clock（24 PPQN）并随 Start/Continue/Stop 驱动工程播放；不自动改写工程 BPM；录制/Take 预览/自动化期间仅监控"
        >
          <input
            type="checkbox"
            checked={clockSyncEnabled}
            onChange={(e) => handleToggleClockSync(e.target.checked)}
            data-perf-midi-clock-toggle
          />
          外部 MIDI Clock 同步
        </label>
        <span
          className="perf-sync-status"
          data-perf-midi-clock-status
          data-clock-messages={clockSnapshot.messageCount}
          data-clock-pulses={clockSnapshot.pulseCount}
          data-clock-beats={clockSnapshot.beatPosition.toFixed(2)}
          data-clock-playing={isPlaying ? 'true' : 'false'}
          data-clock-paused={isPaused ? 'true' : 'false'}
        >
          {!clockSyncEnabled
            ? '未启用'
            : clockSnapshot.receiving
              ? `${clockTransportLabel} · 脉冲 ${clockSnapshot.pulseCount} · ${clockSnapshot.beatPosition.toFixed(2)} 拍`
              : clockSnapshot.messageCount > 0
                ? `信号超时 · ${clockBpmLabel} BPM（最近）`
                : '等待时钟…'}
        </span>
        <span
          className="perf-sync-bpm"
          data-perf-midi-clock-bpm={clockSnapshot.bpm === null ? '' : String(clockSnapshot.bpm)}
        >
          BPM {clockBpmLabel}
        </span>
        <span className="perf-sync-project-bpm" data-perf-midi-clock-project-bpm={projectTempo}>
          工程 {projectTempo}
        </span>
        <button
          type="button"
          className="score-btn"
          onClick={handleApplyClockBpm}
          disabled={clockSnapshot.bpm === null}
          data-perf-midi-clock-apply-bpm
          title="把外部估计 BPM 写入工程速度（单次可撤销；不自动改写）"
        >
          应用外部 BPM
        </button>
        <span className="perf-sync-hint">
          24 PPQN · 仅监控/传输跟随；不自动改写工程速度
        </span>
        {clockNotice && (
          <span className="perf-sync-notice" data-perf-midi-clock-notice>
            {clockNotice}
          </span>
        )}
      </div>

      <div
        className="perf-mpe-bar"
        data-perf-mpe-bar
        data-mpe-enabled={midi.mpe.enabled ? 'true' : 'false'}
        data-mpe-note-count={midi.mpe.noteCount}
        data-mpe-active-channels={midi.mpe.activeMemberChannels.join(',')}
      >
        <span className="perf-sync-title">MPE</span>
        <label
          className="perf-check"
          title="启用 MPE Lower Zone（主通道 1；成员通道 2–16）：成员通道音符独立弯音；触后首切片仅监控"
        >
          <input
            type="checkbox"
            checked={midi.mpe.enabled}
            onChange={(e) => handleToggleMpe(e.target.checked)}
            data-perf-mpe-toggle
          />
          MPE 下区（主 ch1 / 成员 ch2–16）
        </label>
        <span
          className="perf-sync-status"
          data-perf-mpe-status
          data-mpe-last-channel={midi.mpe.lastMemberChannel ?? ''}
          data-mpe-last-bend={midi.mpe.lastPitchBend ?? ''}
          data-mpe-last-pressure={midi.mpe.lastPressure ?? ''}
        >
          {midi.mpe.enabled
            ? `活动成员音符 ${midi.mpe.noteCount}${
                midi.mpe.activeMemberChannels.length > 0
                  ? `（${midi.mpe.activeMemberChannels.map((c) => `ch${c + 1}`).join(' ')}）`
                  : ''
              } · 最近 ${mpeChannelLabel}${
                midi.mpe.lastPitchBend !== null ? ` · 弯音 ${mpeBendLabel}` : ''
              }${midi.mpe.lastPressure !== null ? ` · 压力 ${mpePressureLabel}` : ''}`
            : '关闭（成员通道按普通通道处理）'}
        </span>
        <span className="perf-sync-hint">
          基础：成员通道独立弯音；触后仅监控；不强制启用
        </span>
      </div>

      <AssistBar
        keySig={projectKey}
        chords={diatonicChords}
        scaleHighlight={scaleHighlight}
        onToggleScaleHighlight={() => setScaleHighlight((value) => !value)}
        latchOn={latchOn}
        onToggleLatch={handleToggleLatch}
        activeChordDegree={activeChordDegree}
        onChordDown={handleChordDown}
        onChordUp={handleChordUp}
      />

      <div className="perf-stage">
        {surface === 'keys' && (
          <KeysSurface
            activePitches={activeSet}
            scalePitchClasses={scalePitchClasses}
            scaleHighlight={scaleHighlight}
            onNoteOn={handleKeysNoteOn}
            onNoteOff={handleKeysNoteOff}
          />
        )}
        {surface === 'pads' && (
          <PadsSurface
            activePitches={activeSet}
            onNoteOn={handlePadNoteOn}
            onNoteOff={handlePadNoteOff}
            onRepeat={handlePadRepeat}
          />
        )}
        {surface === 'strings' && (
          <StringsSurface
            layout={stringsLayout}
            onLayoutChange={setStringsLayout}
            activePitches={activeSet}
            scalePitchClasses={scalePitchClasses}
            scaleHighlight={scaleHighlight}
            onNoteOn={handleStringsNoteOn}
            onNoteOff={handleStringsNoteOff}
            onMuteNote={handleStringsMute}
          />
        )}
      </div>

      <div className="perf-record-bar" data-perf-record-bar>
        <button
          type="button"
          className={`perf-rec-btn ${recordPhase === 'recording' ? 'recording' : recordPhase === 'countin' ? 'counting' : ''}`}
          onClick={handleRecordClick}
          disabled={recordPhase === 'idle' && (take !== null || stepMode || autoRecording)}
          title={
            recordPhase === 'idle'
              ? autoRecording
                ? '请先停止自动化录制'
                : stepMode
                  ? 'Step 输入开启中：请用下方 Step 控制生成 Take 预览'
                  : '开始录制 Take（预备拍后可演奏；停止后在预览卡接受或拒绝）'
              : recordPhase === 'countin'
                ? '取消预备拍'
                : activeOverdubLoopLength !== null
                  ? '停止循环叠录并生成 Take 预览（不直接写工程）'
                  : '停止录制并生成 Take 预览（不直接写工程）'
          }
          data-perf-record
        >
          {recordButtonLabel}
        </button>
        <span
          className={`perf-rec-state phase-${recordPhase}${take ? ' has-take' : ''}`}
          data-perf-record-state
          data-perf-record-pass={activeOverdubPass > 0 ? activeOverdubPass : undefined}
          data-perf-overdub={activeOverdubLoopLength !== null ? 'true' : undefined}
          data-perf-punch={activePunch ? 'true' : undefined}
        >
          {recordStateLabel}
        </span>
        <span className="perf-rec-target" data-perf-record-target>
          录制目标：{recordTargetLabel}
        </span>
        {activeOverdubLoopLength !== null && (
          <span className="perf-rec-target perf-overdub-monitor" data-perf-overdub-monitor>
            已录监听 {overdubMonitorLayers} 层
          </span>
        )}

        <label className="score-field" title="录制前的预备拍小节数（点击录制后开始）">
          <span>预备拍</span>
          <select
            value={countInBars}
            disabled={recordControlsLocked}
            onChange={(e) => {
              const n = Number(e.target.value)
              setCountInBars(n === 0 ? 0 : n === 2 ? 2 : 1)
            }}
            data-perf-countin
          >
            <option value={0}>无</option>
            <option value={1}>1 小节</option>
            <option value={2}>2 小节</option>
          </select>
        </label>

        <label className="perf-check" title="录制期间节拍器（不改工程节拍器开关/设置，停止后恢复）">
          <input
            type="checkbox"
            checked={metronomeOn}
            disabled={recordControlsLocked}
            onChange={(e) => setMetronomeOn(e.target.checked)}
            data-perf-metronome
          />
          节拍器
        </label>

        <label className="perf-check" title="录制期间播放工程其他轨作为伴奏（目标轨已有音符也会播放）">
          <input
            type="checkbox"
            checked={playBacking}
            disabled={recordControlsLocked}
            onChange={(e) => setPlayBacking(e.target.checked)}
            data-perf-play-backing
          />
          播放伴奏
        </label>

        <label
          className="perf-check"
          title="Step 输入：按键逐音/和弦录入，松开全部键后提交当前步并自动前进；可设步长/时值/力度，生成 Take 预览后接受写入（不直接写工程）"
        >
          <input
            type="checkbox"
            checked={stepMode}
            disabled={recordControlsLocked || take !== null || autoRecording}
            onChange={(e) => handleToggleStepMode(e.target.checked)}
            data-perf-step-toggle
          />
          Step 输入
        </label>

        <label
          className="score-field perf-loop-field"
          title="循环区间（秒）：可在录制前直接填写；可配合循环区间单遍或循环叠录使用"
        >
          <span>循环</span>
          <input
            type="number"
            min={0}
            step={0.1}
            placeholder="起"
            value={loopStartText}
            disabled={recordControlsLocked}
            onChange={(e) => commitLoopStartText(e.target.value)}
            data-perf-loop-start
          />
          <span>–</span>
          <input
            type="number"
            min={0}
            step={0.1}
            placeholder="止"
            value={loopEndText}
            disabled={recordControlsLocked}
            onChange={(e) => commitLoopEndText(e.target.value)}
            data-perf-loop-end
          />
          <button
            type="button"
            className="score-btn perf-loop-clear"
            disabled={recordControlsLocked || (loopStart === null && loopEnd === null)}
            onClick={clearLoopRange}
            data-perf-loop-clear
            title="清除循环区间"
          >
            清
          </button>
        </label>

        <label
          className="perf-check"
          title="启用后从循环起点开始、在循环终点自动停止，单遍录制"
        >
          <input
            type="checkbox"
            checked={loopOnce}
            disabled={recordControlsLocked || !validLoopRange}
            onChange={(e) => {
              setLoopOnce(e.target.checked)
              if (e.target.checked) {
                setLoopOverdub(false)
                setPunchEnabled(false)
              }
            }}
            data-perf-loop-once
          />
          循环区间单遍
        </label>
        <label
          className="perf-check"
          title="循环叠录：从循环起点反复录制多遍，后续遍监听已录层；手动停止后在预览卡按层试听/静音/接受（不直接写工程）"
        >
          <input
            type="checkbox"
            checked={loopOverdub}
            disabled={recordControlsLocked || !validLoopRange}
            onChange={(e) => {
              setLoopOverdub(e.target.checked)
              if (e.target.checked) {
                setLoopOnce(false)
                setPunchEnabled(false)
              }
            }}
            data-perf-loop-overdub
          />
          循环叠录
        </label>
        <label
          className="perf-check"
          title="区间替换（Punch）：复用循环起止作为替换区间，从区间起点单遍录制并在终点自动停止；预览接受后替换目标 MIDI 轨区间内音符，区间外保留（需已有 MIDI 轨目标；单次提交可撤销）"
        >
          <input
            type="checkbox"
            checked={punchEnabled}
            disabled={recordControlsLocked || !validLoopRange || !idleRecordTarget.trackId}
            onChange={(e) => {
              setPunchEnabled(e.target.checked)
              if (e.target.checked) {
                setLoopOnce(false)
                setLoopOverdub(false)
              }
            }}
            data-perf-punch
          />
          区间替换（Punch）
        </label>

        {recordError && (
          <span className="score-error" data-perf-record-error>
            {recordError}
          </span>
        )}
      </div>

      <div className="perf-automation-bar" data-perf-automation-bar>
        <span className="perf-automation-title">自动化</span>
        <button
          type="button"
          className={`score-btn${autoRecording ? ' active' : ''}`}
          onClick={handleToggleAutomation}
          disabled={
            !autoRecording &&
            (!autoTargetTrack ||
              recordPhase !== 'idle' ||
              take !== null ||
              stepMode ||
              autoDraft !== null)
          }
          title={
            autoTargetTrack
              ? autoRecording
                ? '停止自动化录制并打开预览/编辑/试听/接受面板'
                : '开始录制 CC7 音量 / CC10 声像自动化：移动右侧滑杆或外接 MIDI CC7/CC10（可配合播放工程试听）；停止后预览/编辑/接受，不直接写工程'
              : '自动化录制需要已有 MIDI 轨目标（临时预设无工程轨可写入自动化）'
          }
          data-perf-auto-record
        >
          {autoRecording ? '■ 停止自动化' : '● 录制自动化'}
        </button>
        <label className="score-field perf-auto-slider" title="音量（CC7，0–127）">
          <span>音量 CC7</span>
          <input
            type="range"
            min={0}
            max={127}
            step={1}
            value={autoVolume}
            onChange={(e) => handleAutoSlider(7, Number(e.target.value))}
            data-perf-auto-volume
          />
          <small>{autoVolume}</small>
        </label>
        <label className="score-field perf-auto-slider" title="声像（CC10，0–127；64 居中）">
          <span>声像 CC10</span>
          <input
            type="range"
            min={0}
            max={127}
            step={1}
            value={autoPan}
            onChange={(e) => handleAutoSlider(10, Number(e.target.value))}
            data-perf-auto-pan
          />
          <small>{autoPan}</small>
        </label>
        <span
          className="perf-automation-status"
          data-perf-auto-status
          data-auto-recording={autoRecording ? 'true' : 'false'}
          data-auto-events={autoRecording ? automationRecorder.getPointCount() : 0}
          data-auto-ignored={autoRecording ? automationRecorder.getIgnoredCount() : 0}
        >
          {autoRecording
            ? `● 自动化录制中 · ${autoElapsed.toFixed(1)}s · 事件 ${automationRecorder.getPointCount()}${
                automationRecorder.getIgnoredCount() > 0
                  ? ` · 忽略 ${automationRecorder.getIgnoredCount()}`
                  : ''
              }`
            : autoNotice ??
              '白名单：CC7 音量 / CC10 声像（CC1/其他 CC/弯音/触后忽略）'}
        </span>
        {autoError && (
          <span className="score-error" data-perf-auto-error>
            {autoError}
          </span>
        )}
      </div>

      <div className="perf-ctrl-map-bar" data-perf-ctrl-map-bar>
        <span className="perf-sync-title">控制器映射</span>
        {controllerMappings.map((mapping) => {
          const label = mapping.parameter === 'volume' ? '音量' : '声像'
          const conflict = controllerMappingConflicts.includes(mapping.id)
          return (
            <span
              key={mapping.id}
              className={`perf-ctrl-map-item${conflict ? ' conflict' : ''}`}
              data-perf-ctrl-map-row={mapping.id}
            >
              <strong>{label}</strong>
              <label className="score-field" title={`把外接 MIDI CC 映射到${label}（自动化白名单）`}>
                <span>CC</span>
                <select
                  value={String(mapping.controller)}
                  onChange={(e) =>
                    updateControllerMapping(mapping.id, {
                      controller: Number(e.target.value),
                    })
                  }
                  data-perf-ctrl-map-cc={mapping.id}
                >
                  {Array.from({ length: 128 }, (_, cc) => (
                    <option key={cc} value={cc}>
                      {cc}
                      {COMMON_CC_LABELS[cc] ? ` · ${COMMON_CC_LABELS[cc]}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="score-field" title="仅响应该 MIDI 通道或全部通道">
                <span>通道</span>
                <select
                  value={mapping.channel === 'all' ? 'all' : String(mapping.channel)}
                  onChange={(e) =>
                    updateControllerMapping(mapping.id, {
                      channel:
                        e.target.value === 'all' ? 'all' : Number(e.target.value),
                    })
                  }
                  data-perf-ctrl-map-channel={mapping.id}
                >
                  <option value="all">全部</option>
                  {Array.from({ length: 16 }, (_, i) => (
                    <option key={i} value={i}>
                      {i + 1}
                    </option>
                  ))}
                </select>
              </label>
              <label className="perf-check" title="启用该映射">
                <input
                  type="checkbox"
                  checked={mapping.enabled}
                  onChange={(e) =>
                    updateControllerMapping(mapping.id, { enabled: e.target.checked })
                  }
                  data-perf-ctrl-map-enabled={mapping.id}
                />
                启用
              </label>
              {conflict && (
                <span
                  className="perf-ctrl-map-conflict"
                  data-perf-ctrl-map-conflict={mapping.id}
                >
                  同源冲突
                </span>
              )}
            </span>
          )
        })}
        <button
          type="button"
          className="score-btn"
          onClick={resetControllerMappings}
          title="恢复默认映射：CC7 → 音量 / CC10 → 声像"
          data-perf-ctrl-map-reset
        >
          恢复默认
        </button>
        <span className="perf-ctrl-map-hint">
          白名单：音量/声像；仅当前会话（不写工程）
        </span>
      </div>

      {stepMode && (
        <div className="perf-step-bar" data-perf-step-bar>
          <span className="perf-step-title">Step 输入</span>
          <label className="score-field" title="每步前进时值（按工程 BPM 换算秒）">
            <span>步长</span>
            <select
              value={stepGrid}
              onChange={(e) => setStepGrid(e.target.value as StepGrid)}
              data-perf-step-grid
            >
              {STEP_GRID_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="score-field" title="每个步进音符的时值（按工程 BPM 换算秒）">
            <span>时值</span>
            <select
              value={stepNoteGrid}
              onChange={(e) => setStepNoteGrid(e.target.value as StepGrid)}
              data-perf-step-note-grid
            >
              {STEP_GRID_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="score-field" title="步进音符固定力度 1–127">
            <span>力度</span>
            <input
              type="number"
              min={1}
              max={127}
              step={1}
              value={stepVelocity}
              onChange={(e) => {
                const next = Number(e.target.value)
                if (Number.isFinite(next)) {
                  setStepVelocity(Math.max(1, Math.min(127, Math.round(next))))
                }
              }}
              data-perf-step-velocity
            />
          </label>
          <span
            className="perf-step-status"
            data-perf-step-status
            data-step-index={stepSnapshot.stepIndex}
            data-step-cursor={stepSnapshot.cursorSec.toFixed(2)}
            data-step-notes={stepSnapshot.noteCount}
            data-step-pending={stepSnapshot.pendingCount}
          >
            第 {stepSnapshot.stepNumber} 步 · 起点 {stepSnapshot.cursorSec.toFixed(2)}s · 已录{' '}
            {stepSnapshot.noteCount} 音
            {stepSnapshot.pendingCount > 0
              ? ` · 当前和弦 ${stepSnapshot.pendingCount} 音（松开全部键提交）`
              : ''}
          </span>
          <button
            type="button"
            className="score-btn"
            onClick={() => stepInput.undoStep()}
            disabled={stepSnapshot.noteCount === 0 && stepSnapshot.pendingCount === 0}
            title="取消当前未提交和弦或回退最后一步"
            data-perf-step-undo
          >
            回退
          </button>
          <button
            type="button"
            className="score-btn"
            onClick={() => stepInput.skipStep()}
            disabled={stepSnapshot.pendingCount > 0}
            title="休止/跳过当前步，光标前进一个步长"
            data-perf-step-skip
          >
            休止/跳过
          </button>
          <button
            type="button"
            className="score-btn"
            onClick={() => stepInput.clear()}
            disabled={stepSnapshot.noteCount === 0 && stepSnapshot.pendingCount === 0}
            title="清空 Step 草稿与光标"
            data-perf-step-clear
          >
            清除
          </button>
          <button
            type="button"
            className="score-btn primary"
            onClick={handleStepToTake}
            disabled={
              take !== null ||
              stepSnapshot.noteCount === 0 ||
              stepSnapshot.pendingCount > 0
            }
            title="把当前 Step 草稿转成 Take 预览（不直接写工程）"
            data-perf-step-generate
          >
            生成 Take 预览
          </button>
          <span className="perf-step-hint">
            按键可同时按住组成和弦；全部松开后写入当前步并自动前进；Step 输入不写工程
          </span>
        </div>
      )}

      {retainedTakes.length > 0 && (
        <div className="perf-takes-bar" data-perf-takes-bar>
          <span className="perf-takes-title">
            保留 Take（{retainedTakes.length}/{MAX_RETAINED_TAKES}）
          </span>
          {retainedTakes.map((entry) => (
            <span
              key={entry.id}
              className="perf-retained-take"
              data-perf-retained-take
              data-take-id={entry.id}
              data-kind={entry.kind}
              data-note-count={entry.noteCount}
            >
              <button
                type="button"
                className="perf-retained-select"
                onClick={() => handleSelectRetainedTake(entry.id)}
                title="载入到预览卡；当前预览若存在会保留到列表（仅内存草稿，不写工程）"
                data-perf-retained-select
              >
                <span className="perf-retained-kind">{entry.label}</span>
                <span>{entry.presetName}</span>
                <small>
                  {entry.noteCount} 音 · {entry.durationSec.toFixed(2)}s
                </small>
              </button>
              <button
                type="button"
                className="perf-retained-delete"
                onClick={() => handleDeleteRetainedTake(entry.id)}
                title="丢弃这个保留 Take（仅内存草稿）"
                data-perf-retained-delete
              >
                ×
              </button>
            </span>
          ))}
          <button
            type="button"
            className="score-btn"
            onClick={handleClearRetainedTakes}
            title="清空全部保留 Take（不写工程）"
            data-perf-takes-clear
          >
            清空保留
          </button>
        </div>
      )}

      <div className="perf-status">
        <span>
          {surface === 'keys'
            ? `电脑键盘：${PERFORMANCE_KEYBOARD_HINT}`
            : surface === 'pads'
              ? '鼓垫：多指同按；Roll 开时按住连击'
              : '弦乐：吉他/贝斯指板 · 横向滑动滑音 · 闷音简化短音'}
        </span>
        <span>目标：{snap.targetLabel || '—'}</span>
        {lastAccepted ? (
          <>
            <span className="perf-accepted" data-perf-accepted>
              已写入「{lastAccepted.clipName}」→「{lastAccepted.trackName}」
              {lastAccepted.createdTrack ? '（新建轨道）' : ''}
              {lastAccepted.punchRange
                ? ` · 已替换区间 ${lastAccepted.punchRange.startTime.toFixed(
                    2,
                  )}–${lastAccepted.punchRange.endTime.toFixed(2)}s（清理 ${
                    lastAccepted.punchRemovedNotes ?? 0
                  } 音${
                    lastAccepted.punchTrimmedNotes
                      ? `，裁剪 ${lastAccepted.punchTrimmedNotes} 音`
                      : ''
                  }）`
                : ''}
            </span>
            <button
              type="button"
              className="score-btn perf-open-pianoroll"
              onClick={openAcceptedInPianoRoll}
              data-perf-open-pianoroll
            >
              打开钢琴卷帘
            </button>
          </>
        ) : (
          <span className="perf-status-hint">
            调试模式只试听、不写工程；录制仅在接受 Take 时单次提交写入 MIDI 片段（可撤销）；切换目标 /
            失焦 / 离开页面自动全部停音
          </span>
        )}
      </div>

      {take && previewTrack && (
        <TakePreviewCard
          key={take.id}
          take={take}
          targetLabel={previewTargetLabel}
          previewTrack={previewTrack}
          onAccept={handleAcceptTake}
          onReject={handleRejectTake}
          onRetake={handleRetake}
          onSaveSeed={handleSaveSeed}
          onPark={handleParkTake}
          seedNotice={seedNotice}
        />
      )}
      {autoDraft && (
        <AutomationDialog
          draft={autoDraft}
          targetTrack={tracks.find((track) => track.id === autoDraft.targetTrackId) ?? null}
          targetLabel={
            tracks.find((track) => track.id === autoDraft.targetTrackId)?.name ??
            autoDraft.preset.name
          }
          onAccept={handleAcceptAutomation}
          onClose={() => {
            setAutoDraft(null)
            setAutoError(null)
          }}
        />
      )}
    </div>
  )
}
