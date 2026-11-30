import { useEffect, useRef, useState } from 'react'
import { Knob } from './Knob'

interface Props {
  label: string
  value: number
  min: number
  max: number
  step?: number
  defaultValue: number
  format: (v: number) => string
  onChange: (v: number) => void
  disabled?: boolean
  size?: number
}

const POP_W = 128
const POP_H = 190

/** 小旋钮 + 点击向上展开的刻度菜单。 */
export function ValueKnob({
  label,
  value,
  min,
  max,
  step = 0.01,
  defaultValue,
  format,
  onChange,
  disabled,
  size = 24,
}: Props) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const mid = min + (max - min) / 2

  const openPopover = () => {
    const el = rootRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    let left = rect.left + rect.width / 2 - POP_W / 2
    left = Math.max(8, Math.min(window.innerWidth - POP_W - 8, left))
    let top = rect.top - POP_H - 6
    if (top < 8) top = rect.bottom + 6
    setPos({ left, top })
    setOpen(true)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (rootRef.current?.contains(t) || popRef.current?.contains(t)) return
      setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])

  return (
    <div className="value-knob" ref={rootRef}>
      <Knob
        value={value}
        min={min}
        max={max}
        step={step}
        defaultValue={defaultValue}
        format={format}
        onChange={onChange}
        onClick={() => (open ? setOpen(false) : openPopover())}
        label={label}
        size={size}
        disabled={disabled}
      />
      {open && !disabled && pos && (
        <div
          ref={popRef}
          className="value-knob-popover"
          style={{ position: 'fixed', left: pos.left, top: pos.top }}
          onMouseLeave={() => setOpen(false)}
        >
          <div className="value-knob-title">{label}</div>
          <div className="value-knob-scale">
            <span className="scale-max">{format(max)}</span>
            <input
              className="value-knob-slider"
              type="range"
              min={min}
              max={max}
              step={step}
              value={value}
              onChange={(e) => onChange(Number(e.target.value))}
            />
            <span className="scale-mid">{format(mid)}</span>
            <span className="scale-min">{format(min)}</span>
          </div>
          <div className="value-knob-current">{format(value)}</div>
          <button className="value-knob-reset" onClick={() => onChange(defaultValue)}>
            重置
          </button>
        </div>
      )}
    </div>
  )
}
