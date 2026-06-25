// Effect 数据模型 + 工厂 + chain 串接 helper。

import type { EffectInstance } from '../Clip'

export type EffectType = 'gain' | 'pan' | 'invertPhase' | 'eq' | 'compressor'

export type EffectParams = Record<string, number>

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
  const input: AudioNode = built instanceof AudioNode ? built : built.input
  const output: AudioNode = built instanceof AudioNode ? built : built.output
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
      const filters = eqFilters.get(input)
      if (filters) {
        const [low, mid, high] = filters
        const t = ctx.currentTime
        low.frequency.setTargetAtTime(next.params.lowFreq ?? 100, t, 0.01)
        low.gain.setTargetAtTime(next.params.lowGain ?? 0, t, 0.01)
        mid.frequency.setTargetAtTime(next.params.midFreq ?? 1000, t, 0.01)
        mid.gain.setTargetAtTime(next.params.midGain ?? 0, t, 0.01)
        mid.Q.setTargetAtTime(next.params.midQ ?? 1, t, 0.01)
        high.frequency.setTargetAtTime(next.params.highFreq ?? 8000, t, 0.01)
        high.gain.setTargetAtTime(next.params.highGain ?? 0, t, 0.01)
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
  if (type === 'eq') return { lowFreq: 100, lowGain: 0, midFreq: 1000, midGain: 0, midQ: 1, highFreq: 8000, highGain: 0 }
  if (type === 'compressor') return { threshold: -24, knee: 30, ratio: 4, attack: 0.003, release: 0.25 }
  return {}
}

// L7: 存 EQ 三段 filter 引用，update() 时使用
const eqFilters = new WeakMap<AudioNode, [BiquadFilterNode, BiquadFilterNode, BiquadFilterNode]>()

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
  // L7 EQ：3 段 BiquadFilter 串接（lowshelf / peaking / highshelf）
  eq: {
    build(ctx, params) {
      const low = ctx.createBiquadFilter()
      low.type = 'lowshelf'
      low.frequency.value = params.lowFreq ?? 100
      low.gain.value = params.lowGain ?? 0

      const mid = ctx.createBiquadFilter()
      mid.type = 'peaking'
      mid.frequency.value = params.midFreq ?? 1000
      mid.gain.value = params.midGain ?? 0
      mid.Q.value = params.midQ ?? 1

      const high = ctx.createBiquadFilter()
      high.type = 'highshelf'
      high.frequency.value = params.highFreq ?? 8000
      high.gain.value = params.highGain ?? 0

      low.connect(mid)
      mid.connect(high)

      eqFilters.set(low, [low, mid, high])
      return { input: low, output: high }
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