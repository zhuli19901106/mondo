import { useEffect, useRef } from 'react'
import type { AudioClip } from '../../audio/Clip'
import { drawMonoWaveform } from './drawWaveform'

interface Props {
  clip: AudioClip
  viewport: { startLocal: number; endLocal: number } | null
  selection: { clipId: string; startLocal: number; endLocal: number } | null
  playheadLocal: number
  onViewportChange: (start: number, end: number) => void
}

// 缩略图：整条 clip 的低分辨率波形 + 视区框 + 选区 + 播放头
export function MiniMap({ clip, viewport, selection, playheadLocal, onViewportChange }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<null | 'pan' | 'resize-l' | 'resize-r' | 'zoom-rect'>(null)
  const dragStartRef = useRef<{ x: number; startLocal: number; endLocal: number } | null>(null)
  const pendingRectRef = useRef<{ startLocal: number; endLocal: number } | null>(null)

  // 重绘波形 + 视区框
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !clip.buffer) return
    const wrap = wrapRef.current
    if (!wrap) return
    const dpr = window.devicePixelRatio || 1
    const cssWidth = wrap.clientWidth
    const cssHeight = 64
    canvas.width = cssWidth * dpr
    canvas.height = cssHeight * dpr
    canvas.style.width = `${cssWidth}px`
    canvas.style.height = `${cssHeight}px`
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssWidth, cssHeight)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)'
    ctx.fillRect(0, 0, cssWidth, cssHeight)
    const channel = clip.buffer.getChannelData(0)
    drawMonoWaveform({
      ctx,
      channelData: channel,
      startSample: 0,
      endSample: channel.length,
      width: cssWidth,
      height: cssHeight,
      color: 'rgba(110, 161, 224, 0.7)',
    })

    // 视区框
    const vp = viewport ?? { startLocal: 0, endLocal: clip.duration }
    const vpX = (vp.startLocal / clip.duration) * cssWidth
    const vpW = ((vp.endLocal - vp.startLocal) / clip.duration) * cssWidth
    ctx.fillStyle = 'rgba(255, 214, 78, 0.10)'
    ctx.fillRect(vpX, 0, vpW, cssHeight)
    ctx.strokeStyle = 'rgba(255, 214, 78, 0.7)'
    ctx.setLineDash([3, 3])
    ctx.strokeRect(vpX + 0.5, 0.5, vpW - 1, cssHeight - 1)
    ctx.setLineDash([])

    // 选区
    if (selection && selection.clipId === clip.id) {
      const sx = (selection.startLocal / clip.duration) * cssWidth
      const sw = ((selection.endLocal - selection.startLocal) / clip.duration) * cssWidth
      ctx.fillStyle = 'rgba(90, 143, 208, 0.35)'
      ctx.fillRect(sx, 0, sw, cssHeight)
    }

    // 播放头
    const px = (playheadLocal / clip.duration) * cssWidth
    ctx.fillStyle = '#ff5e5e'
    ctx.fillRect(px, 0, 1, cssHeight)

    // 拖拽中的 zoom-rect 预览
    if (pendingRectRef.current) {
      const pr = pendingRectRef.current
      const a = (pr.startLocal / clip.duration) * cssWidth
      const b = (pr.endLocal / clip.duration) * cssWidth
      ctx.fillStyle = 'rgba(110, 161, 224, 0.18)'
      ctx.fillRect(Math.min(a, b), 0, Math.abs(b - a), cssHeight)
    }
  }, [clip, viewport, selection, playheadLocal])

  // 把 clientX 换算成 local time
  const xToLocal = (clientX: number): number => {
    const wrap = wrapRef.current
    if (!wrap) return 0
    const rect = wrap.getBoundingClientRect()
    const x = clientX - rect.left
    return Math.max(0, Math.min(clip.duration, (x / rect.width) * clip.duration))
  }

  // 决定初始拖拽模式
  const pickMode = (clientX: number): 'pan' | 'resize-l' | 'resize-r' | null => {
    const wrap = wrapRef.current
    if (!wrap) return null
    const rect = wrap.getBoundingClientRect()
    const vp = viewport ?? { startLocal: 0, endLocal: clip.duration }
    const x = clientX - rect.left
    const leftX = (vp.startLocal / clip.duration) * rect.width
    const rightX = (vp.endLocal / clip.duration) * rect.width
    if (Math.abs(x - leftX) < 4) return 'resize-l'
    if (Math.abs(x - rightX) < 4) return 'resize-r'
    if (x > leftX && x < rightX) return 'pan'
    return null
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!clip.buffer) return
    const mode = pickMode(e.clientX)
    if (!mode) return
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    const vp = viewport ?? { startLocal: 0, endLocal: clip.duration }
    dragRef.current = mode
    dragStartRef.current = { x: e.clientX, startLocal: vp.startLocal, endLocal: vp.endLocal }
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const wrap = wrapRef.current
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    const mode = dragRef.current
    if (!mode) {
      // hover 状态：边缘变 cursor
      const m = pickMode(e.clientX)
      wrap.style.cursor = m === 'resize-l' || m === 'resize-r' ? 'ew-resize' : 'default'
      return
    }
    const ds = dragStartRef.current
    if (!ds) return
    const dx = e.clientX - ds.x
    const dLocal = (dx / rect.width) * clip.duration
    if (mode === 'pan') {
      const width = ds.endLocal - ds.startLocal
      let s = ds.startLocal + dLocal
      s = Math.max(0, Math.min(clip.duration - width, s))
      onViewportChange(s, s + width)
    } else if (mode === 'resize-l') {
      const s = Math.max(0, Math.min(ds.endLocal - 0.05, ds.startLocal + dLocal))
      onViewportChange(s, ds.endLocal)
    } else if (mode === 'resize-r') {
      const e2 = Math.max(ds.startLocal + 0.05, Math.min(clip.duration, ds.endLocal + dLocal))
      onViewportChange(ds.startLocal, e2)
    }
  }

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) {
      try { (e.target as HTMLElement).releasePointerCapture(e.pointerId) } catch { /* 指针捕获可能已释放，清理时忽略 */ }
      dragRef.current = null
      dragStartRef.current = null
      pendingRectRef.current = null
    }
  }

  // 单击空白区域 -> 把视区对准点击点
  const onClickEmpty = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragRef.current) return
    const wrap = wrapRef.current
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    const x = e.clientX - rect.left
    const vp = viewport ?? { startLocal: 0, endLocal: clip.duration }
    const leftX = (vp.startLocal / clip.duration) * rect.width
    const rightX = (vp.endLocal / clip.duration) * rect.width
    if (x > leftX && x < rightX) return
    const local = xToLocal(e.clientX)
    const w = vp.endLocal - vp.startLocal
    let s = local - w / 2
    s = Math.max(0, Math.min(clip.duration - w, s))
    onViewportChange(s, s + w)
  }

  return (
    <div
      ref={wrapRef}
      className="minimap"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onClick={onClickEmpty}
    >
      <canvas ref={canvasRef} />
    </div>
  )
}
