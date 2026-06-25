// 主线程录音器。
// 用 getUserMedia + AudioWorklet，把麦克风 PCM 累积成 AudioBuffer。

export interface RecorderOptions {
  channelCount?: number
  onTick?: (elapsedSec: number) => void
}

export class Recorder {
  private ctx: AudioContext | null = null
  private stream: MediaStream | null = null
  private node: AudioWorkletNode | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private chunks: Float32Array[][] = []
  private sampleRate = 0
  private channelCount = 1
  private startedAt = 0
  private tickTimer: number | null = null
  private opts: RecorderOptions = {}

  isRecording(): boolean {
    return this.node !== null
  }

  async start(opts: RecorderOptions = {}): Promise<void> {
    if (this.node) return
    this.opts = opts
    this.channelCount = opts.channelCount ?? 1
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: this.channelCount, echoCancellation: false, noiseSuppression: false },
    })
    this.ctx = new AudioContext({ sampleRate: 48000 })
    this.sampleRate = this.ctx.sampleRate
    await this.ctx.audioWorklet.addModule(/* @vite-ignore */ new URL('./recorder.worklet.ts', import.meta.url).toString())
    this.source = this.ctx.createMediaStreamSource(this.stream)
    this.node = new AudioWorkletNode(this.ctx, 'recorder-processor')
    this.node.port.onmessage = (e) => {
      const data = e.data as { type: string; channels: Float32Array[] }
      if (data.type === 'chunk') {
        this.chunks.push(data.channels)
      }
    }
    this.source.connect(this.node)
    // 注意：worklet 不连到 destination，避免回授
    this.startedAt = this.ctx.currentTime
    if (opts.onTick) {
      this.tickTimer = window.setInterval(() => {
        if (opts.onTick) opts.onTick(this.elapsedSec())
      }, 100)
    }
  }

  elapsedSec(): number {
    if (!this.ctx) return 0
    return this.ctx.currentTime - this.startedAt
  }

  // 停止并组装 AudioBuffer（不关闭 ctx，方便下一次录音复用）
  async stop(): Promise<AudioBuffer | null> {
    if (!this.node || !this.ctx) return null
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer)
      this.tickTimer = null
    }
    this.source?.disconnect()
    this.node.disconnect()
    this.node.port.close()
    this.node = null
    this.source = null

    // 组装
    const totalLength = this.chunks.reduce((acc, c) => acc + c[0]!.length, 0)
    const buffer = this.ctx.createBuffer(this.channelCount, totalLength, this.sampleRate)
    let offset = 0
    for (const c of this.chunks) {
      for (let ch = 0; ch < this.channelCount; ch++) {
        buffer.copyToChannel(c[ch] ?? new Float32Array(0), ch, offset)
      }
      offset += c[0]!.length
    }
    this.chunks = []
    return buffer
  }

  // 彻底释放（关闭 stream 和 ctx）
  async dispose(): Promise<void> {
    await this.stop()
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop())
      this.stream = null
    }
    if (this.ctx) {
      await this.ctx.close()
      this.ctx = null
    }
  }
}
