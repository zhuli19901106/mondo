// Web MIDI 消息解析（B2，纯函数）：把短 MIDI 消息解析为统一结构，非法/未支持消息安全忽略。

export type MidiMessageIgnoreReason =
  | 'running-status'
  | 'system'
  | 'short-message'
  | 'invalid-data'
  | 'unhandled-status'

export type MidiParsedMessage =
  | { kind: 'noteOn'; channel: number; pitch: number; velocity: number }
  | { kind: 'noteOff'; channel: number; pitch: number; velocity: number }
  | { kind: 'cc'; channel: number; controller: number; value: number }
  | { kind: 'pitchBend'; channel: number; value: number; raw14: number }
  | { kind: 'aftertouch'; channel: number; value: number }
  | {
      kind: 'ignored'
      reason: MidiMessageIgnoreReason
      rawStatus: number
      length: number
    }

function readDataByte(value: number | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const rounded = Math.round(value)
  if (rounded < 0 || rounded > 127) return null
  return rounded
}

export function clampMidiPitchBend(raw14: number): number {
  if (!Number.isFinite(raw14)) return 0
  const normalized = (raw14 - 8192) / 8192
  return Math.max(-1, Math.min(1, normalized))
}

/** B4-3：MIDI 系统实时传输消息（24 PPQN Clock / Start / Continue / Stop）。 */
export type MidiClockMessage = 'clock' | 'start' | 'continue' | 'stop'

/**
 * 识别 MIDI Clock 实时单字节消息：0xF8 Clock、0xFA Start、0xFB Continue、0xFC Stop。
 * 其他系统消息（0xFE Active Sensing / 0xF2 Song Position 等）返回 null，由上层按既有 system/ignored 处理。
 */
export function parseMidiClockMessage(
  data: ArrayLike<number> | null | undefined,
): MidiClockMessage | null {
  if (!data || data.length === 0) return null
  const status = Math.round(Number(data[0]))
  if (!Number.isFinite(status)) return null
  switch (status) {
    case 0xf8:
      return 'clock'
    case 0xfa:
      return 'start'
    case 0xfb:
      return 'continue'
    case 0xfc:
      return 'stop'
    default:
      return null
  }
}

/**
 * 解析一条完整 MIDI 短消息：
 * - Note On（velocity=0 视为 Note Off）、Note Off
 * - CC（含 CC64 延音、CC1 调制；由上层映射）
 * - Pitch Bend（14-bit → -1..1，raw14 同时保留）
 * - Channel Aftertouch
 * - 其他/非法/不完整消息返回 `{ kind: 'ignored' }`（或空消息返回 null），不抛异常
 */
export function parseMidiMessage(data: ArrayLike<number> | null | undefined): MidiParsedMessage | null {
  if (!data || data.length === 0) return null
  const statusRaw = Number(data[0])
  if (!Number.isFinite(statusRaw)) {
    return { kind: 'ignored', reason: 'unhandled-status', rawStatus: -1, length: data.length }
  }
  const statusByte = Math.max(0, Math.min(255, Math.round(statusRaw)))
  if (statusByte < 0x80) {
    return {
      kind: 'ignored',
      reason: 'running-status',
      rawStatus: statusByte,
      length: data.length,
    }
  }
  if (statusByte >= 0xf0) {
    return { kind: 'ignored', reason: 'system', rawStatus: statusByte, length: data.length }
  }
  const family = statusByte & 0xf0
  const channel = statusByte & 0x0f
  const required = family === 0xc0 || family === 0xd0 ? 2 : 3
  if (data.length < required) {
    return {
      kind: 'ignored',
      reason: 'short-message',
      rawStatus: statusByte,
      length: data.length,
    }
  }

  const d1 = readDataByte(data[1])
  const d2 = required === 3 ? readDataByte(data[2]) : 0
  if (d1 === null || d2 === null) {
    return {
      kind: 'ignored',
      reason: 'invalid-data',
      rawStatus: statusByte,
      length: data.length,
    }
  }

  switch (family) {
    case 0x80:
      return { kind: 'noteOff', channel, pitch: d1, velocity: d2 }
    case 0x90:
      if (d2 === 0) return { kind: 'noteOff', channel, pitch: d1, velocity: 0 }
      return { kind: 'noteOn', channel, pitch: d1, velocity: d2 }
    case 0xb0:
      return { kind: 'cc', channel, controller: d1, value: d2 }
    case 0xe0: {
      const raw14 = d1 | (d2 << 7)
      return { kind: 'pitchBend', channel, value: clampMidiPitchBend(raw14), raw14 }
    }
    case 0xd0:
      return { kind: 'aftertouch', channel, value: d1 }
    default:
      // 0xA0 复音触后 / 0xC0 程序变更等：首版显式忽略
      return {
        kind: 'ignored',
        reason: 'unhandled-status',
        rawStatus: statusByte,
        length: data.length,
      }
  }
}
