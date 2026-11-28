// 节拍器数据模型：Audition 把节拍器当成“特殊音轨”，这里保持一致。
// pattern 按每小节逐拍描述重音；长度由拍号决定。

export type MetronomeAccent = 'strong' | 'weak' | 'subdivision' | 'none'

export type MetronomeSoundId =
  | 'beep'
  | 'africa1'
  | 'africa2'
  | 'rim'
  | 'snare'
  | 'latin1'
  | 'latin2'
  | 'latin3'
  | 'woodblock'
  | 'handdrum'

export interface MetronomeSettings {
  enabled: boolean
  pattern: MetronomeAccent[]
  sound: MetronomeSoundId
  gain: number
}

export const METRONOME_SOUNDS: Array<{ id: MetronomeSoundId; label: string }> = [
  { id: 'beep', label: '哔哔声' },
  { id: 'africa1', label: '非洲 1' },
  { id: 'africa2', label: '非洲 2' },
  { id: 'rim', label: '镜鼓声' },
  { id: 'snare', label: '小鼓' },
  { id: 'latin1', label: '拉丁 1' },
  { id: 'latin2', label: '拉丁 2' },
  { id: 'latin3', label: '拉丁 3' },
  { id: 'woodblock', label: '根管声' },
  { id: 'handdrum', label: '手鼓' },
]

export interface MetronomeSoundSpec {
  waveform: OscillatorType
  strongFreq: number
  weakFreq: number
  subdivisionFreq: number
  duration: number
  /** 有值时使用噪声脉冲，而不是振荡器 */
  noise?: 'high' | 'mid' | 'low'
  /** 振荡器音高在持续时间内下滑的比例 */
  pitchDrop?: number
}

export const METRONOME_SOUND_SPECS: Record<MetronomeSoundId, MetronomeSoundSpec> = {
  beep: {
    waveform: 'square',
    strongFreq: 1000,
    weakFreq: 800,
    subdivisionFreq: 1300,
    duration: 0.06,
  },
  africa1: {
    waveform: 'sine',
    strongFreq: 700,
    weakFreq: 520,
    subdivisionFreq: 900,
    duration: 0.09,
    pitchDrop: 0.72,
  },
  africa2: {
    waveform: 'triangle',
    strongFreq: 900,
    weakFreq: 620,
    subdivisionFreq: 1100,
    duration: 0.08,
    pitchDrop: 0.8,
  },
  rim: {
    waveform: 'square',
    strongFreq: 1600,
    weakFreq: 1300,
    subdivisionFreq: 1900,
    duration: 0.035,
    noise: 'high',
  },
  snare: {
    waveform: 'triangle',
    strongFreq: 1200,
    weakFreq: 1000,
    subdivisionFreq: 1500,
    duration: 0.09,
    noise: 'mid',
  },
  latin1: {
    waveform: 'sine',
    strongFreq: 1600,
    weakFreq: 1200,
    subdivisionFreq: 1900,
    duration: 0.04,
  },
  latin2: {
    waveform: 'sine',
    strongFreq: 500,
    weakFreq: 400,
    subdivisionFreq: 650,
    duration: 0.07,
    pitchDrop: 0.85,
  },
  latin3: {
    waveform: 'triangle',
    strongFreq: 1300,
    weakFreq: 1000,
    subdivisionFreq: 1600,
    duration: 0.05,
  },
  woodblock: {
    waveform: 'square',
    strongFreq: 1800,
    weakFreq: 1500,
    subdivisionFreq: 2200,
    duration: 0.03,
  },
  handdrum: {
    waveform: 'sine',
    strongFreq: 300,
    weakFreq: 220,
    subdivisionFreq: 400,
    duration: 0.12,
    pitchDrop: 0.7,
  },
}

export const METRONOME_ACCENTS: Array<{
  id: MetronomeAccent
  label: string
  color: string
}> = [
  { id: 'strong', label: '强拍', color: '#5db95d' },
  { id: 'weak', label: '弱拍', color: '#d98b7a' },
  { id: 'subdivision', label: '分割数', color: '#c9bc4b' },
  { id: 'none', label: '无', color: '#3a3f47' },
]

export function metronomeAccentColor(accent: MetronomeAccent): string {
  return METRONOME_ACCENTS.find((a) => a.id === accent)?.color ?? '#3a3f47'
}

export function metronomeSoundLabel(id: MetronomeSoundId): string {
  return METRONOME_SOUNDS.find((s) => s.id === id)?.label ?? id
}

/** 6/8 按八分音符计 6 拍，其余按分子。 */
export function metronomeBeatsPerBar(timeSignature: string): number {
  if (timeSignature === '6/8') return 6
  const n = parseInt(timeSignature.split('/')[0] ?? '4', 10)
  return Number.isFinite(n) && n > 0 ? n : 4
}

export function defaultMetronomePattern(timeSignature: string): MetronomeAccent[] {
  const beats = metronomeBeatsPerBar(timeSignature)
  if (timeSignature === '6/8') {
    return ['strong', 'weak', 'weak', 'strong', 'weak', 'weak']
  }
  return Array.from({ length: beats }, (_, i) => (i === 0 ? 'strong' : 'weak'))
}

/** 拍号变化 / 旧工程缺字段时，把 pattern 调整到正确长度。 */
export function normalizeMetronomePattern(
  pattern: MetronomeAccent[] | undefined,
  timeSignature: string,
): MetronomeAccent[] {
  const beats = metronomeBeatsPerBar(timeSignature)
  const fallback = defaultMetronomePattern(timeSignature)
  if (!pattern || pattern.length === 0) return fallback
  return Array.from({ length: beats }, (_, i) => {
    const value = pattern[i]
    if (value === 'strong' || value === 'weak' || value === 'subdivision' || value === 'none') {
      return value
    }
    return fallback[i] ?? 'weak'
  })
}

export function isMetronomeSoundId(value: unknown): value is MetronomeSoundId {
  return typeof value === 'string' && METRONOME_SOUNDS.some((s) => s.id === value)
}
