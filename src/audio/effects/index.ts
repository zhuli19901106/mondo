// Effect 数据模型 + 工厂 + chain 串接 helper。

import type { EffectInstance } from '../Clip'
import {
  NOISE_GATE_PROCESSOR_NAME,
  ensureNoiseGateWorklet,
  isNoiseGateWorkletReady,
} from '../noiseGateWorklet'

export type EffectType = 'gain' | 'pan' | 'invertPhase' | 'eq' | 'compressor' | 'delay' | 'filter' | 'reverb' | 'distortion' | 'chorus' | 'flanger' | 'phaser' | 'limiter' | 'tremolo' | 'multiband' | 'autopan' | 'noisegate'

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

export function normalizeDelayParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    delayTime: clamp(
      Number.isFinite(params.delayTime) ? params.delayTime! : 0.25,
      0.02,
      1,
    ),
    feedback: clamp(
      Number.isFinite(params.feedback) ? params.feedback! : 0.3,
      0,
      0.85,
    ),
    mix: clamp(Number.isFinite(params.mix) ? params.mix! : 0.3, 0, 1),
  }
}

export function normalizeFilterParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    frequency: clamp(
      Number.isFinite(params.frequency) ? params.frequency! : 1000,
      20,
      20000,
    ),
    resonance: clamp(
      Number.isFinite(params.resonance) ? params.resonance! : 1,
      0.1,
      20,
    ),
    mode: (Number.isFinite(params.mode) ? params.mode! : 0) >= 0.5 ? 1 : 0,
  }
}

export function normalizeReverbParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    decay: clamp(Number.isFinite(params.decay) ? params.decay! : 1.8, 0.2, 5),
    mix: clamp(Number.isFinite(params.mix) ? params.mix! : 0.25, 0, 1),
  }
}

export function normalizeDistortionParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    drive: clamp(Number.isFinite(params.drive) ? params.drive! : 10, 0.1, 50),
    mix: clamp(Number.isFinite(params.mix) ? params.mix! : 1, 0, 1),
    level: clamp(Number.isFinite(params.level) ? params.level! : 0.5, 0, 1),
  }
}

export function normalizeChorusParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    rate: clamp(Number.isFinite(params.rate) ? params.rate! : 0.8, 0.05, 10),
    depth: clamp(Number.isFinite(params.depth) ? params.depth! : 0.005, 0, 0.02),
    baseDelay: clamp(Number.isFinite(params.baseDelay) ? params.baseDelay! : 0.012, 0.002, 0.05),
    mix: clamp(Number.isFinite(params.mix) ? params.mix! : 0.5, 0, 1),
  }
}

export function normalizeFlangerParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    rate: clamp(Number.isFinite(params.rate) ? params.rate! : 0.3, 0.05, 10),
    depth: clamp(Number.isFinite(params.depth) ? params.depth! : 0.002, 0, 0.01),
    baseDelay: clamp(Number.isFinite(params.baseDelay) ? params.baseDelay! : 0.003, 0.001, 0.02),
    feedback: clamp(Number.isFinite(params.feedback) ? params.feedback! : 0.5, 0, 0.9),
    mix: clamp(Number.isFinite(params.mix) ? params.mix! : 0.5, 0, 1),
  }
}

export function normalizePhaserParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    rate: clamp(Number.isFinite(params.rate) ? params.rate! : 0.5, 0.05, 10),
    baseFreq: clamp(Number.isFinite(params.baseFreq) ? params.baseFreq! : 1000, 100, 8000),
    depth: clamp(Number.isFinite(params.depth) ? params.depth! : 600, 0, 3000),
    mix: clamp(Number.isFinite(params.mix) ? params.mix! : 0.5, 0, 1),
  }
}

export function normalizeLimiterParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    ceiling: clamp(Number.isFinite(params.ceiling) ? params.ceiling! : -6, -36, 0),
    mix: clamp(Number.isFinite(params.mix) ? params.mix! : 1, 0, 1),
  }
}

export function normalizeTremoloParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    rate: clamp(Number.isFinite(params.rate) ? params.rate! : 5, 0.1, 20),
    depth: clamp(Number.isFinite(params.depth) ? params.depth! : 0.5, 0, 1),
  }
}

export function normalizeMultibandParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    lowThreshold: clamp(Number.isFinite(params.lowThreshold) ? params.lowThreshold! : -24, -60, 0),
    midThreshold: clamp(Number.isFinite(params.midThreshold) ? params.midThreshold! : -24, -60, 0),
    highThreshold: clamp(Number.isFinite(params.highThreshold) ? params.highThreshold! : -24, -60, 0),
    ratio: clamp(Number.isFinite(params.ratio) ? params.ratio! : 4, 1, 20),
  }
}

export function normalizeAutoPanParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    rate: clamp(Number.isFinite(params.rate) ? params.rate! : 1, 0.1, 10),
    depth: clamp(Number.isFinite(params.depth) ? params.depth! : 0.8, 0, 1),
  }
}

export function normalizeNoiseGateParams(params: EffectParams): EffectParams {
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v))
  return {
    threshold: clamp(Number.isFinite(params.threshold) ? params.threshold! : -40, -80, 0),
    attack: clamp(Number.isFinite(params.attack) ? params.attack! : 0.003, 0.0005, 0.1),
    release: clamp(Number.isFinite(params.release) ? params.release! : 0.15, 0.01, 2),
    range: clamp(Number.isFinite(params.range) ? params.range! : -60, -90, 0),
  }
}

export function normalizeEffectParams(type: EffectType, params: EffectParams): EffectParams {
  if (type === 'eq') return normalizeEqParams(params)
  if (type === 'delay') return normalizeDelayParams(params)
  if (type === 'filter') return normalizeFilterParams(params)
  if (type === 'reverb') return normalizeReverbParams(params)
  if (type === 'distortion') return normalizeDistortionParams(params)
  if (type === 'chorus') return normalizeChorusParams(params)
  if (type === 'flanger') return normalizeFlangerParams(params)
  if (type === 'phaser') return normalizePhaserParams(params)
  if (type === 'limiter') return normalizeLimiterParams(params)
  if (type === 'tremolo') return normalizeTremoloParams(params)
  if (type === 'multiband') return normalizeMultibandParams(params)
  if (type === 'autopan') return normalizeAutoPanParams(params)
  if (type === 'noisegate') return normalizeNoiseGateParams(params)
  return params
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
    } else if (next.type === 'delay') {
      const chain = delayChains.get(input)
      if (chain) {
        const p = normalizeDelayParams(next.params)
        const t = ctx.currentTime
        chain.delay.delayTime.setTargetAtTime(p.delayTime!, t, 0.01)
        chain.feedback.gain.setTargetAtTime(p.feedback!, t, 0.01)
        chain.dry.gain.setTargetAtTime(1 - p.mix!, t, 0.01)
        chain.wet.gain.setTargetAtTime(p.mix!, t, 0.01)
      }
    } else if (next.type === 'reverb') {
      const chain = reverbChains.get(input)
      if (chain) {
        const p = normalizeReverbParams(next.params)
        const t = ctx.currentTime
        if (Math.abs(chain.decay - p.decay!) > 0.001) {
          chain.decay = p.decay!
          chain.convolver.buffer = buildReverbImpulse(ctx, p.decay!)
        }
        chain.dry.gain.setTargetAtTime(1 - p.mix!, t, 0.01)
        chain.wet.gain.setTargetAtTime(p.mix!, t, 0.01)
      }
    } else if (next.type === 'distortion') {
      const chain = distortionChains.get(input)
      if (chain) {
        const p = normalizeDistortionParams(next.params)
        const t = ctx.currentTime
        if (Math.abs(chain.drive - p.drive!) > 0.001) {
          chain.drive = p.drive!
          chain.shaper.curve = buildDistortionCurve(p.drive!)
        }
        chain.dry.gain.setTargetAtTime(1 - p.mix!, t, 0.01)
        chain.wet.gain.setTargetAtTime(p.mix!, t, 0.01)
        chain.output.gain.setTargetAtTime(p.level!, t, 0.01)
      }
    } else if (next.type === 'chorus') {
      const chain = chorusChains.get(input)
      if (chain) {
        const p = normalizeChorusParams(next.params)
        const t = ctx.currentTime
        const depth = Math.min(p.depth!, p.baseDelay!)
        chain.lfo.frequency.setTargetAtTime(p.rate!, t, 0.01)
        chain.lfoGain.gain.setTargetAtTime(depth, t, 0.01)
        chain.delay.delayTime.setTargetAtTime(p.baseDelay!, t, 0.01)
        chain.dry.gain.setTargetAtTime(1 - p.mix!, t, 0.01)
        chain.wet.gain.setTargetAtTime(p.mix!, t, 0.01)
      }
    } else if (next.type === 'flanger') {
      const chain = flangerChains.get(input)
      if (chain) {
        const p = normalizeFlangerParams(next.params)
        const t = ctx.currentTime
        const depth = Math.min(p.depth!, p.baseDelay!)
        chain.lfo.frequency.setTargetAtTime(p.rate!, t, 0.01)
        chain.lfoGain.gain.setTargetAtTime(depth, t, 0.01)
        chain.delay.delayTime.setTargetAtTime(p.baseDelay!, t, 0.01)
        chain.feedback.gain.setTargetAtTime(p.feedback!, t, 0.01)
        chain.dry.gain.setTargetAtTime(1 - p.mix!, t, 0.01)
        chain.wet.gain.setTargetAtTime(p.mix!, t, 0.01)
      }
    } else if (next.type === 'phaser') {
      const chain = phaserChains.get(input)
      if (chain) {
        const p = normalizePhaserParams(next.params)
        const t = ctx.currentTime
        const depth = Math.min(p.depth!, Math.max(0, p.baseFreq! - 50))
        chain.lfo.frequency.setTargetAtTime(p.rate!, t, 0.01)
        chain.lfoGain.gain.setTargetAtTime(depth, t, 0.01)
        for (const f of chain.filters) {
          f.frequency.setTargetAtTime(p.baseFreq!, t, 0.01)
        }
        chain.dry.gain.setTargetAtTime(1 - p.mix!, t, 0.01)
        chain.wet.gain.setTargetAtTime(p.mix!, t, 0.01)
      }
    } else if (next.type === 'limiter') {
      const chain = limiterChains.get(input)
      if (chain) {
        const p = normalizeLimiterParams(next.params)
        const t = ctx.currentTime
        if (Math.abs(chain.ceiling - p.ceiling!) > 0.001) {
          chain.ceiling = p.ceiling!
          chain.shaper.curve = buildLimiterCurve(p.ceiling!)
        }
        chain.dry.gain.setTargetAtTime(1 - p.mix!, t, 0.01)
        chain.wet.gain.setTargetAtTime(p.mix!, t, 0.01)
      }
    } else if (next.type === 'tremolo') {
      const chain = tremoloChains.get(input)
      if (chain) {
        const p = normalizeTremoloParams(next.params)
        const t = ctx.currentTime
        const half = p.depth! / 2
        chain.lfo.frequency.setTargetAtTime(p.rate!, t, 0.01)
        chain.lfoGain.gain.setTargetAtTime(half, t, 0.01)
        chain.gainNode.gain.setTargetAtTime(1 - half, t, 0.01)
      }
    } else if (next.type === 'multiband') {
      const chain = multibandChains.get(input)
      if (chain) {
        const p = normalizeMultibandParams(next.params)
        const t = ctx.currentTime
        const thresholds = [p.lowThreshold!, p.midThreshold!, p.highThreshold!]
        chain.compressors.forEach((comp, i) => {
          comp.threshold.setTargetAtTime(thresholds[i]!, t, 0.01)
          comp.ratio.setTargetAtTime(p.ratio!, t, 0.01)
        })
      }
    } else if (next.type === 'autopan') {
      const chain = autoPanChains.get(input)
      if (chain) {
        const p = normalizeAutoPanParams(next.params)
        const t = ctx.currentTime
        chain.lfo.frequency.setTargetAtTime(p.rate!, t, 0.01)
        chain.lfoGain.gain.setTargetAtTime(p.depth!, t, 0.01)
        chain.panner.pan.setTargetAtTime(0, t, 0.01)
      }
    } else if (next.type === 'noisegate') {
      const chain = noiseGateChains.get(input)
      if (chain?.parameters) {
        const p = normalizeNoiseGateParams(next.params)
        const t = ctx.currentTime
        chain.parameters.get('threshold')?.setTargetAtTime(p.threshold!, t, 0.01)
        chain.parameters.get('attack')?.setTargetAtTime(p.attack!, t, 0.01)
        chain.parameters.get('release')?.setTargetAtTime(p.release!, t, 0.01)
        chain.parameters.get('range')?.setTargetAtTime(p.range!, t, 0.01)
      }
    } else if (next.type === 'filter') {
      const f = input as BiquadFilterNode
      const p = normalizeFilterParams(next.params)
      const t = ctx.currentTime
      f.type = p.mode === 1 ? 'highpass' : 'lowpass'
      f.frequency.setTargetAtTime(p.frequency!, t, 0.01)
      f.Q.setTargetAtTime(p.resonance!, t, 0.01)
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
      // 清理阶段节点可能已断开/未连接，主动忽略 disconnect 异常
      const delayChain = delayChains.get(input)
      const reverbChain = reverbChains.get(input)
      const distortionChain = distortionChains.get(input)
      const chorusChain = chorusChains.get(input)
      const flangerChain = flangerChains.get(input)
      const phaserChain = phaserChains.get(input)
      const limiterChain = limiterChains.get(input)
      const tremoloChain = tremoloChains.get(input)
      const multibandChain = multibandChains.get(input)
      const autoPanChain = autoPanChains.get(input)
      if (reverbChain) {
        for (const node of [
          reverbChain.input,
          reverbChain.output,
          reverbChain.dry,
          reverbChain.wet,
          reverbChain.convolver,
        ]) {
          try {
            node.disconnect()
          } catch {
            /* 清理已断开的混响网络节点 */
          }
        }
        reverbChains.delete(input)
      } else if (distortionChain) {
        for (const node of [
          distortionChain.input,
          distortionChain.output,
          distortionChain.dry,
          distortionChain.wet,
          distortionChain.shaper,
        ]) {
          try {
            node.disconnect()
          } catch {
            /* 清理已断开的失真网络节点 */
          }
        }
        distortionChains.delete(input)
      } else if (chorusChain) {
        try {
          chorusChain.lfo.stop()
        } catch {
          /* 停止已结束的合唱 LFO */
        }
        for (const node of [
          chorusChain.input,
          chorusChain.output,
          chorusChain.dry,
          chorusChain.wet,
          chorusChain.delay,
          chorusChain.lfo,
          chorusChain.lfoGain,
        ]) {
          try {
            node.disconnect()
          } catch {
            /* 清理已断开的合唱网络节点 */
          }
        }
        chorusChains.delete(input)
      } else if (flangerChain) {
        try {
          flangerChain.lfo.stop()
        } catch {
          /* 停止已结束的镶边 LFO */
        }
        for (const node of [
          flangerChain.input,
          flangerChain.output,
          flangerChain.dry,
          flangerChain.wet,
          flangerChain.delay,
          flangerChain.feedback,
          flangerChain.lfo,
          flangerChain.lfoGain,
        ]) {
          try {
            node.disconnect()
          } catch {
            /* 清理已断开的镶边网络节点 */
          }
        }
        flangerChains.delete(input)
      } else if (phaserChain) {
        try {
          phaserChain.lfo.stop()
        } catch {
          /* 停止已结束的移相 LFO */
        }
        for (const node of [
          phaserChain.input,
          phaserChain.output,
          phaserChain.dry,
          phaserChain.wet,
          ...phaserChain.filters,
          phaserChain.lfo,
          phaserChain.lfoGain,
        ]) {
          try {
            node.disconnect()
          } catch {
            /* 清理已断开的移相网络节点 */
          }
        }
        phaserChains.delete(input)
      } else if (limiterChain) {
        for (const node of [
          limiterChain.input,
          limiterChain.output,
          limiterChain.dry,
          limiterChain.wet,
          limiterChain.shaper,
        ]) {
          try {
            node.disconnect()
          } catch {
            /* 清理已断开的限制器网络节点 */
          }
        }
        limiterChains.delete(input)
      } else if (tremoloChain) {
        try {
          tremoloChain.lfo.stop()
        } catch {
          /* 停止已结束的颤音 LFO */
        }
        for (const node of [tremoloChain.gainNode, tremoloChain.lfo, tremoloChain.lfoGain]) {
          try {
            node.disconnect()
          } catch {
            /* 清理已断开的颤音网络节点 */
          }
        }
        tremoloChains.delete(input)
      } else if (multibandChain) {
        for (const node of [
          multibandChain.input,
          multibandChain.output,
          ...multibandChain.filters,
          ...multibandChain.compressors,
        ]) {
          try {
            node.disconnect()
          } catch {
            /* 清理已断开的多段动态网络节点 */
          }
        }
        multibandChains.delete(input)
      } else if (autoPanChain) {
        try {
          autoPanChain.lfo.stop()
        } catch {
          /* 停止已结束的自动声像 LFO */
        }
        for (const node of [autoPanChain.panner, autoPanChain.lfo, autoPanChain.lfoGain]) {
          try {
            node.disconnect()
          } catch {
            /* 清理已断开的自动声像网络节点 */
          }
        }
        autoPanChains.delete(input)
      } else if (delayChain) {
        for (const node of [
          delayChain.input,
          delayChain.output,
          delayChain.dry,
          delayChain.wet,
          delayChain.delay,
          delayChain.feedback,
        ]) {
          try {
            node.disconnect()
          } catch {
            /* 清理已断开的延迟网络节点 */
          }
        }
        delayChains.delete(input)
      } else {
        try { input.disconnect() } catch { /* 清理已断开的效果节点 */ }
        try { output.disconnect() } catch { /* 清理已断开的效果节点 */ }
      }
      try { bypass.disconnect() } catch { /* 清理已断开的旁路节点 */ }
      eqFilters.delete(input)
      noiseGateChains.delete(input)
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
  if (type === 'delay') return { delayTime: 0.25, feedback: 0.3, mix: 0.3 }
  if (type === 'filter') return { frequency: 1000, resonance: 1, mode: 0 }
  if (type === 'reverb') return { decay: 1.8, mix: 0.25 }
  if (type === 'distortion') return { drive: 10, mix: 1, level: 0.5 }
  if (type === 'chorus') return { rate: 0.8, depth: 0.005, baseDelay: 0.012, mix: 0.5 }
  if (type === 'flanger') return { rate: 0.3, depth: 0.002, baseDelay: 0.003, feedback: 0.5, mix: 0.5 }
  if (type === 'phaser') return { rate: 0.5, baseFreq: 1000, depth: 600, mix: 0.5 }
  if (type === 'limiter') return { ceiling: -6, mix: 1 }
  if (type === 'tremolo') return { rate: 5, depth: 0.5 }
  if (type === 'multiband') {
    return { lowThreshold: -24, midThreshold: -24, highThreshold: -24, ratio: 4 }
  }
  if (type === 'autopan') return { rate: 1, depth: 0.8 }
  if (type === 'noisegate') return { threshold: -40, attack: 0.003, release: 0.15, range: -60 }
  return {}
}

interface EqChain {
  filters: BiquadFilterNode[]
  output: GainNode
}

interface DelayChain {
  input: GainNode
  output: GainNode
  dry: GainNode
  wet: GainNode
  delay: DelayNode
  feedback: GainNode
}

interface ReverbChain {
  input: GainNode
  output: GainNode
  dry: GainNode
  wet: GainNode
  convolver: ConvolverNode
  decay: number
}

interface DistortionChain {
  input: GainNode
  output: GainNode
  dry: GainNode
  wet: GainNode
  shaper: WaveShaperNode
  drive: number
}

interface ChorusChain {
  input: GainNode
  output: GainNode
  dry: GainNode
  wet: GainNode
  delay: DelayNode
  lfo: OscillatorNode
  lfoGain: GainNode
}

interface FlangerChain {
  input: GainNode
  output: GainNode
  dry: GainNode
  wet: GainNode
  delay: DelayNode
  feedback: GainNode
  lfo: OscillatorNode
  lfoGain: GainNode
}

interface PhaserChain {
  input: GainNode
  output: GainNode
  dry: GainNode
  wet: GainNode
  filters: BiquadFilterNode[]
  lfo: OscillatorNode
  lfoGain: GainNode
}

interface LimiterChain {
  input: GainNode
  output: GainNode
  dry: GainNode
  wet: GainNode
  shaper: WaveShaperNode
  ceiling: number
}

interface TremoloChain {
  gainNode: GainNode
  lfo: OscillatorNode
  lfoGain: GainNode
}

interface MultibandChain {
  input: GainNode
  output: GainNode
  filters: BiquadFilterNode[]
  compressors: DynamicsCompressorNode[]
}

interface AutoPanChain {
  panner: StereoPannerNode
  lfo: OscillatorNode
  lfoGain: GainNode
}

interface NoiseGateChain {
  parameters: AudioParamMap | null
}

/** R0-AQ 确定性混响冲激响应（LCG 双声道噪声 × 指数衰减包络；供 ConvolverNode 使用）。 */
function buildReverbImpulse(ctx: BaseAudioContext, decaySec: number): AudioBuffer {
  const sampleRate = Math.max(8000, ctx.sampleRate || 48000)
  const length = Math.max(1, Math.floor(sampleRate * decaySec))
  const buffer = ctx.createBuffer(2, length, sampleRate)
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel)
    let seed = (channel === 0 ? 0x1234567 : 0x89abcdef) >>> 0
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const noise = (seed / 0xffffffff) * 2 - 1
      const t = i / length
      data[i] = noise * Math.pow(1 - t, 2.2) * 0.6
    }
  }
  return buffer
}

/** R0-AR 失真软削波曲线：tanh(drive·x) 归一化到 ±1（drive 越大越接近方波）。 */
function buildDistortionCurve(drive: number): Float32Array {
  const size = 2049
  const curve = new Float32Array(size)
  const norm = Math.tanh(drive) || 1
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1
    curve[i] = Math.tanh(drive * x) / norm
  }
  return curve
}

/** R0-AV 软限制器曲线：y = ceiling·tanh(x/ceiling)，|y| 渐近不超过 ceiling（ceiling 为 dBFS 换算的线性值）。 */
function buildLimiterCurve(ceilingDb: number): Float32Array {
  const ceiling = Math.max(0.0001, Math.pow(10, ceilingDb / 20))
  const size = 2049
  const curve = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1
    curve[i] = ceiling * Math.tanh(x / ceiling)
  }
  return curve
}

// 存 EQ filter 链引用，update() 时使用
const eqFilters = new WeakMap<AudioNode, EqChain>()
const delayChains = new WeakMap<AudioNode, DelayChain>()
const reverbChains = new WeakMap<AudioNode, ReverbChain>()
const distortionChains = new WeakMap<AudioNode, DistortionChain>()
const chorusChains = new WeakMap<AudioNode, ChorusChain>()
const flangerChains = new WeakMap<AudioNode, FlangerChain>()
const phaserChains = new WeakMap<AudioNode, PhaserChain>()
const limiterChains = new WeakMap<AudioNode, LimiterChain>()
const tremoloChains = new WeakMap<AudioNode, TremoloChain>()
const multibandChains = new WeakMap<AudioNode, MultibandChain>()
const autoPanChains = new WeakMap<AudioNode, AutoPanChain>()
const noiseGateChains = new WeakMap<AudioNode, NoiseGateChain>()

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
  // R0-AO Delay/Echo：dry/wet 混合 + DelayNode 反馈回路（feedback 上限 0.85 防自激）
  delay: {
    build(ctx, rawParams) {
      const p = normalizeDelayParams(rawParams)
      const input = ctx.createGain()
      const output = ctx.createGain()
      const dry = ctx.createGain()
      const wet = ctx.createGain()
      const delay = ctx.createDelay(1.5)
      const feedback = ctx.createGain()
      delay.delayTime.value = p.delayTime!
      feedback.gain.value = p.feedback!
      dry.gain.value = 1 - p.mix!
      wet.gain.value = p.mix!
      input.connect(dry)
      dry.connect(output)
      input.connect(delay)
      delay.connect(wet)
      wet.connect(output)
      delay.connect(feedback)
      feedback.connect(delay)
      delayChains.set(input, { input, output, dry, wet, delay, feedback })
      return { input, output }
    },
  },
  // R0-AP Filter：Biquad 低通/高通 + 共振 Q（数值 mode：0=lowpass，1=highpass）
  filter: {
    build(ctx, rawParams) {
      const p = normalizeFilterParams(rawParams)
      const f = ctx.createBiquadFilter()
      f.type = p.mode === 1 ? 'highpass' : 'lowpass'
      f.frequency.value = p.frequency!
      f.Q.value = p.resonance!
      return f
    },
  },
  // R0-AQ Reverb：ConvolverNode 确定性冲激响应 + dry/wet 混合
  reverb: {
    build(ctx, rawParams) {
      const p = normalizeReverbParams(rawParams)
      const input = ctx.createGain()
      const output = ctx.createGain()
      const dry = ctx.createGain()
      const wet = ctx.createGain()
      const convolver = ctx.createConvolver()
      convolver.buffer = buildReverbImpulse(ctx, p.decay!)
      dry.gain.value = 1 - p.mix!
      wet.gain.value = p.mix!
      input.connect(dry)
      dry.connect(output)
      input.connect(convolver)
      convolver.connect(wet)
      wet.connect(output)
      reverbChains.set(input, {
        input,
        output,
        dry,
        wet,
        convolver,
        decay: p.decay!,
      })
      return { input, output }
    },
  },
  // R0-AR Distortion：WaveShaper tanh 软削波曲线 + dry/wet 混合 + 输出电平
  distortion: {
    build(ctx, rawParams) {
      const p = normalizeDistortionParams(rawParams)
      const input = ctx.createGain()
      const output = ctx.createGain()
      const dry = ctx.createGain()
      const wet = ctx.createGain()
      const shaper = ctx.createWaveShaper()
      shaper.curve = buildDistortionCurve(p.drive!)
      shaper.oversample = '2x'
      dry.gain.value = 1 - p.mix!
      wet.gain.value = p.mix!
      output.gain.value = p.level!
      input.connect(dry)
      dry.connect(output)
      input.connect(shaper)
      shaper.connect(wet)
      wet.connect(output)
      distortionChains.set(input, { input, output, dry, wet, shaper, drive: p.drive! })
      return { input, output }
    },
  },
  // R0-AS Chorus：LFO 正弦调制 DelayNode.delayTime + dry/wet 混合
  chorus: {
    build(ctx, rawParams) {
      const p = normalizeChorusParams(rawParams)
      const depth = Math.min(p.depth!, p.baseDelay!)
      const input = ctx.createGain()
      const output = ctx.createGain()
      const dry = ctx.createGain()
      const wet = ctx.createGain()
      const delay = ctx.createDelay(0.08)
      const lfo = ctx.createOscillator()
      const lfoGain = ctx.createGain()
      delay.delayTime.value = p.baseDelay!
      dry.gain.value = 1 - p.mix!
      wet.gain.value = p.mix!
      lfo.type = 'sine'
      lfo.frequency.value = p.rate!
      lfoGain.gain.value = depth
      lfo.connect(lfoGain)
      lfoGain.connect(delay.delayTime)
      lfo.start()
      input.connect(dry)
      dry.connect(output)
      input.connect(delay)
      delay.connect(wet)
      wet.connect(output)
      chorusChains.set(input, { input, output, dry, wet, delay, lfo, lfoGain })
      return { input, output }
    },
  },
  // R0-AT Flanger：短延迟 LFO 调制 + 反馈回路 + dry/wet 混合
  flanger: {
    build(ctx, rawParams) {
      const p = normalizeFlangerParams(rawParams)
      const depth = Math.min(p.depth!, p.baseDelay!)
      const input = ctx.createGain()
      const output = ctx.createGain()
      const dry = ctx.createGain()
      const wet = ctx.createGain()
      const delay = ctx.createDelay(0.05)
      const feedback = ctx.createGain()
      const lfo = ctx.createOscillator()
      const lfoGain = ctx.createGain()
      delay.delayTime.value = p.baseDelay!
      feedback.gain.value = p.feedback!
      dry.gain.value = 1 - p.mix!
      wet.gain.value = p.mix!
      lfo.type = 'sine'
      lfo.frequency.value = p.rate!
      lfoGain.gain.value = depth
      lfo.connect(lfoGain)
      lfoGain.connect(delay.delayTime)
      lfo.start()
      input.connect(dry)
      dry.connect(output)
      input.connect(delay)
      delay.connect(feedback)
      feedback.connect(delay)
      delay.connect(wet)
      wet.connect(output)
      flangerChains.set(input, { input, output, dry, wet, delay, feedback, lfo, lfoGain })
      return { input, output }
    },
  },
  // R0-AU Phaser：4 级 allpass 串接，LFO 调制中心频率 + dry/wet 混合
  phaser: {
    build(ctx, rawParams) {
      const p = normalizePhaserParams(rawParams)
      const depth = Math.min(p.depth!, Math.max(0, p.baseFreq! - 50))
      const input = ctx.createGain()
      const output = ctx.createGain()
      const dry = ctx.createGain()
      const wet = ctx.createGain()
      const filters = Array.from({ length: 4 }, () => {
        const f = ctx.createBiquadFilter()
        f.type = 'allpass'
        f.frequency.value = p.baseFreq!
        f.Q.value = 1
        return f
      })
      const lfo = ctx.createOscillator()
      const lfoGain = ctx.createGain()
      dry.gain.value = 1 - p.mix!
      wet.gain.value = p.mix!
      lfo.type = 'sine'
      lfo.frequency.value = p.rate!
      lfoGain.gain.value = depth
      lfo.connect(lfoGain)
      for (const f of filters) lfoGain.connect(f.frequency)
      lfo.start()
      input.connect(dry)
      dry.connect(output)
      input.connect(filters[0]!)
      for (let i = 0; i < filters.length - 1; i++) filters[i]!.connect(filters[i + 1]!)
      filters[filters.length - 1]!.connect(wet)
      wet.connect(output)
      phaserChains.set(input, { input, output, dry, wet, filters, lfo, lfoGain })
      return { input, output }
    },
  },
  // R0-AV Limiter：WaveShaper tanh 天花板软限制 + dry/wet 混合
  limiter: {
    build(ctx, rawParams) {
      const p = normalizeLimiterParams(rawParams)
      const input = ctx.createGain()
      const output = ctx.createGain()
      const dry = ctx.createGain()
      const wet = ctx.createGain()
      const shaper = ctx.createWaveShaper()
      shaper.curve = buildLimiterCurve(p.ceiling!)
      shaper.oversample = '2x'
      dry.gain.value = 1 - p.mix!
      wet.gain.value = p.mix!
      input.connect(dry)
      dry.connect(output)
      input.connect(shaper)
      shaper.connect(wet)
      wet.connect(output)
      limiterChains.set(input, { input, output, dry, wet, shaper, ceiling: p.ceiling! })
      return { input, output }
    },
  },
  // R0-AW Tremolo：LFO 正弦调制增益（gain = 1-depth/2 + depth/2·sin）
  tremolo: {
    build(ctx, rawParams) {
      const p = normalizeTremoloParams(rawParams)
      const half = p.depth! / 2
      const gainNode = ctx.createGain()
      const lfo = ctx.createOscillator()
      const lfoGain = ctx.createGain()
      gainNode.gain.value = 1 - half
      lfo.type = 'sine'
      lfo.frequency.value = p.rate!
      lfoGain.gain.value = half
      lfo.connect(lfoGain)
      lfoGain.connect(gainNode.gain)
      lfo.start()
      tremoloChains.set(gainNode, { gainNode, lfo, lfoGain })
      return { input: gainNode, output: gainNode }
    },
  },
  // R0-AY Multiband Dynamics：低/中/高三段分频 + 每段独立 DynamicsCompressor 后求和
  multiband: {
    build(ctx, rawParams) {
      const p = normalizeMultibandParams(rawParams)
      const input = ctx.createGain()
      const output = ctx.createGain()
      const lowFilter = ctx.createBiquadFilter()
      lowFilter.type = 'lowpass'
      lowFilter.frequency.value = 250
      lowFilter.Q.value = 0.707
      const midHighpass = ctx.createBiquadFilter()
      midHighpass.type = 'highpass'
      midHighpass.frequency.value = 250
      midHighpass.Q.value = 0.707
      const midLowpass = ctx.createBiquadFilter()
      midLowpass.type = 'lowpass'
      midLowpass.frequency.value = 4000
      midLowpass.Q.value = 0.707
      const highFilter = ctx.createBiquadFilter()
      highFilter.type = 'highpass'
      highFilter.frequency.value = 4000
      highFilter.Q.value = 0.707
      const thresholds = [p.lowThreshold!, p.midThreshold!, p.highThreshold!]
      const compressors = thresholds.map((threshold) => {
        const c = ctx.createDynamicsCompressor()
        c.threshold.value = threshold
        c.knee.value = 6
        c.ratio.value = p.ratio!
        c.attack.value = 0.003
        c.release.value = 0.25
        return c
      })
      input.connect(lowFilter)
      lowFilter.connect(compressors[0]!)
      compressors[0]!.connect(output)
      input.connect(midHighpass)
      midHighpass.connect(midLowpass)
      midLowpass.connect(compressors[1]!)
      compressors[1]!.connect(output)
      input.connect(highFilter)
      highFilter.connect(compressors[2]!)
      compressors[2]!.connect(output)
      const filters = [lowFilter, midHighpass, midLowpass, highFilter]
      multibandChains.set(input, { input, output, filters, compressors })
      return { input, output }
    },
  },
  // R0-AZ Auto-Pan：LFO 正弦调制 StereoPannerNode.pan（±depth 左右摆动）
  autopan: {
    build(ctx, rawParams) {
      const p = normalizeAutoPanParams(rawParams)
      const panner = ctx.createStereoPanner()
      const lfo = ctx.createOscillator()
      const lfoGain = ctx.createGain()
      panner.pan.value = 0
      lfo.type = 'sine'
      lfo.frequency.value = p.rate!
      lfoGain.gain.value = p.depth!
      lfo.connect(lfoGain)
      lfoGain.connect(panner.pan)
      lfo.start()
      autoPanChains.set(panner, { panner, lfo, lfoGain })
      return { input: panner, output: panner }
    },
  },
  // R0-BD Noise Gate：AudioWorklet 峰值包络门限（阈值/启动/释放/衰减范围）；模块未就绪时旁路并触发加载
  noisegate: {
    build(ctx, rawParams) {
      const p = normalizeNoiseGateParams(rawParams)
      if (isNoiseGateWorkletReady(ctx)) {
        const node = new AudioWorkletNode(ctx, NOISE_GATE_PROCESSOR_NAME, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          parameterData: {
            threshold: p.threshold!,
            attack: p.attack!,
            release: p.release!,
            range: p.range!,
          },
        })
        noiseGateChains.set(node, { parameters: node.parameters })
        return node
      }
      void ensureNoiseGateWorklet(ctx)
      const fallback = ctx.createGain()
      noiseGateChains.set(fallback, { parameters: null })
      return fallback
    },
  },
}