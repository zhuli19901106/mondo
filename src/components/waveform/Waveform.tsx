import { useEffect, useRef, useState } from 'react'
import type { AudioClip } from '../../audio/Clip'
import { drawMonoWaveform, drawDbGrid } from './drawWaveform'

interface Props {
  clip: AudioClip
  viewport: { startLocal: number; endLocal: number }
  selection: { clipId: string; startLocal: number; endLocal: number } | null
  playheadLocal: number
  tool: 'select' | 'razor' | 'zoom'
  onSeek: (localTime: number) => void
  onSetSelection: (start: number, end: number) => void
  onClearSelection: () => void
  onSplitAt: (localTime: number) => void
  onSetViewport: (start: number, end: number) => void
}

// 主波形：立体声分两个水平带；dB 刻度；选区 / 播放头叠加；
// 按 tool 区分指针行为。
export function Waveform(p: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dragRef = useRef<null | 'select' | 'zoom-rect' | 'razor'>(null)
  const dragStartRef = useRef<{ x: number; local: number } | null>(null)
  const [pendingSelection, setPendingSelection] = useState<{ start: number; end: number } | null>(null)
  const [pendingZoom, setPendingZoom] = useState<{ start: number; end: number } | null>(null)

  // 把 clientX 换算成 local time
  const xToLocal = (clientX: number): number => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return 0
    const x = clientX - rect.left
    const w = rect.width
    const dur = p.viewport.endLocal - p.viewport.startLocal
    return Math.max(0, Math.min(p.clip.duration, p.viewport.startLocal + (x / w) * dur))
  }

  // 绘制
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !p.clip.buffer) return
    const wrap = wrapRef.current
    if (!wrap) return
    const dpr = window.devicePixelRatio || 1
    const cssWidth = wrap.clientWidth
    const cssHeight = wrap.clientHeight
    canvas.width = cssWidth * dpr
    canvas.height = cssHeight * dpr
    canvas.style.width = `${cssWidth}px`
    canvas.style.height = `${cssHeight}px`
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssWidth, cssHeight)

    const numChannels = p.clip.buffer.numberOfChannels
    const sr = p.clip.buffer.sampleRate
    const startSample = Math.floor(p.viewport.startLocal * sr)
    const endSample = Math.floor(p.viewport.endLocal * sr)

    if (numChannels === 1) {
      const channel = p.clip.buffer.getChannelData(0)
      drawMonoWaveform({
        ctx,
        channelData: channel,
        startSample,
        endSample,
        width: cssWidth,
        height: cssHeight,
        color: '#5a8fd0',
      })
      drawDbGrid(ctx, cssWidth, cssHeight, { amplitude: 0.9 })
    } else {
      const bandH = cssHeight / 2
      const left = p.clip.buffer.getChannelData(0)
      const right = p.clip.buffer.getChannelData(1)
      drawMonoWaveform({
        ctx,
        channelData: left,
        startSample,
        endSample,
        width: cssWidth,
        height: bandH,
        color: '#5a8fd0',
        midline: bandH / 2,
      })
      drawMonoWaveform({
        ctx,
        channelData: right,
        startSample,
        endSample,
        width: cssWidth,
        height: bandH,
        color: '#e8923c',
        midline: bandH / 2,
        bg: 'rgba(255,255,255,0.02)',
      })
      ctx.strokeStyle = 'rgba(255,255,255,0.1)'
      ctx.beginPath()
      ctx.moveTo(0, bandH)
      ctx.lineTo(cssWidth, bandH)
      ctx.stroke()
      drawDbGrid(ctx, cssWidth, bandH, { midline: bandH / 2, amplitude: 0.9 })
    }

    // 选区填充
    if (p.selection && p.selection.clipId === p.clip.id) {
      const s = Math.max(p.viewport.startLocal, p.selection.startLocal)
      const e = Math.min(p.viewport.endLocal, p.selection.endLocal)
      const dur = p.viewport.endLocal - p.viewport.startLocal
      const sx = ((s - p.viewport.startLocal) / dur) * cssWidth
      const sw = ((e - s) / dur) * cssWidth
      ctx.fillStyle = 'rgba(90, 143, 208, 0.28)'
      ctx.fillRect(sx, 0, sw, cssHeight)
    }

    // 拖拽中的 select 预览
    if (pendingSelection) {
      const s = Math.max(p.viewport.startLocal, pendingSelection.start)
      const e = Math.min(p.viewport.endLocal, pendingSelection.end)
      const dur = p.viewport.endLocal - p.viewport.startLocal
      const sx = ((s - p.viewport.startLocal) / dur) * cssWidth
      const sw = ((e - s) / dur) * cssWidth
      ctx.fillStyle = 'rgba(90, 143, 208, 0.18)'
      ctx.fillRect(sx, 0, sw, cssHeight)
    }

    // 拖拽中的 zoom-rect
    if (pendingZoom) {
      const dur = p.viewport.endLocal - p.viewport.startLocal
      const a = ((pendingZoom.start - p.viewport.startLocal) / dur) * cssWidth
      const b = ((pendingZoom.end - p.viewport.startLocal) / dur) * cssWidth
      ctx.strokeStyle = 'rgba(255, 214, 78, 0.7)'
      ctx.fillStyle = 'rgba(255, 214, 78, 0.10)'
      ctx.fillRect(Math.min(a, b), 0, Math.abs(b - a), cssHeight)
      ctx.strokeRect(Math.min(a, b) + 0.5, 0.5, Math.abs(b - a) - 1, cssHeight - 1)
    }

    // 播放头
    const phClamped = Math.max(p.viewport.startLocal, Math.min(p.viewport.endLocal, p.playheadLocal))
    const phX = ((phClamped - p.viewport.startLocal) / (p.viewport.endLocal - p.viewport.startLocal)) * cssWidth
    ctx.fillStyle = '#ff5e5e'
    ctx.fillRect(phX, 0, 1, cssHeight)
  }, [p.clip, p.viewport, p.selection, p.playheadLocal, pendingSelection, pendingZoom])

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!p.clip.buffer) return
    const local = xToLocal(e.clientX)
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    dragStartRef.current = { x: e.clientX, local }
    if (p.tool === 'select') {
      dragRef.current = 'select'
    } else if (p.tool === 'razor') {
      dragRef.current = 'razor'
      p.onSplitAt(local)
    } else if (p.tool === 'zoom') {
      dragRef.current = 'zoom-rect'
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const local = xToLocal(e.clientX)
    const ds = dragStartRef.current
    if (!ds) return
    if (dragRef.current === 'select') {
      const a = Math.min(ds.local, local)
      const b = Math.max(ds.local, local)
      setPendingSelection({ start: a, end: b })
    } else if (dragRef.current === 'zoom-rect') {
      const a = Math.min(ds.local, local)
      const b = Math.max(ds.local, local)
      setPendingZoom({ start: a, end: b })
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      try { (e.target as HTMLElement).releasePointerCapture(e.pointerId) } catch { /* */ }
      const local = xToLocal(e.clientX)
      const ds = dragStartRef.current
      if (dragRef.current === 'select' && ds) {
        const a = Math.min(ds.local, local)
        const b = Math.max(ds.local, local)
        if (b - a < 0.005) {
          p.onClearSelection()
        } else {
          p.onSetSelection(a, b)
        }
      } else if (dragRef.current === 'zoom-rect' && ds) {
        const a = Math.min(ds.local, local)
        const b = Math.max(ds.local, local)
        if (b - a > 0.05) {
          p.onSetViewport(a, b)
        } else {
          const cur = p.viewport.endLocal - p.viewport.startLocal
          const half = cur / 4
          let s = local - half
          s = Math.max(0, Math.min(p.clip.duration - 2 * half, s))
          p.onSetViewport(s, s + 2 * half)
        }
      }
      dragRef.current = null
      dragStartRef.current = null
      setPendingSelection(null)
      setPendingZoom(null)
    } else {
      const local = xToLocal(e.clientX)
      p.onSeek(local)
    }
  }

  return (
    <div
      ref={wrapRef}
      className={`waveform tool-${p.tool}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      <canvas ref={canvasRef} />
    </div>
  )
}
