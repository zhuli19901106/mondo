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

export interface LoudnessMetrics extends AudioMetrics {
  /** ITU-R BS.1770 风格近似 LUFS（未做完整 K-weighting 门限，仅本地估算，非认证） */
  lufsApprox: number
  /** 明确标注：非认证响度估算 */
  lufsApproxCertified: false
}

export interface ProjectLoudnessSummary {
  peakDb: number
  rmsDb: number
  lufsApprox: number
  clippedSamples: number
  clipCount: number
  certified: false
}

/**
 * 本地响度分析：在既有 RMS/峰值指标上追加近似 LUFS。
 * 公式：-0.691 + 10*log10(各声道均方均值)，不实现完整 BS.1770 K-weighting/门限，明确非认证。
 */
export function analyzeAudioLoudness(buffer: AudioBuffer): LoudnessMetrics {
  const metrics = analyzeAudioBuffer(buffer)
  const channels = Math.max(1, buffer.numberOfChannels)
  const length = Math.max(1, buffer.length)
  let totalSquare = 0
  for (let ch = 0; ch < buffer.numberOfChannels; ch += 1) {
    const data = buffer.getChannelData(ch)
    let sum = 0
    for (let i = 0; i < data.length; i += 1) sum += data[i]! * data[i]!
    totalSquare += sum
  }
  const meanSquare = totalSquare / (length * channels)
  const lufsApprox =
    meanSquare <= 1e-12 ? -120 : Math.round((-0.691 + 10 * Math.log10(meanSquare)) * 10) / 10
  return { ...metrics, lufsApprox, lufsApproxCertified: false }
}

/** 导出前/面板提示用：汇总工程内所有已绑定缓冲区的音频片段响度（非认证近似） */
export function summarizeProjectLoudness(project: {
  clips: Array<{ kind: string; buffer?: AudioBuffer }>
}): ProjectLoudnessSummary | null {
  let peakDb = -120
  let rmsDb = -120
  let lufsApprox = -120
  let clippedSamples = 0
  let count = 0
  for (const clip of project.clips) {
    if (clip.kind !== 'audio' || !clip.buffer) continue
    const metrics = analyzeAudioLoudness(clip.buffer)
    if (count === 0) {
      peakDb = metrics.peakDb
      rmsDb = metrics.rmsDb
      lufsApprox = metrics.lufsApprox
    } else {
      peakDb = Math.max(peakDb, metrics.peakDb)
      rmsDb = Math.max(rmsDb, metrics.rmsDb)
      lufsApprox = Math.max(lufsApprox, metrics.lufsApprox)
    }
    clippedSamples += metrics.clippedSamples
    count += 1
  }
  if (count === 0) return null
  return {
    peakDb: Math.round(peakDb * 100) / 100,
    rmsDb: Math.round(rmsDb * 100) / 100,
    lufsApprox: Math.round(lufsApprox * 10) / 10,
    clippedSamples,
    clipCount: count,
    certified: false,
  }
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
