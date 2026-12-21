import { beforeEach, describe, expect, it } from 'vitest'
import { useRecordingPreviewStore } from '../recordingPreviewStore'
import { createRecordingPreviewBlockGate } from '../../audio/recordingPreviewBlock'

describe('recording preview store', () => {
  beforeEach(() => {
    useRecordingPreviewStore.getState().clear()
  })

  it('commits per-track waveform blocks without touching project schema', () => {
    const store = useRecordingPreviewStore.getState()
    store.start('track-1', 2)
    store.start('track-2', 2)
    store.commitBlock('track-1', 0.25, 0.8)
    store.commitBlock('track-2', 0.25, 0.3)
    store.commitBlock('track-1', 0.5, -2)
    store.commitBlock('track-1', Number.NaN, Number.NaN)
    const previews = useRecordingPreviewStore.getState().previews
    expect(previews['track-1']).toEqual({
      trackId: 'track-1',
      startTime: 2,
      elapsedSec: 0.5,
      peaks: [0.8, 0, 0],
      blockSeq: 3,
    })
    expect(previews['track-2']).toEqual({
      trackId: 'track-2',
      startTime: 2,
      elapsedSec: 0.25,
      peaks: [0.3],
      blockSeq: 1,
    })
    useRecordingPreviewStore.getState().clear()
    expect(useRecordingPreviewStore.getState().previews).toEqual({})
  })

  it('ignores block commits for unknown or cleared tracks', () => {
    useRecordingPreviewStore.getState().commitBlock('track-1', 0.25, 0.5)
    expect(useRecordingPreviewStore.getState().previews).toEqual({})
    useRecordingPreviewStore.getState().start('track-1', 0)
    useRecordingPreviewStore.getState().clear()
    useRecordingPreviewStore.getState().commitBlock('track-1', 0.25, 0.5)
    expect(useRecordingPreviewStore.getState().previews).toEqual({})
  })
})

describe('recording preview block gate', () => {
  it('emits only after a full 250ms block, using all channels for the peak', () => {
    const gate = createRecordingPreviewBlockGate(1000)
    expect(gate.push([new Float32Array(128).fill(0.4)])).toBeNull()
    const first = gate.push([
      new Float32Array(122).fill(0.8),
      new Float32Array(122).fill(-1.5),
    ])
    expect(first).toEqual({ elapsedSec: 0.25, peak: 1 })
    const second = gate.push([new Float32Array(250).fill(0.2)])
    expect(second?.elapsedSec).toBe(0.5)
    expect(second?.peak).toBeCloseTo(0.2, 5)
    expect(gate.push([new Float32Array(0)])).toBeNull()
  })

  it('batches 128-sample worklet chunks at 48kHz to ~250ms cadence', () => {
    const gate = createRecordingPreviewBlockGate(48000)
    let emitted = 0
    let lastElapsed = 0
    for (let i = 0; i < 94 * 2; i++) {
      const chunk = new Float32Array(128).fill(0.25)
      const block = gate.push([chunk, chunk])
      if (block) {
        emitted++
        lastElapsed = block.elapsedSec
        expect(block.peak).toBeCloseTo(0.25, 5)
        expect(block.elapsedSec).toBeGreaterThan(0.25 * emitted - 0.01)
        expect(block.elapsedSec).toBeLessThan(0.25 * emitted + 0.01)
      }
    }
    expect(emitted).toBe(2)
    expect(lastElapsed).toBeCloseTo((94 * 2 * 128) / 48000, 6)
  })
})
