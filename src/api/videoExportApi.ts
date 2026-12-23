// R2-A：视频导出 IPC 共享类型（渲染进程 / preload / 主进程）
import type { ExportFfmpegPlan } from '../video/exportContract'

export interface VideoExportStartRequest {
  outputPath: string
  /** 离线渲染 PCM WAV（完整 48k/stereo）；计划无音轨时省略 */
  audioWav?: ArrayBuffer
}

export type VideoExportStartResult = { ok: true } | { ok: false; error: string }

export type VideoExportFrameResult =
  | { ok: true }
  | { ok: false; error: string; cancelled?: boolean }

export type VideoExportFinishResult =
  | { ok: true; outputPath: string }
  | { ok: false; error: string; cancelled?: boolean }

export interface VideoExportJobSummary {
  plan: ExportFfmpegPlan
  outputPath: string
}
