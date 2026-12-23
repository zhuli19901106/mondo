// R2-A：视频内嵌音频提取的共享任务状态（检查器/右键菜单/命令面板共用进度与取消）
import { create } from 'zustand'
import type { MediaJobProgressEvent } from '../api/mediaApi'
import { formatErrorMessage } from './notificationStore'
import { useProjectStore, type ExtractAudioFromVisualClipResult } from './projectStore'
import { getVisualAudioExtractability } from '../video/audioExtractEligibility'

export type VisualAudioExtractionMessageKind = 'success' | 'warning' | 'error' | 'info'

export interface VisualAudioExtractionState {
  jobId: string | null
  clipId: string | null
  busy: boolean
  cancelling: boolean
  statusText: string
  progress: number
  message: string | null
  messageKind: VisualAudioExtractionMessageKind | null
  /** 通过共享状态启动提取（同一时刻只允许一个任务）；返回结果或可读错误 */
  start: (
    clipId: string,
    options?: {
      linkedCopy?: boolean
      mode?: 'split-independent' | 'linked-copy' | 'audio-only'
      targetTrackId?: string | null
      linkedAudioGroupId?: string
    },
  ) => Promise<ExtractAudioFromVisualClipResult>
  cancel: () => Promise<boolean>
  clearMessage: () => void
  handleProgress: (event: MediaJobProgressEvent) => void
}

const STAGE_INFO: Record<
  'preparing' | 'extracting' | 'decoding' | 'adopting' | 'committing',
  { statusText: string; progress: number }
> = {
  preparing: { statusText: '准备提取音频…', progress: 5 },
  extracting: { statusText: '正在提取内嵌音频…', progress: 15 },
  decoding: { statusText: '正在解码音频…', progress: 55 },
  adopting: { statusText: '正在转正为工程音频媒体…', progress: 75 },
  committing: { statusText: '正在写入工程…', progress: 94 },
}

export function describeVisualAudioExtractionProgress(
  event: MediaJobProgressEvent,
  activeJobId: string | null,
): { statusText: string; progress: number } | null {
  if (!activeJobId || event.jobId !== activeJobId || event.operation !== 'extract-audio') {
    return null
  }
  if (event.phase === 'extracting') {
    const ratio =
      typeof event.ratio === 'number' && Number.isFinite(event.ratio)
        ? Math.max(0, Math.min(1, event.ratio))
        : 0
    return {
      statusText: STAGE_INFO.extracting.statusText,
      progress: Math.round(10 + ratio * 35),
    }
  }
  if (event.phase === 'done') return STAGE_INFO.decoding
  if (event.phase === 'adopting') return STAGE_INFO.adopting
  return null
}

let activeJobId: string | null = null
let activeAbortController: AbortController | null = null
let progressUnsubscribe: (() => void) | null = null
let jobSequence = 0

function detachProgressListener(): void {
  if (!progressUnsubscribe) return
  try {
    progressUnsubscribe()
  } catch {
    /* 监听清理失败不影响提取结果 */
  }
  progressUnsubscribe = null
}

export const useVisualAudioExtractionStore = create<VisualAudioExtractionState>((set, get) => ({
  jobId: null,
  clipId: null,
  busy: false,
  cancelling: false,
  statusText: '',
  progress: 0,
  message: null,
  messageKind: null,

  start: async (clipId, options = {}) => {
    if (get().busy) {
      return { ok: false, error: '正在提取音频，请稍候' }
    }
    const projectStore = useProjectStore.getState()
    const clip = projectStore.project.visualClips.find((item) => item.id === clipId) ?? null
    const eligibility = getVisualAudioExtractability(projectStore.project, clip)
    if (!eligibility.ok) {
      const error = eligibility.reason ?? '当前视频片段无法提取音频'
      set({ message: error, messageKind: 'error', clipId })
      return { ok: false, error }
    }
    const jobId = `extract-ui-${clipId}-${Date.now().toString(36)}-${++jobSequence}`
    const controller = new AbortController()
    activeJobId = jobId
    activeAbortController = controller
    detachProgressListener()
    if (typeof window !== 'undefined' && typeof window.mondo?.onMediaJobProgress === 'function') {
      progressUnsubscribe = window.mondo.onMediaJobProgress((event) => {
        get().handleProgress(event)
      })
    }
    set({
      jobId,
      clipId,
      busy: true,
      cancelling: false,
      ...STAGE_INFO.preparing,
      message: null,
      messageKind: null,
    })
    let result: ExtractAudioFromVisualClipResult
    try {
      result = await useProjectStore.getState().extractAudioFromVisualClip(clipId, {
        jobId,
        signal: controller.signal,
        ...(options.linkedCopy ? { linkedCopy: true } : {}),
        ...(options.mode ? { mode: options.mode } : {}),
        ...(options.targetTrackId ? { targetTrackId: options.targetTrackId } : {}),
        ...(options.linkedAudioGroupId ? { linkedAudioGroupId: options.linkedAudioGroupId } : {}),
        onStage: (stage) => {
          if (activeJobId !== jobId || controller.signal.aborted) return
          const info = STAGE_INFO[stage]
          set((current) => ({
            statusText: info.statusText,
            progress: Math.max(current.progress, info.progress),
          }))
        },
      })
    } catch (err) {
      result = { ok: false, error: formatErrorMessage(err) }
    }
    const aborted = controller.signal.aborted
    const canceled = aborted || (!result.ok && /取消/.test(result.error ?? ''))
    if (!result.ok && canceled) {
      result = { ok: false, error: '已取消提取音频' }
    }
    const superseded = activeJobId !== jobId
    if (!superseded) {
      activeJobId = null
      activeAbortController = null
      detachProgressListener()
      if (result.ok) {
        set({
          busy: false,
          cancelling: false,
          statusText: '提取完成',
          progress: 100,
          message: result.warning
            ? `${result.warning}${result.mutedOriginal ? '；已提取音频片段并静音原视频内嵌音频' : '；已复制音频片段并保留原视频声音（导出时可能双声）'}`
            : result.mutedOriginal
              ? '已提取音频片段，并静音原视频内嵌音频'
              : '已复制音频片段；原视频声音保留（导出时可能双声）',
          messageKind: result.warning ? 'warning' : result.mutedOriginal ? 'success' : 'warning',
        })
      } else {
        set({
          busy: false,
          cancelling: false,
          statusText: canceled ? '已取消提取音频' : '提取音频失败',
          progress: canceled ? get().progress : 100,
          message: canceled ? '已取消提取音频' : result.error ?? '提取音频失败',
          messageKind: canceled ? 'info' : 'error',
        })
      }
    }
    return result
  },

  cancel: async () => {
    const current = get()
    if (!current.busy || !current.jobId) return false
    const jobId = current.jobId
    set({
      cancelling: true,
      statusText: '正在取消提取音频…',
    })
    const controller = activeAbortController
    try {
      controller?.abort()
    } catch {
      /* AbortController.abort 不应抛错 */
    }
    let mainCanceled = false
    try {
      if (typeof window !== 'undefined' && typeof window.mondo?.cancelMediaJob === 'function') {
        mainCanceled = await window.mondo.cancelMediaJob(jobId)
      }
    } catch {
      mainCanceled = false
    }
    return mainCanceled || controller?.signal.aborted === true
  },

  clearMessage: () => set({ message: null, messageKind: null }),

  handleProgress: (event) => {
    const current = get()
    const next = describeVisualAudioExtractionProgress(event, current.jobId)
    if (!next || !current.busy || current.cancelling) return
    set((state) => ({
      statusText: next.statusText,
      progress: Math.max(state.progress, next.progress),
    }))
  },
}))

/** 仅测试用：重置模块级活动任务引用与状态 */
export function resetVisualAudioExtractionStoreForTests(): void {
  try {
    activeAbortController?.abort()
  } catch {
    /* ignore */
  }
  activeJobId = null
  activeAbortController = null
  detachProgressListener()
  useVisualAudioExtractionStore.setState({
    jobId: null,
    clipId: null,
    busy: false,
    cancelling: false,
    statusText: '',
    progress: 0,
    message: null,
    messageKind: null,
  })
}
