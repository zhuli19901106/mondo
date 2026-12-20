import { beforeEach, describe, expect, it } from 'vitest'
import { createMidiNote, createProject } from '../../audio/Clip'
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

  it('undoes instrument, drum kit and reverb send changes', () => {
    const track = useProjectStore.getState().addTrack('midi', 'Lead')
    useProjectStore.getState().setInstrument(track.id, {
      source: 'built-in:sawtooth',
      program: 82,
      name: '锯齿主音',
    })
    useProjectStore.getState().setDrumKit(track.id, true)
    useProjectStore.getState().setTrackSend(track.id, 0.2)

    let current = useProjectStore.getState().project.tracks.find((t) => t.id === track.id)
    expect(current?.instrument?.source).toBe('built-in:sawtooth')
    expect(current?.drumKit).toBe(true)
    expect(current?.sends?.reverb).toBe(0.2)

    useProjectStore.getState().undo()
    current = useProjectStore.getState().project.tracks.find((t) => t.id === track.id)
    expect(current?.sends?.reverb).toBeUndefined()

    useProjectStore.getState().undo()
    current = useProjectStore.getState().project.tracks.find((t) => t.id === track.id)
    expect(current?.drumKit).toBeUndefined()

    useProjectStore.getState().undo()
    current = useProjectStore.getState().project.tracks.find((t) => t.id === track.id)
    expect(current?.instrument).toBeUndefined()
  })

  it('replaces notes, duplicates and deletes clips as single undo steps', () => {
    const track = useProjectStore.getState().addTrack('midi', 'Lead')
    const clip = useProjectStore.getState().addMidiClip(track.id, [], 4)
    const note = createMidiNote(62, 0, 1, 90)
    useProjectStore.getState().replaceMidiClipNotes(clip.id, [note], 8)
    let updated = useProjectStore
      .getState()
      .project.clips.find((c) => c.id === clip.id && c.kind === 'midi')
    expect(updated?.kind === 'midi' ? updated.notes.length : 0).toBe(1)
    expect(updated?.duration).toBe(8)

    const dup = useProjectStore.getState().duplicateClipAt(clip.id, {
      startTime: 10,
      name: '副本',
    })
    expect(dup?.startTime).toBe(10)
    expect(useProjectStore.getState().project.clips).toHaveLength(2)

    expect(useProjectStore.getState().removeClip(dup!.id)).toBe(true)
    expect(useProjectStore.getState().project.clips).toHaveLength(1)

    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.clips).toHaveLength(2)
    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.clips).toHaveLength(1)
    useProjectStore.getState().undo()
    updated = useProjectStore
      .getState()
      .project.clips.find((c) => c.id === clip.id && c.kind === 'midi')
    expect(updated?.kind === 'midi' ? updated.notes.length : 0).toBe(0)
  })
})
