import { useEffect, useState } from 'react'
import {
  getCachedAudioInputDevices,
  subscribeAudioInputDevices,
  type AudioInputDeviceInfo,
} from './audioInput'

/** 共享音频输入设备列表；首次挂载枚举设备（必要时取得授权以显示真实名称），并监听热插拔。 */
export function useAudioInputDevices(): AudioInputDeviceInfo[] {
  const [devices, setDevices] = useState<AudioInputDeviceInfo[]>(() => getCachedAudioInputDevices())
  useEffect(() => {
    return subscribeAudioInputDevices(() => setDevices(getCachedAudioInputDevices()))
  }, [])
  return devices
}
