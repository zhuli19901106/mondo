// 音频轨输入设备（每轨独立选择）：
// - 枚举真实 audioinput 设备（Realtek / USB / Stereo Mix 等，保留真实 deviceId）
// - Windows Electron 额外提供一个 WASAPI 系统声音回环虚拟输入设备（同样以 deviceId 作为普通输入设备参与选择）
// - 不再使用全局“麦克风 / 系统内录”伪模式

export const LOOPBACK_INPUT_DEVICE_ID = 'windows-wasapi-loopback'
export const LOOPBACK_INPUT_LABEL = '系统声音回环 (Windows WASAPI)'

export interface AudioInputDeviceInfo {
  deviceId: string
  label: string
  groupId?: string
  isLoopback?: boolean
}

export interface AudioInputDeviceLike {
  kind: string
  label?: string | null
  deviceId?: string
  groupId?: string
}

export function isLoopbackInputDeviceId(deviceId: string | null | undefined): boolean {
  return deviceId === LOOPBACK_INPUT_DEVICE_ID
}

/** 空值 / 浏览器伪 'default' 视为跟随系统默认输入设备（undefined）。 */
export function normalizeInputDeviceId(deviceId: string | null | undefined): string | undefined {
  if (typeof deviceId !== 'string') return undefined
  const trimmed = deviceId.trim()
  if (!trimmed || trimmed === 'default') return undefined
  return trimmed
}

/**
 * 由 enumerateDevices() 结果生成音频轨输入设备下拉选项。
 * 过滤非 audioinput、空 deviceId 与浏览器伪 'default'/'communications' 入口（默认入口由 UI 单独提供），
 * 去重并保留设备真实 deviceId。
 */
export function buildAudioInputOptions(
  devices: AudioInputDeviceLike[] | null | undefined,
  opts?: { includeLoopback?: boolean },
): AudioInputDeviceInfo[] {
  const list = Array.isArray(devices) ? devices : []
  const inputs = list.filter(
    (device) =>
      !!device &&
      device.kind === 'audioinput' &&
      typeof device.deviceId === 'string' &&
      device.deviceId.trim().length > 0,
  )
  const real = inputs.filter(
    (device) => device.deviceId !== 'default' && device.deviceId !== 'communications',
  )
  const source = real.length > 0 ? real : inputs
  const seen = new Set<string>()
  const options: AudioInputDeviceInfo[] = []
  let unnamed = 0
  for (const device of source) {
    const deviceId = device.deviceId!.trim()
    if (seen.has(deviceId)) continue
    seen.add(deviceId)
    const label = (device.label ?? '').trim() || `未命名输入设备 ${++unnamed}`
    options.push({
      deviceId,
      label,
      groupId: device.groupId,
      isLoopback: false,
    })
  }
  if (opts?.includeLoopback && !seen.has(LOOPBACK_INPUT_DEVICE_ID)) {
    options.push({
      deviceId: LOOPBACK_INPUT_DEVICE_ID,
      label: LOOPBACK_INPUT_LABEL,
      isLoopback: true,
    })
  }
  return options
}

export function audioInputDeviceLabel(
  deviceId: string | null | undefined,
  devices: AudioInputDeviceInfo[] | null | undefined,
): string {
  const normalized = normalizeInputDeviceId(deviceId)
  if (!normalized) return '默认输入设备'
  const found = (devices ?? []).find((device) => device.deviceId === normalized)
  if (found) return found.label
  if (isLoopbackInputDeviceId(normalized)) return LOOPBACK_INPUT_LABEL
  return `已断开设备 (${normalized.slice(0, 8)}…)`
}

/** 真实输入设备（含 Stereo Mix 等 audioinput）的 getUserMedia 约束。 */
export function buildAudioInputConstraints(deviceId?: string | null): MediaTrackConstraints {
  const constraints: MediaTrackConstraints = {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  }
  const normalized = normalizeInputDeviceId(deviceId)
  if (normalized) {
    constraints.deviceId = { exact: normalized }
  }
  return constraints
}

// ===== 运行时设备列表缓存（供所有轨道头共享；带设备热插拔刷新） =====

let cachedDevices: AudioInputDeviceInfo[] = []
const listeners = new Set<() => void>()
let deviceChangeBound = false
let labelsPrimed = false
let inFlight: Promise<AudioInputDeviceInfo[]> | null = null

function emitDevices(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* ignore */
    }
  }
}

export function getCachedAudioInputDevices(): AudioInputDeviceInfo[] {
  return cachedDevices
}

function includeWindowsLoopback(): boolean {
  return typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent || '')
}

export async function refreshAudioInputDevices(): Promise<AudioInputDeviceInfo[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
    cachedDevices = []
    emitDevices()
    return cachedDevices
  }
  if (inFlight) return inFlight
  inFlight = (async () => {
    try {
      let all = await navigator.mediaDevices.enumerateDevices()
      const inputs = all.filter((device) => device.kind === 'audioinput')
      // 浏览器未授权前 label 为空；首次短暂打开默认输入取得授权后重新枚举，不使用该流录音。
      if (!labelsPrimed && inputs.length > 0 && inputs.every((device) => !(device.label || '').trim())) {
        labelsPrimed = true
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
          stream.getTracks().forEach((track) => track.stop())
          all = await navigator.mediaDevices.enumerateDevices()
        } catch {
          /* 用户/系统未授权：保留空 label 兜底选项 */
        }
      }
      cachedDevices = buildAudioInputOptions(all, { includeLoopback: includeWindowsLoopback() })
    } catch {
      cachedDevices = buildAudioInputOptions([], { includeLoopback: includeWindowsLoopback() })
    } finally {
      inFlight = null
    }
    emitDevices()
    return cachedDevices
  })()
  return inFlight
}

export function subscribeAudioInputDevices(listener: () => void): () => void {
  listeners.add(listener)
  if (!deviceChangeBound && typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
    deviceChangeBound = true
    navigator.mediaDevices.addEventListener('devicechange', () => {
      void refreshAudioInputDevices()
    })
  }
  void refreshAudioInputDevices()
  return () => {
    listeners.delete(listener)
  }
}
