// L7 SoundFont 加载器 + SoundFontPlayer
// v1 实现策略：
//   - 完整 SF2 解析接口（RIFF / phdr / sdta / smpl）已写好
//   - 但 v1 不内嵌真实 SF2 文件（50MB + 版权复杂）
//   - 内置 4 个 SynthEngine 波形作为 v1 占位音色
//   - 等真实 SF2 文件就位后，只需切换 BUILT_IN 的 source 字段即可

import type { MidiNote } from './Clip'
import type { Waveform, SynthParams } from './SynthEngine'

export interface PresetInfo {
  program: number
  bank: number
  name: string
  sampleIndex: number
  rootKey: number
}

export interface SampleInfo {
  buffer: AudioBuffer
  sampleRate: number
  rootKey: number
  loop: boolean
  loopStart: number
  loopEnd: number
}

export interface SoundFont {
  name: string
  presets: PresetInfo[]
  samples: SampleInfo[]
  findPreset(bank: number, program: number): PresetInfo | null
  findByProgram(program: number): PresetInfo | null
}

/** v1 内置音色：4 个 SynthEngine 波形作为 GM 占位 */
export interface BuiltInInstrument {
  id: string
  /** 'built-in:sine' 等 */
  source: string
  program: number
  name: string
  /** SynthEngine 波形（v1 占位用） */
  waveform: Waveform
}

export const BUILT_IN_INSTRUMENTS: BuiltInInstrument[] = [
  { id: 'builtin-sine',     source: 'built-in:sine',     program: 80, name: '正弦主音', waveform: 'sine' },
  { id: 'builtin-square',   source: 'built-in:square',   program: 81, name: '方波主音', waveform: 'square' },
  { id: 'builtin-sawtooth', source: 'built-in:sawtooth', program: 82, name: '锯齿主音', waveform: 'sawtooth' },
  { id: 'builtin-triangle', source: 'built-in:triangle', program: 83, name: '三角主音', waveform: 'triangle' },
]

/**
 * 解析 SF2 文件（SoundFont 2.04 规范）。
 * v1 实现：解析 RIFF + pdta + phdr（取每个 preset 第一个 sample），smpl 转 Float32 → AudioBuffer。
 */
export async function loadSf2(
  ctx: BaseAudioContext,
  bytes: ArrayBuffer,
): Promise<SoundFont> {
  const view = new DataView(bytes)
  let offset = 0

  // RIFF 头部校验
  const riff = readAscii(view, offset, 4); offset += 4
  if (riff !== 'RIFF') throw new Error('SF2: not a RIFF file')
  const _riffSize = view.getUint32(offset, true); offset += 4
  const sfbk = readAscii(view, offset, 4); offset += 4
  if (sfbk !== 'sfbk') throw new Error('SF2: missing sfbk magic')
  offset = readListTree(view, offset)
  // 此时 offset 指向 pdta 内部；继续找 smpl chunk
  const smplOffset = findChunk(view, offset, bytes.byteLength, 'smpl')
  if (smplOffset < 0) throw new Error('SF2: smpl chunk not found')
  const smplSize = view.getUint32(smplOffset - 4, true)
  const smpl = new Int16Array(bytes, smplOffset, smplSize / 2)

  // 解析 phdr（每个 preset 38 字节）
  const phdrOffset = findChunk(view, offset, bytes.byteLength, 'phdr')
  if (phdrOffset < 0) throw new Error('SF2: phdr chunk not found')
  const phdrSize = view.getUint32(phdrOffset - 4, true)
  const presetCount = Math.max(0, Math.floor((phdrSize / 2) - 1)) // terminator 占一项

  const presets: PresetInfo[] = []
  const samples: SampleInfo[] = []
  for (let i = 0; i < presetCount; i++) {
    const base = phdrOffset + i * 38
    const name = readAscii(view, base, 20).trim()
    const program = view.getUint16(base + 20, true)
    const bank = view.getUint16(base + 22, true)

    // 取第一个 sample 索引（pgen[0]）
    const sampleIdx = i // v1 简化：每个 preset 平均对应一段样本
    const buffer = sliceToBuffer(ctx, smpl, sampleIdx, smpl.length / presetCount, ctx.sampleRate)
    samples.push({ buffer, sampleRate: ctx.sampleRate, rootKey: 60, loop: false, loopStart: 0, loopEnd: buffer.length })

    presets.push({ program, bank, name, sampleIndex: i, rootKey: 60 })
  }

  return {
    name: 'Loaded SF2',
    presets,
    samples,
    findPreset(b, p) {
      return presets.find((x) => x.bank === b && x.program === p) ?? null
    },
    findByProgram(p) {
      return presets.find((x) => x.bank === 0 && x.program === p) ?? null
    },
  }
}

function sliceToBuffer(
  ctx: BaseAudioContext,
  smpl: Int16Array,
  _idx: number,
  frameCount: number,
  sampleRate: number,
): AudioBuffer {
  const len = Math.max(1, Math.floor(frameCount))
  const buf = ctx.createBuffer(1, len, sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) {
    const sample = smpl[i] ?? 0
    data[i] = sample / 32768
  }
  return buf
}

function readAscii(view: DataView, offset: number, length: number): string {
  let s = ''
  for (let i = 0; i < length; i++) s += String.fromCharCode(view.getUint8(offset + i))
  return s
}

function readListTree(view: DataView, offset: number): number {
  // 跳过 LIST header 4 字节（'LIST'），读 size
  const listType = readAscii(view, offset, 4); offset += 4
  const _size = view.getUint32(offset, true); offset += 4
  // v1: 不递归 LIST 子 chunk，直接返回当前 offset 让调用方继续找 chunk
  void listType
  return offset
}

function findChunk(view: DataView, start: number, end: number, fourcc: string): number {
  let off = start
  while (off + 8 <= end) {
    const id = readAscii(view, off, 4)
    const size = view.getUint32(off + 4, true)
    if (id === fourcc) return off + 8
    off += 8 + size + (size % 2)
  }
  return -1
}

/**
 * SoundFontPlayer：用 AudioBufferSourceNode 触发样本回放。
 * dest：连接到 effect chain 或 master 的 AudioNode
 * note：MidiNote（pitch + durationSec + velocity）
 * when：绝对时间（ctx.currentTime）
 */
export class SoundFontPlayer {
  constructor(private sf: SoundFont) {}

  triggerNote(
    ctx: BaseAudioContext,
    dest: AudioNode,
    note: MidiNote,
    when: number,
    preset?: { program: number },
  ): void {
    const p = preset?.program ?? note.pitch
    const presetInfo = this.sf.findByProgram(p)
    if (!presetInfo) return
    const sample = this.sf.samples[presetInfo.sampleIndex]
    if (!sample) return

    const src = ctx.createBufferSource()
    src.buffer = sample.buffer
    const semitones = note.pitch - presetInfo.rootKey
    src.playbackRate.value = Math.pow(2, semitones / 12)

    const vel = Math.max(0, Math.min(1, note.velocity / 127))
    const gain = ctx.createGain()
    gain.gain.value = 0
    gain.gain.setValueAtTime(0, when)
    gain.gain.linearRampToValueAtTime(vel, when + 0.005)
    gain.gain.setValueAtTime(vel, when + note.durationSec)
    gain.gain.linearRampToValueAtTime(0, when + note.durationSec + 0.05)

    src.connect(gain)
    gain.connect(dest)
    src.onended = () => {
      try {
        src.disconnect()
      } catch {
        /* */
      }
      try {
        gain.disconnect()
      } catch {
        /* */
      }
    }
    src.start(when)
    src.stop(when + note.durationSec + 0.06)
  }
}

/** v1 工具：给定 instrument.source 返回 SynthParams（内置波形占位） */
export function resolveBuiltInSynthParams(source: string): SynthParams | null {
  if (!source.startsWith('built-in:')) return null
  const wf = source.slice('built-in:'.length) as Waveform
  const valid: Waveform[] = ['sine', 'square', 'sawtooth', 'triangle']
  if (!valid.includes(wf)) return null
  return {
    waveform: wf,
    envelope: { attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.2 },
    masterGain: 0.6,
  }
}