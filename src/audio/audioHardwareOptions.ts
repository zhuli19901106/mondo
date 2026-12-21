// R0-BK / BUG-001：音频硬件偏好纯函数（延迟模式、输入声道映射、延迟标定信息）。
// 不依赖 DOM / AudioContext；渲染层与主进程 userStore 共用归一化规则。

export type AudioLatencyMode = 'interactive' | 'playback'
export type AudioInputChannelMap = 'auto' | 'swap' | 'left-both' | 'right-both'

export const AUDIO_LATENCY_MODES: Array<{ id: AudioLatencyMode; label: string }> = [
  { id: 'interactive', label: '交互（低延迟，默认）' },
  { id: 'playback', label: '播放（较高缓冲 / 省 CPU）' },
]

export const AUDIO_INPUT_CHANNEL_MAPS: Array<{
  id: AudioInputChannelMap
  label: string
}> = [
  { id: 'auto', label: '自动（保持设备声道）' },
  { id: 'swap', label: '交换左右声道' },
  { id: 'left-both', label: '左声道复制到双声道' },
  { id: 'right-both', label: '右声道复制到双声道' },
]

export function normalizeAudioLatencyMode(value: unknown): AudioLatencyMode {
  return value === 'playback' ? 'playback' : 'interactive'
}

export function normalizeAudioInputChannelMap(value: unknown): AudioInputChannelMap {
  if (value === 'swap' || value === 'left-both' || value === 'right-both') return value
  return 'auto'
}

export function audioLatencyModeLabel(mode: unknown): string {
  const normalized = normalizeAudioLatencyMode(mode)
  return AUDIO_LATENCY_MODES.find((item) => item.id === normalized)?.label ?? normalized
}

export function audioInputChannelMapLabel(mode: unknown): string {
  const normalized = normalizeAudioInputChannelMap(mode)
  return AUDIO_INPUT_CHANNEL_MAPS.find((item) => item.id === normalized)?.label ?? normalized
}

export interface RecordingChannelResolution {
  /** 录制 buffer 输出声道数（1 或 2） */
  outputChannels: number
  /** 每个输出声道取的输入声道下标（缺失时回退 0） */
  sources: number[]
}

/**
 * 把录制输入声道映射为输出声道：
 * - auto：单声道设备保持单声道，立体声保持立体声
 * - swap：立体声交换左右，单声道不变
 * - left-both：输出双声道，左右都取输入左声道（单声道设备可直接复制）
 * - right-both：输出双声道，左右都取输入右声道（单声道设备回退左声道）
 */
export function resolveRecordingChannelMap(
  mode: unknown,
  actualChannels: number,
): RecordingChannelResolution {
  const input = Math.max(1, Math.min(2, Math.floor(Number.isFinite(actualChannels) ? actualChannels : 1)))
  const normalized = normalizeAudioInputChannelMap(mode)
  if (normalized === 'left-both') return { outputChannels: 2, sources: [0, 0] }
  if (normalized === 'right-both') {
    const right = input >= 2 ? 1 : 0
    return { outputChannels: 2, sources: [right, right] }
  }
  if (normalized === 'swap' && input >= 2) return { outputChannels: 2, sources: [1, 0] }
  return { outputChannels: input, sources: Array.from({ length: input }, (_, index) => index) }
}

export interface LatencyCalibrationDiag {
  sampleRate: number | null
  baseLatencyMs: number | null
  outputLatencyMs: number | null
}

export interface LatencyCalibration {
  baseMs: number | null
  outputMs: number | null
  totalMs: number | null
  estimatedOutputFrames: number | null
  summary: string
}

function validLatency(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/**
 * 按引擎报告值生成延迟标定信息（baseLatency/outputLatency），估算输出缓冲帧数。
 * 明确这是引擎报告值，不是麦克风/回环声学往返测量。
 */
export function buildLatencyCalibration(diag: LatencyCalibrationDiag): LatencyCalibration {
  const baseMs = validLatency(diag.baseLatencyMs) ? diag.baseLatencyMs : null
  const outputMs = validLatency(diag.outputLatencyMs) ? diag.outputLatencyMs : null
  const totalMs = baseMs === null && outputMs === null ? null : (baseMs ?? 0) + (outputMs ?? 0)
  const sampleRate =
    typeof diag.sampleRate === 'number' && Number.isFinite(diag.sampleRate) && diag.sampleRate > 0
      ? diag.sampleRate
      : null
  const estimatedOutputFrames =
    outputMs !== null && sampleRate !== null ? Math.round((outputMs / 1000) * sampleRate) : null
  if (totalMs === null) {
    return {
      baseMs,
      outputMs,
      totalMs,
      estimatedOutputFrames,
      summary: '未初始化音频引擎（播放测试音后再标定）',
    }
  }
  const framesText =
    estimatedOutputFrames === null ? '帧数未知' : `约 ${estimatedOutputFrames} 帧输出缓冲`
  return {
    baseMs,
    outputMs,
    totalMs,
    estimatedOutputFrames,
    summary: `引擎报告延迟：基础 ${baseMs === null ? '—' : `${baseMs.toFixed(1)} ms`} / 输出 ${
      outputMs === null ? '—' : `${outputMs.toFixed(1)} ms`
    } / 合计 ${totalMs.toFixed(1)} ms（${framesText}；非声学往返测量）`,
  }
}
