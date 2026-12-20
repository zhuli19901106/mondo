// 演奏台 B4-3 基础 MPE（MIDI Polyphonic Expression）支持（首切片，纯 TS）：
// Chromium/Web MIDI 只暴露原始通道消息，没有原生 MPE 配置；这里实现 Lower Zone（主通道 1 / 0-indexed 0，
// 成员通道 2–16 / 0-indexed 1..15）的纯函数识别与监控。成员通道音符可各自携带通道弯音；
// 通道触后首切片仅监控并计数（不改变音色音量），真实 MPE 硬件人工验收待后补。

export const MPE_LOWER_MASTER_CHANNEL = 0
export const MPE_LOWER_MEMBER_CHANNELS: number[] = Array.from(
  { length: 15 },
  (_, index) => index + 1,
)

export interface MpeSnapshot {
  enabled: boolean
  zone: 'off' | 'lower'
  /** 当前有活动音符的成员通道（0-indexed，排序） */
  activeMemberChannels: number[]
  /** 当前活动成员通道音符数（按 通道+音高 去重） */
  noteCount: number
  /** 最近收到成员通道事件的通道（0-indexed） */
  lastMemberChannel: number | null
  /** 最近成员通道弯音 -1..1 */
  lastPitchBend: number | null
  /** 最近成员通道触后 0..127 */
  lastPressure: number | null
  /** 启用后收到的成员通道事件总数 */
  eventCount: number
  noteOnCount: number
  noteOffCount: number
  pitchBendCount: number
  pressureCount: number
}

export function createMpeSnapshot(enabled = false): MpeSnapshot {
  return {
    enabled,
    zone: enabled ? 'lower' : 'off',
    activeMemberChannels: [],
    noteCount: 0,
    lastMemberChannel: null,
    lastPitchBend: null,
    lastPressure: null,
    eventCount: 0,
    noteOnCount: 0,
    noteOffCount: 0,
    pitchBendCount: 0,
    pressureCount: 0,
  }
}

export function isMpeLowerMasterChannel(channel: number): boolean {
  return Number.isInteger(channel) && channel === MPE_LOWER_MASTER_CHANNEL
}

export function isMpeLowerMemberChannel(channel: number): boolean {
  return (
    Number.isInteger(channel) &&
    channel >= 1 &&
    channel <= MPE_LOWER_MEMBER_CHANNELS[MPE_LOWER_MEMBER_CHANNELS.length - 1]!
  )
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

interface ActiveMemberNote {
  channel: number
  pitch: number
}

/** 监控 Lower Zone 成员通道的活动音符与表达值（不修改工程/路由，仅提供状态）。 */
export class MpeMonitor {
  private enabled = false
  private activeNotes = new Map<string, ActiveMemberNote>()
  private lastMemberChannel: number | null = null
  private lastPitchBend: number | null = null
  private lastPressure: number | null = null
  private eventCount = 0
  private noteOnCount = 0
  private noteOffCount = 0
  private pitchBendCount = 0
  private pressureCount = 0

  private clearState(): void {
    this.activeNotes.clear()
    this.lastMemberChannel = null
    this.lastPitchBend = null
    this.lastPressure = null
    this.eventCount = 0
    this.noteOnCount = 0
    this.noteOffCount = 0
    this.pitchBendCount = 0
    this.pressureCount = 0
  }

  isEnabled(): boolean {
    return this.enabled
  }

  setEnabled(enabled: boolean): void {
    this.enabled = Boolean(enabled)
    this.clearState()
  }

  reset(): void {
    this.enabled = false
    this.clearState()
  }

  clearNotes(): void {
    this.activeNotes.clear()
  }

  noteOn(channel: number, pitch: number): boolean {
    if (!this.enabled || !isMpeLowerMemberChannel(channel)) return false
    const key = `${Math.round(channel)}:${Math.round(pitch)}`
    this.activeNotes.set(key, { channel: Math.round(channel), pitch: Math.round(pitch) })
    this.lastMemberChannel = Math.round(channel)
    this.eventCount += 1
    this.noteOnCount += 1
    return true
  }

  noteOff(channel: number, pitch: number): boolean {
    if (!this.enabled || !isMpeLowerMemberChannel(channel)) return false
    const key = `${Math.round(channel)}:${Math.round(pitch)}`
    this.activeNotes.delete(key)
    this.lastMemberChannel = Math.round(channel)
    this.eventCount += 1
    this.noteOffCount += 1
    return true
  }

  pitchBend(channel: number, value: number): boolean {
    if (!this.enabled || !isMpeLowerMemberChannel(channel)) return false
    if (!Number.isFinite(value)) return true
    this.lastMemberChannel = Math.round(channel)
    this.lastPitchBend = clamp(value, -1, 1)
    this.eventCount += 1
    this.pitchBendCount += 1
    return true
  }

  pressure(channel: number, value: number): boolean {
    if (!this.enabled || !isMpeLowerMemberChannel(channel)) return false
    if (!Number.isFinite(value)) return true
    this.lastMemberChannel = Math.round(channel)
    this.lastPressure = clamp(value, 0, 127)
    this.eventCount += 1
    this.pressureCount += 1
    return true
  }

  getSnapshot(): MpeSnapshot {
    if (!this.enabled) return createMpeSnapshot(false)
    const channels = new Set<number>()
    for (const note of this.activeNotes.values()) channels.add(note.channel)
    return {
      enabled: true,
      zone: 'lower',
      activeMemberChannels: Array.from(channels).sort((a, b) => a - b),
      noteCount: this.activeNotes.size,
      lastMemberChannel: this.lastMemberChannel,
      lastPitchBend: this.lastPitchBend,
      lastPressure: this.lastPressure,
      eventCount: this.eventCount,
      noteOnCount: this.noteOnCount,
      noteOffCount: this.noteOffCount,
      pitchBendCount: this.pitchBendCount,
      pressureCount: this.pressureCount,
    }
  }
}
