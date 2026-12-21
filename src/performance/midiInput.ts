// Web MIDI 外接输入服务（B2）：
// - Electron 主进程权限开关（~/.mondo 设置）+ navigator.requestMIDIAccess({sysex:false})
// - 设备列表 / 全部输入或单设备选择 / 通道过滤 / onstatechange 热插拔
// - 消息解析 → InputRouter（source:'midi'）→ 复音/移调/八度/力度曲线/踏板/屏幕高亮/Take 录制
// - CC64 延音 / CC1 调制（显示）/ Pitch Bend（显示 + 实时弯音）/ Aftertouch（显示）
// - 断开/切设备/改通道/失焦/卸载/权限关闭时 allNotesOff 防悬空音

import { noteName } from '../audio/theory'
import { liveInputRouter, type InputRouter } from './inputRouter'
import {
  clampMidiPitchBend,
  parseMidiClockMessage,
  parseMidiMessage,
  type MidiClockMessage,
  type MidiMessageIgnoreReason,
  type MidiParsedMessage,
} from './midiMessages'
import {
  isMpeLowerMemberChannel,
  MpeMonitor,
  type MpeSnapshot,
} from './mpe'

export { clampMidiPitchBend, parseMidiClockMessage, parseMidiMessage }
export type {
  MidiClockMessage,
  MidiMessageIgnoreReason,
  MidiParsedMessage,
  MpeSnapshot,
}

export type MidiClockSink = (message: MidiClockMessage) => void

export type MidiChannelFilter = 'all' | number
export type MidiInputSelection = 'all' | string

export type MidiInputPhase =
  | 'idle'
  | 'connecting'
  | 'ready'
  | 'error'
  | 'disabled'
  | 'unsupported'

export type MidiPermissionState = 'unknown' | 'granted' | 'denied' | 'disabled' | 'unavailable'

export interface MidiInputDeviceInfo {
  id: string
  name: string
  manufacturer: string
  state: 'connected' | 'disconnected'
}

export interface MidiInputSnapshot {
  supported: boolean
  phase: MidiInputPhase
  permission: MidiPermissionState
  error: string | null
  devices: MidiInputDeviceInfo[]
  selectedInput: MidiInputSelection
  channelFilter: MidiChannelFilter
  sysexAllowed: false
  modWheel: number | null
  pitchBend: number | null
  lastAftertouch: number | null
  lastMessage: string | null
  messageCount: number
  ignoredCount: number
  /** B4-3：MIDI Clock/Start/Continue/Stop 实时消息计数（不再算 ignored） */
  realtimeCount: number
  /** B4-3：基础 MPE 下区开关/成员通道监控 */
  mpe: MpeSnapshot
  sustainDown: boolean
}

export interface MidiPermissionLike {
  enabled: boolean
  sysexAllowed?: boolean
}

export interface MidiInputPortLike {
  id: string
  name?: string | null
  manufacturer?: string | null
  state?: string
  addEventListener?: (
    type: 'midimessage',
    listener: (event: { data: ArrayLike<number> }) => void,
  ) => void
  removeEventListener?: (
    type: 'midimessage',
    listener: (event: { data: ArrayLike<number> }) => void,
  ) => void
  onmidimessage?: ((event: { data: ArrayLike<number> }) => void) | null
  close?: () => Promise<unknown> | void
  open?: () => Promise<unknown> | void
}

export interface MidiInputMapLike {
  forEach?: (callback: (port: MidiInputPortLike, id: string) => void) => void
  values?: () => IterableIterator<MidiInputPortLike>
  size?: number
}

export interface MidiInputAccessLike {
  inputs: MidiInputMapLike
  onstatechange?: ((event: unknown) => void) | null
  /** Web MIDI 会报告是否授予了 SysEx；本应用永远只接受 false */
  sysexEnabled?: boolean
}

export type MidiRouterLike = Pick<
  InputRouter,
  'noteOn' | 'noteOff' | 'setSustain' | 'allNotesOff'
> & {
  setPitchBend?: (value: number) => void
  setChannelPitchBend?: (channel: number, value: number) => void
  clearChannelExpression?: () => void
  setChannelPressure?: (value: number) => void
  handleControlChange?: (controller: number, value: number, channel?: number) => boolean
  notifyAutomationIgnored?: (reason: string) => void
}

export interface MidiInputServiceOptions {
  router?: MidiRouterLike
  requestAccess?: (options: { sysex: false }) => Promise<MidiInputAccessLike>
  getPermission?: () => Promise<MidiPermissionLike>
  supported?: boolean
}

function midiClockMessageLabel(message: MidiClockMessage): string {
  switch (message) {
    case 'start':
      return 'MIDI Start'
    case 'continue':
      return 'MIDI Continue'
    case 'stop':
      return 'MIDI Stop'
    default:
      return 'MIDI Clock'
  }
}

export const MIDI_PERMISSION_DISABLED_MESSAGE =
  'MIDI 输入已在首选项关闭（编辑 → 首选项 → MIDI 输入）。'
export const MIDI_UNSUPPORTED_MESSAGE =
  '当前环境不支持 Web MIDI（无法访问 navigator.requestMIDIAccess）；屏幕键盘/鼓垫与电脑键盘仍可使用。'

function hasWebMidiSupport(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof (navigator as Navigator & { requestMIDIAccess?: unknown }).requestMIDIAccess ===
      'function'
  )
}

function closeAccessPorts(access: MidiInputAccessLike): void {
  const inputs = access?.inputs
  if (!inputs) return
  try {
    const closeOne = (port: MidiInputPortLike) => {
      try {
        const result = port.close?.()
        if (result && typeof (result as Promise<unknown>).catch === 'function') {
          void (result as Promise<unknown>).catch((err) => {
            console.warn('[mondo] 关闭 MIDI 端口失败:', err)
          })
        }
      } catch {
        /* ignore */
      }
    }
    if (typeof inputs.forEach === 'function') {
      inputs.forEach((port) => closeOne(port))
    } else if (typeof inputs.values === 'function') {
      for (const port of inputs.values()) closeOne(port)
    }
  } catch {
    /* ignore */
  }
}

function defaultRequestAccess(_options: { sysex: false }): Promise<MidiInputAccessLike> {
  if (!hasWebMidiSupport()) {
    return Promise.reject(new Error('Web MIDI not supported'))
  }
  const nav = navigator as Navigator & {
    requestMIDIAccess: (opts: { sysex: boolean }) => Promise<unknown>
  }
  return nav.requestMIDIAccess({ sysex: false }).then((raw) => {
    const access = raw as MidiInputAccessLike
    if (access.sysexEnabled === true) {
      closeAccessPorts(access)
      throw new Error('检测到 SysEx 访问授权；Mondo 只接受 requestMIDIAccess({sysex:false})。')
    }
    return access
  })
}

function defaultGetPermission(): Promise<MidiPermissionLike> {
  if (typeof window !== 'undefined') {
    const bridge = (window as Window & {
      mondo?: { getMidiPermission?: () => Promise<MidiPermissionLike> }
    }).mondo
    if (bridge?.getMidiPermission) {
      return bridge.getMidiPermission().catch(() => ({ enabled: true, sysexAllowed: false }))
    }
  }
  return Promise.resolve({ enabled: true, sysexAllowed: false })
}

function defaultSupported(): boolean {
  return hasWebMidiSupport()
}

function clampChannelFilter(filter: MidiChannelFilter): MidiChannelFilter {
  if (filter === 'all') return 'all'
  if (Number.isInteger(filter) && filter >= 0 && filter <= 15) return filter
  return 'all'
}

function statusLabelForDevice(device: MidiInputDeviceInfo): string {
  return device.manufacturer ? `${device.name} · ${device.manufacturer}` : device.name
}

export function midiInputStatusText(snapshot: MidiInputSnapshot): string {
  switch (snapshot.phase) {
    case 'connecting':
      return '正在连接…'
    case 'ready':
      return snapshot.devices.length > 0
        ? `已连接 · ${snapshot.devices.length} 个输入`
        : '已连接 · 未发现输入设备'
    case 'disabled':
      return '已在首选项关闭'
    case 'unsupported':
      return '当前环境不支持 Web MIDI'
    case 'error':
      return snapshot.permission === 'denied' ? '权限被拒绝' : '连接失败'
    default:
      return '未连接'
  }
}

export class MidiInputService {
  private router: MidiRouterLike
  private requestAccess: (options: { sysex: false }) => Promise<MidiInputAccessLike>
  private getPermission: () => Promise<MidiPermissionLike>
  private supported: boolean
  private access: MidiInputAccessLike | null = null
  private boundPorts = new Map<
    string,
    {
      port: MidiInputPortLike
      handler: (event: { data: ArrayLike<number> }) => void
    }
  >()
  private listeners = new Set<() => void>()
  private token = 0
  private connectPromise: Promise<void> | null = null
  private snapshot: MidiInputSnapshot
  private clockSink: MidiClockSink | null = null
  private mpe = new MpeMonitor()
  private lastRealtimeEmitAt = 0

  constructor(options: MidiInputServiceOptions = {}) {
    this.router = options.router ?? liveInputRouter
    this.requestAccess = options.requestAccess ?? defaultRequestAccess
    this.getPermission = options.getPermission ?? defaultGetPermission
    this.supported = options.supported ?? (options.requestAccess ? true : defaultSupported())
    this.snapshot = {
      supported: this.supported,
      phase: this.supported ? 'idle' : 'unsupported',
      permission: this.supported ? 'unknown' : 'unavailable',
      error: null,
      devices: [],
      selectedInput: 'all',
      channelFilter: 'all',
      sysexAllowed: false,
      modWheel: null,
      pitchBend: null,
      lastAftertouch: null,
      lastMessage: null,
      messageCount: 0,
      ignoredCount: 0,
      realtimeCount: 0,
      mpe: this.mpe.getSnapshot(),
      sustainDown: false,
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot(): MidiInputSnapshot {
    return this.snapshot
  }

  private update(patch: Partial<MidiInputSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch, mpe: this.mpe.getSnapshot() }
    this.emit()
  }

  private emit(): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        listener()
      } catch {
        /* ignore */
      }
    }
  }

  /** B4-3：设置 MIDI Clock 实时消息出口（演奏台同步追踪器）；传 null 断开。 */
  setClockSink(sink: MidiClockSink | null): void {
    this.clockSink = sink
  }

  /** B4-3：开启/关闭 MPE Lower Zone 成员通道识别（主 ch1，成员 ch2–16）。 */
  setMpeEnabled(enabled: boolean): void {
    const next = Boolean(enabled)
    if (this.mpe.isEnabled() === next) return
    if (!next) {
      this.router.clearChannelExpression?.()
    }
    this.mpe.setEnabled(next)
    this.update({
      lastMessage: next ? 'MPE 下区已启用（主 ch1 / 成员 ch2–16）' : 'MPE 下区已关闭',
    })
  }

  private emitRealtimeSnapshot(force: boolean): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (!force && now - this.lastRealtimeEmitAt < 80) return
    this.lastRealtimeEmitAt = now
    this.emit()
  }

  private markDisabled(): void {
    this.mpe.reset()
    this.lastRealtimeEmitAt = 0
    this.update({
      phase: 'disabled',
      permission: 'disabled',
      error: MIDI_PERMISSION_DISABLED_MESSAGE,
      devices: [],
      selectedInput: 'all',
      modWheel: null,
      pitchBend: null,
      lastAftertouch: null,
      lastMessage: null,
      realtimeCount: 0,
      sustainDown: false,
    })
  }

  connect(): Promise<void> {
    if (this.connectPromise) return this.connectPromise
    const token = ++this.token
    const promise = this.doConnect(token).finally(() => {
      if (this.connectPromise === promise) this.connectPromise = null
    })
    this.connectPromise = promise
    return promise
  }

  private async doConnect(token: number): Promise<void> {
    if (!this.supported) {
      this.detachAccess(false)
      this.mpe.reset()
      this.update({
        phase: 'unsupported',
        permission: 'unavailable',
        error: MIDI_UNSUPPORTED_MESSAGE,
        devices: [],
        selectedInput: 'all',
        realtimeCount: 0,
        sustainDown: false,
        pitchBend: null,
      })
      return
    }
    this.update({ phase: 'connecting', error: null })
    let permission: MidiPermissionLike
    try {
      permission = await this.getPermission()
    } catch (err) {
      if (token !== this.token) return
      const message = err instanceof Error ? err.message : String(err)
      this.update({
        phase: 'error',
        permission: 'unknown',
        error: `无法读取 MIDI 权限设置：${message}`,
        devices: [],
        selectedInput: 'all',
      })
      return
    }
    if (token !== this.token) return
    if (permission.enabled === false) {
      this.detachAccess(true)
      this.markDisabled()
      return
    }

    if (this.access) this.detachAccess(true)
    this.mpe.reset()
    this.lastRealtimeEmitAt = 0
    this.update({
      phase: 'connecting',
      permission: 'unknown',
      error: null,
      devices: [],
      selectedInput: 'all',
      modWheel: null,
      pitchBend: null,
      lastAftertouch: null,
      lastMessage: null,
      messageCount: 0,
      ignoredCount: 0,
      realtimeCount: 0,
      sustainDown: false,
    })

    let access: MidiInputAccessLike
    try {
      access = await this.requestAccess({ sysex: false })
    } catch (err) {
      if (token !== this.token) return
      const name = err instanceof Error ? err.name : ''
      const message = err instanceof Error ? err.message : String(err)
      const denied =
        name === 'NotAllowedError' ||
        name === 'SecurityError' ||
        /denied|not allowed|permission/i.test(message)
      this.update({
        phase: 'error',
        permission: denied ? 'denied' : 'unknown',
        error: denied
          ? `无法访问 MIDI 设备：权限被拒绝。${message ? `（${message}）` : ''}`
          : `无法连接 MIDI 设备：${message || '未知错误'}`,
        devices: [],
        selectedInput: 'all',
      })
      return
    }
    if (token !== this.token) {
      // 连接期间已卸载或切换权限：关闭拿到的端口，避免泄漏
      closeAccessPorts(access)
      return
    }

    this.access = access
    try {
      access.onstatechange = () => {
        if (this.access === access) this.handleStateChange()
      }
    } catch {
      /* ignore */
    }
    this.bindPorts()
    const devices = this.listDevices()
    this.mpe.reset()
    this.update({
      phase: 'ready',
      permission: 'granted',
      error: null,
      devices,
      selectedInput: 'all',
      modWheel: null,
      pitchBend: null,
      lastAftertouch: null,
      lastMessage: null,
      messageCount: 0,
      ignoredCount: 0,
      realtimeCount: 0,
      sustainDown: false,
    })
  }

  disconnect(): void {
    this.token += 1
    this.connectPromise = null
    this.detachAccess(true)
    this.mpe.reset()
    this.lastRealtimeEmitAt = 0
    this.update({
      phase: this.supported ? 'idle' : 'unsupported',
      permission: this.supported ? 'unknown' : 'unavailable',
      error: null,
      devices: [],
      selectedInput: 'all',
      modWheel: null,
      pitchBend: null,
      lastAftertouch: null,
      lastMessage: null,
      messageCount: 0,
      ignoredCount: 0,
      realtimeCount: 0,
      sustainDown: false,
    })
  }

  /** 权限偏好变化（来自主进程广播或首选项）：关闭立即断开并释放全部音，重新开启自动连接。 */
  handlePermissionChanged(enabled: boolean): void {
    if (!enabled) {
      this.token += 1
      this.connectPromise = null
      this.detachAccess(true)
      this.markDisabled()
      return
    }
    if (this.supported && !this.access && this.snapshot.phase !== 'connecting') {
      void this.connect()
    }
  }

  async refreshPermission(): Promise<void> {
    let permission: MidiPermissionLike
    try {
      permission = await this.getPermission()
    } catch {
      return
    }
    this.handlePermissionChanged(permission.enabled !== false)
  }

  /** 失焦/关闭/外部清理：释放全部实时音符与弯音，并复位监控中的延音/弯音/MPE 状态。 */
  resetPerformanceState(): void {
    const hadMpe = this.snapshot.mpe.noteCount > 0
    this.releaseMidiPerformance()
    if (this.snapshot.sustainDown || this.snapshot.pitchBend !== null || hadMpe) {
      this.update({ sustainDown: false, pitchBend: null })
    }
  }

  setSelectedInput(selection: MidiInputSelection): void {
    if (selection !== 'all' && !this.snapshot.devices.some((d) => d.id === selection)) {
      return
    }
    if (selection === this.snapshot.selectedInput) return
    this.releaseMidiPerformance()
    this.update({
      selectedInput: selection,
      sustainDown: false,
      pitchBend: null,
      lastMessage:
        selection === 'all'
          ? '输入设备：全部输入'
          : `输入设备：${statusLabelForDevice(
              this.snapshot.devices.find((d) => d.id === selection)!,
            )}`,
    })
  }

  setChannelFilter(filter: MidiChannelFilter): void {
    const next = clampChannelFilter(filter)
    if (next === this.snapshot.channelFilter) return
    this.releaseMidiPerformance()
    this.update({
      channelFilter: next,
      sustainDown: false,
      pitchBend: null,
      lastMessage: next === 'all' ? '输入通道：全部' : `输入通道：${next + 1}`,
    })
  }

  private listDevices(): MidiInputDeviceInfo[] {
    const out: MidiInputDeviceInfo[] = []
    for (const { key, port } of this.collectPorts()) {
      if (port.state === 'disconnected') continue
      const name = (port.name ?? '').trim() || key
      out.push({
        id: key,
        name,
        manufacturer: (port.manufacturer ?? '').trim(),
        state: 'connected',
      })
    }
    return out
  }

  private collectPorts(): Array<{ key: string; port: MidiInputPortLike }> {
    const inputs = this.access?.inputs
    if (!inputs) return []
    const out: Array<{ key: string; port: MidiInputPortLike }> = []
    const seen = new Set<string>()
    const push = (id: string, port: MidiInputPortLike) => {
      const key = id || port.id
      if (!key || seen.has(key)) return
      seen.add(key)
      out.push({ key, port })
    }
    try {
      if (typeof inputs.forEach === 'function') {
        inputs.forEach((port, id) => push(id, port))
      } else if (typeof inputs.values === 'function') {
        for (const port of inputs.values()) push(port.id, port)
      }
    } catch {
      /* ignore malformed access */
    }
    return out
  }

  private bindPorts(): void {
    this.unbindPorts()
    for (const { key, port } of this.collectPorts()) {
      if (port.state === 'disconnected') continue
      const handler = (event: { data: ArrayLike<number> }) => {
        this.handleInputMessage(key, event?.data)
      }
      try {
        if (typeof port.addEventListener === 'function') {
          port.addEventListener('midimessage', handler)
        } else {
          port.onmidimessage = handler
        }
      } catch {
        continue
      }
      this.boundPorts.set(key, { port, handler })
    }
  }

  private unbindPorts(): void {
    for (const [key, { port, handler }] of Array.from(this.boundPorts.entries())) {
      try {
        if (typeof port.removeEventListener === 'function') {
          port.removeEventListener('midimessage', handler)
        } else if (port.onmidimessage === handler) {
          port.onmidimessage = null
        }
      } catch {
        /* ignore */
      }
      this.boundPorts.delete(key)
    }
  }

  private detachAccess(releaseNotes: boolean): void {
    const access = this.access
    const hadAccess = access !== null
    this.access = null
    if (access) {
      try {
        access.onstatechange = null
      } catch {
        /* ignore */
      }
    }
    this.unbindPorts()
    if (access) closeAccessPorts(access)
    if (releaseNotes && (hadAccess || this.snapshot.sustainDown || this.snapshot.pitchBend !== null)) {
      this.releaseMidiPerformance()
    }
  }

  private releaseMidiPerformance(): void {
    this.router.allNotesOff()
    this.router.setPitchBend?.(0)
    this.router.clearChannelExpression?.()
    this.mpe.clearNotes()
  }

  private handleStateChange(): void {
    if (!this.access) return
    const previousIds = this.snapshot.devices.map((d) => d.id).join('|')
    const previousSelected = this.snapshot.selectedInput
    this.unbindPorts()
    this.bindPorts()
    const devices = this.listDevices()
    const nextIds = devices.map((d) => d.id).join('|')
    const changed = previousIds !== nextIds
    this.releaseMidiPerformance()
    const ids = new Set(devices.map((d) => d.id))
    const selectedInput =
      previousSelected === 'all' || ids.has(previousSelected) ? previousSelected : 'all'
    this.update({
      devices,
      selectedInput,
      sustainDown: false,
      pitchBend: null,
      lastMessage: changed
        ? devices.length > 0
          ? `MIDI 输入设备变化（${devices.length} 个）`
          : 'MIDI 输入设备已断开'
        : 'MIDI 设备状态已更新',
    })
  }

  handleInputMessage(inputId: string, data: ArrayLike<number> | null | undefined): void {
    if (!this.access) return
    if (this.snapshot.selectedInput !== 'all' && inputId !== this.snapshot.selectedInput) {
      return
    }
    // B4-3：MIDI Clock / Start / Continue / Stop 实时消息单独路由（不受通道过滤影响、不计 ignored）
    const clockMessage = parseMidiClockMessage(data)
    if (clockMessage) {
      this.clockSink?.(clockMessage)
      this.snapshot = {
        ...this.snapshot,
        messageCount: this.snapshot.messageCount + 1,
        realtimeCount: this.snapshot.realtimeCount + 1,
        lastMessage: midiClockMessageLabel(clockMessage),
        mpe: this.mpe.getSnapshot(),
      }
      this.emitRealtimeSnapshot(clockMessage !== 'clock')
      return
    }
    const parsed = parseMidiMessage(data)
    if (!parsed) return
    const baseCount = this.snapshot.messageCount + 1

    if (parsed.kind === 'ignored') {
      this.update({
        messageCount: baseCount,
        ignoredCount: this.snapshot.ignoredCount + 1,
        lastMessage: `忽略消息（${parsed.reason}）`,
      })
      return
    }

    if (
      this.snapshot.channelFilter !== 'all' &&
      parsed.channel !== this.snapshot.channelFilter
    ) {
      this.update({
        messageCount: baseCount,
        ignoredCount: this.snapshot.ignoredCount + 1,
        lastMessage: `通道 ${parsed.channel + 1} 已过滤`,
      })
      return
    }

    const channelLabel = `ch${parsed.channel + 1}`
    const mpeMember = this.mpe.isEnabled() && isMpeLowerMemberChannel(parsed.channel)
    switch (parsed.kind) {
      case 'noteOn': {
        const pointerId = `midi:${inputId}:${parsed.channel}:${parsed.pitch}`
        if (mpeMember) this.mpe.noteOn(parsed.channel, parsed.pitch)
        this.router.noteOn('midi', parsed.pitch, parsed.velocity, {
          pointerId,
          ...(mpeMember ? { channel: parsed.channel } : {}),
        })
        this.update({
          messageCount: baseCount,
          lastMessage: `Note On ${noteName(parsed.pitch)} · ${parsed.velocity} · ${channelLabel}`,
        })
        return
      }
      case 'noteOff': {
        const pointerId = `midi:${inputId}:${parsed.channel}:${parsed.pitch}`
        if (mpeMember) this.mpe.noteOff(parsed.channel, parsed.pitch)
        this.router.noteOff('midi', parsed.pitch, {
          pointerId,
          ...(mpeMember ? { channel: parsed.channel } : {}),
        })
        this.update({
          messageCount: baseCount,
          lastMessage: `Note Off ${noteName(parsed.pitch)} · ${channelLabel}`,
        })
        return
      }
      case 'cc': {
        if (parsed.controller === 64) {
          const down = parsed.value >= 64
          this.router.setSustain(down)
          this.update({
            messageCount: baseCount,
            sustainDown: down,
            lastMessage: `CC64 延音 ${down ? '开' : '关'} · ${channelLabel}`,
          })
          return
        }
        // B4-3 控制器映射：所有 CC 都先交给 InputRouter（默认 CC7/CC10；可重映射到其他 CC）
        const mapped = this.router.handleControlChange
          ? this.router.handleControlChange(parsed.controller, parsed.value, parsed.channel)
          : false
        if (mapped) {
          const label =
            parsed.controller === 7
              ? `CC7 音量 ${parsed.value} · ${channelLabel}`
              : parsed.controller === 10
                ? `CC10 声像 ${parsed.value} · ${channelLabel}`
                : `CC${parsed.controller} 控制器 ${parsed.value} · ${channelLabel}`
          this.update({
            messageCount: baseCount,
            ...(parsed.controller === 1 ? { modWheel: parsed.value } : {}),
            lastMessage: label,
          })
          return
        }
        if (parsed.controller === 1) {
          if (!this.router.handleControlChange) this.router.notifyAutomationIgnored?.('CC1')
          this.update({
            messageCount: baseCount,
            modWheel: parsed.value,
            lastMessage: `CC1 调制 ${parsed.value} · ${channelLabel}`,
          })
          return
        }
        if (!this.router.handleControlChange) {
          this.router.notifyAutomationIgnored?.(`CC${parsed.controller}`)
        }
        this.update({
          messageCount: baseCount,
          ignoredCount: this.snapshot.ignoredCount + 1,
          lastMessage: `忽略 CC${parsed.controller} · ${parsed.value}`,
        })
        return
      }
      case 'pitchBend': {
        const value = clampMidiPitchBend(parsed.raw14)
        this.router.notifyAutomationIgnored?.('pitchBend')
        if (mpeMember) {
          this.router.setChannelPitchBend?.(parsed.channel, value)
          this.mpe.pitchBend(parsed.channel, value)
          this.update({
            messageCount: baseCount,
            lastMessage: `MPE 弯音 ${value >= 0 ? '+' : ''}${value.toFixed(2)} · ${channelLabel}`,
          })
          return
        }
        this.router.setPitchBend?.(value)
        this.update({
          messageCount: baseCount,
          pitchBend: value,
          lastMessage: `Pitch Bend ${value >= 0 ? '+' : ''}${value.toFixed(2)} · ${channelLabel}`,
        })
        return
      }
      case 'aftertouch': {
        this.router.notifyAutomationIgnored?.('aftertouch')
        this.router.setChannelPressure?.(parsed.value)
        if (mpeMember) {
          this.mpe.pressure(parsed.channel, parsed.value)
          this.update({
            messageCount: baseCount,
            lastMessage: `MPE 压力 ${parsed.value} · ${channelLabel}`,
          })
          return
        }
        this.update({
          messageCount: baseCount,
          lastAftertouch: parsed.value,
          lastMessage: `Aftertouch ${parsed.value} · ${channelLabel}`,
        })
        return
      }
    }
  }
}

/** 应用级单例（演奏台挂载时自动连接；卸载/失焦/权限关闭时断开并 allNotesOff）。 */
export const liveMidiInput = new MidiInputService({ router: liveInputRouter })
