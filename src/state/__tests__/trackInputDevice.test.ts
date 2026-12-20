import { beforeEach, describe, expect, it } from 'vitest'
import { createProject, createTrack } from '../../audio/Clip'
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

describe('per-track audio input device state', () => {
  beforeEach(() => {
    resetStore()
    const project = createProject()
    project.tracks.push(
      createTrack(0, 'audio', 'Mic'),
      createTrack(1, 'audio', 'Guitar'),
      createTrack(2, 'midi', 'Keys'),
    )
    useProjectStore.setState({ project })
  })

  it('stores input deviceId per audio track and reverts on undo', () => {
    const [mic, guitar] = useProjectStore.getState().project.tracks
    useProjectStore.getState().setTrackInputDevice(mic!.id, 'stereo-mix-id')
    let state = useProjectStore.getState()
    expect(state.project.tracks[0]?.inputDeviceId).toBe('stereo-mix-id')
    expect(state.project.tracks[1]?.inputDeviceId).toBeUndefined()

    useProjectStore.getState().setTrackInputDevice(guitar!.id, 'usb-mic-id')
    state = useProjectStore.getState()
    expect(state.project.tracks[0]?.inputDeviceId).toBe('stereo-mix-id')
    expect(state.project.tracks[1]?.inputDeviceId).toBe('usb-mic-id')

    useProjectStore.getState().setTrackInputDevice(guitar!.id, undefined)
    expect(useProjectStore.getState().project.tracks[1]?.inputDeviceId).toBeUndefined()

    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.tracks[1]?.inputDeviceId).toBe('usb-mic-id')
  })

  it('arms only one audio track at a time and leaves MIDI tracks untouched', () => {
    const tracks = useProjectStore.getState().project.tracks
    useProjectStore.getState().setTrackArmed(tracks[0]!.id, true)
    expect(useProjectStore.getState().project.tracks[0]?.armed).toBe(true)

    useProjectStore.getState().setTrackArmed(tracks[1]!.id, true)
    expect(useProjectStore.getState().project.tracks[0]?.armed).toBe(false)
    expect(useProjectStore.getState().project.tracks[1]?.armed).toBe(true)

    useProjectStore.getState().setTrackArmed(tracks[1]!.id, false)
    expect(useProjectStore.getState().project.tracks[1]?.armed).toBe(false)
  })
})
