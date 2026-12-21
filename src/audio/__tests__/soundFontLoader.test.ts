import { describe, expect, it } from 'vitest'
import { loadSf2, selectSf2Zones, SoundFontPlayer } from '../SoundFontLoader'
import type { MidiNote } from '../Clip'
import { buildSf2 } from '../../../tests/e2e/helpers/sf2.mjs'
import {
  applySoundFontModulators,
  mergeSoundFontModulators,
  sf2AbsoluteCentsToHz,
  sf2FilterCutoffHz,
  sf2FilterQ,
  sf2TimecentsToSeconds,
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
  setValueCurveAtTime(...args: unknown[]) {
    this.calls.push({ method: 'setValueCurveAtTime', args })
  }
}

class FakeNode {
  connected: FakeNode[] = []
  disconnected = false
  connect(node: FakeNode) {
    this.connected.push(node)
    return node
  }
  disconnect() {
    this.disconnected = true
    this.connected = []
  }
}

class FakeSource extends FakeNode {
  buffer: unknown = null
  playbackRate = new FakeParam()
  detune = new FakeParam()
  loop = false
  loopStart = 0
  loopEnd = 0
  onended: (() => void) | null = null
  startedAt: number | null = null
  stoppedAt: number | null = null
  start(when: number) {
    this.startedAt = when
  }
  stop(when: number) {
    this.stoppedAt = when
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam()
}

class FakePanner extends FakeNode {
  pan = new FakeParam()
}

class FakeFilter extends FakeNode {
  type = 'lowpass'
  frequency = new FakeParam()
  Q = new FakeParam()
  detune = new FakeParam()
}

class FakeOscillator extends FakeNode {
  type = 'sine'
  frequency = new FakeParam()
  startedAt: number | null = null
  stoppedAt: number | null = null
  start(when = 0) {
    this.startedAt = when
  }
  stop(when = 0) {
    this.stoppedAt = when
  }
}

class FakeConstantSource extends FakeNode {
  offset = new FakeParam()
  startedAt: number | null = null
  stoppedAt: number | null = null
  start(when = 0) {
    this.startedAt = when
  }
  stop(when = 0) {
    this.stoppedAt = when
  }
}

interface FakeAudioBuffer {
  numberOfChannels: number
  length: number
  sampleRate: number
  duration: number
  data: Float32Array
  getChannelData(channel: number): Float32Array
  copyToChannel(): void
  copyFromChannel(): void
}

function fakeAudioContext() {
  const raw = {
    sampleRate: 48000,
    createdBuffers: [] as FakeAudioBuffer[],
    createdSources: [] as FakeSource[],
    createdGains: [] as FakeGain[],
    createdPanners: [] as FakePanner[],
    createdFilters: [] as FakeFilter[],
    createdOscs: [] as FakeOscillator[],
    createdConstants: [] as FakeConstantSource[],
    createBuffer(channels: number, length: number, sampleRate: number) {
      const channelsData = Array.from({ length: Math.max(1, channels) }, () => new Float32Array(length))
      const data = channelsData[0]!
      const buffer: FakeAudioBuffer = {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        data,
        getChannelData: (channel: number) => channelsData[channel] ?? data,
        copyToChannel: () => undefined,
        copyFromChannel: () => undefined,
      }
      raw.createdBuffers.push(buffer)
      return buffer
    },
    createBufferSource() {
      const src = new FakeSource()
      raw.createdSources.push(src)
      return src
    },
    createGain() {
      const gain = new FakeGain()
      raw.createdGains.push(gain)
      return gain
    },
    createStereoPanner() {
      const panner = new FakePanner()
      raw.createdPanners.push(panner)
      return panner
    },
    createBiquadFilter() {
      const filter = new FakeFilter()
      raw.createdFilters.push(filter)
      return filter
    },
    createOscillator() {
      const osc = new FakeOscillator()
      raw.createdOscs.push(osc)
      return osc
    },
    createConstantSource() {
      const source = new FakeConstantSource()
      raw.createdConstants.push(source)
      return source
    },
  }
  return { ctx: raw as unknown as BaseAudioContext, raw }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

function fixtureBytes(loop = true): Uint8Array {
  return buildSf2({
    name: 'Mondo Test SF',
    presets: [
      {
        name: 'Piano A',
        program: 0,
        frequency: 440,
        rootKey: 69,
        seconds: 0.25,
        sampleRate: 48000,
        amplitude: 0.25,
      },
      {
        name: 'Lead Loop',
        program: 2,
        frequency: 880,
        rootKey: 72,
        seconds: 0.25,
        sampleRate: 44100,
        amplitude: 0.25,
        loop,
      },
    ],
  })
}

describe('SoundFontLoader real SF2 parsing (R0-W)', () => {
  it('parses RIFF LIST structure, preset/instrument/sample chains, root keys and loops', async () => {
    const { ctx, raw } = fakeAudioContext()
    const sf = await loadSf2(ctx, toArrayBuffer(fixtureBytes(true)))
    expect(sf.name).toBe('Mondo Test SF')
    expect(sf.presets).toEqual([
      {
        program: 0,
        bank: 0,
        name: 'Piano A',
        sampleIndex: 0,
        rootKey: 69,
        zones: [
          { sampleIndex: 0, rootKey: 69, keyLow: 0, keyHigh: 127, velLow: 0, velHigh: 127 },
        ],
      },
      {
        program: 2,
        bank: 0,
        name: 'Lead Loop',
        sampleIndex: 1,
        rootKey: 72,
        zones: [
          { sampleIndex: 1, rootKey: 72, keyLow: 0, keyHigh: 127, velLow: 0, velHigh: 127 },
        ],
      },
    ])
    expect(sf.findPreset(0, 0)?.name).toBe('Piano A')
    expect(sf.findPreset(0, 2)?.name).toBe('Lead Loop')
    expect(sf.findPreset(1, 0)).toBeNull()
    expect(sf.findByProgram(2)?.name).toBe('Lead Loop')
    expect(sf.findByProgram(9)).toBeNull()

    expect(sf.samples).toHaveLength(2)
    const sampleA = sf.samples[0]!
    expect(sampleA.sampleRate).toBe(48000)
    expect(sampleA.rootKey).toBe(69)
    expect(sampleA.loop).toBe(false)
    expect(sampleA.buffer.length).toBe(12000)
    expect(sampleA.loopStart).toBe(0)
    expect(sampleA.loopEnd).toBe(12000)
    // 440Hz 正弦四分之一周期处应接近峰值 0.25
    expect(raw.createdBuffers[0]!.data[Math.round(48000 / 440 / 4)]).toBeCloseTo(0.25, 2)

    const sampleB = sf.samples[1]!
    expect(sampleB.sampleRate).toBe(44100)
    expect(sampleB.rootKey).toBe(72)
    expect(sampleB.loop).toBe(true)
    expect(sampleB.buffer.length).toBe(Math.floor(0.25 * 44100))
    expect(sampleB.loopStart).toBe(0)
    expect(sampleB.loopEnd).toBe(sampleB.buffer.length)
  })

  it('plays the mapped SF2 sample with pitch-rate, loop points, envelope and cleanup', async () => {
    const { ctx, raw } = fakeAudioContext()
    const sf = await loadSf2(ctx, toArrayBuffer(fixtureBytes(true)))
    const player = new SoundFontPlayer(sf)
    const dest = new FakeNode()
    const note: MidiNote = {
      id: 'n1',
      pitch: 72,
      velocity: 100,
      startSec: 0,
      durationSec: 0.5,
    }
    player.triggerNote(ctx, dest as unknown as AudioNode, note, 1.0, { program: 2 })
    expect(raw.createdSources).toHaveLength(1)
    const src = raw.createdSources[0]!
    expect(src.buffer).toBe(sf.samples[1]!.buffer)
    expect(src.playbackRate.value).toBeCloseTo(1, 6)
    expect(src.loop).toBe(true)
    expect(src.loopStart).toBe(0)
    expect(src.loopEnd).toBeCloseTo(sf.samples[1]!.loopEnd / 44100, 6)
    expect(src.startedAt).toBe(1.0)
    expect(src.stoppedAt).toBeCloseTo(1.56, 6)

    // R0-BM：默认 Note-On 调制器（velocity→attenuation concave 960cB + velocity→filterFc -2400）生效
    const defaultMod = applySoundFontModulators(
      mergeSoundFontModulators(),
      { velocity: 100, key: 72 },
    )
    const gain = raw.createdGains[0]!
    const vel = 100 / 127
    const attenuatedVel = vel * Math.pow(10, -defaultMod.attenuationCb / 200)
    expect(defaultMod.attenuationCb).toBeCloseTo(41.52, 1)
    expect(gain.gain.calls[0]).toEqual({ method: 'setValueAtTime', args: [0, 1.0] })
    expect(gain.gain.calls[1]?.method).toBe('linearRampToValueAtTime')
    expect(gain.gain.calls[1]?.args[0]).toBeCloseTo(attenuatedVel, 5)
    expect(gain.gain.calls[1]?.args[1]).toBe(1.005)
    expect(gain.gain.calls[2]?.method).toBe('setValueAtTime')
    expect(gain.gain.calls[2]?.args[0]).toBeCloseTo(attenuatedVel, 5)
    expect(gain.gain.calls[2]?.args[1]).toBe(1.5)
    expect(gain.gain.calls[3]).toEqual({
      method: 'linearRampToValueAtTime',
      args: [0, 1.55],
    })
    expect(raw.createdFilters).toHaveLength(1)
    const filter = raw.createdFilters[0]!
    expect(filter.type).toBe('lowpass')
    expect(filter.frequency.value).toBeCloseTo(sf2FilterCutoffHz(defaultMod.filterFcCents), 2)
    expect(filter.Q.value).toBeCloseTo(sf2FilterQ(defaultMod.filterQCb), 5)
    expect(src.connected).toContain(filter)
    expect(filter.connected).toContain(gain)
    expect(gain.connected).toContain(dest)
    src.onended?.()
    expect(src.disconnected).toBe(true)
    expect(filter.disconnected).toBe(true)
    expect(gain.disconnected).toBe(true)

    // 缺少对应 program 时不发声
    player.triggerNote(ctx, dest as unknown as AudioNode, note, 2.0, { program: 9 })
    expect(raw.createdSources).toHaveLength(1)
  })

  it('parses multi-zone keyRange/velRange/overridingRootKey and plays matching zones', async () => {
    const { ctx, raw } = fakeAudioContext()
    const bytes = buildSf2({
      name: 'Mondo Zone SF',
      presets: [
        {
          name: 'Split Keys',
          program: 4,
          zones: [
            {
              name: 'High',
              frequency: 660,
              rootKey: 72,
              keyLow: 72,
              keyHigh: 127,
              seconds: 0.25,
              sampleRate: 48000,
              amplitude: 0.25,
            },
            {
              name: 'Low',
              frequency: 440,
              rootKey: 69,
              keyLow: 0,
              keyHigh: 71,
              seconds: 0.25,
              sampleRate: 48000,
              amplitude: 0.25,
            },
          ],
        },
        {
          name: 'Velocity Layers',
          program: 5,
          rootKey: 60,
          zones: [
            {
              name: 'Soft',
              frequency: 220,
              rootKey: 60,
              velLow: 0,
              velHigh: 63,
              seconds: 0.25,
              sampleRate: 48000,
              amplitude: 0.25,
            },
            {
              name: 'Loud',
              frequency: 880,
              rootKey: 60,
              velLow: 64,
              velHigh: 127,
              seconds: 0.25,
              sampleRate: 48000,
              amplitude: 0.25,
            },
          ],
        },
        {
          name: 'Override Root',
          program: 6,
          rootKey: 60,
          zones: [
            {
              name: 'Over',
              frequency: 440,
              rootKey: 60,
              overrideRootKey: 70,
              keyLow: 0,
              keyHigh: 127,
              seconds: 0.25,
              sampleRate: 48000,
              amplitude: 0.25,
            },
          ],
        },
      ],
    })
    const sf = await loadSf2(ctx, toArrayBuffer(bytes))
    expect(sf.samples).toHaveLength(5)

    const split = sf.findByProgram(4)!
    expect(split.zones).toEqual([
      { sampleIndex: 0, rootKey: 72, keyLow: 72, keyHigh: 127, velLow: 0, velHigh: 127 },
      { sampleIndex: 1, rootKey: 69, keyLow: 0, keyHigh: 71, velLow: 0, velHigh: 127 },
    ])
    expect(selectSf2Zones(split, 69, 100).map((z) => z.sampleIndex)).toEqual([1])
    expect(selectSf2Zones(split, 72, 100).map((z) => z.sampleIndex)).toEqual([0])
    expect(selectSf2Zones(split, 127, 100).map((z) => z.sampleIndex)).toEqual([0])
    expect(selectSf2Zones(split, 200, 100)).toEqual([])

    const layers = sf.findByProgram(5)!
    expect(layers.zones).toEqual([
      { sampleIndex: 2, rootKey: 60, keyLow: 0, keyHigh: 127, velLow: 0, velHigh: 63 },
      { sampleIndex: 3, rootKey: 60, keyLow: 0, keyHigh: 127, velLow: 64, velHigh: 127 },
    ])
    expect(selectSf2Zones(layers, 60, 63).map((z) => z.sampleIndex)).toEqual([2])
    expect(selectSf2Zones(layers, 60, 64).map((z) => z.sampleIndex)).toEqual([3])

    const override = sf.findByProgram(6)!
    expect(override.zones?.[0]).toMatchObject({ sampleIndex: 4, rootKey: 70 })

    const player = new SoundFontPlayer(sf)
    const dest = new FakeNode()
    const baseNote = { id: 'n1', velocity: 100, startSec: 0, durationSec: 0.5 }

    // A4(69) -> 低键区 0..71 的 440Hz 样本，rootKey=69 rate=1
    player.triggerNote(ctx, dest as unknown as AudioNode, { ...baseNote, pitch: 69 }, 1, { program: 4 })
    expect(raw.createdSources).toHaveLength(1)
    expect(raw.createdSources[0]!.buffer).toBe(sf.samples[1]!.buffer)
    expect(raw.createdSources[0]!.playbackRate.value).toBeCloseTo(1, 6)

    // C5(72) -> 高键区 72..127 的 660Hz 样本，rootKey=72 rate=1
    player.triggerNote(ctx, dest as unknown as AudioNode, { ...baseNote, pitch: 72 }, 1, { program: 4 })
    expect(raw.createdSources).toHaveLength(2)
    expect(raw.createdSources[1]!.buffer).toBe(sf.samples[0]!.buffer)
    expect(raw.createdSources[1]!.playbackRate.value).toBeCloseTo(1, 6)

    // 力度 30 -> 低力度层 (vel 0..63) 220Hz 样本；力度 100 -> 高力度层 880Hz 样本
    player.triggerNote(
      ctx,
      dest as unknown as AudioNode,
      { ...baseNote, pitch: 60, velocity: 30 },
      1,
      { program: 5 },
    )
    expect(raw.createdSources).toHaveLength(3)
    expect(raw.createdSources[2]!.buffer).toBe(sf.samples[2]!.buffer)
    player.triggerNote(
      ctx,
      dest as unknown as AudioNode,
      { ...baseNote, pitch: 60, velocity: 100 },
      1,
      { program: 5 },
    )
    expect(raw.createdSources).toHaveLength(4)
    expect(raw.createdSources[3]!.buffer).toBe(sf.samples[3]!.buffer)

    // overridingRootKey=70：音高 70 时 rate=1
    player.triggerNote(ctx, dest as unknown as AudioNode, { ...baseNote, pitch: 70 }, 1, { program: 6 })
    expect(raw.createdSources).toHaveLength(5)
    expect(raw.createdSources[4]!.playbackRate.value).toBeCloseTo(1, 6)
  })

  it('decodes linked stereo SF2 samples into a 2-channel buffer and plays both channels', async () => {
    const { ctx, raw } = fakeAudioContext()
    const bytes = buildSf2({
      name: 'Mondo Stereo SF',
      presets: [
        {
          name: 'Stereo',
          program: 7,
          frequency: 440,
          frequencyRight: 880,
          stereo: true,
          rootKey: 69,
          seconds: 0.25,
          sampleRate: 48000,
          amplitude: 0.25,
        },
      ],
    })
    const sf = await loadSf2(ctx, toArrayBuffer(bytes))
    // 左右两个 shdr 只解码为一个立体声 sample；right 由 sampleLink 关联。
    expect(sf.samples).toHaveLength(1)
    const sample = sf.samples[0]!
    expect(sample.buffer.numberOfChannels).toBe(2)
    expect(sample.buffer.length).toBe(12000)
    const left = sample.buffer.getChannelData(0)
    const right = sample.buffer.getChannelData(1)
    const countPositiveCrossings = (data: Float32Array) => {
      let count = 0
      for (let i = 1; i < data.length; i++) {
        if (data[i - 1]! <= 0 && data[i]! > 0) count += 1
      }
      return count
    }
    const leftCrossings = countPositiveCrossings(left)
    const rightCrossings = countPositiveCrossings(right)
    expect(leftCrossings).toBeGreaterThan(104)
    expect(leftCrossings).toBeLessThan(116)
    expect(rightCrossings).toBeGreaterThan(212)
    expect(rightCrossings).toBeLessThan(228)
    expect(rightCrossings / leftCrossings).toBeCloseTo(2, 1)
    expect(left[100]).not.toBeCloseTo(right[100]!, 2)

    const player = new SoundFontPlayer(sf)
    const dest = new FakeNode()
    player.triggerNote(
      ctx,
      dest as unknown as AudioNode,
      { id: 'n1', pitch: 69, velocity: 100, startSec: 0, durationSec: 0.5 },
      1,
      { program: 7 },
    )
    expect(raw.createdSources).toHaveLength(1)
    expect(raw.createdSources[0]!.buffer).toBe(sample.buffer)
    expect((raw.createdSources[0]!.buffer as FakeAudioBuffer).numberOfChannels).toBe(2)
  })

  it('parses R0-BH generators 48 initialAttenuation and 17 pan and applies gain/pan on playback', async () => {
    const { ctx, raw } = fakeAudioContext()
    const bytes = buildSf2({
      name: 'Mondo Panned SF',
      presets: [
        {
          name: 'Panned Soft',
          program: 8,
          frequency: 440,
          rootKey: 69,
          seconds: 0.25,
          sampleRate: 48000,
          amplitude: 0.25,
          attenuationCb: 60,
          pan: 500,
        },
      ],
    })
    const sf = await loadSf2(ctx, toArrayBuffer(bytes))
    const panned = sf.findByProgram(8)!
    expect(panned.attenuationCb).toBe(60)
    expect(panned.pan).toBe(500)
    expect(panned.zones?.[0]).toMatchObject({
      sampleIndex: 0,
      rootKey: 69,
      attenuationCb: 60,
      pan: 500,
    })
    const player = new SoundFontPlayer(sf)
    const dest = new FakeNode()
    player.triggerNote(
      ctx,
      dest as unknown as AudioNode,
      { id: 'n1', pitch: 69, velocity: 127, startSec: 0, durationSec: 0.5 },
      1,
      { program: 8 },
    )
    expect(raw.createdSources).toHaveLength(1)
    expect(raw.createdPanners).toHaveLength(1)
    expect(raw.createdFilters).toHaveLength(0)
    expect(raw.createdPanners[0]!.pan.value).toBe(1)
    const peakCall = raw.createdGains[0]!.gain.calls.find(
      (call) => call.method === 'linearRampToValueAtTime',
    )
    // 127 velocity = 1.0；60cB = 10^(-60/200) ≈ 0.5012
    expect(peakCall?.args[0]).toBeCloseTo(Math.pow(10, -60 / 200), 6)
    expect(raw.createdGains[0]!.connected[0]).toBe(raw.createdPanners[0])
    expect(raw.createdPanners[0]!.connected[0]).toBe(dest)
  })

  it('parses pmod/imod modulators and applies velocity/key-driven attenuation, pan and pitch on playback', async () => {
    const { ctx, raw } = fakeAudioContext()
    const bytes = buildSf2({
      name: 'Mondo Mod SF',
      presets: [
        {
          name: 'Modulated',
          program: 10,
          frequency: 440,
          rootKey: 69,
          seconds: 0.25,
          sampleRate: 48000,
          amplitude: 0.25,
          modulators: [
            { src: 0x0002, dest: 17, amount: 500 },
            { src: 0x0002, dest: 14, amount: 2 },
          ],
          zones: [
            {
              frequency: 440,
              modulators: [
                { src: 0x0002, dest: 48, amount: 100 },
                { src: 0x0003, dest: 13, amount: 100 },
              ],
            },
          ],
        },
      ],
    })
    const sf = await loadSf2(ctx, toArrayBuffer(bytes))
    const preset = sf.findByProgram(10)!
    expect(preset.modulators).toEqual([
      { src: 0x0002, dest: 17, amount: 500, amtSrc: 0, transform: 0 },
      { src: 0x0002, dest: 14, amount: 2, amtSrc: 0, transform: 0 },
    ])
    expect(preset.zones?.[0]?.modulators).toEqual([
      { src: 0x0002, dest: 48, amount: 100, amtSrc: 0, transform: 0 },
      { src: 0x0003, dest: 13, amount: 100, amtSrc: 0, transform: 0 },
    ])
    const player = new SoundFontPlayer(sf)
    const dest = new FakeNode()
    player.triggerNote(
      ctx,
      dest as unknown as AudioNode,
      { id: 'n-mod', pitch: 69, velocity: 100, startSec: 0, durationSec: 0.5 },
      1,
      { program: 10 },
    )
    const vel = 100 / 127
    const expectedPan = (500 * vel) / 500
    const expectedCoarse = 2 * vel
    const expectedFineSemitones = (100 * (69 / 127)) / 100
    const expectedRate = Math.pow(2, (expectedCoarse + expectedFineSemitones) / 12)
    expect(raw.createdSources).toHaveLength(1)
    expect(raw.createdPanners).toHaveLength(1)
    expect(raw.createdPanners[0]!.pan.value).toBeCloseTo(expectedPan, 5)
    expect(raw.createdSources[0]!.playbackRate.value).toBeCloseTo(expectedRate, 5)
    const peakCall = raw.createdGains[0]!.gain.calls.find(
      (call) => call.method === 'linearRampToValueAtTime',
    )
    const mergedMod = applySoundFontModulators(
      mergeSoundFontModulators(preset.modulators, preset.zones?.[0]?.modulators),
      { velocity: 100, key: 69 },
    )
    const expectedPeak = vel * Math.pow(10, -mergedMod.attenuationCb / 200)
    expect(peakCall?.args[0]).toBeCloseTo(expectedPeak, 5)
    expect(raw.createdGains[0]!.connected[0]).toBe(raw.createdPanners[0])
    expect(raw.createdPanners[0]!.connected[0]).toBe(dest)
    expect(raw.createdFilters).toHaveLength(1)
    expect(raw.createdFilters[0]!.frequency.value).toBeCloseTo(
      sf2FilterCutoffHz(mergedMod.filterFcCents),
      2,
    )
  })

  it('parses initialFilterFc/initialFilterQ and applies lowpass filter with default velocity cutoff modulation', async () => {
    const { ctx, raw } = fakeAudioContext()
    const bytes = buildSf2({
      name: 'Mondo Filter SF',
      presets: [
        {
          name: 'Filtered',
          program: 12,
          frequency: 440,
          rootKey: 69,
          seconds: 0.25,
          sampleRate: 48000,
          amplitude: 0.25,
          filterFcCents: 7000,
          filterQCb: 120,
        },
      ],
    })
    const sf = await loadSf2(ctx, toArrayBuffer(bytes))
    const preset = sf.findByProgram(12)!
    expect(preset.filterFcCents).toBe(7000)
    expect(preset.filterQCb).toBe(120)
    expect(preset.zones?.[0]).toMatchObject({ filterFcCents: 7000, filterQCb: 120 })
    const player = new SoundFontPlayer(sf)
    const dest = new FakeNode()
    player.triggerNote(
      ctx,
      dest as unknown as AudioNode,
      { id: 'n-filter', pitch: 69, velocity: 100, startSec: 0, durationSec: 0.5 },
      1,
      { program: 12 },
    )
    const expectedMod = applySoundFontModulators(
      mergeSoundFontModulators(),
      { velocity: 100, key: 69 },
      { filterFcCents: 7000, filterQCb: 120 },
    )
    expect(expectedMod.filterFcCents).toBeCloseTo(7000 - 2400 * (1 - 100 / 127), 4)
    expect(raw.createdFilters).toHaveLength(1)
    const filter = raw.createdFilters[0]!
    expect(filter.type).toBe('lowpass')
    expect(filter.frequency.value).toBeCloseTo(sf2FilterCutoffHz(expectedMod.filterFcCents), 2)
    expect(filter.Q.value).toBeCloseTo(sf2FilterQ(120), 5)
    expect(raw.createdSources[0]!.connected).toContain(filter)
    expect(filter.connected[0]).toBe(raw.createdGains[0])
    raw.createdSources[0]!.onended?.()
    expect(filter.disconnected).toBe(true)
  })

  it('parses R0-BQ ModLFO/VibLFO/ModEnv generators and schedules modulation nodes', async () => {
    const { ctx, raw } = fakeAudioContext()
    const freq5Cents = Math.round(1200 * Math.log2(5 / 8.176))
    const freq6Cents = Math.round(1200 * Math.log2(6 / 8.176))
    const bytes = buildSf2({
      name: 'Mondo LFO SF',
      presets: [
        {
          name: 'LFO Env',
          program: 16,
          frequency: 440,
          rootKey: 69,
          seconds: 0.25,
          sampleRate: 48000,
          amplitude: 0.25,
          filterFcCents: 8000,
          filterQCb: 0,
          modLfoToPitchCents: 100,
          modLfoToFilterFcCents: 300,
          delayModLfoTc: -12000,
          freqModLfoCents: freq5Cents,
          vibLfoToPitchCents: 50,
          delayVibLfoTc: -12000,
          freqVibLfoCents: freq6Cents,
          modEnvToPitchCents: 50,
          modEnvToFilterFcCents: -3000,
          delayModEnvTc: -12000,
          attackModEnvTc: -2400,
          holdModEnvTc: -12000,
          decayModEnvTc: -12000,
          sustainModEnvPermille: 500,
          releaseModEnvTc: -12000,
          // R0-BQ：区域/预设调制器 dest 6 叠加到 vibLfoToPitch
          modulators: [{ src: 0x0002, dest: 6, amount: 100, amtSrc: 0, transform: 0 }],
        },
      ],
    })
    const sf = await loadSf2(ctx, toArrayBuffer(bytes))
    const zone = sf.findByProgram(16)!.zones![0]!
    expect(zone.modLfo).toMatchObject({ toPitchCents: 100, toFilterFcCents: 300 })
    expect(zone.modLfo!.freqHz).toBeCloseTo(sf2AbsoluteCentsToHz(freq5Cents), 5)
    expect(zone.modLfo!.delaySec).toBeCloseTo(sf2TimecentsToSeconds(-12000), 5)
    expect(zone.vibLfo).toMatchObject({ toPitchCents: 50, toFilterFcCents: 0 })
    expect(zone.vibLfo!.freqHz).toBeCloseTo(sf2AbsoluteCentsToHz(freq6Cents), 5)
    expect(zone.modEnv).toMatchObject({
      toPitchCents: 50,
      toFilterFcCents: -3000,
      sustain: 0.5,
    })
    expect(zone.modEnv!.attackSec).toBeCloseTo(sf2TimecentsToSeconds(-2400), 4)
    expect(zone.modEnv!.releaseSec).toBeCloseTo(sf2TimecentsToSeconds(-12000), 5)

    const player = new SoundFontPlayer(sf)
    const dest = new FakeNode()
    player.triggerNote(
      ctx,
      dest as unknown as AudioNode,
      { id: 'n-lfo', pitch: 69, velocity: 100, startSec: 0, durationSec: 0.5 },
      1,
      { program: 16 },
    )
    expect(raw.createdOscs).toHaveLength(2)
    expect(raw.createdOscs[0]!.frequency.value).toBeCloseTo(sf2AbsoluteCentsToHz(freq5Cents), 3)
    expect(raw.createdOscs[1]!.frequency.value).toBeCloseTo(sf2AbsoluteCentsToHz(freq6Cents), 3)
    expect(raw.createdOscs[0]!.startedAt).toBeCloseTo(1 + sf2TimecentsToSeconds(-12000), 5)
    expect(raw.createdOscs[0]!.stoppedAt).toBeCloseTo(1.59, 5)
    expect(raw.createdConstants).toHaveLength(1)
    const env = raw.createdConstants[0]!
    const curveCall = env.offset.calls.find((call) => call.method === 'setValueCurveAtTime')
    expect(curveCall).toBeTruthy()
    const curve = curveCall!.args[0] as Float32Array
    expect(curve.length).toBe(96)
    expect(curve[curve.length - 1]).toBe(0)
    expect(Math.max(...curve)).toBeGreaterThan(0.9)
    expect(env.startedAt).toBe(1)
    expect(env.stoppedAt).toBeCloseTo(
      1 + 0.5 + sf2TimecentsToSeconds(-12000) + 0.02,
      5,
    )
    const targets = raw.createdGains.flatMap((gain) => gain.connected)
    expect(targets).toContain(raw.createdSources[0]!.detune)
    expect(targets).toContain(raw.createdFilters[0]!.detune)
    // R0-BQ：VibLFO 深度 = generator 50 + pmod(dest 6) 100 × velocity(100/127)
    expect(raw.createdGains.some((gain) => Math.abs(gain.gain.value - (50 + (100 * 100) / 127)) < 1e-4)).toBe(true)
    raw.createdSources[0]!.onended?.()
    expect(raw.createdOscs.every((osc) => osc.disconnected)).toBe(true)
    expect(raw.createdConstants[0]!.disconnected).toBe(true)
  })

  it('rejects invalid files with explicit errors', async () => {
    const { ctx } = fakeAudioContext()
    await expect(loadSf2(ctx, new ArrayBuffer(12))).rejects.toThrow('SF2: not a RIFF file')
    const tooSmall = new Uint8Array(4)
    await expect(loadSf2(ctx, toArrayBuffer(tooSmall))).rejects.toThrow('SF2: file too small')
  })
})
