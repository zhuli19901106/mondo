// 把 AudioBuffer 编码为 WAV（16-bit 或 24-bit PCM）ArrayBuffer。
// 用在 project 持久化（saveProject）、bounce/导出、离线 Process。
//
// 与 L4 时代被删的版本不同：这里返回 ArrayBuffer（主进程 / 任何场合都能用），
// 而不是 Blob（仅渲染端可用）。

export interface WavSourceBuffer {
  numberOfChannels: number
  sampleRate: number
  length: number
  getChannelData(channel: number): Float32Array
}

export interface WavEncodeOptions {
  bitDepth?: 16 | 24
}

export function encodeWavFromBuffer(
  audioBuffer: WavSourceBuffer,
  options: WavEncodeOptions = {},
): ArrayBuffer {
  const numChannels = audioBuffer.numberOfChannels
  const sampleRate = audioBuffer.sampleRate
  const length = audioBuffer.length
  const bitDepth = options.bitDepth === 24 ? 24 : 16
  const bytesPerSample = bitDepth === 24 ? 3 : 2
  const blockAlign = numChannels * bytesPerSample
  const dataSize = length * blockAlign
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i))
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bitDepth, true)
  writeStr(36, 'data')
  view.setUint32(40, dataSize, true)
  const channels: Float32Array[] = []
  for (let c = 0; c < numChannels; c++) channels.push(audioBuffer.getChannelData(c))
  let offset = 44
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const s = Math.max(-1, Math.min(1, channels[c]![i]!))
      if (bitDepth === 24) {
        const q = Math.max(
          -0x800000,
          Math.min(0x7fffff, Math.round(s < 0 ? s * 0x800000 : s * 0x7fffff)),
        )
        view.setUint8(offset, q & 0xff)
        view.setUint8(offset + 1, (q >> 8) & 0xff)
        view.setUint8(offset + 2, (q >> 16) & 0xff)
        offset += 3
      } else {
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
        offset += 2
      }
    }
  }
  return buffer
}
