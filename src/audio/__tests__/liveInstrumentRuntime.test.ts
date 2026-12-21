import { describe, expect, it } from 'vitest'
import {
  LiveInstrumentRuntime,
  MAX_LIVE_VOICES,
  type LiveInstrumentConfig,
} from '../LiveInstrumentRuntime'
import { DEFAULT_SYNTH, midiNoteToFreq } from '../SynthEngine'
import {
  applySoundFontModulators,
  mergeSoundFontModulators,
  sf2FilterCutoffHz,
  sf2FilterQ,
} from '../soundFontModulators'

class FakeParam {
  value = 0
  calls: Array<{ method: string; args: unknown[] }> = []
  setValueAtTime(...args: unknown[]) {
    this.calls.push({ method: 'setValueAtTime', args })
  }
  linearRampToValueAtTime(...args: unknown[]) {
    this.calls.push({ method: 'linearRampToValueAtTime', args })
  }
  exponentialRampToValueAtTime(...args: unknown[]) {
    this.calls.push({ method: 'exponentialRampToValueAtTime', args })
  }
  setTargetAtTime(...args: unknown[]) {
    this.calls.push({ method: 'setTargetAtTime', args })
  }
  cancelScheduledValues(...args: unknown[]) {
    this.calls.push({ method: 'cancelScheduledValues', args })
  }
  cancelAndHoldAtTime(...args: unknown[]) {
    this.calls.push({ method: 'cancelAndHoldAtTime', args })
  }
}

class FakeNode {
  connected: FakeNode[] = []
  connect(node: FakeNode) {
    this.connected.push(node)
    return node
  }
  disconnect() {
    this.connected = []
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam()
}

class FakeOsc extends FakeNode {
  type = 'sine'
  frequency = new FakeParam()
  startedAt: number | null = null
  stoppedAt: number | null = null
  onended: (() => void) | null = null
  start(when: number) {
    this.startedAt = when
  }
  stop(when?: number) {
    this.stoppedAt = when ?? 0
  }
}

class FakeSource extends FakeNode {
  buffer: unknown = null
  playbackRate = new FakeParam()
  detune = new FakeParam()
  onended: (() => void) | null = null
  startedAt: number | null = null
  stoppedAt: number | null = null
  start(when: number) {
    this.startedAt = when
  }
  stop(when?: number) {
    this.stoppedAt = when ?? 0
  }
}

class FakeFilter extends FakeNode {
  type = 'lowpass'
  frequency = new FakeParam()
  Q = new FakeParam()
  detune = new FakeParam()
}

class FakePanner extends FakeNode {
  pan = new FakeParam()
}

class FakeConstantSource extends FakeNode {
  offset = new FakeParam()
  startedAt: number | null = null
  stoppedAt: number | null = null
  start(when = 0) {
    this.startedAt = when
  }
  stop(when?: number) {
    this.stoppedAt = when ?? 0
  }
}

class FakeAudioContext {
  currentTime = 1
  state = 'running'
  sampleRate = 48000
  destination = new FakeNode()
  gains: FakeGain[] = []
  oscs: FakeOsc[] = []
  sources: FakeSource[] = []
  filters: FakeFilter[] = []
  panners: FakePanner[] = []
  constantSources: FakeConstantSource[] = []
  resume() {
    return Promise.resolve()
  }
  createGain() {
    const g = new FakeGain()
    this.gains.push(g)
    return g
  }
  createOscillator() {
    const o = new FakeOsc()
    this.oscs.push(o)
    return o
  }
  createBufferSource() {
    const s = new FakeSource()
    this.sources.push(s)
    return s
  }
  createBiquadFilter() {
    const f = new FakeFilter()
    this.filters.push(f)
    return f
  }
  createStereoPanner() {
    const p = new FakePanner()
    this.panners.push(p)
    return p
  }
  createConstantSource() {
    const s = new FakeConstantSource()
    this.constantSources.push(s)
    return s
  }
}

function fakeCtx(): { ctx: AudioContext; raw: FakeAudioContext; dest: AudioNode } {
  const raw = new FakeAudioContext()
  return {
    ctx: raw as unknown as AudioContext,
    raw,
    dest: new FakeNode() as unknown as AudioNode,
  }
}

const synthConfig: LiveInstrumentConfig = {
  kind: 'synth',
  name: '三角波',
  synthParams: DEFAULT_SYNTH,
}

const samplerConfig: LiveInstrumentConfig = {
  kind: 'sampler',
  name: '采样',
  samplerSettings: {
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
  },
  sampleBuffer: {} as AudioBuffer,
}

const sf2Config: LiveInstrumentConfig = {
  kind: 'sf2',
  name: 'SF2',
  program: 0,
  soundFont: {
    name: 'FakeSF',
    presets: [{ program: 0, bank: 0, name: 'Piano', sampleIndex: 0, rootKey: 60 }],
    samples: [
      {
        buffer: {} as AudioBuffer,
        sampleRate: 48000,
        rootKey: 60,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
      },
    ],
    findPreset: () => null,
    findByProgram: (p: number) =>
      p === 0
        ? { program: 0, bank: 0, name: 'Piano', sampleIndex: 0, rootKey: 60 }
        : null,
  },
}

describe('LiveInstrumentRuntime (fake audio context)', () => {
  it('plays and releases synth voices with attack/decay envelope', () => {
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    runtime.prepare(ctx, dest, synthConfig)
    expect(raw.oscs).toHaveLength(0)
    runtime.noteOn(60, 100)
    expect(raw.oscs).toHaveLength(1)
    expect(raw.oscs[0]!.type).toBe('triangle')
    expect(raw.oscs[0]!.startedAt).toBe(1)
    expect(runtime.getVoiceCount()).toBe(1)
    runtime.noteOff(60)
    expect(runtime.getVoiceCount()).toBe(0)
    expect(raw.oscs[0]!.stoppedAt).toBeGreaterThan(1)
  })

  it('holds released notes while sustain is down and releases on sustain up', () => {
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    runtime.prepare(ctx, dest, synthConfig)
    runtime.setSustain(true)
    runtime.noteOn(64, 100)
    expect(runtime.getVoiceCount()).toBe(1)
    runtime.noteOff(64)
    expect(runtime.getVoiceCount()).toBe(1)
    runtime.setSustain(false)
    expect(runtime.getVoiceCount()).toBe(0)
    expect(raw.oscs[0]!.stoppedAt).toBeGreaterThan(1)
  })

  it('steals the oldest active voice when reaching polyphony cap', () => {
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    runtime.prepare(ctx, dest, synthConfig)
    for (let i = 0; i < MAX_LIVE_VOICES + 3; i++) {
      runtime.noteOn(48 + (i % 24), 90)
    }
    expect(runtime.getVoiceCount()).toBe(MAX_LIVE_VOICES)
    expect(raw.oscs.length).toBe(MAX_LIVE_VOICES + 3)
    // 最早的三个 voice 已被抢占停止
    expect(raw.oscs[0]!.stoppedAt).not.toBeNull()
    expect(raw.oscs[1]!.stoppedAt).not.toBeNull()
    expect(raw.oscs[2]!.stoppedAt).not.toBeNull()
    runtime.allNotesOff()
    expect(runtime.getVoiceCount()).toBe(0)
  })

  it('supports sampler and SF2 live sources', () => {
    const samplerRuntime = new LiveInstrumentRuntime()
    const one = fakeCtx()
    samplerRuntime.prepare(one.ctx, one.dest, samplerConfig)
    samplerRuntime.noteOn(72, 110)
    expect(one.raw.sources).toHaveLength(1)
    expect(one.raw.filters).toHaveLength(1)
    expect(one.raw.sources[0]!.playbackRate.value).toBeCloseTo(2, 5)
    expect(samplerRuntime.getVoiceCount()).toBe(1)
    samplerRuntime.noteOff(72)
    expect(samplerRuntime.getVoiceCount()).toBe(0)

    const sf2Runtime = new LiveInstrumentRuntime()
    const two = fakeCtx()
    sf2Runtime.prepare(two.ctx, two.dest, sf2Config)
    sf2Runtime.noteOn(60, 100)
    expect(two.raw.sources).toHaveLength(1)
    expect(sf2Runtime.getVoiceCount()).toBe(1)
    sf2Runtime.noteOff(60)
    expect(sf2Runtime.getVoiceCount()).toBe(0)
  })

  it('selects SF2 zone by pitch and velocity in live runtime', () => {
    const bufferLow = { tag: 'low' } as unknown as AudioBuffer
    const bufferHigh = { tag: 'high' } as unknown as AudioBuffer
    const sample = (buffer: AudioBuffer) => ({
      buffer,
      sampleRate: 48000,
      rootKey: 60,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
    })
    const splitPreset = {
      program: 0,
      bank: 0,
      name: 'Split',
      sampleIndex: 0,
      rootKey: 60,
      zones: [
        { sampleIndex: 0, rootKey: 60, keyLow: 0, keyHigh: 63, velLow: 0, velHigh: 127 },
        { sampleIndex: 1, rootKey: 72, keyLow: 64, keyHigh: 127, velLow: 0, velHigh: 127 },
      ],
    }
    const velocityPreset = {
      program: 1,
      bank: 0,
      name: 'Velocity',
      sampleIndex: 0,
      rootKey: 60,
      zones: [
        { sampleIndex: 0, rootKey: 60, keyLow: 0, keyHigh: 127, velLow: 0, velHigh: 63 },
        { sampleIndex: 1, rootKey: 60, keyLow: 0, keyHigh: 127, velLow: 64, velHigh: 127 },
      ],
    }
    const zoneSf = {
      name: 'ZoneSF',
      presets: [splitPreset, velocityPreset],
      samples: [sample(bufferLow), sample(bufferHigh)],
      findPreset: () => null,
      findByProgram: (p: number) =>
        p === 0 ? splitPreset : p === 1 ? velocityPreset : null,
    }

    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    runtime.prepare(ctx, dest, {
      kind: 'sf2',
      name: 'ZoneSF',
      program: 0,
      soundFont: zoneSf,
    })
    runtime.noteOn(60, 100)
    expect(raw.sources).toHaveLength(1)
    expect(raw.sources[0]!.buffer).toBe(bufferLow)
    expect(raw.sources[0]!.playbackRate.value).toBeCloseTo(1, 6)
    runtime.noteOff(60)

    runtime.noteOn(64, 100)
    expect(raw.sources).toHaveLength(2)
    expect(raw.sources[1]!.buffer).toBe(bufferHigh)
    expect(raw.sources[1]!.playbackRate.value).toBeCloseTo(Math.pow(2, -8 / 12), 5)
    runtime.noteOff(64)
    expect(runtime.getVoiceCount()).toBe(0)

    runtime.setConfig({
      kind: 'sf2',
      name: 'Velocity',
      program: 1,
      soundFont: zoneSf,
    })
    runtime.noteOn(60, 30)
    expect(raw.sources[2]!.buffer).toBe(bufferLow)
    runtime.noteOff(60)
    runtime.noteOn(60, 100)
    expect(raw.sources[3]!.buffer).toBe(bufferHigh)
    runtime.noteOff(60)
  })

  it('layers all matching SF2 zones into one live voice', () => {
    const bufferA = { tag: 'zone-a' } as unknown as AudioBuffer
    const bufferB = { tag: 'zone-b' } as unknown as AudioBuffer
    const sample = (buffer: AudioBuffer) => ({
      buffer,
      sampleRate: 48000,
      rootKey: 60,
      loop: false,
      loopStart: 0,
      loopEnd: 0,
    })
    const layeredPreset = {
      program: 0,
      bank: 0,
      name: 'Layer',
      sampleIndex: 0,
      rootKey: 60,
      zones: [
        { sampleIndex: 0, rootKey: 60, keyLow: 0, keyHigh: 127, velLow: 0, velHigh: 127 },
        { sampleIndex: 1, rootKey: 72, keyLow: 0, keyHigh: 127, velLow: 64, velHigh: 127 },
      ],
    }
    const layeredSf = {
      name: 'LayerSF',
      presets: [layeredPreset],
      samples: [sample(bufferA), sample(bufferB)],
      findPreset: () => null,
      findByProgram: (p: number) => (p === 0 ? layeredPreset : null),
    }
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    runtime.prepare(ctx, dest, {
      kind: 'sf2',
      name: 'LayerSF',
      program: 0,
      soundFont: layeredSf,
    })
    runtime.noteOn(60, 100)
    expect(raw.sources).toHaveLength(2)
    expect(raw.sources[0]!.buffer).toBe(bufferA)
    expect(raw.sources[1]!.buffer).toBe(bufferB)
    expect(raw.sources[0]!.playbackRate.value).toBeCloseTo(1, 6)
    expect(raw.sources[1]!.playbackRate.value).toBeCloseTo(Math.pow(2, -12 / 12), 5)
    expect(runtime.getVoiceCount()).toBe(1)

    runtime.setPitchBend(1)
    for (const src of raw.sources) {
      expect(src.playbackRate.calls.some((call) => call.method === 'setTargetAtTime')).toBe(true)
    }
    runtime.noteOff(60)
    expect(runtime.getVoiceCount()).toBe(0)
    expect(raw.sources[0]!.stoppedAt).not.toBeNull()
    expect(raw.sources[1]!.stoppedAt).not.toBeNull()

    // 力度 30 仅命中第一层（第二层 velLow=64），只创建 1 个 source。
    runtime.noteOn(60, 30)
    expect(raw.sources).toHaveLength(3)
    expect(raw.sources[2]!.buffer).toBe(bufferA)
    expect(runtime.getVoiceCount()).toBe(1)
    runtime.noteOff(60)
    expect(runtime.getVoiceCount()).toBe(0)
  })

  it('applies SF2 pmod/imod modulators in the live SF2 runtime', () => {
    const buffer = { tag: 'modulated' } as unknown as AudioBuffer
    const modulatedPreset = {
      program: 0,
      bank: 0,
      name: 'Modulated',
      sampleIndex: 0,
      rootKey: 60,
      modulators: [{ src: 0x0002, dest: 17, amount: 500, amtSrc: 0, transform: 0 }],
      zones: [
        {
          sampleIndex: 0,
          rootKey: 60,
          keyLow: 0,
          keyHigh: 127,
          velLow: 0,
          velHigh: 127,
          filterFcCents: 7000,
          filterQCb: 120,
          modulators: [
            { src: 0x0002, dest: 48, amount: 100, amtSrc: 0, transform: 0 },
            { src: 0x0002, dest: 14, amount: 1, amtSrc: 0, transform: 0 },
          ],
        },
      ],
    }
    const sf = {
      name: 'ModSF',
      presets: [modulatedPreset],
      samples: [
        { buffer, sampleRate: 48000, rootKey: 60, loop: false, loopStart: 0, loopEnd: 0 },
      ],
      findPreset: () => null,
      findByProgram: (p: number) => (p === 0 ? modulatedPreset : null),
    }
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    runtime.prepare(ctx, dest, {
      kind: 'sf2',
      name: 'ModSF',
      program: 0,
      soundFont: sf,
    })
    runtime.noteOn(60, 100)
    const vel = 100 / 127
    expect(raw.sources).toHaveLength(1)
    expect(raw.sources[0]!.playbackRate.value).toBeCloseTo(Math.pow(2, vel / 12), 5)
    expect(raw.panners).toHaveLength(1)
    expect(raw.panners[0]!.pan.value).toBeCloseTo(vel, 5)
    const layerGain = raw.gains[raw.gains.length - 1]!
    const ramp = layerGain.gain.calls.find(
      (call) => call.method === 'linearRampToValueAtTime',
    )
    const expectedMod = applySoundFontModulators(
      mergeSoundFontModulators(modulatedPreset.modulators, modulatedPreset.zones[0]!.modulators),
      { velocity: 100, key: 60 },
      { filterFcCents: 7000, filterQCb: 120 },
    )
    expect(ramp?.args[0]).toBeCloseTo(
      vel * Math.pow(10, -expectedMod.attenuationCb / 200),
      5,
    )
    expect(raw.filters).toHaveLength(1)
    expect(raw.filters[0]!.type).toBe('lowpass')
    expect(raw.filters[0]!.frequency.value).toBeCloseTo(
      sf2FilterCutoffHz(expectedMod.filterFcCents),
      2,
    )
    expect(raw.filters[0]!.Q.value).toBeCloseTo(sf2FilterQ(120), 5)
    runtime.setPitchBend(1)
    const bendCall = raw.sources[0]!.playbackRate.calls.find(
      (call) => call.method === 'setTargetAtTime',
    )
    expect(bendCall?.args[0]).toBeCloseTo(Math.pow(2, (2 + vel) / 12), 5)
    runtime.noteOff(60)
    expect(runtime.getVoiceCount()).toBe(0)
  })

  it('schedules SF2 ModLFO/VibLFO oscillators and ModEnv ConstantSource in live runtime', () => {
    const buffer = { tag: 'lfo' } as unknown as AudioBuffer
    const preset = {
      program: 0,
      bank: 0,
      name: 'LFO',
      sampleIndex: 0,
      rootKey: 60,
      zones: [
        {
          sampleIndex: 0,
          rootKey: 60,
          keyLow: 0,
          keyHigh: 127,
          velLow: 0,
          velHigh: 127,
          filterFcCents: 8000,
          modLfo: { delaySec: 0.01, freqHz: 5, toPitchCents: 100, toFilterFcCents: 300 },
          vibLfo: { delaySec: 0, freqHz: 6, toPitchCents: 50, toFilterFcCents: 0 },
          modEnv: {
            delaySec: 0,
            attackSec: 0.25,
            holdSec: 0,
            decaySec: 0.001,
            sustain: 0.5,
            releaseSec: 0.1,
            toPitchCents: 50,
            toFilterFcCents: -3000,
          },
        },
      ],
    }
    const sf = {
      name: 'LfoSF',
      presets: [preset],
      samples: [{ buffer, sampleRate: 48000, rootKey: 60, loop: false, loopStart: 0, loopEnd: 0 }],
      findPreset: () => null,
      findByProgram: (p: number) => (p === 0 ? preset : null),
    }
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    runtime.prepare(ctx, dest, { kind: 'sf2', name: 'LfoSF', program: 0, soundFont: sf })
    // R0-BQ：CC1 与通道压力进入默认调制器 → vibLFO pitch depth（50 + 50 + 50）
    runtime.setController(1, 127)
    runtime.setController(7, 127)
    runtime.setChannelPressure(127)
    runtime.noteOn(60, 100)
    expect(raw.filters).toHaveLength(1)
    expect(raw.oscs).toHaveLength(2)
    expect(raw.oscs[0]!.frequency.value).toBeCloseTo(5, 5)
    expect(raw.oscs[1]!.frequency.value).toBeCloseTo(6, 5)
    expect(raw.constantSources).toHaveLength(1)
    const env = raw.constantSources[0]!
    expect(env.startedAt).toBe(1)
    expect(env.offset.calls.some((call) => call.method === 'linearRampToValueAtTime')).toBe(true)
    const targets = raw.gains.flatMap((gain) => gain.connected)
    expect(targets).toContain(raw.sources[0]!.detune)
    expect(targets).toContain(raw.filters[0]!.detune)
    expect(raw.gains.some((gain) => Math.abs(gain.gain.value - 150) < 1e-6)).toBe(true)
    runtime.noteOff(60)
    expect(runtime.getVoiceCount()).toBe(0)
    expect(raw.oscs.every((osc) => osc.stoppedAt !== null)).toBe(true)
    expect(env.stoppedAt).not.toBeNull()
  })

  it('supports live pitch bend on active and new synth/sampler voices', () => {
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    runtime.prepare(ctx, dest, synthConfig)
    runtime.setPitchBend(1)
    runtime.noteOn(60, 100)
    expect(raw.oscs[0]!.frequency.value).toBeCloseTo(midiNoteToFreq(62), 5)
    runtime.setPitchBend(-1)
    const bendCall = raw.oscs[0]!.frequency.calls.find(
      (c) => c.method === 'setTargetAtTime',
    )
    expect(bendCall).toBeTruthy()
    expect(bendCall!.args[0]).toBeCloseTo(midiNoteToFreq(58), 5)
    runtime.noteOn(60, 100)
    expect(raw.oscs[1]!.frequency.value).toBeCloseTo(midiNoteToFreq(58), 5)
    runtime.allNotesOff()

    const samplerRuntime = new LiveInstrumentRuntime()
    const one = fakeCtx()
    samplerRuntime.prepare(one.ctx, one.dest, samplerConfig)
    samplerRuntime.setPitchBend(1)
    samplerRuntime.noteOn(72, 100)
    expect(one.raw.sources[0]!.playbackRate.value).toBeCloseTo(
      Math.pow(2, 14 / 12),
      5,
    )
    samplerRuntime.setPitchBend(0)
    const rateCall = one.raw.sources[0]!.playbackRate.calls.find(
      (c) => c.method === 'setTargetAtTime',
    )
    expect(rateCall).toBeTruthy()
    expect(rateCall!.args[0]).toBeCloseTo(2, 5)
  })

  it('supports MPE per-channel pitch bend combined with global bend and channel-specific noteOff', () => {
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    runtime.prepare(ctx, dest, synthConfig)
    runtime.noteOn(60, 100, undefined, 1)
    runtime.noteOn(60, 100, undefined, 2)
    expect(runtime.getVoiceCount()).toBe(2)
    expect(raw.oscs).toHaveLength(2)
    const lastTarget = (osc: FakeOsc) => {
      const calls = osc.frequency.calls.filter((c) => c.method === 'setTargetAtTime')
      return calls.at(-1)?.args[0] as number | undefined
    }
    runtime.setChannelPitchBend(1, 1)
    expect(lastTarget(raw.oscs[0]!)).toBeCloseTo(midiNoteToFreq(62), 5)
    expect(lastTarget(raw.oscs[1]!)).toBeCloseTo(midiNoteToFreq(60), 5)
    runtime.setChannelPitchBend(2, -1)
    expect(lastTarget(raw.oscs[1]!)).toBeCloseTo(midiNoteToFreq(58), 5)
    runtime.setPitchBend(0.5)
    expect(lastTarget(raw.oscs[0]!)).toBeCloseTo(midiNoteToFreq(63), 5)
    expect(lastTarget(raw.oscs[1]!)).toBeCloseTo(midiNoteToFreq(59), 5)
    // 同音高不同成员通道：noteOff 只释放匹配通道的 voice
    runtime.noteOff(60, undefined, 1)
    expect(runtime.getVoiceCount()).toBe(1)
    expect(raw.oscs[0]!.stoppedAt).not.toBeNull()
    expect(raw.oscs[1]!.stoppedAt).toBeNull()
    runtime.clearChannelPitchBends()
    expect(lastTarget(raw.oscs[1]!)).toBeCloseTo(midiNoteToFreq(61), 5)
    runtime.noteOff(60, undefined, 2)
    expect(runtime.getVoiceCount()).toBe(0)
  })

  it('plays GM drum one-shots through shared DrumSynth without holding a live voice', () => {
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    runtime.prepare(ctx, dest, { kind: 'drumKit', name: 'GM 鼓组' })
    runtime.noteOn(45, 100)
    expect(raw.oscs.length).toBeGreaterThan(0)
    expect(runtime.getVoiceCount()).toBe(0)
    runtime.noteOff(45)
    runtime.allNotesOff()
    expect(runtime.getVoiceCount()).toBe(0)
  })

  it('supports triggerOnce, config switch, volume and dispose', () => {
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    runtime.prepare(ctx, dest, synthConfig)
    runtime.triggerOnce(60, 100, 0.1)
    expect(raw.oscs).toHaveLength(1)
    // release 在 triggerOnce 中已按 hold 之后调度，voice 不再计为 active
    expect(runtime.getVoiceCount()).toBe(0)
    runtime.setConfig(samplerConfig)
    runtime.noteOn(60, 100)
    expect(raw.sources).toHaveLength(1)
    runtime.setVolume(0.35)
    const output = raw.gains[0]!
    expect(output.gain.calls.some((c) => c.method === 'setTargetAtTime')).toBe(true)
    runtime.dispose()
    expect(runtime.getVoiceCount()).toBe(0)
  })

  it('applies live noteOn safely without prepare/dispose', () => {
    const runtime = new LiveInstrumentRuntime()
    expect(() => runtime.noteOn(60, 100)).not.toThrow()
    expect(() => runtime.noteOff(60)).not.toThrow()
    expect(() => runtime.triggerOnce(60, 100)).not.toThrow()
    expect(runtime.getVoiceCount()).toBe(0)
  })
})

describe('LiveInstrumentRuntime sampler key range/source switch (R0-X)', () => {
  const buffer = (name: string): AudioBuffer => ({ name } as unknown as AudioBuffer)

  it('ignores sampler notes outside keyLow..keyHigh', () => {
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    const ranged: LiveInstrumentConfig = {
      ...samplerConfig,
      name: 'RangeSampler',
      samplerSettings: { ...samplerConfig.samplerSettings!, keyLow: 60, keyHigh: 72 },
      sampleBuffer: buffer('range'),
    }
    runtime.prepare(ctx, dest, ranged)
    runtime.noteOn(59, 100)
    runtime.noteOn(73, 100)
    expect(raw.sources).toHaveLength(0)
    expect(runtime.getVoiceCount()).toBe(0)
    runtime.noteOn(60, 100)
    runtime.noteOn(72, 100)
    expect(raw.sources).toHaveLength(2)
    expect(runtime.getVoiceCount()).toBe(2)
    runtime.noteOn(73, 100)
    expect(raw.sources).toHaveLength(2)
    runtime.allNotesOff()
  })

  it('switches live sampler source buffer after editor apply and releases old voices', () => {
    const runtime = new LiveInstrumentRuntime()
    const { ctx, raw, dest } = fakeCtx()
    const bufferA = buffer('A')
    const bufferB = buffer('B')
    const configA: LiveInstrumentConfig = {
      ...samplerConfig,
      name: 'Sampler A',
      samplerSettings: { ...samplerConfig.samplerSettings!, sampleFile: 'a.wav', sampleName: 'A' },
      sampleBuffer: bufferA,
    }
    const configB: LiveInstrumentConfig = {
      ...samplerConfig,
      name: 'Sampler B',
      samplerSettings: { ...samplerConfig.samplerSettings!, sampleFile: 'b.wav', sampleName: 'B' },
      sampleBuffer: bufferB,
    }
    runtime.prepare(ctx, dest, configA)
    runtime.noteOn(60, 100)
    expect(raw.sources).toHaveLength(1)
    expect(raw.sources[0]!.buffer).toBe(bufferA)
    expect(raw.sources[0]!.stoppedAt).toBeNull()

    runtime.setConfig(configB)
    expect(runtime.getVoiceCount()).toBe(0)
    expect(raw.sources[0]!.stoppedAt).not.toBeNull()
    runtime.noteOn(60, 100)
    expect(raw.sources).toHaveLength(2)
    expect(raw.sources[1]!.buffer).toBe(bufferB)
    expect(runtime.getVoiceCount()).toBe(1)
    runtime.dispose()
  })
})
