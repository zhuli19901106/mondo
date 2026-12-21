// 共享音频图：把「工程数据」编译成实时 / 离线都能用的节点图。
// 关键约束：播放和导出必须走同一套构建逻辑，否则听到的和导出的不是同一首歌。

import type { AudioTrack, EffectInstance } from './Clip'
import { buildEffectChain, type EffectNode } from './effects'

/** 计算轨道有效增益：mute / solo 在这里统一处理。 */
export function computeTrackGain(track: AudioTrack, allTracks: AudioTrack[]): number {
  if (track.muted) return 0
  const anySolo = allTracks.some((t) => t.solo)
  if (anySolo && !track.solo) return 0
  return track.gain
}

export interface TrackGraph {
  /** 音源统一接到这里；重建效果链时不断开已有音源 */
  input: GainNode
  gain: GainNode
  panner: StereoPannerNode
  analyser: AnalyserNode
  effects: EffectNode[]
  rebuildEffects: (effects: EffectInstance[]) => void
  dispose: () => void
}

/**
 * 构建单条轨道：source → input → [effect chain] → gain → panner → analyser → destination
 * 效果链的出口必须接回 gain —— 这是旧实现里断掉的一环。
 */
export function buildTrackGraph(
  ctx: BaseAudioContext,
  track: AudioTrack,
  allTracks: AudioTrack[],
  destination: AudioNode,
): TrackGraph {
  const input = ctx.createGain()
  const gain = ctx.createGain()
  gain.gain.value = computeTrackGain(track, allTracks)
  const panner = ctx.createStereoPanner()
  panner.pan.value = track.pan
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 1024
  analyser.smoothingTimeConstant = 0.6

  gain.connect(panner)
  panner.connect(analyser)
  analyser.connect(destination)

  let nodes: EffectNode[] = []
  let chainInput: AudioNode | null = null
  let chainOutput: AudioNode | null = null

  const rebuildEffects = (effects: EffectInstance[]) => {
    // 断开 input 的所有下游，但不要碰 input 的上游（正在播放的 source）
    try {
      input.disconnect()
    } catch {
      /* already disconnected */
    }
    for (const n of nodes) n.dispose()
    const chain = buildEffectChain(ctx, effects)
    nodes = chain.nodes
    chainInput = chain.input
    chainOutput = chain.output
    if (chainInput) {
      input.connect(chainInput)
    } else {
      input.connect(gain)
    }
    if (chainOutput) {
      chainOutput.connect(gain)
    }
  }

  rebuildEffects(track.effects ?? [])

  return {
    input,
    gain,
    panner,
    analyser,
    get effects() {
      return nodes
    },
    rebuildEffects,
    dispose: () => {
      try {
        input.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      for (const n of nodes) n.dispose()
      nodes = []
      try {
        gain.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      try {
        panner.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      try {
        analyser.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
    },
  }
}

export interface MasterGraph {
  gain: GainNode
  analyser: AnalyserNode
}

/** masterGain → analyser → destination */
export function buildMasterGraph(
  ctx: BaseAudioContext,
  destination: AudioNode,
  gainValue: number,
): MasterGraph {
  const gain = ctx.createGain()
  gain.gain.value = gainValue
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 1024
  analyser.smoothingTimeConstant = 0.6
  gain.connect(analyser)
  analyser.connect(destination)
  return { gain, analyser }
}

/** 确定性噪声，保证实时 / 离线生成的 IR 一致。 */
function seededRandom(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0xffffffff
  }
}

/** 合成指数衰减 impulse response。 */
export function buildImpulseResponse(
  ctx: BaseAudioContext,
  durationSec = 1,
  decay = 4,
  seed = 0x9e3779b9,
): AudioBuffer {
  const rate = ctx.sampleRate
  const length = Math.max(1, Math.floor(rate * durationSec))
  const buf = ctx.createBuffer(2, length, rate)
  const rand = seededRandom(seed)
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch)
    for (let i = 0; i < length; i++) {
      const t = i / length
      data[i] = (rand() * 2 - 1) * Math.pow(1 - t, decay)
    }
  }
  return buf
}

export interface ReverbGraph {
  input: GainNode
  level: GainNode
  setLevel: (value: number) => void
  setEnabled: (enabled: boolean, level: number) => void
}

/** 混响发送总线：send → input → convolver → level → destination */
export function buildReverbGraph(
  ctx: BaseAudioContext,
  destination: AudioNode,
  level: number,
  enabled: boolean,
): ReverbGraph {
  const input = ctx.createGain()
  const convolver = ctx.createConvolver()
  convolver.buffer = buildImpulseResponse(ctx)
  const levelNode = ctx.createGain()
  levelNode.gain.value = enabled ? level : 0
  input.connect(convolver)
  convolver.connect(levelNode)
  levelNode.connect(destination)
  return {
    input,
    level: levelNode,
    setLevel: (value: number) => {
      levelNode.gain.setTargetAtTime(value, ctx.currentTime, 0.01)
    },
    setEnabled: (isEnabled: boolean, value: number) => {
      levelNode.gain.setTargetAtTime(isEnabled ? value : 0, ctx.currentTime, 0.01)
    },
  }
}

/** 工程内所有 clip 结束时间的最大值。 */
export function projectEndSec(clips: { startTime: number; duration: number }[]): number {
  let max = 0
  for (const c of clips) {
    const end = c.startTime + c.duration
    if (end > max) max = end
  }
  return max
}

const MIN_EDGE_FADE = 0.005

/**
 * 给 clip 的 GainNode 写入淡入 / 淡出包络。
 * - fadeIn / fadeOut 是相对 clip 起点的秒数
 * - 支持从 clip 中间开始播放（seek / loop）
 * - 即使没有显式 fade，也给首尾 5ms 斜坡，避免爆音
 */
export function applyClipFade(
  param: AudioParam,
  when: number,
  playDuration: number,
  baseGain: number,
  localStart: number,
  clipDuration: number,
  fadeIn: number,
  fadeOut: number,
): void {
  const inLen = Math.max(0, Math.min(fadeIn, clipDuration))
  const outLen = Math.max(0, Math.min(fadeOut, clipDuration))
  const localEnd = localStart + playDuration

  const gainAt = (t: number): number => {
    if (inLen > 0 && t < inLen) return baseGain * (t / inLen)
    if (outLen > 0 && t > clipDuration - outLen) {
      return baseGain * Math.max(0, (clipDuration - t) / outLen)
    }
    return baseGain
  }

  // 起点：没有显式 fadeIn 时，无论从 clip 头还是中间进入，都从 0 斜坡到 base，
  // 消掉 seek / loop 边界处的起音点击
  const needsEdgeFadeIn = inLen <= 0
  const atStart = needsEdgeFadeIn ? 0 : gainAt(localStart)
  param.setValueAtTime(Math.max(0, atStart), when)

  if (inLen > 0 && localStart < inLen) {
    param.linearRampToValueAtTime(baseGain, when + (inLen - localStart))
  } else if (needsEdgeFadeIn) {
    param.linearRampToValueAtTime(
      baseGain,
      when + Math.min(MIN_EDGE_FADE, Math.max(0.001, playDuration)),
    )
  }

  // 终点：正常 clip 结束 / 部分播放结束
  if (outLen > 0 && localEnd > clipDuration - outLen) {
    const fadeStartLocal = Math.max(localStart, clipDuration - outLen)
    param.setValueAtTime(gainAt(fadeStartLocal), when + (fadeStartLocal - localStart))
    const endLocal = Math.min(localEnd, clipDuration)
    param.linearRampToValueAtTime(0, when + (endLocal - localStart))
  } else {
    // 没有显式 fadeOut 时，在最后 5ms 内收掉，避免 stop() 的点击
    const rampStartLocal = Math.max(localStart, localEnd - MIN_EDGE_FADE)
    param.setValueAtTime(gainAt(rampStartLocal), when + (rampStartLocal - localStart))
    param.linearRampToValueAtTime(0, when + playDuration)
  }
}
