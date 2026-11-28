import { useEffect, useRef, useState } from 'react'
import type { AudioClip } from '../../audio/Clip'
import { drawMonoWaveform, drawDbGrid } from './drawWaveform'

interface Props {
  clip: AudioClip
  viewport: { startLocal: number; endLocal: number }
  selection: { clipId: string; startLocal: number; endLocal: number } | null
  playheadLocal: number
  onSeek: (localTime: number) => void
  onSetSelection: (start: number, end: number) => void
  onClearSelection: () => void
  onSetViewport: (start: number, end: number) => void
}

type DragMode = 'select' | 'resize-start' | 'resize-end'

// 主波形：点击定位；拖动框选；选区两端可拖动改边界。
// 不再依赖“选择 / 剃刀 / 缩放”工具模式。
export function Waveform(p: Props) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const dragRef = useRef<DragMode | null>(null)
  const dragStartRef = useRef<{ x: number; local: number } | null>(null)
  const [pendingSelection, setPendingSelection] = useState<{ start: number; end: number } | null>(null)
  const [cursor, setCursor] = useState('text')

  const xToLocal = (clientX: number): number => {
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return 0
    const x = clientX - rect.left
    const w = rect.width
    const dur = p.viewport.endLocal - p.viewport.startLocal
    return Math.max(0, Math.min(p.clip.duration, p.viewport.startLocal + (x / w) * dur))
  }

  const localToX = (local: number): number => {
    const dur = p.viewport.endLocal - p.viewport.startLocal
    return ((local - p.viewport.startLocal) / dur) * (wrapRef.current?.clientWidth ?? 0)
  }

  const edgeAt = (clientX: number): 'start' | 'end' | null => {
    if (!p.selection || p.selection.clipId !== p.clip.id) return null
    const rect = wrapRef.current?.getBoundingClientRect()
    if (!rect) return null
    const x = clientX - rect.left
    const sx = localToX(p.selection.startLocal)
    const ex = localToX(p.selection.endLocal)
    if (Math.abs(x - sx) <= 7) return 'start'
    if (Math.abs(x - ex) <= 7) return 'end'
    return null
  }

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

    const drawRange = (start: number, end: number, alpha: number) => {
      const dur = p.viewport.endLocal - p.viewport.startLocal
      const s = Math.max(p.viewport.startLocal, start)
      const e = Math.min(p.viewport.endLocal, end)
      const sx = ((s - p.viewport.startLocal) / dur) * cssWidth
      const sw = Math.max(0, ((e - s) / dur) * cssWidth)
      ctx.fillStyle = `rgba(90, 143, 208, ${alpha})`
      ctx.fillRect(sx, 0, sw, cssHeight)
      return { sx, sw }
    }

    if (p.selection && p.selection.clipId === p.clip.id) {
      const { sx, sw } = drawRange(p.selection.startLocal, p.selection.endLocal, 0.28)
      // 选区边界把手
      ctx.fillStyle = 'rgba(160, 205, 255, 0.95)'
      ctx.fillRect(sx - 0.5, 0, 1, cssHeight)
      ctx.fillRect(sx + sw - 0.5, 0, 1, cssHeight)
      ctx.fillRect(sx - 3, 0, 6, 4)
      ctx.fillRect(sx + sw - 3, 0, 6, 4)
      ctx.fillRect(sx - 3, cssHeight - 4, 6, 4)
      ctx.fillRect(sx + sw - 3, cssHeight - 4, 6, 4)
    }

    if (pendingSelection) {
      drawRange(pendingSelection.start, pendingSelection.end, 0.16)
    }

    const phClamped = Math.max(p.viewport.startLocal, Math.min(p.viewport.endLocal, p.playheadLocal))
    const phX = ((phClamped - p.viewport.startLocal) / (p.viewport.endLocal - p.viewport.startLocal)) * cssWidth
    ctx.fillStyle = '#ff5e5e'
    ctx.fillRect(phX, 0, 1, cssHeight)
    ctx.beginPath()
    ctx.moveTo(phX - 4, 0)
    ctx.lineTo(phX + 4, 0)
    ctx.lineTo(phX, 6)
    ctx.closePath()
    ctx.fill()
  }, [p.clip, p.viewport, p.selection, p.playheadLocal, pendingSelection])

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!p.clip.buffer) return
    const local = xToLocal(e.clientX)
    const edge = edgeAt(e.clientX)
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    dragStartRef.current = { x: e.clientX, local }
    if (edge === 'start') {
      dragRef.current = 'resize-start'
    } else if (edge === 'end') {
      dragRef.current = 'resize-end'
    } else {
      dragRef.current = 'select'
      setPendingSelection({ start: local, end: local })
      p.onSeek(local)
    }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const local = xToLocal(e.clientX)
    const ds = dragStartRef.current
    if (!dragRef.current) {
      setCursor(edgeAt(e.clientX) ? 'col-resize' : 'text')
      return
    }
    if (!ds) return
    if (dragRef.current === 'select') {
      setPendingSelection({ start: Math.min(ds.local, local), end: Math.max(ds.local, local) })
    } else if (dragRef.current === 'resize-start' && p.selection) {
      p.onSetSelection(Math.min(local, p.selection.endLocal), p.selection.endLocal)
    } else if (dragRef.current === 'resize-end' && p.selection) {
      p.onSetSelection(p.selection.startLocal, Math.max(local, p.selection.startLocal))
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      try {
        ;(e.target as HTMLElement).releasePointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
      const local = xToLocal(e.clientX)
      const ds = dragStartRef.current
      if (dragRef.current === 'select' && ds) {
        const a = Math.min(ds.local, local)
        const b = Math.max(ds.local, local)
        if (b - a < 0.005) p.onClearSelection()
        else p.onSetSelection(a, b)
      }
      dragRef.current = null
      dragStartRef.current = null
      setPendingSelection(null)
    }
  }

  return (
    <div
      ref={wrapRef}
      className="waveform"
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerLeave={() => setCursor('text')}
    >
      <canvas ref={canvasRef} />
    </div>
  )
}
