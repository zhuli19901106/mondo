import { describe, expect, it } from 'vitest'
import {
  buildHardwareSelfCheck,
  buildHardwareSnapshot,
  buildOutputOptions,
  emptyAudioEngineDiagnostics,
  filterDisabledInputs,
  filterDisabledOutputs,
  formatLatencyMs,
} from '../deviceManager'
import {
  AUDIO_INPUT_CHANNEL_MAPS,
  AUDIO_LATENCY_MODES,
  audioInputChannelMapLabel,
  audioLatencyModeLabel,
  buildLatencyCalibration,
  normalizeAudioInputChannelMap,
  normalizeAudioLatencyMode,
  resolveRecordingChannelMap,
} from '../audioHardwareOptions'
import {
  audioHardwarePrefsFromSettings,
  useAudioHardwareStore,
} from '../../state/audioHardwareStore'

describe('R0-AK deviceManager hardware inventory', () => {
  it('builds deduped real output options with labels, filtering placeholder defaults when real outputs exist', () => {
    const outputs = buildOutputOptions([
      { kind: 'audiooutput', deviceId: 'default', label: 'Default' },
      { kind: 'audiooutput', deviceId: 'communications', label: 'Communications' },
      { kind: 'audiooutput', deviceId: 'spk-1', label: 'Speakers (Realtek)' },
      { kind: 'audiooutput', deviceId: 'spk-1', label: 'Speakers (duplicate)' },
      { kind: 'audiooutput', deviceId: 'hdmi-1', label: '' },
      { kind: 'audioinput', deviceId: 'mic-1', label: 'Microphone' },
    ])
    expect(outputs).toEqual([
      { deviceId: 'spk-1', label: 'Speakers (Realtek)', groupId: undefined },
      { deviceId: 'hdmi-1', label: '未命名输出设备 1', groupId: undefined },
    ])

    // 只有占位 default 时回退保留，避免硬件页完全空白
    expect(buildOutputOptions([{ kind: 'audiooutput', deviceId: 'default', label: '' }])).toEqual([
      { deviceId: 'default', label: '未命名输出设备 1', groupId: undefined },
    ])
    expect(buildOutputOptions(null)).toEqual([])
  })

  it('combines input/output devices with engine diagnostics and formats latency', () => {
    const diag = {
      active: true,
      state: 'running',
      sampleRate: 48000,
      baseLatencyMs: 5.3333,
      outputLatencyMs: 21.25,
      outputChannels: 2,
    }
    const snapshot = buildHardwareSnapshot(
      [
        { kind: 'audioinput', deviceId: 'mic-1', label: 'USB Mic' },
        { kind: 'audioinput', deviceId: 'default', label: 'Default Mic' },
        { kind: 'audiooutput', deviceId: 'spk-1', label: 'Built-in Speakers' },
      ],
      diag,
      { includeLoopback: true },
    )
    expect(snapshot.inputs.map((item) => item.deviceId)).toEqual([
      'mic-1',
      'windows-wasapi-loopback',
    ])
    expect(snapshot.outputs).toEqual([
      { deviceId: 'spk-1', label: 'Built-in Speakers', groupId: undefined },
    ])
    expect(snapshot.engine.sampleRate).toBe(48000)

    expect(formatLatencyMs(5.3333)).toBe('5.3 ms')
    expect(formatLatencyMs(null)).toBe('—')
    expect(formatLatencyMs(Number.NaN)).toBe('—')
    expect(emptyAudioEngineDiagnostics()).toMatchObject({
      active: false,
      sampleRate: null,
      state: 'uninitialized',
    })
  })

  it('filters disabled devices and syncs renderer audio hardware preferences', () => {
    expect(
      filterDisabledInputs(
        [
          { deviceId: 'mic-1', label: 'Mic 1' },
          { deviceId: 'mic-2', label: 'Mic 2' },
          { deviceId: 'mic-3', label: 'Mic 3' },
        ],
        ['mic-2'],
      ).map((d) => d.deviceId),
    ).toEqual(['mic-1', 'mic-3'])
    expect(
      filterDisabledOutputs(
        [
          { deviceId: 'spk-1', label: 'Spk 1' },
          { deviceId: 'spk-2', label: 'Spk 2' },
        ],
        ['spk-2'],
      ).map((d) => d.deviceId),
    ).toEqual(['spk-1'])

    const prefs = audioHardwarePrefsFromSettings({
      audioOutputDeviceId: 'spk-1',
      audioInputDeviceId: ' mic-1 ',
      disabledAudioInputIds: ['mic-2', '', 'mic-2', 42 as unknown as string],
      disabledAudioOutputIds: ['spk-2'],
      audioLatencyMode: 'playback',
      audioInputChannelMap: 'swap',
    })
    expect(prefs).toEqual({
      outputDeviceId: 'spk-1',
      inputDeviceId: 'mic-1',
      disabledInputIds: ['mic-2'],
      disabledOutputIds: ['spk-2'],
      latencyMode: 'playback',
      inputChannelMap: 'swap',
    })
    expect(audioHardwarePrefsFromSettings(null)).toEqual({
      outputDeviceId: null,
      inputDeviceId: null,
      disabledInputIds: [],
      disabledOutputIds: [],
      latencyMode: 'interactive',
      inputChannelMap: 'auto',
    })

    useAudioHardwareStore.getState().applySettings({
      audioOutputDeviceId: null,
      audioInputDeviceId: 'mic-1',
      disabledAudioInputIds: ['mic-2'],
      audioLatencyMode: 'playback',
      audioInputChannelMap: 'left-both',
    })
    expect(useAudioHardwareStore.getState()).toMatchObject({
      loaded: true,
      outputDeviceId: null,
      inputDeviceId: 'mic-1',
      disabledInputIds: ['mic-2'],
      disabledOutputIds: [],
      latencyMode: 'playback',
      inputChannelMap: 'left-both',
    })
    useAudioHardwareStore.getState().reset()
    expect(useAudioHardwareStore.getState().loaded).toBe(false)

    // R0-AN 自检：正常场景全部 ok/warn 合理，异常场景给出明确 warn/error
    const healthy = buildHardwareSelfCheck({
      mediaDevicesSupported: true,
      engine: {
        active: true,
        state: 'running',
        sampleRate: 48000,
        baseLatencyMs: 5.3,
        outputLatencyMs: 21.2,
        outputChannels: 2,
      },
      inputIds: ['mic-1'],
      outputIds: ['spk-1'],
      outputDeviceId: 'spk-1',
      inputDeviceId: 'mic-1',
      disabledInputIds: [],
      disabledOutputIds: [],
      setSinkIdSupported: true,
    })
    expect(healthy.find((item) => item.id === 'media-devices')?.status).toBe('ok')
    expect(healthy.find((item) => item.id === 'engine')?.detail).toContain('48000 Hz')
    expect(healthy.find((item) => item.id === 'engine')?.status).toBe('ok')
    expect(healthy.find((item) => item.id === 'output-routing')?.status).toBe('ok')
    expect(healthy.find((item) => item.id === 'clock')?.detail).toContain('MME/ASIO')
    expect(healthy.find((item) => item.id === 'latency-mode')?.status).toBe('ok')
    expect(healthy.find((item) => item.id === 'input-channel-map')?.detail).toContain('自动')
    expect(healthy.every((item) => item.status !== 'error')).toBe(true)

    const degraded = buildHardwareSelfCheck({
      mediaDevicesSupported: false,
      engine: emptyAudioEngineDiagnostics(),
      inputIds: [],
      outputIds: [],
      outputDeviceId: 'saved-spk',
      inputDeviceId: 'saved-mic',
      disabledInputIds: ['saved-mic'],
      disabledOutputIds: ['saved-spk'],
      setSinkIdSupported: false,
    })
    expect(degraded.find((item) => item.id === 'media-devices')?.status).toBe('error')
    expect(degraded.find((item) => item.id === 'engine')?.status).toBe('warn')
    expect(degraded.find((item) => item.id === 'saved-output')?.status).toBe('warn')
    expect(degraded.find((item) => item.id === 'saved-input')?.detail).toContain('回退系统默认')
    expect(degraded.find((item) => item.id === 'output-routing')?.status).toBe('warn')
    expect(degraded.find((item) => item.id === 'disabled-devices')?.status).toBe('warn')
  })

  it('normalizes latency/channel-map options, resolves recording output mapping and calibrates reported latency', () => {
    expect(normalizeAudioLatencyMode('playback')).toBe('playback')
    expect(normalizeAudioLatencyMode('bogus')).toBe('interactive')
    expect(normalizeAudioInputChannelMap('swap')).toBe('swap')
    expect(normalizeAudioInputChannelMap('right-both')).toBe('right-both')
    expect(normalizeAudioInputChannelMap('bogus')).toBe('auto')
    expect(AUDIO_LATENCY_MODES.map((item) => item.id)).toEqual(['interactive', 'playback'])
    expect(AUDIO_INPUT_CHANNEL_MAPS.map((item) => item.id)).toEqual([
      'auto',
      'swap',
      'left-both',
      'right-both',
    ])
    expect(audioLatencyModeLabel('playback')).toContain('播放')
    expect(audioInputChannelMapLabel('swap')).toContain('交换')

    expect(resolveRecordingChannelMap('auto', 1)).toEqual({ outputChannels: 1, sources: [0] })
    expect(resolveRecordingChannelMap('auto', 2)).toEqual({ outputChannels: 2, sources: [0, 1] })
    expect(resolveRecordingChannelMap('swap', 2)).toEqual({ outputChannels: 2, sources: [1, 0] })
    expect(resolveRecordingChannelMap('swap', 1)).toEqual({ outputChannels: 1, sources: [0] })
    expect(resolveRecordingChannelMap('left-both', 1)).toEqual({
      outputChannels: 2,
      sources: [0, 0],
    })
    expect(resolveRecordingChannelMap('right-both', 2)).toEqual({
      outputChannels: 2,
      sources: [1, 1],
    })
    expect(resolveRecordingChannelMap('right-both', 1)).toEqual({
      outputChannels: 2,
      sources: [0, 0],
    })

    const cal = buildLatencyCalibration({
      sampleRate: 48000,
      baseLatencyMs: 5.3333,
      outputLatencyMs: 21.25,
    })
    expect(cal.totalMs).toBeCloseTo(26.5833, 4)
    expect(cal.estimatedOutputFrames).toBe(1020)
    expect(cal.summary).toContain('合计 26.6 ms')
    expect(cal.summary).toContain('非声学往返测量')
    const empty = buildLatencyCalibration({
      sampleRate: null,
      baseLatencyMs: null,
      outputLatencyMs: null,
    })
    expect(empty.totalMs).toBeNull()
    expect(empty.summary).toContain('未初始化')
  })
})
