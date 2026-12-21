// 主线程录音器。
// 按音频轨选择的输入设备（真实 audioinput deviceId，或 Windows WASAPI 系统回环虚拟设备）
// 用 getUserMedia / 系统回环 + AudioWorklet 把输入 PCM 累积成 AudioBuffer。
// 复用 AudioEngine 的 AudioContext，避免录音与播放两个时钟漂移。

import {
  buildAudioInputConstraints,
  isLoopbackInputDeviceId,
  normalizeInputDeviceId,
} from './audioInput'
import { RECORDER_WORKLET_SOURCE } from './recorderWorkletSource'
import { DEFAULT_SAMPLE_RATE } from './Clip'
import {
  createRecordingPreviewBlockGate,
  type RecordingPreviewBlockGate,
} from './recordingPreviewBlock'
import {
  normalizeAudioInputChannelMap,
  resolveRecordingChannelMap,
  type AudioInputChannelMap,
} from './audioHardwareOptions'

// 同一 AudioContext 只注册一次 recorder-processor，供多轨同时录音复用
const recorderWorkletLoads = new WeakMap<AudioContext, Promise<void>>()

export function ensureRecorderWorkletModule(ctx: AudioContext): Promise<void> {
  const existing = recorderWorkletLoads.get(ctx)
  if (existing) return existing
  const blob = new Blob([RECORDER_WORKLET_SOURCE], { type: 'text/javascript' })
  const moduleUrl = URL.createObjectURL(blob)
  const load = (async () => {
    try {
      await ctx.audioWorklet.addModule(moduleUrl)
    } catch (err) {
      recorderWorkletLoads.delete(ctx)
      throw err
    } finally {
      URL.revokeObjectURL(moduleUrl)
    }
  })()
  recorderWorkletLoads.set(ctx, load)
  return load
}

export interface RecorderOptions {
  channelCount?: number
  onTick?: (elapsedSec: number) => void
  /**
   * 每个录音预览块（默认 250ms）回调一次，用于刷新录音中波形与屏幕滚动。
   * 不再按 40ms/处理块高频刷新 UI（Audition 风格分块预览）。
   */
  onBlock?: (elapsedSec: number, peak: number) => void
  /** 输入监听：将输入源经独立监听增益送到 AudioContext.destination（默认关闭，防啸叫） */
  monitor?: boolean
  /** 监听增益（0..2，默认 0.8） */
  monitorLevel?: number
  /** R0-BK：录音输入声道映射（auto/swap/left-both/right-both），停录组装 AudioBuffer 时应用 */
  channelMap?: AudioInputChannelMap
  /** 复用主 AudioContext；不传则自建（兼容旧调用） */
  context?: AudioContext
  /**
   * 音频轨选择的输入设备：
   * - undefined / 'default'：系统默认输入设备（麦克风 / USB / Stereo Mix 等 audioinput）
   * - 真实 audioinput deviceId：指定设备
   * - LOOPBACK_INPUT_DEVICE_ID：Windows WASAPI 系统声音回环
   */
  deviceId?: string
}

async function openLoopbackStream(): Promise<MediaStream> {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.mediaDevices?.getDisplayMedia !== 'function'
  ) {
    throw new Error('无法打开 Windows 系统声音回环：当前环境不支持系统回环采集')
  }
  try {
    const displayStream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: true,
    })
    const audioTrack = displayStream.getAudioTracks()[0]
    if (!audioTrack) {
      displayStream.getTracks().forEach((track) => track.stop())
      throw new Error('系统回环流未包含音频轨（请检查 Electron Windows 回环授权）')
    }
    try {
      await audioTrack.applyConstraints({
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      })
    } catch {
      /* 某些回环设备不支持关闭处理，忽略 */
    }
    return displayStream
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    throw new Error(`无法打开 Windows 系统声音回环（WASAPI）：${detail}`)
  }
}

export class Recorder {
  private ctx: AudioContext | null = null
  private ownsContext = false
  private stream: MediaStream | null = null
  private node: AudioWorkletNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private monitorGain: GainNode | null = null
  private monitorLevel = 0.8
  private chunks: Float32Array[][] = []
  private sampleRate = 0
  private channelCount = 2
  private actualChannels = 0
  private startedAt = 0
  private blockGate: RecordingPreviewBlockGate | null = null
  private tickTimer: number | null = null
  private opts: RecorderOptions = {}
  private capturing = false

  isRecording(): boolean {
    return this.capturing
  }

  /** 当前这次 capture 开始时的 AudioContext 时间。 */
  get captureStartCtxTime(): number {
    return this.startedAt
  }

  /** 拿到输入流（按所选 deviceId 或 Windows 回环）、建好 worklet，但先不开始累积。 */
  async prepare(opts: RecorderOptions = {}): Promise<void> {
    if (this.node) return
    this.opts = opts
    const deviceId = normalizeInputDeviceId(opts.deviceId)
    const loopback = isLoopbackInputDeviceId(deviceId)
    this.channelCount = opts.channelCount ?? 2
    this.actualChannels = 0
    if (loopback) {
      this.stream = await openLoopbackStream()
    } else {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('无法打开输入设备：当前环境不支持音频输入采集')
      }
      const constraints = buildAudioInputConstraints(deviceId)
      constraints.channelCount = this.channelCount
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: constraints })
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err)
        const target = deviceId ? `设备（${deviceId.slice(0, 8)}…）` : '默认输入设备'
        throw new Error(`无法打开输入${target}：${detail}`)
      }
    }
    if (opts.context) {
      this.ctx = opts.context
      this.ownsContext = false
    } else {
      this.ctx = new AudioContext({ sampleRate: DEFAULT_SAMPLE_RATE })
      this.ownsContext = true
    }
    this.sampleRate = this.ctx.sampleRate
    await ensureRecorderWorkletModule(this.ctx)
    this.source = this.ctx.createMediaStreamSource(this.stream)
    this.node = new AudioWorkletNode(this.ctx, 'recorder-processor')
    this.monitorLevel = Math.max(
      0,
      Math.min(2, Number.isFinite(opts.monitorLevel) ? opts.monitorLevel! : 0.8),
    )
    if (opts.monitor) this.enableMonitor()
  }

  isMonitoring(): boolean {
    return this.monitorGain !== null
  }

  /** 开启/关闭输入监听（可在录音中切换；关闭时断开监听增益并清理节点）。 */
  setMonitoring(enabled: boolean): void {
    if (enabled) this.enableMonitor()
    else this.disableMonitor()
  }

  private enableMonitor(): void {
    if (!this.ctx || !this.source) return
    if (this.monitorGain) return
    const gain = this.ctx.createGain()
    gain.gain.value = this.monitorLevel
    this.source.connect(gain)
    gain.connect(this.ctx.destination)
    this.monitorGain = gain
  }

  private disableMonitor(): void {
    const gain = this.monitorGain
    if (!gain) return
    this.monitorGain = null
    try {
      this.source?.disconnect(gain)
    } catch {
      /* 监听节点可能已随输入源断开，清理阶段忽略重复断开 */
    }
    try {
      gain.disconnect()
    } catch {
      /* 监听增益可能已被上下文回收，清理阶段忽略重复断开 */
    }
  }

  /** 开始累积。必须在 prepare() 之后调用。 */
  startCapture(): void {
    if (!this.ctx || !this.node || !this.source || this.capturing) return
    this.node.port.onmessage = (e) => {
      const data = e.data as { type: string; channels: Float32Array[] }
      if (data.type === 'chunk' && this.capturing) {
        const channels = Array.isArray(data.channels) ? data.channels : []
        if (channels.length > 0 && this.actualChannels === 0) {
          this.actualChannels = channels.length
        }
        this.chunks.push(channels)
        if (this.blockGate && channels.length > 0) {
          const block = this.blockGate.push(channels)
          if (block) this.opts.onBlock?.(block.elapsedSec, block.peak)
        }
      }
    }
    this.source.connect(this.node)
    this.startedAt = this.ctx.currentTime
    this.blockGate = this.opts.onBlock
      ? createRecordingPreviewBlockGate(this.sampleRate)
      : null
    this.capturing = true
    if (this.opts.onTick) {
      this.tickTimer = window.setInterval(() => {
        if (this.opts.onTick) this.opts.onTick(this.elapsedSec())
      }, 100)
    }
  }

  /** 兼容旧调用：prepare + startCapture。 */
  async start(opts: RecorderOptions = {}): Promise<void> {
    await this.prepare(opts)
    this.startCapture()
  }

  elapsedSec(): number {
    if (!this.ctx || !this.capturing) return 0
    return this.ctx.currentTime - this.startedAt
  }

  /** 停止并组装 AudioBuffer（不关闭 ctx，方便下一次录音复用）。 */
  async stop(): Promise<AudioBuffer | null> {
    this.disableMonitor()
    if (!this.node || !this.ctx || !this.capturing) return null
    this.capturing = false
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer)
      this.tickTimer = null
    }
    this.source?.disconnect()
    this.node.port.onmessage = null
    this.blockGate = null

    const totalLength = this.chunks.reduce((acc, c) => acc + (c[0]?.length ?? 0), 0)
    const mapping = resolveRecordingChannelMap(
      normalizeAudioInputChannelMap(this.opts.channelMap),
      this.actualChannels || this.channelCount,
    )
    const outChannels = mapping.outputChannels
    const buffer = this.ctx.createBuffer(outChannels, Math.max(1, totalLength), this.sampleRate)
    let offset = 0
    for (const c of this.chunks) {
      for (let ch = 0; ch < outChannels; ch++) {
        const sourceIndex = mapping.sources[ch] ?? 0
        const data = c[sourceIndex]
        if (data && data.length > 0) {
          buffer.copyToChannel(data, ch, offset)
        }
      }
      offset += c[0]?.length ?? 0
    }
    this.chunks = []
    return buffer
  }

  /** 彻底释放（关闭 stream；只有自己创建的 ctx 才关闭）。 */
  async dispose(): Promise<void> {
    await this.stop()
    this.source = null
    if (this.node) {
      try {
        this.node.disconnect()
        this.node.port.close()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      this.node = null
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop())
      this.stream = null
    }
    if (this.ownsContext && this.ctx) {
      await this.ctx.close()
    }
    this.ctx = null
  }
}
