// R2-B5：基础批量导出计划接口预留（模块层纯函数，不扩展 UI 队列）
import type { Project } from '../audio/Clip'
import {
  buildExportPlan,
  computeSequenceEndFrame,
  exportRangeFromSeconds,
  sequenceEndSec,
  type ExportAudioMode,
  type ExportHardwareMode,
  type ExportPlan,
} from './exportPlan'

export interface ExportPresetSpec {
  id: string
  label: string
  height: number
  fps: number
  quality: 'crf' | 'bitrate'
  crf?: number
  bitrateKbps?: number
}

export interface BatchExportOptions {
  audioMode?: ExportAudioMode
  hardware?: ExportHardwareMode
  fromPlayheadSec?: number
}

export interface BatchExportItemPlan {
  preset: ExportPresetSpec
  plan: ExportPlan
}

export const BUILTIN_EXPORT_PRESETS: readonly ExportPresetSpec[] = [
  {
    id: 'high1080',
    label: '1080p30 高质量',
    height: 1080,
    fps: 30,
    quality: 'crf',
    crf: 18,
  },
  {
    id: 'fast720',
    label: '720p30 快速分享',
    height: 720,
    fps: 30,
    quality: 'crf',
    crf: 23,
  },
  {
    id: 'smooth60',
    label: '1080p60 流畅',
    height: 1080,
    fps: 60,
    quality: 'crf',
    crf: 20,
  },
  {
    id: 'small360',
    label: '360p 预览小样',
    height: 360,
    fps: 30,
    quality: 'crf',
    crf: 28,
  },
]

/** 为多个预设生成独立 ExportPlan（单个失败会抛出 ExportPlanError，由调用方处理） */
export function buildBatchExportPlans(
  project: Project,
  presets: readonly ExportPresetSpec[] = BUILTIN_EXPORT_PRESETS,
  options: BatchExportOptions = {},
): BatchExportItemPlan[] {
  const sequenceFps = project.canvas.frameRate > 0 ? project.canvas.frameRate : 30
  const range =
    options.fromPlayheadSec !== undefined && Number.isFinite(options.fromPlayheadSec)
      ? exportRangeFromSeconds(
          Math.max(0, options.fromPlayheadSec),
          sequenceEndSec(project),
          sequenceFps,
          computeSequenceEndFrame(project),
        )
      : null
  const qualityFor = (
    preset: ExportPresetSpec,
  ): { mode: 'crf'; crf: number } | { mode: 'bitrate'; bitrateKbps: number } =>
    preset.quality === 'bitrate'
      ? { mode: 'bitrate', bitrateKbps: preset.bitrateKbps ?? 8000 }
      : { mode: 'crf', crf: preset.crf ?? 18 }
  return presets.map((preset) => ({
    preset,
    plan: buildExportPlan(project, {
      ...(range ? { range } : {}),
      height: preset.height,
      fps: preset.fps,
      quality: qualityFor(preset),
      audioMode: options.audioMode ?? 'auto',
      hardware: options.hardware ?? 'off',
    }),
  }))
}

export function batchPlanFileNameHints(
  items: readonly BatchExportItemPlan[],
): string[] {
  return items.map((item) => {
    const base = item.plan.fileNameHint.replace(/\.mp4$/i, '')
    return `${base}-${item.preset.id}.mp4`
  })
}
