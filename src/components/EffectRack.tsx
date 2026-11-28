// Effect Rack —— 右侧效果器抽屉。
// 布局按常见 DAW 习惯：EQ 低频→中频→高频从左到右；压缩用传输曲线 + 参数网格；
// 增益/声像用横向滑条；反相是 0°/180° 开关，不再显示没有意义的 -1。

import { useMemo, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import type { EffectInstance } from '../audio/Clip'
import { EQ_BANDS, EQ_BAND_KEYS, normalizeEqParams, type EffectType } from '../audio/effects'

function labelFor(t: EffectType): string {
  if (t === 'gain') return '增益'
  if (t === 'pan') return '声像'
  if (t === 'eq') return '均衡'
  if (t === 'compressor') return '压缩'
  return '反相'
}

function subLabelFor(t: EffectType): string {
  if (t === 'eq') return '10-Band Graphic'
  if (t === 'compressor') return 'Dynamics'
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
  const disabled = !instance.enabled
  const onChange = (key: string, value: number) => setEffectParam(trackId, instance.id, key, value)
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

      {instance.type === 'eq' ? (
        <EqPanel instance={instance} disabled={disabled} onChange={onChange} />
      ) : instance.type === 'compressor' ? (
        <CompressorPanel instance={instance} disabled={disabled} onChange={onChange} />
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

  const effects = useMemo(() => track?.effects ?? [], [track])
  if (!open) return null

  return (
    <aside className="effect-rack">
      <div className="effect-rack-header">
        <div>
          <div className="rack-title">效果器</div>
          <div className="rack-subtitle">{track?.name ?? '未选择轨道'}</div>
        </div>
        <button className="mini-btn" onClick={toggle} title="关闭效果器架">×</button>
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
          </div>
        )}
      </div>
    </aside>
  )
}
