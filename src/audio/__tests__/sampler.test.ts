import { describe, expect, it } from 'vitest'
import {
  samplerCutoffHz,
  samplerKeyInRange,
  samplerPeakGain,
  samplerPlaybackRate,
  triggerSampleNote,
} from '../Sampler'
import type { SamplerSettings } from '../Clip'

class FakeParam {
  value = 0
  calls: Array<{ method: string; args: unknown[] }> = []
  setValueAtTime(...args: unknown[]) {
    this.calls.push({ method: 'setValueAtTime', args })
  }
  linearRampToValueAtTime(...args: unknown[]) {
    this.calls.push({ method: 'linearRampToValueAtTime', args })
  }
}

class FakeNode {
  connected: FakeNode[] = []
  connect(node: FakeNode) {
    this.connected.push(node)
    return node
  }
  disconnect() {
    this.disconnected = true
  }
  disconnected = false
}

class FakeSource extends FakeNode {
  buffer: unknown = null
  playbackRate = new FakeParam()
  onended: (() => void) | null = null
  started: { when: number } | null = null
  stoppedAt: number | null = null
  start(when: number) {
    this.started = { when }
  }
  stop(when: number) {
    this.stoppedAt = when
  }
}

class FakeFilter extends FakeNode {
  type = ''
  frequency = new FakeParam()
  Q = new FakeParam()
}

class FakeGain extends FakeNode {
  gain = new FakeParam()
}

function fakeCtx() {
  const raw = {
    createdSources: [] as FakeSource[],
    createdFilters: [] as FakeFilter[],
    createdGains: [] as FakeGain[],
    createBufferSource() {
      const node = new FakeSource()
      raw.createdSources.push(node)
      return node
    },
    createBiquadFilter() {
      const node = new FakeFilter()
      raw.createdFilters.push(node)
      return node
    },
    createGain() {
      const node = new FakeGain()
      raw.createdGains.push(node)
      return node
    },
  }
  return { ctx: raw as unknown as BaseAudioContext, raw }
}

const settings: SamplerSettings = {
  sampleFile: 'a.wav',
  sampleName: 'a',
  rootNote: 60,
  keyLow: 24,
  keyHigh: 96,
  attack: 0.005,
  decay: 0.08,
  sustain: 0.8,
  release: 0.2,
  cutoff: 12000,
  gain: 0.9,
}

describe('Sampler helpers', () => {
  it('maps pitch/root note to playback rate and clamps filter/cutoff/gain', () => {
    expect(samplerPlaybackRate(60, 60)).toBeCloseTo(1, 6)
    expect(samplerPlaybackRate(72, 60)).toBeCloseTo(2, 6)
    expect(samplerPlaybackRate(48, 60)).toBeCloseTo(0.5, 6)
    expect(samplerCutoffHz(10)).toBe(40)
    expect(samplerCutoffHz(30000)).toBe(20000)
    expect(samplerCutoffHz(12000)).toBe(12000)
    expect(samplerPeakGain(2, 127)).toBeCloseTo(1.5, 6)
    expect(samplerPeakGain(-1, 127)).toBe(0)
    expect(samplerPeakGain(0.9, 100)).toBeCloseTo(0.9 * (100 / 127), 6)
    expect(samplerKeyInRange({ keyLow: 60, keyHigh: 72 }, 60)).toBe(true)
    expect(samplerKeyInRange({ keyLow: 60, keyHigh: 72 }, 72)).toBe(true)
    expect(samplerKeyInRange({ keyLow: 60, keyHigh: 72 }, 59)).toBe(false)
    expect(samplerKeyInRange({ keyLow: 60, keyHigh: 72 }, 73)).toBe(false)
    // 反向输入键区时按大小纠正，仍可发声
    expect(samplerKeyInRange({ keyLow: 72, keyHigh: 60 }, 66)).toBe(true)
    expect(samplerKeyInRange({ keyLow: 72, keyHigh: 60 }, 73)).toBe(false)
  })

  it('schedules sample source rate/filter/envelope and disconnects on ended', () => {
    const { ctx, raw } = fakeCtx()
    const dest = new FakeNode()
    triggerSampleNote(ctx, dest as unknown as AudioNode, {} as AudioBuffer, settings, {
      pitch: 72,
      velocity: 100,
      when: 0.5,
      durationSec: 1.0,
    })
    expect(raw.createdSources).toHaveLength(1)
    const source = raw.createdSources[0]!
    expect(source.playbackRate.value).toBeCloseTo(2, 6)
    expect(source.started).toEqual({ when: 0.5 })
    // holdEnd = 0.5 + max(0.085, 1.0) = 1.5; stop = 1.5 + release 0.2；source.stop 再留 0.02 余量
    expect(source.stoppedAt).toBeCloseTo(1.72, 6)

    const filter = raw.createdFilters[0]!
    expect(filter.type).toBe('lowpass')
    expect(filter.frequency.value).toBe(12000)
    expect(filter.Q.value).toBe(0.7)

    const gain = raw.createdGains[0]!
    const peak = 0.9 * (100 / 127)
    expect(gain.gain.calls[0]).toEqual({ method: 'setValueAtTime', args: [0, 0.5] })
    expect(gain.gain.calls[1]).toEqual({
      method: 'linearRampToValueAtTime',
      args: [peak, 0.505],
    })
    expect(gain.gain.calls[2]).toEqual({
      method: 'linearRampToValueAtTime',
      args: [peak * 0.8, 0.585],
    })
    expect(gain.gain.calls.some((c) => c.method === 'setValueAtTime' && c.args[1] === 1.5)).toBe(
      true,
    )
    expect(gain.gain.calls.at(-1)).toEqual({
      method: 'linearRampToValueAtTime',
      args: [0, 1.7],
    })

    source.connect(filter)
    filter.connect(gain)
    gain.connect(dest)
    expect(source.connected).toContain(filter)
    expect(filter.connected).toContain(gain)
    expect(gain.connected).toContain(dest)
    source.onended?.()
    expect(source.disconnected).toBe(true)
    expect(filter.disconnected).toBe(true)
    expect(gain.disconnected).toBe(true)
  })

  it('does not create audio nodes for notes outside keyLow..keyHigh', () => {
    const { ctx, raw } = fakeCtx()
    const dest = new FakeNode() as unknown as AudioNode
    const ranged: SamplerSettings = { ...settings, keyLow: 60, keyHigh: 72 }
    triggerSampleNote(ctx, dest, {} as AudioBuffer, ranged, {
      pitch: 59,
      velocity: 100,
      when: 0,
      durationSec: 0.5,
    })
    triggerSampleNote(ctx, dest, {} as AudioBuffer, ranged, {
      pitch: 73,
      velocity: 100,
      when: 0,
      durationSec: 0.5,
    })
    expect(raw.createdSources).toHaveLength(0)
    expect(raw.createdFilters).toHaveLength(0)
    expect(raw.createdGains).toHaveLength(0)

    triggerSampleNote(ctx, dest, {} as AudioBuffer, ranged, {
      pitch: 60,
      velocity: 100,
      when: 0,
      durationSec: 0.5,
    })
    triggerSampleNote(ctx, dest, {} as AudioBuffer, ranged, {
      pitch: 72,
      velocity: 100,
      when: 0,
      durationSec: 0.5,
    })
    expect(raw.createdSources).toHaveLength(2)
    expect(raw.createdSources[0]!.playbackRate.value).toBeCloseTo(1, 6)
    expect(raw.createdSources[1]!.playbackRate.value).toBeCloseTo(2, 6)
  })
})
