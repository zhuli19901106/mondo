// 本地可观测信号：给 AI 助手做“有根据”的混音判断，不依赖外部打分模型。

export interface AudioMetrics {
  duration: number
  sampleRate: number
  channels: number
  peak: number
  peakDb: number
  rms: number
  rmsDb: number
  crestDb: number
  stereoCorrelation: number
  dcOffset: number
  clippedSamples: number
  clipRatio: number
}

function toDb(value: number): number {
  if (!Number.isFinite(value) || value <= 1e-9) return -120
  return Math.round(20 * Math.log10(value) * 100) / 100
}

export function analyzeAudioBuffer(buffer: AudioBuffer): AudioMetrics {
  const channels = buffer.numberOfChannels
  const length = buffer.length
  const left = buffer.getChannelData(0)
  const right = channels > 1 ? buffer.getChannelData(1) : left

  let peak = 0
  let sumL = 0
  let sumR = 0
  let sumLR = 0
  let sumMono = 0
  let clipped = 0
  const count = Math.max(1, length)
  const stereo = channels > 1

  for (let i = 0; i < length; i++) {
    const l = left[i]!
    const r = right[i]!
    const mono = stereo ? (l + r) * 0.5 : l
    peak = Math.max(peak, Math.abs(l), Math.abs(r))
    sumL += l * l
    if (stereo) sumR += r * r
    sumLR += l * r
    sumMono += mono
    if (Math.abs(l) >= 0.999 || Math.abs(r) >= 0.999) clipped++
  }

  const rms = Math.sqrt((sumL + sumR) / (count * (stereo ? 2 : 1)))
  const denom = Math.sqrt(Math.max(1e-12, sumL * sumR))
  const correlation = stereo ? sumLR / denom : 1

  return {
    duration: Math.round(buffer.duration * 1000) / 1000,
    sampleRate: buffer.sampleRate,
    channels,
    peak: Math.round(peak * 10000) / 10000,
    peakDb: toDb(peak),
    rms: Math.round(rms * 10000) / 10000,
    rmsDb: toDb(rms),
    crestDb: Math.round((toDb(peak) - toDb(rms)) * 100) / 100,
    stereoCorrelation: Math.round(correlation * 1000) / 1000,
    dcOffset: Math.round((sumMono / count) * 100000) / 100000,
    clippedSamples: clipped,
    clipRatio: Math.round((clipped / count) * 1000000) / 1000000,
  }
}
