// R0-BO / R0-BR / R5.9-5.10：批量音频处理纯函数（选项归一化、输出命名、队列汇总、峰值标准化）。
// R0-BR：离线处理步骤委托给 EffectRegistry Process 定义（process:timeStretch / process:peakNormalize）。
import { normalizeTimeTransformOptions } from './timeTransform'
import { effectRegistry } from './effects/registry'

export type BatchJobStatus = 'pending' | 'running' | 'done' | 'error' | 'cancelled'

export interface BatchProcessOptions {
  semitones: number
  stretch: number
  normalize: boolean
  /** 标准化目标峰值 dBFS（默认 -1 dBFS） */
  targetPeakDb: number
}

export function normalizeBatchOptions(
  input: Partial<BatchProcessOptions> | null | undefined,
): BatchProcessOptions {
  const time = normalizeTimeTransformOptions(input)
  const rawTarget = Number(input?.targetPeakDb ?? -1)
  const targetPeakDb = Number.isFinite(rawTarget) ? Math.max(-24, Math.min(0, rawTarget)) : -1
  return {
    semitones: time.semitones,
    stretch: time.stretch,
    normalize: input?.normalize === true,
    targetPeakDb,
  }
}

/** 峰值标准化：仅按峰值缩放（零/静音输入原样返回），默认 -1 dBFS ≈ 0.891。 */
export function normalizePeakChannels(
  channels: readonly Float32Array[],
  targetDb = -1,
): Float32Array[] {
  return effectRegistry.applyProcess('process:peakNormalize', channels, {
    targetPeakDb: targetDb,
  })
}

/** 批量 DSP 链：变速变调 + 可选峰值标准化；输入不修改。 */
export function applyBatchProcessing(
  channels: readonly Float32Array[],
  input: Partial<BatchProcessOptions> | null | undefined,
): Float32Array[] {
  if (channels.length === 0) return []
  const opts = normalizeBatchOptions(input)
  let out = channels.map((channel) => new Float32Array(channel))
  if (Math.abs(opts.semitones) > 1e-6 || Math.abs(opts.stretch - 1) > 1e-6) {
    out = effectRegistry.applyProcess('process:timeStretch', out, {
      semitones: opts.semitones,
      stretch: opts.stretch,
    })
  }
  if (opts.normalize) {
    out = effectRegistry.applyProcess('process:peakNormalize', out, {
      targetPeakDb: opts.targetPeakDb,
    })
  }
  return out
}

/** 生成批量输出文件名（去除原扩展名 + 清洗后的 suffix + .wav）。 */
export function buildBatchOutputName(inputName: string, suffix: string): string {
  const normalized = inputName.replace(/\\/g, '/')
  const base = normalized.split('/').pop() ?? normalized
  const stem = base.replace(/\.[^.]+$/, '').trim() || 'audio'
  const cleanSuffix = (suffix ?? '').replace(/[\\/:*?"<>|]+/g, '_').trim()
  return `${stem}${cleanSuffix}.wav`
}

/** 在输出目录中生成不冲突的输出路径（大小写不敏感判重，写入 usedPaths）。 */
export function buildUniqueBatchOutputPath(
  outputDir: string,
  inputName: string,
  suffix: string,
  usedPaths: Set<string>,
): string {
  const trimmed = outputDir.trim().replace(/[\\/]+$/, '') || '.'
  const separator = trimmed.includes('\\') ? '\\' : '/'
  const baseName = buildBatchOutputName(inputName, suffix)
  const stem = baseName.slice(0, -'.wav'.length)
  let candidateName = baseName
  let counter = 2
  while (usedPaths.has(`${trimmed}${separator}${candidateName}`.toLowerCase())) {
    candidateName = `${stem}_${counter}.wav`
    counter++
  }
  const fullPath = `${trimmed}${separator}${candidateName}`
  usedPaths.add(fullPath.toLowerCase())
  return fullPath
}

export interface BatchSummary {
  total: number
  pending: number
  running: number
  done: number
  error: number
  cancelled: number
}

export function summarizeBatchJobs(
  jobs: readonly { status: BatchJobStatus }[],
): BatchSummary {
  const summary: BatchSummary = {
    total: jobs.length,
    pending: 0,
    running: 0,
    done: 0,
    error: 0,
    cancelled: 0,
  }
  for (const job of jobs) summary[job.status]++
  return summary
}

/** 取消尚未开始的队列项（当前运行项由调用方在完成当前文件后停止）。 */
export function cancelPendingBatchJobs<T extends { status: BatchJobStatus }>(jobs: T[]): T[] {
  return jobs.map((job) => (job.status === 'pending' ? { ...job, status: 'cancelled' } : job))
}
