import { describe, expect, it } from 'vitest'
import { computeTrackGain, projectEndSec, applyClipFade, buildTrackGraph } from '../graph'
import type { AudioTrack, EffectInstance } from '../Clip'

function track(partial: Partial<AudioTrack> = {}): AudioTrack {
  return {
    id: 't1',
    kind: 'audio',
    name: 'T',
    color: '#fff',
    gain: 1,
    pan: 0,
    muted: false,
    solo: false,
    ...partial,
  }
}

describe('computeTrackGain', () => {
  it('returns 0 for muted track', () => {
    expect(computeTrackGain(track({ muted: true }), [])).toBe(0)
  })

  it('solo isolates other tracks', () => {
    const a = track({ id: 'a', solo: true })
    const b = track({ id: 'b' })
    expect(computeTrackGain(a, [a, b])).toBe(1)
    expect(computeTrackGain(b, [a, b])).toBe(0)
  })

  it('keeps gain when no solo/mute', () => {
    expect(computeTrackGain(track({ gain: 0.5 }), [])).toBe(0.5)
  })
})

describe('projectEndSec', () => {
  it('finds max end', () => {
    expect(
      projectEndSec([
        { startTime: 0, duration: 4 },
        { startTime: 3, duration: 5 },
      ]),
    ).toBe(8)
  })
})

describe('applyClipFade', () => {
  it('writes fade-in and fade-out points', () => {
    const events: Array<{ type: string; value: number; time: number }> = []
    const param = {
      setValueAtTime(value: number, time: number) {
        events.push({ type: 'set', value, time })
      },
      linearRampToValueAtTime(value: number, time: number) {
        events.push({ type: 'ramp', value, time })
      },
    } as unknown as AudioParam

    applyClipFade(param, 10, 4, 1, 0, 4, 1, 1)
    expect(events.length).toBeGreaterThanOrEqual(4)
    expect(events.some((e) => e.type === 'ramp' && e.value === 1 && e.time === 11)).toBe(true)
    expect(events.some((e) => e.type === 'ramp' && e.value === 0 && e.time === 14)).toBe(true)
  })

  it('adds a short edge ramp when no explicit fade', () => {
    const events: Array<{ type: string; value: number; time: number }> = []
    const param = {
      setValueAtTime(value: number, time: number) {
        events.push({ type: 'set', value, time })
      },
      linearRampToValueAtTime(value: number, time: number) {
        events.push({ type: 'ramp', value, time })
      },
    } as unknown as AudioParam

    applyClipFade(param, 0, 2, 1, 0, 2, 0, 0)
    // 起点从 0 起来，终点落回 0
    expect(events[0]).toMatchObject({ type: 'set', value: 0 })
    expect(events.some((e) => e.type === 'ramp' && e.value === 0 && e.time === 2)).toBe(true)
  })
})

function fakeNode(): any {
  const n: any = {
    outputs: [] as any[],
    connect(target: any) {
      n.outputs.push(target)
      return target
    },
    disconnect() {
      n.outputs = []
    },
    gain: {
      value: 0,
      setTargetAtTime() {},
      cancelScheduledValues() {},
      setValueAtTime() {},
      linearRampToValueAtTime() {},
    },
    pan: { value: 0, setTargetAtTime() {} },
    frequency: { value: 0, setTargetAtTime() {} },
    Q: { value: 0, setTargetAtTime() {} },
    threshold: { value: 0, setTargetAtTime() {} },
    knee: { value: 0, setTargetAtTime() {} },
    ratio: { value: 0, setTargetAtTime() {} },
    attack: { value: 0, setTargetAtTime() {} },
    release: { value: 0, setTargetAtTime() {} },
    fftSize: 0,
    smoothingTimeConstant: 0,
  }
  return n
}

function fakeCtx(): any {
  return {
    currentTime: 0,
    createGain: () => fakeNode(),
    createStereoPanner: () => fakeNode(),
    createAnalyser: () => fakeNode(),
    createBiquadFilter: () => fakeNode(),
    createDynamicsCompressor: () => fakeNode(),
  }
}

describe('buildTrackGraph', () => {
  it('connects input directly to gain when there are no effects', () => {
    const t = track()
    const graph = buildTrackGraph(fakeCtx(), t, [t], fakeNode())
    expect((graph.input as any).outputs).toContain(graph.gain)
  })

  it('connects the effect chain output back to gain', () => {
    const fx: EffectInstance = {
      id: 'fx1',
      type: 'eq',
      enabled: true,
      params: {},
    }
    const t = track({ effects: [fx] })
    const graph = buildTrackGraph(fakeCtx(), t, [t], fakeNode())
    expect(graph.effects.length).toBe(1)
    expect((graph.input as any).outputs).toContain(graph.effects[0]!.input)
    expect((graph.effects[0]!.output as any).outputs).toContain(graph.gain)
  })
})
