import { beforeEach, describe, expect, it } from 'vitest'
import {
  LiveInstrumentRuntime,
  type LiveInstrumentConfig,
  type LiveRuntimeLike,
} from '../../audio/LiveInstrumentRuntime'
import { createProject, createTrack } from '../../audio/Clip'
import { DEFAULT_UI, useProjectStore } from '../../state/projectStore'
import {
  InputRouter,
  resolveDefaultLiveTarget,
  type PerformanceTarget,
  type ResolvedLiveTarget,
} from '../inputRouter'
import { applyVelocityCurve } from '../inputMath'

class FakeRuntime implements LiveRuntimeLike {
  configs: LiveInstrumentConfig[] = []
  prepares: Array<{ ctx: unknown; dest: unknown; config: LiveInstrumentConfig }> = []
  noteOns: Array<{ pitch: number; velocity: number; when?: number }> = []
  noteOffs: Array<{ pitch: number; when?: number }> = []
  triggerOnces: Array<{ pitch: number; velocity: number; duration: number }> = []
  volumes: number[] = []
  sustains: boolean[] = []
  allOffCalls = 0
  disposed = false
  voiceCount = 0

  prepare(ctx: AudioContext, dest: AudioNode, config: LiveInstrumentConfig): void {
    this.prepares.push({ ctx, dest, config })
    this.configs.push(config)
  }
  setConfig(config: LiveInstrumentConfig): void {
    this.configs.push(config)
  }
  setDestination(_dest: AudioNode): void {}
  setVolume(value: number): void {
    this.volumes.push(value)
  }
  setSustain(down: boolean): void {
    this.sustains.push(down)
  }
  noteOn(pitch: number, velocity: number, when?: number): void {
    this.noteOns.push({ pitch, velocity, when })
    this.voiceCount += 1
  }
  noteOff(pitch: number, when?: number): void {
    this.noteOffs.push({ pitch, when })
    this.voiceCount = Math.max(0, this.voiceCount - 1)
  }
  triggerOnce(pitch: number, velocity: number, durationSec = 0.08): void {
    this.triggerOnces.push({ pitch, velocity, duration: durationSec })
  }
  allNotesOff(): void {
    this.allOffCalls += 1
    this.voiceCount = 0
  }
  getVoiceCount(): number {
    return this.voiceCount
  }
  dispose(): void {
    this.disposed = true
  }
}

function makeRouter(targetLabel = 'Lead') {
  const runtime = new FakeRuntime()
  const fakeCtx = {} as AudioContext
  const fakeDest = {} as AudioNode
  const resolver = (target: PerformanceTarget): ResolvedLiveTarget => ({
    config: { kind: 'synth', name: '三角波' },
    targetLabel: target.kind === 'track' ? targetLabel : `Preset ${target.presetId}`,
    presetName: '三角波',
    presetKind: target.kind === 'track' ? 'synth' : 'drumKit',
    prepare: () => ({ ctx: fakeCtx, dest: fakeDest }),
  })
  const router = new InputRouter({ runtime, resolveTarget: resolver })
  return { router, runtime, fakeCtx, fakeDest }
}

describe('InputRouter (B0)', () => {
  beforeEach(() => {
    useProjectStore.setState({
      project: createProject(),
      ui: { ...DEFAULT_UI },
      currentTrackId: null,
      past: [],
      future: [],
    })
  })

  it('resolves target metadata without preparing audio until first noteOn', () => {
    const { router, runtime, fakeCtx, fakeDest } = makeRouter()
    let notified = 0
    const unsub = router.subscribe(() => notified++)
    expect(router.setTarget({ kind: 'track', trackId: 't1' })).toBeNull()
    expect(notified).toBeGreaterThan(0)
    expect(runtime.prepares).toHaveLength(0)
    expect(runtime.configs).toHaveLength(1)
    expect(router.getSnapshot()).toMatchObject({
      targetLabel: 'Lead',
      presetName: '三角波',
      presetKind: 'synth',
      error: null,
    })
    router.noteOn('touch', 60, 100)
    expect(runtime.prepares).toHaveLength(1)
    expect(runtime.prepares[0]!.ctx).toBe(fakeCtx)
    expect(runtime.prepares[0]!.dest).toBe(fakeDest)
    expect(runtime.volumes.at(-1)).toBe(0.8)
    expect(runtime.noteOns).toHaveLength(1)
    unsub()
    const before = notified
    router.setOctave(1)
    expect(notified).toBe(before)
  })

  it('maps octave/transpose and velocity curve, and releases original mapped pitch', () => {
    const { router, runtime } = makeRouter()
    router.setTarget({ kind: 'track', trackId: 't1' })
    router.setOctave(1)
    router.setTranspose(2)
    router.setVelocityCurve(1.45)
    router.noteOn('keyboard', 60, 100)
    expect(runtime.noteOns[0]!.pitch).toBe(74)
    expect(runtime.noteOns[0]!.velocity).toBe(applyVelocityCurve(100, 1.45))
    expect(router.getSnapshot().activePitches).toEqual([60])

    // 按下后改八度，抬起仍释放按下时映射的音高
    router.setOctave(-1)
    router.noteOff('keyboard', 60)
    expect(runtime.noteOffs[0]!.pitch).toBe(74)
    expect(router.getSnapshot().activePitches).toEqual([])
  })

  it('keeps a stack for repeated same pitch and clears on allNotesOff', () => {
    const { router, runtime } = makeRouter()
    router.setTarget({ kind: 'track', trackId: 't1' })
    router.noteOn('touch', 60, 90, { pointerId: 'p1' })
    router.setOctave(1)
    router.noteOn('touch', 60, 90, { pointerId: 'p2' })
    expect(runtime.noteOns.map((n) => n.pitch)).toEqual([60, 72])
    expect(router.getSnapshot().activePitches).toEqual([60])
    router.noteOff('touch', 60, { pointerId: 'p2' })
    expect(runtime.noteOffs.at(-1)!.pitch).toBe(72)
    expect(router.getSnapshot().activePitches).toEqual([60])
    router.allNotesOff()
    expect(router.getSnapshot().activePitches).toEqual([])
    expect(router.getSnapshot().sustainDown).toBe(false)
    expect(runtime.allOffCalls).toBeGreaterThan(0)
  })

  it('pads bypass octave/transpose and triggerOneShot does not add active keys', () => {
    const { router, runtime } = makeRouter()
    router.setTarget({ kind: 'track', trackId: 'drums' })
    router.setOctave(2)
    router.setTranspose(5)
    router.noteOn('touch', 36, 100, { transpose: false })
    expect(runtime.noteOns[0]!.pitch).toBe(36)
    router.noteOff('touch', 36, { transpose: false })
    expect(runtime.noteOffs[0]!.pitch).toBe(36)
    router.triggerOneShot('touch', 38, 110, { transpose: false, durationSec: 0.12 })
    expect(runtime.triggerOnces).toEqual([{ pitch: 38, velocity: 110, duration: 0.12 }])
    expect(router.getSnapshot().activePitches).toEqual([])
  })

  it('applies sustain state before and after prepare, and resets on allNotesOff', () => {
    const { router, runtime } = makeRouter()
    router.setTarget({ kind: 'track', trackId: 't1' })
    router.setSustain(true)
    expect(router.getSnapshot().sustainDown).toBe(true)
    router.noteOn('touch', 60, 100)
    expect(runtime.sustains).toContain(true)
    router.setSustain(false)
    expect(runtime.sustains.at(-1)).toBe(false)
    router.setSustain(true)
    router.allNotesOff()
    expect(router.getSnapshot().sustainDown).toBe(false)
    expect(runtime.sustains.at(-1)).toBe(false)
  })

  it('handles target resolution error without throwing and recovers on next valid target', () => {
    const runtime = new FakeRuntime()
    let fail = true
    const router = new InputRouter({
      runtime,
      resolveTarget: (target) => {
        if (fail) throw new Error('目标 MIDI 轨不存在')
        return {
          config: { kind: 'synth', name: '三角波' },
          targetLabel: 'OK',
          presetName: '三角波',
          presetKind: 'synth',
          prepare: () => ({ ctx: {} as AudioContext, dest: {} as AudioNode }),
        }
      },
    })
    expect(router.setTarget({ kind: 'track', trackId: 'bad' })).toBe('目标 MIDI 轨不存在')
    expect(router.getSnapshot()).toMatchObject({ target: null, targetLabel: '', error: '目标 MIDI 轨不存在' })
    router.noteOn('touch', 60, 100)
    expect(runtime.noteOns).toHaveLength(0)

    fail = false
    router.setTarget({ kind: 'preset', presetId: 'synth-sine' })
    expect(router.getSnapshot()).toMatchObject({ targetLabel: 'OK', error: null })
    router.noteOn('touch', 60, 100)
    expect(runtime.noteOns).toHaveLength(1)
  })

  it('resolves default target from project MIDI tracks and falls back to preset', () => {
    const project = createProject()
    const midi = createTrack(0, 'midi', 'Lead')
    midi.instrument = { source: 'built-in:sawtooth', program: 82, name: '锯齿主音' }
    project.tracks.push(midi)
    useProjectStore.setState({ project, currentTrackId: null })
    const { router, runtime } = makeRouter()
    const target = router.ensureDefaultTarget()
    expect(target).toEqual({ kind: 'track', trackId: midi.id })
    // 使用默认 resolver 的元数据解析不需要创建 AudioContext
    const resolved = resolveDefaultLiveTarget({ kind: 'track', trackId: midi.id })
    expect(resolved.config.kind).toBe('synth')
    expect(resolved.config.name).toBe('锯齿主音')
    expect(resolved.presetKind).toBe('synth')
    expect(resolved.warning).toBeUndefined()
    void runtime

    // 无 MIDI 轨时选择默认临时预设
    const empty = createProject()
    useProjectStore.setState({ project: empty, currentTrackId: null })
    const target2 = router.ensureDefaultTarget()
    expect(target2?.kind).toBe('preset')
  })

  it('forwards whitelisted CC7/CC10 automation and ignores unsupported controls', () => {
    const { router } = makeRouter()
    const events: Array<{ source: string; parameter: string; value: number }> = []
    const ignored: string[] = []
    router.setAutomationSink({
      automation: (event) => events.push(event),
      ignored: (reason) => ignored.push(reason),
    })
    router.handleControlChange(7, 64)
    router.handleControlChange(10, 64)
    router.handleControlChange(10, 127)
    router.emitAutomation('volume', 2, 'touch')
    router.handleControlChange(1, 80)
    router.handleControlChange(74, 20)
    router.notifyAutomationIgnored('pitchBend')
    expect(events).toEqual([
      { source: 'midi', parameter: 'volume', value: 64 / 127 },
      { source: 'midi', parameter: 'pan', value: 0.5 },
      { source: 'midi', parameter: 'pan', value: 1 },
      { source: 'touch', parameter: 'volume', value: 1 },
    ])
    expect(ignored).toEqual(['CC1', 'CC74', 'pitchBend'])
    router.setAutomationSink(null)
    router.handleControlChange(7, 100)
    expect(events).toHaveLength(4)
  })

  it('surfaces a warning when sampler/SF2 target falls back to default synth', () => {
    const project = createProject()
    const samplerTrack = createTrack(0, 'midi', 'Sample')
    samplerTrack.sampler = {
      sampleFile: 'missing.wav',
      sampleName: 'missing',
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
    project.tracks.push(samplerTrack)
    useProjectStore.setState({ project })
    const resolved = resolveDefaultLiveTarget({ kind: 'track', trackId: samplerTrack.id })
    expect(resolved.config.kind).toBe('synth')
    expect(resolved.warning).toContain('采样源尚未加载')

    const sf2Track = createTrack(1, 'midi', 'SF2')
    sf2Track.instrument = { source: 'file:missing.sf2', program: 0, name: 'Missing SF2' }
    useProjectStore.getState().project.tracks.push(sf2Track)
    useProjectStore.setState({ project: { ...useProjectStore.getState().project, tracks: [...useProjectStore.getState().project.tracks, sf2Track] } })
    const resolvedSf2 = resolveDefaultLiveTarget({ kind: 'track', trackId: sf2Track.id })
    expect(resolvedSf2.config.kind).toBe('synth')
    expect(resolvedSf2.warning).toContain('SF2')
  })
})

describe('LiveInstrumentRuntime without audio context', () => {
  it('is safe before prepare and after dispose', () => {
    const runtime = new LiveInstrumentRuntime()
    expect(runtime.getVoiceCount()).toBe(0)
    expect(() => runtime.noteOn(60, 100)).not.toThrow()
    expect(() => runtime.noteOff(60)).not.toThrow()
    expect(() => runtime.triggerOnce(60, 100)).not.toThrow()
    expect(() => runtime.setSustain(true)).not.toThrow()
    expect(() => runtime.setVolume(0.5)).not.toThrow()
    expect(() => runtime.allNotesOff()).not.toThrow()
    expect(() => runtime.dispose()).not.toThrow()
  })
})
