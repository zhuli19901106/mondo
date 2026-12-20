// L8 PianoRoll —— 画布 + 键位栏 + 时间标尺 + 三工具（Select/Draw/Erase）
//
// 布局：
//   ┌─────────────────────────────────────────────────────────┐
//   │  toolbar  [Select] [Draw] [Erase]   Scale-HL 工具信息   │
//   ├──────┬──────────────────────────────────────────────────┤
//   │ 键位 │ ruler (24px)                                     │
//   │ 栏   │                                                  │
//   │(120) │  canvas (网格 + note 块)                         │
//   │      │                                                  │
//   ├──────┴──────────────────────────────────────────────────┤
//   │  status   note 总数 / 选区 / 鼠标 bar.beat / key         │
//   └─────────────────────────────────────────────────────────┘
//
// 渲染：单 <canvas> 重绘（DPR 处理同 MidiClipPreview）
// 事件：鼠标按下/移动/抬起按当前 tool 分发
// 缩放：Ctrl+滚轮 → pxPerSec（30~300）；普通滚轮 → 垂直滚动
//
// v1 简化：
// - 单 note 拖动；M8.3 才上多选拖动
// - 不做 box select；M8.3 上
// - 不做右键力度 slider；M8.3 上

import { useEffect, useMemo, useRef, useState } from 'react'
import type { AudioTrack, MidiClip, MidiNote } from '../audio/Clip'
import { LOW_NOTE_CONFIDENCE } from '../audio/Clip'
import { useProjectStore } from '../state/projectStore'

const KEYBAR_WIDTH = 120
const RULER_HEIGHT = 24
const TOOLBAR_HEIGHT = 36
const STATUS_HEIGHT = 26
const PITCH_HEIGHT = 14
const MIN_PITCH = 24 // C1
const MAX_PITCH = 96 // C7
const DEFAULT_NOTE_DUR = 0.25
const MIN_PX_PER_SEC = 30
const MAX_PX_PER_SEC = 300
const DEFAULT_PX_PER_SEC = 100

const BLACK_PITCH_MODS = new Set([1, 3, 6, 8, 10])

function isBlackKey(pitch: number): boolean {
  return BLACK_PITCH_MODS.has(pitch % 12)
}

function pitchToName(pitch: number): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
  const oct = Math.floor(pitch / 12) - 1
  const n = names[pitch % 12]!
  return `${n}${oct}`
}

interface Props {
  clip: MidiClip
  track: AudioTrack
}

export function PianoRoll({ clip, track }: Props) {
  const tempo = useProjectStore((s) => s.project.tempo)
  const timeSig = useProjectStore((s) => s.project.timeSignature)
  const key = useProjectStore((s) => s.project.key)
  const tool = useProjectStore((s) => s.pianoRollTool)
  const scaleHighlight = useProjectStore((s) => s.scaleHighlightEnabled)
  const selection = useProjectStore((s) => s.pianoRollSelection)
  const setSelection = useProjectStore((s) => s.setPianoRollSelection)
  const addMidiNote = useProjectStore((s) => s.addMidiNote)
  const removeMidiNotes = useProjectStore((s) => s.removeMidiNotes)
  const moveMidiNotes = useProjectStore((s) => s.moveMidiNotes)
  const resizeMidiNotes = useProjectStore((s) => s.resizeMidiNotes)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const [pxPerSec, setPxPerSec] = useState(DEFAULT_PX_PER_SEC)
  const [size, setSize] = useState({ w: 800, h: 400 })
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null)
  const [boxSel, setBoxSel] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const dragRef = useRef<
    | null
    | { kind: 'move'; noteIds: string[]; startX: number; startY: number }
    | { kind: 'resize'; noteId: string; startX: number; origDur: number }
    | { kind: 'box' }
  >(null)

  // 计算可见时长：取 clip.duration，但至少 8 秒
  const visibleDuration = useMemo(
    () => Math.max(clip.duration, 8),
    [clip.duration],
  )

  // track 高度（pitch row）= MAX_PITCH - MIN_PITCH + 1
  const pitchRows = MAX_PITCH - MIN_PITCH + 1
  const canvasHeight = pitchRows * PITCH_HEIGHT

  // 监听 wrap 尺寸变化
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const ro = new ResizeObserver(() => {
      setSize({ w: wrap.clientWidth, h: wrap.clientHeight })
    })
    ro.observe(wrap)
    setSize({ w: wrap.clientWidth, h: wrap.clientHeight })
    return () => ro.disconnect()
  }, [])

  // 绘制
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.floor(size.w * dpr))
    canvas.height = Math.max(1, Math.floor(canvasHeight * dpr))
    canvas.style.width = `${size.w}px`
    canvas.style.height = `${canvasHeight}px`
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, size.w, canvasHeight)

    // 1. 背景网格 + pitch 行
    for (let p = MIN_PITCH; p <= MAX_PITCH; p++) {
      const y = (MAX_PITCH - p) * PITCH_HEIGHT
      const black = isBlackKey(p)
      const isC = p % 12 === 0
      // 底色
      if (black) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.18)'
      } else if (isC) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.04)'
      } else {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.015)'
      }
      ctx.fillRect(0, y, size.w, PITCH_HEIGHT)
      // Scale Highlight
      if (scaleHighlight && black) {
        ctx.fillStyle = 'rgba(255, 80, 80, 0.06)'
        ctx.fillRect(0, y, size.w, PITCH_HEIGHT)
      }
      // 行分隔
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
      ctx.fillRect(0, y + PITCH_HEIGHT - 1, size.w, 1)
    }

    // 2. 拍号 / 小节线
    const secPerBeat = 60 / tempo
    const beatsPerBar = parseInt(timeSig.split('/')[0] ?? '4', 10)
    const barSec = secPerBeat * beatsPerBar
    const totalBars = Math.ceil(visibleDuration / barSec) + 1
    for (let b = 0; b < totalBars; b++) {
      const x = b * barSec * pxPerSec
      // 小节线
      ctx.fillStyle = 'rgba(255, 255, 255, 0.18)'
      ctx.fillRect(x, 0, 1, canvasHeight)
      // 小节号
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'
      ctx.font = '10px system-ui'
      ctx.fillText(`${b + 1}`, x + 4, 12)
    }
    // 拍线（比小节线淡）
    if (pxPerSec >= 60) {
      for (let b = 0; b < totalBars; b++) {
        for (let beat = 1; beat < beatsPerBar; beat++) {
          const x = (b * beatsPerBar + beat) * secPerBeat * pxPerSec
          ctx.fillStyle = 'rgba(255, 255, 255, 0.05)'
          ctx.fillRect(x, 0, 1, canvasHeight)
        }
      }
    }

    // 3. notes
    const selSet = new Set(selection?.noteIds ?? [])
    for (const n of clip.notes) {
      const x = n.startSec * pxPerSec
      const w = Math.max(2, n.durationSec * pxPerSec)
      const y = (MAX_PITCH - n.pitch) * PITCH_HEIGHT
      const h = PITCH_HEIGHT - 1
      const alpha = 0.4 + 0.5 * (n.velocity / 127)
      const lowConfidence =
        typeof n.confidence === 'number' && n.confidence < LOW_NOTE_CONFIDENCE
      ctx.globalAlpha = alpha
      ctx.fillStyle = lowConfidence ? '#e0aa3e' : track.color
      ctx.fillRect(x, y + 1, w, h)
      ctx.globalAlpha = 1
      // 低置信度转写音符：黄色虚线描边
      if (lowConfidence) {
        ctx.strokeStyle = '#ffd56a'
        ctx.lineWidth = 1
        ctx.setLineDash([3, 2])
        ctx.strokeRect(x + 0.5, y + 1.5, Math.max(1, w - 1), h - 1)
        ctx.setLineDash([])
      }
      // 选中描边
      if (selSet.has(n.id)) {
        ctx.strokeStyle = 'var(--accent, #5a8fd0)'
        ctx.lineWidth = 2
        ctx.strokeRect(x + 0.5, y + 1.5, w - 1, h - 1)
        ctx.lineWidth = 1
      }
    }

    // 4. box selection
    if (boxSel) {
      const bx = Math.min(boxSel.x0, boxSel.x1)
      const by = Math.min(boxSel.y0, boxSel.y1)
      const bw = Math.abs(boxSel.x1 - boxSel.x0)
      const bh = Math.abs(boxSel.y1 - boxSel.y0)
      ctx.fillStyle = 'rgba(90, 143, 208, 0.15)'
      ctx.fillRect(bx, by, bw, bh)
      ctx.strokeStyle = 'rgba(90, 143, 208, 0.8)'
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1)
      ctx.setLineDash([])
    }
  }, [clip.notes, pxPerSec, size, scaleHighlight, selection, track.color, visibleDuration, tempo, timeSig, boxSel])

  // 把画布坐标 → (time, pitch)
  const xyToTimePitch = (x: number, y: number): { time: number; pitch: number } => {
    const time = Math.max(0, x / pxPerSec)
    const pitchRow = Math.floor(y / PITCH_HEIGHT)
    const pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, MAX_PITCH - pitchRow))
    return { time, pitch }
  }

  // 找鼠标位置的 note
  const noteAt = (x: number, y: number): MidiNote | null => {
    const { time, pitch } = xyToTimePitch(x, y)
    for (let i = clip.notes.length - 1; i >= 0; i--) {
      const n = clip.notes[i]!
      if (n.pitch !== pitch) continue
      if (time >= n.startSec && time <= n.startSec + n.durationSec) return n
    }
    return null
  }

  // 判断是否点到 note 右边缘（resize handle）—— 最后 6px
  const isOnRightEdge = (x: number, y: number, n: MidiNote): boolean => {
    const nx = n.startSec * pxPerSec
    const nw = n.durationSec * pxPerSec
    return x >= nx + nw - 6 && x <= nx + nw + 2
  }

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    if (tool === 'draw') {
      const { time, pitch } = xyToTimePitch(x, y)
      addMidiNote(clip.id, pitch, time, DEFAULT_NOTE_DUR, 96)
      return
    }
    if (tool === 'erase') {
      const n = noteAt(x, y)
      if (n) removeMidiNotes(clip.id, [n.id])
      return
    }
    // select
    const hit = noteAt(x, y)
    const selIds = selection?.noteIds ?? []
    if (hit) {
      const wasSelected = selIds.includes(hit.id)
      let newSel: string[]
      if (e.shiftKey) {
        newSel = wasSelected ? selIds : [...selIds, hit.id]
      } else if (e.ctrlKey || e.metaKey) {
        newSel = wasSelected ? selIds.filter((id) => id !== hit.id) : [...selIds, hit.id]
      } else {
        newSel = [hit.id]
      }
      const selectedNotes = clip.notes.filter((n) => newSel.includes(n.id))
      const pMin = selectedNotes.reduce((m, n) => Math.min(m, n.pitch), 127)
      const pMax = selectedNotes.reduce((m, n) => Math.max(m, n.pitch), 0)
      setSelection({ noteIds: newSel, pitchMin: pMin, pitchMax: pMax })

      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        // 加减选状态下不开始拖动
        return
      }
      if (isOnRightEdge(x, y, hit)) {
        dragRef.current = {
          kind: 'resize',
          noteId: hit.id,
          startX: x,
          origDur: hit.durationSec,
        }
      } else {
        dragRef.current = {
          kind: 'move',
          noteIds: newSel,
          startX: x,
          startY: y,
        }
      }
      ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
      return
    }
    // 点空白 → 清选区 + 开始 box
    setSelection({ noteIds: [], pitchMin: 0, pitchMax: 0 })
    setBoxSel({ x0: x, y0: y, x1: x, y1: y })
    dragRef.current = { kind: 'box' }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    setMousePos({ x, y })

    const drag = dragRef.current
    if (!drag) return
    if (drag.kind === 'box') {
      setBoxSel((b) => (b ? { ...b, x1: x, y1: y } : b))
      return
    }
    if (drag.kind === 'move') {
      const dx = x - drag.startX
      const dy = y - drag.startY
      const deltaSec = dx / pxPerSec
      const deltaPitch = -Math.round(dy / PITCH_HEIGHT)
      if (deltaSec !== 0 || deltaPitch !== 0) {
        moveMidiNotes(clip.id, drag.noteIds, deltaSec, deltaPitch)
        drag.startX = x
        drag.startY = y
      }
      return
    }
    if (drag.kind === 'resize') {
      const dx = x - drag.startX
      const deltaSec = dx / pxPerSec
      const newDur = Math.max(0.02, drag.origDur + deltaSec)
      resizeMidiNotes(clip.id, [drag.noteId], newDur, 'right')
      drag.startX = x
      drag.origDur = newDur
      return
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current
    if (drag?.kind === 'box' && boxSel) {
      const xMin = Math.min(boxSel.x0, boxSel.x1)
      const xMax = Math.max(boxSel.x0, boxSel.x1)
      const yMin = Math.min(boxSel.y0, boxSel.y1)
      const yMax = Math.max(boxSel.y0, boxSel.y1)
      const inside: string[] = []
      let pMin = 127
      let pMax = 0
      for (const n of clip.notes) {
        const nx = n.startSec * pxPerSec
        const nw = n.durationSec * pxPerSec
        const ny = (MAX_PITCH - n.pitch) * PITCH_HEIGHT
        if (nx + nw < xMin || nx > xMax) continue
        if (ny + PITCH_HEIGHT < yMin || ny > yMax) continue
        inside.push(n.id)
        if (n.pitch < pMin) pMin = n.pitch
        if (n.pitch > pMax) pMax = n.pitch
      }
      if (inside.length > 0) {
        const prev = selection?.noteIds ?? []
        const prevSet = new Set(prev)
        const insideSet = new Set(inside)
        let merged: string[]
        if (e.shiftKey) {
          merged = Array.from(new Set([...prev, ...inside]))
        } else if (e.ctrlKey || e.metaKey) {
          merged = prev.filter((id) => !insideSet.has(id))
        } else {
          merged = inside
        }
        const selectedNotes = clip.notes.filter((n) => merged.includes(n.id))
        const pMin2 = selectedNotes.reduce((m, n) => Math.min(m, n.pitch), 127)
        const pMax2 = selectedNotes.reduce((m, n) => Math.max(m, n.pitch), 0)
        setSelection({ noteIds: merged, pitchMin: pMin2, pitchMax: pMax2 })
        void prevSet
      }
    }
    if (dragRef.current) {
      dragRef.current = null
      ;(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId)
    }
    setBoxSel(null)
  }

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (e.ctrlKey) {
      e.preventDefault()
      const factor = e.deltaY > 0 ? 0.9 : 1.1
      setPxPerSec((p) => Math.max(MIN_PX_PER_SEC, Math.min(MAX_PX_PER_SEC, p * factor)))
    }
  }

  // 键位栏 label
  const renderKeybar = () => {
    const items: { pitch: number; y: number }[] = []
    for (let p = MAX_PITCH; p >= MIN_PITCH; p--) {
      items.push({ pitch: p, y: (MAX_PITCH - p) * PITCH_HEIGHT })
    }
    return (
      <div className="piano-roll-keybar" style={{ width: KEYBAR_WIDTH }}>
        {items.map(({ pitch, y }) => {
          const black = isBlackKey(pitch)
          const isC = pitch % 12 === 0
          return (
            <div
              key={pitch}
              className={`piano-roll-key ${black ? 'black' : 'white'} ${isC ? 'is-c' : ''}`}
              style={{ top: y, height: PITCH_HEIGHT }}
            >
              {isC && <span className="key-label">{pitchToName(pitch)}</span>}
            </div>
          )
        })}
      </div>
    )
  }

  const rulerInfo = `${tempo} BPM · ${timeSig} · ${key.root} ${key.mode === 'major' ? '大调' : '小调'}`
  const statusInfo = (() => {
    const total = clip.notes.length
    const sel = selection?.noteIds.length ?? 0
    const mode = key.mode === 'major' ? '大调' : '小调'
    if (!mousePos) return `${total} 个音符 · 已选 ${sel} · ${key.root} ${mode}`
    const { time, pitch } = xyToTimePitch(mousePos.x, mousePos.y)
    const secPerBeat = 60 / tempo
    const beatsPerBar = parseInt(timeSig.split('/')[0] ?? '4', 10)
    const barSec = secPerBeat * beatsPerBar
    const bar = Math.floor(time / barSec) + 1
    const beat = ((time % barSec) / secPerBeat + 1).toFixed(2)
    return `${total} 个音符 · 已选 ${sel} · ${key.root} ${mode} · 小节 ${bar} 拍 ${beat} · 音高 ${pitchToName(pitch)}`
  })()

  return (
    <div className="piano-roll">
      <div className="piano-roll-toolbar" style={{ height: TOOLBAR_HEIGHT }}>
        <button
          className={`piano-roll-tool-btn ${tool === 'select' ? 'active' : ''}`}
          onClick={() => useProjectStore.getState().setPianoRollTool('select')}
          title="选择工具（V）"
        >
          选择
        </button>
        <button
          className={`piano-roll-tool-btn ${tool === 'draw' ? 'active' : ''}`}
          onClick={() => useProjectStore.getState().setPianoRollTool('draw')}
          title="绘制工具（D）"
        >
          绘制
        </button>
        <button
          className={`piano-roll-tool-btn ${tool === 'erase' ? 'active' : ''}`}
          onClick={() => useProjectStore.getState().setPianoRollTool('erase')}
          title="擦除工具（E）"
        >
          擦除
        </button>
        <span className="toolbar-sep" />
        <button
          className={`piano-roll-tool-btn ${scaleHighlight ? 'active' : ''}`}
          onClick={() => useProjectStore.getState().toggleScaleHighlight()}
          title="音阶高亮（Shift+H）"
        >
          音阶高亮
        </button>
        <span className="toolbar-sep" />
        <span className="piano-roll-tool-info">
          {tool === 'select' && '点击音符选中 · 拖动移动 · 拖右边缘改时长'}
          {tool === 'draw' && '点击空白创建音符'}
          {tool === 'erase' && '点击音符删除'}
        </span>
        {clip.notes.some(
          (n) => typeof n.confidence === 'number' && n.confidence < LOW_NOTE_CONFIDENCE,
        ) && (
          <span
            className="piano-roll-low-legend"
            title="黄色虚线音符来自音频转写，识别置信度偏低；移动或改时值后视为已核对"
          >
            <i /> 黄色 = 低置信转写
          </span>
        )}
      </div>

      <div className="piano-roll-body">
        <div className="piano-roll-ruler" style={{ marginLeft: KEYBAR_WIDTH, height: RULER_HEIGHT }}>
          {rulerInfo}
        </div>
        <div className="piano-roll-grid-wrap" ref={wrapRef} style={{ marginLeft: KEYBAR_WIDTH }}>
          <canvas
            ref={canvasRef}
            className="piano-roll-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onWheel={onWheel}
            style={{ cursor: tool === 'draw' ? 'crosshair' : tool === 'erase' ? 'not-allowed' : 'default' }}
          />
        </div>
        <div className="piano-roll-keys-overlay" style={{ width: KEYBAR_WIDTH }}>
          {renderKeybar()}
        </div>
      </div>

      <div className="piano-roll-status" style={{ height: STATUS_HEIGHT }}>
        <span className="status-text">{statusInfo}</span>
        {selection && selection.noteIds.length > 0 && (() => {
          const selected = clip.notes.filter((n) => selection.noteIds.includes(n.id))
          if (selected.length === 0) return null
          const avgVel = Math.round(
            selected.reduce((s, n) => s + n.velocity, 0) / selected.length,
          )
          const confNotes = selected.filter((n) => typeof n.confidence === 'number')
          const avgConfidence =
            confNotes.length > 0
              ? confNotes.reduce((s, n) => s + (n.confidence ?? 0), 0) / confNotes.length
              : null
          const lowSelected = confNotes.filter(
            (n) => (n.confidence ?? 1) < LOW_NOTE_CONFIDENCE,
          ).length
          return (
            <>
              {avgConfidence !== null && (
                <span
                  className={`note-confidence-info${lowSelected > 0 ? ' low' : ''}`}
                  title="音频转写置信度；手动移动或改时值后清除"
                >
                  置信度 {Math.round(avgConfidence * 100)}%
                  {lowSelected > 0 ? ` · 低置信 ${lowSelected}` : ''}
                </span>
              )}
              <span className="velocity-control">
                <span className="velocity-label">力度</span>
                <input
                  type="range"
                  min={1}
                  max={127}
                  value={avgVel}
                  onChange={(e) => {
                    const v = parseInt(e.target.value, 10)
                    useProjectStore
                      .getState()
                      .setMidiNoteVelocity(clip.id, selection.noteIds, v)
                  }}
                />
                <span className="velocity-value">{avgVel}</span>
              </span>
            </>
          )
        })()}
      </div>
    </div>
  )
}