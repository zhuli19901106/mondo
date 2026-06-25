// 纯函数 buffer 工具，给 store 的选区操作（slice / delete / paste）调用。
// 注意：所有函数都假设 sampleRate 相同——L4 不做重采样。

export interface ClipboardPayload {
  name: string
  numChannels: number
  sampleRate: number
  samples: Float32Array[]
}

function clampRange(start: number, end: number, total: number): [number, number] {
  const s = Math.max(0, Math.min(total, start))
  const e = Math.max(0, Math.min(total, end))
  return s < e ? [s, e] : [e, s]
}

// 把 buffer 的 [startSec, endSec] 区间切出来，返回新的 AudioBuffer。
export function sliceAudioBuffer(buffer: AudioBuffer, startSec: number, endSec: number): AudioBuffer {
  const ctx = bufferToContext(buffer)
  const [s, e] = clampRange(startSec, endSec, buffer.duration)
  const startSample = Math.floor(s * buffer.sampleRate)
  const endSample = Math.floor(e * buffer.sampleRate)
  const length = Math.max(0, endSample - startSample)
  const out = ctx.createBuffer(buffer.numberOfChannels, length || 1, buffer.sampleRate)
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c)
    const dst = out.getChannelData(c)
    for (let i = 0; i < length; i++) dst[i] = src[startSample + i] ?? 0
  }
  return out
}

// 删掉 [startSec, endSec]，前后拼接，返回新 AudioBuffer。
export function deleteRange(buffer: AudioBuffer, startSec: number, endSec: number): AudioBuffer {
  const ctx = bufferToContext(buffer)
  const [s, e] = clampRange(startSec, endSec, buffer.duration)
  const startSample = Math.floor(s * buffer.sampleRate)
  const endSample = Math.floor(e * buffer.sampleRate)
  const totalSamples = buffer.length
  const newLength = Math.max(0, totalSamples - (endSample - startSample))
  const out = ctx.createBuffer(buffer.numberOfChannels, newLength || 1, buffer.sampleRate)
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c)
    const dst = out.getChannelData(c)
    // 前半
    for (let i = 0; i < startSample; i++) dst[i] = src[i]!
    // 后半
    const tail = totalSamples - endSample
    for (let i = 0; i < tail; i++) dst[startSample + i] = src[endSample + i]!
  }
  return out
}

// 拷贝区间样本到 clipboard payload。
export function copyRange(buffer: AudioBuffer, startSec: number, endSec: number): ClipboardPayload {
  const [s, e] = clampRange(startSec, endSec, buffer.duration)
  const startSample = Math.floor(s * buffer.sampleRate)
  const endSample = Math.floor(e * buffer.sampleRate)
  const length = Math.max(0, endSample - startSample)
  const samples: Float32Array[] = []
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const src = buffer.getChannelData(c)
    const slice = new Float32Array(length)
    for (let i = 0; i < length; i++) slice[i] = src[startSample + i] ?? 0
    samples.push(slice)
  }
  return {
    name: 'clip',
    numChannels: buffer.numberOfChannels,
    sampleRate: buffer.sampleRate,
    samples,
  }
}

// 在 pasteAtSec 处把 samples 拼入；超出 buffer 范围时夹紧。
// 要求 sampleRate 相同；通道数取 samples.length。
export function pasteAtOffset(
  buffer: AudioBuffer,
  pasteAtSec: number,
  payload: ClipboardPayload,
): AudioBuffer {
  const ctx = bufferToContext(buffer)
  const channels = Math.max(buffer.numberOfChannels, payload.samples.length)
  const pasteAt = Math.max(0, Math.min(buffer.duration, pasteAtSec))
  const pasteSample = Math.floor(pasteAt * buffer.sampleRate)
  const srcLen = payload.samples[0]?.length ?? 0
  const newLength = Math.max(buffer.length, pasteSample + srcLen)
  const out = ctx.createBuffer(channels, newLength, buffer.sampleRate)
  for (let c = 0; c < channels; c++) {
    const dst = out.getChannelData(c)
    // 先把原 buffer 内容拷过去
    if (c < buffer.numberOfChannels) {
      const src = buffer.getChannelData(c)
      for (let i = 0; i < buffer.length; i++) dst[i] = src[i]!
    }
    // 再把 payload 的内容拼进去
    const src = payload.samples[Math.min(c, payload.samples.length - 1)]
    if (src) {
      for (let i = 0; i < srcLen; i++) {
        const idx = pasteSample + i
        if (idx < newLength) dst[idx] = (dst[idx] ?? 0) + (src[i] ?? 0)
      }
    }
  }
  return out
}

function bufferToContext(buffer: AudioBuffer): AudioContext {
  // 任意可用的 OfflineAudioContext / AudioContext 都行；优先复用 engine 的 ctx。
  // 这里做一个最小可用包装，避免 store 直接 import engine。
  return new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)()
}
