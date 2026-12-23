import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { useAssistantStore } from '../state/assistantStore'
import type { MondoSettings, MondoUserState } from '../api/mondoApi'
import { getAudioEngine } from '../audio/AudioEngine'
import { refreshAudioInputDevices } from '../audio/audioInput'
import { useAudioInputDevices } from '../audio/useAudioInputDevices'
import {
  buildHardwareSelfCheck,
  buildOutputOptions,
  emptyAudioEngineDiagnostics,
  formatLatencyMs,
  type AudioEngineDiagnostics,
  type HardwareCheckItem,
  type HardwareDeviceLike,
  type HardwareOutputInfo,
} from '../audio/deviceManager'
import {
  AUDIO_INPUT_CHANNEL_MAPS,
  AUDIO_LATENCY_MODES,
  audioInputChannelMapLabel,
  audioLatencyModeLabel,
  buildLatencyCalibration,
  normalizeAudioInputChannelMap,
  normalizeAudioLatencyMode,
  type AudioInputChannelMap,
  type AudioLatencyMode,
  type LatencyCalibration,
} from '../audio/audioHardwareOptions'
import { useAudioHardwareStore } from '../state/audioHardwareStore'
import {
  DEFAULT_AUTO_RECOVERY_INTERVAL_MS,
  MAX_AUTO_RECOVERY_INTERVAL_MS,
  MIN_AUTO_RECOVERY_INTERVAL_MS,
  normalizeAutoRecoveryEnabled,
  normalizeAutoRecoveryIntervalMs,
} from '../project/recoveryOptions'
import {
  VIDEO_CANVAS_FPS_OPTIONS,
  VIDEO_EXPORT_FPS_OPTIONS,
  VIDEO_EXPORT_HEIGHTS,
  VIDEO_PROXY_HEIGHTS,
  VIDEO_STORAGE_POLICIES,
  normalizeMediaCacheLimitMb,
  normalizeVideoCanvasFps,
  normalizeVideoCanvasHeight,
  normalizeVideoCanvasWidth,
  normalizeVideoExportCrf,
  normalizeVideoExportFps,
  normalizeVideoExportHeight,
  normalizeVideoImageDuration,
  normalizeVideoLongSourceThresholdSec,
  normalizeVideoProxyEnabled,
  normalizeVideoProxyHeight,
  normalizeVideoStoragePolicy,
} from '../api/videoDefaults'
import type {
  MediaCacheStats,
  MediaCacheTarget,
  MediaToolchainInfo,
} from '../api/mediaApi'
import type {
  VideoExportFps,
  VideoExportHeight,
  VideoProxyHeight,
  VideoStoragePolicy,
} from '../api/videoDefaults'
import { SpeechServicePanel } from './SpeechServicePanel'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

type PrefCategory = 'startup' | 'hardware' | 'video' | 'speech' | 'storage' | 'midi' | 'ai'

const CATEGORIES: Array<{ id: PrefCategory; label: string; hint: string }> = [
  { id: 'startup', label: '启动', hint: '启动时恢复上次工程' },
  { id: 'hardware', label: '音频硬件', hint: '设备检测/采样率/延迟/测试' },
  { id: 'video', label: '视频', hint: '导出默认/图片时长/媒体缓存' },
  { id: 'speech', label: '语音服务', hint: 'ASR/TTS 配置与测试' },
  { id: 'storage', label: '配置与元信息', hint: '~/.mondo 与最近工程' },
  { id: 'midi', label: 'MIDI 输入', hint: '外接 MIDI 设备权限' },
  { id: 'ai', label: 'AI 助手', hint: '模型 API 与安全存储' },
]

async function readHardwareSnapshot(): Promise<{
  outputs: HardwareOutputInfo[]
  diag: AudioEngineDiagnostics
}> {
  await refreshAudioInputDevices()
  let devices: HardwareDeviceLike[] = []
  try {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      devices = (await navigator.mediaDevices.enumerateDevices()) as HardwareDeviceLike[]
    }
  } catch {
    devices = []
  }
  return {
    outputs: buildOutputOptions(devices),
    diag: getAudioEngine().getDiagnostics(),
  }
}

export function PreferencesDialog() {
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState<PrefCategory>('startup')
  const [state, setState] = useState<MondoUserState | null>(null)
  const [home, setHome] = useState('')
  const [outputDevices, setOutputDevices] = useState<HardwareOutputInfo[]>([])
  const [engineDiag, setEngineDiag] = useState<AudioEngineDiagnostics>(() =>
    emptyAudioEngineDiagnostics(),
  )
  const [selectedOutput, setSelectedOutput] = useState('')
  const [selectedInput, setSelectedInput] = useState('')
  const [selectedLatencyMode, setSelectedLatencyMode] = useState<AudioLatencyMode>('interactive')
  const [selectedChannelMap, setSelectedChannelMap] = useState<AudioInputChannelMap>('auto')
  const [latencyCalibration, setLatencyCalibration] = useState<LatencyCalibration | null>(null)
  const [hwMessage, setHwMessage] = useState<string | null>(null)
  const [hwTesting, setHwTesting] = useState(false)
  const [hwChecks, setHwChecks] = useState<HardwareCheckItem[] | null>(null)
  const [recentMissing, setRecentMissing] = useState<Record<string, boolean>>({})
  const [videoMessage, setVideoMessage] = useState<string | null>(null)
  const [cacheStats, setCacheStats] = useState<MediaCacheStats | null>(null)
  const [cacheMessage, setCacheMessage] = useState<string | null>(null)
  const [toolchainInfo, setToolchainInfo] = useState<MediaToolchainInfo | null>(null)
  const inputDevices = useAudioInputDevices()
  const hwPrefs = useAudioHardwareStore()
  const clearRecentProjects = useProjectStore((s) => s.clearRecentProjects)
  const modalRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onOpen = () => setOpen(true)
    window.addEventListener('mondo:openPreferences', onOpen)
    return () => window.removeEventListener('mondo:openPreferences', onOpen)
  }, [])

  useEffect(() => {
    if (!open) return
    void Promise.all([window.mondo.getUserState(), window.mondo.getMondoHome()]).then(
      ([userState, homeDir]) => {
        setState(userState)
        setHome(homeDir)
        setSelectedOutput(userState.settings.audioOutputDeviceId ?? '')
        setSelectedInput(userState.settings.audioInputDeviceId ?? '')
        setSelectedLatencyMode(normalizeAudioLatencyMode(userState.settings.audioLatencyMode))
        setSelectedChannelMap(normalizeAudioInputChannelMap(userState.settings.audioInputChannelMap))
      },
    )
  }, [open])

  useEffect(() => {
    if (!open || category !== 'hardware') return
    let cancelled = false
    const load = () => {
      void readHardwareSnapshot().then((snapshot) => {
        if (cancelled) return
        setOutputDevices(snapshot.outputs)
        setEngineDiag(snapshot.diag)
      })
    }
    load()
    const onDeviceChange = () => load()
    try {
      navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange)
    } catch {
      /* 部分环境不支持 devicechange 监听：保留手动刷新 */
    }
    return () => {
      cancelled = true
      try {
        navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange)
      } catch {
        /* 忽略移除监听失败 */
      }
    }
  }, [open, category])

  useEffect(() => {
    if (!open || category !== 'storage' || !state) return
    let cancelled = false
    void Promise.all(
      state.recent.map(async (entry) => ({
        path: entry.path,
        exists: await window.mondo.projectDirExists(entry.path),
      })),
    ).then((results) => {
      if (cancelled) return
      const next: Record<string, boolean> = {}
      for (const item of results) next[item.path] = item.exists
      setRecentMissing(next)
    })
    return () => {
      cancelled = true
    }
  }, [open, category, state])

  useEffect(() => {
    if (!open || category !== 'video') return
    setVideoMessage(null)
    setToolchainInfo(null)
    void window.mondo
      .getMediaCacheStats()
      .then((stats) => setCacheStats(stats))
      .catch((err) => setCacheMessage(`读取媒体缓存占用失败：${err instanceof Error ? err.message : String(err)}`))
    void window.mondo
      .getMediaToolchainInfo()
      .then((info) => setToolchainInfo(info))
      .catch((err) =>
        setToolchainInfo({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      )
  }, [open, category])

  useEscapeKey(open, () => setOpen(false))
  useModalFocus(open, modalRef)

  if (!open) return null

  const disabledInputSet = new Set(hwPrefs.disabledInputIds)
  const disabledOutputSet = new Set(hwPrefs.disabledOutputIds)
  const availableOutputDevices = outputDevices.filter(
    (device) => !disabledOutputSet.has(device.deviceId),
  )
  const availableInputs = inputDevices.filter((device) => !disabledInputSet.has(device.deviceId))

  const persistHardwarePatch = async (patch: Partial<MondoSettings>) => {
    const updated = await window.mondo.setUserSettings(patch)
    setState(updated)
    useAudioHardwareStore.getState().applySettings(updated.settings)
    return updated
  }

  const handleTestTone = () => {
    setHwTesting(true)
    try {
      getAudioEngine().playTestTone(440, 0.35, 0.18)
      setEngineDiag(getAudioEngine().getDiagnostics())
      setHwMessage('已播放 440Hz 测试音')
    } catch (err) {
      setHwMessage(`测试失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setHwTesting(false)
    }
  }

  const handleCalibrateLatency = () => {
    const diag = getAudioEngine().getDiagnostics()
    setEngineDiag(diag)
    const calibration = buildLatencyCalibration(diag)
    setLatencyCalibration(calibration)
    setHwMessage(calibration.summary)
  }

  const handleLatencyModeChange = async (value: string) => {
    const previous = selectedLatencyMode
    const next = normalizeAudioLatencyMode(value)
    setSelectedLatencyMode(next)
    const result = await getAudioEngine().setLatencyMode(next)
    setEngineDiag(getAudioEngine().getDiagnostics())
    if (!result.ok) {
      setSelectedLatencyMode(previous)
      setHwMessage(result.error ?? '切换延迟模式失败')
      return
    }
    try {
      await persistHardwarePatch({ audioLatencyMode: next })
      setHwMessage(
        next === 'playback'
          ? '已切换为播放模式（较高缓冲 / 省 CPU）'
          : '已切换为交互模式（低延迟）',
      )
    } catch (err) {
      setHwMessage(`保存延迟模式偏好失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleChannelMapChange = async (value: string) => {
    const previous = selectedChannelMap
    const next = normalizeAudioInputChannelMap(value)
    setSelectedChannelMap(next)
    try {
      await persistHardwarePatch({ audioInputChannelMap: next })
      setHwMessage(`已保存输入声道映射：${audioInputChannelMapLabel(next)}（下一次录音生效）`)
    } catch (err) {
      setSelectedChannelMap(previous)
      setHwMessage(`保存声道映射失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleOutputChange = async (value: string) => {
    const previous = selectedOutput
    setSelectedOutput(value)
    const result = await getAudioEngine().setOutputDevice(value || null)
    setEngineDiag(getAudioEngine().getDiagnostics())
    if (result.ok) {
      try {
        await persistHardwarePatch({ audioOutputDeviceId: value || null })
      } catch {
        // 偏好保存失败不回滚当前会话已生效的输出切换
      }
      setHwMessage(value ? '已切换输出设备' : '已恢复系统默认输出')
    } else {
      setSelectedOutput(previous)
      setHwMessage(result.error ?? '切换输出设备失败')
    }
  }

  const handleInputChange = async (value: string) => {
    const previous = selectedInput
    setSelectedInput(value)
    try {
      await persistHardwarePatch({ audioInputDeviceId: value || null })
      setHwMessage(
        value ? '已保存默认输入设备（未指定轨道输入时生效）' : '已恢复系统默认输入设备',
      )
    } catch (err) {
      setSelectedInput(previous)
      setHwMessage(`保存输入偏好失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleToggleInputDevice = async (deviceId: string) => {
    const disabled = new Set(hwPrefs.disabledInputIds)
    const wasDisabled = disabled.has(deviceId)
    if (wasDisabled) disabled.delete(deviceId)
    else disabled.add(deviceId)
    const next = [...disabled]
    const patch: Partial<MondoSettings> = { disabledAudioInputIds: next }
    if (!wasDisabled && selectedInput === deviceId) {
      patch.audioInputDeviceId = null
      setSelectedInput('')
    }
    try {
      await persistHardwarePatch(patch)
      setHwMessage(wasDisabled ? '已启用输入设备' : '已禁用输入设备')
    } catch (err) {
      setHwMessage(`保存设备开关失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleToggleOutputDevice = async (deviceId: string) => {
    const disabled = new Set(hwPrefs.disabledOutputIds)
    const wasDisabled = disabled.has(deviceId)
    if (wasDisabled) disabled.delete(deviceId)
    else disabled.add(deviceId)
    const next = [...disabled]
    const patch: Partial<MondoSettings> = { disabledAudioOutputIds: next }
    if (!wasDisabled && selectedOutput === deviceId) {
      patch.audioOutputDeviceId = null
      setSelectedOutput('')
      await getAudioEngine().setOutputDevice(null)
    }
    try {
      await persistHardwarePatch(patch)
      setHwMessage(wasDisabled ? '已启用输出设备' : '已禁用输出设备')
    } catch (err) {
      setHwMessage(`保存设备开关失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleChannelTest = (channel: 0 | 1) => {
    try {
      getAudioEngine().playChannelTestTone(channel)
      setEngineDiag(getAudioEngine().getDiagnostics())
      setHwMessage(
        channel === 0 ? '已播放左声道测试音（440Hz）' : '已播放右声道测试音（660Hz）',
      )
    } catch (err) {
      setHwMessage(`声道测试失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const handleRunSelfCheck = async () => {
    const snapshot = await readHardwareSnapshot()
    setOutputDevices(snapshot.outputs)
    setEngineDiag(snapshot.diag)
    const prefs = useAudioHardwareStore.getState()
    const mediaDevicesSupported =
      typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.enumerateDevices)
    const setSinkIdSupported =
      typeof AudioContext !== 'undefined' &&
      typeof (AudioContext.prototype as AudioContext & { setSinkId?: unknown }).setSinkId ===
        'function'
    const checks = buildHardwareSelfCheck({
      mediaDevicesSupported,
      engine: snapshot.diag,
      inputIds: inputDevices.map((device) => device.deviceId),
      outputIds: snapshot.outputs.map((device) => device.deviceId),
      outputDeviceId: prefs.outputDeviceId,
      inputDeviceId: prefs.inputDeviceId,
      disabledInputIds: prefs.disabledInputIds,
      disabledOutputIds: prefs.disabledOutputIds,
      setSinkIdSupported,
      latencyMode: prefs.latencyMode,
      inputChannelMap: prefs.inputChannelMap,
    })
    setHwChecks(checks)
    const ok = checks.filter((item) => item.status === 'ok').length
    const warn = checks.filter((item) => item.status === 'warn').length
    const failed = checks.filter((item) => item.status === 'error').length
    setHwMessage(`自检完成：${ok} 项通过 / ${warn} 项提醒 / ${failed} 项失败`)
  }

  const handleRefreshHardware = async () => {
    const snapshot = await readHardwareSnapshot()
    setOutputDevices(snapshot.outputs)
    setEngineDiag(snapshot.diag)
    try {
      const user = await window.mondo.getUserState()
      setState(user)
      useAudioHardwareStore.getState().applySettings(user.settings)
      setSelectedOutput(user.settings.audioOutputDeviceId ?? '')
      setSelectedInput(user.settings.audioInputDeviceId ?? '')
    } catch {
      // 读取用户偏好失败时保留当前选择，仅刷新设备列表
    }
    setHwMessage('设备列表已刷新')
  }

  const toggleRestore = async () => {
    if (!state) return
    const updated = await window.mondo.setUserSettings({
      restoreLastProject: !state.settings.restoreLastProject,
    })
    setState(updated)
  }

  const toggleMidiInput = async () => {
    if (!state) return
    const updated = await window.mondo.setMidiInputEnabled(
      !(state.settings.midiInputEnabled ?? true),
    )
    setState(updated)
  }

  const handleClearRecent = async () => {
    await clearRecentProjects()
    const updated = await window.mondo.getUserState()
    setState(updated)
  }

  const toggleAutoRecovery = async () => {
    if (!state) return
    const enabled = !(state.settings.autoRecoveryEnabled ?? true)
    const updated = await window.mondo.setUserSettings({ autoRecoveryEnabled: enabled })
    setState(updated)
    window.dispatchEvent(
      new CustomEvent('mondo:recoveryPrefsChanged', {
        detail: {
          enabled,
          intervalMs: normalizeAutoRecoveryIntervalMs(updated.settings.autoRecoveryIntervalMs),
        },
      }),
    )
  }

  const changeRecoveryInterval = async (raw: string) => {
    if (!state) return
    const intervalMs = normalizeAutoRecoveryIntervalMs(Number(raw))
    const updated = await window.mondo.setUserSettings({ autoRecoveryIntervalMs: intervalMs })
    setState(updated)
    window.dispatchEvent(
      new CustomEvent('mondo:recoveryPrefsChanged', {
        detail: {
          enabled: normalizeAutoRecoveryEnabled(updated.settings.autoRecoveryEnabled),
          intervalMs,
        },
      }),
    )
  }

  const handleOpenRecent = async (path: string) => {
    setOpen(false)
    await useProjectStore.getState().loadProject(path)
  }

  const handleRemoveRecent = async (path: string) => {
    await useProjectStore.getState().removeRecentProject(path)
    const updated = await window.mondo.getUserState()
    setState(updated)
  }

  const saveVideoSetting = async (patch: Partial<MondoSettings>, message: string) => {
    try {
      const updated = await window.mondo.setUserSettings(patch)
      setState(updated)
      useProjectStore.getState().applyVideoSettingsDefaults(updated.settings)
      setVideoMessage(message)
    } catch (err) {
      setVideoMessage(`保存视频偏好失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const clearMediaCache = async (targets: MediaCacheTarget[], label: string) => {
    try {
      const result = await window.mondo.clearMediaCache(targets)
      setCacheStats(result.stats)
      setCacheMessage(
        `已清理${label}：${result.removedFiles} 个文件，释放 ${(
          result.removedBytes /
          (1024 * 1024)
        ).toFixed(2)} MB`,
      )
    } catch (err) {
      setCacheMessage(`清理媒体缓存失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const openAssistantSettings = () => {
    const assistant = useAssistantStore.getState()
    assistant.setOpen(true)
    assistant.setView('settings')
    setOpen(false)
  }

  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div
        ref={modalRef}
        className="modal preferences-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <h3>首选项</h3>

        <div className="pref-layout">
          <nav className="pref-nav">
            {CATEGORIES.map((item) => (
              <button
                key={item.id}
                data-pref-cat={item.id}
                className={`pref-nav-item ${category === item.id ? 'active' : ''}`}
                onClick={() => setCategory(item.id)}
              >
                <span>{item.label}</span>
                <small>{item.hint}</small>
              </button>
            ))}
          </nav>

          <div className="pref-pane">
            {category === 'startup' && (
              <>
                <div className="pref-section-title">启动</div>
                <label className="pref-check">
                  <input
                    type="checkbox"
                    checked={state?.settings.restoreLastProject ?? true}
                    disabled={!state}
                    onChange={() => void toggleRestore()}
                  />
                  <span>启动时恢复上次打开的工程</span>
                </label>
                <p className="pref-hint">
                  关闭后，Mondo 启动时保持空工程；最近工程仍然可以从「文件 → 最近打开」中打开。
                </p>
                <div className="pref-section-title">崩溃恢复快照</div>
                <label className="pref-check">
                  <input
                    type="checkbox"
                    data-pref-auto-recovery
                    checked={state?.settings.autoRecoveryEnabled ?? true}
                    disabled={!state}
                    onChange={() => void toggleAutoRecovery()}
                  />
                  <span>启用崩溃恢复快照（未保存改动自动写入应用级恢复目录）</span>
                </label>
                <label>
                  恢复快照防抖间隔（ms，{MIN_AUTO_RECOVERY_INTERVAL_MS}..
                  {MAX_AUTO_RECOVERY_INTERVAL_MS}）
                  <input
                    type="number"
                    data-pref-recovery-interval
                    min={MIN_AUTO_RECOVERY_INTERVAL_MS}
                    max={MAX_AUTO_RECOVERY_INTERVAL_MS}
                    step={100}
                    value={state?.settings.autoRecoveryIntervalMs ?? DEFAULT_AUTO_RECOVERY_INTERVAL_MS}
                    disabled={!state || !(state.settings.autoRecoveryEnabled ?? true)}
                    onChange={(e) => void changeRecoveryInterval(e.target.value)}
                  />
                </label>
                <p className="pref-hint">
                  快照保存在用户数据目录的 recovery 目录（不写入目标工程目录）；异常退出重启后可恢复为未保存工程，正常退出/成功保存/丢弃后自动清理。
                </p>
              </>
            )}

            {category === 'video' && (
              <>
                <div className="pref-section-title">视频与导出默认</div>
                <label>
                  默认导出分辨率
                  <select
                    data-pref-video-export-height
                    disabled={!state}
                    value={String(normalizeVideoExportHeight(state?.settings.videoExportHeight))}
                    onChange={(e) =>
                      void saveVideoSetting(
                        {
                          videoExportHeight: normalizeVideoExportHeight(e.target.value) as VideoExportHeight,
                        },
                        '已保存默认导出分辨率',
                      )
                    }
                  >
                    {VIDEO_EXPORT_HEIGHTS.map((height) => (
                      <option key={height} value={height}>
                        {height}p
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  默认导出帧率
                  <select
                    data-pref-video-export-fps
                    disabled={!state}
                    value={String(normalizeVideoExportFps(state?.settings.videoExportFps))}
                    onChange={(e) =>
                      void saveVideoSetting(
                        {
                          videoExportFps: normalizeVideoExportFps(e.target.value) as VideoExportFps,
                        },
                        '已保存默认导出帧率',
                      )
                    }
                  >
                    {VIDEO_EXPORT_FPS_OPTIONS.map((fps) => (
                      <option key={fps} value={fps}>
                        {fps} fps
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  默认导出 CRF（0–51，越小越清晰）
                  <input
                    type="number"
                    data-pref-video-export-crf
                    min={0}
                    max={51}
                    step={1}
                    disabled={!state}
                    value={normalizeVideoExportCrf(state?.settings.videoExportCrf)}
                    onChange={(e) =>
                      void saveVideoSetting(
                        { videoExportCrf: normalizeVideoExportCrf(e.target.value) },
                        '已保存默认导出 CRF',
                      )
                    }
                  />
                </label>
                <label>
                  图片片段默认时长（秒，0.5–60）
                  <input
                    type="number"
                    data-pref-video-image-duration
                    min={0.5}
                    max={60}
                    step={0.5}
                    disabled={!state}
                    value={normalizeVideoImageDuration(state?.settings.videoImageDurationSec)}
                    onChange={(e) =>
                      void saveVideoSetting(
                        { videoImageDurationSec: normalizeVideoImageDuration(e.target.value) },
                        '已保存图片片段默认时长',
                      )
                    }
                  />
                </label>
                <p className="pref-hint">
                  导出对话框打开时读取这里的默认值；偏好保存在 <code>~/.mondo/state.json</code>，不写入工程文件。
                </p>

                <div className="pref-section-title">新工程默认画布</div>
                <label>
                  画布宽度（偶数 16–7680）
                  <input
                    type="number"
                    data-pref-video-canvas-width
                    min={16}
                    max={7680}
                    step={2}
                    disabled={!state}
                    value={normalizeVideoCanvasWidth(state?.settings.videoCanvasWidth)}
                    onChange={(e) =>
                      void saveVideoSetting(
                        { videoCanvasWidth: normalizeVideoCanvasWidth(e.target.value) },
                        '已保存新工程默认画布宽度',
                      )
                    }
                  />
                </label>
                <label>
                  画布高度（偶数 16–7680）
                  <input
                    type="number"
                    data-pref-video-canvas-height
                    min={16}
                    max={7680}
                    step={2}
                    disabled={!state}
                    value={normalizeVideoCanvasHeight(state?.settings.videoCanvasHeight)}
                    onChange={(e) =>
                      void saveVideoSetting(
                        { videoCanvasHeight: normalizeVideoCanvasHeight(e.target.value) },
                        '已保存新工程默认画布高度',
                      )
                    }
                  />
                </label>
                <label>
                  画布帧率（新建工程/默认导出）
                  <select
                    data-pref-video-canvas-fps
                    disabled={!state}
                    value={String(normalizeVideoCanvasFps(state?.settings.videoCanvasFps))}
                    onChange={(e) =>
                      void saveVideoSetting(
                        { videoCanvasFps: normalizeVideoCanvasFps(e.target.value) },
                        '已保存新工程默认画布帧率',
                      )
                    }
                  >
                    {VIDEO_CANVAS_FPS_OPTIONS.map((fps) => (
                      <option key={fps} value={fps}>
                        {fps} fps
                      </option>
                    ))}
                  </select>
                </label>
                <p className="pref-hint">
                  应用于下一个新建工程（文件 → 新建）；已打开/已保存工程保持其 project.json 中的画布设置。
                </p>

                <div className="pref-section-title">代理与媒体存储</div>
                <label className="pref-check">
                  <input
                    type="checkbox"
                    data-pref-video-proxy-enabled
                    disabled={!state}
                    checked={normalizeVideoProxyEnabled(state?.settings.videoProxyEnabled)}
                    onChange={(e) =>
                      void saveVideoSetting(
                        { videoProxyEnabled: e.target.checked },
                        e.target.checked ? '已开启自动代理' : '已关闭自动代理',
                      )
                    }
                  />
                  <span>导入高于阈值的视频时自动生成代理（预览用代理，导出始终用原媒体）</span>
                </label>
                <label>
                  代理高度
                  <select
                    data-pref-video-proxy-height
                    disabled={!state}
                    value={String(normalizeVideoProxyHeight(state?.settings.videoProxyHeight))}
                    onChange={(e) =>
                      void saveVideoSetting(
                        {
                          videoProxyHeight: normalizeVideoProxyHeight(e.target.value) as VideoProxyHeight,
                        },
                        '已保存代理高度',
                      )
                    }
                  >
                    {VIDEO_PROXY_HEIGHTS.map((height) => (
                      <option key={height} value={height}>
                        {height}p
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  长素材自动代理阈值（秒，10..3600）
                  <input
                    type="number"
                    data-pref-video-long-source-threshold
                    min={10}
                    max={3600}
                    step={10}
                    disabled={!state}
                    value={normalizeVideoLongSourceThresholdSec(
                      state?.settings.videoLongSourceThresholdSec,
                    )}
                    onChange={(e) =>
                      void saveVideoSetting(
                        {
                          videoLongSourceThresholdSec: normalizeVideoLongSourceThresholdSec(
                            e.target.value,
                          ),
                        },
                        '已保存长素材自动代理阈值',
                      )
                    }
                  />
                </label>
                <label>
                  视觉媒体默认存储方式
                  <select
                    data-pref-video-storage
                    disabled={!state}
                    value={normalizeVideoStoragePolicy(state?.settings.videoStoragePolicy)}
                    onChange={(e) =>
                      void saveVideoSetting(
                        {
                          videoStoragePolicy: normalizeVideoStoragePolicy(
                            e.target.value,
                          ) as VideoStoragePolicy,
                        },
                        '已保存默认媒体存储方式',
                      )
                    }
                  >
                    {VIDEO_STORAGE_POLICIES.map((policy) => (
                      <option key={policy} value={policy}>
                        {policy === 'managed' ? '受管（复制进工程，推荐）' : '链接（记录源路径，源移动会缺失）'}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="pref-hint">
                  链接媒体不会复制文件；源文件被移动/删除后需要重新链接。默认推荐受管以保持工程自包含。
                </p>
                {videoMessage && (
                  <p className="pref-hint" data-pref-video-message role="status">
                    {videoMessage}
                  </p>
                )}

                <div className="pref-section-title">媒体工具链</div>
                <div className="pref-hint" data-pref-toolchain>
                  {toolchainInfo === null
                    ? '正在检查 FFmpeg/ffprobe…'
                    : toolchainInfo.ok && toolchainInfo.tools
                      ? toolchainInfo.tools.map((tool) => (
                          <div key={tool.name} data-pref-tool={tool.name}>
                            <strong>{tool.name}</strong>：{tool.version} · 来源 {tool.source}
                            <div>
                              <code>{tool.path}</code>
                            </div>
                          </div>
                        ))
                      : `工具链不可用：${toolchainInfo.error ?? '未知错误'}`}
                </div>
                <p className="pref-hint">
                  FFmpeg/ffprobe 为随包 GPLv3 构建侧车（详见安装目录 <code>resources/media-tools/LICENSE-NOTICE.txt</code>）；可通过环境变量{' '}
                  <code>MONDO_FFMPEG_PATH</code>/<code>MONDO_FFPROBE_PATH</code> 替换为外部二进制。无工具链时导入/导出会给出可读错误而不是静默失败。
                </p>

                <div className="pref-section-title">媒体缓存</div>
                <p className="pref-hint">
                  缓存位于用户数据目录 <code>cache/</code>（缩略图、代理视频、内嵌音频提取 WAV）；清理不会删除工程 <code>media/</code>、暂存媒体或源文件。导出始终使用原媒体或工程媒体，不使用代理。
                </p>
                <div className="pref-hint" data-pref-cache-stats>
                  {cacheStats
                    ? `缩略图 ${cacheStats.thumbs.files} 个 / ${(cacheStats.thumbs.bytes / 1024).toFixed(1)} KB · 代理 ${cacheStats.proxies.files} 个 / ${(cacheStats.proxies.bytes / (1024 * 1024)).toFixed(2)} MB · 提取音频 ${cacheStats.audioExtract.files} 个 / ${(cacheStats.audioExtract.bytes / (1024 * 1024)).toFixed(2)} MB`
                    : '正在读取缓存占用…'}
                </div>
                <label>
                  缓存磁盘上限（MB，32–65536；超出按最旧访问时间清理）
                  <input
                    type="number"
                    data-pref-media-cache-limit
                    min={32}
                    max={65536}
                    step={64}
                    disabled={!state}
                    value={normalizeMediaCacheLimitMb(state?.settings.mediaCacheLimitMb)}
                    onChange={(e) =>
                      void saveVideoSetting(
                        { mediaCacheLimitMb: normalizeMediaCacheLimitMb(e.target.value) },
                        '已保存媒体缓存上限',
                      )
                    }
                  />
                </label>
                <div className="pref-actions">
                  <button
                    type="button"
                    data-pref-clear-media-cache="thumbs"
                    onClick={() => void clearMediaCache(['thumbs'], '缩略图缓存')}
                  >
                    清理缩略图
                  </button>
                  <button
                    type="button"
                    data-pref-clear-media-cache="proxies"
                    onClick={() => void clearMediaCache(['proxies'], '代理缓存')}
                  >
                    清理代理
                  </button>
                  <button
                    type="button"
                    data-pref-clear-media-cache="audioExtract"
                    onClick={() => void clearMediaCache(['audioExtract'], '提取音频缓存')}
                  >
                    清理提取音频
                  </button>
                  <button
                    type="button"
                    data-pref-clear-media-cache="all"
                    onClick={() =>
                      void clearMediaCache(['thumbs', 'proxies', 'audioExtract'], '全部媒体缓存')
                    }
                  >
                    清理全部缓存
                  </button>
                </div>
                {cacheMessage && (
                  <p className="pref-hint" data-pref-cache-message role="status">
                    {cacheMessage}
                  </p>
                )}
              </>
            )}

            {category === 'hardware' && (
              <>
                <div className="pref-section-title">音频硬件</div>
                <div className="hw-grid" data-audio-hardware>
                  <div className="hw-card">
                    <h4>引擎诊断</h4>
                    <div className="hw-row">
                      <span>状态</span>
                      <strong data-hw-engine-state>
                        {engineDiag.active ? engineDiag.state : '未激活（播放/测试后创建）'}
                      </strong>
                    </div>
                    <div className="hw-row">
                      <span>采样率</span>
                      <strong data-hw-sample-rate>
                        {engineDiag.sampleRate ? `${engineDiag.sampleRate} Hz` : '—'}
                      </strong>
                    </div>
                    <div className="hw-row">
                      <span>基础延迟 / 输出延迟</span>
                      <strong>
                        {formatLatencyMs(engineDiag.baseLatencyMs)} /{' '}
                        {formatLatencyMs(engineDiag.outputLatencyMs)}
                      </strong>
                    </div>
                    <div className="hw-row">
                      <span>输出声道</span>
                      <strong>{engineDiag.outputChannels ?? '—'}</strong>
                    </div>
                    <div className="hw-row">
                      <span>引擎延迟模式</span>
                      <strong data-hw-latency-mode-current>
                        {engineDiag.latencyMode
                          ? audioLatencyModeLabel(engineDiag.latencyMode)
                          : '未初始化'}
                      </strong>
                    </div>
                    <label>
                      延迟模式偏好
                      <select
                        data-hw-latency-mode
                        value={selectedLatencyMode}
                        onChange={(e) => void handleLatencyModeChange(e.target.value)}
                      >
                        {AUDIO_LATENCY_MODES.map((mode) => (
                          <option key={mode.id} value={mode.id}>
                            {mode.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="hw-row">
                      <span>最近状态</span>
                      <span className="hw-message" data-hw-message>
                        {hwMessage ?? '—'}
                      </span>
                    </div>
                    <div className="pref-actions">
                      <button
                        data-hw-test-tone
                        onClick={handleTestTone}
                        disabled={hwTesting}
                      >
                        {hwTesting ? '测试中…' : '测试输出（440Hz）'}
                      </button>
                      <button data-hw-calibrate-latency onClick={handleCalibrateLatency}>
                        标定延迟（引擎报告）
                      </button>
                      <button data-hw-refresh onClick={() => void handleRefreshHardware()}>
                        刷新设备
                      </button>
                    </div>
                    {latencyCalibration && (
                      <p className="pref-hint" data-hw-latency-calibration>
                        {latencyCalibration.summary}
                      </p>
                    )}
                    <p className="pref-hint">
                      延迟模式在 AudioContext 创建时作为 latencyHint 生效；已创建引擎时切换会重建音频上下文（播放/录音中不可切换）。偏好保存到{' '}
                      <code>~/.mondo/state.json</code>，不写入工程。
                    </p>
                  </div>

                  <div className="hw-card">
                    <h4>诊断自检与声道测试</h4>
                    <div className="pref-actions">
                      <button data-hw-self-check onClick={() => void handleRunSelfCheck()}>
                        运行自检
                      </button>
                      <button data-hw-test-left onClick={() => handleChannelTest(0)}>
                        测试左声道（440Hz）
                      </button>
                      <button data-hw-test-right onClick={() => handleChannelTest(1)}>
                        测试右声道（660Hz）
                      </button>
                    </div>
                    {hwChecks && (
                      <ul className="hw-check-list" data-hw-check-list>
                        {hwChecks.map((item) => (
                          <li
                            key={item.id}
                            data-hw-check-id={item.id}
                            data-hw-check-status={item.status}
                            className={`hw-check ${item.status}`}
                          >
                            <span className="hw-check-status">
                              {item.status === 'ok'
                                ? '通过'
                                : item.status === 'warn'
                                  ? '提醒'
                                  : '失败'}
                            </span>
                            <strong>{item.label}</strong>
                            <span className="hw-check-detail">{item.detail}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="pref-hint">
                      声道测试通过 StereoPanner 硬左/硬右输出验证双声道映射；时钟源由系统 /
                      Web Audio 主时钟管理，不伪造 MME/ASIO 或手动时钟切换。
                    </p>
                  </div>

                  <div className="hw-card">
                    <h4>输入声道映射与时钟</h4>
                    <label>
                      录音输入映射
                      <select
                        data-hw-channel-map
                        value={selectedChannelMap}
                        onChange={(e) => void handleChannelMapChange(e.target.value)}
                      >
                        {AUDIO_INPUT_CHANNEL_MAPS.map((mode) => (
                          <option key={mode.id} value={mode.id}>
                            {mode.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <p className="pref-hint">
                      应用于下一次录音：保持设备声道（单声道设备保持单声道）/ 交换左右 / 左声道复制到双声道 / 右声道复制到双声道。
                    </p>
                    <div className="hw-row">
                      <span>时钟源</span>
                      <strong data-hw-clock-source>系统 / Web Audio 主时钟（固定）</strong>
                    </div>
                    <p className="pref-hint">
                      Web Audio 采样时钟由浏览器管理，不提供手动切换设备时钟，也不伪造 MME/ASIO 选项；如需硬件时钟请在系统声音设置调整。
                    </p>
                  </div>

                  <div className="hw-card">
                    <h4>输出设备（{outputDevices.length}）</h4>
                    {outputDevices.length === 0 && !selectedOutput ? (
                      <p className="pref-hint">未发现输出设备（或当前系统未授权设备信息）。</p>
                    ) : (
                      <label>
                        默认输出
                        <select
                          data-hw-output-select
                          value={selectedOutput}
                          onChange={(e) => void handleOutputChange(e.target.value)}
                        >
                          <option value="">系统默认</option>
                          {selectedOutput &&
                            disabledOutputSet.has(selectedOutput) && (
                              <option value={selectedOutput}>
                                已禁用设备：{selectedOutput}
                              </option>
                            )}
                          {selectedOutput &&
                            !disabledOutputSet.has(selectedOutput) &&
                            !outputDevices.some((device) => device.deviceId === selectedOutput) && (
                              <option value={selectedOutput}>
                                已保存设备（不可用）：{selectedOutput}
                              </option>
                            )}
                          {availableOutputDevices.map((device) => (
                            <option key={device.deviceId} value={device.deviceId}>
                              {device.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {outputDevices.length > 0 && (
                      <ul className="hw-list">
                        {outputDevices.map((device) => (
                          <li key={device.deviceId}>
                            <label className="hw-toggle">
                              <input
                                type="checkbox"
                                data-hw-toggle-output={device.deviceId}
                                checked={!disabledOutputSet.has(device.deviceId)}
                                onChange={() => void handleToggleOutputDevice(device.deviceId)}
                              />
                              <span>{device.label}</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="pref-hint">
                      切换输出会作用于当前 Web Audio 引擎（需要 Chromium 支持 setSinkId）并保存到{' '}
                      <code>~/.mondo/state.json</code>；不支持的环境会保持系统默认并显示原因；取消勾选可禁用设备。
                    </p>
                  </div>

                  <div className="hw-card">
                    <h4>输入设备（{inputDevices.length}）</h4>
                    <label>
                      默认输入
                      <select
                        data-hw-input-select
                        value={selectedInput}
                        onChange={(e) => void handleInputChange(e.target.value)}
                      >
                        <option value="">系统默认</option>
                        {selectedInput && disabledInputSet.has(selectedInput) && (
                          <option value={selectedInput}>已禁用设备：{selectedInput}</option>
                        )}
                        {selectedInput &&
                          !disabledInputSet.has(selectedInput) &&
                          !inputDevices.some((device) => device.deviceId === selectedInput) && (
                            <option value={selectedInput}>
                              已保存设备（不可用）：{selectedInput}
                            </option>
                          )}
                        {availableInputs.map((device) => (
                          <option key={device.deviceId} value={device.deviceId}>
                            {device.label}
                            {device.isLoopback ? '（系统回环）' : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                    {inputDevices.length > 0 && (
                      <ul className="hw-list">
                        {inputDevices.map((device) => (
                          <li key={device.deviceId}>
                            <label className="hw-toggle">
                              <input
                                type="checkbox"
                                data-hw-toggle-input={device.deviceId}
                                checked={!disabledInputSet.has(device.deviceId)}
                                onChange={() => void handleToggleInputDevice(device.deviceId)}
                              />
                              <span>
                                {device.label}
                                {device.isLoopback ? '（系统回环）' : ''}
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="pref-hint">
                      默认输入会保存到 <code>~/.mondo/state.json</code>，在录音轨道未单独指定输入源时生效；轨道头输入源可按轨道覆盖，已禁用设备不会出现在轨道输入选择器中。热插拔时自动刷新设备列表。
                    </p>
                  </div>
                </div>
              </>
            )}

            {category === 'storage' && (
              <>
                <div className="pref-section-title">配置与元信息</div>
                <div className="pref-path">{home || '~/.mondo'}</div>
                <p className="pref-hint">
                  最近工程、上次工程、窗口位置等轻量状态保存在这里；工程内容仍在各自的工程目录中。
                </p>
                <div className="pref-actions">
                  <button onClick={() => void window.mondo.openMondoHome()}>
                    打开配置目录
                  </button>
                  <button
                    data-pref-clear-recent
                    onClick={() => void handleClearRecent()}
                    disabled={(state?.recent.length ?? 0) === 0}
                  >
                    清空最近工程（{state?.recent.length ?? 0}）
                  </button>
                </div>
                {state && state.recent.length === 0 && (
                  <p className="pref-hint" data-pref-recent-empty>
                    暂无最近工程。
                  </p>
                )}
                {state && state.recent.length > 0 && (
                  <ul className="pref-recent-list" data-pref-recent-list>
                    {state.recent.map((entry) => {
                      const missing = recentMissing[entry.path] === false
                      return (
                        <li className="pref-recent-row" key={entry.path} data-pref-recent={entry.path}>
                          <div>
                            <strong>{entry.name}</strong>
                            <span className="pref-hint">
                              {' '}
                              {entry.path}
                              {entry.openedAt
                                ? ` · ${new Date(entry.openedAt).toLocaleString()}`
                                : ''}
                              {missing ? ' · 目录缺失' : ''}
                            </span>
                          </div>
                          <button
                            data-pref-recent-open={entry.path}
                            disabled={missing}
                            onClick={() => void handleOpenRecent(entry.path)}
                          >
                            打开
                          </button>
                          <button
                            data-pref-recent-remove={entry.path}
                            onClick={() => void handleRemoveRecent(entry.path)}
                          >
                            移除
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </>
            )}

            {category === 'midi' && (
              <>
                <div className="pref-section-title">外接 MIDI 输入</div>
                <label className="pref-check">
                  <input
                    type="checkbox"
                    checked={state?.settings.midiInputEnabled ?? true}
                    disabled={!state}
                    onChange={() => void toggleMidiInput()}
                    data-pref-midi-enabled
                  />
                  <span>允许演奏台连接外接 MIDI 输入设备（Web MIDI）</span>
                </label>
                <p className="pref-hint">
                  仅允许非 SysEx 的 MIDI 输入，Mondo 始终不请求 SysEx。主进程按此开关显式允许或拒绝
                  Web MIDI 权限；关闭后演奏台会立即断开外接设备并停止其音符，仍可使用屏幕键盘、鼓垫与电脑键盘。
                </p>
                <p className="pref-hint">
                  重新开启后，返回演奏台会自动尝试连接；当前开关保存在{' '}
                  <code>~/.mondo/state.json</code>。
                </p>
              </>
            )}

            {category === 'speech' && <SpeechServicePanel />}
            {category === 'ai' && (
              <>
                <div className="pref-section-title">AI 助手</div>
                <p className="pref-hint">
                  模型接口地址、模型名和 API Key 在右侧助手面板里配置；Key 保存在{' '}
                  <code>~/.mondo/ai.json</code>，优先使用系统安全存储加密。
                </p>
                <div className="pref-actions">
                  <button onClick={openAssistantSettings}>打开模型设置</button>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="modal-actions">
          <button onClick={() => setOpen(false)}>关闭</button>
        </div>
      </div>
    </div>
  )
}
