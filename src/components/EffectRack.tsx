// Effect Rack —— 右侧效果器抽屉。
// 布局按常见 DAW 习惯：EQ 低频→中频→高频从左到右；压缩用传输曲线 + 参数网格；
// 增益/声像用横向滑条；反相是 0°/180° 开关，不再显示没有意义的 -1。

import { useMemo, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import type { EffectInstance } from '../audio/Clip'
import {
  EQ_BANDS,
  EQ_BAND_KEYS,
  normalizeAutoPanParams,
  normalizeChorusParams,
  normalizeDelayParams,
  normalizeDistortionParams,
  normalizeEqParams,
  normalizeFilterParams,
  normalizeFlangerParams,
  normalizeLimiterParams,
  normalizeMultibandParams,
  normalizeNoiseGateParams,
  normalizePhaserParams,
  normalizeReverbParams,
  normalizeTremoloParams,
  type EffectType,
} from '../audio/effects'
import { findMatchingPreset, presetsForEffect } from '../audio/effects/presets'
import { requestConfirm } from '../state/confirmStore'
import {
  favoriteKeyOf,
  previewEffectPresetLibrary,
  useEffectPresetStore,
} from '../state/effectPresetStore'
import { notifySuccess, notifyWarning } from '../state/notificationStore'

function labelFor(t: EffectType): string {
  if (t === 'gain') return '增益'
  if (t === 'pan') return '声像'
  if (t === 'eq') return '均衡'
  if (t === 'compressor') return '压缩'
  if (t === 'delay') return '延迟'
  if (t === 'filter') return '滤波'
  if (t === 'reverb') return '混响'
  if (t === 'distortion') return '失真'
  if (t === 'chorus') return '合唱'
  if (t === 'flanger') return '镶边'
  if (t === 'phaser') return '移相'
  if (t === 'limiter') return '限制器'
  if (t === 'tremolo') return '颤音'
  if (t === 'multiband') return '多段动态'
  if (t === 'autopan') return '自动声像'
  if (t === 'noisegate') return '噪声门'
  return '反相'
}

function subLabelFor(t: EffectType): string {
  if (t === 'eq') return '10-Band Graphic'
  if (t === 'compressor') return 'Dynamics'
  if (t === 'delay') return 'Delay / Echo'
  if (t === 'filter') return 'Filter'
  if (t === 'reverb') return 'Reverb'
  if (t === 'distortion') return 'Distortion'
  if (t === 'chorus') return 'Chorus'
  if (t === 'flanger') return 'Flanger'
  if (t === 'phaser') return 'Phaser'
  if (t === 'limiter') return 'Limiter'
  if (t === 'tremolo') return 'Tremolo'
  if (t === 'multiband') return 'Multiband'
  if (t === 'autopan') return 'Auto-Pan'
  if (t === 'noisegate') return 'Noise Gate'
  if (t === 'gain') return 'Utility'
  if (t === 'pan') return 'Utility'
  return 'Utility'
}

function db(value: number): string {
  if (!Number.isFinite(value)) return '—'
  return `${value > 0 ? '+' : ''}${value.toFixed(1)} dB`
}

function ratio(value: number): string {
  return `${value.toFixed(1)}:1`
}

function ms(value: number): string {
  return `${Math.round(value * 1000)} ms`
}

function panLabel(value: number): string {
  if (Math.abs(value) < 0.005) return 'C'
  return value < 0 ? `L${Math.round(Math.abs(value) * 100)}` : `R${Math.round(value * 100)}`
}

function gainDb(value: number): string {
  return db(20 * Math.log10(Math.max(0.0001, value)))
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
  disabled,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  display: string
  onChange: (value: number) => void
  disabled: boolean
}) {
  return (
    <label className={`fx-slider ${disabled ? 'disabled' : ''}`}>
      <span className="fx-slider-top">
        <span>{label}</span>
        <strong>{display}</strong>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  )
}

function EqCurve({ gains }: { gains: number[] }) {
  const width = 360
  const height = 112
  const xOf = (freq: number) => {
    const min = Math.log10(20)
    const max = Math.log10(20000)
    return ((Math.log10(Math.max(20, Math.min(20000, freq))) - min) / (max - min)) * width
  }
  const yOf = (gain: number) =>
    height / 2 - (Math.max(-15, Math.min(15, gain)) / 15) * (height / 2 - 8)
  const points = EQ_BANDS.map((freq, i) => [xOf(freq), yOf(gains[i] ?? 0)] as const)
  const line = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const area = `${line} L${width},${height} L0,${height} Z`
  return (
    <div className="fx-eq-curve">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
        {[31, 125, 500, 1000, 4000, 16000].map((f) => (
          <line key={f} x1={xOf(f)} x2={xOf(f)} y1="0" y2={height} className="fx-eq-grid" />
        ))}
        {[-12, -6, 0, 6, 12].map((g) => (
          <line
            key={g}
            x1="0"
            x2={width}
            y1={yOf(g)}
            y2={yOf(g)}
            className={g === 0 ? 'fx-eq-zero' : 'fx-eq-grid'}
          />
        ))}
        <path d={area} className="fx-eq-area" />
        <path d={line} className="fx-eq-line" />
        {points.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="2.6" className="fx-eq-node" />
        ))}
      </svg>
      <div className="fx-eq-labels">
        <span>20</span>
        <span>100</span>
        <span>1k</span>
        <span>10k</span>
        <span>20k</span>
      </div>
    </div>
  )
}

function EqPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeEqParams(instance.params)
  const gains = EQ_BAND_KEYS.map((key) => p[key] ?? 0)
  return (
    <div className={`fx-eq ${disabled ? 'disabled' : ''}`}>
      <div className="fx-eq-toolbar">
        <span>10-BAND GRAPHIC</span>
        <button
          type="button"
          className="fx-mini-action"
          onClick={() => {
            for (const key of EQ_BAND_KEYS) onChange(key, 0)
            onChange('output', 0)
          }}
        >
          FLAT
        </button>
      </div>
      <EqCurve gains={gains} />
      <div className="fx-eq-faders">
        {EQ_BANDS.map((freq, i) => (
          <div className="fx-eq-fader-col" key={freq}>
            <span className="fx-eq-db">
              {gains[i]! > 0 ? '+' : ''}
              {gains[i]!.toFixed(1)}
            </span>
            <input
              className="fx-eq-fader-v"
              type="range"
              min={-15}
              max={15}
              step={0.5}
              value={gains[i]}
              disabled={disabled}
              onChange={(e) => onChange(EQ_BAND_KEYS[i]!, Number(e.target.value))}
            />
            <span className="fx-eq-freq-label">
              {freq >= 1000 ? `${freq / 1000}k` : freq}
            </span>
          </div>
        ))}
      </div>
      <div className="fx-eq-output">
        <Slider
          label="输出增益"
          value={p.output ?? 0}
          min={-12}
          max={12}
          step={0.1}
          display={db(p.output ?? 0)}
          disabled={disabled}
          onChange={(v) => onChange('output', v)}
        />
      </div>
    </div>
  )
}

function CompressorCurve({ threshold, ratio }: { threshold: number; ratio: number }) {
  const size = 320
  const yOf = (value: number) => size - ((Math.max(-60, Math.min(0, value)) + 60) / 60) * (size - 8) - 4
  const xOf = (value: number) => ((Math.max(-60, Math.min(0, value)) + 60) / 60) * (size - 8) + 4
  const points: string[] = []
  for (let i = 0; i <= 60; i++) {
    const input = -60 + i
    const output = input < threshold ? input : threshold + (input - threshold) / ratio
    points.push(`${i === 0 ? 'M' : 'L'}${xOf(input).toFixed(1)},${yOf(output).toFixed(1)}`)
  }
  return (
    <div className="fx-comp-curve">
      <svg viewBox={`0 0 ${size} 96`} preserveAspectRatio="none" aria-hidden="true">
        <line x1="4" y1="92" x2="316" y2="4" className="fx-comp-reference" />
        <line x1={xOf(threshold)} x2={xOf(threshold)} y1="4" y2="92" className="fx-comp-threshold" />
        <path d={points.join(' ')} className="fx-comp-line" />
      </svg>
      <div className="fx-comp-curve-labels">
        <span>输入 →</span>
        <span>阈值 {threshold.toFixed(1)} dB · {ratio.toFixed(1)}:1</span>
      </div>
    </div>
  )
}

function CompressorPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = instance.params
  return (
    <div className="fx-comp">
      <CompressorCurve threshold={p.threshold ?? -24} ratio={p.ratio ?? 4} />
      <div className="fx-comp-grid">
        <Slider
          label="阈值"
          value={p.threshold ?? -24}
          min={-60}
          max={0}
          step={0.5}
          display={db(p.threshold ?? -24)}
          disabled={disabled}
          onChange={(v) => onChange('threshold', v)}
        />
        <Slider
          label="压缩比"
          value={p.ratio ?? 4}
          min={1}
          max={20}
          step={0.1}
          display={ratio(p.ratio ?? 4)}
          disabled={disabled}
          onChange={(v) => onChange('ratio', v)}
        />
        <Slider
          label="启动"
          value={p.attack ?? 0.003}
          min={0}
          max={1}
          step={0.001}
          display={ms(p.attack ?? 0.003)}
          disabled={disabled}
          onChange={(v) => onChange('attack', v)}
        />
        <Slider
          label="释放"
          value={p.release ?? 0.25}
          min={0}
          max={1}
          step={0.01}
          display={ms(p.release ?? 0.25)}
          disabled={disabled}
          onChange={(v) => onChange('release', v)}
        />
      </div>
    </div>
  )
}

function pct(value: number): string {
  return `${Math.round(value * 100)}%`
}

function DelayPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeDelayParams(instance.params)
  return (
    <div className={`fx-delay ${disabled ? 'disabled' : ''}`}>
      <Slider
        label="延迟时间"
        value={p.delayTime!}
        min={0.02}
        max={1}
        step={0.01}
        display={ms(p.delayTime!)}
        disabled={disabled}
        onChange={(v) => onChange('delayTime', v)}
      />
      <Slider
        label="反馈"
        value={p.feedback!}
        min={0}
        max={0.85}
        step={0.01}
        display={pct(p.feedback!)}
        disabled={disabled}
        onChange={(v) => onChange('feedback', v)}
      />
      <Slider
        label="混合"
        value={p.mix!}
        min={0}
        max={1}
        step={0.01}
        display={pct(p.mix!)}
        disabled={disabled}
        onChange={(v) => onChange('mix', v)}
      />
    </div>
  )
}

function formatFreq(value: number): string {
  return value >= 1000 ? `${(value / 1000).toFixed(2)} kHz` : `${Math.round(value)} Hz`
}

function FilterPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeFilterParams(instance.params)
  return (
    <div className={`fx-filter ${disabled ? 'disabled' : ''}`}>
      <label className="fx-filter-mode">
        <span>类型</span>
        <select
          value={String(p.mode ?? 0)}
          disabled={disabled}
          onChange={(e) => onChange('mode', Number(e.target.value))}
        >
          <option value="0">低通 Low-pass</option>
          <option value="1">高通 High-pass</option>
        </select>
      </label>
      <Slider
        label="截止频率"
        value={p.frequency!}
        min={20}
        max={20000}
        step={10}
        display={formatFreq(p.frequency!)}
        disabled={disabled}
        onChange={(v) => onChange('frequency', v)}
      />
      <Slider
        label="Q / 共振"
        value={p.resonance!}
        min={0.1}
        max={20}
        step={0.1}
        display={p.resonance!.toFixed(1)}
        disabled={disabled}
        onChange={(v) => onChange('resonance', v)}
      />
    </div>
  )
}

function ReverbPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeReverbParams(instance.params)
  return (
    <div className={`fx-reverb ${disabled ? 'disabled' : ''}`}>
      <Slider
        label="衰减时间"
        value={p.decay!}
        min={0.2}
        max={5}
        step={0.1}
        display={`${p.decay!.toFixed(1)} s`}
        disabled={disabled}
        onChange={(v) => onChange('decay', v)}
      />
      <Slider
        label="混合"
        value={p.mix!}
        min={0}
        max={1}
        step={0.01}
        display={pct(p.mix!)}
        disabled={disabled}
        onChange={(v) => onChange('mix', v)}
      />
    </div>
  )
}

function DistortionPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeDistortionParams(instance.params)
  return (
    <div className={`fx-distortion ${disabled ? 'disabled' : ''}`}>
      <Slider
        label="驱动"
        value={p.drive!}
        min={0.1}
        max={50}
        step={0.1}
        display={`x${p.drive!.toFixed(1)}`}
        disabled={disabled}
        onChange={(v) => onChange('drive', v)}
      />
      <Slider
        label="混合"
        value={p.mix!}
        min={0}
        max={1}
        step={0.01}
        display={pct(p.mix!)}
        disabled={disabled}
        onChange={(v) => onChange('mix', v)}
      />
      <Slider
        label="输出"
        value={p.level!}
        min={0}
        max={1}
        step={0.01}
        display={pct(p.level!)}
        disabled={disabled}
        onChange={(v) => onChange('level', v)}
      />
    </div>
  )
}

function ChorusPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeChorusParams(instance.params)
  return (
    <div className={`fx-chorus ${disabled ? 'disabled' : ''}`}>
      <Slider
        label="速率"
        value={p.rate!}
        min={0.05}
        max={10}
        step={0.01}
        display={`${p.rate!.toFixed(2)} Hz`}
        disabled={disabled}
        onChange={(v) => onChange('rate', v)}
      />
      <Slider
        label="深度"
        value={p.depth!}
        min={0}
        max={0.02}
        step={0.001}
        display={ms(p.depth!)}
        disabled={disabled}
        onChange={(v) => onChange('depth', v)}
      />
      <Slider
        label="基础延迟"
        value={p.baseDelay!}
        min={0.002}
        max={0.05}
        step={0.001}
        display={ms(p.baseDelay!)}
        disabled={disabled}
        onChange={(v) => onChange('baseDelay', v)}
      />
      <Slider
        label="混合"
        value={p.mix!}
        min={0}
        max={1}
        step={0.01}
        display={pct(p.mix!)}
        disabled={disabled}
        onChange={(v) => onChange('mix', v)}
      />
    </div>
  )
}

function FlangerPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeFlangerParams(instance.params)
  return (
    <div className={`fx-flanger ${disabled ? 'disabled' : ''}`}>
      <Slider
        label="速率"
        value={p.rate!}
        min={0.05}
        max={10}
        step={0.01}
        display={`${p.rate!.toFixed(2)} Hz`}
        disabled={disabled}
        onChange={(v) => onChange('rate', v)}
      />
      <Slider
        label="深度"
        value={p.depth!}
        min={0}
        max={0.01}
        step={0.001}
        display={ms(p.depth!)}
        disabled={disabled}
        onChange={(v) => onChange('depth', v)}
      />
      <Slider
        label="基础延迟"
        value={p.baseDelay!}
        min={0.001}
        max={0.02}
        step={0.001}
        display={ms(p.baseDelay!)}
        disabled={disabled}
        onChange={(v) => onChange('baseDelay', v)}
      />
      <Slider
        label="反馈"
        value={p.feedback!}
        min={0}
        max={0.9}
        step={0.01}
        display={pct(p.feedback!)}
        disabled={disabled}
        onChange={(v) => onChange('feedback', v)}
      />
      <Slider
        label="混合"
        value={p.mix!}
        min={0}
        max={1}
        step={0.01}
        display={pct(p.mix!)}
        disabled={disabled}
        onChange={(v) => onChange('mix', v)}
      />
    </div>
  )
}

function PhaserPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizePhaserParams(instance.params)
  return (
    <div className={`fx-phaser ${disabled ? 'disabled' : ''}`}>
      <Slider
        label="速率"
        value={p.rate!}
        min={0.05}
        max={10}
        step={0.01}
        display={`${p.rate!.toFixed(2)} Hz`}
        disabled={disabled}
        onChange={(v) => onChange('rate', v)}
      />
      <Slider
        label="中心频率"
        value={p.baseFreq!}
        min={100}
        max={8000}
        step={10}
        display={formatFreq(p.baseFreq!)}
        disabled={disabled}
        onChange={(v) => onChange('baseFreq', v)}
      />
      <Slider
        label="扫频深度"
        value={p.depth!}
        min={0}
        max={3000}
        step={10}
        display={formatFreq(p.depth!)}
        disabled={disabled}
        onChange={(v) => onChange('depth', v)}
      />
      <Slider
        label="混合"
        value={p.mix!}
        min={0}
        max={1}
        step={0.01}
        display={pct(p.mix!)}
        disabled={disabled}
        onChange={(v) => onChange('mix', v)}
      />
    </div>
  )
}

function LimiterPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeLimiterParams(instance.params)
  return (
    <div className={`fx-limiter ${disabled ? 'disabled' : ''}`}>
      <Slider
        label="天花板"
        value={p.ceiling!}
        min={-36}
        max={0}
        step={0.1}
        display={db(p.ceiling!)}
        disabled={disabled}
        onChange={(v) => onChange('ceiling', v)}
      />
      <Slider
        label="混合"
        value={p.mix!}
        min={0}
        max={1}
        step={0.01}
        display={pct(p.mix!)}
        disabled={disabled}
        onChange={(v) => onChange('mix', v)}
      />
    </div>
  )
}

function TremoloPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeTremoloParams(instance.params)
  return (
    <div className={`fx-tremolo ${disabled ? 'disabled' : ''}`}>
      <Slider
        label="速率"
        value={p.rate!}
        min={0.1}
        max={20}
        step={0.01}
        display={`${p.rate!.toFixed(2)} Hz`}
        disabled={disabled}
        onChange={(v) => onChange('rate', v)}
      />
      <Slider
        label="深度"
        value={p.depth!}
        min={0}
        max={1}
        step={0.01}
        display={pct(p.depth!)}
        disabled={disabled}
        onChange={(v) => onChange('depth', v)}
      />
    </div>
  )
}

function MultibandPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeMultibandParams(instance.params)
  return (
    <div className={`fx-multiband ${disabled ? 'disabled' : ''}`}>
      <Slider
        label="低频阈值"
        value={p.lowThreshold!}
        min={-60}
        max={0}
        step={0.5}
        display={db(p.lowThreshold!)}
        disabled={disabled}
        onChange={(v) => onChange('lowThreshold', v)}
      />
      <Slider
        label="中频阈值"
        value={p.midThreshold!}
        min={-60}
        max={0}
        step={0.5}
        display={db(p.midThreshold!)}
        disabled={disabled}
        onChange={(v) => onChange('midThreshold', v)}
      />
      <Slider
        label="高频阈值"
        value={p.highThreshold!}
        min={-60}
        max={0}
        step={0.5}
        display={db(p.highThreshold!)}
        disabled={disabled}
        onChange={(v) => onChange('highThreshold', v)}
      />
      <Slider
        label="压缩比"
        value={p.ratio!}
        min={1}
        max={20}
        step={0.1}
        display={ratio(p.ratio!)}
        disabled={disabled}
        onChange={(v) => onChange('ratio', v)}
      />
    </div>
  )
}

function AutoPanPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeAutoPanParams(instance.params)
  return (
    <div className={`fx-autopan ${disabled ? 'disabled' : ''}`}>
      <Slider
        label="速率"
        value={p.rate!}
        min={0.1}
        max={10}
        step={0.01}
        display={`${p.rate!.toFixed(2)} Hz`}
        disabled={disabled}
        onChange={(v) => onChange('rate', v)}
      />
      <Slider
        label="深度"
        value={p.depth!}
        min={0}
        max={1}
        step={0.01}
        display={pct(p.depth!)}
        disabled={disabled}
        onChange={(v) => onChange('depth', v)}
      />
    </div>
  )
}

function NoiseGatePanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  const p = normalizeNoiseGateParams(instance.params)
  return (
    <div className={`fx-noisegate ${disabled ? 'disabled' : ''}`}>
      <Slider
        label="阈值"
        value={p.threshold!}
        min={-80}
        max={0}
        step={0.5}
        display={db(p.threshold!)}
        disabled={disabled}
        onChange={(v) => onChange('threshold', v)}
      />
      <Slider
        label="启动"
        value={p.attack!}
        min={0.0005}
        max={0.1}
        step={0.0005}
        display={ms(p.attack!)}
        disabled={disabled}
        onChange={(v) => onChange('attack', v)}
      />
      <Slider
        label="释放"
        value={p.release!}
        min={0.01}
        max={2}
        step={0.01}
        display={ms(p.release!)}
        disabled={disabled}
        onChange={(v) => onChange('release', v)}
      />
      <Slider
        label="衰减范围"
        value={p.range!}
        min={-90}
        max={0}
        step={1}
        display={db(p.range!)}
        disabled={disabled}
        onChange={(v) => onChange('range', v)}
      />
    </div>
  )
}

function UtilityPanel({
  instance,
  disabled,
  onChange,
}: {
  instance: EffectInstance
  disabled: boolean
  onChange: (key: string, value: number) => void
}) {
  if (instance.type === 'gain') {
    const value = instance.params.gain ?? 1
    return (
      <Slider
        label="增益"
        value={value}
        min={0}
        max={2}
        step={0.01}
        display={gainDb(value)}
        disabled={disabled}
        onChange={(v) => onChange('gain', v)}
      />
    )
  }
  if (instance.type === 'pan') {
    const value = instance.params.pan ?? 0
    return (
      <Slider
        label="声像"
        value={value}
        min={-1}
        max={1}
        step={0.01}
        display={panLabel(value)}
        disabled={disabled}
        onChange={(v) => onChange('pan', v)}
      />
    )
  }
  return null
}

function PhasePanel({
  enabled,
  onToggle,
}: {
  enabled: boolean
  onToggle: (enabled: boolean) => void
}) {
  return (
    <div className="fx-phase">
      <div className="fx-phase-switch">
        <button
          type="button"
          className={!enabled ? 'active' : ''}
          onClick={() => onToggle(false)}
        >
          0°
        </button>
        <button
          type="button"
          className={enabled ? 'active' : ''}
          onClick={() => onToggle(true)}
        >
          180°
        </button>
      </div>
      <div className="fx-phase-hint">
        {enabled ? '整条效果链已反相' : '正常相位'}
      </div>
    </div>
  )
}

function EffectRow({ trackId, instance }: { trackId: string; instance: EffectInstance }) {
  const removeEffect = useProjectStore((s) => s.removeEffect)
  const setEffectEnabled = useProjectStore((s) => s.setEffectEnabled)
  const setEffectParam = useProjectStore((s) => s.setEffectParam)
  const applyEffectParams = useProjectStore((s) => s.applyEffectParams)
  const userPresets = useEffectPresetStore((s) => s.presets)
  const favorites = useEffectPresetStore((s) => s.favorites)
  const saveUserPreset = useEffectPresetStore((s) => s.saveUserPreset)
  const deleteUserPreset = useEffectPresetStore((s) => s.deleteUserPreset)
  const toggleFavorite = useEffectPresetStore((s) => s.toggleFavorite)
  const [saveOpen, setSaveOpen] = useState(false)
  const [presetName, setPresetName] = useState('')
  const disabled = !instance.enabled
  const onChange = (key: string, value: number) => setEffectParam(trackId, instance.id, key, value)
  const builtinPresets = presetsForEffect(instance.type)
  const typeUserPresets = userPresets.filter((p) => p.type === instance.type)
  const allPresets = [...builtinPresets, ...typeUserPresets]
  const matchedPreset = findMatchingPreset(instance.type, instance.params, allPresets)
  const matchedIsUser = matchedPreset
    ? typeUserPresets.some((p) => p.id === matchedPreset.id)
    : false
  const currentFavorite = matchedPreset
    ? favorites.includes(favoriteKeyOf(instance.type, matchedPreset.id))
    : false
  const saveCurrentPreset = () => {
    const id = saveUserPreset(instance.type, presetName, instance.params)
    if (id) {
      setPresetName('')
      setSaveOpen(false)
    }
  }
  const deleteCurrentPreset = async () => {
    if (!matchedPreset || !matchedIsUser) return
    const preset = matchedPreset
    const ok = await requestConfirm({
      title: '删除自定义预设',
      message: `确定删除自定义预设“${preset.name}”？`,
      confirmLabel: '删除',
      danger: true,
    })
    if (ok) deleteUserPreset(preset.id)
  }
  return (
    <section className={`fx-card ${disabled ? 'off' : ''}`}>
      <header className="fx-card-head">
        <div className="fx-card-title">
          <span className="fx-card-name">{labelFor(instance.type)}</span>
          <span className="fx-card-sub">{subLabelFor(instance.type)}</span>
        </div>
        {instance.type === 'invertPhase' ? null : (
          <label className="fx-power" title={instance.enabled ? '旁路' : '启用'}>
            <input
              type="checkbox"
              checked={instance.enabled}
              onChange={(e) => setEffectEnabled(trackId, instance.id, e.target.checked)}
            />
            <span className="fx-power-track"><span className="fx-power-thumb" /></span>
          </label>
        )}
        <button
          type="button"
          className="fx-remove"
          onClick={() => removeEffect(trackId, instance.id)}
          title="移除效果"
        >
          ×
        </button>
      </header>

      {allPresets.length > 0 ? (
        <>
          <div className="fx-preset-row">
            <span>预设</span>
            <select
              className="fx-preset-select"
              value={matchedPreset?.id ?? 'custom'}
              title="选择效果预设"
              onChange={(e) => {
                const preset = allPresets.find((p) => p.id === e.target.value)
                if (preset) applyEffectParams(trackId, instance.id, preset.params)
              }}
            >
              <option value="custom" disabled>
                自定义
              </option>
              {allPresets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {favorites.includes(favoriteKeyOf(instance.type, preset.id)) ? '★ ' : ''}
                  {preset.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="fx-preset-icon fx-preset-fav"
              title={
                matchedPreset
                  ? currentFavorite
                    ? '取消收藏预设'
                    : '收藏预设'
                  : '自定义参数不可收藏'
              }
              aria-label={
                matchedPreset
                  ? currentFavorite
                    ? '取消收藏预设'
                    : '收藏预设'
                  : '自定义参数不可收藏'
              }
              aria-pressed={matchedPreset ? currentFavorite : false}
              disabled={!matchedPreset}
              onClick={() => {
                if (matchedPreset) toggleFavorite(instance.type, matchedPreset.id)
              }}
            >
              {currentFavorite ? '★' : '☆'}
            </button>
            <button
              type="button"
              className="fx-preset-icon fx-preset-save-btn"
              title="保存当前参数为自定义预设"
              aria-label="保存当前参数为自定义预设"
              onClick={() => setSaveOpen((v) => !v)}
            >
              ＋
            </button>
            {matchedIsUser && matchedPreset ? (
              <button
                type="button"
                className="fx-preset-icon fx-preset-delete"
                title="删除当前自定义预设"
                aria-label="删除当前自定义预设"
                onClick={() => {
                  void deleteCurrentPreset()
                }}
              >
                删
              </button>
            ) : null}
          </div>
          {saveOpen ? (
            <div className="fx-preset-save-row">
              <input
                className="fx-preset-name"
                value={presetName}
                maxLength={32}
                placeholder="预设名称"
                title="自定义预设名称"
                aria-label="自定义预设名称"
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    saveCurrentPreset()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setSaveOpen(false)
                  }
                }}
              />
              <button
                type="button"
                className="fx-preset-save-submit"
                title="保存自定义预设"
                disabled={presetName.trim().length === 0}
                onClick={saveCurrentPreset}
              >
                保存
              </button>
              <button
                type="button"
                className="fx-preset-save-cancel"
                title="取消保存预设"
                onClick={() => {
                  setSaveOpen(false)
                  setPresetName('')
                }}
              >
                取消
              </button>
            </div>
          ) : null}
        </>
      ) : null}

      {instance.type === 'eq' ? (
        <EqPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'compressor' ? (
        <CompressorPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'delay' ? (
        <DelayPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'filter' ? (
        <FilterPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'reverb' ? (
        <ReverbPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'distortion' ? (
        <DistortionPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'chorus' ? (
        <ChorusPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'flanger' ? (
        <FlangerPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'phaser' ? (
        <PhaserPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'limiter' ? (
        <LimiterPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'tremolo' ? (
        <TremoloPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'multiband' ? (
        <MultibandPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'autopan' ? (
        <AutoPanPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'noisegate' ? (
        <NoiseGatePanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'invertPhase' ? (
        <PhasePanel
          enabled={instance.enabled}
          onToggle={(enabled) => setEffectEnabled(trackId, instance.id, enabled)}
        />
      ) : (
        <UtilityPanel instance={instance} disabled={disabled} onChange={onChange} />
      )}
    </section>
  )
}

export function EffectRack() {
  const open = useProjectStore((s) => s.effectRackOpen)
  const toggle = useProjectStore((s) => s.toggleEffectRack)
  const tracks = useProjectStore((s) => s.project.tracks)
  const selectedTrackId = useProjectStore((s) => s.currentTrackId)
  const currentTrackId = selectedTrackId ?? tracks[0]?.id ?? null
  const track = tracks.find((t) => t.id === currentTrackId)
  const [addOpen, setAddOpen] = useState(false)
  const [importMenuOpen, setImportMenuOpen] = useState(false)
  const exportLibraryJson = useEffectPresetStore((s) => s.exportLibraryJson)
  const copyEffectsToAllTracks = useProjectStore((s) => s.copyEffectsToAllTracks)
  const setAllEffectsEnabled = useProjectStore((s) => s.setAllEffectsEnabled)
  const removeAllEffects = useProjectStore((s) => s.removeAllEffects)

  const effects = useMemo(() => track?.effects ?? [], [track])
  const allEffectsDisabled = effects.length > 0 && effects.every((e) => !e.enabled)
  if (!open) return null

  const clearAllEffects = async () => {
    if (!currentTrackId || effects.length === 0) return
    const ok = await requestConfirm({
      title: '清空当前轨道效果',
      message: `确定清空“${track?.name ?? '当前轨道'}”的 ${effects.length} 个效果？`,
      detail: '可通过 Ctrl+Z 单步撤销。',
      confirmLabel: '清空',
      danger: true,
    })
    if (ok) {
      removeAllEffects(currentTrackId)
      notifySuccess('已清空轨道效果', track?.name)
    }
  }

  const exportPresets = async () => {
    const json = exportLibraryJson()
    const target = await window.mondo.saveJsonDialog('mondo-effect-presets.json')
    if (!target) return
    const ok = await window.mondo.writeFile(target, json)
    if (ok) notifySuccess('已导出用户预设', target)
    else notifyWarning('导出用户预设失败', '无法写入目标文件')
  }

  const importPresets = async (mode: 'merge' | 'replace') => {
    setImportMenuOpen(false)
    const picked = await window.mondo.openJsonDialog()
    if (!picked) return
    const preview = previewEffectPresetLibrary(picked.content)
    if (!preview.ok) {
      notifyWarning('导入用户预设失败', preview.error)
      return
    }
    const before = useEffectPresetStore.getState()
    const confirmed = await requestConfirm({
      title: mode === 'replace' ? '替换导入用户预设库' : '合并导入用户预设库',
      message: `文件 ${picked.fileName} 含 ${preview.presetCount} 个预设、${preview.favoriteCount} 个收藏。`,
      detail:
        mode === 'replace'
          ? `将清空当前 ${before.presets.length} 个预设与 ${before.favorites.length} 个收藏后替换。`
          : `将保留现有 ${before.presets.length} 个预设，新增新预设并更新同名/同 id 项。`,
      confirmLabel: mode === 'replace' ? '替换全部' : '合并导入',
      danger: mode === 'replace',
    })
    if (!confirmed) return
    const result = useEffectPresetStore.getState().importLibrary(picked.content, mode)
    if (!result.ok) {
      notifyWarning('导入用户预设失败', result.error)
      return
    }
    notifySuccess(
      '已导入用户预设',
      mode === 'replace'
        ? `已替换为 ${result.added} 个预设、${result.favoritesAdded} 个收藏`
        : `新增 ${result.added}，更新 ${result.updated}，跳过 ${result.skipped}，收藏 +${result.favoritesAdded}`,
    )
  }

  return (
    <aside className="effect-rack">
      <div className="effect-rack-header">
        <div>
          <div className="rack-title">效果器</div>
          <div className="rack-subtitle">{track?.name ?? '未选择轨道'}</div>
        </div>
        <div className="effect-rack-header-actions">
          <button
            type="button"
            className="mini-btn rack-action-btn rack-export-presets"
            title="导出用户预设 JSON"
            aria-label="导出用户预设 JSON"
            onClick={() => {
              void exportPresets()
            }}
          >
            导出
          </button>
          <div className="rack-import-wrap">
            <button
              type="button"
              className="mini-btn rack-action-btn rack-import-presets"
              title="导入用户预设 JSON"
              aria-label="导入用户预设 JSON"
              aria-expanded={importMenuOpen}
              onClick={() => setImportMenuOpen((v) => !v)}
            >
              导入
            </button>
            {importMenuOpen ? (
              <div className="rack-import-menu" role="menu">
                <button
                  type="button"
                  className="rack-import-merge"
                  role="menuitem"
                  title="合并导入用户预设（保留现有预设）"
                  onClick={() => {
                    void importPresets('merge')
                  }}
                >
                  合并导入…
                </button>
                <button
                  type="button"
                  className="rack-import-replace"
                  role="menuitem"
                  title="替换当前全部用户预设"
                  onClick={() => {
                    void importPresets('replace')
                  }}
                >
                  替换全部…
                </button>
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className="mini-btn"
            onClick={toggle}
            title="关闭效果器架"
            aria-label="关闭效果器架"
          >
            ×
          </button>
        </div>
      </div>

      <div className="effect-rack-list">
        {effects.length === 0 && (
          <div className="fx-empty">
            <div className="fx-empty-title">这条轨还没有效果</div>
            <div className="fx-empty-sub">用下面的按钮添加均衡、压缩或工具类效果。</div>
          </div>
        )}
        {effects.map((fx) => (
          <EffectRow key={fx.id} trackId={track!.id} instance={fx} />
        ))}
      </div>

      <div className="effect-rack-footer">
        <button className="mini-btn fx-add-btn" onClick={() => setAddOpen((v) => !v)}>
          + 添加效果 {addOpen ? '▴' : '▾'}
        </button>
        {addOpen && (
          <div className="add-menu">
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'eq'); setAddOpen(false) }}>
              <span>均衡</span><small>3-Band EQ</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'compressor'); setAddOpen(false) }}>
              <span>压缩</span><small>Dynamics</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'gain'); setAddOpen(false) }}>
              <span>增益</span><small>Utility</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'pan'); setAddOpen(false) }}>
              <span>声像</span><small>Utility</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'invertPhase'); setAddOpen(false) }}>
              <span>反相</span><small>0° / 180°</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'delay'); setAddOpen(false) }}>
              <span>延迟</span><small>Delay / Echo</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'filter'); setAddOpen(false) }}>
              <span>滤波</span><small>Filter</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'reverb'); setAddOpen(false) }}>
              <span>混响</span><small>Reverb</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'distortion'); setAddOpen(false) }}>
              <span>失真</span><small>Distortion</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'chorus'); setAddOpen(false) }}>
              <span>合唱</span><small>Chorus</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'flanger'); setAddOpen(false) }}>
              <span>镶边</span><small>Flanger</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'phaser'); setAddOpen(false) }}>
              <span>移相</span><small>Phaser</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'limiter'); setAddOpen(false) }}>
              <span>限制器</span><small>Limiter</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'tremolo'); setAddOpen(false) }}>
              <span>颤音</span><small>Tremolo</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'multiband'); setAddOpen(false) }}>
              <span>多段动态</span><small>Multiband</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'autopan'); setAddOpen(false) }}>
              <span>自动声像</span><small>Auto-Pan</small>
            </button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'noisegate'); setAddOpen(false) }}>
              <span>噪声门</span><small>Noise Gate</small>
            </button>
          </div>
        )}
        <button
          type="button"
          className="mini-btn fx-batch-copy-btn"
          title="将当前轨道效果链复制到全部轨道"
          aria-label="将当前轨道效果链复制到全部轨道"
          disabled={!currentTrackId || effects.length === 0 || tracks.length <= 1}
          onClick={() => {
            if (!currentTrackId) return
            const count = copyEffectsToAllTracks(currentTrackId)
            if (count > 0) notifySuccess('已复制效果链', `已应用到其余 ${count} 条轨道`)
          }}
        >
          复制到全部轨道
        </button>
        <div className="fx-batch-row">
          <button
            type="button"
            className="mini-btn fx-batch-bypass-btn"
            title={allEffectsDisabled ? '启用当前轨道全部效果' : '旁路当前轨道全部效果'}
            aria-label={allEffectsDisabled ? '启用当前轨道全部效果' : '旁路当前轨道全部效果'}
            disabled={!currentTrackId || effects.length === 0}
            onClick={() => {
              if (currentTrackId) setAllEffectsEnabled(currentTrackId, allEffectsDisabled)
            }}
          >
            {allEffectsDisabled ? '全部启用' : '全部旁路'}
          </button>
          <button
            type="button"
            className="mini-btn fx-batch-clear-btn"
            title="清空当前轨道全部效果"
            aria-label="清空当前轨道全部效果"
            disabled={!currentTrackId || effects.length === 0}
            onClick={() => {
              void clearAllEffects()
            }}
          >
            清空效果
          </button>
        </div>
      </div>
    </aside>
  )
}
