import { beforeEach, describe, expect, it } from 'vitest'
import { createProject, createTrack } from '../../audio/Clip'
import { commandBus } from '../../commands/bus'
import { CMD } from '../../commands/ids'
import { registerAllCommands } from '../../commands/registry'
import { DEFAULT_UI, useProjectStore } from '../projectStore'

function resetStoreWithTracks(): string[] {
  const project = createProject()
  project.tracks.push(createTrack(0, 'audio', 'Audio 1'))
  project.tracks.push(createTrack(1, 'audio', 'Audio 2'))
  project.tracks.push(createTrack(2, 'midi', 'MIDI 1'))
  useProjectStore.setState({
    project,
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
  return project.tracks.map((t) => t.id)
}

describe('R0-BC batch copy effects to all tracks', () => {
  beforeEach(() => {
    resetStoreWithTracks()
  })

  it('copies source chain to all other tracks with fresh effect ids and reverts in one undo step', () => {
    const [sourceId, audio2Id, midiId] = resetStoreWithTracks()
    const store = useProjectStore
    const gainId = store.getState().addEffect(sourceId!, 'gain')!
    store.getState().addEffect(sourceId!, 'delay')
    store.getState().setEffectParam(sourceId!, gainId, 'gain', 0.5)
    const sourceEffects = store.getState().project.tracks[0]!.effects!
    expect(sourceEffects.map((e) => e.type)).toEqual(['gain', 'delay'])

    const pastBefore = store.getState().past.length
    const copied = store.getState().copyEffectsToAllTracks(sourceId!)
    expect(copied).toBe(2)
    expect(store.getState().past.length).toBe(pastBefore + 1)

    const byId = new Map(store.getState().project.tracks.map((t) => [t.id, t]))
    const targetA = byId.get(audio2Id!)!
    const targetB = byId.get(midiId!)!
    expect(targetA.effects!.map((e) => e.type)).toEqual(['gain', 'delay'])
    expect(targetB.effects!.map((e) => e.type)).toEqual(['gain', 'delay'])
    expect(targetA.effects![0]!.params).toEqual({ gain: 0.5 })
    expect(targetB.effects![0]!.params).toEqual({ gain: 0.5 })
    const allIds = new Set([
      ...sourceEffects.map((e) => e.id),
      ...targetA.effects!.map((e) => e.id),
      ...targetB.effects!.map((e) => e.id),
    ])
    expect(allIds.size).toBe(6)

    store.getState().undo()
    const afterUndo = new Map(store.getState().project.tracks.map((t) => [t.id, t]))
    expect(afterUndo.get(audio2Id!)!.effects ?? []).toEqual([])
    expect(afterUndo.get(midiId!)!.effects ?? []).toEqual([])
    expect(afterUndo.get(sourceId!)!.effects!.map((e) => e.type)).toEqual(['gain', 'delay'])

    store.getState().redo()
    const afterRedo = new Map(store.getState().project.tracks.map((t) => [t.id, t]))
    expect(afterRedo.get(audio2Id!)!.effects!.map((e) => e.type)).toEqual(['gain', 'delay'])
    expect(afterRedo.get(midiId!)!.effects!.map((e) => e.type)).toEqual(['gain', 'delay'])
  })

  it('is a no-op returning 0 when source has no effects or only one track exists', () => {
    const [sourceId] = resetStoreWithTracks()
    const store = useProjectStore
    const pastBefore = store.getState().past.length
    expect(store.getState().copyEffectsToAllTracks(sourceId!)).toBe(0)
    expect(store.getState().past.length).toBe(pastBefore)
    expect(store.getState().copyEffectsToAllTracks('missing-track')).toBe(0)
    expect(store.getState().past.length).toBe(pastBefore)
  })

  it('bypassAll/removeAll commands target selected track and setAllEffectsEnabled toggles one track', async () => {
    const [firstId, secondId, thirdId] = resetStoreWithTracks()
    const store = useProjectStore
    store.getState().addEffect(firstId!, 'gain')
    const g2 = store.getState().addEffect(secondId!, 'gain')!
    const g3 = store.getState().addEffect(secondId!, 'delay')!
    registerAllCommands()
    store.setState({ currentTrackId: secondId })
    await commandBus.dispatch(CMD.EFFECTS_REMOVE_ALL, { source: 'system' })
    const afterRemove = store.getState().project.tracks
    expect(afterRemove[0]!.effects!.map((e) => e.type)).toEqual(['gain'])
    expect(afterRemove[1]!.effects ?? []).toEqual([])
    expect(afterRemove[2]!.effects ?? []).toEqual([])
    store.getState().undo()
    expect(store.getState().project.tracks[1]!.effects!.map((e) => e.id)).toEqual([g2, g3])
    await commandBus.dispatch(CMD.EFFECTS_BYPASS_ALL, { source: 'system' })
    expect(store.getState().project.tracks[1]!.effects!.every((e) => !e.enabled)).toBe(true)
    expect(store.getState().project.tracks[0]!.effects![0]!.enabled).toBe(true)
    store.getState().setAllEffectsEnabled(secondId!, true)
    expect(store.getState().project.tracks[1]!.effects!.every((e) => e.enabled)).toBe(true)
    store.getState().setAllEffectsEnabled(secondId!, false)
    expect(store.getState().project.tracks[1]!.effects!.every((e) => !e.enabled)).toBe(true)
    expect(store.getState().project.tracks[2]!.effects ?? []).toEqual([])
    expect(thirdId).toBeTruthy()
  })
})
