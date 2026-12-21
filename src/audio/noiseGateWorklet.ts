// R0-BD 噪声门 AudioWorklet：按峰值包络与阈值计算增益，支持 threshold/attack/release/range。
// 处理器源码以 Blob URL 注册到对应 BaseAudioContext（实时 AudioContext 与离线 OfflineAudioContext 各自注册）。

export const NOISE_GATE_PROCESSOR_NAME = 'mondo-noise-gate'

const PROCESSOR_SOURCE = `
class MondoNoiseGateProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: -40, minValue: -80, maxValue: 0, automationRate: 'k-rate' },
      { name: 'attack', defaultValue: 0.003, minValue: 0.0005, maxValue: 0.1, automationRate: 'k-rate' },
      { name: 'release', defaultValue: 0.15, minValue: 0.01, maxValue: 2, automationRate: 'k-rate' },
      { name: 'range', defaultValue: -60, minValue: -90, maxValue: 0, automationRate: 'k-rate' },
    ]
  }
  constructor() {
    super()
    this.env = 0
    this.gate = 0
  }
  process(inputs, outputs, parameters) {
    const input = inputs[0]
    const output = outputs[0]
    if (!input || !output || input.length === 0) return true
    const frames = input[0].length
    const channels = Math.min(input.length, output.length)
    const thresholdLin = Math.pow(10, parameters.threshold[0] / 20)
    const attackSec = Math.max(0.0005, parameters.attack[0])
    const releaseSec = Math.max(0.01, parameters.release[0])
    const attackCoef = Math.exp(-1 / (sampleRate * attackSec))
    const releaseCoef = Math.exp(-1 / (sampleRate * releaseSec))
    const floor = Math.pow(10, parameters.range[0] / 20)
    for (let i = 0; i < frames; i++) {
      let peak = 0
      for (let c = 0; c < input.length; c++) {
        const a = Math.abs(input[c][i])
        if (a > peak) peak = a
      }
      const detectCoef = peak > this.env ? attackCoef : releaseCoef
      this.env = peak + (this.env - peak) * detectCoef
      const target = this.env >= thresholdLin ? 1 : 0
      const gateCoef = target > this.gate ? attackCoef : releaseCoef
      this.gate = target + (this.gate - target) * gateCoef
      const gain = floor + (1 - floor) * this.gate
      for (let c = 0; c < channels; c++) {
        output[c][i] = input[c][i] * gain
      }
    }
    return true
  }
}
registerProcessor('${NOISE_GATE_PROCESSOR_NAME}', MondoNoiseGateProcessor)
`

const readyContexts = new WeakSet<BaseAudioContext>()
const pendingModules = new WeakMap<BaseAudioContext, Promise<boolean>>()

export function isNoiseGateWorkletReady(ctx: BaseAudioContext): boolean {
  return readyContexts.has(ctx)
}

/** 幂等注册噪声门 Worklet 模块；不支持或失败时返回 false（调用方回退旁路并警告）。 */
export function ensureNoiseGateWorklet(ctx: BaseAudioContext): Promise<boolean> {
  if (readyContexts.has(ctx)) return Promise.resolve(true)
  const pending = pendingModules.get(ctx)
  if (pending) return pending
  const promise = (async () => {
    try {
      if (typeof AudioWorkletNode === 'undefined' || !ctx.audioWorklet) return false
      const blob = new Blob([PROCESSOR_SOURCE], { type: 'application/javascript' })
      const url = URL.createObjectURL(blob)
      try {
        await ctx.audioWorklet.addModule(url)
      } finally {
        URL.revokeObjectURL(url)
      }
      readyContexts.add(ctx)
      return true
    } catch (err) {
      console.warn('[mondo] failed to register noise gate worklet', err)
      return false
    }
  })()
  pendingModules.set(ctx, promise)
  return promise
}
