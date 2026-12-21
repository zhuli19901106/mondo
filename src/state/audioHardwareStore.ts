// R0-AM：渲染层音频硬件偏好缓存（默认输入/输出 + 禁用设备列表），
// 由 restoreSession/首选项同步自 ~/.mondo/state.json，供轨道头输入选择与录音入口一致过滤。
import { create } from 'zustand'
import type { MondoSettings } from '../api/mondoApi'
import {
  normalizeAudioInputChannelMap,
  normalizeAudioLatencyMode,
  type AudioInputChannelMap,
  type AudioLatencyMode,
} from '../audio/audioHardwareOptions'

export interface AudioHardwarePrefs {
  outputDeviceId: string | null
  inputDeviceId: string | null
  disabledInputIds: string[]
  disabledOutputIds: string[]
  /** R0-BK：延迟模式偏好（interactive/playback） */
  latencyMode: AudioLatencyMode
  /** R0-BK：录音输入声道映射（auto/swap/left-both/right-both） */
  inputChannelMap: AudioInputChannelMap
}

function normalizeId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed.slice(0, 256) : null
}

function normalizeIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    const id = normalizeId(item)
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
    if (out.length >= 64) break
  }
  return out
}

export function audioHardwarePrefsFromSettings(
  settings: Partial<MondoSettings> | null | undefined,
): AudioHardwarePrefs {
  return {
    outputDeviceId: normalizeId(settings?.audioOutputDeviceId),
    inputDeviceId: normalizeId(settings?.audioInputDeviceId),
    disabledInputIds: normalizeIdList(settings?.disabledAudioInputIds),
    disabledOutputIds: normalizeIdList(settings?.disabledAudioOutputIds),
    latencyMode: normalizeAudioLatencyMode(settings?.audioLatencyMode),
    inputChannelMap: normalizeAudioInputChannelMap(settings?.audioInputChannelMap),
  }
}

interface AudioHardwareState extends AudioHardwarePrefs {
  loaded: boolean
  applySettings: (settings: Partial<MondoSettings> | null | undefined) => void
  reset: () => void
}

const EMPTY_PREFS: AudioHardwarePrefs = {
  outputDeviceId: null,
  inputDeviceId: null,
  disabledInputIds: [],
  disabledOutputIds: [],
  latencyMode: 'interactive',
  inputChannelMap: 'auto',
}

export const useAudioHardwareStore = create<AudioHardwareState>((set) => ({
  ...EMPTY_PREFS,
  loaded: false,
  applySettings: (settings) =>
    set({
      ...audioHardwarePrefsFromSettings(settings),
      loaded: true,
    }),
  reset: () => set({ ...EMPTY_PREFS, loaded: false }),
}))
