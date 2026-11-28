import { beforeEach, describe, expect, it } from 'vitest'
import { createProject } from '../../audio/Clip'
import { useProjectStore } from '../projectStore'

function resetStore(): void {
  useProjectStore.setState({
    project: createProject(),
    past: [],
    future: [],
    isDirty: false,
    projectPath: null,
    currentClipId: null,
    selectedClipIds: [],
    currentTrackId: null,
    _lastLabel: null,
    _lastCommitAt: 0,
  })
}

describe('undo/redo', () => {
  beforeEach(resetStore)

  it('walks back through add / rename / remove track', () => {
    const track = useProjectStore.getState().addTrackWithClip('vocals.wav', '/tmp/vocals.wav', 8)
    const originalName = track.name

    useProjectStore.getState().renameTrack(track.id, '主唱')
    useProjectStore.getState().removeTrack(track.id)
    expect(useProjectStore.getState().project.tracks).toHaveLength(0)

    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.tracks).toHaveLength(1)
    expect(useProjectStore.getState().project.tracks[0]?.name).toBe('主唱')

    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.tracks[0]?.name).toBe(originalName)

    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.tracks).toHaveLength(0)

    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.tracks).toHaveLength(1)
  })

  it('keeps at most 50 undo entries', () => {
    for (let i = 0; i < 70; i++) {
      useProjectStore.getState().commit(`step-${i}`)
    }
    expect(useProjectStore.getState().past.length).toBeLessThanOrEqual(50)
  })
})
