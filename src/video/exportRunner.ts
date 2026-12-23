// R2-D：单计划视频导出执行器（批量导出复用同一帧渲染/FFmpeg 作业流程；支持取消）
import type { Project } from '../audio/Clip'
import type { ExportPlan } from './exportPlan'
import { renderExportAudioWav } from './exportAudio'
import { ExportFrameRenderer } from './frameExport'
import type { VisualMediaRuntimeEntry } from '../state/projectStore'

export interface RunVideoExportOptions {
  plan: ExportPlan
  outputPath: string
  /** 已克隆工程快照（不含 AudioBuffer） */
  snapshot: Project
  mediaRuntime: Record<string, VisualMediaRuntimeEntry>
  burnText?: boolean
  reverbEnabled?: boolean
  reverbLevel?: number
  signal?: AbortSignal
  jobId?: string
  onStatus?: (status: string) => void
  onProgress?: (ratio: number) => void
}

export interface RunVideoExportResult {
  outputPath: string
}

function abortError(): Error {
  const err = new Error('操作已取消')
  err.name = 'AbortError'
  return err
}

export async function runVideoExportJob(
  options: RunVideoExportOptions,
): Promise<RunVideoExportResult> {
  const {
    plan,
    outputPath,
    snapshot,
    mediaRuntime,
    burnText = true,
    signal,
    onStatus,
    onProgress,
  } = options
  const jobId =
    options.jobId ?? `export-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const checkAbort = () => {
    if (signal?.aborted) throw abortError()
  }
  let started = false
  let frameRenderer: ExportFrameRenderer | null = null
  try {
    checkAbort()
    let audioWav: ArrayBuffer | undefined
    if (plan.includeAudio && plan.audio.mode === 'aac') {
      onStatus?.('离线渲染时间线音频…')
      onProgress?.(0.01)
      const rendered = await renderExportAudioWav(snapshot, plan, mediaRuntime, {
        reverbEnabled: options.reverbEnabled,
        reverbLevel: options.reverbLevel,
        signal,
        jobId,
        onProgress: (phase, ratio) => {
          if (signal?.aborted) return
          onStatus?.(phase === 'preparing-audio' ? '准备视频内嵌音频…' : '离线渲染时间线音频…')
          if (typeof ratio === 'number') onProgress?.(0.01 + ratio * 0.05)
        },
      })
      if (rendered) audioWav = rendered.wav
    }
    checkAbort()
    onStatus?.('启动 FFmpeg 编码器…')
    onProgress?.(0.06)
    const startedResult = await window.mondo.exportVideoStart(jobId, plan, {
      outputPath,
      ...(audioWav ? { audioWav } : {}),
    })
    if (!startedResult.ok) throw new Error(startedResult.error)
    started = true
    frameRenderer = new ExportFrameRenderer(
      snapshot,
      mediaRuntime,
      plan.video.width,
      plan.video.height,
      { burnText },
    )
    const totalFrames = plan.timing.frameCount
    for (let index = 0; index < totalFrames; index += 1) {
      checkAbort()
      onStatus?.(`逐帧渲染 ${index + 1}/${totalFrames}…`)
      const timeSec = plan.timing.startSec + index / plan.video.fps
      const rgba = await frameRenderer.renderFrame(timeSec, index)
      checkAbort()
      const frameResult = await window.mondo.exportVideoFrame(
        jobId,
        rgba.buffer as ArrayBuffer,
      )
      if (!frameResult.ok) {
        const err = new Error(frameResult.error)
        if (frameResult.cancelled) err.name = 'AbortError'
        throw err
      }
      onProgress?.(0.06 + ((index + 1) / totalFrames) * 0.9)
    }
    frameRenderer.dispose()
    frameRenderer = null
    checkAbort()
    onStatus?.('正在编码并写入目标文件…')
    onProgress?.(0.98)
    const finished = await window.mondo.exportVideoFinish(jobId)
    started = false
    if (!finished.ok) {
      const err = new Error(finished.error)
      if (finished.cancelled) err.name = 'AbortError'
      throw err
    }
    onProgress?.(1)
    return { outputPath: finished.outputPath }
  } catch (err) {
    if (started) {
      try {
        await window.mondo.exportVideoCancel(jobId)
      } catch (cancelError) {
        console.warn('[mondo] 取消导出任务失败:', cancelError)
      }
    }
    throw err
  } finally {
    if (frameRenderer) frameRenderer.dispose()
  }
}
