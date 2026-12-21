// R0-AX 效果预设目录：每种效果提供 1–3 个命名预设，值为已归一化参数（不改变工程 schema）。

import { defaultParams, normalizeEffectParams, type EffectParams, type EffectType } from './index'

export interface EffectPreset {
  id: string
  name: string
  params: EffectParams
}

const EQ_BASE = defaultParams('eq')

export const EFFECT_PRESETS: Record<EffectType, readonly EffectPreset[]> = {
  gain: [
    { id: 'unity', name: '原声 0 dB', params: { gain: 1 } },
    { id: 'minus6', name: '-6 dB', params: { gain: 0.5 } },
    { id: 'boost', name: '+3 dB', params: { gain: 1.4125 } },
  ],
  pan: [
    { id: 'center', name: '居中', params: { pan: 0 } },
    { id: 'left80', name: '左 80%', params: { pan: -0.8 } },
    { id: 'right80', name: '右 80%', params: { pan: 0.8 } },
  ],
  invertPhase: [{ id: 'invert180', name: '反相 180°', params: {} }],
  eq: [
    { id: 'flat', name: '平直响应', params: { ...EQ_BASE } },
    {
      id: 'vocal',
      name: '人声明亮',
      params: { ...EQ_BASE, g125: -1.5, g250: -1, g2k: 1, g4k: 2, g8k: 2.5 },
    },
    {
      id: 'warm',
      name: '温暖低频',
      params: { ...EQ_BASE, g62: 2, g125: 2.5, g4k: -1.5, g8k: -2 },
    },
  ],
  compressor: [
    {
      id: 'gentle',
      name: '轻压缩',
      params: { threshold: -18, knee: 30, ratio: 3, attack: 0.005, release: 0.2 },
    },
    {
      id: 'drum',
      name: '鼓组',
      params: { threshold: -24, knee: 6, ratio: 6, attack: 0.002, release: 0.1 },
    },
    {
      id: 'hard',
      name: '强压缩',
      params: { threshold: -30, knee: 10, ratio: 12, attack: 0.001, release: 0.08 },
    },
  ],
  delay: [
    { id: 'slapback', name: 'Slapback 90ms', params: { delayTime: 0.09, feedback: 0.15, mix: 0.35 } },
    { id: 'echo', name: '长回声 450ms', params: { delayTime: 0.45, feedback: 0.5, mix: 0.5 } },
    { id: 'dub', name: 'Dub 600ms', params: { delayTime: 0.6, feedback: 0.7, mix: 0.45 } },
  ],
  filter: [
    { id: 'muffle', name: '闷音 800Hz', params: { frequency: 800, resonance: 0.7, mode: 0 } },
    { id: 'thin', name: '削薄 1.5kHz', params: { frequency: 1500, resonance: 0.7, mode: 1 } },
  ],
  reverb: [
    { id: 'room', name: '房间', params: { decay: 0.8, mix: 0.3 } },
    { id: 'hall', name: '大厅', params: { decay: 2.5, mix: 0.4 } },
    { id: 'plate', name: '板式', params: { decay: 1.4, mix: 0.25 } },
  ],
  distortion: [
    { id: 'crunch', name: 'Crunch', params: { drive: 6, mix: 1, level: 0.7 } },
    { id: 'fuzz', name: 'Fuzz', params: { drive: 30, mix: 1, level: 0.5 } },
    { id: 'warm', name: 'Warm Drive', params: { drive: 3, mix: 0.6, level: 0.8 } },
  ],
  chorus: [
    { id: 'subtle', name: '轻柔合唱', params: { rate: 0.5, depth: 0.003, baseDelay: 0.012, mix: 0.35 } },
    { id: 'wide', name: '宽合唱', params: { rate: 1.2, depth: 0.007, baseDelay: 0.018, mix: 0.5 } },
  ],
  flanger: [
    {
      id: 'jet',
      name: 'Jet',
      params: { rate: 0.25, depth: 0.003, baseDelay: 0.002, feedback: 0.75, mix: 0.5 },
    },
    {
      id: 'slow',
      name: '慢扫',
      params: { rate: 0.1, depth: 0.002, baseDelay: 0.004, feedback: 0.4, mix: 0.5 },
    },
  ],
  phaser: [
    { id: 'classic', name: '经典移相', params: { rate: 0.5, baseFreq: 1000, depth: 800, mix: 0.5 } },
    { id: 'deep', name: '深度扫频', params: { rate: 0.2, baseFreq: 1200, depth: 1000, mix: 0.6 } },
  ],
  limiter: [
    { id: 'minus6', name: '-6 dB 安全', params: { ceiling: -6, mix: 1 } },
    { id: 'minus12', name: '-12 dB 限制', params: { ceiling: -12, mix: 1 } },
    { id: 'parallel', name: '并行 50%', params: { ceiling: -6, mix: 0.5 } },
  ],
  tremolo: [
    { id: 'slow', name: '慢颤 2Hz', params: { rate: 2, depth: 1 } },
    { id: 'classic', name: '经典 5Hz', params: { rate: 5, depth: 0.6 } },
    { id: 'fast', name: '快速 8Hz', params: { rate: 8, depth: 0.5 } },
  ],
  multiband: [
    {
      id: 'gentle',
      name: '轻多段',
      params: { lowThreshold: -18, midThreshold: -18, highThreshold: -18, ratio: 3 },
    },
    {
      id: 'broadcast',
      name: '广播控制',
      params: { lowThreshold: -24, midThreshold: -30, highThreshold: -24, ratio: 6 },
    },
    {
      id: 'midfocus',
      name: '中频压制',
      params: { lowThreshold: 0, midThreshold: -60, highThreshold: 0, ratio: 20 },
    },
  ],
  autopan: [
    { id: 'slow', name: '慢速 0.5Hz', params: { rate: 0.5, depth: 0.7 } },
    { id: 'classic', name: '经典 1Hz', params: { rate: 1, depth: 0.8 } },
    { id: 'fast', name: '快速 3Hz', params: { rate: 3, depth: 0.6 } },
  ],
  noisegate: [
    {
      id: 'gentle',
      name: '轻柔降噪',
      params: { threshold: -50, attack: 0.005, release: 0.12, range: -40 },
    },
    {
      id: 'vocal',
      name: '人声门限',
      params: { threshold: -36, attack: 0.003, release: 0.15, range: -60 },
    },
    {
      id: 'hard',
      name: '硬门限',
      params: { threshold: -24, attack: 0.001, release: 0.08, range: -90 },
    },
  ],
}

export function presetsForEffect(type: EffectType): readonly EffectPreset[] {
  return EFFECT_PRESETS[type] ?? []
}

/** 返回与当前参数（经归一化）数值一致的预设；无匹配返回 null（UI 显示“自定义”）。 */
export function findMatchingPreset(
  type: EffectType,
  params: EffectParams,
  presets: readonly EffectPreset[] = presetsForEffect(type),
): EffectPreset | null {
  const normalized = normalizeEffectParams(type, params)
  for (const preset of presets) {
    const candidate = normalizeEffectParams(type, preset.params)
    const keys = new Set([...Object.keys(normalized), ...Object.keys(candidate)])
    let match = true
    for (const key of keys) {
      const a = normalized[key]
      const b = candidate[key]
      if (a === undefined || b === undefined || Math.abs(a - b) > 1e-6) {
        match = false
        break
      }
    }
    if (match) return preset
  }
  return null
}
