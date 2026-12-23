// MP3 编码放在主进程：lamejs 的 CJS 入口在打包器里会丢全局符号，
// 直接把官方 lame.all.js 放进当前 Node 上下文执行最稳。

import { ipcMain } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import vm from 'node:vm'

interface LameApi {
  Mp3Encoder: new (channels: number, sampleRate: number, kbps: number) => {
    encodeBuffer(left: Int16Array, right?: Int16Array): Int8Array
    flush(): Int8Array
  }
}

let lame: LameApi | null = null

function resolveLameFile(): string {
  const resourcesPath = process.resourcesPath
  if (resourcesPath) {
    const packaged = join(resourcesPath, 'lamejs', 'lame.all.js')
    if (existsSync(packaged)) return packaged
  }
  const require = createRequire(__filename)
  return require.resolve('lamejs/lame.all.js')
}

function getLame(): LameApi {
  if (lame) return lame
  const file = resolveLameFile()
  vm.runInThisContext(readFileSync(file, 'utf8'), { filename: file })
  const api = (globalThis as { lamejs?: LameApi }).lamejs
  if (!api?.Mp3Encoder) throw new Error('无法加载 MP3 编码器')
  lame = api
  return api
}

interface Pcm16Wav {
  sampleRate: number
  channels: number
  left: Int16Array
  right: Int16Array | null
}

function parsePcm16Wav(buffer: Buffer): Pcm16Wav {
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('不是合法 WAV 文件')
  }
  let offset = 12
  let sampleRate = 0
  let channels = 0
  let bits = 0
  let format = 0
  let data: Buffer | null = null
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const start = offset + 8
    if (id === 'fmt ') {
      format = buffer.readUInt16LE(start)
      channels = buffer.readUInt16LE(start + 2)
      sampleRate = buffer.readUInt32LE(start + 4)
      bits = buffer.readUInt16LE(start + 14)
    } else if (id === 'data') {
      data = buffer.subarray(start, start + size)
      break
    }
    offset = start + size + (size % 2)
  }
  if (format !== 1 || bits !== 16 || !data || channels < 1 || channels > 2) {
    throw new Error('MP3 导出只支持 16-bit PCM WAV')
  }
  const frames = Math.floor(data.length / (channels * 2))
  const left = new Int16Array(frames)
  const right = channels === 2 ? new Int16Array(frames) : null
  for (let i = 0; i < frames; i++) {
    left[i] = data.readInt16LE(i * channels * 2)
    if (right) right[i] = data.readInt16LE(i * channels * 2 + 2)
  }
  return { sampleRate, channels, left, right }
}

export function encodeMp3FromWav(wav: Buffer, bitrate = 192): Buffer {
  const { sampleRate, channels, left, right } = parsePcm16Wav(wav)
  const encoder = new (getLame().Mp3Encoder)(channels, sampleRate, bitrate)
  const chunks: Buffer[] = []
  const block = 1152
  for (let i = 0; i < left.length; i += block) {
    const l = left.subarray(i, i + block)
    const encoded = right
      ? encoder.encodeBuffer(l, right.subarray(i, i + block))
      : encoder.encodeBuffer(l)
    if (encoded.length) chunks.push(Buffer.from(encoded))
  }
  const tail = encoder.flush()
  if (tail.length) chunks.push(Buffer.from(tail))
  return Buffer.concat(chunks)
}

export function registerMp3Ipc(): void {
  ipcMain.handle('audio:encodeMp3', async (_event, wav: ArrayBuffer, bitrate = 192) => {
    const mp3 = encodeMp3FromWav(Buffer.from(wav), bitrate)
    return mp3.buffer.slice(mp3.byteOffset, mp3.byteOffset + mp3.byteLength)
  })
}
