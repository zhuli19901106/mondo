// R0-AK / BUG-001 第一步：音频硬件设备清单与引擎诊断（纯函数，便于单测与首选项音频硬件页复用）。
import {
  buildAudioInputOptions,
  type AudioInputDeviceInfo,
  type AudioInputDeviceLike,
} from './audioInput'
import {
  audioInputChannelMapLabel,
  audioLatencyModeLabel,
  type AudioInputChannelMap,
  type AudioLatencyMode,
} from './audioHardwareOptions'

export interface HardwareDeviceLike extends AudioInputDeviceLike {
  kind: string
}

export interface HardwareOutputInfo {
  deviceId: string
  label: string
  groupId?: string
}

export interface AudioEngineDiagnostics {
  active: boolean
  state: string
  sampleRate: number | null
  baseLatencyMs: number | null
  outputLatencyMs: number | null
  outputChannels: number | null
  /** R0-BK：当前 AudioContext 使用的延迟模式（latencyHint） */
  latencyMode?: AudioLatencyMode
}

export interface AudioHardwareSnapshot {
  inputs: AudioInputDeviceInfo[]
  outputs: HardwareOutputInfo[]
  engine: AudioEngineDiagnostics
}

export function emptyAudioEngineDiagnostics(): AudioEngineDiagnostics {
  return {
    active: false,
    state: 'uninitialized',
    sampleRate: null,
    baseLatencyMs: null,
    outputLatencyMs: null,
    outputChannels: null,
    latencyMode: 'interactive',
  }
}

/** 输出设备列表：排除 default/communications 占位项（仅在无真实项时回退）；去重并给 fallback 名称。 */
export function buildOutputOptions(
  devices: HardwareDeviceLike[] | null | undefined,
): HardwareOutputInfo[] {
  const list = Array.isArray(devices) ? devices : []
  const outputs = list.filter(
    (device) =>
      !!device &&
      device.kind === 'audiooutput' &&
      typeof device.deviceId === 'string' &&
      device.deviceId.trim().length > 0,
  )
  const real = outputs.filter(
    (device) => device.deviceId !== 'default' && device.deviceId !== 'communications',
  )
  const source = real.length > 0 ? real : outputs
  const seen = new Set<string>()
  const options: HardwareOutputInfo[] = []
  let unnamed = 0
  for (const device of source) {
    const deviceId = device.deviceId!.trim()
    if (seen.has(deviceId)) continue
    seen.add(deviceId)
    const label = (device.label ?? '').trim() || `未命名输出设备 ${++unnamed}`
    options.push({ deviceId, label, groupId: device.groupId })
  }
  return options
}

export function buildHardwareSnapshot(
  devices: HardwareDeviceLike[] | null | undefined,
  engine: AudioEngineDiagnostics,
  opts?: { includeLoopback?: boolean },
): AudioHardwareSnapshot {
  return {
    inputs: buildAudioInputOptions(devices, opts),
    outputs: buildOutputOptions(devices),
    engine,
  }
}

export function filterDisabledInputs<T extends { deviceId: string }>(
  devices: T[],
  disabledIds: readonly string[],
): T[] {
  if (disabledIds.length === 0) return devices
  const disabled = new Set(disabledIds)
  return devices.filter((device) => !disabled.has(device.deviceId))
}

export function filterDisabledOutputs(
  outputs: HardwareOutputInfo[],
  disabledIds: readonly string[],
): HardwareOutputInfo[] {
  if (disabledIds.length === 0) return outputs
  const disabled = new Set(disabledIds)
  return outputs.filter((device) => !disabled.has(device.deviceId))
}

export type HardwareCheckStatus = 'ok' | 'warn' | 'error'

export interface HardwareCheckItem {
  id: string
  label: string
  status: HardwareCheckStatus
  detail: string
}

export interface HardwareSelfCheckInput {
  mediaDevicesSupported: boolean
  engine: AudioEngineDiagnostics
  inputIds: string[]
  outputIds: string[]
  outputDeviceId: string | null
  inputDeviceId: string | null
  disabledInputIds: string[]
  disabledOutputIds: string[]
  setSinkIdSupported: boolean
  latencyMode?: AudioLatencyMode
  inputChannelMap?: AudioInputChannelMap
}

/** R0-AN：音频硬件自检（纯函数，输出逐项 ok/warn/error 供首选项诊断卡展示）。 */
export function buildHardwareSelfCheck(input: HardwareSelfCheckInput): HardwareCheckItem[] {
  const items: HardwareCheckItem[] = []
  items.push({
    id: 'media-devices',
    label: '设备枚举',
    status: input.mediaDevicesSupported ? 'ok' : 'error',
    detail: input.mediaDevicesSupported
      ? 'navigator.mediaDevices 可用'
      : '当前环境不支持 mediaDevices.enumerateDevices',
  })
  items.push({
    id: 'input-devices',
    label: '输入设备',
    status: input.inputIds.length > 0 ? 'ok' : 'warn',
    detail: input.inputIds.length > 0 ? `发现 ${input.inputIds.length} 个输入设备` : '未发现输入设备',
  })
  items.push({
    id: 'output-devices',
    label: '输出设备',
    status: input.outputIds.length > 0 ? 'ok' : 'warn',
    detail:
      input.outputIds.length > 0 ? `发现 ${input.outputIds.length} 个输出设备` : '未发现输出设备',
  })
  if (!input.engine.active) {
    items.push({
      id: 'engine',
      label: '音频引擎',
      status: 'warn',
      detail: '未激活（播放/测试音后创建 AudioContext）',
    })
  } else {
    const rateOk = input.engine.sampleRate === 48000
    items.push({
      id: 'engine',
      label: '音频引擎',
      status: rateOk ? 'ok' : 'warn',
      detail: `${input.engine.state} · ${input.engine.sampleRate ?? '—'} Hz${
        rateOk ? '' : '（与工程默认 48000 Hz 不一致）'
      }`,
    })
  }
  items.push({
    id: 'latency',
    label: '延迟信息',
    status:
      input.engine.baseLatencyMs !== null || input.engine.outputLatencyMs !== null ? 'ok' : 'warn',
    detail: `基础 ${formatLatencyMs(input.engine.baseLatencyMs)} / 输出 ${formatLatencyMs(
      input.engine.outputLatencyMs,
    )}`,
  })
  items.push({
    id: 'output-routing',
    label: '输出路由',
    status: input.setSinkIdSupported ? 'ok' : 'warn',
    detail: input.setSinkIdSupported
      ? '支持 setSinkId 切换输出设备'
      : '不支持 setSinkId（仅系统默认输出）',
  })
  const outputDisabled = input.disabledOutputIds
  if (!input.outputDeviceId) {
    items.push({ id: 'saved-output', label: '已保存输出', status: 'ok', detail: '系统默认' })
  } else if (outputDisabled.includes(input.outputDeviceId)) {
    items.push({
      id: 'saved-output',
      label: '已保存输出',
      status: 'warn',
      detail: '已保存输出设备被禁用，实际使用系统默认',
    })
  } else if (input.outputIds.includes(input.outputDeviceId)) {
    items.push({ id: 'saved-output', label: '已保存输出', status: 'ok', detail: '已保存设备可用' })
  } else {
    items.push({
      id: 'saved-output',
      label: '已保存输出',
      status: 'warn',
      detail: '已保存设备当前不可用（回退系统默认）',
    })
  }
  if (!input.inputDeviceId) {
    items.push({ id: 'saved-input', label: '默认输入', status: 'ok', detail: '系统默认' })
  } else if (input.disabledInputIds.includes(input.inputDeviceId)) {
    items.push({
      id: 'saved-input',
      label: '默认输入',
      status: 'warn',
      detail: '默认输入设备被禁用（录音回退系统默认）',
    })
  } else if (input.inputIds.includes(input.inputDeviceId)) {
    items.push({ id: 'saved-input', label: '默认输入', status: 'ok', detail: '已保存设备可用' })
  } else {
    items.push({
      id: 'saved-input',
      label: '默认输入',
      status: 'warn',
      detail: '已保存设备当前不可用（录音回退系统默认）',
    })
  }
  const disabledCount = input.disabledInputIds.length + input.disabledOutputIds.length
  items.push({
    id: 'disabled-devices',
    label: '禁用设备',
    status: disabledCount === 0 ? 'ok' : 'warn',
    detail:
      disabledCount === 0
        ? '无禁用设备'
        : `已禁用输入 ${input.disabledInputIds.length} / 输出 ${input.disabledOutputIds.length}`,
  })
  items.push({
    id: 'clock',
    label: '时钟源',
    status: 'ok',
    detail: '系统 / Web Audio 主时钟（浏览器管理；不提供 MME/ASIO 或手动时钟）',
  })
  const requestedMode = input.latencyMode ?? input.engine.latencyMode ?? 'interactive'
  const activeMode = input.engine.latencyMode
  items.push({
    id: 'latency-mode',
    label: '延迟模式',
    status:
      activeMode && input.engine.active && activeMode !== requestedMode ? 'warn' : 'ok',
    detail: `${audioLatencyModeLabel(requestedMode)}${
      activeMode && input.engine.active && activeMode !== requestedMode
        ? `（当前引擎：${audioLatencyModeLabel(activeMode)}，停止播放后可切换）`
        : ''
    }`,
  })
  items.push({
    id: 'input-channel-map',
    label: '输入声道映射',
    status: 'ok',
    detail: audioInputChannelMapLabel(input.inputChannelMap ?? 'auto'),
  })
  return items
}

export function formatLatencyMs(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '—'
  return `${ms.toFixed(1)} ms`
}
