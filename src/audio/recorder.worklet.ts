// AudioWorklet processor：把输入通道数据原样推到主线程。
// 主线程 Recorder 收集这些 chunks 然后拼成 AudioBuffer。

// @ts-nocheck — worklet 自身有独立类型（AudioWorkletGlobalScope），不开这一行
// 会让主 tsc 把 AudioWorkletProcessor / registerProcessor 当未声明符号。

class RecorderProcessor extends AudioWorkletProcessor {
  process(inputs: Float32Array[][]): boolean {
    const input = inputs[0]
    if (!input || input.length === 0) return true
    // 浅拷贝 + 传递（避免 worklet 复用同一 buffer）
    const channels: Float32Array[] = []
    for (let c = 0; c < input.length; c++) {
      channels.push(new Float32Array(input[c]!))
    }
    this.port.postMessage({ type: 'chunk', channels }, [channels[0]!.buffer, channels[1]?.buffer ?? new Float32Array(0).buffer])
    return true
  }
}

registerProcessor('recorder-processor', RecorderProcessor)
