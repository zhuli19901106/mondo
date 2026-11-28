// Effect 数据模型 + 工厂 + chain 串接 helper。

import type { EffectInstance } from '../Clip'

export type EffectType = 'gain' | 'pan' | 'invertPhase' | 'eq' | 'compressor'

export type EffectParams = Record<string, number>

/** Audition 风格 10 段图示均衡器的固定中心频率。 */
export const EQ_BANDS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const
export const EQ_BAND_KEYS = ['g31', 'g62', 'g125', 'g250', 'g500', 'g1k', 'g2k', 'g4k', 'g8k', 'g16k'] as const

function dbToGain(db: number): number {
  return Math.pow(10, db / 20)
}

/** 把旧的 3 段 EQ 参数平滑映射到 10 段，避免旧工程打开后 EQ 静默失效。 */
export function normalizeEqParams(params: EffectParams): EffectParams {
  const out: EffectParams = { ...defaultParams('eq') }
  const low = params.lowGain
  const mid = params.midGain
  const high = params.highGain
  if (Number.isFinite(low)) {
    out.g125 = low!
    out.g250 = low! * 0.7
  }
  if (Number.isFinite(mid)) {
    out.g500 = mid! * 0.7
    out.g1k = mid!
    out.g2k = mid! * 0.7
  }
  if (Number.isFinite(high)) {
    out.g4k = high! * 0.7
    out.g8k = high!
    out.g16k = high! * 0.8
  }
  for (const key of EQ_BAND_KEYS) {
    if (Number.isFinite(params[key])) out[key] = params[key]!
  }
  if (Number.isFinite(params.output)) out.output = params.output!
  return out
}

export function normalizeEffectParams(type: EffectType, params: EffectParams): EffectParams {
  return type === 'eq' ? normalizeEqParams(params) : params
}

/** 工厂返回的形态：单节点 或 { input, output } 复合节点 */
export type EffectFactoryOutput = AudioNode | { input: AudioNode; output: AudioNode }

export interface EffectNode {
  /** 节点本身的入口，调度时把 clip source 连到这里 */
  input: AudioNode
  /** 节点本身的出口，连到下一个节点或 track gain */
  output: AudioNode
  /** 当前 disabled 时的"旁路连接器"——把 input → output 直通，不走效果 */
  bypass: AudioNode
  instance: EffectInstance
  /** 调参数 / enabled 时同步节点 */
  update: (instance: EffectInstance) => void
  dispose: () => void
}

const noop = () => {
  // no-op
}

/** 构造单个 effect 节点 */
export function buildEffectNode(
  ctx: BaseAudioContext,
  instance: EffectInstance,
): EffectNode {
  const factory = factories[instance.type]
  if (!factory) {
    throw new Error(`unknown effect type: ${instance.type}`)
  }
  const built = factory.build(ctx, instance.params)
  const composite =
    typeof built === 'object' && built !== null && 'input' in built && 'output' in built
  const input: AudioNode = composite
    ? (built as { input: AudioNode; output: AudioNode }).input
    : (built as AudioNode)
  const output: AudioNode = composite
    ? (built as { input: AudioNode; output: AudioNode }).output
    : (built as AudioNode)
  const bypass = ctx.createGain()
  bypass.gain.value = 1
  // 默认把 node 接进 chain；如 enabled=false 则让 bypass = node.output 直通（隐式由 caller 决定）
  // 简化：构造两个 output 选择：enabled=true 时返回 node，false 时返回 bypass
  const update = (next: EffectInstance) => {
    if (next.type === 'gain') {
      const g = input as GainNode
      g.gain.setTargetAtTime((next.params.gain ?? 1), ctx.currentTime, 0.01)
    } else if (next.type === 'pan') {
      const p = input as StereoPannerNode
      p.pan.setTargetAtTime(next.params.pan ?? 0, ctx.currentTime, 0.01)
    } else if (next.type === 'invertPhase') {
      const g = input as GainNode
      g.gain.setTargetAtTime(next.enabled ? -1 : 1, ctx.currentTime, 0.01)
    } else if (next.type === 'eq') {
      const chain = eqFilters.get(input)
      if (chain) {
        const params = normalizeEqParams(next.params)
        const t = ctx.currentTime
        chain.filters.forEach((filter, i) => {
          const key = EQ_BAND_KEYS[i]
          filter.gain.setTargetAtTime(params[key] ?? 0, t, 0.01)
        })
        chain.output.gain.setTargetAtTime(dbToGain(params.output ?? 0), t, 0.01)
      }
    } else if (next.type === 'compressor') {
      const c = input as DynamicsCompressorNode
      const t = ctx.currentTime
      c.threshold.setTargetAtTime(next.params.threshold ?? -24, t, 0.01)
      c.knee.setTargetAtTime(next.params.knee ?? 30, t, 0.01)
      c.ratio.setTargetAtTime(next.params.ratio ?? 4, t, 0.01)
      c.attack.setTargetAtTime(next.params.attack ?? 0.003, t, 0.01)
      c.release.setTargetAtTime(next.params.release ?? 0.25, t, 0.01)
    }
  }
  update(instance)
  return {
    input,
    output,
    bypass,
    instance,
    update,
    dispose: () => {
      try { input.disconnect() } catch { /* */ }
      try { output.disconnect() } catch { /* */ }
      try { bypass.disconnect() } catch { /* */ }
      eqFilters.delete(input)
      noop()
    },
  }
}

/** 把一组 effect 串接成 chain；返回 { input, output } */
export function buildEffectChain(
  ctx: BaseAudioContext,
  instances: EffectInstance[],
): { input: AudioNode | null; output: AudioNode | null; nodes: EffectNode[] } {
  const enabled = instances.filter((i) => i.enabled)
  if (enabled.length === 0) return { input: null, output: null, nodes: [] }
  const nodes = enabled.map((inst) => buildEffectNode(ctx, inst))
  for (let i = 0; i < nodes.length - 1; i++) {
    nodes[i]!.output.connect(nodes[i + 1]!.input)
  }
  return {
    input: nodes[0]!.input,
    output: nodes[nodes.length - 1]!.output,
    nodes,
  }
}

/** 默认参数表 */
export function defaultParams(type: EffectType): EffectParams {
  if (type === 'gain') return { gain: 1 }
  if (type === 'pan') return { pan: 0 }
  if (type === 'eq') {
    return {
      g31: 0,
      g62: 0,
      g125: 0,
      g250: 0,
      g500: 0,
      g1k: 0,
      g2k: 0,
      g4k: 0,
      g8k: 0,
      g16k: 0,
      output: 0,
    }
  }
  if (type === 'compressor') return { threshold: -24, knee: 30, ratio: 4, attack: 0.003, release: 0.25 }
  return {}
}

interface EqChain {
  filters: BiquadFilterNode[]
  output: GainNode
}

// 存 EQ filter 链引用，update() 时使用
const eqFilters = new WeakMap<AudioNode, EqChain>()

// ---------- 工厂注册 ----------

const factories: Record<EffectType, { build: (ctx: BaseAudioContext, params: EffectParams) => EffectFactoryOutput }> = {
  gain: {
    build(ctx, params) {
      const n = ctx.createGain()
      n.gain.value = params.gain ?? 1
      return n
    },
  },
  pan: {
    build(ctx, params) {
      const n = ctx.createStereoPanner()
      n.pan.value = params.pan ?? 0
      return n
    },
  },
  invertPhase: {
    build(ctx, _params) {
      const n = ctx.createGain()
      n.gain.value = -1
      return n
    },
  },
  // Audition 风格 10 段图示 EQ：10 个固定中心频率的 peaking filter 串接。
  eq: {
    build(ctx, rawParams) {
      const params = normalizeEqParams(rawParams)
      const filters = EQ_BANDS.map((freq, i) => {
        const f = ctx.createBiquadFilter()
        f.type = 'peaking'
        f.frequency.value = freq
        f.Q.value = 1.4
        f.gain.value = params[EQ_BAND_KEYS[i]] ?? 0
        return f
      })
      const output = ctx.createGain()
      output.gain.value = dbToGain(params.output ?? 0)
      for (let i = 0; i < filters.length - 1; i++) {
        filters[i]!.connect(filters[i + 1]!)
      }
      filters[filters.length - 1]!.connect(output)
      eqFilters.set(filters[0]!, { filters, output })
      return { input: filters[0]!, output }
    },
  },
  // L7 Compressor：Web Audio DynamicsCompressorNode
  compressor: {
    build(ctx, params) {
      const c = ctx.createDynamicsCompressor()
      c.threshold.value = params.threshold ?? -24
      c.knee.value = params.knee ?? 30
      c.ratio.value = params.ratio ?? 4
      c.attack.value = params.attack ?? 0.003
      c.release.value = params.release ?? 0.25
      return c
    },
  },
}