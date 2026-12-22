import { describe, expect, it } from 'vitest'
import { encodeWavFromBuffer, type WavSourceBuffer } from '../wavEncoder'

function source(channels: number[][], sampleRate = 48000): WavSourceBuffer {
  const arrays = channels.map((values) => Float32Array.from(values))
  return {
    numberOfChannels: arrays.length,
    sampleRate,
    length: arrays[0]?.length ?? 0,
    getChannelData: (channel: number) => arrays[channel]!,
  }
}

describe('R1-D wavEncoder 16/24-bit', () => {
  it('encodes default 16-bit PCM stereo WAV header and samples', () => {
    const wav = encodeWavFromBuffer(source([[0.5, -0.5]], 44100))
    const view = new DataView(wav)
    expect(String.fromCharCode(...new Uint8Array(wav, 0, 4))).toBe('RIFF')
    expect(view.getUint16(22, true)).toBe(1)
    expect(view.getUint32(24, true)).toBe(44100)
    expect(view.getUint16(34, true)).toBe(16)
    expect(view.getUint32(40, true)).toBe(4)
    expect(wav.byteLength).toBe(48)
    expect(view.getInt16(44, true)).toBe(Math.trunc(0.5 * 0x7fff))
    expect(view.getInt16(46, true)).toBe(Math.trunc(-0.5 * 0x8000))
  })

  it('encodes 24-bit PCM stereo data with packed 3-byte little-endian samples', () => {
    const wav = encodeWavFromBuffer(source([[0.5, -0.5], [1, -1]], 48000), { bitDepth: 24 })
    const view = new DataView(wav)
    expect(view.getUint16(32, true)).toBe(6)
    expect(view.getUint16(34, true)).toBe(24)
    const dataSize = view.getUint32(40, true)
    expect(dataSize).toBe(2 * 2 * 3)
    expect(wav.byteLength).toBe(44 + dataSize)
    const read24 = (offset: number): number => {
      let value = view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16)
      if (value & 0x800000) value -= 0x1000000
      return value
    }
    expect(read24(44)).toBe(Math.round(0.5 * 0x7fffff))
    expect(read24(47)).toBe(0x7fffff)
    expect(read24(50)).toBe(-0x400000)
    expect(read24(53)).toBe(-0x800000)
  })
})
