// R2-A：导出计划（纯函数）。冻结默认：MP4 / H.264 yuv420p 软件编码 / CRF18 或码率 /
// AAC 192k 48k stereo（有音频对象时；否则无音轨）/ 全序列范围不加尾部静音 / 精确导出帧数与采样数。

import type { Project } from '../audio/Clip'
import { isAudioClip, isMidiClip } from '../audio/Clip'
import { frameOf } from './timebase'
import type { SourceMedia, PrecompDefinition } from './model'
import type { VisualClip, VisualTrack } from './model'
import { collectVisualAudioClips } from './precomps'
import { ExportPlanError } from './exportContract'

export { ExportPlanError, buildExportFfmpegArgs } from './exportContract'
export type { ExportFfmpegQuality } from './exportContract'

export type ExportQualityMode = 'crf' | 'bitrate'
export type ExportAudioMode = 'auto' | 'aac' | 'none'
export type ExportHardwareMode = 'off' | 'auto' | 'prefer'

export interface ExportQualityCrf {
  mode: 'crf'
  crf: number
}

export interface ExportQualityBitrate {
  mode: 'bitrate'
  bitrateKbps: number
}

export type ExportVideoQuality = ExportQualityCrf | ExportQualityBitrate

export interface ExportVideoPlan {
  width: number
  height: number
  fps: number
  codec: 'h264'
  /** R2-0 冻结默认 preset=medium（如需编码速度/体积调整在导出对话框后续扩展） */
  preset: string
  quality: ExportVideoQuality
  pixelFormat: 'yuv420p'
  hardware: ExportHardwareMode
}

export interface ExportAudioPlan {
  mode: 'aac' | 'none'
  bitrateKbps: number
  sampleRate: number
  channels: 2
}

export interface ExportTimingPlan {
  startSec: number
  endSec: number
  durationSec: number
  frameCount: number
  audioSampleCount: number
}

export interface ExportPlan {
  format: 'mp4'
  outputPath?: string
  /** 序列时间线帧范围（按 sequenceFps 网格） */
  range: { startFrame: number; endFrame: number }
  sequenceFps: number
  timing: ExportTimingPlan
  video: ExportVideoPlan
  audio: ExportAudioPlan
  includeAudio: boolean
  background: string
  fileNameHint: string
}

export interface ExportPlanOptions {
  outputPath?: string
  range?: { startFrame: number; endFrame: number } | null
  width?: number
  height?: number
  fps?: number
  quality?: { mode?: 'crf' | 'bitrate'; crf?: number; bitrateKbps?: number } | null
  audioMode?: ExportAudioMode
  audioBitrateKbps?: number
  audioSampleRate?: number
  includeAudio?: boolean
  background?: string
  fileNameHint?: string
  hardware?: ExportHardwareMode
  preset?: string
}

type ProjectAudioLike = Pick<Project, 'clips' | 'tracks' | 'media' | 'canvas'> & {
  visualClips?: VisualClip[]
  visualTracks?: VisualTrack[]
  precomps?: PrecompDefinition[]
  canvas?: Project['canvas']
}

function finitePositive(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function snapEven(value: number, min = 16, max = 7680): number {
  return Math.min(max, Math.max(min, Math.round(value / 2) * 2))
}

/** 序列全部内容结束时间（秒）：旧音频/MIDI 片段 + 视觉片段最大值。 */
export function sequenceEndSec(project: Pick<ProjectAudioLike, 'clips' | 'visualClips'>): number {
  let maxEnd = 0
  for (const clip of project.clips ?? []) {
    const end = clip.startTime + clip.duration
    if (Number.isFinite(end) && end > maxEnd) maxEnd = end
  }
  for (const clip of project.visualClips ?? []) {
    const end = clip.startTime + clip.duration
    if (Number.isFinite(end) && end > maxEnd) maxEnd = end
  }
  return maxEnd
}

/** 默认全序列导出结束帧（canvas fps 帧网格，向上取整确保包含非整帧音频尾部）。 */
export function computeSequenceEndFrame(project: ProjectAudioLike): number {
  const fps = finitePositive(project.canvas?.frameRate, 30)
  const endSec = sequenceEndSec(project)
  if (endSec <= 0) return 0
  return Math.max(1, Math.ceil(endSec * fps - 1e-6))
}

/** 范围 [startSec,endSec) 内是否存在音频对象（音频/MIDI/未静音且含音轨的视频片段）。 */
export function hasAudibleAudioInRange(
  project: ProjectAudioLike,
  startSec: number,
  endSec: number,
): boolean {
  const overlaps = (start: number, duration: number): boolean =>
    duration > 0 && start < endSec && start + duration > startSec
  for (const clip of project.clips ?? []) {
    if (isAudioClip(clip) && overlaps(clip.startTime, clip.duration)) return true
    if (isMidiClip(clip) && clip.notes.length > 0 && overlaps(clip.startTime, clip.duration)) {
      return true
    }
  }
  for (const clip of collectVisualAudioClips(project)) {
    if (clip.kind !== 'video') continue
    if (clip.audio?.muted === true) continue
    if (!overlaps(clip.startTime, clip.duration)) continue
    const media: SourceMedia | undefined = project.media?.[clip.mediaId]
    if (media?.kind === 'video' && media.video?.hasAudio === false) continue
    // 缺少媒体元数据时保持保守：只要视频片段未静音且可能有音轨就保留音轨计划
    return true
  }
  return false
}

export function buildExportPlan(project: ProjectAudioLike, options: ExportPlanOptions = {}): ExportPlan {
  const sequenceFps = finitePositive(project.canvas?.frameRate, 30)
  const sequenceEndFrame = computeSequenceEndFrame(project)
  if (sequenceEndFrame <= 0) {
    throw new ExportPlanError('EMPTY_TIMELINE', '时间线为空，没有可导出的内容')
  }
  let startFrame = 0
  let endFrame = sequenceEndFrame
  if (options.range) {
    if (
      !Number.isInteger(options.range.startFrame) ||
      !Number.isInteger(options.range.endFrame)
    ) {
      throw new ExportPlanError('INVALID_RANGE', '导出范围必须使用整数帧')
    }
    startFrame = options.range.startFrame
    endFrame = options.range.endFrame
    if (startFrame < 0 || endFrame <= startFrame) {
      throw new ExportPlanError('INVALID_RANGE', '导出范围无效：起点不能为负且终点必须大于起点')
    }
    if (startFrame >= sequenceEndFrame) {
      throw new ExportPlanError('RANGE_OUT_OF_BOUNDS', '导出起点超出序列末尾')
    }
    if (endFrame > sequenceEndFrame) {
      throw new ExportPlanError('RANGE_OUT_OF_BOUNDS', '导出范围超出序列末尾')
    }
  }

  const canvasWidth = finitePositive(project.canvas?.width, 1920)
  const canvasHeight = finitePositive(project.canvas?.height, 1080)
  let width: number
  let height: number
  if (options.width !== undefined && options.height !== undefined) {
    width = snapEven(options.width)
    height = snapEven(options.height)
  } else if (options.width !== undefined) {
    width = snapEven(options.width)
    height = snapEven((width * canvasHeight) / canvasWidth)
  } else if (options.height !== undefined) {
    height = snapEven(options.height)
    width = snapEven((height * canvasWidth) / canvasHeight)
  } else {
    width = snapEven(canvasWidth)
    height = snapEven(canvasHeight)
  }

  const fpsRaw = options.fps ?? sequenceFps
  if (typeof fpsRaw !== 'number' || !Number.isFinite(fpsRaw) || fpsRaw <= 0 || fpsRaw > 240) {
    throw new ExportPlanError('INVALID_FPS', '导出帧率无效（需在 0–240 fps）')
  }
  const fps = Math.round(fpsRaw * 1000) / 1000

  let quality: ExportVideoQuality = { mode: 'crf', crf: 18 }
  if (options.quality) {
    if (options.quality.mode === 'bitrate') {
      const bitrateKbps = options.quality.bitrateKbps
      if (
        !(
          typeof bitrateKbps === 'number' &&
          Number.isFinite(bitrateKbps) &&
          bitrateKbps >= 100 &&
          bitrateKbps <= 200_000
        )
      ) {
        throw new ExportPlanError('INVALID_QUALITY', '视频码率需在 100–200000 kbps')
      }
      quality = { mode: 'bitrate', bitrateKbps: Math.round(bitrateKbps) }
    } else {
      const crf = options.quality.crf ?? 18
      if (!(typeof crf === 'number' && Number.isFinite(crf) && crf >= 0 && crf <= 51)) {
        throw new ExportPlanError('INVALID_QUALITY', 'CRF 需在 0–51')
      }
      quality = { mode: 'crf', crf: Math.round(crf * 10) / 10 }
    }
  }

  const hardware: ExportHardwareMode =
    options.hardware === 'auto' || options.hardware === 'prefer' ? options.hardware : 'off'
  const preset =
    typeof options.preset === 'string' && options.preset.trim() ? options.preset.trim() : 'medium'

  const startSec = startFrame / sequenceFps
  const endSec = endFrame / sequenceFps
  const durationSec = (endFrame - startFrame) / sequenceFps
  const frameCount = Math.max(1, Math.round(durationSec * fps))

  const audioBitrateRaw = options.audioBitrateKbps ?? 192
  if (!(Number.isFinite(audioBitrateRaw) && audioBitrateRaw >= 32 && audioBitrateRaw <= 512)) {
    throw new ExportPlanError('INVALID_AUDIO_BITRATE', '音频码率需在 32–512 kbps')
  }
  const audioBitrateKbps = Math.round(audioBitrateRaw)
  const audioSampleRateRaw = options.audioSampleRate ?? 48000
  if (
    !Number.isFinite(audioSampleRateRaw) ||
    Math.round(audioSampleRateRaw) < 8000 ||
    Math.round(audioSampleRateRaw) > 192000
  ) {
    throw new ExportPlanError('INVALID_AUDIO_SAMPLE_RATE', '音频采样率无效（需在 8000–192000 Hz）')
  }
  const audioSampleRate = Math.round(audioSampleRateRaw)

  let audioMode: 'aac' | 'none'
  if (options.audioMode === 'none' || options.includeAudio === false) {
    audioMode = 'none'
  } else if (options.audioMode === 'aac' || options.includeAudio === true) {
    audioMode = 'aac'
  } else {
    audioMode = hasAudibleAudioInRange(project, startSec, endSec) ? 'aac' : 'none'
  }
  const includeAudio = audioMode === 'aac'
  const audioSampleCount = includeAudio ? Math.round((frameCount / fps) * audioSampleRate) : 0

  const backgroundInput = options.background ?? project.canvas?.background ?? '#000000'
  const background = /^#[0-9a-fA-F]{6}$/.test(backgroundInput.trim())
    ? backgroundInput.trim().toLowerCase()
    : '#000000'

  const projectName = 'name' in project ? String((project as { name?: unknown }).name ?? '') : ''
  const baseName = (projectName.trim() || 'Mondo').replace(/[\\/:*?"<>|]+/g, '_')
  const fileNameHint =
    typeof options.fileNameHint === 'string' && options.fileNameHint.trim()
      ? options.fileNameHint.trim()
      : `${baseName}_导出.mp4`

  return {
    format: 'mp4',
    ...(options.outputPath ? { outputPath: options.outputPath } : {}),
    range: { startFrame, endFrame },
    sequenceFps,
    timing: {
      startSec,
      endSec,
      durationSec,
      frameCount,
      audioSampleCount,
    },
    video: {
      width,
      height,
      fps,
      codec: 'h264',
      preset,
      quality,
      pixelFormat: 'yuv420p',
      hardware,
    },
    audio: {
      mode: audioMode,
      bitrateKbps: audioBitrateKbps,
      sampleRate: audioSampleRate,
      channels: 2,
    },
    includeAudio,
    background,
    fileNameHint,
  }
}

/** 供导出进度估算：范围时长秒/帧数（与计划一致）。 */
export function exportRangeDurationSec(
  range: { startFrame: number; endFrame: number },
  sequenceFps: number,
): number {
  const fps = finitePositive(sequenceFps, 30)
  return Math.max(0, (range.endFrame - range.startFrame) / fps)
}

/** 时间（秒）→ 序列帧范围（可选导出当前时间范围时使用）。 */
export function exportRangeFromSeconds(
  startSec: number,
  endSec: number,
  sequenceFps: number,
  sequenceEndFrame?: number,
): { startFrame: number; endFrame: number } {
  const fps = finitePositive(sequenceFps, 30)
  const startFrame = Math.max(0, frameOf(startSec, fps))
  const maxEnd = sequenceEndFrame ?? Number.MAX_SAFE_INTEGER
  const endFrame = Math.min(maxEnd, Math.max(startFrame + 1, Math.ceil(endSec * fps - 1e-6)))
  return { startFrame, endFrame }
}
