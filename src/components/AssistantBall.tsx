import { useEffect, useRef, useState } from 'react'
import { useAssistantStore } from '../state/assistantStore'

interface BallPos {
  x: number
  y: number
}

function readPos(): BallPos | null {
  try {
    const raw = localStorage.getItem('mondo:assistant-ball-pos')
    if (!raw) return null
    const v = JSON.parse(raw) as BallPos
    if (typeof v.x === 'number' && typeof v.y === 'number') return v
  } catch {
    // ignore
  }
  return null
}

const BALL_SIZE = 52
const BALL_GAP = 12

function statusBarHeight(): number {
  const bar = document.querySelector<HTMLElement>('.status-bar')
  return bar ? bar.getBoundingClientRect().height : 52
}

/** 小球保持在窗口内，并避开底部状态栏。 */
function clampBallPos(pos: BallPos): BallPos {
  return {
    x: Math.max(0, Math.min(window.innerWidth - BALL_SIZE - 4, pos.x)),
    y: Math.max(
      0,
      Math.min(window.innerHeight - BALL_SIZE - statusBarHeight() - BALL_GAP, pos.y),
    ),
  }
}

function savePos(pos: BallPos): void {
  try {
    localStorage.setItem('mondo:assistant-ball-pos', JSON.stringify(pos))
  } catch {
    // ignore
  }
}

export function AssistantBall() {
  const open = useAssistantStore((s) => s.open)
  const setOpen = useAssistantStore((s) => s.setOpen)
  const [pos, setPos] = useState<BallPos | null>(() => readPos())
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)
  const movedRef = useRef(false)

  useEffect(() => {
    const onResize = () => {
      setPos((p) => {
        if (!p) return p
        const next = clampBallPos(p)
        savePos(next)
        return next
      })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    const bar = document.querySelector<HTMLElement>('.status-bar')
    if (!bar || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      setPos((p) => {
        if (!p) return p
        const next = clampBallPos(p)
        if (next.x === p.x && next.y === p.y) return p
        savePos(next)
        return next
      })
    })
    ro.observe(bar)
    return () => ro.disconnect()
  }, [])

  const beginDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: rect.left,
      origY: rect.top,
    }
    movedRef.current = false
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const moveDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current
    if (!d) return
    const dx = e.clientX - d.startX
    const dy = e.clientY - d.startY
    if (Math.abs(dx) + Math.abs(dy) > 4) movedRef.current = true
    if (!movedRef.current) return
    const next = clampBallPos({
      x: d.origX + dx,
      y: d.origY + dy,
    })
    setPos(next)
  }

  const endDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current) return
    dragRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // ignore
    }
    setPos((p) => {
      if (!p) return p
      savePos(p)
      return p
    })
  }

  return (
    <button
      className={`assistant-ball ${open ? 'open' : ''}`}
      style={
        pos
          ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' }
          : undefined
      }
      title={open ? '收起 AI 助手（可拖动）' : '打开 AI 助手（可拖动）'}
      onPointerDown={beginDrag}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onClick={() => {
        if (movedRef.current) {
          movedRef.current = false
          return
        }
        setOpen(!open)
      }}
    >
      <span className="assistant-ball-ring" />
      <span className="assistant-ball-core">✦</span>
    </button>
  )
}
