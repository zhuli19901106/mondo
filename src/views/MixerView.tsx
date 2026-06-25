// L7 Mixer 调音台视图（Cubase 风格）
// 每轨一列：Vol / Pan / M / S / R / Insert / Send Rev

import { useProjectStore } from '../state/projectStore'
import { Knob } from '../components/Knob'

export function MixerView() {
  const tracks = useProjectStore((s) => s.project.tracks)
  const ui = useProjectStore((s) => s.ui)

  return (
    <div className="mixer-view">
      <div className="mixer-channels">
        {/* Master 列 */}
        <ChannelStrip
          name="Master"
          isMaster
          gain={1}
          pan={0}
          muted={false}
          solo={false}
          armed={false}
          effects={[]}
          sends={{}}
        />
        {tracks.map((t) => (
          <ChannelStrip
            key={t.id}
            name={t.name}
            color={t.color}
            kind={t.kind}
            trackId={t.id}
            gain={t.gain}
            pan={t.pan}
            muted={t.muted}
            solo={t.solo}
            armed={!!t.armed}
            effects={t.effects ?? []}
            sends={t.sends ?? {}}
          />
        ))}
      </div>
      <div className="mixer-footer">
        <button
          className={`reverb-bus-btn ${ui.reverbBusEnabled ? 'on' : 'off'}`}
          onClick={() => useProjectStore.getState().setReverbBusEnabled(!ui.reverbBusEnabled)}
        >
          Reverb Bus {ui.reverbBusEnabled ? 'ON' : 'OFF'}
        </button>
        <div className="reverb-bus-level">
          Level: {(ui.reverbBusLevel * 100).toFixed(0)}%
        </div>
      </div>
    </div>
  )
}

interface ChannelStripProps {
  name: string
  color?: string
  kind?: 'audio' | 'midi'
  trackId?: string
  isMaster?: boolean
  gain: number
  pan: number
  muted: boolean
  solo: boolean
  armed: boolean
  effects: import('../audio/Clip').EffectInstance[]
  sends: { reverb?: number }
}

function ChannelStrip(p: ChannelStripProps) {
  const setTrackGain = useProjectStore((s) => s.setTrackGain)
  const setTrackPan = useProjectStore((s) => s.setTrackPan)
  const setTrackMute = useProjectStore((s) => s.setTrackMute)
  const setTrackSolo = useProjectStore((s) => s.setTrackSolo)
  const setTrackArmed = useProjectStore((s) => s.setTrackArmed)
  const setTrackSend = useProjectStore((s) => s.setTrackSend)

  return (
    <div className={`mixer-channel ${p.muted ? 'muted' : ''}`} style={p.color ? { borderTop: `2px solid ${p.color}` } : undefined}>
      <div className="mc-head">
        <div className="mc-name" title={p.name}>{p.name}</div>
        {p.kind && <span className={`kind-badge kind-${p.kind}`}>{p.kind === 'audio' ? 'A' : 'M'}</span>}
      </div>

      <div className="mc-fader">
        <VerticalFader
          value={p.gain}
          min={0}
          max={2}
          onChange={(v) => p.trackId && setTrackGain(p.trackId, v)}
          disabled={!p.trackId}
        />
        <div className="mc-fader-label">{p.gain.toFixed(2)}</div>
      </div>

      <div className="mc-pan">
        <Knob
          value={p.pan}
          min={-1}
          max={1}
          step={0.01}
          defaultValue={0}
          format={(v) => (v === 0 ? 'C' : v < 0 ? `L${Math.abs(v * 100).toFixed(0)}` : `R${(v * 100).toFixed(0)}`)}
          onChange={(v) => p.trackId && setTrackPan(p.trackId, v)}
          disabled={!p.trackId}
          size={32}
          label="Pan"
        />
      </div>

      {!p.isMaster && (
        <div className="mc-buttons">
          <button
            className={`mc-btn m-btn ${p.muted ? 'on' : ''}`}
            onClick={() => p.trackId && setTrackMute(p.trackId, !p.muted)}
            title="Mute"
          >M</button>
          <button
            className={`mc-btn s-btn ${p.solo ? 'on' : ''}`}
            onClick={() => p.trackId && setTrackSolo(p.trackId, !p.solo)}
            title="Solo"
          >S</button>
          {p.kind === 'audio' && (
            <button
              className={`mc-btn r-btn ${p.armed ? 'on' : ''}`}
              onClick={() => p.trackId && setTrackArmed(p.trackId, !p.armed)}
              title="Arm"
            >R</button>
          )}
        </div>
      )}

      <div className="mc-insert">
        <div className="mc-section-label">Insert</div>
        <div className="mc-insert-list">
          {p.effects.length === 0 && <div className="mc-empty">(no fx)</div>}
          {p.effects.map((fx) => (
            <div key={fx.id} className={`mc-fx ${fx.enabled ? 'on' : 'off'}`}>
              <span className="mc-fx-name">{labelFor(fx.type)}</span>
              <span className="mc-fx-state">{fx.enabled ? '●' : '○'}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="mc-send">
        <div className="mc-section-label">Send · Rev</div>
        <Knob
          value={p.sends.reverb ?? 0}
          min={0}
          max={1}
          step={0.01}
          defaultValue={0}
          format={(v) => `${(v * 100).toFixed(0)}%`}
          onChange={(v) => p.trackId && setTrackSend(p.trackId, v)}
          disabled={!p.trackId}
          size={32}
        />
      </div>
    </div>
  )
}

function labelFor(t: import('../audio/Clip').EffectInstance['type']): string {
  if (t === 'gain') return 'Gain'
  if (t === 'pan') return 'Pan'
  if (t === 'eq') return 'EQ'
  if (t === 'compressor') return 'Comp'
  return 'Inv'
}

function VerticalFader({
  value,
  min,
  max,
  onChange,
  disabled,
}: {
  value: number
  min: number
  max: number
  onChange: (v: number) => void
  disabled?: boolean
}) {
  const t = (value - min) / (max - min)
  const pos = (1 - t) * 100
  const onDrag = (e: React.MouseEvent) => {
    if (disabled) return
    e.preventDefault()
    const startY = e.clientY
    const startV = value
    const range = max - min
    const onMove = (ev: MouseEvent) => {
      const dy = startY - ev.clientY
      const next = startV + (dy / 120) * range
      onChange(Math.max(min, Math.min(max, next)))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  return (
    <div className="v-fader" onMouseDown={onDrag}>
      <div className="v-fader-track">
        <div className="v-fader-cap" style={{ bottom: `${pos}%` }} />
      </div>
    </div>
  )
}