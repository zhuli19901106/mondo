import { describe, expect, it } from 'vitest'
import {
  BUILTIN_PROCESS_TEMPLATES,
  applyProcessChain,
  applyProcessChainAsync,
  estimateProcessChainDuration,
  isProcessChainNoOp,
  isProcessStepNoOp,
  normalizeProcessStep,
  normalizeProcessSteps,
  type ProcessStep,
} from '../processChain'
import { effectRegistry } from '../effects/registry'

function channel(values: number[]): Float32Array {
  return new Float32Array(values)
}

describe('R0-BS Process chain kernel', () => {
  it('normalizes steps, validates process ids and detects no-op chains', () => {
    const steps = normalizeProcessSteps([
      { processId: 'process:gain', params: { gainDb: 99 } },
      { processId: 'process:peakNormalize', params: { targetPeakDb: 99 } },
    ])
    expect(steps).toEqual([
      { processId: 'process:gain', params: { gainDb: 24 } },
      { processId: 'process:peakNormalize', params: { targetPeakDb: 0 } },
    ])
    expect(() => normalizeProcessStep({ processId: 'missing', params: {} })).toThrow(
      '未知离线处理算法',
    )
    expect(() => normalizeProcessStep({ processId: 'delay', params: {} })).toThrow(
      '不是离线处理算法',
    )
    expect(() =>
      normalizeProcessStep({ processId: '', params: {} }),
    ).toThrow('缺少 processId')
    expect(isProcessChainNoOp([])).toBe(true)
    expect(
      isProcessChainNoOp([
        { processId: 'process:gain', params: { gainDb: 0 } },
        { processId: 'process:timeStretch', params: { semitones: 0, stretch: 1 } },
      ]),
    ).toBe(true)
    expect(
      isProcessChainNoOp([
        { processId: 'process:gain', params: { gainDb: 0 } },
        { processId: 'process:reverse', params: {} },
      ]),
    ).toBe(false)
    expect(isProcessStepNoOp({ processId: 'missing', params: {} })).toBe(false)
  })

  it('applies steps in order without mutating input and handles empty chain', () => {
    const input = [channel([0.25, -0.5, 0.75]), channel([0.1, -0.2, 0.3])]
    const snapshot = input.map((ch) => Array.from(ch))
    const copy = applyProcessChain(input, [])
    expect(copy).toEqual(input)
    expect(copy[0]).not.toBe(input[0])

    // 增益 -6dB 后峰值标准化到 -1 dBFS：最终峰值 0.891，频率无关
    const chain: ProcessStep[] = [
      { processId: 'process:gain', params: { gainDb: -6 } },
      { processId: 'process:peakNormalize', params: { targetPeakDb: -1 } },
    ]
    const out = applyProcessChain(input, chain)
    let peak = 0
    for (const ch of out) for (const v of ch) peak = Math.max(peak, Math.abs(v))
    expect(peak).toBeCloseTo(Math.pow(10, -1 / 20), 5)
    expect(input.map((ch) => Array.from(ch))).toEqual(snapshot)

    // 顺序可观察：reverse 后 gain 与 gain 后 reverse 结果相同（同增益）；fade 后 reverse 与 reverse 后 fade 不同
    const fadeReverse = applyProcessChain([channel([1, 2, 3, 4])], [
      { processId: 'process:fade', params: { fadeIn: 0.5, fadeOut: 0 } },
      { processId: 'process:reverse', params: {} },
    ])
    const reverseFade = applyProcessChain([channel([1, 2, 3, 4])], [
      { processId: 'process:reverse', params: {} },
      { processId: 'process:fade', params: { fadeIn: 0.5, fadeOut: 0 } },
    ])
    expect(Array.from(fadeReverse[0]!)).toEqual([4, 3, 2, 0])
    expect(Array.from(reverseFade[0]!)).toEqual([0, 3, 2, 1])
  })

  it('estimates chain duration through time stretch steps only', () => {
    expect(estimateProcessChainDuration(1.5, [])).toBe(1.5)
    expect(
      estimateProcessChainDuration(1.5, [
        { processId: 'process:gain', params: { gainDb: -6 } },
        { processId: 'process:timeStretch', params: { semitones: 12, stretch: 2 } },
      ]),
    ).toBeCloseTo(3.0, 5)
    expect(
      estimateProcessChainDuration(2, [
        { processId: 'process:timeStretch', params: { stretch: 1.5 } },
        { processId: 'process:timeStretch', params: { stretch: 0.5 } },
      ]),
    ).toBeCloseTo(1.5, 5)
    expect(estimateProcessChainDuration(Number.NaN, [])).toBe(0)
  })

  it('applies async chain with step progress and supports cancellation between steps', async () => {
    let cancelling = false
    const progress: Array<{ completed: number; total: number; processId: string | null }> = []
    const out = await applyProcessChainAsync(
      [channel([1, 2, 3, 4])],
      [
        { processId: 'process:gain', params: { gainDb: 6 } },
        { processId: 'process:reverse', params: {} },
      ],
      {
        yieldBetween: async () => undefined,
        onProgress: (p) => progress.push(p),
        shouldCancel: () => cancelling,
      },
    )
    expect(out.ok).toBe(true)
    expect(progress.map((p) => p.completed)).toEqual([0, 1, 2])
    expect(progress.map((p) => p.total)).toEqual([2, 2, 2])
    expect(progress.map((p) => p.processId)).toEqual([
      'process:gain',
      'process:gain',
      'process:reverse',
    ])
    if (out.ok) {
      const factor = Math.pow(10, 6 / 20)
      expect(Array.from(out.channels[0]!)).toEqual(
        [4 * factor, 3 * factor, 2 * factor, 1 * factor].map((v) => Math.fround(v)),
      )
    }

    // 第一步完成后在第二步前取消：返回 cancelled，不产生可用输出
    const cancelProgress: number[] = []
    const cancelled = await applyProcessChainAsync(
      [channel([1, 2, 3, 4])],
      [
        { processId: 'process:gain', params: { gainDb: 6 } },
        { processId: 'process:reverse', params: {} },
      ],
      {
        yieldBetween: async () => undefined,
        shouldCancel: () => cancelling,
        onProgress: (p) => {
          cancelProgress.push(p.completed)
          if (p.completed === 1) cancelling = true
        },
      },
    )
    expect(cancelled).toEqual({ ok: false, cancelled: true, channels: null })
    expect(cancelProgress).toEqual([0, 1])
    // 空链返回克隆
    const empty = await applyProcessChainAsync([channel([1, 2])], [], {
      shouldCancel: () => true,
    })
    expect(empty.ok).toBe(true)
    await expect(
      applyProcessChainAsync([channel([1])], [{ processId: 'missing', params: {} }]),
    ).rejects.toThrow('未知离线处理算法')
  })

  it('ships valid built-in templates with unique ids and registered process steps', () => {
    const ids = BUILTIN_PROCESS_TEMPLATES.map((tpl) => tpl.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(BUILTIN_PROCESS_TEMPLATES.length).toBeGreaterThanOrEqual(8)
    // R0-BU 收藏宏：常用内置宏 id/步骤
    const byId = new Map(BUILTIN_PROCESS_TEMPLATES.map((tpl) => [tpl.id, tpl]))
    expect(byId.get('builtin:normalizeMinus1')?.steps).toEqual([
      { processId: 'process:peakNormalize', params: { targetPeakDb: -1 } },
    ])
    expect(byId.get('builtin:normalizeMinus3')?.steps).toEqual([
      { processId: 'process:peakNormalize', params: { targetPeakDb: -3 } },
    ])
    expect(byId.get('builtin:gainMinus6')?.steps).toEqual([
      { processId: 'process:gain', params: { gainDb: -6 } },
    ])
    expect(byId.get('builtin:rmsMinus18')?.steps).toEqual([
      { processId: 'process:rmsNormalize', params: { targetRmsDb: -18 } },
    ])
    for (const tpl of BUILTIN_PROCESS_TEMPLATES) {
      expect(tpl.builtin).toBe(true)
      expect(tpl.name.trim().length).toBeGreaterThan(0)
      expect(tpl.steps.length).toBeGreaterThanOrEqual(1)
      for (const step of tpl.steps) {
        const normalized = normalizeProcessStep(step)
        expect(normalized.processId).toBe(step.processId)
        expect(effectRegistry.get(step.processId)?.kind).toBe('process')
      }
    }
    // 模板链可真实执行
    const out = applyProcessChain([channel([1, 2, 3, 4])], BUILTIN_PROCESS_TEMPLATES[0]!.steps)
    expect(out.length).toBeGreaterThan(0)
    let peak = 0
    for (const ch of out) for (const v of ch) peak = Math.max(peak, Math.abs(v))
    expect(peak).toBeCloseTo(Math.pow(10, -1 / 20), 5)
  })
})
