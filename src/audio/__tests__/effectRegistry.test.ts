import { describe, expect, it } from 'vitest'
import {
  BUILTIN_EFFECT_DEFINITIONS,
  EFFECT_CATEGORY_LABELS,
  EffectRegistry,
  effectRegistry,
  formatEffectParamValue,
  validateEffectDefinition,
} from '../effects/registry'
import { defaultParams, normalizeEffectParams, type EffectType } from '../effects'
import { EFFECT_PRESETS } from '../effects/presets'

const REALTIME_TYPES: EffectType[] = [
  'gain',
  'pan',
  'invertPhase',
  'eq',
  'compressor',
  'delay',
  'filter',
  'reverb',
  'distortion',
  'chorus',
  'flanger',
  'phaser',
  'limiter',
  'tremolo',
  'multiband',
  'autopan',
  'noisegate',
]

describe('R0-BR EffectRegistry metadata', () => {
  it('registers all 17 realtime effect types and 3 process algorithms with valid definitions', () => {
    const realtime = effectRegistry.realtimeEffects()
    const processes = effectRegistry.processes()
    expect(realtime.map((def) => def.id).sort()).toEqual([...REALTIME_TYPES].sort())
    expect(processes.map((def) => def.id)).toEqual([
      'process:channelConvert',
      'process:dcOffset',
      'process:fade',
      'process:gain',
      'process:peakNormalize',
      'process:reverse',
      'process:rmsNormalize',
      'process:timeStretch',
    ])
    const summary = effectRegistry.summary()
    expect(summary).toMatchObject({ total: 25, realtime: 17, process: 8 })
    expect(summary.processAlgorithms).toHaveLength(8)
    const ids = effectRegistry.list().map((def) => def.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const def of BUILTIN_EFFECT_DEFINITIONS) {
      expect(validateEffectDefinition(def)).toEqual([])
      expect(def.description.trim().length).toBeGreaterThan(0)
      expect(def.scopes.length).toBeGreaterThan(0)
      expect(def.docsAnchor).toMatch(/^(effect|process):/)
      expect(EFFECT_CATEGORY_LABELS[def.category]).toBeTruthy()
    }
    // 实时效果默认值与既有 defaultParams 单一事实一致（避免元数据漂移）
    for (const type of REALTIME_TYPES) {
      const def = effectRegistry.get(type)
      expect(def, `missing ${type}`).toBeTruthy()
      expect(def!.defaults).toEqual(defaultParams(type))
      expect(def!.presets?.length).toBe(EFFECT_PRESETS[type].length)
    }
  })

  it('normalizes params consistently with existing normalizers and metadata clamps', () => {
    for (const type of REALTIME_TYPES) {
      if (type === 'gain' || type === 'pan' || type === 'compressor') continue
      const raw = { mix: 99, delayTime: 0.0001, frequency: 999999, output: 99 }
      expect(effectRegistry.normalizeParams(type, raw)).toEqual(
        normalizeEffectParams(type, raw),
      )
    }
    expect(effectRegistry.normalizeParams('gain', { gain: 99 })).toEqual({ gain: 2 })
    expect(effectRegistry.normalizeParams('pan', { pan: -9 })).toEqual({ pan: -1 })
    expect(
      effectRegistry.normalizeParams('compressor', {
        threshold: -999,
        knee: 999,
        ratio: 0.1,
        attack: -1,
        release: 99,
      }),
    ).toEqual({ threshold: -60, knee: 40, ratio: 1, attack: 0, release: 1 })
    expect(effectRegistry.normalizeParams('filter', { mode: 0.9 })).toMatchObject({ mode: 1 })
    expect(effectRegistry.normalizeParams('process:gain', { gainDb: 99 })).toEqual({ gainDb: 24 })
    expect(effectRegistry.normalizeParams('process:peakNormalize', null)).toEqual({
      targetPeakDb: -1,
    })
    expect(effectRegistry.normalizeParams('process:timeStretch', { semitones: 99, stretch: 0 })).toEqual(
      { semitones: 12, stretch: 0.5 },
    )
    expect(() => effectRegistry.normalizeParams('missing:fx', {})).toThrow('未知效果/处理')
  })

  it('formats parameter values using metadata units and option labels', () => {
    const delay = effectRegistry.get('delay')!
    const delayTime = delay.params.find((p) => p.key === 'delayTime')!
    const feedback = delay.params.find((p) => p.key === 'feedback')!
    expect(formatEffectParamValue(delayTime, 0.25)).toBe('250 ms')
    expect(formatEffectParamValue(delayTime, 0.005)).toBe('5 ms')
    expect(formatEffectParamValue(feedback, 0.5)).toBe('50%')
    const filter = effectRegistry.get('filter')!
    const frequency = filter.params.find((p) => p.key === 'frequency')!
    const mode = filter.params.find((p) => p.key === 'mode')!
    expect(formatEffectParamValue(frequency, 4000)).toBe('4.00 kHz')
    expect(formatEffectParamValue(frequency, 1000)).toBe('1.00 kHz')
    expect(formatEffectParamValue(mode, 1)).toBe('高通')
    const gain = effectRegistry.get('gain')!.params[0]!
    expect(formatEffectParamValue(gain, 0.5)).toBe('-6.0 dB')
    const pan = effectRegistry.get('pan')!.params[0]!
    expect(formatEffectParamValue(pan, 0)).toBe('C')
    expect(formatEffectParamValue(pan, -0.8)).toBe('L80')
    expect(formatEffectParamValue(pan, 0.8)).toBe('R80')
    const stretch = effectRegistry.get('process:timeStretch')!
    const semitones = stretch.params.find((p) => p.key === 'semitones')!
    const ratio = stretch.params.find((p) => p.key === 'stretch')!
    expect(formatEffectParamValue(semitones, 12)).toBe('+12.0 半音')
    expect(formatEffectParamValue(ratio, 2)).toBe('2.00×')
    const limiter = effectRegistry.get('limiter')!
    expect(formatEffectParamValue(limiter.params[0]!, -6)).toBe('-6.0 dB')
    expect(formatEffectParamValue(limiter.params[1]!, 1)).toBe('100%')
  })
})

describe('R0-BR EffectRegistry process kernel', () => {
  it('applies offline gain and peak normalization without mutating input', () => {
    const input = [new Float32Array([0.25, -0.5, 0]), new Float32Array([0.1, -0.2, 0.3])]
    const snapshot = input.map((ch) => Array.from(ch))
    const gained = effectRegistry.applyProcess('process:gain', input, { gainDb: -6 })
    const factor = Math.pow(10, -6 / 20)
    expect(gained[0]![0]).toBeCloseTo(0.25 * factor, 6)
    expect(gained[0]![1]).toBeCloseTo(-0.5 * factor, 6)
    expect(gained.map((ch) => Array.from(ch))).not.toEqual(snapshot)
    expect(input.map((ch) => Array.from(ch))).toEqual(snapshot)
    expect(effectRegistry.isProcessNoOp('process:gain', { gainDb: 0 })).toBe(true)
    expect(effectRegistry.isProcessNoOp('process:gain', { gainDb: -1 })).toBe(false)

    const normalized = effectRegistry.applyProcess('process:peakNormalize', input, {
      targetPeakDb: -1,
    })
    let peak = 0
    for (const ch of normalized) for (const v of ch) peak = Math.max(peak, Math.abs(v))
    expect(peak).toBeCloseTo(Math.pow(10, -1 / 20), 5)
    const silent = effectRegistry.applyProcess(
      'process:peakNormalize',
      [new Float32Array([0, 0, 0])],
      { targetPeakDb: -1 },
    )
    expect(Array.from(silent[0]!)).toEqual([0, 0, 0])
    expect(effectRegistry.isProcessNoOp('process:peakNormalize', { targetPeakDb: -1 })).toBe(false)
  })

  it('applies offline time/pitch processing and rejects realtime/unknown ids', () => {
    const frames = 8000
    const tone = new Float32Array(frames)
    for (let i = 0; i < frames; i++) {
      tone[i] = 0.4 * Math.sin((2 * Math.PI * 440 * i) / 8000)
    }
    const stretched = effectRegistry.applyProcess(
      'process:timeStretch',
      [tone],
      { semitones: 0, stretch: 2 },
    )
    expect(stretched[0]!.length).toBeGreaterThan(frames * 1.8)
    expect(stretched[0]!.length).toBeLessThan(frames * 2.2)
    const pitched = effectRegistry.applyProcess(
      'process:timeStretch',
      [tone],
      { semitones: 12, stretch: 1 },
    )
    expect(Math.abs(pitched[0]!.length - frames)).toBeLessThanOrEqual(2)
    expect(effectRegistry.isProcessNoOp('process:timeStretch', { semitones: 0, stretch: 1 })).toBe(
      true,
    )
    expect(effectRegistry.isProcessNoOp('process:timeStretch', { semitones: 12, stretch: 1 })).toBe(
      false,
    )
    expect(() => effectRegistry.applyProcess('noisegate', [tone])).toThrow('不是离线处理算法')
    expect(() => effectRegistry.applyProcess('missing', [tone])).toThrow('未知处理算法')
  })

  it('applies dc offset, fade, reverse, channel conversion and RMS normalize processes', () => {
    const input = [
      new Float32Array([1, 2, 3, 4]),
      new Float32Array([2, 4, 6, 8]),
    ]
    const dc = effectRegistry.applyProcess('process:dcOffset', input)
    expect(Array.from(dc[0]!)).toEqual([-1.5, -0.5, 0.5, 1.5].map((v) => Math.fround(v)))
    expect(Array.from(dc[1]!)).toEqual([-3, -1, 1, 3].map((v) => Math.fround(v)))
    // 输入保持不变
    expect(Array.from(input[0]!)).toEqual([1, 2, 3, 4])
    expect(effectRegistry.isProcessNoOp('process:dcOffset', {})).toBe(false)

    const faded = effectRegistry.applyProcess('process:fade', input, {
      fadeIn: 0.5,
      fadeOut: 0.5,
    })
    // n=4 → 各 2 帧：淡入 [0, 1]；淡出末值 0、前一帧 1
    expect(faded[0]![0]).toBe(0)
    expect(faded[0]![1]).toBeCloseTo(2, 5)
    expect(faded[0]![2]).toBeCloseTo(3, 5)
    expect(faded[0]![3]).toBe(0)
    expect(effectRegistry.isProcessNoOp('process:fade', { fadeIn: 0, fadeOut: 0 })).toBe(true)
    expect(effectRegistry.isProcessNoOp('process:fade', { fadeIn: 0.1, fadeOut: 0 })).toBe(false)

    const reversed = effectRegistry.applyProcess('process:reverse', input)
    expect(Array.from(reversed[0]!)).toEqual([4, 3, 2, 1])
    expect(Array.from(reversed[1]!)).toEqual([8, 6, 4, 2])

    const mono = effectRegistry.applyProcess('process:channelConvert', input, { mode: 0 })
    expect(mono).toHaveLength(1)
    expect(Array.from(mono[0]!)).toEqual([1.5, 3, 4.5, 6].map((v) => Math.fround(v)))
    const stereo = effectRegistry.applyProcess('process:channelConvert', [input[0]!], {
      mode: 1,
    })
    expect(stereo).toHaveLength(2)
    expect(Array.from(stereo[1]!)).toEqual([1, 2, 3, 4])
    // 已立体声在复制模式下保持声道
    expect(effectRegistry.applyProcess('process:channelConvert', input, { mode: 1 })).toHaveLength(2)
    expect(
      effectRegistry.applyProcess('process:channelConvert', [new Float32Array([1, 2])], {
        mode: 0,
      }),
    ).toHaveLength(1)

    const rms = effectRegistry.applyProcess('process:rmsNormalize', input, {
      targetRmsDb: -20,
    })
    let sumSq = 0
    let count = 0
    for (const ch of rms) {
      for (const v of ch) {
        sumSq += v * v
        count++
      }
    }
    expect(10 * Math.log10(sumSq / count)).toBeCloseTo(-20, 3)
    const silentRms = effectRegistry.applyProcess(
      'process:rmsNormalize',
      [new Float32Array([0, 0, 0])],
      { targetRmsDb: -18 },
    )
    expect(Array.from(silentRms[0]!)).toEqual([0, 0, 0])
  })

  it('formats new process params with metadata', () => {
    const fade = effectRegistry.get('process:fade')!
    expect(formatEffectParamValue(fade.params[0]!, 0.1)).toBe('10%')
    const channel = effectRegistry.get('process:channelConvert')!
    expect(formatEffectParamValue(channel.params[0]!, 0)).toBe('合并为单声道')
    expect(formatEffectParamValue(channel.params[0]!, 1)).toBe('复制为立体声')
    const rms = effectRegistry.get('process:rmsNormalize')!
    expect(formatEffectParamValue(rms.params[0]!, -18)).toBe('-18.0 dB')
  })

  it('supports custom registration, duplicate/invalid rejection and unregister', () => {
    const registry = new EffectRegistry()
    const register = registry.register({
      id: 'process:dcRemove',
      name: '去直流',
      kind: 'process',
      category: 'restoration',
      description: '移除每声道直流偏移',
      scopes: ['clip'],
      params: [],
      defaults: {},
      docsAnchor: 'process:dcRemove',
      manualPath: '测试入口',
      keywords: ['dc'],
      apply: (channels) =>
        channels.map((channel) => {
          let mean = 0
          for (let i = 0; i < channel.length; i++) mean += channel[i] ?? 0
          mean /= Math.max(1, channel.length)
          return channel.map((v) => v - mean)
        }),
    })
    expect(registry.get('process:dcRemove')?.name).toBe('去直流')
    expect(() => registry.register(registry.get('process:dcRemove')!)).toThrow('重复注册')
    expect(() =>
      registry.register({
        id: 'bad:process',
        name: '坏定义',
        kind: 'process',
        category: 'amplitude',
        description: '缺 apply',
        scopes: ['clip'],
        params: [],
        defaults: {},
        docsAnchor: 'process:bad',
        manualPath: '测试入口',
        keywords: [],
      }),
    ).toThrow('缺少 apply')
    const cleaned = registry.applyProcess('process:dcRemove', [new Float32Array([1, 3])])
    expect(Array.from(cleaned[0]!)).toEqual([-1, 1])
    register()
    expect(registry.get('process:dcRemove')).toBeUndefined()
    expect(registry.unregister('process:dcRemove')).toBe(false)
  })
})
