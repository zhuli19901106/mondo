// Standard MIDI File (SMF) type-1 读写器。
// 零依赖。覆盖范围：format 1 / 480 PPQ / note on/off / tempo / time signature。
//
// 数据流：
//   bytes <-> MidiFile { format, ppq, tracks: MidiTrack[] }
//   MidiTrack { name, events: MidiEvent[] }
//   MidiEvent = { tick, type: 'noteOn'|'noteOff'|'tempo', ... }
//
// 暴露的 parse / dump 是核心；包装器 toMidiNotes / fromMidiNotes 把事件转 MidiNote。

export interface MidiNoteEvent {
  kind: 'noteOn' | 'noteOff'
  channel: number
  pitch: number
  velocity: number
}

export interface MidiMetaEvent {
  kind: 'tempo' | 'timeSignature' | 'trackName' | 'endOfTrack'
  // tempo: microsecondsPerQuarter
  microsecondsPerQuarter?: number
  // time signature: 4/4
  numerator?: number
  denominator?: number
  // trackName
  name?: string
}

export type MidiEvent = (MidiNoteEvent | MidiMetaEvent) & { tick: number }

export interface MidiTrack {
  name: string
  events: MidiEvent[]
}

export interface MidiFile {
  format: number
  ppq: number
  tracks: MidiTrack[]
}

// ---------- utils ----------

function readU32BE(bytes: Uint8Array, off: number): number {
  return ((bytes[off]! << 24) | (bytes[off + 1]! << 16) | (bytes[off + 2]! << 8) | bytes[off + 3]!) >>> 0
}
function readU24BE(bytes: Uint8Array, off: number): number {
  return (bytes[off]! << 16) | (bytes[off + 1]! << 8) | bytes[off + 2]!
}
function readU16BE(bytes: Uint8Array, off: number): number {
  return (bytes[off]! << 8) | bytes[off + 1]!
}

function writeU32BE(view: DataView, off: number, value: number): void {
  view.setUint32(off, value >>> 0, false)
}
function writeU24BE(view: DataView, off: number, value: number): void {
  view.setUint8(off, (value >> 16) & 0xff)
  view.setUint8(off + 1, (value >> 8) & 0xff)
  view.setUint8(off + 2, value & 0xff)
}
function writeU16BE(view: DataView, off: number, value: number): void {
  view.setUint16(off, value & 0xffff, false)
}

// VLQ (variable-length quantity) 解码
function readVLQ(bytes: Uint8Array, off: number): { value: number; size: number } {
  let value = 0
  let size = 0
  for (;;) {
    const b = bytes[off + size]!
    size += 1
    value = (value << 7) | (b & 0x7f)
    if ((b & 0x80) === 0) break
    if (size > 4) throw new Error('VLQ too long')
  }
  return { value, size }
}

function writeVLQ(value: number): Uint8Array {
  if (value < 0) throw new Error('VLQ negative')
  const buf: number[] = []
  buf.push(value & 0x7f)
  value >>= 7
  while (value > 0) {
    buf.push((value & 0x7f) | 0x80)
    value >>= 7
  }
  buf.reverse()
  return new Uint8Array(buf)
}

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

// ---------- parser ----------

export function parseMidi(bytes: Uint8Array): MidiFile {
  // Header
  if (
    bytes[0] !== 0x4d || bytes[1] !== 0x54 || bytes[2] !== 0x68 || bytes[3] !== 0x64
  ) {
    throw new Error('Not a MIDI file (missing MThd)')
  }
  const headerLen = readU32BE(bytes, 4)
  if (headerLen !== 6) throw new Error(`Unexpected MThd length ${headerLen}`)
  const format = readU16BE(bytes, 8)
  const trackCount = readU16BE(bytes, 10)
  const ppq = readU16BE(bytes, 12)
  if ((ppq & 0x8000) !== 0) {
    throw new Error('SMPTE-timed MIDI not supported, use ppq')
  }

  // Tracks
  const tracks: MidiTrack[] = []
  let cursor = 14
  for (let t = 0; t < trackCount; t++) {
    if (
      bytes[cursor] !== 0x4d || bytes[cursor + 1] !== 0x54 ||
      bytes[cursor + 2] !== 0x72 || bytes[cursor + 3] !== 0x6b
    ) {
      throw new Error('Missing MTrk')
    }
    const trackLen = readU32BE(bytes, cursor + 4)
    const trackEnd = cursor + 8 + trackLen
    const { name, events } = parseTrack(bytes, cursor + 8, trackEnd)
    tracks.push({ name, events })
    cursor = trackEnd
  }

  return { format, ppq, tracks }
}

function parseTrack(
  bytes: Uint8Array,
  start: number,
  end: number,
): { name: string; events: MidiEvent[] } {
  const events: MidiEvent[] = []
  let pos = start
  let tick = 0
  let runningStatus = 0
  let trackName = `Track ${events.length + 1}`

  while (pos < end) {
    const vlq = readVLQ(bytes, pos)
    pos += vlq.size
    tick += vlq.value

    let status = bytes[pos]!
    if ((status & 0x80) === 0) {
      // running status
      status = runningStatus
    } else {
      pos += 1
      runningStatus = status
    }

    const highNibble = status & 0xf0
    if (status === 0xff) {
      // meta
      const metaType = bytes[pos]!
      pos += 1
      const len = readVLQ(bytes, pos)
      pos += len.size
      const payload = bytes.slice(pos, pos + len.value)
      pos += len.value

      if (metaType === 0x51 && len.value === 3) {
        const us = (payload[0]! << 16) | (payload[1]! << 8) | payload[2]!
        events.push({ tick, kind: 'tempo', microsecondsPerQuarter: us })
      } else if (metaType === 0x58 && len.value >= 2) {
        events.push({
          tick,
          kind: 'timeSignature',
          numerator: payload[0]!,
          denominator: Math.pow(2, payload[1]!),
        })
      } else if (metaType === 0x03) {
        trackName = new TextDecoder('utf-8').decode(payload)
        events.push({ tick, kind: 'trackName', name: trackName })
      } else if (metaType === 0x2f) {
        events.push({ tick, kind: 'endOfTrack' })
      }
    } else if (highNibble === 0x90 || highNibble === 0x80) {
      const pitch = bytes[pos]!
      const velocity = bytes[pos + 1]!
      pos += 2
      if (highNibble === 0x90 && velocity > 0) {
        events.push({ tick, kind: 'noteOn', channel: status & 0x0f, pitch, velocity })
      } else {
        events.push({ tick, kind: 'noteOff', channel: status & 0x0f, pitch, velocity })
      }
    } else if (highNibble === 0xa0 || highNibble === 0xb0 || highNibble === 0xe0) {
      pos += 2
    } else if (highNibble === 0xc0 || highNibble === 0xd0) {
      pos += 1
    } else {
      // 未知事件：尝试按 2 字节数据继续；0xf0 sysex 未实现
      pos += 2
    }
  }

  return { name: trackName, events }
}

// ---------- writer ----------

export function dumpMidi(file: MidiFile): Uint8Array {
  const out: number[] = []
  const enc = new TextEncoder()
  const push = (...bs: number[]) => out.push(...bs)
  const pushBytes = (bs: Uint8Array) => out.push(...bs)

  // MThd
  push(0x4d, 0x54, 0x68, 0x64)
  push(0, 0, 0, 6) // length=6
  push(0, 0)        // format 0
  push(0, file.tracks.length)  // track count
  push((file.ppq >> 8) & 0xff, file.ppq & 0xff) // division

  // MTrk
  for (const tr of file.tracks) {
    const trackBody: number[] = []
    const pushBody = (...bs: number[]) => trackBody.push(...bs)
    const pushBodyBytes = (bs: Uint8Array) => trackBody.push(...bs)
    // 按 tick 排序
    const sortedEvents = [...tr.events].sort((a, b) => a.tick - b.tick)
    let lastTick = 0
    for (const ev of sortedEvents) {
      const delta = ev.tick - lastTick
      lastTick = ev.tick
      pushBodyBytes(writeVLQ(delta))

      if (ev.kind === 'noteOn' || ev.kind === 'noteOff') {
        const statusByte = ev.kind === 'noteOn' ? 0x90 : 0x80
        pushBody((statusByte | (ev.channel & 0x0f)) & 0xff)
        pushBody(ev.pitch & 0x7f)
        pushBody(ev.velocity & 0x7f)
      } else if (ev.kind === 'tempo') {
        pushBody(0xff, 0x51, 0x03)
        const us = ev.microsecondsPerQuarter!
        pushBody((us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff)
      } else if (ev.kind === 'timeSignature') {
        pushBody(0xff, 0x58, 0x04)
        pushBody(ev.numerator! & 0xff)
        const denomPow = Math.round(Math.log2(ev.denominator!))
        pushBody(denomPow & 0xff)
        pushBody(24, 8) // metronome / 32nd notes per quarter
      } else if (ev.kind === 'trackName') {
        const nameBytes = enc.encode(ev.name ?? tr.name ?? '')
        pushBody(0xff, 0x03)
        pushBodyBytes(writeVLQ(nameBytes.length))
        pushBodyBytes(nameBytes)
      } else if (ev.kind === 'endOfTrack') {
        pushBody(0xff, 0x2f, 0x00)
      }
    }
    // 若没显式 endOfTrack，补一个
    if (!sortedEvents.some((e) => e.kind === 'endOfTrack')) {
      pushBodyBytes(writeVLQ(0))
      pushBody(0xff, 0x2f, 0x00)
    }

    // MTrk 头
    push(0x4d, 0x54, 0x72, 0x6b)
    const len = trackBody.length
    push((len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff)
    push(...trackBody)
  }

  return new Uint8Array(out)
}

// ---------- 包装 ----------

import type { MidiNote as AppMidiNote } from './Clip'

// 把 MidiTrack 中的 noteOn/noteOff 配对 → 我们的 MidiNote 列表。
// 配对策略：同 channel + pitch，按 tick 升序，第一个 noteOn 配对下一个 noteOff。
// tempo 来自第一个 track 的 tempo meta。
export function toMidiNotes(file: MidiFile): { notes: AppMidiNote[]; ppq: number; tempoUs: number } {
  // 默认 120 BPM = 500000 us/quarter
  let tempoUs = 500000
  for (const tr of file.tracks) {
    for (const ev of tr.events) {
      if (ev.kind === 'tempo' && ev.microsecondsPerQuarter) {
        tempoUs = ev.microsecondsPerQuarter
        break
      }
    }
    if (tempoUs !== 500000) break
  }
  const ppq = file.ppq
  const secondsPerTick = tempoUs / 1_000_000 / ppq

  const notes: AppMidiNote[] = []
  for (const tr of file.tracks) {
    const onStack: { tick: number; velocity: number; pitch: number; channel: number }[] = []
    for (const ev of tr.events) {
      if (ev.kind === 'noteOn' && ev.velocity > 0) {
        onStack.push({ tick: ev.tick, velocity: ev.velocity, pitch: ev.pitch, channel: ev.channel })
      } else if (ev.kind === 'noteOff' || (ev.kind === 'noteOn' && ev.velocity === 0)) {
        // 找最早的同 pitch
        const idx = onStack.findIndex((n) => n.pitch === ev.pitch)
        if (idx >= 0) {
          const on = onStack.splice(idx, 1)[0]!
          const startSec = on.tick * secondsPerTick
          const durationSec = Math.max(0.01, (ev.tick - on.tick) * secondsPerTick)
          notes.push({
            id: `n_${on.tick}_${on.pitch}_${notes.length}`,
            pitch: on.pitch,
            velocity: on.velocity,
            startSec,
            durationSec,
          })
        }
      }
    }
  }
  // 排序
  notes.sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)
  return { notes, ppq, tempoUs }
}

export function fromMidiNotes(
  notes: AppMidiNote[],
  ppq = 480,
  tempoUs = 500000, // 120 BPM
  trackName = 'mondo',
): MidiFile {
  const secondsPerTick = tempoUs / 1_000_000 / ppq
  const tickNotes = notes.map((n) => ({
    tick: Math.round(n.startSec / secondsPerTick),
    pitch: n.pitch,
    velocity: n.velocity,
    durationTicks: Math.max(1, Math.round(n.durationSec / secondsPerTick)),
  }))

  const events: MidiEvent[] = [
    { tick: 0, kind: 'tempo', microsecondsPerQuarter: tempoUs },
    { tick: 0, kind: 'trackName', name: trackName },
  ]
  for (const tn of tickNotes) {
    events.push({ tick: tn.tick, kind: 'noteOn', channel: 0, pitch: tn.pitch, velocity: tn.velocity })
    events.push({ tick: tn.tick + tn.durationTicks, kind: 'noteOff', channel: 0, pitch: tn.pitch, velocity: 0 })
  }
  const lastTick = Math.max(0, ...tickNotes.map((n) => n.tick + n.durationTicks))
  events.push({ tick: lastTick + 1, kind: 'endOfTrack' })
  events.sort((a, b) => a.tick - b.tick)
  return {
    format: 0,
    ppq,
    tracks: [{ name: trackName, events }],
  }
}
