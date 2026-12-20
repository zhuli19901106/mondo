import { afterEach, describe, expect, it } from 'vitest'
import {
  createProject,
  createTrack,
  type SamplerSettings,
} from '../../audio/Clip'
import { getAudioEngine } from '../../audio/AudioEngine'
import { resolveBuiltInSynthParams, type SoundFont } from '../../audio/SoundFontLoader'
import {
  samplerCutoffHz,
  samplerPeakGain,
  samplerPlaybackRate,
} from '../../audio/Sampler'
import { DEFAULT_UI, useProjectStore } from '../../state/projectStore'
import { resolveDefaultLiveTarget } from '../inputRouter'

const samplerSettings: SamplerSettings = {
  sampleFile: 'vox.wav',
  sampleMediaId: 'sample-consistency',
  sampleName: 'Vox',
  rootNote: 60,
  keyLow: 36,
  keyHigh: 84,
  attack: 0.005,
  decay: 0.08,
  sustain: 0.8,
  release: 0.2,
  cutoff: 12000,
  gain: 0.9,
}

const fakeBuffer = { duration: 1 } as AudioBuffer

const fakeSf: SoundFont = {
  name: 'ConsistencySF',
  presets: [{ program: 7, bank: 0, name: 'Piano', sampleIndex: 0, rootKey: 60 }],
  samples: [],
  findPreset: (bank, program) =>
    bank === 0 && program === 7
      ? { program: 7, bank: 0, name: 'Piano', sampleIndex: 0, rootKey: 60 }
      : null,
  findByProgram: (program) =>
    program === 7
      ? { program: 7, bank: 0, name: 'Piano', sampleIndex: 0, rootKey: 60 }
      : null,
}

describe('live preset mapping / offline Bounce parameter consistency (B3)', () => {
  afterEach(() => {
    getAudioEngine().removeBuffer('sample-consistency')
  })

  it('resolves built-in synth, GM drums, sampler and SF2 with the same shared parameters as offline bounce', () => {
    const project = createProject()
    const builtIn = createTrack(0, 'midi', 'Square')
    builtIn.instrument = { source: 'built-in:square', program: 81, name: '方波主音' }
    builtIn.gain = 0.75
    builtIn.pan = 0.2
    const drums = createTrack(1, 'midi', 'Drums')
    drums.drumKit = true
    drums.gain = 0.9
    const sampler = createTrack(2, 'midi', 'Vox')
    sampler.sampler = samplerSettings
    sampler.pan = 0.3
    const sf2 = createTrack(3, 'midi', 'Piano')
    sf2.instrument = { source: 'file:consistency.sf2', program: 7, name: 'Test Piano' }
    project.tracks.push(builtIn, drums, sampler, sf2)
    useProjectStore.setState({ project, ui: { ...DEFAULT_UI } })
    const engine = getAudioEngine()
    engine.setBuffer('sample-consistency', fakeBuffer, 'vox')
    engine.setInstrument('file:consistency.sf2', fakeSf)

    // 内置波形：实时配置与离线 Bounce 使用同一个 resolveBuiltInSynthParams 结果
    const builtInLive = resolveDefaultLiveTarget({ kind: 'track', trackId: builtIn.id })
    const offlineParams = resolveBuiltInSynthParams('built-in:square')
    expect(offlineParams).not.toBeNull()
    expect(builtInLive.config.kind).toBe('synth')
    expect(builtInLive.config.synthParams).toEqual(offlineParams)
    expect(builtInLive.config.name).toBe('方波主音')
    expect(builtInLive.preset).toMatchObject({
      surface: 'keys',
      source: 'built-in:square',
      program: 81,
      volume: 0.75,
      pan: 0.2,
    })

    // 弦乐临时预设同样复用内置波形参数，并携带 surface/stringsLayout/默认音量声像
    const guitarLive = resolveDefaultLiveTarget({
      kind: 'preset',
      presetId: 'strings-guitar-saw',
    })
    expect(guitarLive.config.kind).toBe('synth')
    expect(guitarLive.config.synthParams).toEqual(
      resolveBuiltInSynthParams('built-in:sawtooth'),
    )
    expect(guitarLive.preset).toMatchObject({
      surface: 'strings',
      source: 'built-in:sawtooth',
      volume: 0.82,
      pan: -0.08,
      params: { stringsLayout: 'guitar' },
    })

    // GM 鼓组：实时配置 kind=drumKit；离线 Bounce 与实时 runtime 都调用 triggerDrumNote
    const drumLive = resolveDefaultLiveTarget({ kind: 'track', trackId: drums.id })
    expect(drumLive.config.kind).toBe('drumKit')
    expect(drumLive.preset).toMatchObject({
      kind: 'drumKit',
      surface: 'pads',
      source: 'gm:drums',
      volume: 0.9,
    })

    // 采样器：实时配置复用轨道 sampler 设置与同一 AudioBuffer；共享重采样/滤波/峰值公式
    const samplerLive = resolveDefaultLiveTarget({ kind: 'track', trackId: sampler.id })
    expect(samplerLive.config.kind).toBe('sampler')
    expect(samplerLive.config.samplerSettings).toEqual(samplerSettings)
    expect(samplerLive.config.sampleBuffer).toBe(fakeBuffer)
    expect(samplerLive.preset).toMatchObject({
      kind: 'sampler',
      surface: 'keys',
      source: 'sampler:sample-consistency',
      volume: 1,
      pan: 0.3,
    })
    expect(samplerPlaybackRate(72, 60)).toBeCloseTo(2, 6)
    expect(samplerCutoffHz(10)).toBe(40)
    expect(samplerCutoffHz(30000)).toBe(20000)
    expect(samplerCutoffHz(12000)).toBe(12000)
    expect(samplerPeakGain(0.9, 100)).toBeCloseTo(0.9 * (100 / 127), 6)
    expect(samplerPeakGain(2, 0)).toBe(0)

    // 基础 SF2：实时配置查同一 SoundFont/program；离线 Bounce 查同一个 engine.getInstrument(source)
    const sf2Live = resolveDefaultLiveTarget({ kind: 'track', trackId: sf2.id })
    expect(sf2Live.config.kind).toBe('sf2')
    expect(sf2Live.config.program).toBe(7)
    expect(sf2Live.config.soundFont).toBe(fakeSf)
    expect(engine.getInstrument('file:consistency.sf2')).toBe(fakeSf)
    expect(sf2Live.preset).toMatchObject({
      kind: 'sf2',
      surface: 'keys',
      source: 'file:consistency.sf2',
      program: 7,
    })
  })
})
