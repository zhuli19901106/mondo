import type { DesktopCapturerSource } from 'electron'

export interface LoopbackStreamSelection {
  video?: DesktopCapturerSource
  audio?: 'loopback'
}

/**
 * Electron getDisplayMedia 回调的纯选择逻辑：
 * Windows 下选择第一个屏幕视频源并附带系统音频回环（loopback）；非 Windows 或来源为空返回 {}。
 */
export function selectLoopbackStreams(
  sources: DesktopCapturerSource[] | null | undefined,
  platform: NodeJS.Platform = process.platform,
): LoopbackStreamSelection {
  if (platform !== 'win32') return {}
  if (!Array.isArray(sources) || sources.length === 0) return {}
  const primary = sources[0]
  if (!primary) return {}
  return { video: primary, audio: 'loopback' }
}
