// R0-BR / R5.1：EffectRegistry 统一效果/处理注册表。
// - 实时效果（17 类）与离线 Process 共用同一份元数据：id/kind/category/参数范围/默认值/单位/作用域/帮助锚点。
// - Process 算法提供纯函数 apply（不依赖 AudioContext），供片段 Process 与批量处理复用。
// - 本首切片声明作用域；当前 UI 实际入口为实时效果架（track）与片段离线处理（clip）/批处理（file）。

import {
  EQ_BAND_KEYS,
  defaultParams,
  normalizeEffectParams,
  type EffectParams,
  type EffectType,
} from './index'
import { EFFECT_PRESETS, type EffectPreset } from './presets'
import { normalizeTimeTransformOptions, processTimePitch } from '../timeTransform'

export type { EffectParams } from './index'

export type EffectKind = 'realtime' | 'process' | 'both'

export type EffectScope = 'track' | 'clip' | 'file' | 'bus' | 'master' | 'selection' | 'session'

export type EffectCategory =
  | 'amplitude'
  | 'stereo'
  | 'phase'
  | 'eq'
  | 'dynamics'
  | 'delay'
  | 'reverb'
  | 'distortion'
  | 'modulation'
  | 'restoration'
  | 'timePitch'

export const EFFECT_CATEGORY_LABELS: Readonly<Record<EffectCategory, string>> = {
  amplitude: '振幅与动态',
  stereo: '立体声',
  phase: '相位',
  eq: '滤波与均衡',
  dynamics: '动态',
  delay: '延迟',
  reverb: '混响',
  distortion: '失真',
  modulation: '调制',
  restoration: '修复与诊断',
  timePitch: '时间与变调',
}

export type EffectParamFormat =
  | 'number'
  | 'db'
  | 'linearDb'
  | 'hz'
  | 'ms'
  | 'seconds'
  | 'percent'
  | 'ratio'
  | 'semitone'
  | 'multiplier'
  | 'drive'
  | 'pan'
  | 'options'

export interface EffectParamOption {
  value: number
  label: string
}

export interface EffectParamDefinition {
  key: string
  label: string
  min: number
  max: number
  default: number
  step: number
  unit?: string
  format: EffectParamFormat
  curve?: 'linear' | 'log'
  options?: readonly EffectParamOption[]
}

export interface EffectDefinition {
  id: string
  name: string
  kind: EffectKind
  category: EffectCategory
  description: string
  scopes: readonly EffectScope[]
  params: readonly EffectParamDefinition[]
  defaults: Readonly<EffectParams>
  docsAnchor: string
  manualPath: string
  keywords: readonly string[]
  presets?: readonly EffectPreset[]
  /** 仅 Process 定义：纯函数离线处理（输入不修改） */
  apply?: (channels: readonly Float32Array[], params: EffectParams) => Float32Array[]
}

export interface EffectRegistrySummary {
  total: number
  realtime: number
  process: number
  processAlgorithms: string[]
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function param(
  key: string,
  label: string,
  min: number,
  max: number,
  def: number,
  step: number,
  format: EffectParamFormat,
  extra: Partial<EffectParamDefinition> = {},
): EffectParamDefinition {
  return { key, label, min, max, default: def, step, format, ...extra }
}

function pct(key: string, label: string, def = 0.5): EffectParamDefinition {
  return param(key, label, 0, 1, def, 0.01, 'percent')
}

function db(
  key: string,
  label: string,
  min: number,
  max: number,
  def: number,
  step = 0.5,
): EffectParamDefinition {
  return param(key, label, min, max, def, step, 'db')
}

function hz(
  key: string,
  label: string,
  min: number,
  max: number,
  def: number,
  step: number,
): EffectParamDefinition {
  return param(key, label, min, max, def, step, 'hz', {
    curve: min >= 100 ? 'log' : 'linear',
  })
}

function ms(
  key: string,
  label: string,
  min: number,
  max: number,
  def: number,
  step: number,
): EffectParamDefinition {
  return param(key, label, min, max, def, step, 'ms')
}

const EQ_PARAMS: readonly EffectParamDefinition[] = [
  ...EQ_BAND_KEYS.map((key, index) =>
    db(key, `${[31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000][index]} Hz`, -15, 15, 0, 0.5),
  ),
  db('output', '输出增益', -12, 12, 0, 0.1),
]

const REALTIME_DEFINITIONS: readonly EffectDefinition[] = [
  {
    id: 'gain',
    name: '增益',
    kind: 'realtime',
    category: 'amplitude',
    description: '实时轨道增益（线性 0..2，界面按 dB 显示）',
    scopes: ['track'],
    params: [param('gain', '增益', 0, 2, 1, 0.01, 'linearDb')],
    defaults: defaultParams('gain'),
    docsAnchor: 'effect:gain',
    manualPath: '轨道头 FX → 添加效果 → 增益',
    keywords: ['gain', 'volume', '音量', '增益'],
    presets: EFFECT_PRESETS.gain,
  },
  {
    id: 'pan',
    name: '声像',
    kind: 'realtime',
    category: 'stereo',
    description: '实时左右声像（-1..1）',
    scopes: ['track'],
    params: [param('pan', '声像', -1, 1, 0, 0.01, 'pan')],
    defaults: defaultParams('pan'),
    docsAnchor: 'effect:pan',
    manualPath: '轨道头 FX → 添加效果 → 声像',
    keywords: ['pan', 'stereo', '声像', '左右'],
    presets: EFFECT_PRESETS.pan,
  },
  {
    id: 'invertPhase',
    name: '反相',
    kind: 'realtime',
    category: 'phase',
    description: '将信号反相 180°（无参数）',
    scopes: ['track'],
    params: [],
    defaults: defaultParams('invertPhase'),
    docsAnchor: 'effect:invertPhase',
    manualPath: '轨道头 FX → 添加效果 → 反相',
    keywords: ['phase', 'invert', '反相', '相位'],
    presets: EFFECT_PRESETS.invertPhase,
  },
  {
    id: 'eq',
    name: '10 段图示均衡器',
    kind: 'realtime',
    category: 'eq',
    description: '10 段图示均衡（31Hz–16kHz ±15dB）+ 输出增益',
    scopes: ['track'],
    params: EQ_PARAMS,
    defaults: defaultParams('eq'),
    docsAnchor: 'effect:eq',
    manualPath: '轨道头 FX → 添加效果 → 均衡器',
    keywords: ['eq', 'equalizer', '均衡', '频段'],
    presets: EFFECT_PRESETS.eq,
  },
  {
    id: 'compressor',
    name: '压缩器',
    kind: 'realtime',
    category: 'dynamics',
    description: '动态压缩器（阈值/拐点/压缩比/启动/释放）',
    scopes: ['track'],
    params: [
      db('threshold', '阈值', -60, 0, -24),
      param('knee', '拐点', 0, 40, 30, 1, 'db'),
      param('ratio', '压缩比', 1, 20, 4, 0.1, 'ratio'),
      ms('attack', '启动', 0, 1, 0.003, 0.001),
      ms('release', '释放', 0, 1, 0.25, 0.01),
    ],
    defaults: defaultParams('compressor'),
    docsAnchor: 'effect:compressor',
    manualPath: '轨道头 FX → 添加效果 → 压缩器',
    keywords: ['compressor', 'dynamics', '压缩', '动态'],
    presets: EFFECT_PRESETS.compressor,
  },
  {
    id: 'delay',
    name: '延迟',
    kind: 'realtime',
    category: 'delay',
    description: '反馈延迟/回声（20ms–1s，反馈与混合）',
    scopes: ['track'],
    params: [
      ms('delayTime', '延迟时间', 0.02, 1, 0.25, 0.01),
      pct('feedback', '反馈', 0.3),
      pct('mix', '混合', 0.3),
    ],
    defaults: defaultParams('delay'),
    docsAnchor: 'effect:delay',
    manualPath: '轨道头 FX → 添加效果 → 延迟',
    keywords: ['delay', 'echo', '延迟', '回声'],
    presets: EFFECT_PRESETS.delay,
  },
  {
    id: 'filter',
    name: '滤波',
    kind: 'realtime',
    category: 'eq',
    description: '低通/高通二阶滤波器（频率/共振/Q/模式）',
    scopes: ['track'],
    params: [
      hz('frequency', '频率', 20, 20000, 1000, 10),
      param('resonance', '共振 Q', 0.1, 20, 1, 0.1, 'number'),
      param('mode', '模式', 0, 1, 0, 1, 'options', {
        options: [
          { value: 0, label: '低通' },
          { value: 1, label: '高通' },
        ],
      }),
    ],
    defaults: defaultParams('filter'),
    docsAnchor: 'effect:filter',
    manualPath: '轨道头 FX → 添加效果 → 滤波',
    keywords: ['filter', 'lowpass', 'highpass', '滤波', '低通', '高通'],
    presets: EFFECT_PRESETS.filter,
  },
  {
    id: 'reverb',
    name: '混响',
    kind: 'realtime',
    category: 'reverb',
    description: '卷积混响（衰减/混合）',
    scopes: ['track'],
    params: [
      param('decay', '衰减', 0.2, 5, 1.8, 0.1, 'seconds'),
      pct('mix', '混合', 0.25),
    ],
    defaults: defaultParams('reverb'),
    docsAnchor: 'effect:reverb',
    manualPath: '轨道头 FX → 添加效果 → 混响',
    keywords: ['reverb', '混响', '空间'],
    presets: EFFECT_PRESETS.reverb,
  },
  {
    id: 'distortion',
    name: '失真',
    kind: 'realtime',
    category: 'distortion',
    description: '软削波失真（驱动/混合/输出电平）',
    scopes: ['track'],
    params: [
      param('drive', '驱动', 0.1, 50, 10, 0.1, 'drive'),
      pct('mix', '混合', 1),
      pct('level', '输出电平', 0.5),
    ],
    defaults: defaultParams('distortion'),
    docsAnchor: 'effect:distortion',
    manualPath: '轨道头 FX → 添加效果 → 失真',
    keywords: ['distortion', 'drive', '失真', '过载'],
    presets: EFFECT_PRESETS.distortion,
  },
  {
    id: 'chorus',
    name: '合唱',
    kind: 'realtime',
    category: 'modulation',
    description: '调制延迟合唱（速率/深度/基础延迟/混合）',
    scopes: ['track'],
    params: [
      hz('rate', '速率', 0.05, 10, 0.8, 0.01),
      ms('depth', '深度', 0, 0.02, 0.005, 0.001),
      ms('baseDelay', '基础延迟', 0.002, 0.05, 0.012, 0.001),
      pct('mix', '混合', 0.5),
    ],
    defaults: defaultParams('chorus'),
    docsAnchor: 'effect:chorus',
    manualPath: '轨道头 FX → 添加效果 → 合唱',
    keywords: ['chorus', 'modulation', '合唱', '调制'],
    presets: EFFECT_PRESETS.chorus,
  },
  {
    id: 'flanger',
    name: '镶边',
    kind: 'realtime',
    category: 'modulation',
    description: '短延迟反馈镶边（速率/深度/基础延迟/反馈/混合）',
    scopes: ['track'],
    params: [
      hz('rate', '速率', 0.05, 10, 0.3, 0.01),
      ms('depth', '深度', 0, 0.01, 0.002, 0.001),
      ms('baseDelay', '基础延迟', 0.001, 0.02, 0.003, 0.001),
      pct('feedback', '反馈', 0.5),
      pct('mix', '混合', 0.5),
    ],
    defaults: defaultParams('flanger'),
    docsAnchor: 'effect:flanger',
    manualPath: '轨道头 FX → 添加效果 → 镶边',
    keywords: ['flanger', 'jet', '镶边', '调制'],
    presets: EFFECT_PRESETS.flanger,
  },
  {
    id: 'phaser',
    name: '移相',
    kind: 'realtime',
    category: 'modulation',
    description: '4 级全通移相（速率/中心频率/深度/混合）',
    scopes: ['track'],
    params: [
      hz('rate', '速率', 0.05, 10, 0.5, 0.01),
      hz('baseFreq', '中心频率', 100, 8000, 1000, 10),
      hz('depth', '深度', 0, 3000, 600, 10),
      pct('mix', '混合', 0.5),
    ],
    defaults: defaultParams('phaser'),
    docsAnchor: 'effect:phaser',
    manualPath: '轨道头 FX → 添加效果 → 移相',
    keywords: ['phaser', 'allpass', '移相', '调制'],
    presets: EFFECT_PRESETS.phaser,
  },
  {
    id: 'limiter',
    name: '限制器',
    kind: 'realtime',
    category: 'dynamics',
    description: '硬天花板软削波限制器（天花板/混合）',
    scopes: ['track'],
    params: [db('ceiling', '天花板', -36, 0, -6, 0.1), pct('mix', '混合', 1)],
    defaults: defaultParams('limiter'),
    docsAnchor: 'effect:limiter',
    manualPath: '轨道头 FX → 添加效果 → 限制器',
    keywords: ['limiter', 'ceiling', '限制器', '限制'],
    presets: EFFECT_PRESETS.limiter,
  },
  {
    id: 'tremolo',
    name: '颤音',
    kind: 'realtime',
    category: 'modulation',
    description: '幅度调制颤音（速率/深度）',
    scopes: ['track'],
    params: [hz('rate', '速率', 0.1, 20, 5, 0.01), pct('depth', '深度', 0.5)],
    defaults: defaultParams('tremolo'),
    docsAnchor: 'effect:tremolo',
    manualPath: '轨道头 FX → 添加效果 → 颤音',
    keywords: ['tremolo', '颤音', '调制'],
    presets: EFFECT_PRESETS.tremolo,
  },
  {
    id: 'multiband',
    name: '多段动态',
    kind: 'realtime',
    category: 'dynamics',
    description: '低/中/高三段动态压缩（阈值与压缩比）',
    scopes: ['track'],
    params: [
      db('lowThreshold', '低频阈值', -60, 0, -24),
      db('midThreshold', '中频阈值', -60, 0, -24),
      db('highThreshold', '高频阈值', -60, 0, -24),
      param('ratio', '压缩比', 1, 20, 4, 0.1, 'ratio'),
    ],
    defaults: defaultParams('multiband'),
    docsAnchor: 'effect:multiband',
    manualPath: '轨道头 FX → 添加效果 → 多段动态',
    keywords: ['multiband', 'dynamics', '多段', '动态', '分频'],
    presets: EFFECT_PRESETS.multiband,
  },
  {
    id: 'autopan',
    name: '自动声像',
    kind: 'realtime',
    category: 'modulation',
    description: 'LFO 自动左右声像（速率/深度）',
    scopes: ['track'],
    params: [hz('rate', '速率', 0.1, 10, 1, 0.01), pct('depth', '深度', 0.8)],
    defaults: defaultParams('autopan'),
    docsAnchor: 'effect:autopan',
    manualPath: '轨道头 FX → 添加效果 → 自动声像',
    keywords: ['autopan', 'pan', '自动声像', '调制'],
    presets: EFFECT_PRESETS.autopan,
  },
  {
    id: 'noisegate',
    name: '噪声门',
    kind: 'realtime',
    category: 'restoration',
    description: 'AudioWorklet 峰值包络噪声门（阈值/启动/释放/衰减范围）',
    scopes: ['track'],
    params: [
      db('threshold', '阈值', -80, 0, -40),
      ms('attack', '启动', 0.0005, 0.1, 0.003, 0.0005),
      ms('release', '释放', 0.01, 2, 0.15, 0.01),
      db('range', '衰减范围', -90, 0, -60),
    ],
    defaults: defaultParams('noisegate'),
    docsAnchor: 'effect:noisegate',
    manualPath: '轨道头 FX → 添加效果 → 噪声门',
    keywords: ['noisegate', 'gate', '噪声门', '降噪'],
    presets: EFFECT_PRESETS.noisegate,
  },
]

function applyGainDb(channels: readonly Float32Array[], params: EffectParams): Float32Array[] {
  const gainDb = clamp(Number.isFinite(params.gainDb) ? params.gainDb! : 0, -24, 24)
  const factor = Math.pow(10, gainDb / 20)
  return channels.map((channel) => {
    const out = new Float32Array(channel.length)
    for (let i = 0; i < channel.length; i++) out[i] = (channel[i] ?? 0) * factor
    return out
  })
}

function applyPeakNormalize(channels: readonly Float32Array[], params: EffectParams): Float32Array[] {
  const targetDb = clamp(
    Number.isFinite(params.targetPeakDb) ? params.targetPeakDb! : -1,
    -24,
    0,
  )
  let peak = 0
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const a = Math.abs(channel[i] ?? 0)
      if (a > peak) peak = a
    }
  }
  if (peak <= 1e-9) return channels.map((channel) => new Float32Array(channel))
  const target = Math.pow(10, targetDb / 20)
  const gain = target / peak
  return channels.map((channel) => {
    const out = new Float32Array(channel.length)
    for (let i = 0; i < channel.length; i++) out[i] = (channel[i] ?? 0) * gain
    return out
  })
}

function applyTimeStretchProcess(
  channels: readonly Float32Array[],
  params: EffectParams,
): Float32Array[] {
  const opts = normalizeTimeTransformOptions({
    semitones: params.semitones,
    stretch: params.stretch,
  })
  return processTimePitch(channels, opts)
}

function cloneChannels(channels: readonly Float32Array[]): Float32Array[] {
  return channels.map((channel) => new Float32Array(channel))
}

function applyDcOffsetProcess(channels: readonly Float32Array[]): Float32Array[] {
  return channels.map((channel) => {
    const out = new Float32Array(channel.length)
    if (channel.length === 0) return out
    let sum = 0
    for (let i = 0; i < channel.length; i++) sum += channel[i] ?? 0
    const mean = sum / channel.length
    for (let i = 0; i < channel.length; i++) out[i] = (channel[i] ?? 0) - mean
    return out
  })
}

function applyFadeProcess(
  channels: readonly Float32Array[],
  params: EffectParams,
): Float32Array[] {
  const fadeIn = clamp(Number.isFinite(params.fadeIn) ? params.fadeIn! : 0.1, 0, 0.5)
  const fadeOut = clamp(Number.isFinite(params.fadeOut) ? params.fadeOut! : 0.1, 0, 0.5)
  return channels.map((channel) => {
    const n = channel.length
    const out = new Float32Array(channel)
    const inFrames = Math.round(n * fadeIn)
    const outFrames = Math.round(n * fadeOut)
    for (let i = 0; i < inFrames && i < n; i++) {
      out[i] = (out[i] ?? 0) * (inFrames > 1 ? i / (inFrames - 1) : 0)
    }
    for (let k = 0; k < outFrames && k < n; k++) {
      const idx = n - 1 - k
      out[idx] = (out[idx] ?? 0) * (outFrames > 1 ? k / (outFrames - 1) : 0)
    }
    return out
  })
}

function applyReverseProcess(channels: readonly Float32Array[]): Float32Array[] {
  return channels.map((channel) => {
    const out = new Float32Array(channel.length)
    for (let i = 0; i < channel.length; i++) out[i] = channel[channel.length - 1 - i] ?? 0
    return out
  })
}

function applyChannelConvertProcess(
  channels: readonly Float32Array[],
  params: EffectParams,
): Float32Array[] {
  const mode = Math.round(params.mode ?? 0) >= 1 ? 1 : 0
  if (channels.length === 0) return []
  if (mode === 0) {
    if (channels.length <= 1) return cloneChannels(channels)
    const len = channels[0]?.length ?? 0
    const out = new Float32Array(len)
    const count = channels.length
    for (const channel of channels) {
      for (let i = 0; i < len; i++) out[i] = (out[i] ?? 0) + (channel[i] ?? 0) / count
    }
    return [out]
  }
  if (channels.length === 1) {
    return [new Float32Array(channels[0]!), new Float32Array(channels[0]!)]
  }
  return cloneChannels(channels)
}

function applyRmsNormalizeProcess(
  channels: readonly Float32Array[],
  params: EffectParams,
): Float32Array[] {
  const targetDb = clamp(
    Number.isFinite(params.targetRmsDb) ? params.targetRmsDb! : -18,
    -40,
    0,
  )
  let sumSq = 0
  let count = 0
  for (const channel of channels) {
    for (let i = 0; i < channel.length; i++) {
      const v = channel[i] ?? 0
      sumSq += v * v
      count++
    }
  }
  const rms = count > 0 ? Math.sqrt(sumSq / count) : 0
  if (rms <= 1e-9) return cloneChannels(channels)
  const factor = Math.pow(10, targetDb / 20) / rms
  return channels.map((channel) => {
    const out = new Float32Array(channel.length)
    for (let i = 0; i < channel.length; i++) out[i] = (channel[i] ?? 0) * factor
    return out
  })
}

const PROCESS_DEFINITIONS: readonly EffectDefinition[] = [
  {
    id: 'process:gain',
    name: '增益（离线）',
    kind: 'process',
    category: 'amplitude',
    description: '对片段振幅应用固定 dB 增益（不硬削波）',
    scopes: ['clip'],
    params: [db('gainDb', '增益', -24, 24, 0, 0.5)],
    defaults: { gainDb: 0 },
    docsAnchor: 'process:gain',
    manualPath: '音频片段右键/命令面板 → 处理片段… → 增益（离线）',
    keywords: ['process', 'gain', '增益', '离线'],
    apply: applyGainDb,
  },
  {
    id: 'process:peakNormalize',
    name: '峰值标准化',
    kind: 'process',
    category: 'amplitude',
    description: '将输入峰值缩放到目标 dBFS（静音保持静音）',
    scopes: ['clip', 'file'],
    params: [db('targetPeakDb', '目标峰值', -24, 0, -1, 0.1)],
    defaults: { targetPeakDb: -1 },
    docsAnchor: 'process:peakNormalize',
    manualPath: '音频片段右键/命令面板 → 处理片段… → 峰值标准化；或 文件 → 批量处理音频…',
    keywords: ['process', 'normalize', 'peak', '标准化', '响度', '峰值'],
    apply: applyPeakNormalize,
  },
  {
    id: 'process:timeStretch',
    name: '变速变调',
    kind: 'process',
    category: 'timePitch',
    description: 'WSOLA 时间伸缩 + 线性重采样变调（-12..12 半音 / 0.5..2 倍率）',
    scopes: ['clip', 'file'],
    params: [
      param('semitones', '变调', -12, 12, 0, 1, 'semitone'),
      param('stretch', '时间倍率', 0.5, 2, 1, 0.05, 'multiplier'),
    ],
    defaults: { semitones: 0, stretch: 1 },
    docsAnchor: 'process:timeStretch',
    manualPath: '音频片段右键/命令面板 → 处理片段… → 变速变调；或 变速变调…',
    keywords: ['process', 'stretch', 'pitch', '变速', '变调', '时间'],
    apply: applyTimeStretchProcess,
  },
  {
    id: 'process:dcOffset',
    name: '去除直流偏移',
    kind: 'process',
    category: 'restoration',
    description: '减去每个声道的平均采样值（DC offset）',
    scopes: ['clip', 'file'],
    params: [],
    defaults: {},
    docsAnchor: 'process:dcOffset',
    manualPath: '音频片段右键/命令面板 → 处理片段… → 去除直流偏移',
    keywords: ['process', 'dc', 'offset', '直流', '偏移'],
    apply: applyDcOffsetProcess,
  },
  {
    id: 'process:fade',
    name: '淡入淡出',
    kind: 'process',
    category: 'amplitude',
    description: '线性淡入/淡出（占片段比例 0..50%，默认各 10%）',
    scopes: ['clip', 'file'],
    params: [
      param('fadeIn', '淡入', 0, 0.5, 0.1, 0.01, 'percent'),
      param('fadeOut', '淡出', 0, 0.5, 0.1, 0.01, 'percent'),
    ],
    defaults: { fadeIn: 0.1, fadeOut: 0.1 },
    docsAnchor: 'process:fade',
    manualPath: '音频片段右键/命令面板 → 处理片段… → 淡入淡出',
    keywords: ['process', 'fade', '淡入', '淡出'],
    apply: applyFadeProcess,
  },
  {
    id: 'process:reverse',
    name: '反转',
    kind: 'process',
    category: 'timePitch',
    description: '将每个声道按时间倒序排列（片段反转）',
    scopes: ['clip', 'file'],
    params: [],
    defaults: {},
    docsAnchor: 'process:reverse',
    manualPath: '音频片段右键/命令面板 → 处理片段… → 反转',
    keywords: ['process', 'reverse', '反转', '倒放'],
    apply: applyReverseProcess,
  },
  {
    id: 'process:channelConvert',
    name: '声道转换',
    kind: 'process',
    category: 'stereo',
    description: '立体声平均合并为单声道，或单声道复制为双声道',
    scopes: ['clip', 'file'],
    params: [
      param('mode', '模式', 0, 1, 0, 1, 'options', {
        options: [
          { value: 0, label: '合并为单声道' },
          { value: 1, label: '复制为立体声' },
        ],
      }),
    ],
    defaults: { mode: 0 },
    docsAnchor: 'process:channelConvert',
    manualPath: '音频片段右键/命令面板 → 处理片段… → 声道转换',
    keywords: ['process', 'channel', 'mono', 'stereo', '声道', '单声道', '立体声'],
    apply: applyChannelConvertProcess,
  },
  {
    id: 'process:rmsNormalize',
    name: 'RMS 标准化',
    kind: 'process',
    category: 'amplitude',
    description: '按全声道均方根（RMS）缩放到目标 dBFS（静音保持静音）',
    scopes: ['clip', 'file'],
    params: [db('targetRmsDb', '目标 RMS', -40, 0, -18, 0.5)],
    defaults: { targetRmsDb: -18 },
    docsAnchor: 'process:rmsNormalize',
    manualPath: '音频片段右键/命令面板 → 处理片段… → RMS 标准化',
    keywords: ['process', 'rms', 'normalize', '标准化', '均方根'],
    apply: applyRmsNormalizeProcess,
  },
]

export const BUILTIN_EFFECT_DEFINITIONS: readonly EffectDefinition[] = [
  ...REALTIME_DEFINITIONS,
  ...PROCESS_DEFINITIONS,
]

function isRealtimeEffectType(id: string): id is EffectType {
  return REALTIME_DEFINITIONS.some((def) => def.id === id)
}

function normalizeByParamMeta(def: EffectDefinition, params: EffectParams | undefined): EffectParams {
  const out: EffectParams = {}
  for (const meta of def.params) {
    const raw = params?.[meta.key]
    let value = Number.isFinite(raw) ? raw! : meta.default
    if (meta.options && meta.options.length > 0) {
      let best = meta.options[0]!
      let bestDist = Math.abs(value - best.value)
      for (const option of meta.options) {
        const dist = Math.abs(value - option.value)
        if (dist < bestDist) {
          best = option
          bestDist = dist
        }
      }
      value = best.value
    } else {
      value = clamp(value, meta.min, meta.max)
    }
    out[meta.key] = value
  }
  return out
}

/** 校验定义自身一致性（返回错误列表；空数组表示合法）。 */
export function validateEffectDefinition(def: EffectDefinition): string[] {
  const errors: string[] = []
  if (!def.id.trim()) errors.push('id 不能为空')
  if (!def.name.trim()) errors.push(`${def.id}: name 不能为空`)
  if (!def.description.trim()) errors.push(`${def.id}: description 不能为空`)
  if (def.scopes.length === 0) errors.push(`${def.id}: scopes 不能为空`)
  if (!def.docsAnchor.trim()) errors.push(`${def.id}: docsAnchor 不能为空`)
  if (!def.manualPath.trim()) errors.push(`${def.id}: manualPath 不能为空`)
  if (def.kind === 'process' || def.kind === 'both') {
    if (typeof def.apply !== 'function') errors.push(`${def.id}: process 缺少 apply`)
  } else if (def.apply) {
    errors.push(`${def.id}: realtime 定义不应带 apply`)
  }
  const keys = new Set<string>()
  for (const meta of def.params) {
    if (keys.has(meta.key)) errors.push(`${def.id}: 参数 ${meta.key} 重复`)
    keys.add(meta.key)
    if (!(meta.min <= meta.max)) errors.push(`${def.id}.${meta.key}: min > max`)
    if (meta.default < meta.min || meta.default > meta.max) {
      errors.push(`${def.id}.${meta.key}: 默认值超出范围`)
    }
    if (!(meta.step > 0)) errors.push(`${def.id}.${meta.key}: step 必须 > 0`)
    if (meta.options) {
      if (!meta.options.some((option) => option.value === meta.default)) {
        errors.push(`${def.id}.${meta.key}: 默认值不在选项中`)
      }
    }
  }
  for (const [key, value] of Object.entries(def.defaults)) {
    if (!keys.has(key)) errors.push(`${def.id}: 默认值含未声明参数 ${key}`)
    if (!Number.isFinite(value)) errors.push(`${def.id}: 默认值 ${key} 非有限数`)
  }
  for (const key of keys) {
    if (!(key in def.defaults)) errors.push(`${def.id}: 参数 ${key} 缺少默认值`)
  }
  return errors
}

export class EffectRegistry {
  private definitions = new Map<string, EffectDefinition>()

  register(def: EffectDefinition): () => void {
    const errors = validateEffectDefinition(def)
    if (errors.length > 0) {
      throw new Error(`EffectRegistry 定义无效：${errors.join('；')}`)
    }
    if (this.definitions.has(def.id)) {
      throw new Error(`EffectRegistry 重复注册：${def.id}`)
    }
    this.definitions.set(def.id, def)
    return () => {
      this.definitions.delete(def.id)
    }
  }

  unregister(id: string): boolean {
    return this.definitions.delete(id)
  }

  get(id: string): EffectDefinition | undefined {
    return this.definitions.get(id)
  }

  list(): EffectDefinition[] {
    return Array.from(this.definitions.values()).sort((a, b) => a.id.localeCompare(b.id))
  }

  listByKind(kind: EffectKind): EffectDefinition[] {
    return this.list().filter((def) => def.kind === kind || def.kind === 'both')
  }

  realtimeEffects(): EffectDefinition[] {
    return this.listByKind('realtime')
  }

  processes(): EffectDefinition[] {
    return this.listByKind('process')
  }

  normalizeParams(id: string, params?: EffectParams | null): EffectParams {
    const def = this.definitions.get(id)
    if (!def) throw new Error(`未知效果/处理：${id}`)
    if (isRealtimeEffectType(id) && id !== 'gain' && id !== 'pan' && id !== 'compressor') {
      return normalizeEffectParams(id, params ?? {})
    }
    return normalizeByParamMeta(def, params ?? undefined)
  }

  /** 应用离线处理算法；未知/非 process 定义抛出可读错误。 */
  applyProcess(
    id: string,
    channels: readonly Float32Array[],
    params?: EffectParams | null,
  ): Float32Array[] {
    const def = this.definitions.get(id)
    if (!def) throw new Error(`未知处理算法：${id}`)
    if ((def.kind !== 'process' && def.kind !== 'both') || !def.apply) {
      throw new Error(`${id} 不是离线处理算法`)
    }
    const normalized = this.normalizeParams(id, params)
    return def.apply(channels, normalized)
  }

  /** 处理参数是否为恒等（用于禁用应用按钮/跳过无意义处理）。 */
  isProcessNoOp(id: string, params?: EffectParams | null): boolean {
    const def = this.definitions.get(id)
    if (!def || (def.kind !== 'process' && def.kind !== 'both')) return true
    const p = this.normalizeParams(id, params)
    if (id === 'process:gain') return Math.abs((p.gainDb ?? 0)) < 1e-6
    if (id === 'process:fade') {
      return Math.abs(p.fadeIn ?? 0) < 1e-6 && Math.abs(p.fadeOut ?? 0) < 1e-6
    }
    if (id === 'process:timeStretch') {
      return Math.abs((p.semitones ?? 0)) < 1e-6 && Math.abs((p.stretch ?? 1) - 1) < 1e-6
    }
    return false
  }

  summary(): EffectRegistrySummary {
    const all = this.list()
    return {
      total: all.length,
      realtime: all.filter((def) => def.kind === 'realtime' || def.kind === 'both').length,
      process: all.filter((def) => def.kind === 'process' || def.kind === 'both').length,
      processAlgorithms: all
        .filter((def) => (def.kind === 'process' || def.kind === 'both') && def.apply)
        .map((def) => def.id),
    }
  }
}

/** 按参数元数据格式化显示值（Process 对话框与测试共用）。 */
export function formatEffectParamValue(
  paramDef: EffectParamDefinition,
  rawValue: number,
): string {
  const value = Number.isFinite(rawValue) ? rawValue : paramDef.default
  if (paramDef.options && paramDef.options.length > 0) {
    let best = paramDef.options[0]!
    let bestDist = Math.abs(value - best.value)
    for (const option of paramDef.options) {
      const dist = Math.abs(value - option.value)
      if (dist < bestDist) {
        best = option
        bestDist = dist
      }
    }
    return best.label
  }
  switch (paramDef.format) {
    case 'db':
      return `${value > 0 ? '+' : ''}${value.toFixed(1)} dB`
    case 'linearDb':
      return `${(20 * Math.log10(Math.max(1e-6, value))).toFixed(1)} dB`
    case 'hz':
      return value >= 1000
        ? `${(value / 1000).toFixed(2)} kHz`
        : `${paramDef.step < 1 ? value.toFixed(2) : Math.round(value)} Hz`
    case 'ms':
      return `${Math.round(value * 1000)} ms`
    case 'seconds':
      return `${value.toFixed(1)} s`
    case 'percent':
      return `${Math.round(value * 100)}%`
    case 'ratio':
      return `${value.toFixed(1)}:1`
    case 'semitone':
      return `${value > 0 ? '+' : ''}${value.toFixed(1)} 半音`
    case 'multiplier':
      return `${value.toFixed(2)}×`
    case 'drive':
      return `x${value.toFixed(1)}`
    case 'pan':
      if (Math.abs(value) < 0.005) return 'C'
      return value < 0 ? `L${Math.round(-value * 100)}` : `R${Math.round(value * 100)}`
    case 'number':
      return value.toFixed(1)
    default:
      return value.toFixed(2)
  }
}

export const effectRegistry = new EffectRegistry()
for (const def of BUILTIN_EFFECT_DEFINITIONS) effectRegistry.register(def)
