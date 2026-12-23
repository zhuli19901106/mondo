import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject, createTrack, type AudioClip } from '../../audio/Clip'

interface FakeParam {
  value: number
  calls: Array<{ method: string; value: number; time: number }>
  setValueAtTime: (value: number, time: number) => void
  linearRampToValueAtTime: (value: number, time: number) => void
  cancelScheduledValues: (time: number) => void
}

function makeParam(initial: number): FakeParam {
  const calls: FakeParam['calls'] = []
  const param: FakeParam = {
    value: initial,
    calls,
    setValueAtTime(value, time) {
      calls.push({ method: 'set', value, time })
    },
    linearRampToValueAtTime(value, time) {
      calls.push({ method: 'ramp', value, time })
    },
    cancelScheduledValues(time) {
      calls.push({ method: 'cancel', value: 0, time })
    },
  }
  return param
}

interface FakeSource {
  buffer: AudioBuffer | null
  playbackRate: FakeParam
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
  connect: ReturnType<typeof vi.fn>
}

function makeBuffer(duration = 4, sampleRate = 10): AudioBuffer {
  const length = Math.max(1, Math.round(duration * sampleRate))
  const data = new Float32Array(length)
  for (let i = 0; i < length; i += 1) data[i] = (i + 1) / length
  return {
    duration,
    sampleRate,
    length,
    numberOfChannels: 1,
    getChannelData: () => data,
  } as unknown as AudioBuffer
}

function makeContext() {
  const sources: FakeSource[] = []
  const gains: Array<{ gain: FakeParam; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = []
  const panners: Array<{ pan: FakeParam; connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> }> = []
  const ctx = {
    currentTime: 0,
    baseLatency: 0,
    state: 'running',
    destination: { connect: vi.fn(), disconnect: vi.fn() },
    resume: vi.fn(async () => undefined),
    createGain: vi.fn(() => {
      const node = {
        gain: makeParam(1),
        connect: vi.fn(),
        disconnect: vi.fn(),
      }
      gains.push(node)
      return node
    }),
    createStereoPanner: vi.fn(() => {
      const node = {
        pan: makeParam(0),
        connect: vi.fn(),
        disconnect: vi.fn(),
      }
      panners.push(node)
      return node
    }),
    createBufferSource: vi.fn(() => {
      const source: FakeSource = {
        buffer: null,
        playbackRate: makeParam(1),
        start: vi.fn(),
        stop: vi.fn(),
        disconnect: vi.fn(),
        connect: vi.fn(),
      }
      sources.push(source)
      return source
    }),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
      const data = new Float32Array(length)
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        getChannelData: () => data,
      }
    }),
  }
  return { ctx, sources, gains, panners }
}

const engineMock = vi.hoisted(() => ({
  ctx: null as unknown,
  buffers: new Map<string, AudioBuffer>(),
}))

vi.mock('../../audio/AudioEngine', () => ({
  getAudioEngine: () => ({
    ensureContext: () => engineMock.ctx,
    getBuffer: (key: string) => engineMock.buffers.get(key),
  }),
}))

vi.mock('../exportAudio', () => ({
  resolveEmbeddedAudioForProject: vi.fn(async () => ({})),
}))

import { PreviewAudioController } from '../previewAudio'

beforeEach(() => {
  engineMock.buffers.clear()
})

describe('R2-B PreviewAudio project audio clip scheduling', () => {
  it('schedules extracted AudioClips with speed/reverse/fade and track gain/pan/automation', async () => {
    const world = makeContext()
    engineMock.ctx = world.ctx
    const controller = new PreviewAudioController()
    controller.prime()
    const track = {
      ...createTrack(0, 'audio', 'Extracted'),
      gain: 0.5,
      pan: 0.25,
      automation: [
        {
          parameter: 'volume' as const,
          points: [
            { timeSec: 0, value: 0.5 },
            { timeSec: 2, value: 1 },
          ],
        },
      ],
    }
    const clip: AudioClip = {
      kind: 'audio',
      id: 'clip-audio',
      trackId: track.id,
      name: 'extracted.wav',
      filePath: 'm_audio',
      startTime: 0,
      duration: 2,
      offset: 0.5,
      gain: 1,
      playbackRate: 2,
      reverse: true,
      fadeIn: 0.1,
      fadeOut: 0.2,
      buffer: makeBuffer(4),
    }
    const project = createProject()
    project.tracks = [track]
    project.clips = [clip]

    expect(await controller.start(project, {}, 0)).toBe(true)
    expect(world.sources).toHaveLength(1)
    const source = world.sources[0]!
    expect(source.playbackRate.value).toBe(2)
    expect(source.buffer).not.toBe(clip.buffer)
    // 倒放 + 2x：源窗 [0.5,4.5] 钳制到 4s 缓冲 -> 消耗 3.5s 源 / 输出 1.75s；反向缓冲偏移 4 - 4 = 0
    expect(source.start).toHaveBeenCalledWith(0.02, 0, 3.5)
    expect(world.panners).toHaveLength(1)
    expect(world.panners[0]!.pan.value).toBeCloseTo(0.25, 6)
    const baseGainNode = world.gains.find((node) => node.gain.value === 0.5)!
    expect(baseGainNode).toBeDefined()
    expect(
      baseGainNode.gain.calls.some(
        (call) =>
          call.method === 'set' && Math.abs(call.value - 0.25) < 1e-6 && Math.abs(call.time - 0.02) < 1e-6,
      ),
    ).toBe(true)
    expect(
      baseGainNode.gain.calls.some(
        (call) =>
          call.method === 'ramp' && Math.abs(call.value - 0.5) < 1e-6 && Math.abs(call.time - 2.02) < 1e-6,
      ),
    ).toBe(true)

    world.ctx.currentTime = 0.52
    expect(controller.getTimelineTimeSec()).toBeCloseTo(0.5, 6)
    controller.setMuted(true)
    const output = world.gains[0]!
    expect(output.gain.calls[output.gain.calls.length - 1]).toMatchObject({ method: 'set', value: 0 })
    controller.stop()
    expect(source.stop).toHaveBeenCalled()
    const disconnected = [
      ...world.gains.filter((node) => node.disconnect.mock.calls.length > 0),
      ...world.panners.filter((node) => node.disconnect.mock.calls.length > 0),
    ]
    expect(disconnected.length).toBeGreaterThanOrEqual(2)
    expect(controller.getTimelineTimeSec()).toBeNull()
    controller.dispose()
    controller.dispose()
  })

  it('skips muted tracks and resolves buffers from AudioEngine when clip.buffer is absent', async () => {
    const world = makeContext()
    engineMock.ctx = world.ctx
    const controller = new PreviewAudioController()
    const track = { ...createTrack(0, 'audio', 'Muted'), muted: true }
    const project = createProject()
    project.tracks = [track]
    project.clips = [
      {
        kind: 'audio',
        id: 'clip-muted',
        trackId: track.id,
        name: 'muted.wav',
        filePath: 'm_muted',
        startTime: 0,
        duration: 1,
        offset: 0,
        gain: 1,
      },
    ]
    expect(await controller.start(project, {}, 0)).toBe(false)
    expect(world.sources).toHaveLength(0)

    const activeTrack = { ...createTrack(1, 'audio', 'Active') }
    engineMock.buffers.set('m_active', makeBuffer(2))
    const second = createProject()
    second.tracks = [activeTrack]
    second.clips = [
      {
        kind: 'audio',
        id: 'clip-active',
        trackId: activeTrack.id,
        name: 'active.wav',
        filePath: 'm_active',
        startTime: 0.5,
        duration: 1,
        offset: 0,
        gain: 0.8,
      },
    ]
    expect(await controller.start(second, {}, 0.25)).toBe(true)
    expect(world.sources).toHaveLength(1)
    const source = world.sources[0]!
    expect(source.playbackRate.value).toBe(1)
    const startArgs = source.start.mock.calls[0]!
    expect(startArgs[0]).toBeCloseTo(0.02 + (0.5 - 0.25), 6)
    expect(startArgs[1]).toBeCloseTo(0, 6)
    expect(startArgs[2]).toBeCloseTo(1, 6)
    controller.dispose()
  })
})
