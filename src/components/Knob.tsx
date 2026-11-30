// L7 通用 Knob 旋钮组件
// - 垂直拖动改变 value
// - 双击重置 defaultValue
// - 显示当前数值（保留 2 位小数）

import { useEffect, useRef, useState } from 'react'

interface KnobProps {
  value: number
  min?: number
  max?: number
  step?: number
  defaultValue?: number
  label?: string
  format?: (v: number) => string
  onChange: (v: number) => void
  onClick?: () => void
  disabled?: boolean
  size?: number
}

export function Knob({
  value,
  min = 0,
  max = 1,
  step = 0.01,
  defaultValue,
  label,
  format,
  onChange,
  onClick,
  disabled = false,
  size = 38,
}: KnobProps) {
  const [dragging, setDragging] = useState(false)
  const dragStart = useRef<{ y: number; v: number } | null>(null)
  const moved = useRef(false)
  const display = format ? format(value) : value.toFixed(2)

  const startDrag = (e: React.MouseEvent) => {
    if (disabled) return
    e.preventDefault()
    dragStart.current = { y: e.clientY, v: value }
    moved.current = false
    setDragging(true)
  }

  useEffect(() => {
    if (!dragging) return
    const onMove = (e: MouseEvent) => {
      if (!dragStart.current) return
      const dy = dragStart.current.y - e.clientY
      if (Math.abs(dy) > 3) moved.current = true
      const range = max - min
      // 拖 100px 走完整个 range
      const next = dragStart.current.v + (dy / 100) * range
      const clamped = Math.max(min, Math.min(max, next))
      const stepped = Math.round(clamped / step) * step
      onChange(Number(stepped.toFixed(6)))
    }
    const onUp = () => {
      setDragging(false)
      if (!moved.current) onClick?.()
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [dragging, min, max, step, onChange, onClick])

  // 角度映射：value 在 [min, max] 映射到 [-135deg, +135deg]
  const t = (value - min) / (max - min)
  const angle = -135 + t * 270

  return (
    <div className={`knob-wrap ${disabled ? 'disabled' : ''}`}>
      {label && <div className="knob-label">{label}</div>}
      <div
        className="knob"
        style={{ width: size, height: size }}
        onMouseDown={startDrag}
        onDoubleClick={() => defaultValue !== undefined && onChange(defaultValue)}
        title={`${display} (drag up/down)`}
      >
        <div className="knob-bg" />
        <div className="knob-indicator" style={{ transform: `rotate(${angle}deg)` }} />
      </div>
      <div className="knob-value">{display}</div>
    </div>
  )
}