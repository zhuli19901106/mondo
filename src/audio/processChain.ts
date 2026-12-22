// R0-BS：Process 多步处理链纯函数与内置模板（不依赖 React / AudioContext）。
import {
  effectRegistry,
  type EffectParams,
} from './effects/registry'

export interface ProcessStep {
  processId: string
  params: EffectParams
}

export interface ProcessChainTemplate {
  id: string
  name: string
  builtin: boolean
  steps: ProcessStep[]
}

function assertProcessId(processId: string): void {
  const def = effectRegistry.get(processId)
  if (!def) throw new Error(`未知离线处理算法：${processId}`)
  if ((def.kind !== 'process' && def.kind !== 'both') || !def.apply) {
    throw new Error(`${processId} 不是离线处理算法`)
  }
}

export function normalizeProcessStep(step: ProcessStep): ProcessStep {
  if (!step || typeof step.processId !== 'string' || !step.processId.trim()) {
    throw new Error('处理步骤缺少 processId')
  }
  assertProcessId(step.processId)
  return {
    processId: step.processId,
    params: effectRegistry.normalizeParams(step.processId, step.params ?? {}),
  }
}

export function normalizeProcessSteps(steps: readonly ProcessStep[]): ProcessStep[] {
  return steps.map((step) => normalizeProcessStep(step))
}

export function isProcessStepNoOp(step: ProcessStep): boolean {
  try {
    const def = effectRegistry.get(step.processId)
    if (!def || (def.kind !== 'process' && def.kind !== 'both')) return false
    return effectRegistry.isProcessNoOp(step.processId, step.params)
  } catch {
    return false
  }
}

export function isProcessChainNoOp(steps: readonly ProcessStep[]): boolean {
  if (steps.length === 0) return true
  return steps.every((step) => isProcessStepNoOp(step))
}

/** 顺序应用多步离线处理；输入不修改；空链返回克隆。 */
export function applyProcessChain(
  channels: readonly Float32Array[],
  steps: readonly ProcessStep[],
): Float32Array[] {
  if (steps.length === 0) return channels.map((channel) => new Float32Array(channel))
  let out = channels.map((channel) => new Float32Array(channel))
  for (const step of steps) {
    const normalized = normalizeProcessStep(step)
    out = effectRegistry.applyProcess(normalized.processId, out, normalized.params)
  }
  return out
}

export interface ProcessChainProgress {
  /** 已完成步骤数（0..total） */
  completed: number
  total: number
  /** 当前/最近步骤 id */
  processId: string | null
}

export interface ApplyProcessChainAsyncOptions {
  onProgress?: (progress: ProcessChainProgress) => void
  shouldCancel?: () => boolean
  /** 测试可注入；默认每个步骤前 setTimeout(0) 让出事件循环 */
  yieldBetween?: () => Promise<void>
}

export type ApplyProcessChainAsyncResult =
  | { ok: true; channels: Float32Array[] }
  | { ok: false; cancelled: true; channels: null }

function defaultYieldBetween(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0)
  })
}

/**
 * 异步步骤级多步链：每步前让出事件循环并检查取消；进度只在步骤边界更新。
 * 取消/异常不写工程；调用方只在 ok=true 时提交结果。
 */
export async function applyProcessChainAsync(
  channels: readonly Float32Array[],
  steps: readonly ProcessStep[],
  options: ApplyProcessChainAsyncOptions = {},
): Promise<ApplyProcessChainAsyncResult> {
  const normalized = normalizeProcessSteps(steps)
  if (normalized.length === 0) {
    return { ok: true, channels: channels.map((channel) => new Float32Array(channel)) }
  }
  const yieldBetween = options.yieldBetween ?? defaultYieldBetween
  const total = normalized.length
  let out = channels.map((channel) => new Float32Array(channel))
  options.onProgress?.({
    completed: 0,
    total,
    processId: normalized[0]?.processId ?? null,
  })
  for (let i = 0; i < total; i++) {
    await yieldBetween()
    if (options.shouldCancel?.()) {
      return { ok: false, cancelled: true, channels: null }
    }
    const step = normalized[i]!
    out = effectRegistry.applyProcess(step.processId, out, step.params)
    options.onProgress?.({
      completed: i + 1,
      total,
      processId: step.processId,
    })
  }
  return { ok: true, channels: out }
}

/** 估算链输出时长：只有 process:timeStretch 会按 stretch 改变时长。 */
export function estimateProcessChainDuration(
  sourceDurationSec: number,
  steps: readonly ProcessStep[],
): number {
  const source =
    Number.isFinite(sourceDurationSec) && sourceDurationSec > 0 ? sourceDurationSec : 0
  let duration = source
  for (const step of steps) {
    if (step.processId !== 'process:timeStretch') continue
    try {
      const normalized = normalizeProcessStep(step)
      duration *= normalized.params.stretch ?? 1
    } catch {
      // 非法步骤不参与估算（应用时会抛出可读错误）
    }
  }
  return duration
}

function templateStep(processId: string, params: EffectParams = {}): ProcessStep {
  return { processId, params }
}

/** 内置模板（不落盘；用户模板由 processTemplateStore 提供）。 */
export const BUILTIN_PROCESS_TEMPLATES: readonly ProcessChainTemplate[] = [
  {
    id: 'builtin:cleanup',
    name: '清理直流 + 峰值标准化',
    builtin: true,
    steps: [
      templateStep('process:dcOffset'),
      templateStep('process:peakNormalize', { targetPeakDb: -1 }),
    ],
  },
  {
    id: 'builtin:fadeNormalize',
    name: '淡入淡出 + 峰值标准化',
    builtin: true,
    steps: [
      templateStep('process:fade', { fadeIn: 0.1, fadeOut: 0.1 }),
      templateStep('process:peakNormalize', { targetPeakDb: -1 }),
    ],
  },
  {
    id: 'builtin:boostSafe',
    name: '-6 dB 增益 + 峰值标准化',
    builtin: true,
    steps: [
      templateStep('process:gain', { gainDb: -6 }),
      templateStep('process:peakNormalize', { targetPeakDb: -1 }),
    ],
  },
  {
    id: 'builtin:monoNormalize',
    name: '单声道化 + 峰值标准化',
    builtin: true,
    steps: [
      templateStep('process:channelConvert', { mode: 0 }),
      templateStep('process:peakNormalize', { targetPeakDb: -1 }),
    ],
  },
  {
    id: 'builtin:normalizeMinus1',
    name: '峰值标准化 -1 dBFS',
    builtin: true,
    steps: [templateStep('process:peakNormalize', { targetPeakDb: -1 })],
  },
  {
    id: 'builtin:normalizeMinus3',
    name: '峰值标准化 -3 dBFS',
    builtin: true,
    steps: [templateStep('process:peakNormalize', { targetPeakDb: -3 })],
  },
  {
    id: 'builtin:gainMinus6',
    name: '增益 -6 dB',
    builtin: true,
    steps: [templateStep('process:gain', { gainDb: -6 })],
  },
  {
    id: 'builtin:rmsMinus18',
    name: 'RMS 标准化 -18 dB',
    builtin: true,
    steps: [templateStep('process:rmsNormalize', { targetRmsDb: -18 })],
  },
]
