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
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

type PrefCategory = 'startup' | 'hardware' | 'storage' | 'midi' | 'ai'

const CATEGORIES: Array<{ id: PrefCategory; label: string; hint: string }> = [
  { id: 'startup', label: '启动', hint: '启动时恢复上次工程' },
  { id: 'hardware', label: '音频硬件', hint: '设备检测/采样率/延迟/测试' },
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
