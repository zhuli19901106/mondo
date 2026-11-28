// 主线程录音器。
// 用 getUserMedia + AudioWorklet，把麦克风 PCM 累积成 AudioBuffer。
// M1：优先复用 AudioEngine 的 AudioContext，避免录音与播放两个时钟漂移。

export interface RecorderOptions {
  channelCount?: number
  onTick?: (elapsedSec: number) => void
  /** 复用主 AudioContext；不传则自建（兼容旧调用） */
  context?: AudioContext
}

export class Recorder {
  private ctx: AudioContext | null = null
  private ownsContext = false
  private stream: MediaStream | null = null
  private node: AudioWorkletNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private chunks: Float32Array[][] = []
  private sampleRate = 0
  private channelCount = 1
  private startedAt = 0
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

  /** 拿到麦克风、建好 worklet，但先不开始累积。 */
  async prepare(opts: RecorderOptions = {}): Promise<void> {
    if (this.node) return
    this.opts = opts
    this.channelCount = opts.channelCount ?? 1
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: this.channelCount, echoCancellation: false, noiseSuppression: false },
    })
    if (opts.context) {
      this.ctx = opts.context
      this.ownsContext = false
    } else {
      this.ctx = new AudioContext({ sampleRate: 48000 })
      this.ownsContext = true
    }
    this.sampleRate = this.ctx.sampleRate
    const rawUrl = new URL('./recorder.worklet.ts', import.meta.url).toString()
    let moduleUrl = rawUrl
    let objectUrl: string | null = null
    try {
      // 生产构建里 worklet 可能被内联成奇怪 MIME 的 data URL；
      // 统一转成 text/javascript 的 Blob，确保 addModule 能执行。
      const text = await fetch(rawUrl).then((r) => r.text())
      const blob = new Blob([text], { type: 'text/javascript' })
      objectUrl = URL.createObjectURL(blob)
      moduleUrl = objectUrl
    } catch {
      moduleUrl = rawUrl
    }
    try {
      await this.ctx.audioWorklet.addModule(moduleUrl)
    } finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
    this.source = this.ctx.createMediaStreamSource(this.stream)
    this.node = new AudioWorkletNode(this.ctx, 'recorder-processor')
    this.node.port.onmessage = (e) => {
      const data = e.data as { type: string; channels: Float32Array[] }
      if (data.type === 'chunk' && this.capturing) {
        this.chunks.push(data.channels)
      }
    }
  }

  /** 开始累积。必须在 prepare() 之后调用。 */
  startCapture(): void {
    if (!this.ctx || !this.node || !this.source || this.capturing) return
    this.node.port.onmessage = (e) => {
      const data = e.data as { type: string; channels: Float32Array[] }
      if (data.type === 'chunk' && this.capturing) {
        this.chunks.push(data.channels)
      }
    }
    this.source.connect(this.node)
    this.startedAt = this.ctx.currentTime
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
    const buffer = this.ctx.createBuffer(
      this.channelCount,
      Math.max(1, totalLength),
      this.sampleRate,
    )
    let offset = 0
    for (const c of this.chunks) {
      for (let ch = 0; ch < this.channelCount; ch++) {
        buffer.copyToChannel(c[ch] ?? new Float32Array(0), ch, offset)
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
