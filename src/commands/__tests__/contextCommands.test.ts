import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  createClip,
  createMidiClip,
  createProject,
  createTrack,
} from '../../audio/Clip'
import { DEFAULT_UI, useProjectStore } from '../../state/projectStore'
import { commandBus } from '../bus'
import { CMD } from '../ids'
import { registerAllCommands } from '../registry'

beforeAll(() => {
  registerAllCommands()
})

function resetStore() {
  const project = createProject()
  const audio = createTrack(0, 'audio', 'Audio A')
  const second = createTrack(1, 'audio', 'Audio B')
  project.tracks.push(audio, second)
  const clip = createClip(audio.id, 'tone.wav', 'tone.wav', 3, 0)
  const midi = createMidiClip(second.id, [], 2, 0, 'MIDI B')
  project.clips.push(clip, midi)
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
    selection: null,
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
  return { audio, second, clip, midi }
}

describe('R0-K context-targeted commands', () => {
  beforeEach(resetStore)

  it('duplicates and deletes the payload-targeted track, not always the first track', async () => {
    const { second } = resetStore()
    const before = useProjectStore.getState().project.tracks
    await commandBus.dispatch(CMD.MULTITRACK_DUPLICATE, {
      source: 'contextMenu',
      payload: { trackId: second.id },
    })
    const tracks = useProjectStore.getState().project.tracks
    expect(tracks).toHaveLength(before.length + 1)
    const added = tracks.find((track) => !before.some((item) => item.id === track.id))
    expect(added?.name).toContain('Audio B')
    expect(tracks[0]?.name).toBe('Audio A')

    await commandBus.dispatch(CMD.MULTITRACK_DELETE, {
      source: 'contextMenu',
      payload: { trackId: second.id },
    })
    expect(useProjectStore.getState().project.tracks.some((track) => track.id === second.id)).toBe(
      false,
    )
    expect(useProjectStore.getState().project.tracks[0]?.name).toBe('Audio A')
  })

  it('edits the payload clip source and applies payload-targeted lock/unlock', async () => {
    const { audio, second, clip, midi } = resetStore()
    // 真实右键菜单打开时会先把右键目标同步为当前选择
    useProjectStore.getState().selectClip(clip.id)
    await commandBus.dispatch(CMD.CLIP_EDIT_SOURCE, {
      source: 'contextMenu',
      payload: { clipId: clip.id },
    })
    const state = useProjectStore.getState()
    expect(state.currentClipId).toBe(clip.id)
    expect(state.ui.view).toBe('detail')
    expect(state.selection).toMatchObject({ clipId: clip.id, startLocal: 0, endLocal: 3 })

    // 右键目标同步选择后，payload 可再明确指向另一片段
    useProjectStore.getState().selectClip(clip.id)
    await commandBus.dispatch(CMD.CLIP_LOCK, {
      source: 'contextMenu',
      payload: { clipId: midi.id },
    })
    expect(useProjectStore.getState().project.clips.find((c) => c.id === midi.id)?.locked).toBe(
      true,
    )
    expect(useProjectStore.getState().project.clips.find((c) => c.id === clip.id)?.locked).toBe(
      undefined,
    )
    expect(useProjectStore.getState().project.clips.find((c) => c.id === midi.id)?.trackId).toBe(
      second.id,
    )
    expect(audio.kind).toBe('audio')
    // 选中锁定片段后解锁命令可用
    useProjectStore.getState().selectClip(midi.id)
    await commandBus.dispatch(CMD.CLIP_UNLOCK, {
      source: 'contextMenu',
      payload: { clipId: midi.id },
    })
    expect(useProjectStore.getState().project.clips.find((c) => c.id === midi.id)?.locked).toBe(
      false,
    )
  })
})
