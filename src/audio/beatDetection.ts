// R2-B4：本地基础节拍检测（纯函数；能量通量峰值 + 最小间隔 + 中位间隔 BPM 估算）
import type { AudioClip } from './Clip'
import { normalizeAudioClipRate } from './playback'

export interface BeatDetectionOptions {
  /** 峰值阈值（相对最大通量 0..1；默认 0.35） */
  threshold?: number
  /** 相邻节拍最小间隔（秒；默认 0.18） */
  minIntervalSec?: number
  /** 最多输出标记数（默认 240） */
  maxMarkers?: number
  /** 分析帧长（默认 1024 样本） */
  frameSize?: number
  /** 帧移（默认 512 样本） */
  hopSize?: number
}

export interface BeatDetectionResult {
  timesSec: number[]
  estimatedBpm: number | null
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!
}

export function detectBeatsFromChannels(
  channels: readonly Float32Array[],
  sampleRate: number,
  options: BeatDetectionOptions = {},
): BeatDetectionResult {
  if (!(sampleRate > 0) || channels.length === 0) {
    return { timesSec: [], estimatedBpm: null }
  }
  const length = Math.max(0, ...channels.map((channel) => channel.length))
  const frameSize = Math.max(64, Math.floor(options.frameSize ?? 1024))
  const hopSize = Math.max(16, Math.floor(options.hopSize ?? 512))
  if (length < frameSize) return { timesSec: [], estimatedBpm: null }
  const frameCount = Math.floor((length - frameSize) / hopSize) + 1
  const rms = new Float32Array(frameCount)
  const channelCount = Math.max(1, channels.length)
  for (let f = 0; f < frameCount; f += 1) {
    const start = f * hopSize
    let sum = 0
    for (let i = 0; i < frameSize; i += 1) {
      let value = 0
      for (let ch = 0; ch < channelCount; ch += 1) {
        const data = channels[ch]!
        value += data[start + i] ?? 0
      }
      value /= channelCount
      sum += value * value
    }
    rms[f] = Math.sqrt(sum / frameSize)
  }
  const flux = new Float32Array(frameCount)
  let maxFlux = 0
  for (let f = 0; f < frameCount; f += 1) {
    const previous = f === 0 ? 0 : rms[f - 1]!
    const diff = rms[f]! - previous
    flux[f] = diff > 0 ? diff : 0
    if (flux[f]! > maxFlux) maxFlux = flux[f]!
  }
  if (maxFlux <= 1e-6) return { timesSec: [], estimatedBpm: null }
  const thresholdRatio = Math.max(0.05, Math.min(0.95, options.threshold ?? 0.35))
  const threshold = maxFlux * thresholdRatio
  const minInterval = Math.max(0.04, options.minIntervalSec ?? 0.18)
  const maxMarkers = Math.max(1, Math.floor(options.maxMarkers ?? 240))
  const times: number[] = []
  for (let f = 0; f < frameCount && times.length < maxMarkers; f += 1) {
    const value = flux[f]!
    if (value < threshold) continue
    const prev = f > 0 ? flux[f - 1]! : 0
    const next = f + 1 < frameCount ? flux[f + 1]! : 0
    if (value < prev || value < next) continue
    const timeSec = (f * hopSize + frameSize * 0.5) / sampleRate
    const last = times[times.length - 1]
    if (last !== undefined && timeSec - last < minInterval) continue
    times.push(Math.round(timeSec * 1000) / 1000)
  }
  let estimatedBpm: number | null = null
  if (times.length >= 2) {
    const intervals: number[] = []
    for (let i = 1; i < times.length; i += 1) intervals.push(times[i]! - times[i - 1]!)
    const beatSec = median(intervals)
    if (beatSec > 0.05) {
      let bpm = 60 / beatSec
      while (bpm > 220) bpm /= 2
      while (bpm < 50) bpm *= 2
      estimatedBpm = Math.round(bpm * 10) / 10
    }
  }
  return { timesSec: times, estimatedBpm }
}

export function detectBeatsFromBuffer(
  buffer: Pick<AudioBuffer, 'numberOfChannels' | 'sampleRate' | 'length' | 'getChannelData'>,
  options: BeatDetectionOptions = {},
): BeatDetectionResult {
  const channels: Float32Array[] = []
  for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
    channels.push(buffer.getChannelData(ch))
  }
  return detectBeatsFromChannels(channels, buffer.sampleRate, options)
}

/**
 * 将源音频缓冲区的节拍点映射为工程时间线标记（考虑提取音频片段的 offset/playbackRate/reverse）。
 * 仅保留落在当前片段可见源区间内的节拍。
 */
export function mapSourceBeatsToTimeline(
  clip: Pick<AudioClip, 'startTime' | 'duration' | 'offset' | 'playbackRate' | 'reverse'>,
  sourceTimesSec: readonly number[],
): number[] {
  const rate = normalizeAudioClipRate(clip.playbackRate ?? 1)
  const reverse = clip.reverse === true
  const start = clip.startTime
  const duration = Math.max(0, clip.duration)
  const offset = Number.isFinite(clip.offset) ? Math.max(0, clip.offset) : 0
  const sourceEnd = offset + duration * rate
  const out: number[] = []
  for (const sourceTime of sourceTimesSec) {
    if (!Number.isFinite(sourceTime)) continue
    if (sourceTime < offset - 1e-6 || sourceTime > sourceEnd + 1e-6) continue
    const timeline =
      reverse
        ? start + duration - (sourceTime - offset) / rate
        : start + (sourceTime - offset) / rate
    const clamped = Math.max(start, Math.min(start + duration, timeline))
    out.push(Math.round(clamped * 1000) / 1000)
  }
  return out.sort((a, b) => a - b)
}
