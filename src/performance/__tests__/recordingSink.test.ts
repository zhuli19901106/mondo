import { beforeEach, describe, expect, it } from 'vitest'
import { createProject, createTrack } from '../../audio/Clip'
import type {
  LiveInstrumentConfig,
  LiveRuntimeLike,
} from '../../audio/LiveInstrumentRuntime'
import { DEFAULT_UI, useProjectStore } from '../../state/projectStore'
import { InputRouter, resolveDefaultLiveTarget } from '../inputRouter'
import { applyVelocityCurve } from '../inputMath'
import type { RoutedPerformanceSink } from '../events'

class FakeRuntime implements LiveRuntimeLike {
  prepares = 0
  notesOn: Array<{ pitch: number; velocity: number }> = []
  notesOff: number[] = []
  oneShots: Array<{ pitch: number; velocity: number; duration: number }> = []
  allOffs = 0
  sustains: boolean[] = []
  voices = 0

  prepare(_ctx: AudioContext, _dest: AudioNode, _config: LiveInstrumentConfig): void {
    this.prepares += 1
  }
  setConfig(_config: LiveInstrumentConfig): void {}
  setDestination(_dest: AudioNode): void {}
  setVolume(_value: number): void {}
  setSustain(down: boolean): void {
    this.sustains.push(down)
  }
  noteOn(pitch: number, velocity: number): void {
    this.notesOn.push({ pitch, velocity })
    this.voices += 1
  }
  noteOff(pitch: number): void {
    this.notesOff.push(pitch)
    this.voices = Math.max(0, this.voices - 1)
  }
  triggerOnce(pitch: number, velocity: number, durationSec = 0.08): void {
    this.oneShots.push({ pitch, velocity, duration: durationSec })
  }
  allNotesOff(): void {
    this.allOffs += 1
    this.voices = 0
  }
  getVoiceCount(): number {
    return this.voices
  }
  dispose(): void {}
}

class FakeSink implements RoutedPerformanceSink {
  ons: Array<{ source: string; pitch: number; velocity: number; pointerId?: string }> = []
  offs: Array<{ source: string; pitch: number; pointerId?: string }> = []
  oneShots: Array<{ source: string; pitch: number; velocity: number; durationSec: number }> = []
  sustains: boolean[] = []

  noteOn(event: { source: string; pitch: number; velocity: number; pointerId?: string }): void {
    this.ons.push(event)
  }
  noteOff(event: { source: string; pitch: number; pointerId?: string }): void {
    this.offs.push(event)
  }
  oneShot(event: { source: string; pitch: number; velocity: number; durationSec: number }): void {
    this.oneShots.push(event)
  }
  sustain(down: boolean): void {
    this.sustains.push(down)
  }
}

function makeRouter() {
  const runtime = new FakeRuntime()
  const router = new InputRouter({
    runtime,
    resolveTarget: (target) => ({
      config: { kind: 'synth', name: '三角波' },
      targetLabel: 'Lead',
      presetName: '三角波',
      presetKind: 'synth',
      preset: {
        id: target.kind === 'track' ? `track:${target.trackId}` : target.presetId,
        name: '三角波',
        kind: 'synth',
        trackId: target.kind === 'track' ? target.trackId : undefined,
        surface: 'keys',
        source: 'built-in:triangle',
        program: 83,
      },
      prepare: () => ({ ctx: {} as AudioContext, dest: {} as AudioNode }),
    }),
  })
  return { router, runtime }
}

describe('InputRouter routed event sink (B1)', () => {
  beforeEach(() => {
    useProjectStore.setState({
      project: createProject(),
      ui: { ...DEFAULT_UI },
      currentTrackId: null,
      past: [],
      future: [],
    })
  })

  it('emits mapped pitch/velocity and pointer ids for noteOn/noteOff/oneShot/sustain', () => {
    const { router, runtime } = makeRouter()
    const sink = new FakeSink()
    router.setEventSink(sink)
    router.setTarget({ kind: 'track', trackId: 't1' })
    expect(router.getSnapshot().preset).toMatchObject({
      id: 'track:t1',
      source: 'built-in:triangle',
      program: 83,
      trackId: 't1',
    })

    router.setOctave(1)
    router.setTranspose(2)
    router.setVelocityCurve(0.65)
    router.setSustain(true)
    router.noteOn('keyboard', 60, 100, { pointerId: 'kb:A' })
    router.setOctave(-1)
    router.noteOff('keyboard', 60, { pointerId: 'kb:A' })
    router.setSustain(false)
    router.triggerOneShot('touch', 38, 90, { transpose: false, durationSec: 0.12 })

    expect(runtime.notesOn[0]).toEqual({ pitch: 74, velocity: expect.any(Number) })
    expect(runtime.notesOff).toEqual([74])
    expect(sink.ons[0]).toEqual({
      source: 'keyboard',
      pitch: 74,
      velocity: runtime.notesOn[0]!.velocity,
      pointerId: 'kb:A',
    })
    expect(sink.offs[0]).toEqual({
      source: 'keyboard',
      pitch: 74,
      pointerId: 'kb:A',
    })
    expect(sink.sustains).toEqual([true, false])
    expect(sink.oneShots).toEqual([
      {
        source: 'touch',
        pitch: 38,
        velocity: applyVelocityCurve(90, 0.65),
        pointerId: undefined,
        durationSec: 0.12,
      },
    ])
  })

  it('resolves two pointers holding the same raw pitch by pointerId', () => {
    const { router, runtime } = makeRouter()
    const sink = new FakeSink()
    router.setEventSink(sink)
    router.setTarget({ kind: 'track', trackId: 't1' })
    router.noteOn('touch', 60, 100, { pointerId: '101' })
    router.setOctave(1)
    router.noteOn('touch', 60, 90, { pointerId: '102' })
    router.noteOff('touch', 60, { pointerId: '101' })
    expect(runtime.notesOff).toEqual([60])
    expect(sink.offs[0]!.pitch).toBe(60)
    expect(router.getSnapshot().activePitches).toEqual([60])
    router.noteOff('touch', 60, { pointerId: '102' })
    expect(runtime.notesOff).toEqual([60, 72])
    expect(sink.offs[1]!.pitch).toBe(72)
    expect(router.getSnapshot().activePitches).toEqual([])
  })

  it('flushes active notes and sustain to sink on allNotesOff and target switch', () => {
    const { router } = makeRouter()
    const sink = new FakeSink()
    router.setEventSink(sink)
    router.setTarget({ kind: 'track', trackId: 't1' })
    router.setSustain(true)
    router.noteOn('touch', 60, 100, { pointerId: 'p1' })
    router.noteOn('touch', 64, 100, { pointerId: 'p2' })
    router.allNotesOff()
    expect(sink.offs.map((e) => e.pitch).sort((a, b) => a - b)).toEqual([60, 64])
    expect(sink.sustains).toEqual([true, false])
    expect(router.getSnapshot().sustainDown).toBe(false)
    expect(router.getSnapshot().activePitches).toEqual([])

    router.setSustain(true)
    router.noteOn('touch', 67, 100, { pointerId: 'p3' })
    router.setTarget({ kind: 'preset', presetId: 'synth-sine' })
    expect(sink.offs.map((e) => e.pitch)).toContain(67)
    expect(sink.sustains.at(-1)).toBe(false)
  })

  it('default resolver provides complete preset snapshots without creating audio context', () => {
    const project = createProject()
    const midi = createTrack(28, 'midi', 'Lead')
    midi.instrument = { source: 'built-in:sawtooth', program: 82, name: '锯齿主音' }
    const drums = createTrack(29, 'midi', 'Drums')
    drums.drumKit = true
    project.tracks.push(midi, drums)
    useProjectStore.setState({ project, currentTrackId: null })

    const lead = resolveDefaultLiveTarget({ kind: 'track', trackId: midi.id })
    expect(lead.preset).toMatchObject({
      id: `track:${midi.id}`,
      name: '锯齿主音',
      kind: 'synth',
      trackId: midi.id,
      surface: 'keys',
      source: 'built-in:sawtooth',
      program: 82,
    })
    const drum = resolveDefaultLiveTarget({ kind: 'track', trackId: drums.id })
    expect(drum.preset).toMatchObject({
      id: `track:${drums.id}`,
      kind: 'drumKit',
      surface: 'pads',
      source: 'gm:drums',
    })
    const temp = resolveDefaultLiveTarget({ kind: 'preset', presetId: 'drums-gm' })
    expect(temp.preset).toMatchObject({
      id: 'drums-gm',
      kind: 'drumKit',
      surface: 'pads',
      source: 'gm:drums',
    })
    expect(temp.preset?.trackId).toBeUndefined()
  })
})
