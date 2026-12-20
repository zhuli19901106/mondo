import { describe, expect, it } from 'vitest'
import {
  audioInputDeviceLabel,
  buildAudioInputConstraints,
  buildAudioInputOptions,
  isLoopbackInputDeviceId,
  LOOPBACK_INPUT_DEVICE_ID,
  normalizeInputDeviceId,
  type AudioInputDeviceLike,
} from '../audioInput'

describe('per-track audio input device helpers', () => {
  const rawDevices: AudioInputDeviceLike[] = [
    { kind: 'audiooutput', label: '扬声器 (Realtek)', deviceId: 'out1' },
    { kind: 'audioinput', label: 'Default - 麦克风阵列 (Realtek(R) Audio)', deviceId: 'default' },
    {
      kind: 'audioinput',
      label: 'Communications - 麦克风阵列 (Realtek(R) Audio)',
      deviceId: 'communications',
    },
    { kind: 'audioinput', label: '麦克风阵列 (Realtek(R) Audio)', deviceId: 'realtek-mic-64char-id' },
    { kind: 'audioinput', label: 'USB 麦克风', deviceId: 'usb-mic-id' },
    { kind: 'audioinput', label: '立体声混音 (Realtek(R) Audio)', deviceId: 'stereo-mix-id' },
    { kind: 'audioinput', label: '', deviceId: 'empty-id' },
    { kind: 'audioinput', label: '无 ID', deviceId: '' },
    { kind: 'audioinput', label: '重复设备', deviceId: 'usb-mic-id' },
  ]

  it('builds options from real audioinput devices with their deviceIds including Stereo Mix', () => {
    const options = buildAudioInputOptions(rawDevices)
    expect(options.map((option) => [option.deviceId, option.label])).toEqual([
      ['realtek-mic-64char-id', '麦克风阵列 (Realtek(R) Audio)'],
      ['usb-mic-id', 'USB 麦克风'],
      ['stereo-mix-id', '立体声混音 (Realtek(R) Audio)'],
      ['empty-id', '未命名输入设备 1'],
    ])
  })

  it('adds the Windows WASAPI loopback virtual input with a stable deviceId when requested', () => {
    const options = buildAudioInputOptions(rawDevices, { includeLoopback: true })
    const loopback = options.find((option) => option.deviceId === LOOPBACK_INPUT_DEVICE_ID)
    expect(loopback).toMatchObject({
      label: '系统声音回环 (Windows WASAPI)',
      isLoopback: true,
    })
    expect(isLoopbackInputDeviceId(LOOPBACK_INPUT_DEVICE_ID)).toBe(true)
    expect(isLoopbackInputDeviceId('realtek-mic-64char-id')).toBe(false)
    expect(buildAudioInputOptions(null, { includeLoopback: true })).toHaveLength(1)
  })

  it('normalizes default ids and builds exact getUserMedia constraints for selected device', () => {
    expect(normalizeInputDeviceId('default')).toBeUndefined()
    expect(normalizeInputDeviceId('  ')).toBeUndefined()
    expect(normalizeInputDeviceId(' realtek-mic-64char-id ')).toBe('realtek-mic-64char-id')
    expect(buildAudioInputConstraints('stereo-mix-id')).toEqual({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      deviceId: { exact: 'stereo-mix-id' },
    })
    expect(buildAudioInputConstraints('default')).toEqual({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    })
  })

  it('labels default/loopback/unavailable devices for track UI', () => {
    const options = buildAudioInputOptions(rawDevices, { includeLoopback: true })
    expect(audioInputDeviceLabel(undefined, options)).toBe('默认输入设备')
    expect(audioInputDeviceLabel('usb-mic-id', options)).toBe('USB 麦克风')
    expect(audioInputDeviceLabel(LOOPBACK_INPUT_DEVICE_ID, [])).toBe('系统声音回环 (Windows WASAPI)')
    expect(audioInputDeviceLabel('gone-device-id', options)).toContain('已断开设备')
  })
})
