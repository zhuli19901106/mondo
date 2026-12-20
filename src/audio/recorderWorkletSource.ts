// AudioWorklet 处理器源码（以字符串内联，运行时经 Blob URL 注册，避免生产构建把 .ts worklet 内联成错误 MIME 的 data URL）。
export const RECORDER_WORKLET_SOURCE = `
class RecorderProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0]
    if (!input || input.length === 0) return true
    const channels = []
    for (let c = 0; c < input.length; c++) {
      channels.push(new Float32Array(input[c]))
    }
    const transfer = [channels[0].buffer]
    if (channels[1]) transfer.push(channels[1].buffer)
    this.port.postMessage({ type: 'chunk', channels }, transfer)
    return true
  }
}
registerProcessor('recorder-processor', RecorderProcessor)
`
