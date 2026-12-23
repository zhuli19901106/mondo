import { beforeEach, describe, expect, it } from 'vitest'
import { createProject, createTrack } from '../../audio/Clip'
import { fromPersisted, toPersisted } from '../../project/schema'
import { DEFAULT_UI, useProjectStore } from '../projectStore'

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

describe('acceptTrackAutomation store action (B4-2)', () => {
  beforeEach(resetStore)

  it('writes normalized track automation in a single undoable commit and persists via schema v9', () => {
    const project = createProject()
    const track = createTrack(0, 'midi', 'Lead')
    project.tracks.push(track)
    useProjectStore.setState({ project })
    useProjectStore.getState().commit('__seed__')
    useProjectStore.setState({ past: [], future: [], isDirty: false, _lastLabel: null, _lastCommitAt: 0 })

    const result = useProjectStore.getState().acceptTrackAutomation({
      trackId: track.id,
      lanes: [
        {
          parameter: 'volume',
          points: [
            { timeSec: 1, value: 0.9 },
            { timeSec: 0, value: 0.4 },
          ],
        },
        {
          parameter: 'pan',
          points: [{ timeSec: 0.5, value: 0.5 }],
        },
      ],
    })
    expect(result).toEqual({ ok: true, pointCount: 3 })
    const state = useProjectStore.getState()
    expect(state.project.tracks[0]?.automation).toEqual([
      {
        parameter: 'volume',
        points: [
          { timeSec: 0, value: 0.4 },
          { timeSec: 1, value: 0.9 },
        ],
      },
      { parameter: 'pan', points: [{ timeSec: 0.5, value: 0.5 }] },
    ])
    expect(state.past).toHaveLength(1)
    expect(state.isDirty).toBe(true)
    // static track gain/pan are not changed by automation accept
    expect(state.project.tracks[0]?.gain).toBe(1)
    expect(state.project.tracks[0]?.pan).toBe(0)

    const persisted = toPersisted(state.project, {})
    expect(persisted.version).toBe(14)
    const loaded = fromPersisted(persisted, {})
    expect(loaded.project.tracks[0]?.automation).toEqual(state.project.tracks[0]?.automation)

    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.tracks[0]?.automation).toBeUndefined()
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.tracks[0]?.automation).toHaveLength(2)
  })

  it('rejects missing track or empty automation without commit', () => {
    const project = createProject()
    const track = createTrack(0, 'audio', 'Audio')
    const midiTrack = createTrack(1, 'midi', 'Lead')
    project.tracks.push(track, midiTrack)
    useProjectStore.setState({ project })
    useProjectStore.getState().commit('__seed__')
    useProjectStore.setState({ past: [], future: [], isDirty: false, _lastLabel: null, _lastCommitAt: 0 })

    expect(
      useProjectStore.getState().acceptTrackAutomation({
        trackId: 'missing',
        lanes: [{ parameter: 'volume', points: [{ timeSec: 0, value: 0.5 }] }],
      }),
    ).toEqual({ ok: false, pointCount: 0 })
    expect(
      useProjectStore.getState().acceptTrackAutomation({
        trackId: track.id,
        lanes: [],
      }),
    ).toEqual({ ok: false, pointCount: 0 })
    expect(
      useProjectStore.getState().acceptTrackAutomation({
        trackId: midiTrack.id,
        lanes: [],
      }),
    ).toEqual({ ok: false, pointCount: 0 })
    useProjectStore.getState().acceptTrackAutomation({
      trackId: midiTrack.id,
      lanes: [{ parameter: 'volume', points: [{ timeSec: Number.NaN, value: 0.5 }] }],
    })
    const state = useProjectStore.getState()
    expect(state.past).toHaveLength(0)
    expect(state.project.tracks.every((item) => !item.automation)).toBe(true)
  })

  it('accepts audio track automation in a single undoable commit without changing static gain/pan', () => {
    const project = createProject()
    const track = createTrack(0, 'audio', 'Audio Bed')
    track.gain = 0.7
    track.pan = -0.2
    project.tracks.push(track)
    useProjectStore.setState({ project })
    useProjectStore.getState().commit('__seed__')
    useProjectStore.setState({ past: [], future: [], isDirty: false, _lastLabel: null, _lastCommitAt: 0 })

    const result = useProjectStore.getState().acceptTrackAutomation({
      trackId: track.id,
      lanes: [
        {
          parameter: 'volume',
          points: [
            { timeSec: 2, value: 0.6 },
            { timeSec: 0, value: 0.2 },
          ],
        },
        { parameter: 'pan', points: [{ timeSec: 1, value: 0.5 }] },
      ],
    })
    expect(result).toEqual({ ok: true, pointCount: 3 })
    let state = useProjectStore.getState()
    expect(state.project.tracks[0]?.automation).toEqual([
      {
        parameter: 'volume',
        points: [
          { timeSec: 0, value: 0.2 },
          { timeSec: 2, value: 0.6 },
        ],
      },
      { parameter: 'pan', points: [{ timeSec: 1, value: 0.5 }] },
    ])
    expect(state.project.tracks[0]?.gain).toBe(0.7)
    expect(state.project.tracks[0]?.pan).toBe(-0.2)
    expect(state.past).toHaveLength(1)
    // persisted schema v9 roundtrip preserves audio track automation
    const persisted = toPersisted(state.project, {})
    expect(persisted.version).toBe(14)
    expect(persisted.tracks[0]?.automation).toEqual(state.project.tracks[0]?.automation)
    const loaded = fromPersisted(persisted, {})
    expect(loaded.project.tracks[0]?.automation).toEqual(state.project.tracks[0]?.automation)

    useProjectStore.getState().undo()
    state = useProjectStore.getState()
    expect(state.project.tracks[0]?.automation).toBeUndefined()
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.tracks[0]?.automation).toHaveLength(2)
  })

  it('clears existing track automation in a single undoable commit and rejects empty/missing', () => {
    const project = createProject()
    const track = createTrack(0, 'audio', 'Audio Bed')
    project.tracks.push(track)
    useProjectStore.setState({ project })
    useProjectStore.getState().commit('__seed__')
    useProjectStore.setState({ past: [], future: [], isDirty: false, _lastLabel: null, _lastCommitAt: 0 })

    // nothing to clear yet: no commit
    expect(
      useProjectStore.getState().clearTrackAutomation({ trackId: track.id }),
    ).toEqual({ ok: false, removedPoints: 0 })
    expect(
      useProjectStore.getState().clearTrackAutomation({ trackId: 'missing' }),
    ).toEqual({ ok: false, removedPoints: 0 })
    expect(useProjectStore.getState().past).toHaveLength(0)

    useProjectStore.getState().acceptTrackAutomation({
      trackId: track.id,
      lanes: [
        {
          parameter: 'volume',
          points: [
            { timeSec: 0, value: 0.4 },
            { timeSec: 1, value: 0.8 },
          ],
        },
        { parameter: 'pan', points: [{ timeSec: 0.5, value: 0.5 }] },
      ],
    })
    const before = useProjectStore.getState().past.length
    expect(
      useProjectStore.getState().clearTrackAutomation({ trackId: track.id }),
    ).toEqual({ ok: true, removedPoints: 3 })
    let state = useProjectStore.getState()
    expect(state.project.tracks[0]?.automation).toBeUndefined()
    expect(state.past).toHaveLength(before + 1)
    expect(state.project.tracks[0]?.gain).toBe(1)
    expect(state.project.tracks[0]?.pan).toBe(0)

    useProjectStore.getState().undo()
    state = useProjectStore.getState()
    expect(state.project.tracks[0]?.automation).toHaveLength(2)
    useProjectStore.getState().redo()
    state = useProjectStore.getState()
    expect(state.project.tracks[0]?.automation).toBeUndefined()
  })
})
