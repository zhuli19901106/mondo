// 录音预览分块器（Audition 风格）：不在每个音频处理块上刷新 UI，
// 而是累积到固定时长的录音块后一次性产出该块峰值与结束时间，供波形/滚动跟进。
export const RECORDING_BLOCK_SEC = 0.25

export interface RecordingPreviewBlock {
  /** 已累计录制的时长（按实际采样数计算，块边界对齐） */
  elapsedSec: number
  /** 本块内所有声道绝对值峰值（0..1） */
  peak: number
}

export interface RecordingPreviewBlockGate {
  /** 推入一块 PCM 数据；累计满一个预览块时返回该块信息，否则返回 null */
  push(channels: ArrayLike<ArrayLike<number>>): RecordingPreviewBlock | null
}

export function createRecordingPreviewBlockGate(
  sampleRate: number,
): RecordingPreviewBlockGate {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000
  const targetSamples = Math.max(1, Math.round(rate * RECORDING_BLOCK_SEC))
  let blockSamples = 0
  let capturedSamples = 0
  let blockPeak = 0
  return {
    push(channels) {
      if (!channels || channels.length === 0) return null
      const first = channels[0]
      const len = first ? first.length : 0
      if (len <= 0) return null
      for (let c = 0; c < channels.length; c++) {
        const channel = channels[c]
        if (!channel) continue
        for (let i = 0; i < channel.length; i++) {
          const v = channel[i]!
          const a = v < 0 ? -v : v
          if (a > blockPeak) blockPeak = a
        }
      }
      blockSamples += len
      capturedSamples += len
      if (blockSamples < targetSamples) return null
      const block: RecordingPreviewBlock = {
        elapsedSec: capturedSamples / rate,
        peak: Math.max(0, Math.min(1, Number.isFinite(blockPeak) ? blockPeak : 0)),
      }
      blockSamples = 0
      blockPeak = 0
      return block
    },
  }
}
