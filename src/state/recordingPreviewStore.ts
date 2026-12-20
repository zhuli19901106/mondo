import { create } from 'zustand'

/** 录音实时预览（仅内存，不写入工程 schema；停止后由正式 clip 取代）。 */
export interface RecordingPreviewState {
  trackId: string
  startTime: number
  elapsedSec: number
  /** 每个 peak 是一小段输入电平峰值（0..1），用于实时绘制增长波形 */
  peaks: number[]
}

interface RecordingPreviewStore {
  preview: RecordingPreviewState | null
  start: (trackId: string, startTime: number) => void
  setElapsed: (elapsedSec: number) => void
  pushPeak: (peak: number) => void
  clear: () => void
}

export const useRecordingPreviewStore = create<RecordingPreviewStore>((set) => ({
  preview: null,
  start: (trackId, startTime) =>
    set({ preview: { trackId, startTime, elapsedSec: 0, peaks: [] } }),
  setElapsed: (elapsedSec) =>
    set((s) =>
      s.preview
        ? { preview: { ...s.preview, elapsedSec: Math.max(0, elapsedSec) } }
        : {},
    ),
  pushPeak: (peak) =>
    set((s) =>
      s.preview
        ? {
            preview: {
              ...s.preview,
              peaks: [
                ...s.preview.peaks,
                Math.max(0, Math.min(1, Number.isFinite(peak) ? peak : 0)),
              ],
            },
          }
        : {},
    ),
  clear: () => set({ preview: null }),
}))
