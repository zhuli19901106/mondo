import { beforeEach, describe, expect, it } from 'vitest'
import { createMidiClip, createMidiNote, createProject, createTrack } from '../../audio/Clip'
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
}

describe('score view navigation', () => {
  beforeEach(resetStore)

  it('selects the first MIDI clip when entering score view and restores arrange time', () => {
    const project = createProject()
    const midiTrack = createTrack(0, 'midi', 'Lead')
    const midiClip = createMidiClip(midiTrack.id, [createMidiNote(60, 0, 1)], 4, 8, 'Lead Clip')
    project.tracks.push(midiTrack)
    project.clips.push(midiClip)
    useProjectStore.setState({ project, currentTime: 2, arrangeTime: 0 })

    useProjectStore.getState().setView('score')
    let state = useProjectStore.getState()
    expect(state.ui.view).toBe('score')
    expect(state.currentClipId).toBe(midiClip.id)
    expect(state.selectedClipIds).toEqual([midiClip.id])
    expect(state.currentTrackId).toBe(midiTrack.id)
    expect(state.currentTime).toBe(8)

    useProjectStore.getState().setView('arrange')
    state = useProjectStore.getState()
    expect(state.ui.view).toBe('arrange')
    expect(state.currentTime).toBe(2)
  })

  it('keeps current audio clip selection when entering detail, and picks MIDI for score', () => {
    const project = createProject()
    const midiTrack = createTrack(0, 'midi', 'Lead')
    const midiClip = createMidiClip(midiTrack.id, [], 4, 6, 'MIDI')
    project.tracks.push(midiTrack)
    project.clips.push(midiClip)
    useProjectStore.setState({
      project,
      currentClipId: null,
      currentTime: 1,
      arrangeTime: 0,
    })
    useProjectStore.getState().setView('score')
    const state = useProjectStore.getState()
    expect(state.currentClipId).toBe(midiClip.id)
    expect(state.currentTime).toBe(6)
  })
})
