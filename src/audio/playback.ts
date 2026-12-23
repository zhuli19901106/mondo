// R2-B：音频片段速度/倒放映射（实时 AudioEngine、离线 Bounce、导出与预览共用纯函数逻辑）
import type { AudioClip } from './Clip'
import { timeStretchChannels } from './timeTransform'

export const AUDIO_CLIP_RATE_MIN = 0.25
export const AUDIO_CLIP_RATE_MAX = 4

export function normalizeAudioClipRate(value: unknown, fallback = 1): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num) || num <= 0) return fallback
  return Math.round(Math.max(AUDIO_CLIP_RATE_MIN, Math.min(AUDIO_CLIP_RATE_MAX, num)) * 1000) / 1000
}

export interface AudioPlaybackMappingInput {
  startTime: number
  duration: number
  offset: number
  playbackRate?: number
  reverse?: boolean
}

export interface ResolvedAudioPlaybackWindow {
  /** 时间线绝对起点（>= fromSec） */
  playStartSec: number
  /** 实际可播放的时间线长度（已按 buffer 余量/播放速率钳制） */
  outputDurationSec: number
  /** 源缓冲区中的起点（正向为低端，倒放为高端） */
  sourceStartSec: number
  /** 消耗的源缓冲区时长（秒，未乘速率） */
  sourceDurationSec: number
  playbackRate: number
  reverse: boolean
}

/**
 * 将音频片段映射到 [fromSec, toSec] 时间线窗口：
 * 正向源位置 = offset + (t - startTime) * rate；倒放源位置 = offset + (duration - (t - startTime)) * rate。
 * 返回值用于 AudioBufferSourceNode.start(when, bufferOffset, sourceDuration) + playbackRate。
 */
export function resolveAudioPlaybackWindow(
  clip: AudioPlaybackMappingInput,
  bufferDuration: number,
  fromSec = 0,
  toSec = Number.POSITIVE_INFINITY,
): ResolvedAudioPlaybackWindow | null {
  const bufDur = Number.isFinite(bufferDuration) ? Math.max(0, bufferDuration) : 0
  if (bufDur <= 0) return null
  const rate = normalizeAudioClipRate(clip.playbackRate ?? 1)
  const reverse = clip.reverse === true
  const startTime = Number.isFinite(clip.startTime) ? clip.startTime : 0
  const duration = Number.isFinite(clip.duration) ? Math.max(0, clip.duration) : 0
  if (duration <= 0) return null
  const offset = Number.isFinite(clip.offset) ? Math.max(0, clip.offset) : 0
  const from = Number.isFinite(fromSec) ? fromSec : 0
  const to = Number.isFinite(toSec) ? toSec : Number.POSITIVE_INFINITY
  const playStart = Math.max(startTime, from)
  const playEnd = Math.min(startTime + duration, to)
  if (playEnd <= playStart) return null
  const maxTimelineDur = playEnd - playStart
  const maxSourceDur = maxTimelineDur * rate

  if (!reverse) {
    const sourceStart = offset + (playStart - startTime) * rate
    if (sourceStart >= bufDur - 1e-9) return null
    const sourceEnd = Math.min(bufDur, offset + duration * rate)
    const sourceDuration = Math.min(maxSourceDur, sourceEnd - sourceStart)
    if (sourceDuration <= 1e-9) return null
    return {
      playStartSec: playStart,
      outputDurationSec: sourceDuration / rate,
      sourceStartSec: sourceStart,
      sourceDurationSec: sourceDuration,
      playbackRate: rate,
      reverse: false,
    }
  }

  const rawStart = offset + (duration - (playStart - startTime)) * rate
  const sourceStart = Math.min(bufDur, Math.max(0, rawStart))
  const rawMin = offset + (duration - (playEnd - startTime)) * rate
  const minSource = Math.max(0, rawMin)
  const sourceDuration = Math.min(maxSourceDur, sourceStart - minSource)
  if (sourceDuration <= 1e-9) return null
  return {
    playStartSec: playStart,
    outputDurationSec: sourceDuration / rate,
    sourceStartSec: sourceStart,
    sourceDurationSec: sourceDuration,
    playbackRate: rate,
    reverse: true,
  }
}

const reversedBufferCache = new WeakMap<AudioBuffer, AudioBuffer>()

/** 为倒放片段提供反向缓冲区（按上下文创建并缓存；正向返回原缓冲区） */
export function getPlaybackBuffer(
  ctx: BaseAudioContext,
  buffer: AudioBuffer,
  reverse: boolean,
): AudioBuffer {
  if (!reverse) return buffer
  const cached = reversedBufferCache.get(buffer)
  if (cached) return cached
  const out = ctx.createBuffer(
    buffer.numberOfChannels,
    buffer.length,
    buffer.sampleRate,
  )
  for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
    const src = buffer.getChannelData(ch)
    const dst = out.getChannelData(ch)
    const len = src.length
    for (let i = 0; i < len; i += 1) dst[i] = src[len - 1 - i]!
  }
  reversedBufferCache.set(buffer, out)
  return out
}

/** 将原始缓冲区的 sourceStart 映射为实际调度偏移（倒放时映射到反向缓冲区） */
export function scheduleOffsetForWindow(
  window: ResolvedAudioPlaybackWindow,
  bufferDuration: number,
): number {
  if (!window.reverse) return window.sourceStartSec
  return Math.max(0, bufferDuration - window.sourceStartSec)
}

const preservedBufferCache = new WeakMap<AudioBuffer, Map<string, AudioBuffer>>()

function buildPitchPreservedBuffer(
  ctx: BaseAudioContext,
  source: AudioBuffer,
  window: ResolvedAudioPlaybackWindow,
): AudioBuffer {
  const cacheKey = [
    window.reverse ? 'r' : 'f',
    Math.round(window.sourceStartSec * 10000),
    Math.round(window.sourceDurationSec * 10000),
    Math.round(window.outputDurationSec * 10000),
  ].join('|')
  let map = preservedBufferCache.get(source)
  if (!map) {
    map = new Map()
    preservedBufferCache.set(source, map)
  }
  const cached = map.get(cacheKey)
  if (cached) return cached
  const sampleRate = source.sampleRate
  const sourceLen = Math.max(1, Math.round(window.sourceDurationSec * sampleRate))
  const channels: Float32Array[] = []
  const lowStart = Math.max(
    0,
    window.reverse
      ? window.sourceStartSec - window.sourceDurationSec
      : window.sourceStartSec,
  )
  const baseSample = Math.floor(lowStart * sampleRate)
  for (let ch = 0; ch < source.numberOfChannels; ch += 1) {
    const src = source.getChannelData(ch)
    const data = new Float32Array(sourceLen)
    for (let i = 0; i < sourceLen; i += 1) {
      const srcIndex = window.reverse
        ? baseSample + sourceLen - 1 - i
        : baseSample + i
      data[i] = src[Math.max(0, Math.min(src.length - 1, srcIndex))] ?? 0
    }
    channels.push(data)
  }
  const stretch =
    window.sourceDurationSec > 1e-9
      ? window.outputDurationSec / window.sourceDurationSec
      : 1
  const stretched = timeStretchChannels(channels, stretch)
  const outLen = Math.max(1, stretched[0]?.length ?? 1)
  const out = ctx.createBuffer(source.numberOfChannels, outLen, sampleRate)
  for (let ch = 0; ch < source.numberOfChannels; ch += 1) {
    const data = out.getChannelData(ch)
    const src = stretched[ch]
    if (!src) continue
    const count = Math.min(data.length, src.length)
    data.set(src.subarray(0, count))
  }
  map.set(cacheKey, out)
  return out
}

export interface PreparedAudioPlayback {
  buffer: AudioBuffer
  bufferOffsetSec: number
  bufferDurationSec: number
  playbackRate: number
  preservePitchApplied: boolean
}

/**
 * 统一准备 AudioBufferSourceNode 参数：普通播放走反向缓冲缓存 + playbackRate；
 * 开启保持音调（基础 WSOLA）时预生成变速且音高不变的片段缓冲（playbackRate=1）。
 */
export function prepareAudioPlayback(
  ctx: BaseAudioContext,
  buffer: AudioBuffer,
  window: ResolvedAudioPlaybackWindow,
  preservePitch: boolean,
): PreparedAudioPlayback {
  const rate = window.playbackRate
  if (preservePitch && Math.abs(rate - 1) > 1e-6) {
    const preserved = buildPitchPreservedBuffer(ctx, buffer, window)
    return {
      buffer: preserved,
      bufferOffsetSec: 0,
      bufferDurationSec: preserved.duration,
      playbackRate: 1,
      preservePitchApplied: true,
    }
  }
  return {
    buffer: getPlaybackBuffer(ctx, buffer, window.reverse),
    bufferOffsetSec: scheduleOffsetForWindow(window, buffer.duration),
    bufferDurationSec: window.sourceDurationSec,
    playbackRate: rate,
    preservePitchApplied: false,
  }
}

export type AudioClipPlaybackMapping = Pick<
  AudioClip,
  'startTime' | 'duration' | 'offset' | 'playbackRate' | 'reverse'
>
