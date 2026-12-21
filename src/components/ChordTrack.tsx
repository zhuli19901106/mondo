import { useEffect, useMemo, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { createTrack, genId, type ChordEvent, type MidiNote } from '../audio/Clip'
import { chordVoicing, parseChordSymbol } from '../audio/theory'
import { getAudioEngine } from '../audio/AudioEngine'
import { useModalFocus } from './useModalFocus'

export const CHORD_LANE_HEIGHT = 40
const OPEN_EVENT = 'mondo:openChordEditor'

export function barDurationSec(tempo: number, timeSignature: string): number {
  const [numRaw, denRaw] = timeSignature.split('/')
  const num = Math.max(1, Number(numRaw) || 4)
  const den = Math.max(1, Number(denRaw) || 4)
  return (num * (4 / den) * 60) / Math.max(20, tempo)
}

function openChordEditor(chordId?: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { chordId } }))
}

export function ChordTrackHeader() {
  const chords = useProjectStore((s) => s.project.chords ?? [])
  return (
    <div className="chord-row-header" style={{ height: CHORD_LANE_HEIGHT }}>
      <span className="chord-row-title">和弦轨</span>
      <span className="chord-row-count" title="和弦轨：可由建议接受或手动添加">
        {chords.length > 0 ? `${chords.length} 个和弦` : '空'}
      </span>
      <button
        type="button"
        className="mini-btn chord-add-btn"
        title="手动添加和弦"
        onClick={() => openChordEditor()}
      >
        ＋ 和弦
      </button>
    </div>
  )
}

export function ChordTrackLane({
  width,
  pxPerSecond,
}: {
  width: number
  pxPerSecond: number
}) {
  const chords = useProjectStore((s) => s.project.chords ?? [])
  const sorted = useMemo(
    () => [...chords].sort((a, b) => a.startTime - b.startTime),
    [chords],
  )
  return (
    <div
      className="chord-row-lane"
      style={{ width, height: CHORD_LANE_HEIGHT }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      {sorted.map((c) => (
        <button
          key={c.id}
          type="button"
          className="chord-cell"
          style={{
            left: Math.max(0, c.startTime) * pxPerSecond,
            width: Math.max(20, c.duration * pxPerSecond),
          }}
          title={`${c.symbol} · ${c.startTime.toFixed(2)}s 起，${c.duration.toFixed(2)}s；点击编辑`}
          onClick={(e) => {
            e.stopPropagation()
            openChordEditor(c.id)
          }}
        >
          {c.symbol}
        </button>
      ))}
    </div>
  )
}

export function ChordEditorHost() {
  const chords = useProjectStore((s) => s.project.chords ?? [])
  const tempo = useProjectStore((s) => s.project.tempo)
  const timeSignature = useProjectStore((s) => s.project.timeSignature)
  const setChords = useProjectStore((s) => s.setChords)
  const barSec = barDurationSec(tempo, timeSignature)

  const [open, setOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [symbol, setSymbol] = useState('C')
  const [startBar, setStartBar] = useState(1)
  const [bars, setBars] = useState(1)
  const [error, setError] = useState<string | null>(null)

  const previewTrack = useMemo(() => {
    const t = createTrack(0, 'midi', '和弦试听')
    return {
      ...t,
      instrument: { source: 'built-in:triangle', program: 0, name: '三角形波' },
    }
  }, [])

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ chordId?: string }>).detail ?? {}
      const chord = detail.chordId
        ? useProjectStore.getState().project.chords?.find((c) => c.id === detail.chordId)
        : undefined
      const state = useProjectStore.getState()
      const currentBarSec = barDurationSec(state.project.tempo, state.project.timeSignature)
      if (chord) {
        setEditingId(chord.id)
        setSymbol(chord.symbol)
        setStartBar(Math.max(1, Number((chord.startTime / currentBarSec + 1).toFixed(3))))
        setBars(Math.max(0.25, Number((chord.duration / currentBarSec).toFixed(3))))
      } else {
        setEditingId(null)
        setSymbol('C')
        setStartBar(Math.floor(state.currentTime / currentBarSec) + 1)
        setBars(1)
      }
      setError(null)
      setOpen(true)
    }
    window.addEventListener(OPEN_EVENT, onOpen)
    return () => window.removeEventListener(OPEN_EVENT, onOpen)
  }, [])

  useModalFocus(open)

  if (!open) return null

  const close = () => setOpen(false)

  const handleSave = () => {
    const parsed = parseChordSymbol(symbol)
    if (!parsed) {
      setError('无法识别和弦符号，请输入如 C、Am7、F#dim 的形式')
      return
    }
    const safeBar = Number.isFinite(startBar) ? Math.max(1, startBar) : 1
    const safeBars = Number.isFinite(bars) ? Math.max(0.25, bars) : 1
    const startTime = Math.max(0, (safeBar - 1) * barSec)
    const duration = Math.max(0.25, safeBars * barSec)
    const nextEvent: ChordEvent = {
      id: editingId ?? genId('chord'),
      startTime,
      duration,
      symbol: symbol.trim(),
    }
    const next: ChordEvent[] = []
    for (const c of chords) {
      if (c.id === editingId) continue
      const overlaps = c.startTime < startTime + duration && c.startTime + c.duration > startTime
      if (!overlaps) next.push(c)
    }
    next.push(nextEvent)
    next.sort((a, b) => a.startTime - b.startTime)
    setChords(next)
    setOpen(false)
  }

  const handleDelete = () => {
    if (!editingId) return
    setChords(chords.filter((c) => c.id !== editingId))
    setOpen(false)
  }

  const handlePreview = () => {
    const parsed = parseChordSymbol(symbol)
    if (!parsed) {
      setError('无法识别和弦符号')
      return
    }
    const pitches = chordVoicing(parsed, 3)
    const notes: MidiNote[] = pitches.map((pitch, i) => ({
      id: `chord_preview_${i}`,
      pitch,
      velocity: 96,
      startSec: 0,
      durationSec: Math.max(0.5, Math.min(1.4, Math.max(0.25, bars) * barSec * 0.9)),
    }))
    getAudioEngine().previewMidiNotes(previewTrack, notes)
  }

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal chord-modal" onClick={(e) => e.stopPropagation()}>
        <div className="chord-modal-head">
          <h3>{editingId ? '编辑和弦' : '添加和弦'}</h3>
          <button type="button" className="mini-btn" onClick={close} title="关闭">
            ×
          </button>
        </div>
        <div className="chord-form">
          <label className="chord-field symbol">
            <span>和弦符号</span>
            <input
              autoFocus
              value={symbol}
              placeholder="如 C、Am7、F#dim"
              onChange={(e) => {
                setSymbol(e.target.value)
                setError(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSave()
                else if (e.key === 'Escape') close()
              }}
            />
          </label>
          <label className="chord-field">
            <span>起始小节</span>
            <input
              type="number"
              min={1}
              step={0.25}
              value={startBar}
              onChange={(e) => setStartBar(Number(e.target.value))}
            />
          </label>
          <label className="chord-field">
            <span>长度（小节）</span>
            <input
              type="number"
              min={0.25}
              step={0.25}
              value={bars}
              onChange={(e) => setBars(Number(e.target.value))}
            />
          </label>
        </div>
        {error && <div className="chord-error">{error}</div>}
        <div className="chord-preview-row">
          <button type="button" className="mini-btn" onClick={handlePreview}>
            ▶ 试听和弦
          </button>
          <span className="chord-hint">
            起点 {Math.max(0, (Math.max(1, startBar) - 1) * barSec).toFixed(2)}s · 时长{' '}
            {Math.max(0.25, bars * barSec).toFixed(2)}s
          </span>
        </div>
        <div className="modal-actions">
          {editingId ? (
            <button type="button" className="chord-delete-btn" onClick={handleDelete}>
              删除
            </button>
          ) : null}
          <button type="button" className="assistant-primary" onClick={handleSave}>
            保存
          </button>
          <button type="button" onClick={close}>
            取消
          </button>
        </div>
      </div>
    </div>
  )
}
