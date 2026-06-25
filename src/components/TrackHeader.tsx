// Track Header v2 —— L6 重做：kind 徽章 + M/S/R + Gain dB (双击输入) + Pan 旋钮 + 右键菜单
// 替换原 ArrangeView 里的 inline TrackHeader

import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { TRACK_COLORS } from '../audio/Clip'
import { LevelMeter } from './LevelMeter'

// L6.5: 右键菜单 "Add to Favorites" 候选命令（View 菜单下的最常用项）
const FAVORITE_CANDIDATES = [
  'view:zoomIn',
  'view:zoomOut',
  'view:zoomFit',
  'view:zoomSelection',
  'view:snapGrid',
  'view:snapClipEdges',
  'view:snapPlayhead',
  'view:showTimeRuler',
  'view:showHeaderDetails',
] as const

const FAVORITE_LABELS: Record<string, string> = {
  'view:zoomIn': 'Zoom In',
  'view:zoomOut': 'Zoom Out',
  'view:zoomFit': 'Zoom to Fit',
  'view:zoomSelection': 'Zoom to Selection',
  'view:snapGrid': 'Snap to Grid',
  'view:snapClipEdges': 'Snap to Clip Edges',
  'view:snapPlayhead': 'Snap to Playhead',
  'view:showTimeRuler': 'Show Time Ruler',
  'view:showHeaderDetails': 'Show Track Header Details',
}

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20)
}
function linearToDb(linear: number): number {
  if (linear <= 0) return -Infinity
  return 20 * Math.log10(linear)
}
function panLabel(pan: number): string {
  if (Math.abs(pan) < 0.005) return 'C'
  if (pan < 0) return `L${Math.round(Math.abs(pan) * 100)}`
  return `R${Math.round(pan * 100)}`
}

export function TrackHeader({ trackId }: { trackId: string }) {
  const track = useProjectStore((s) => s.project.tracks.find((t) => t.id === trackId))
  const toggleMute = useProjectStore((s) => s.toggleMute)
  const toggleSolo = useProjectStore((s) => s.toggleSolo)
  const setTrackGain = useProjectStore((s) => s.setTrackGain)
  const setTrackPan = useProjectStore((s) => s.setTrackPan)
  const setTrackArmed = useProjectStore((s) => s.setTrackArmed)
  const removeTrack = useProjectStore((s) => s.removeTrack)
  const renameTrack = useProjectStore((s) => s.renameTrack)
  const toggleClipLock = useProjectStore((s) => s.toggleClipLock)
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const showHeaderDetails = useProjectStore((s) => s.ui.showHeaderDetails)
  const trackHeight = useProjectStore((s) => s.ui.trackHeight)

  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState('')
  const [editingGain, setEditingGain] = useState(false)
  const [gainDraft, setGainDraft] = useState('')

  if (!track) return null

  const commitName = () => {
    if (nameDraft.trim()) renameTrack(trackId, nameDraft.trim())
    setEditingName(false)
  }

  const commitGain = () => {
    const db = Number(gainDraft)
    if (!Number.isNaN(db)) {
      const lin = Math.max(0, dbToLinear(db))
      setTrackGain(trackId, Math.min(2, lin))
    }
    setEditingGain(false)
  }

  const db = Number.isFinite(linearToDb(track.gain)) ? linearToDb(track.gain) : -Infinity
  const gainText = `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`
  const armed = track.armed ?? false
  const colorBar = track.color
  const currentClip = useProjectStore.getState().project.clips.find((c) => c.id === currentClipId)
  const showArm = track.kind === 'audio'

  return (
    <div
      className="track-header-v2"
      style={{ borderLeft: `4px solid ${colorBar}` }}
      onContextMenu={(e) => {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('mondo:openTrackContextMenu', { detail: { trackId, x: e.clientX, y: e.clientY } }))
      }}
    >
      <div className="thv-row top">
        <span className={`kind-badge kind-${track.kind}`}>{track.kind === 'audio' ? 'A' : 'M'}</span>
        {editingName ? (
          <input
            className="name-input"
            autoFocus
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitName()
              else if (e.key === 'Escape') setEditingName(false)
            }}
          />
        ) : (
          <div
            className="name"
            onDoubleClick={() => {
              setNameDraft(track.name)
              setEditingName(true)
            }}
            title="Double-click to rename"
          >
            {track.name}
          </div>
        )}
        {track.kind === 'midi' && (
          <button
            className="instrument-btn"
            title={track.instrument?.name ?? 'No Instrument'}
            onClick={(e) => {
              e.stopPropagation()
              window.dispatchEvent(
                new CustomEvent('mondo:openInstrumentPicker', {
                  detail: { trackId, x: e.clientX, y: e.clientY },
                }),
              )
            }}
          >
            {track.instrument?.name ?? '🎹 No Instrument'}
          </button>
        )}
        <button
          className={`mini-btn m ${track.muted ? 'active' : ''}`}
          title="Mute"
          onClick={() => toggleMute(trackId)}
        >
          M
        </button>
        <button
          className={`mini-btn s ${track.solo ? 'active' : ''}`}
          title="Solo"
          onClick={() => toggleSolo(trackId)}
        >
          S
        </button>
        {showArm && (
          <button
            className={`mini-btn r ${armed ? 'active' : ''}`}
            title="Arm for Recording"
            onClick={() => setTrackArmed(trackId, !armed)}
          >
            R
          </button>
        )}
        <button className="mini-btn x" title="Remove" onClick={() => removeTrack(trackId)}>
          ×
        </button>
      </div>
      {showHeaderDetails && (
      <div className="thv-row bottom">
        <div className="fader">
          {editingGain ? (
            <input
              className="gain-input"
              autoFocus
              value={gainDraft}
              onChange={(e) => setGainDraft(e.target.value)}
              onBlur={commitGain}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitGain()
                else if (e.key === 'Escape') setEditingGain(false)
              }}
            />
          ) : (
            <span
              className="gain-text"
              onDoubleClick={() => {
                setGainDraft(db.toFixed(1))
                setEditingGain(true)
              }}
              title="Double-click to enter dB"
            >
              {gainText}
            </span>
          )}
          <input
            type="range"
            className="vol-slider"
            min={0}
            max={1.5}
            step={0.01}
            value={track.gain}
            onChange={(e) => setTrackGain(trackId, Number(e.target.value))}
            title={`Gain ${gainText}`}
          />
        </div>
        <div className="pan">
          <input
            type="range"
            className="pan-slider"
            min={-1}
            max={1}
            step={0.01}
            value={track.pan}
            onChange={(e) => setTrackPan(trackId, Number(e.target.value))}
            title={`Pan: ${panLabel(track.pan)}`}
          />
          <span className="pan-text">{panLabel(track.pan)}</span>
        </div>
        {currentClip && (
          <button
            className={`mini-btn lock ${currentClip.locked ? 'active' : ''}`}
            title={currentClip.locked ? 'Unlock Clip' : 'Lock Clip'}
            onClick={() => currentClipId && toggleClipLock(currentClipId)}
          >
            {currentClip.locked ? '🔒' : '🔓'}
          </button>
        )}
      </div>
      )}
      {showHeaderDetails && <LevelMeter trackId={trackId} />}
    </div>
  )
}

export function TrackColorSwatches({ value, onPick }: { value?: string; onPick: (c: string) => void }) {
  return (
    <div className="track-color-swatches">
      {TRACK_COLORS.map((c) => (
        <button
          key={c}
          className={`swatch ${value === c ? 'active' : ''}`}
          style={{ background: c }}
          onClick={() => onPick(c)}
          title={c}
        />
      ))}
      <input
        type="color"
        value={value ?? '#5a8fd0'}
        onChange={(e) => onPick(e.target.value)}
        title="Custom"
        className="custom-color"
      />
    </div>
  )
}

// 右键菜单：被 ArrangeView 监听 CustomEvent 后弹出（这里只 dispatch 事件）
// 真实菜单组件见 TrackContextMenu
export function TrackContextMenu() {
  const [open, setOpen] = useState(false)
  const [trackId, setTrackId] = useState<string | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent).detail as { trackId: string; x?: number; y?: number }
      setTrackId(detail.trackId)
      setPos({ x: detail.x ?? 0, y: detail.y ?? 0 })
      setOpen(true)
    }
    const onDown = (e: MouseEvent) => {
      if (!ref.current) return
      if (!ref.current.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mondo:openTrackContextMenu', onOpen as EventListener)
    window.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('mondo:openTrackContextMenu', onOpen as EventListener)
      window.removeEventListener('mousedown', onDown)
    }
  }, [])

  if (!open || !trackId) return null
  const track = useProjectStore.getState().project.tracks.find((t) => t.id === trackId)
  if (!track) return null

  return (
    <div ref={ref} className="context-menu" style={{ position: 'fixed', top: pos.y, left: pos.x }}>
      <div className="ctx-header">{track.name}</div>
      <button onClick={() => { window.dispatchEvent(new CustomEvent('mondo:openRenameTrack')); setOpen(false) }}>
        Rename Track...
      </button>
      <button onClick={() => { useProjectStore.getState().setTrackColor(trackId, track.color); setOpen(false) }}>
        Track Color...
      </button>
      <div className="ctx-sep" />
      <div className="ctx-submenu">
        <span className="ctx-submenu-label">Add to Favorites</span>
        <div className="ctx-submenu-items">
          {FAVORITE_CANDIDATES.filter((id) => !useProjectStore.getState().favorites.includes(id)).map((id) => (
            <button
              key={id}
              onClick={() => {
                useProjectStore.getState().addFavorite(id)
                setOpen(false)
              }}
            >
              {FAVORITE_LABELS[id]}
            </button>
          ))}
        </div>
      </div>
      <div className="ctx-sep" />
      <button onClick={() => { useProjectStore.getState().removeTrack(trackId); setOpen(false) }}>
        Delete Track
      </button>
    </div>
  )
}