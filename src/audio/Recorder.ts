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

export interface RecorderOptions {
  channelCount?: number
  onTick?: (elapsedSec: number) => void
  /** 实时输入峰值（约 25 次/秒，0..1），用于录音中增长波形预览 */
  onPeak?: (peak: number) => void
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
  private chunks: Float32Array[][] = []
  private sampleRate = 0
  private channelCount = 2
  private actualChannels = 0
  private startedAt = 0
  private pendingPeak = 0
  private lastPeakEmitAt = 0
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
      this.ctx = new AudioContext({ sampleRate: 48000 })
      this.ownsContext = true
    }
    this.sampleRate = this.ctx.sampleRate
    const blob = new Blob([RECORDER_WORKLET_SOURCE], { type: 'text/javascript' })
    const moduleUrl = URL.createObjectURL(blob)
    try {
      await this.ctx.audioWorklet.addModule(moduleUrl)
    } finally {
      URL.revokeObjectURL(moduleUrl)
    }
    this.source = this.ctx.createMediaStreamSource(this.stream)
    this.node = new AudioWorkletNode(this.ctx, 'recorder-processor')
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
        if (this.opts.onPeak) {
          let peak = 0
          for (const channel of channels) {
            for (let i = 0; i < channel.length; i++) {
              const v = channel[i]!
              const a = v < 0 ? -v : v
              if (a > peak) peak = a
            }
          }
          if (peak > this.pendingPeak) this.pendingPeak = peak
          const now = this.ctx?.currentTime ?? 0
          if (now - this.lastPeakEmitAt >= 0.04) {
            this.opts.onPeak(Math.min(1, this.pendingPeak))
            this.pendingPeak = 0
            this.lastPeakEmitAt = now
          }
        }
      }
    }
    this.source.connect(this.node)
    this.startedAt = this.ctx.currentTime
    this.pendingPeak = 0
    this.lastPeakEmitAt = this.startedAt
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
    if (!this.node || !this.ctx || !this.capturing) return null
    this.capturing = false
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer)
      this.tickTimer = null
    }
    this.source?.disconnect()
    this.node.port.onmessage = null

    const totalLength = this.chunks.reduce((acc, c) => acc + (c[0]?.length ?? 0), 0)
    const outChannels = Math.max(1, Math.min(2, this.actualChannels || this.channelCount))
    const buffer = this.ctx.createBuffer(outChannels, Math.max(1, totalLength), this.sampleRate)
    let offset = 0
    for (const c of this.chunks) {
      for (let ch = 0; ch < outChannels; ch++) {
        const data = c[ch]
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
        /* */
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
