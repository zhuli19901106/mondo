// R0-BN / R5.8：音频片段离线变速变调（纯函数）。
// - timeStretchChannels：WSOLA 风格波形相似重叠相加，改变时长保持音高；
// - resampleToLength：线性插值重采样；
// - processTimePitch：组合 timeStretch + resample，实现半音变调（保持时长）与时间伸缩（保持音高）。
// 纯离线处理，不依赖 AudioContext；调用方把 Float32Array[] 包装回 AudioBuffer。

export const MIN_TIME_TRANSFORM_SEMITONES = -12
export const MAX_TIME_TRANSFORM_SEMITONES = 12
export const MIN_TIME_STRETCH = 0.5
export const MAX_TIME_STRETCH = 2

export interface TimeTransformOptions {
  /** 半音变调，-12..12（+12 升高一个八度） */
  semitones: number
  /** 时间伸缩倍率，0.5..2（2 = 时长加倍，音高不变） */
  stretch: number
}

export function normalizeTimeTransformOptions(
  input: Partial<TimeTransformOptions> | null | undefined,
): TimeTransformOptions {
  const rawSemitones = Number(input?.semitones ?? 0)
  const rawStretch = Number(input?.stretch ?? 1)
  const semitones = Number.isFinite(rawSemitones)
    ? Math.max(MIN_TIME_TRANSFORM_SEMITONES, Math.min(MAX_TIME_TRANSFORM_SEMITONES, rawSemitones))
    : 0
  const stretch = Number.isFinite(rawStretch)
    ? Math.max(MIN_TIME_STRETCH, Math.min(MAX_TIME_STRETCH, rawStretch))
    : 1
  return { semitones, stretch }
}

export function timeTransformDurations(
  durationSec: number,
  input: Partial<TimeTransformOptions> | null | undefined,
): { sourceSec: number; targetSec: number; pitchRatio: number } {
  const { semitones, stretch } = normalizeTimeTransformOptions(input)
  const safeSource = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0
  return {
    sourceSec: safeSource,
    targetSec: safeSource * stretch,
    pitchRatio: Math.pow(2, semitones / 12),
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function cloneChannels(channels: readonly Float32Array[]): Float32Array[] {
  return channels.map((channel) => new Float32Array(channel))
}

/** 线性插值重采样到指定输出长度（不改变输入）。 */
export function resampleToLength(
  channels: readonly Float32Array[],
  outLength: number,
): Float32Array[] {
  const target = Math.max(1, Math.floor(outLength))
  if (channels.length === 0) return []
  const inLen = channels[0]?.length ?? 0
  if (inLen === 0) return channels.map(() => new Float32Array(target))
  if (target === inLen) return cloneChannels(channels)
  const ratio = inLen / target
  return channels.map((channel) => {
    const out = new Float32Array(target)
    for (let i = 0; i < target; i++) {
      const srcPos = i * ratio
      const i0 = Math.floor(srcPos)
      const i1 = Math.min(inLen - 1, i0 + 1)
      const frac = srcPos - i0
      const a = channel[i0] ?? 0
      const b = channel[i1] ?? a
      out[i] = a + (b - a) * frac
    }
    return out
  })
}

/**
 * WSOLA 时间伸缩：输出长度 ≈ 输入长度 × stretch，尽量保持音高/频谱。
 * 帧长 1024 / 合成 hop 512 (Hann 50% overlap-add)，每帧在 nominal 分析位置附近
 * 以第一声道与上一帧尾部做归一化互相关搜索，选相位最相似片段后再叠加。
 */
export function timeStretchChannels(
  channels: readonly Float32Array[],
  stretch: number,
): Float32Array[] {
  if (channels.length === 0) return []
  const ratio = clamp(Number.isFinite(stretch) ? stretch : 1, 0.25, 4)
  const inLen = channels[0]?.length ?? 0
  if (inLen === 0) return channels.map(() => new Float32Array(0))
  const outLen = Math.max(1, Math.round(inLen * ratio))
  if (Math.abs(ratio - 1) < 1e-6) return cloneChannels(channels)
  if (inLen < 64) return resampleToLength(channels, outLen)

  const frame = 1024
  const hop = 512
  const analysisHop = hop / ratio
  const searchRadius = Math.min(
    256,
    Math.max(32, Math.round(Math.abs(analysisHop - hop)) + 16),
  )
  const window = new Float32Array(frame)
  for (let n = 0; n < frame; n++) {
    window[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / frame)
  }
  const allocLen = outLen + frame
  const outputs = channels.map(() => new Float32Array(allocLen))
  const windowSum = new Float32Array(allocLen)
  const reference = channels[0]!
  const correlationStep = 2
  let prevStart = 0
  let frameIndex = 0
  for (let outPos = 0; outPos < outLen; outPos += hop, frameIndex++) {
    const nominal = Math.round(frameIndex * analysisHop)
    let chosen = nominal
    if (frameIndex > 0) {
      const minStart = Math.max(0, nominal - searchRadius)
      const maxStart = Math.max(minStart, Math.min(inLen - 1, nominal + searchRadius))
      const refStart = Math.min(inLen - 1, prevStart + hop)
      let bestScore = -Infinity
      for (let candidate = minStart; candidate <= maxStart; candidate += correlationStep) {
        let dot = 0
        let normRef = 0
        let normCand = 0
        for (let n = 0; n < hop; n += correlationStep) {
          const a = reference[refStart + n] ?? 0
          const b = reference[candidate + n] ?? 0
          dot += a * b
          normRef += a * a
          normCand += b * b
        }
        const score = dot / Math.sqrt(normRef * normCand + 1e-9)
        if (score > bestScore) {
          bestScore = score
          chosen = candidate
        }
      }
    }
    chosen = clamp(chosen, 0, Math.max(0, inLen - 1))
    for (let c = 0; c < channels.length; c++) {
      const src = channels[c]!
      const dst = outputs[c]!
      for (let n = 0; n < frame; n++) {
        const index = chosen + n
        if (index >= inLen) break
        dst[outPos + n] += (src[index] ?? 0) * window[n]!
      }
    }
    for (let n = 0; n < frame; n++) windowSum[outPos + n] += window[n]!
    prevStart = chosen
  }
  return outputs.map((dst) => {
    const trimmed = new Float32Array(outLen)
    for (let i = 0; i < outLen; i++) {
      const sum = windowSum[i] ?? 0
      trimmed[i] = sum > 1e-4 ? (dst[i] ?? 0) / sum : 0
    }
    return trimmed
  })
}

/**
 * 组合变速变调：最终时长 = 输入时长 × stretch，音高倍率 = 2^(semitones/12)。
 * 实现为先按 stretch×pitchRatio 做 WSOLA（保持音高），再重采样回目标时长（施加音高倍率）。
 */
export function processTimePitch(
  channels: readonly Float32Array[],
  input: Partial<TimeTransformOptions> | null | undefined,
): Float32Array[] {
  if (channels.length === 0) return []
  const { semitones, stretch } = normalizeTimeTransformOptions(input)
  const inLen = channels[0]?.length ?? 0
  if (inLen === 0) return channels.map(() => new Float32Array(0))
  const pitchRatio = Math.pow(2, semitones / 12)
  const targetLength = Math.max(1, Math.round(inLen * stretch))
  if (Math.abs(pitchRatio - 1) < 1e-6) {
    if (Math.abs(stretch - 1) < 1e-6) return cloneChannels(channels)
    return timeStretchChannels(channels, stretch)
  }
  const stretched = timeStretchChannels(channels, stretch * pitchRatio)
  return resampleToLength(stretched, targetLength)
}
