import { beforeEach, describe, expect, it } from 'vitest'
import { useRecordingPreviewStore } from '../recordingPreviewStore'

describe('recording preview store', () => {
  beforeEach(() => {
    useRecordingPreviewStore.getState().clear()
  })

  it('tracks live elapsed time and waveform peaks without touching project schema', () => {
    const store = useRecordingPreviewStore.getState()
    store.start('track-1', 2)
    store.setElapsed(1.5)
    store.pushPeak(0.8)
    store.pushPeak(-2)
    store.pushPeak(Number.NaN)
    const preview = useRecordingPreviewStore.getState().preview
    expect(preview).toEqual({
      trackId: 'track-1',
      startTime: 2,
      elapsedSec: 1.5,
      peaks: [0.8, 0, 0],
    })
    useRecordingPreviewStore.getState().clear()
    expect(useRecordingPreviewStore.getState().preview).toBeNull()
  })

  it('ignores elapsed/peak updates when not recording', () => {
    useRecordingPreviewStore.getState().setElapsed(3)
    useRecordingPreviewStore.getState().pushPeak(0.5)
    expect(useRecordingPreviewStore.getState().preview).toBeNull()
  })
})
