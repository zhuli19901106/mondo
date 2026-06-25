// Effect Rack —— L6 右侧抽屉面板，列出选中 track 的 effects。
// Effects 菜单 / Track 头部按钮均可 toggle 开关。
// L7: EQ / Compressor 改用 Knob 旋钮组件

import { useEffect, useMemo, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { commandBus } from '../commands/bus'
import { CMD } from '../commands/ids'
import type { EffectInstance } from '../audio/Clip'
import type { EffectType } from '../audio/effects'
import { defaultParams } from '../audio/effects'
import { Knob } from './Knob'

function labelFor(t: EffectType): string {
  if (t === 'gain') return 'Gain'
  if (t === 'pan') return 'Pan'
  if (t === 'eq') return 'EQ (3-band)'
  if (t === 'compressor') return 'Compressor'
  return 'Invert Phase'
}

function paramLabel(t: EffectType, key: string): string {
  if (t === 'gain' && key === 'gain') return 'Gain'
  if (t === 'pan' && key === 'pan') return 'Pan'
  if (t === 'eq') {
    if (key === 'lowFreq') return 'Low Hz'
    if (key === 'lowGain') return 'Low dB'
    if (key === 'midFreq') return 'Mid Hz'
    if (key === 'midGain') return 'Mid dB'
    if (key === 'midQ') return 'Mid Q'
    if (key === 'highFreq') return 'High Hz'
    if (key === 'highGain') return 'High dB'
  }
  if (t === 'compressor') {
    if (key === 'threshold') return 'Thresh dB'
    if (key === 'knee') return 'Knee dB'
    if (key === 'ratio') return 'Ratio'
    if (key === 'attack') return 'Atk s'
    if (key === 'release') return 'Rel s'
  }
  return key
}

function paramRange(t: EffectType, key: string): { min: number; max: number; step: number; format?: (v: number) => string } {
  if (t === 'gain' && key === 'gain') return { min: 0, max: 2, step: 0.01 }
  if (t === 'pan' && key === 'pan') return { min: -1, max: 1, step: 0.01 }
  if (t === 'eq') {
    if (key === 'lowFreq' || key === 'highFreq') return { min: 20, max: 20000, step: 1, format: (v) => `${Math.round(v)} Hz` }
    if (key === 'lowGain' || key === 'midGain' || key === 'highGain') return { min: -24, max: 24, step: 0.1, format: (v) => `${v.toFixed(1)} dB` }
    if (key === 'midFreq') return { min: 100, max: 10000, step: 1, format: (v) => `${Math.round(v)} Hz` }
    if (key === 'midQ') return { min: 0.1, max: 10, step: 0.05, format: (v) => v.toFixed(2) }
  }
  if (t === 'compressor') {
    if (key === 'threshold') return { min: -60, max: 0, step: 0.5, format: (v) => `${v.toFixed(1)} dB` }
    if (key === 'knee') return { min: 0, max: 40, step: 0.5, format: (v) => `${v.toFixed(1)} dB` }
    if (key === 'ratio') return { min: 1, max: 20, step: 0.1, format: (v) => v.toFixed(1) + ':1' }
    if (key === 'attack') return { min: 0, max: 1, step: 0.001, format: (v) => `${(v * 1000).toFixed(0)} ms` }
    if (key === 'release') return { min: 0, max: 1, step: 0.01, format: (v) => `${(v * 1000).toFixed(0)} ms` }
  }
  return { min: 0, max: 1, step: 0.01 }
}

export function EffectRack() {
  const open = useProjectStore((s) => s.effectRackOpen)
  const toggle = useProjectStore((s) => s.toggleEffectRack)
  const tracks = useProjectStore((s) => s.project.tracks)
  const currentTrackId = tracks[0]?.id ?? null
  const track = tracks.find((t) => t.id === currentTrackId)
  const [addOpen, setAddOpen] = useState(false)

  if (!open) return null

  return (
    <div className="effect-rack">
      <div className="effect-rack-header">
        <span className="rack-title">Effects · {track?.name ?? '—'}</span>
        <button className="mini-btn" onClick={toggle} title="Close rack">×</button>
      </div>
      <div className="effect-rack-list">
        {(!track || (track.effects ?? []).length === 0) && (
          <div className="empty">No effects. Add one →</div>
        )}
        {(track?.effects ?? []).map((fx) => (
          <EffectRow key={fx.id} trackId={track!.id} instance={fx} />
        ))}
      </div>
      <div className="effect-rack-footer">
        <button className="mini-btn" onClick={() => setAddOpen((v) => !v)}>
          + Add Effect {addOpen ? '▴' : '▾'}
        </button>
        {addOpen && (
          <div className="add-menu">
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'gain'); setAddOpen(false) }}>Gain</button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'pan'); setAddOpen(false) }}>Pan</button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'eq'); setAddOpen(false) }}>EQ</button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'compressor'); setAddOpen(false) }}>Compressor</button>
            <button onClick={() => { useProjectStore.getState().addEffect(currentTrackId!, 'invertPhase'); setAddOpen(false) }}>Invert Phase</button>
          </div>
        )}
      </div>
    </div>
  )
}

function EffectRow({ trackId, instance }: { trackId: string; instance: EffectInstance }) {
  const removeEffect = useProjectStore((s) => s.removeEffect)
  const setEffectEnabled = useProjectStore((s) => s.setEffectEnabled)
  const setEffectParam = useProjectStore((s) => s.setEffectParam)
  const defaults = defaultParams(instance.type)
  return (
    <div className={`effect-row ${instance.enabled ? 'on' : 'off'}`}>
      <div className="effect-row-head">
        <label className="enabled-toggle">
          <input
            type="checkbox"
            checked={instance.enabled}
            onChange={(e) => setEffectEnabled(trackId, instance.id, e.target.checked)}
          />
          {labelFor(instance.type)}
        </label>
        <button className="mini-btn" onClick={() => removeEffect(trackId, instance.id)} title="Remove">
          ×
        </button>
      </div>
      <div className="effect-row-body">
        {Object.entries(instance.params).map(([k, v]) => {
          const r = paramRange(instance.type, k)
          return (
            <ParamKnob
              key={k}
              label={paramLabel(instance.type, k)}
              value={v}
              min={r.min}
              max={r.max}
              step={r.step}
              format={r.format}
              defaultValue={defaults[k]}
              disabled={!instance.enabled}
              onChange={(nv) => setEffectParam(trackId, instance.id, k, nv)}
            />
          )
        })}
        {instance.type === 'invertPhase' && (
          <span className="param-static">-1 (反相)</span>
        )}
      </div>
    </div>
  )
}

function ParamKnob({
  label,
  value,
  min,
  max,
  step,
  format,
  defaultValue,
  onChange,
  disabled,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  format?: (v: number) => string
  defaultValue: number | undefined
  onChange: (v: number) => void
  disabled: boolean
}) {
  return (
    <div className="param-knob">
      <Knob
        value={value}
        min={min}
        max={max}
        step={step}
        defaultValue={defaultValue}
        format={format}
        onChange={onChange}
        disabled={disabled}
        label={label}
        size={32}
      />
    </div>
  )
}