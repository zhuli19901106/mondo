// 触屏/鼠标多指键盘面（B0）：2 个八度（C4–C6），container 级 pointer capture + 滑奏 + 位置/压力力度。

import { useEffect, useRef } from 'react'
import { velocityFromPointer } from '../../performance/inputMath'

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const WHITE_PCS = new Set([0, 2, 4, 5, 7, 9, 11])
const BLACK_PCS = new Set([1, 3, 6, 8, 10])
const START_MIDI = 60 // C4
const OCTAVES = 2
const END_MIDI = START_MIDI + OCTAVES * 12 // C6

function noteName(midi: number): string {
  const names = NOTE_NAMES
  return `${names[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`
}

function whiteMidis(): number[] {
  const out: number[] = []
  for (let m = START_MIDI; m <= END_MIDI; m++) {
    if (WHITE_PCS.has(((m % 12) + 12) % 12)) out.push(m)
  }
  return out
}

function keyElementFromTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  return target.closest('[data-key-pitch]') as HTMLElement | null
}

function keyElementAtPoint(x: number, y: number): HTMLElement | null {
  const el = document.elementFromPoint(x, y)
  if (!(el instanceof Element)) return null
  return el.closest('[data-key-pitch]') as HTMLElement | null
}

function keyElementPitch(el: HTMLElement | null): number | null {
  if (!el) return null
  const raw = el.getAttribute('data-key-pitch')
  if (!raw) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

function pointerVelocity(
  e: { clientY: number; pressure?: number; pointerType?: string },
  el: HTMLElement | null,
): number {
  if (!el) return 88
  const rect = el.getBoundingClientRect()
  const ratio = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.7
  const type = e.pointerType ?? 'mouse'
  const pressure = typeof e.pressure === 'number' ? e.pressure : 0
  const pressureEnabled =
    type === 'pen' || (type === 'touch' && pressure > 0 && pressure < 1)
  return velocityFromPointer({ positionRatio: ratio, pressure, pressureEnabled })
}

export interface KeysSurfaceProps {
  activePitches: ReadonlySet<number>
  scalePitchClasses?: ReadonlySet<number> | null
  scaleHighlight?: boolean
  onNoteOn: (
    pitch: number,
    velocity: number,
    source: 'touch',
    pointerId: string,
  ) => void
  onNoteOff: (pitch: number, source: 'touch', pointerId: string) => void
}

interface PointerState {
  pitch: number | null
}

export function KeysSurface({
  activePitches,
  scalePitchClasses,
  scaleHighlight = false,
  onNoteOn,
  onNoteOff,
}: KeysSurfaceProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const pointersRef = useRef<Map<number, PointerState>>(new Map())
  const callbacksRef = useRef({ onNoteOn, onNoteOff })
  callbacksRef.current = { onNoteOn, onNoteOff }

  const whites = whiteMidis()
  const whiteIndexByMidi = new Map<number, number>()
  whites.forEach((m, i) => whiteIndexByMidi.set(m, i))
  const whiteWidth = 100 / whites.length
  const blackWidth = whiteWidth * 0.62

  const releaseAllPointers = () => {
    const callbacks = callbacksRef.current
    for (const [pointerId, state] of pointersRef.current.entries()) {
      if (state.pitch !== null) {
        callbacks.onNoteOff(state.pitch, 'touch', String(pointerId))
      }
    }
    pointersRef.current.clear()
  }

  useEffect(() => {
    return () => {
      releaseAllPointers()
    }
  }, [])

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    const keyEl = keyElementFromTarget(e.target)
    const pitch = keyElementPitch(keyEl)
    if (pitch === null) return
    e.preventDefault()
    const container = containerRef.current
    try {
      container?.setPointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    const state: PointerState = { pitch }
    pointersRef.current.set(e.pointerId, state)
    callbacksRef.current.onNoteOn(
      pitch,
      pointerVelocity(e, keyEl),
      'touch',
      String(e.pointerId),
    )
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = pointersRef.current.get(e.pointerId)
    if (!state) return
    const keyEl = keyElementAtPoint(e.clientX, e.clientY)
    const nextPitch = keyElementPitch(keyEl)
    if (nextPitch === state.pitch) return
    e.preventDefault()
    const callbacks = callbacksRef.current
    if (state.pitch !== null) {
      callbacks.onNoteOff(state.pitch, 'touch', String(e.pointerId))
    }
    state.pitch = nextPitch
    if (nextPitch !== null) {
      callbacks.onNoteOn(
        nextPitch,
        pointerVelocity(e, keyEl),
        'touch',
        String(e.pointerId),
      )
    }
  }

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = pointersRef.current.get(e.pointerId)
    if (!state) return
    pointersRef.current.delete(e.pointerId)
    if (state.pitch !== null) {
      callbacksRef.current.onNoteOff(state.pitch, 'touch', String(e.pointerId))
    }
    try {
      containerRef.current?.releasePointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="perf-keys-wrap" data-perf-surface="keys">
      <div
        ref={containerRef}
        className="perf-keys"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onLostPointerCapture={(e) => {
          // 指针捕获被系统取消时同样释放
          if (pointersRef.current.has(e.pointerId)) finishPointer(e)
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="perf-keys-white-row">
          {whites.map((midi) => {
            const active = activePitches.has(midi)
            const pc = ((midi % 12) + 12) % 12
            const inScale = Boolean(scaleHighlight && scalePitchClasses?.has(pc))
            return (
              <div
                key={midi}
                data-key-pitch={midi}
                data-active={active ? 'true' : undefined}
                data-in-scale={inScale ? 'true' : undefined}
                className={`perf-key white${active ? ' active' : ''}${inScale ? ' in-scale' : ''}`}
                style={{ width: `${whiteWidth}%` }}
              >
                <span className="perf-key-label">
                  {pc === 0 ? noteName(midi) : ''}
                </span>
              </div>
            )
          })}
        </div>
        <div className="perf-keys-black-layer">
          {Array.from({ length: END_MIDI - START_MIDI + 1 }, (_, i) => START_MIDI + i)
            .filter((m) => BLACK_PCS.has(((m % 12) + 12) % 12))
            .map((midi) => {
              const prevWhiteIndex = whiteIndexByMidi.get(midi - 1)
              if (prevWhiteIndex === undefined) return null
              const active = activePitches.has(midi)
              const inScale = Boolean(
                scaleHighlight &&
                  scalePitchClasses?.has(((midi % 12) + 12) % 12),
              )
              const left = ((prevWhiteIndex + 1) / whites.length) * 100
              return (
                <div
                  key={midi}
                  data-key-pitch={midi}
                  data-active={active ? 'true' : undefined}
                  data-in-scale={inScale ? 'true' : undefined}
                  className={`perf-key black${active ? ' active' : ''}${inScale ? ' in-scale' : ''}`}
                  style={{
                    left: `${left}%`,
                    width: `${blackWidth}%`,
                  }}
                  title={noteName(midi)}
                />
              )
            })}
        </div>
      </div>
      <div className="perf-keys-hint">
        {OCTAVES} 个八度 · {noteName(START_MIDI)}–{noteName(END_MIDI)} · 支持多指和弦 / 滑奏 / 压力/
        位置力度；顶部可改八度与移调
      </div>
    </div>
  )
}
