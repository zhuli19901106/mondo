import { beforeEach, describe, expect, it } from 'vitest'
import {
  createMidiClip,
  createMidiNote,
  createProject,
  createTrack,
  isMidiClip,
} from '../../audio/Clip'
import { fromPersisted, toPersisted } from '../../project/schema'
import { PERFORMANCE_PRESETS } from '../../performance/presets'
import { DEFAULT_UI, useProjectStore } from '../projectStore'

/** 把 store 重置为干净空工程，同时让 store 内部的 lastCommittedProject 对齐当前空工程。 */
function resetStore(): void {
  useProjectStore.setState({
    project: createProject(),
    ui: { ...DEFAULT_UI },
    past: [],
    future: [],
    isDirty: false,
    projectPath: null,
    currentClipId: null,
    selectedClipIds: [],
    currentTrackId: null,
    currentTime: 0,
    arrangeTime: 0,
    isPlaying: false,
    isPaused: false,
    loopStart: null,
    loopEnd: null,
    _lastLabel: null,
    _lastCommitAt: 0,
  })
  useProjectStore.getState().commit('__test_reset__')
  useProjectStore.setState({
    past: [],
    future: [],
    isDirty: false,
    _lastLabel: null,
    _lastCommitAt: 0,
  })
}

/** 预置任意 project（测试夹具），并把它对齐为撤销基线。 */
function seedProject(project: ReturnType<typeof createProject>): void {
  useProjectStore.setState({ project })
  useProjectStore.getState().commit('__test_seed__')
  useProjectStore.setState({
    past: [],
    future: [],
    isDirty: false,
    _lastLabel: null,
    _lastCommitAt: 0,
  })
}

describe('acceptPerformanceTake store action (B1)', () => {
  beforeEach(resetStore)

  it('writes to an existing MIDI track in a single undoable commit', () => {
    const project = createProject()
    const track = createTrack(0, 'midi', 'Lead')
    project.tracks.push(track)
    seedProject(project)

    const result = useProjectStore.getState().acceptPerformanceTake({
      name: '演奏 · 锯齿波',
      targetTrackId: track.id,
      preset: PERFORMANCE_PRESETS[2]!,
      notes: [
        createMidiNote(60, 0.1, 0.4, 90),
        createMidiNote(64, 0.6, 0.5, 200),
      ],
      startTime: 2,
      duration: 1.2,
    })

    const state = useProjectStore.getState()
    expect(result.createdTrack).toBe(false)
    expect(result.trackId).toBe(track.id)
    expect(result.trackName).toBe('Lead')
    expect(state.project.tracks).toHaveLength(1)
    expect(state.project.clips).toHaveLength(1)
    expect(state.currentClipId).toBe(result.clip.id)
    expect(state.selectedClipIds).toEqual([result.clip.id])
    expect(state.currentTrackId).toBe(track.id)
    expect(state.past).toHaveLength(1)
    expect(state.isDirty).toBe(true)
    const clip = state.project.clips[0]
    expect(clip && isMidiClip(clip)).toBe(true)
    if (!clip || !isMidiClip(clip)) return
    expect(clip.name).toBe('演奏 · 锯齿波')
    expect(clip.startTime).toBe(2)
    expect(clip.duration).toBe(1.2)
    expect(clip.trackId).toBe(track.id)
    expect(clip.notes).toHaveLength(2)
    expect(clip.notes[0]).toMatchObject({ pitch: 60, velocity: 90, startSec: 0.1, durationSec: 0.4 })
    // 超出范围的力度在写入时被夹紧
    expect(clip.notes[1]).toMatchObject({ pitch: 64, velocity: 127, startSec: 0.6 })
    expect(clip.notes[0]!.id).not.toBe(clip.notes[1]!.id)

    // 撤销：片段移除、轨道保留；重做恢复
    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.clips).toHaveLength(0)
    expect(useProjectStore.getState().project.tracks).toHaveLength(1)
    expect(useProjectStore.getState().past).toHaveLength(0)
    useProjectStore.getState().redo()
    const redone = useProjectStore.getState().project.clips[0]
    expect(redone && isMidiClip(redone) && redone.notes).toHaveLength(2)
  })

  it('creates a new MIDI track with preset snapshot when no target track exists', () => {
    const preset = PERFORMANCE_PRESETS[0]! // 正弦波
    const result = useProjectStore.getState().acceptPerformanceTake({
      targetTrackId: null,
      preset,
      notes: [createMidiNote(67, 0, 0.5, 80)],
      startTime: 0,
      duration: 0.8,
    })

    const state = useProjectStore.getState()
    expect(result.createdTrack).toBe(true)
    expect(state.project.tracks).toHaveLength(1)
    const track = state.project.tracks[0]!
    expect(track.kind).toBe('midi')
    expect(track.name).toBe('演奏 · 正弦波')
    expect(track.gain).toBeCloseTo(0.8, 6)
    expect(track.pan).toBe(0)
    expect(track.instrument).toEqual({
      source: 'built-in:sine',
      program: 80,
      name: '正弦波',
    })
    expect(state.project.clips).toHaveLength(1)
    const clip = state.project.clips[0]!
    expect(clip.trackId).toBe(track.id)
    expect(clip.startTime).toBe(0)
    expect(clip.duration).toBe(0.8)
    expect(state.selectedClipIds).toEqual([clip.id])
    expect(state.past).toHaveLength(1)

    // 一次撤销同时移除新轨与片段
    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.tracks).toHaveLength(0)
    expect(useProjectStore.getState().project.clips).toHaveLength(0)
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.tracks).toHaveLength(1)
    expect(useProjectStore.getState().project.clips).toHaveLength(1)
  })

  it('creates drumKit track for GM drum preset and falls back when target id is missing', () => {
    const result = useProjectStore.getState().acceptPerformanceTake({
      name: '鼓 Take',
      targetTrackId: 'missing_track',
      preset: PERFORMANCE_PRESETS.find((p) => p.id === 'drums-gm')!,
      notes: [createMidiNote(36, 0.1, 0.1, 110)],
      startTime: 1,
      duration: 0.6,
    })
    const track = useProjectStore.getState().project.tracks[0]!
    expect(result.createdTrack).toBe(true)
    expect(track.drumKit).toBe(true)
    expect(track.instrument).toBeUndefined()
    expect(result.clip.name).toBe('鼓 Take')
    expect(result.clip.duration).toBe(0.6)
    expect(result.clip.startTime).toBe(1)
  })

  it('replaces only notes inside punch range in a single undoable commit', () => {
    const project = createProject()
    const track = createTrack(0, 'midi', 'Lead')
    project.tracks.push(track)
    const oldClip = createMidiClip(
      track.id,
      [
        createMidiNote(60, 0.2, 0.2, 90), // abs 0.2 outside [1,2]
        createMidiNote(62, 1.2, 0.2, 90), // abs 1.2 inside -> removed
        createMidiNote(64, 2.2, 0.2, 90), // abs 2.2 outside
      ],
      3,
      0,
      'Old',
    )
    project.clips.push(oldClip)
    seedProject(project)

    const result = useProjectStore.getState().acceptPerformanceTake({
      name: 'Punch Take',
      targetTrackId: track.id,
      preset: PERFORMANCE_PRESETS[0]!,
      notes: [createMidiNote(72, 0.1, 0.3, 100)],
      startTime: 1,
      duration: 1,
      punchRange: { startTime: 1, endTime: 2 },
    })
    expect(result.createdTrack).toBe(false)
    expect(result.punch).toEqual({
      startTime: 1,
      endTime: 2,
      removedNotes: 1,
      trimmedNotes: 0,
      removedClips: 0,
    })
    expect(result.clip.startTime).toBe(1)
    expect(result.clip.duration).toBe(1)
    expect(result.clip.notes).toHaveLength(1)
    expect(result.clip.notes[0]).toMatchObject({ pitch: 72, startSec: 0.1, durationSec: 0.3 })

    const state = useProjectStore.getState()
    expect(state.project.tracks).toHaveLength(1)
    expect(state.project.clips).toHaveLength(2)
    const updatedOld = state.project.clips.find((c) => c.id === oldClip.id)
    expect(updatedOld && isMidiClip(updatedOld)).toBe(true)
    if (updatedOld && isMidiClip(updatedOld)) {
      expect(updatedOld.notes.map((n) => n.pitch).sort()).toEqual([60, 64])
    }
    expect(state.past).toHaveLength(1)
    expect(state.currentClipId).toBe(result.clip.id)

    useProjectStore.getState().undo()
    const undone = useProjectStore.getState().project.clips
    expect(undone).toHaveLength(1)
    const restored = undone[0]
    expect(restored && isMidiClip(restored) && restored.notes.map((n) => n.pitch).sort()).toEqual([
      60, 62, 64,
    ])
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.clips).toHaveLength(2)
  })

  it('sanitizes notes and keeps take clip fields through schema roundtrip', () => {
    const result = useProjectStore.getState().acceptPerformanceTake({
      targetTrackId: '',
      preset: PERFORMANCE_PRESETS[3]!, // 三角波
      notes: [
        createMidiNote(130, -0.4, 0.4, 300),
        { ...createMidiNote(60, 1, 0.5, 90), pitch: Number.NaN },
      ],
      startTime: -2,
      duration: 0.1,
    })
    const clip = result.clip
    expect(clip.startTime).toBe(0)
    expect(clip.duration).toBeCloseTo(0.4, 6)
    expect(clip.notes).toHaveLength(1)
    expect(clip.notes[0]).toMatchObject({
      pitch: 127,
      velocity: 127,
      startSec: 0,
      durationSec: 0.4,
    })

    const project = useProjectStore.getState().project
    const persisted = toPersisted(project, {})
    const loaded = fromPersisted(persisted, {})
    expect(loaded.project.tracks[0]?.instrument).toMatchObject({
      source: 'built-in:triangle',
      program: 83,
      name: '三角波',
    })
    const loadedClip = loaded.project.clips[0]
    expect(loadedClip && isMidiClip(loadedClip)).toBe(true)
    if (loadedClip && isMidiClip(loadedClip)) {
      expect(loadedClip.name).toBe('演奏 · 三角波')
      expect(loadedClip.notes[0]).toMatchObject({
        pitch: 127,
        velocity: 127,
        durationSec: 0.4,
      })
    }
  })
})
