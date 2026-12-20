// GM 鼓垫面（B0）：8 垫 × A/B 两 Bank，多指触发、Roll 连击、位置/压力力度。

import { useEffect, useRef, useState } from 'react'
import { PAD_BANKS, PAD_BANK_IDS, type PadBankId } from '../../performance/presets'
import { velocityFromPointer } from '../../performance/inputMath'

const PAD_COLORS = [
  '#d65d6e',
  '#e8923c',
  '#bdbd4a',
  '#5db95d',
  '#4ec0c0',
  '#5a8fd0',
  '#7a86d6',
  '#b76ec0',
]

export interface PadsSurfaceProps {
  activePitches: ReadonlySet<number>
  onNoteOn: (
    pitch: number,
    velocity: number,
    source: 'touch',
    pointerId: string,
  ) => void
  onNoteOff: (pitch: number, source: 'touch', pointerId: string) => void
  onRepeat: (pitch: number, velocity: number) => void
}

interface PadPointerState {
  pitch: number
  velocity: number
  timer: number | null
}

function padVelocity(
  e: { clientY: number; pressure?: number; pointerType?: string },
  el: HTMLElement,
): number {
  const rect = el.getBoundingClientRect()
  const ratio = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.7
  const type = e.pointerType ?? 'mouse'
  const pressure = typeof e.pressure === 'number' ? e.pressure : 0
  const pressureEnabled =
    type === 'pen' || (type === 'touch' && pressure > 0 && pressure < 1)
  return velocityFromPointer({ positionRatio: ratio, pressure, pressureEnabled })
}

export function PadsSurface({
  activePitches,
  onNoteOn,
  onNoteOff,
  onRepeat,
}: PadsSurfaceProps) {
  const [bank, setBank] = useState<PadBankId>('A')
  const [roll, setRoll] = useState(false)
  const pointersRef = useRef<Map<number, PadPointerState>>(new Map())
  const callbacksRef = useRef({ onNoteOn, onNoteOff, onRepeat })
  callbacksRef.current = { onNoteOn, onNoteOff, onRepeat }

  const clearPointer = (pointerId: number) => {
    const state = pointersRef.current.get(pointerId)
    if (!state) return
    if (state.timer !== null) window.clearInterval(state.timer)
    pointersRef.current.delete(pointerId)
    callbacksRef.current.onNoteOff(state.pitch, 'touch', String(pointerId))
  }

  const releaseAll = () => {
    for (const pointerId of Array.from(pointersRef.current.keys())) {
      clearPointer(pointerId)
    }
  }

  useEffect(() => {
    return () => {
      releaseAll()
    }
  }, [])

  const switchBank = (next: PadBankId) => {
    if (next === bank) return
    releaseAll()
    setBank(next)
  }

  const pads = PAD_BANKS[bank]

  return (
    <div className="perf-pads-wrap" data-perf-surface="pads">
      <div className="perf-pads-toolbar">
        <div className="perf-seg">
          {PAD_BANK_IDS.map((id) => (
            <button
              key={id}
              type="button"
              className={bank === id ? 'active' : ''}
              onClick={() => switchBank(id)}
              data-pad-bank={id}
            >
              Bank {id}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`score-btn ${roll ? 'active' : ''}`}
          onClick={() => setRoll((v) => !v)}
          data-pad-roll
          title="按住鼓垫时按约 110ms 间隔重复触发（Roll）"
        >
          Roll 连击
        </button>
        <span className="perf-pads-hint">多指同按 / 位置与压力力度；GM 鼓组音高不随八度/移调变化</span>
      </div>
      <div className="perf-pads-grid">
        {pads.map((pad, i) => {
          const active = activePitches.has(pad.pitch)
          const color = PAD_COLORS[i % PAD_COLORS.length]!
          return (
            <button
              key={`${bank}-${pad.pitch}`}
              type="button"
              className={`perf-pad${active ? ' active' : ''}`}
              data-pad-pitch={pad.pitch}
              data-pad-bank-id={bank}
              style={{ ['--pad-color' as string]: color }}
              onPointerDown={(e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return
                e.preventDefault()
                try {
                  e.currentTarget.setPointerCapture(e.pointerId)
                } catch {
                  /* ignore */
                }
                const velocity = padVelocity(e, e.currentTarget)
                callbacksRef.current.onNoteOn(
                  pad.pitch,
                  velocity,
                  'touch',
                  String(e.pointerId),
                )
                let timer: number | null = null
                if (roll) {
                  timer = window.setInterval(() => {
                    callbacksRef.current.onRepeat(pad.pitch, velocity)
                  }, 110)
                }
                pointersRef.current.set(e.pointerId, {
                  pitch: pad.pitch,
                  velocity,
                  timer,
                })
              }}
              onPointerUp={(e) => clearPointer(e.pointerId)}
              onPointerCancel={(e) => clearPointer(e.pointerId)}
              onLostPointerCapture={(e) => {
                if (pointersRef.current.has(e.pointerId)) clearPointer(e.pointerId)
              }}
              onContextMenu={(e) => e.preventDefault()}
            >
              <span className="perf-pad-label">{pad.label}</span>
              <span className="perf-pad-short">{pad.short}</span>
              <span className="perf-pad-pitch">{pad.pitch}</span>
            </button>
          )
        })}
      </div>
      <div className="perf-keys-hint">
        Bank {bank} · {pads.length} 垫 · Roll {roll ? '开（按住连击）' : '关'} · {PAD_BANKS[bank].length} 个 GM 鼓音色
      </div>
    </div>
  )
}
