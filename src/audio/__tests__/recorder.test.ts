import { afterEach, describe, expect, it, vi } from 'vitest'
import { Recorder } from '../Recorder'

class FakeSourceNode {
  connected: unknown[] = []
  connect(dest: unknown): unknown {
    this.connected.push(dest)
    return dest
  }
  disconnect(dest?: unknown): void {
    if (dest === undefined) {
      this.connected = []
      return
    }
    this.connected = this.connected.filter((item) => item !== dest)
  }
}

class FakeGainNode {
  gain = { value: 0 }
  connected: unknown[] = []
  connect(dest: unknown): unknown {
    this.connected.push(dest)
    return dest
  }
  disconnect(dest?: unknown): void {
    if (dest === undefined) {
      this.connected = []
      return
    }
    this.connected = this.connected.filter((item) => item !== dest)
  }
}

class FakeWorkletNode {
  static instances: FakeWorkletNode[] = []
  port = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: vi.fn(),
    close: vi.fn(),
  }
  disconnected = false
  constructor(
    public ctx: unknown,
    public name: string,
  ) {
    FakeWorkletNode.instances.push(this)
  }
  disconnect(): void {
    this.disconnected = true
  }
}

function createFakeContext() {
  const sources: FakeSourceNode[] = []
  const gains: FakeGainNode[] = []
  const destination = { kind: 'destination' }
  const raw = {
    sampleRate: 48000,
    currentTime: 5,
    state: 'running',
    destination,
    audioWorklet: {
      addModule: vi.fn(async (_url: string) => {}),
    },
    createMediaStreamSource: vi.fn((_stream: MediaStream) => {
      const source = new FakeSourceNode()
      sources.push(source)
      return source
    }),
    createGain: vi.fn(() => {
      const gain = new FakeGainNode()
      gains.push(gain)
      return gain
    }),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length))
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        duration: length / sampleRate,
        copyToChannel: vi.fn(
          (source: Float32Array, channel: number, offset = 0) => {
            const target = data[channel]
            if (!target) return
            const start = Math.max(0, Math.min(length, Math.floor(offset)))
            target.set(source.subarray(0, Math.min(source.length, length - start)), start)
          },
        ),
        getChannelData: (channel: number) => data[channel]!,
      }
    }),
    close: vi.fn(async () => {}),
  }
  return { ctx: raw as unknown as AudioContext, raw, sources, gains, destination }
}

function fakeStream() {
  const stop = vi.fn()
  const track = { stop, kind: 'audio' }
  const stream = {
    getTracks: () => [track],
    getAudioTracks: () => [track],
  } as unknown as MediaStream
  return { stream, stop }
}

function stubBrowserEnvironment(getUserMedia: ReturnType<typeof vi.fn>): void {
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('AudioWorkletNode', FakeWorkletNode)
  vi.stubGlobal('window', {
    setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  FakeWorkletNode.instances = []
})

describe('Recorder multi-track and monitoring', () => {
  it('shares one worklet module per AudioContext and emits one 250ms block per recorder', async () => {
    const fake = createFakeContext()
    const streamA = fakeStream()
    const streamB = fakeStream()
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(streamA.stream)
      .mockResolvedValueOnce(streamB.stream)
    stubBrowserEnvironment(getUserMedia)

    const blocksA: Array<{ elapsed: number; peak: number }> = []
    const blocksB: Array<{ elapsed: number; peak: number }> = []
    const recorderA = new Recorder()
    const recorderB = new Recorder()
    await recorderA.prepare({
      context: fake.ctx,
      deviceId: 'mic-a',
      onBlock: (elapsed, peak) => blocksA.push({ elapsed, peak }),
    })
    await recorderB.prepare({
      context: fake.ctx,
      deviceId: 'mic-b',
      onBlock: (elapsed, peak) => blocksB.push({ elapsed, peak }),
    })
    expect(fake.raw.audioWorklet.addModule).toHaveBeenCalledTimes(1)
    expect(FakeWorkletNode.instances).toHaveLength(2)
    expect(FakeWorkletNode.instances[0]!.name).toBe('recorder-processor')
    expect(FakeWorkletNode.instances[1]!.name).toBe('recorder-processor')

    recorderA.startCapture()
    recorderB.startCapture()
    const nodeA = FakeWorkletNode.instances[0]!
    const nodeB = FakeWorkletNode.instances[1]!
    const chunk = {
      data: {
        type: 'chunk',
        channels: [
          new Float32Array(128).fill(0.5),
          new Float32Array(128).fill(-0.25),
        ],
      },
    }
    for (let i = 0; i < 93; i++) {
      nodeA.port.onmessage?.(chunk)
      nodeB.port.onmessage?.(chunk)
    }
    expect(blocksA).toHaveLength(0)
    expect(blocksB).toHaveLength(0)
    nodeA.port.onmessage?.(chunk)
    nodeB.port.onmessage?.(chunk)
    expect(blocksA).toHaveLength(1)
    expect(blocksB).toHaveLength(1)
    expect(blocksA[0]!.elapsed).toBeCloseTo((94 * 128) / 48000, 6)
    expect(blocksA[0]!.peak).toBeCloseTo(0.5, 5)
    expect(blocksB[0]!.peak).toBeCloseTo(0.5, 5)

    const bufferA = await recorderA.stop()
    const bufferB = await recorderB.stop()
    expect(bufferA?.numberOfChannels).toBe(2)
    expect(bufferA?.length).toBe(94 * 128)
    expect(bufferB?.length).toBe(94 * 128)
    await recorderA.dispose()
    await recorderB.dispose()
    expect(streamA.stop).toHaveBeenCalledTimes(1)
    expect(streamB.stop).toHaveBeenCalledTimes(1)
  })

  it('routes input monitoring through a dedicated gain and cleans it up on stop/dispose', async () => {
    const fake = createFakeContext()
    const input = fakeStream()
    stubBrowserEnvironment(vi.fn().mockResolvedValue(input.stream))
    const recorder = new Recorder()
    await recorder.prepare({
      context: fake.ctx,
      deviceId: 'mic-monitor',
      monitor: true,
      monitorLevel: 0.4,
    })
    expect(recorder.isMonitoring()).toBe(true)
    expect(fake.gains).toHaveLength(1)
    const monitorGain = fake.gains[0]!
    expect(monitorGain.gain.value).toBe(0.4)
    const source = fake.sources[0]!
    expect(source.connected).toContain(monitorGain)
    expect(monitorGain.connected).toContain(fake.destination)

    recorder.setMonitoring(false)
    expect(recorder.isMonitoring()).toBe(false)
    expect(source.connected).not.toContain(monitorGain)
    expect(monitorGain.connected).toHaveLength(0)

    recorder.setMonitoring(true)
    expect(recorder.isMonitoring()).toBe(true)
    expect(fake.gains).toHaveLength(2)
    const secondGain = fake.gains[1]!
    expect(secondGain.gain.value).toBe(0.4)

    recorder.startCapture()
    await recorder.stop()
    expect(recorder.isMonitoring()).toBe(false)
    expect(secondGain.connected).toHaveLength(0)
    await recorder.dispose()
    expect(input.stop).toHaveBeenCalledTimes(1)
  })

  it('applies input channel mapping when assembling recorded AudioBuffer', async () => {
    const fake = createFakeContext()
    const streams = [fakeStream(), fakeStream(), fakeStream()]
    const getUserMedia = vi
      .fn()
      .mockResolvedValueOnce(streams[0]!.stream)
      .mockResolvedValueOnce(streams[1]!.stream)
      .mockResolvedValueOnce(streams[2]!.stream)
    stubBrowserEnvironment(getUserMedia)

    // swap：立体声输入左右互换
    const swap = new Recorder()
    await swap.prepare({ context: fake.ctx, deviceId: 'mic-swap', channelMap: 'swap' })
    swap.startCapture()
    const swapNode = FakeWorkletNode.instances[0]!
    const stereoChunk = {
      data: {
        type: 'chunk',
        channels: [
          new Float32Array(128).fill(0.1),
          new Float32Array(128).fill(0.9),
        ],
      },
    }
    for (let i = 0; i < 2; i++) swapNode.port.onmessage?.(stereoChunk)
    const swapped = await swap.stop()
    expect(swapped?.numberOfChannels).toBe(2)
    expect(swapped?.length).toBe(256)
    expect(swapped?.getChannelData(0)[0]).toBeCloseTo(0.9, 5)
    expect(swapped?.getChannelData(1)[0]).toBeCloseTo(0.1, 5)
    await swap.dispose()

    // left-both：单声道设备复制到双声道
    const leftBoth = new Recorder()
    await leftBoth.prepare({ context: fake.ctx, deviceId: 'mic-left', channelMap: 'left-both' })
    leftBoth.startCapture()
    const leftNode = FakeWorkletNode.instances[1]!
    const monoChunk = {
      data: { type: 'chunk', channels: [new Float32Array(128).fill(0.3)] },
    }
    for (let i = 0; i < 2; i++) leftNode.port.onmessage?.(monoChunk)
    const doubled = await leftBoth.stop()
    expect(doubled?.numberOfChannels).toBe(2)
    expect(doubled?.getChannelData(0)[0]).toBeCloseTo(0.3, 5)
    expect(doubled?.getChannelData(1)[0]).toBeCloseTo(0.3, 5)
    await leftBoth.dispose()

    // right-both：立体声右声道复制到双声道
    const rightBoth = new Recorder()
    await rightBoth.prepare({ context: fake.ctx, deviceId: 'mic-right', channelMap: 'right-both' })
    rightBoth.startCapture()
    const rightNode = FakeWorkletNode.instances[2]!
    for (let i = 0; i < 2; i++) rightNode.port.onmessage?.(stereoChunk)
    const rightDoubled = await rightBoth.stop()
    expect(rightDoubled?.numberOfChannels).toBe(2)
    expect(rightDoubled?.getChannelData(0)[0]).toBeCloseTo(0.9, 5)
    expect(rightDoubled?.getChannelData(1)[0]).toBeCloseTo(0.9, 5)
    await rightBoth.dispose()
  })
})
