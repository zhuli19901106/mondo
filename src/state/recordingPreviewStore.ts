import { create } from 'zustand'

/** 录音分块预览（仅内存，不写入工程 schema；停止后由正式 clip 取代）。 */
export interface RecordingPreviewState {
  trackId: string
  startTime: number
  elapsedSec: number
  /** 每个 peak 对应一个约 250ms 的录音块峰值（0..1），用于分块绘制增长波形 */
  peaks: number[]
  /** 该轨每提交一个录音块自增，供编排区“每块滚动跟进”订阅 */
  blockSeq: number
}

interface RecordingPreviewStore {
  /** 按轨道 id 索引的多轨录音预览 */
  previews: Record<string, RecordingPreviewState>
  start: (trackId: string, startTime: number) => void
  /** 一个录音块录制完成后提交：同时更新该轨块峰值、已录时长与块序号（一次 store 更新） */
  commitBlock: (trackId: string, elapsedSec: number, peak: number) => void
  clear: () => void
}

export const useRecordingPreviewStore = create<RecordingPreviewStore>((set) => ({
  previews: {},
  start: (trackId, startTime) =>
    set((s) => ({
      previews: {
        ...s.previews,
        [trackId]: { trackId, startTime, elapsedSec: 0, peaks: [], blockSeq: 0 },
      },
    })),
  commitBlock: (trackId, elapsedSec, peak) =>
    set((s) => {
      const current = s.previews[trackId]
      if (!current) return {}
      return {
        previews: {
          ...s.previews,
          [trackId]: {
            ...current,
            elapsedSec: Math.max(
              0,
              Number.isFinite(elapsedSec) ? elapsedSec : current.elapsedSec,
            ),
            peaks: [
              ...current.peaks,
              Math.max(0, Math.min(1, Number.isFinite(peak) ? peak : 0)),
            ],
            blockSeq: current.blockSeq + 1,
          },
        },
      }
    }),
  clear: () => set({ previews: {} }),
}))
