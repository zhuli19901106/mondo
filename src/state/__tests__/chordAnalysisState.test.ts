import { beforeEach, describe, expect, it } from 'vitest'
import { createProject } from '../../audio/Clip'
import { buildChordTrackEvents } from '../../audio/chordAnalysis'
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

describe('acceptChordProposal from recognized chord segments (A4-2b)', () => {
  beforeEach(resetStore)

  it('replaces only the selected range in one undoable commit and keeps outside chords', () => {
    const project = createProject()
    project.chords = [
      { id: 'old_in', startTime: 2.5, duration: 1, symbol: 'Dm' },
      { id: 'old_out', startTime: 7, duration: 1, symbol: 'C' },
    ]
    useProjectStore.setState({ project })
    useProjectStore.getState().commit('__seed__')
    useProjectStore.setState({ past: [], future: [], _lastLabel: null, _lastCommitAt: 0, isDirty: false })

    const events = buildChordTrackEvents(
      [
        { startSec: 0, durationSec: 1.2, symbol: 'c' },
        { startSec: 1.2, durationSec: 1.2, symbol: 'not-a-chord' }, // 无效，跳过
        { startSec: 2.4, durationSec: 1.2, symbol: 'G', ignored: true },
        { startSec: 3.6, durationSec: 1.2, symbol: 'fmaj7' },
      ],
      2,
    )
    expect(events.map((event) => event.symbol)).toEqual(['C', 'Fmaj7'])
    expect(events.map((event) => event.startTime)).toEqual([2, 5.6])

    useProjectStore.getState().acceptChordProposal(events, 2, 6)
    const after = useProjectStore.getState()
    expect(after.past).toHaveLength(1)
    expect(after.isDirty).toBe(true)
    // 现有范围外和弦保留在 kept 前部，新事件按开始时间追加；渲染层按 startTime 排序
    expect(after.project.chords?.map((chord) => chord.symbol)).toEqual(['C', 'C', 'Fmaj7'])
    expect(after.project.chords?.find((chord) => chord.id === 'old_out')?.startTime).toBe(7)

    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.chords?.map((chord) => chord.symbol)).toEqual([
      'Dm',
      'C',
    ])
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.chords?.map((chord) => chord.symbol)).toEqual([
      'C',
      'C',
      'Fmaj7',
    ])
  })
})
