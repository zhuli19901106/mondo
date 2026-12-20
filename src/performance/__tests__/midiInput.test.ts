import { describe, expect, it } from 'vitest'
import {
  LiveInstrumentRuntime,
  type LiveInstrumentConfig,
  type LiveRuntimeLike,
} from '../../audio/LiveInstrumentRuntime'
import { PERFORMANCE_PRESETS } from '../presets'
import { PerformanceTakeRecorder } from '../recorder'
import { convertTakeToMidiNotes } from '../take'
import { InputRouter } from '../inputRouter'
import { applyVelocityCurve } from '../inputMath'
import {
  MidiInputService,
  midiInputStatusText,
  parseMidiMessage,
  type MidiInputAccessLike,
  type MidiInputPortLike,
  type MidiPermissionLike,
} from '../midiInput'

class FakeRuntime implements LiveRuntimeLike {
  configs: LiveInstrumentConfig[] = []
  prepares = 0
  notesOn: Array<{ pitch: number; velocity: number }> = []
  notesOff: number[] = []
  noteChannels: Array<number | undefined> = []
  noteOffChannels: Array<number | undefined> = []
  channelBends: Array<{ channel: number; value: number }> = []
  clearChannelBendCalls = 0
  allOffs = 0
  sustains: boolean[] = []
  bends: number[] = []
  voices = 0

  prepare(_ctx: AudioContext, _dest: AudioNode, config: LiveInstrumentConfig): void {
    this.prepares += 1
    this.configs.push(config)
  }
  setConfig(config: LiveInstrumentConfig): void {
    this.configs.push(config)
  }
  setDestination(_dest: AudioNode): void {}
  setVolume(_value: number): void {}
  setSustain(down: boolean): void {
    this.sustains.push(down)
  }
  setPitchBend(value: number): void {
    this.bends.push(value)
  }
  setChannelPitchBend(channel: number, value: number): void {
    this.channelBends.push({ channel, value })
  }
  clearChannelPitchBends(): void {
    this.clearChannelBendCalls += 1
  }
  noteOn(pitch: number, velocity: number, _when?: number, channel?: number): void {
    this.notesOn.push({ pitch, velocity })
    this.noteChannels.push(channel)
    this.voices += 1
  }
  noteOff(pitch: number, _when?: number, channel?: number): void {
    this.notesOff.push(pitch)
    this.noteOffChannels.push(channel)
    this.voices = Math.max(0, this.voices - 1)
  }
  triggerOnce(): void {}
  allNotesOff(): void {
    this.allOffs += 1
    this.voices = 0
  }
  getVoiceCount(): number {
    return this.voices
  }
  dispose(): void {}
}

class FakePort implements MidiInputPortLike {
  id: string
  name: string
  manufacturer: string
  state: string | undefined = 'connected'
  onmidimessage: ((event: { data: ArrayLike<number> }) => void) | null = null
  closed = false

  constructor(id: string, name = id, manufacturer = 'FakeCo') {
    this.id = id
    this.name = name
    this.manufacturer = manufacturer
  }

  emit(data: number[]): void {
    this.onmidimessage?.({ data: new Uint8Array(data) })
  }

  close(): void {
    this.closed = true
  }
}

class FakeAccess {
  inputs: Map<string, FakePort>
  onstatechange: ((event: unknown) => void) | null = null

  constructor(ports: FakePort[] = []) {
    this.inputs = new Map(ports.map((p) => [p.id, p]))
  }
}

function setup(init?: {
  ports?: FakePort[]
  permission?: () => Promise<MidiPermissionLike>
  failAccess?: () => Error | null
  supported?: boolean
}) {
  const runtime = new FakeRuntime()
  const router = new InputRouter({
    runtime,
    resolveTarget: () => ({
      config: { kind: 'synth', name: '三角波' },
      targetLabel: 'Lead',
      presetName: '三角波',
      presetKind: 'synth',
      prepare: () => ({ ctx: {} as AudioContext, dest: {} as AudioNode }),
    }),
  })
  router.setTarget({ kind: 'track', trackId: 't1' })
  const access = new FakeAccess(init?.ports ?? [new FakePort('in-1', 'Keys', 'FakeCo')])
  const accessRequests: Array<{ sysex: false }> = []
  const service = new MidiInputService({
    router,
    supported: init?.supported,
    requestAccess: async (options) => {
      accessRequests.push(options)
      const failure = init?.failAccess?.()
      if (failure) throw failure
      return access as unknown as MidiInputAccessLike
    },
    getPermission:
      init?.permission ??
      (async () => ({ enabled: true, sysexAllowed: false })),
  })
  return { service, router, runtime, access, accessRequests }
}

describe('parseMidiMessage', () => {
  it('parses noteOn/noteOff including velocity-0 noteOff and channels', () => {
    expect(parseMidiMessage([0x90, 60, 100])).toEqual({
      kind: 'noteOn',
      channel: 0,
      pitch: 60,
      velocity: 100,
    })
    expect(parseMidiMessage([0x95, 64, 0])).toEqual({
      kind: 'noteOff',
      channel: 5,
      pitch: 64,
      velocity: 0,
    })
    expect(parseMidiMessage(new Uint8Array([0x82, 67, 45]))).toEqual({
      kind: 'noteOff',
      channel: 2,
      pitch: 67,
      velocity: 45,
    })
  })

  it('parses CC, pitch bend and channel aftertouch', () => {
    expect(parseMidiMessage([0xb0, 64, 127])).toEqual({
      kind: 'cc',
      channel: 0,
      controller: 64,
      value: 127,
    })
    expect(parseMidiMessage([0xb1, 1, 42])).toEqual({
      kind: 'cc',
      channel: 1,
      controller: 1,
      value: 42,
    })
    expect(parseMidiMessage([0xe0, 0, 0])).toEqual({
      kind: 'pitchBend',
      channel: 0,
      value: -1,
      raw14: 0,
    })
    expect(parseMidiMessage([0xe0, 0, 0x40])).toEqual({
      kind: 'pitchBend',
      channel: 0,
      value: 0,
      raw14: 8192,
    })
    expect(parseMidiMessage([0xe0, 0x7f, 0x7f])).toEqual({
      kind: 'pitchBend',
      channel: 0,
      value: 8191 / 8192,
      raw14: 16383,
    })
    expect(parseMidiMessage([0xd2, 80])).toEqual({
      kind: 'aftertouch',
      channel: 2,
      value: 80,
    })
  })

  it('safely ignores empty, short, running-status, system and unhandled messages', () => {
    expect(parseMidiMessage([])).toBeNull()
    expect(parseMidiMessage(null)).toBeNull()
    expect(parseMidiMessage([0x90, 60])).toMatchObject({
      kind: 'ignored',
      reason: 'short-message',
    })
    expect(parseMidiMessage([60, 100])).toMatchObject({
      kind: 'ignored',
      reason: 'running-status',
    })
    expect(parseMidiMessage([0xf8])).toMatchObject({
      kind: 'ignored',
      reason: 'system',
    })
    expect(parseMidiMessage([0xa0, 60, 50])).toMatchObject({
      kind: 'ignored',
      reason: 'unhandled-status',
    })
    expect(parseMidiMessage([0x90, 200, 100])).toMatchObject({
      kind: 'ignored',
      reason: 'invalid-data',
    })
  })
})

describe('MidiInputService', () => {
  it('requests non-SysEx access, exposes device list and handles no-device start', async () => {
    const { service, accessRequests } = setup({
      ports: [
        new FakePort('in-1', 'Keys', 'FakeCo'),
        new FakePort('in-2', 'Pads', 'OtherCo'),
      ],
    })
    await service.connect()
    let snap = service.getSnapshot()
    expect(accessRequests).toEqual([{ sysex: false }])
    expect(snap.phase).toBe('ready')
    expect(snap.permission).toBe('granted')
    expect(snap.sysexAllowed).toBe(false)
    expect(snap.error).toBeNull()
    expect(snap.devices.map((d) => d.id)).toEqual(['in-1', 'in-2'])
    expect(snap.devices[0]).toMatchObject({ name: 'Keys', manufacturer: 'FakeCo' })
    expect(snap.selectedInput).toBe('all')
    expect(snap.channelFilter).toBe('all')
    expect(midiInputStatusText(snap)).toContain('2 个输入')

    const empty = setup({ ports: [] })
    await empty.service.connect()
    snap = empty.service.getSnapshot()
    expect(snap.phase).toBe('ready')
    expect(snap.devices).toEqual([])
    expect(midiInputStatusText(snap)).toContain('未发现输入设备')
  })

  it('routes notes through InputRouter with octave/transpose/velocity curve and source midi', async () => {
    const port = new FakePort('in-1', 'Keys')
    const { service, router, runtime } = setup({ ports: [port] })
    await service.connect()
    router.setOctave(1)
    router.setTranspose(2)
    router.setVelocityCurve(0.65)

    port.emit([0x90, 60, 100])
    expect(runtime.notesOn).toHaveLength(1)
    expect(runtime.notesOn[0]!.pitch).toBe(74)
    expect(runtime.notesOn[0]!.velocity).toBe(applyVelocityCurve(100, 0.65))
    expect(router.getSnapshot().activePitches).toEqual([60])
    expect(service.getSnapshot().lastMessage).toContain('Note On C4')
    expect(service.getSnapshot().messageCount).toBe(1)

    // 抬起原音高；即便八度已改变，也释放按下时映射的音高
    router.setOctave(-1)
    port.emit([0x80, 60, 0])
    expect(runtime.notesOff).toEqual([74])
    expect(router.getSnapshot().activePitches).toEqual([])
    expect(service.getSnapshot().messageCount).toBe(2)
  })

  it('maps CC64 sustain, CC1 mod wheel, pitch bend and aftertouch without spurious notes', async () => {
    const port = new FakePort('in-1', 'Keys')
    const { service, router, runtime } = setup({ ports: [port] })
    await service.connect()
    // 先触发一次普通音符，让懒准备的音频上下文与运行时就绪
    port.emit([0x90, 60, 100])
    port.emit([0x80, 60, 0])
    const noteOnCount = runtime.notesOn.length
    const noteOffCount = runtime.notesOff.length

    port.emit([0xb0, 64, 127])
    expect(router.getSnapshot().sustainDown).toBe(true)
    expect(runtime.sustains).toEqual([true])
    expect(service.getSnapshot().sustainDown).toBe(true)
    port.emit([0xb0, 64, 0])
    expect(router.getSnapshot().sustainDown).toBe(false)
    expect(runtime.sustains).toEqual([true, false])
    expect(service.getSnapshot().sustainDown).toBe(false)

    port.emit([0xb0, 1, 64])
    expect(service.getSnapshot().modWheel).toBe(64)
    port.emit([0xe0, 0x7f, 0x7f])
    expect(service.getSnapshot().pitchBend).toBeCloseTo(8191 / 8192, 5)
    expect(runtime.bends.at(-1)).toBeCloseTo(8191 / 8192, 5)
    port.emit([0xd0, 77])
    expect(service.getSnapshot().lastAftertouch).toBe(77)
    expect(runtime.notesOn).toHaveLength(noteOnCount)
    expect(runtime.notesOff).toHaveLength(noteOffCount)

    // B4-2 白名单：CC7 音量 / CC10 声像转给自动化路由，不再计入 ignoredCount；其他 CC/多触后仍忽略
    const autoEvents: Array<{ source: string; parameter: string; value: number }> = []
    const autoIgnored: string[] = []
    router.setAutomationSink({
      automation: (event) => autoEvents.push(event),
      ignored: (reason) => autoIgnored.push(reason),
    })
    port.emit([0xb0, 7, 100])
    expect(service.getSnapshot().lastMessage).toContain('CC7 音量 100')
    port.emit([0xb0, 10, 64])
    expect(service.getSnapshot().lastMessage).toContain('CC10 声像 64')
    expect(autoEvents).toEqual([
      { source: 'midi', parameter: 'volume', value: 100 / 127 },
      { source: 'midi', parameter: 'pan', value: 0.5 },
    ])
    const before = service.getSnapshot().ignoredCount
    port.emit([0xb0, 74, 20])
    port.emit([0xa0, 60, 40])
    expect(service.getSnapshot().ignoredCount).toBe(before + 2)
    expect(autoIgnored).toEqual(['CC74'])
    router.setAutomationSink(null)
  })

  it('filters by selected input and channel and releases notes when filters change', async () => {
    const p1 = new FakePort('in-1', 'Keys')
    const p2 = new FakePort('in-2', 'Pads')
    const { service, runtime } = setup({ ports: [p1, p2] })
    await service.connect()

    service.setSelectedInput('in-1')
    p2.emit([0x90, 60, 100])
    expect(runtime.notesOn).toHaveLength(0)
    expect(service.getSnapshot().messageCount).toBe(0)
    p1.emit([0x90, 60, 100])
    expect(runtime.notesOn).toHaveLength(1)

    const offsBefore = runtime.allOffs
    service.setChannelFilter(0)
    expect(runtime.allOffs).toBeGreaterThan(offsBefore)
    const ignoredBefore = service.getSnapshot().ignoredCount
    p1.emit([0x91, 62, 100])
    expect(runtime.notesOn).toHaveLength(1)
    expect(service.getSnapshot().ignoredCount).toBe(ignoredBefore + 1)
    p1.emit([0x90, 64, 100])
    expect(runtime.notesOn.at(-1)!.pitch).toBe(64)

    const offsBeforeSelection = runtime.allOffs
    service.setSelectedInput('all')
    expect(runtime.allOffs).toBeGreaterThan(offsBeforeSelection)
    expect(service.getSnapshot().selectedInput).toBe('all')
  })

  it('updates devices and releases all notes on hotplug statechange', async () => {
    const p1 = new FakePort('in-1', 'Keys')
    const p2 = new FakePort('in-2', 'Launchkey')
    const { service, router, runtime, access } = setup({ ports: [p1] })
    await service.connect()
    service.setSelectedInput('in-1')
    p1.emit([0x90, 60, 100])
    expect(router.getSnapshot().activePitches).toEqual([60])
    const offsBefore = runtime.allOffs

    access.inputs.delete('in-1')
    access.inputs.set('in-2', p2)
    access.onstatechange?.({})
    expect(runtime.allOffs).toBeGreaterThan(offsBefore)
    expect(router.getSnapshot().activePitches).toEqual([])
    expect(service.getSnapshot().devices.map((d) => d.id)).toEqual(['in-2'])
    expect(service.getSnapshot().selectedInput).toBe('all')
    expect(p1.onmidimessage).toBeNull()

    p2.emit([0x90, 67, 90])
    expect(runtime.notesOn.at(-1)!.pitch).toBe(67)

    access.inputs.delete('in-2')
    access.onstatechange?.({})
    expect(service.getSnapshot().devices).toEqual([])
    expect(service.getSnapshot().lastMessage).toContain('断开')
  })

  it('honors the main permission preference and reacts to permission changes', async () => {
    let enabled = false
    const port = new FakePort('in-1', 'Keys')
    const { service, runtime, accessRequests } = setup({
      ports: [port],
      permission: async () => ({ enabled, sysexAllowed: false }),
    })
    await service.connect()
    expect(service.getSnapshot().phase).toBe('disabled')
    expect(service.getSnapshot().permission).toBe('disabled')
    expect(service.getSnapshot().error).toContain('首选项关闭')
    expect(accessRequests).toHaveLength(0)

    enabled = true
    service.handlePermissionChanged(true)
    await service.connect()
    expect(service.getSnapshot().phase).toBe('ready')
    expect(service.getSnapshot().devices).toHaveLength(1)
    port.emit([0x90, 60, 100])
    expect(runtime.notesOn).toHaveLength(1)

    const offsBefore = runtime.allOffs
    service.handlePermissionChanged(false)
    expect(runtime.allOffs).toBeGreaterThan(offsBefore)
    expect(service.getSnapshot().phase).toBe('disabled')
    expect(service.getSnapshot().devices).toEqual([])
    expect(port.onmidimessage).toBeNull()
  })

  it('reports denied permission, unsupported environment and disconnect cleanup', async () => {
    const denied = setup({
      failAccess: () => {
        const err = new Error('Permission denied by user')
        err.name = 'NotAllowedError'
        return err
      },
    })
    await denied.service.connect()
    expect(denied.service.getSnapshot().phase).toBe('error')
    expect(denied.service.getSnapshot().permission).toBe('denied')
    expect(denied.service.getSnapshot().error).toContain('拒绝')

    const unsupported = setup({ supported: false })
    await unsupported.service.connect()
    expect(unsupported.service.getSnapshot().phase).toBe('unsupported')
    expect(unsupported.service.getSnapshot().permission).toBe('unavailable')
    expect(unsupported.service.getSnapshot().error).toContain('不支持 Web MIDI')
    expect(unsupported.accessRequests).toHaveLength(0)

    const port = new FakePort('in-1', 'Keys')
    const { service, router, runtime } = setup({ ports: [port] })
    await service.connect()
    port.emit([0x90, 60, 100])
    const offsBefore = runtime.allOffs
    service.disconnect()
    expect(runtime.allOffs).toBeGreaterThan(offsBefore)
    expect(router.getSnapshot().activePitches).toEqual([])
    expect(service.getSnapshot().phase).toBe('idle')
    expect(service.getSnapshot().devices).toEqual([])
    expect(port.closed).toBe(true)
    expect(port.onmidimessage).toBeNull()
    // 断开后消息不再路由
    port.emit([0x90, 62, 100])
    expect(runtime.notesOn).toHaveLength(1)
  })

  it('records external MIDI notes and sustain into a Take converted to MidiNote', async () => {
    const port = new FakePort('in-1', 'Keys')
    const { service, router } = setup({ ports: [port] })
    let now = 0
    const recorder = new PerformanceTakeRecorder(() => now)
    router.setEventSink(recorder)
    await service.connect()
    recorder.start(
      {
        targetTrackId: '',
        preset: PERFORMANCE_PRESETS[0]!,
        tempo: 120,
        timeSig: '4/4',
        startTime: 0,
        id: 'take_midi',
      },
      0,
    )

    now = 0.1
    port.emit([0x90, 60, 90])
    now = 0.5
    port.emit([0x80, 60, 0])
    now = 0.6
    port.emit([0xb0, 64, 127])
    now = 0.7
    port.emit([0x90, 64, 80])
    now = 0.8
    port.emit([0x90, 64, 0])
    now = 1.0
    port.emit([0xb0, 64, 0])
    now = 1.1
    const take = recorder.stop()!
    expect(take.events.filter((e) => e.kind === 'noteOn').map((e) => e.source)).toEqual([
      'midi',
      'midi',
    ])
    const result = convertTakeToMidiNotes(take)
    expect(result.notes).toHaveLength(2)
    expect(result.notes[0]).toMatchObject({
      pitch: 60,
      velocity: 90,
      startSec: 0.1,
    })
    expect(result.notes[0]!.durationSec).toBeCloseTo(0.4, 5)
    expect(result.notes[1]).toMatchObject({ pitch: 64, velocity: 80 })
    expect(result.notes[1]!.startSec).toBeCloseTo(0.7, 5)
    expect(result.notes[1]!.durationSec).toBeCloseTo(0.3, 5)
    expect(result.stats.sustainExtended).toBe(1)
  })

  it('routes MIDI Clock/Start/Continue/Stop realtime messages to clock sink without ignored count', async () => {
    const port = new FakePort('in-1', 'Keys')
    const { service } = setup({ ports: [port] })
    const messages: string[] = []
    service.setClockSink((message) => messages.push(message))
    await service.connect()
    port.emit([0xf8])
    port.emit([0xf8])
    port.emit([0xfa])
    port.emit([0xfb])
    port.emit([0xfc])
    expect(messages).toEqual(['clock', 'clock', 'start', 'continue', 'stop'])
    const snap = service.getSnapshot()
    expect(snap.realtimeCount).toBe(5)
    expect(snap.messageCount).toBe(5)
    expect(snap.ignoredCount).toBe(0)
    expect(snap.lastMessage).toBe('MIDI Stop')
    service.setClockSink(null)
    port.emit([0xf8])
    expect(messages).toHaveLength(5)
    expect(service.getSnapshot().realtimeCount).toBe(6)
  })

  it('supports MPE lower zone member channels: independent notes, channel bend, pressure monitor', async () => {
    const port = new FakePort('in-1', 'Keys')
    const { service, runtime } = setup({ ports: [port] })
    await service.connect()
    expect(service.getSnapshot().mpe).toMatchObject({ enabled: false, zone: 'off' })
    service.setMpeEnabled(true)
    expect(service.getSnapshot().mpe).toMatchObject({ enabled: true, zone: 'lower' })

    // channel 2 (index 1) is an MPE member channel
    port.emit([0x91, 60, 100])
    expect(runtime.noteChannels.at(-1)).toBe(1)
    expect(service.getSnapshot().mpe).toMatchObject({
      noteCount: 1,
      activeMemberChannels: [1],
      lastMemberChannel: 1,
    })
    const globalBendCountBefore = runtime.bends.length
    port.emit([0xe1, 0x7f, 0x7f])
    expect(runtime.channelBends.at(-1)).toMatchObject({ channel: 1 })
    expect(runtime.channelBends.at(-1)!.value).toBeCloseTo(8191 / 8192, 5)
    expect(runtime.bends).toHaveLength(globalBendCountBefore)
    expect(service.getSnapshot().mpe.lastPitchBend).toBeCloseTo(8191 / 8192, 5)
    expect(service.getSnapshot().lastMessage).toContain('MPE 弯音')
    port.emit([0xd1, 80])
    expect(service.getSnapshot().mpe.lastPressure).toBe(80)
    expect(service.getSnapshot().lastMessage).toContain('MPE 压力')
    expect(runtime.notesOn).toHaveLength(1)
    port.emit([0x81, 60, 0])
    expect(runtime.noteOffChannels.at(-1)).toBe(1)
    expect(service.getSnapshot().mpe.noteCount).toBe(0)

    // channel 1 (index 0) is master: ordinary global bend path
    port.emit([0xe0, 0x7f, 0x7f])
    expect(runtime.bends.at(-1)).toBeCloseTo(8191 / 8192, 5)
    expect(service.getSnapshot().pitchBend).toBeCloseTo(8191 / 8192, 5)

    service.setMpeEnabled(false)
    expect(runtime.clearChannelBendCalls).toBeGreaterThanOrEqual(1)
    expect(service.getSnapshot().mpe).toMatchObject({ enabled: false, zone: 'off' })
  })

  it('forwards arbitrary mapped CC through InputRouter controller mappings with channel match', async () => {
    const port = new FakePort('in-1', 'Keys')
    const { service, router } = setup({ ports: [port] })
    const events: Array<{ parameter: string; value: number }> = []
    const ignored: string[] = []
    router.setAutomationSink({
      automation: (event) => events.push({ parameter: event.parameter, value: event.value }),
      ignored: (reason) => ignored.push(reason),
    })
    router.setControllerMappings([
      { id: 'volume', controller: 11, channel: 1, parameter: 'volume', enabled: true },
      { id: 'pan', controller: 10, channel: 'all', parameter: 'pan', enabled: true },
    ])
    await service.connect()
    port.emit([0xb0, 11, 100]) // channel 1 (index 0) does not match channel 2 mapping
    port.emit([0xb1, 11, 100]) // channel 2 (index 1) exact mapping -> volume
    port.emit([0xb0, 10, 64]) // all-channel pan mapping -> center
    expect(events).toEqual([
      { parameter: 'volume', value: 100 / 127 },
      { parameter: 'pan', value: 0.5 },
    ])
    expect(ignored).toEqual(['CC11'])
    expect(service.getSnapshot().ignoredCount).toBe(1)
    expect(service.getSnapshot().lastMessage).toContain('CC10 声像 64')
  })
})
