import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const projectState = vi.hoisted(() => ({
  project: null as unknown,
  extractAudioFromVisualClip: vi.fn(),
}))

vi.mock('../projectStore', () => ({
  useProjectStore: {
    getState: () => projectState,
  },
}))

import {
  describeVisualAudioExtractionProgress,
  resetVisualAudioExtractionStoreForTests,
  useVisualAudioExtractionStore,
} from '../visualAudioExtractionStore'

function makeProject() {
  return {
    visualTracks: [{ id: 'vt_main', name: 'Main', locked: false }],
    visualClips: [
      {
        id: 'vc_video',
        kind: 'video',
        name: 'clip.mp4',
        trackId: 'vt_main',
        mediaId: 'm_video',
        locked: false,
      },
    ],
    media: {
      m_video: {
        id: 'm_video',
        kind: 'video',
        name: 'clip.mp4',
        video: { width: 640, height: 360, hasAudio: true },
      },
    },
    tracks: [],
    clips: [],
  }
}

let progressCallback: ((event: Record<string, unknown>) => void) | null = null
let progressUnsubscribe: ReturnType<typeof vi.fn>
let cancelMediaJob: ReturnType<typeof vi.fn>
let originalWindow: unknown

beforeEach(() => {
  resetVisualAudioExtractionStoreForTests()
  projectState.project = makeProject()
  projectState.extractAudioFromVisualClip.mockReset()
  progressCallback = null
  progressUnsubscribe = vi.fn()
  cancelMediaJob = vi.fn(async () => true)
  originalWindow = (globalThis as unknown as { window?: unknown }).window
  ;(globalThis as unknown as { window: unknown }).window = {
    mondo: {
      onMediaJobProgress: vi.fn((cb: (event: Record<string, unknown>) => void) => {
        progressCallback = cb
        return progressUnsubscribe
      }),
      cancelMediaJob,
    },
  }
})

afterEach(() => {
  resetVisualAudioExtractionStoreForTests()
  ;(globalThis as unknown as { window: unknown }).window = originalWindow
})

describe('R2-A visual audio extraction shared job store', () => {
  it('describes extraction phase progress and ignores unrelated jobs/operations', () => {
    expect(
      describeVisualAudioExtractionProgress(
        { jobId: 'j1', operation: 'extract-audio', phase: 'extracting', ratio: 0 },
        'j1',
      ),
    ).toMatchObject({ progress: 10 })
    expect(
      describeVisualAudioExtractionProgress(
        { jobId: 'j1', operation: 'extract-audio', phase: 'extracting', ratio: 0.5 },
        'j1',
      ),
    ).toMatchObject({ progress: 28 })
    expect(
      describeVisualAudioExtractionProgress(
        { jobId: 'j1', operation: 'extract-audio', phase: 'done' },
        'j1',
      ),
    ).toMatchObject({ progress: 55 })
    expect(
      describeVisualAudioExtractionProgress(
        { jobId: 'j1', operation: 'extract-audio', phase: 'adopting' },
        'j1',
      ),
    ).toMatchObject({ progress: 75 })
    expect(
      describeVisualAudioExtractionProgress(
        { jobId: 'other', operation: 'extract-audio', phase: 'adopting' },
        'j1',
      ),
    ).toBeNull()
    expect(
      describeVisualAudioExtractionProgress(
        { jobId: 'j1', operation: 'proxy', phase: 'adopting' },
        'j1',
      ),
    ).toBeNull()
  })

  it('tracks stages/progress and reports split-independent success', async () => {
    const seen: Array<{ status: string; progress: number }> = []
    const unsubscribe = useVisualAudioExtractionStore.subscribe((state) => {
      if (state.busy) seen.push({ status: state.statusText, progress: state.progress })
    })
    projectState.extractAudioFromVisualClip.mockImplementationOnce(
      async (_clipId: string, options: { jobId: string; onStage: (stage: string) => void }) => {
        options.onStage('extracting')
        progressCallback?.({
          jobId: options.jobId,
          operation: 'extract-audio',
          phase: 'extracting',
          ratio: 0.5,
        })
        progressCallback?.({
          jobId: options.jobId,
          operation: 'extract-audio',
          phase: 'done',
        })
        options.onStage('decoding')
        options.onStage('adopting')
        options.onStage('committing')
        return {
          ok: true,
          mutedOriginal: true,
          audioClipId: 'clip_audio',
          trackId: 'track_audio',
        }
      },
    )

    const result = await useVisualAudioExtractionStore.getState().start('vc_video')
    unsubscribe()
    expect(result).toMatchObject({ ok: true, mutedOriginal: true })
    expect(projectState.extractAudioFromVisualClip).toHaveBeenCalledTimes(1)
    const callOptions = projectState.extractAudioFromVisualClip.mock.calls[0]![1] as {
      jobId: string
      signal: AbortSignal
      onStage: (stage: string) => void
    }
    expect(callOptions.jobId).toMatch(/^extract-ui-vc_video-/)
    expect(callOptions.signal.aborted).toBe(false)
    expect(seen.some((item) => item.status.includes('正在解码音频'))).toBe(true)
    expect(seen.some((item) => item.status.includes('正在转正'))).toBe(true)
    expect(seen.some((item) => item.status.includes('正在写入工程'))).toBe(true)
    expect(Math.max(...seen.map((item) => item.progress))).toBeGreaterThanOrEqual(94)
    const finalState = useVisualAudioExtractionStore.getState()
    expect(finalState).toMatchObject({
      busy: false,
      cancelling: false,
      progress: 100,
      message: '已提取音频片段，并静音原视频内嵌音频',
      messageKind: 'success',
    })
    expect(progressUnsubscribe).toHaveBeenCalledTimes(1)
  })

  it('supports linked-copy warning, duplicate-start rejection and error messages', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    projectState.extractAudioFromVisualClip.mockImplementationOnce(async (_clipId, options) => {
      await gate
      expect(options.linkedCopy).toBe(true)
      expect(options.targetTrackId).toBe('track_existing')
      return { ok: true, mutedOriginal: false }
    })
    const pending = useVisualAudioExtractionStore.getState().start('vc_video', {
      linkedCopy: true,
      targetTrackId: 'track_existing',
    })
    await Promise.resolve()
    expect(await useVisualAudioExtractionStore.getState().start('vc_video')).toEqual({
      ok: false,
      error: '正在提取音频，请稍候',
    })
    expect(projectState.extractAudioFromVisualClip).toHaveBeenCalledTimes(1)
    release()
    await pending
    expect(useVisualAudioExtractionStore.getState()).toMatchObject({
      busy: false,
      message: '已复制音频片段；原视频声音保留（导出时可能双声）',
      messageKind: 'warning',
    })

    projectState.extractAudioFromVisualClip.mockImplementationOnce(async () => ({
      ok: false,
      error: '该视频没有内嵌音频',
    }))
    const failed = await useVisualAudioExtractionStore.getState().start('vc_video')
    expect(failed).toEqual({ ok: false, error: '该视频没有内嵌音频' })
    expect(useVisualAudioExtractionStore.getState()).toMatchObject({
      busy: false,
      message: '该视频没有内嵌音频',
      messageKind: 'error',
    })
  })

  it('cancels an active extraction via AbortSignal and cancelMediaJob, normalizing to a readable result', async () => {
    let startedJobId = ''
    projectState.extractAudioFromVisualClip.mockImplementationOnce(
      (_clipId: string, options: { jobId: string; signal: AbortSignal; onStage: (stage: string) => void }) => {
        startedJobId = options.jobId
        options.onStage('extracting')
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(new Error('操作已取消')))
        })
      },
    )
    const pending = useVisualAudioExtractionStore.getState().start('vc_video')
    await Promise.resolve()
    expect(useVisualAudioExtractionStore.getState().busy).toBe(true)

    const canceled = await useVisualAudioExtractionStore.getState().cancel()
    expect(canceled).toBe(true)
    expect(cancelMediaJob).toHaveBeenCalledWith(startedJobId)
    const result = await pending
    expect(result).toEqual({ ok: false, error: '已取消提取音频' })
    const state = useVisualAudioExtractionStore.getState()
    expect(state).toMatchObject({
      busy: false,
      cancelling: false,
      statusText: '已取消提取音频',
      message: '已取消提取音频',
      messageKind: 'info',
    })
    expect(progressUnsubscribe).toHaveBeenCalledTimes(1)
    expect(await useVisualAudioExtractionStore.getState().cancel()).toBe(false)
  })

  it('rejects ineligible clips before starting a job and clearMessage resets result', async () => {
    projectState.project = {
      ...makeProject(),
      visualClips: [{ ...makeProject().visualClips[0], kind: 'image' }],
    }
    const result = await useVisualAudioExtractionStore.getState().start('vc_video')
    expect(result).toMatchObject({ ok: false, error: '只有视频片段可以提取音频' })
    expect(projectState.extractAudioFromVisualClip).not.toHaveBeenCalled()
    expect(useVisualAudioExtractionStore.getState().message).toBe('只有视频片段可以提取音频')
    useVisualAudioExtractionStore.getState().clearMessage()
    expect(useVisualAudioExtractionStore.getState().message).toBeNull()
  })
})
