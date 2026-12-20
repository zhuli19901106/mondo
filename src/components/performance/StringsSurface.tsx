// 弦乐演奏面（B3）：吉他 6 弦 / 贝斯 4 弦简化指板布局。
// 支持多指按弦、pointer capture、横向滑动滑音（切换音高时 noteOff 旧音 + noteOn 新音）、
// 位置/压力力度、闷音模式（简化短音 one-shot）与音阶高亮。不做物理建模。

import { Fragment, useEffect, useRef, useState } from 'react'
import { noteName } from '../../audio/theory'
import { velocityFromPointer } from '../../performance/inputMath'
import type { StringsLayout } from '../../performance/presets'

const FRET_COUNT = 12
const FRETS = Array.from({ length: FRET_COUNT + 1 }, (_, i) => i)

interface StringDef {
  name: string
  open: number
}

const STRING_LAYOUTS: Record<
  StringsLayout,
  { label: string; shortLabel: string; strings: StringDef[] }
> = {
  guitar: {
    label: '吉他 6 弦',
    shortLabel: '吉他',
    strings: [
      { name: 'E2', open: 40 },
      { name: 'A2', open: 45 },
      { name: 'D3', open: 50 },
      { name: 'G3', open: 55 },
      { name: 'B3', open: 59 },
      { name: 'E4', open: 64 },
    ],
  },
  bass: {
    label: '贝斯 4 弦',
    shortLabel: '贝斯',
    strings: [
      { name: 'E1', open: 28 },
      { name: 'A1', open: 33 },
      { name: 'D2', open: 38 },
      { name: 'G2', open: 43 },
    ],
  },
}

function pitchFromElement(el: HTMLElement | null): number | null {
  if (!el) return null
  const raw = el.getAttribute('data-string-pitch')
  if (!raw) return null
  const n = Number(raw)
  return Number.isFinite(n) ? n : null
}

function cellFromTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null
  return target.closest('[data-string-pitch]') as HTMLElement | null
}

function cellAtPoint(x: number, y: number): HTMLElement | null {
  const el = document.elementFromPoint(x, y)
  if (!(el instanceof Element)) return null
  return el.closest('[data-string-pitch]') as HTMLElement | null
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

export interface StringsSurfaceProps {
  layout: StringsLayout
  onLayoutChange: (layout: StringsLayout) => void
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
  onMuteNote: (pitch: number, velocity: number) => void
}

interface PointerState {
  pitch: number | null
  muted: boolean
}

export function StringsSurface({
  layout,
  onLayoutChange,
  activePitches,
  scalePitchClasses,
  scaleHighlight = false,
  onNoteOn,
  onNoteOff,
  onMuteNote,
}: StringsSurfaceProps) {
  const boardRef = useRef<HTMLDivElement>(null)
  const pointersRef = useRef<Map<number, PointerState>>(new Map())
  const callbacksRef = useRef({ onNoteOn, onNoteOff, onMuteNote })
  callbacksRef.current = { onNoteOn, onNoteOff, onMuteNote }
  const [mutedMode, setMutedMode] = useState(false)
  const [mutedPitch, setMutedPitch] = useState<number | null>(null)
  const mutedTimerRef = useRef<number | null>(null)
  const layoutDef = STRING_LAYOUTS[layout]

  const releaseAllPointers = () => {
    const callbacks = callbacksRef.current
    for (const [pointerId, state] of Array.from(pointersRef.current.entries())) {
      if (state.pitch !== null && !state.muted) {
        callbacks.onNoteOff(state.pitch, 'touch', String(pointerId))
      }
    }
    pointersRef.current.clear()
  }

  useEffect(() => {
    return () => {
      releaseAllPointers()
      if (mutedTimerRef.current !== null) {
        window.clearTimeout(mutedTimerRef.current)
        mutedTimerRef.current = null
      }
    }
  }, [])

  const flashMuted = (pitch: number) => {
    setMutedPitch(pitch)
    if (mutedTimerRef.current !== null) window.clearTimeout(mutedTimerRef.current)
    mutedTimerRef.current = window.setTimeout(() => {
      mutedTimerRef.current = null
      setMutedPitch((current) => (current === pitch ? null : current))
    }, 130)
  }

  const triggerMuted = (pitch: number, velocity: number) => {
    const mutedVelocity = Math.max(1, Math.round(velocity * 0.55))
    callbacksRef.current.onMuteNote(pitch, mutedVelocity)
    flashMuted(pitch)
  }

  const switchLayout = (next: StringsLayout) => {
    if (next === layout) return
    releaseAllPointers()
    onLayoutChange(next)
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    const cell = cellFromTarget(e.target)
    const pitch = pitchFromElement(cell)
    if (pitch === null) return
    e.preventDefault()
    try {
      boardRef.current?.setPointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    if (mutedMode) {
      pointersRef.current.set(e.pointerId, { pitch, muted: true })
      triggerMuted(pitch, pointerVelocity(e, cell))
      return
    }
    pointersRef.current.set(e.pointerId, { pitch, muted: false })
    callbacksRef.current.onNoteOn(
      pitch,
      pointerVelocity(e, cell),
      'touch',
      String(e.pointerId),
    )
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = pointersRef.current.get(e.pointerId)
    if (!state || state.muted) return
    const cell = cellAtPoint(e.clientX, e.clientY)
    const nextPitch = pitchFromElement(cell)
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
        pointerVelocity(e, cell),
        'touch',
        String(e.pointerId),
      )
    }
  }

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = pointersRef.current.get(e.pointerId)
    if (!state) return
    pointersRef.current.delete(e.pointerId)
    if (!state.muted && state.pitch !== null) {
      callbacksRef.current.onNoteOff(state.pitch, 'touch', String(e.pointerId))
    }
    try {
      boardRef.current?.releasePointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="perf-strings-wrap" data-perf-surface="strings" data-strings-layout={layout}>
      <div className="perf-strings-toolbar">
        <div className="perf-seg" role="group" aria-label="弦乐布局">
          {(['guitar', 'bass'] as StringsLayout[]).map((id) => (
            <button
              key={id}
              type="button"
              className={layout === id ? 'active' : ''}
              onClick={() => switchLayout(id)}
              data-strings-layout-btn={id}
              title={STRING_LAYOUTS[id].label}
            >
              {STRING_LAYOUTS[id].label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`score-btn ${mutedMode ? 'active' : ''}`}
          onClick={() => setMutedMode((v) => !v)}
          title="闷音模式（简化）：轻按产生短促闷音，不持续保持"
          data-strings-muted
        >
          闷音（简化）
        </button>
        <span className="perf-strings-hint">
          按住弦/品发声，横向滑动滑音；支持多指与位置/压力力度；弦乐预设可切换布局
        </span>
      </div>

      <div
        ref={boardRef}
        className="perf-strings-board"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishPointer}
        onPointerCancel={finishPointer}
        onLostPointerCapture={(e) => {
          if (pointersRef.current.has(e.pointerId)) finishPointer(e)
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          className="perf-strings-grid"
          style={{
            gridTemplateColumns: `64px repeat(${FRET_COUNT + 1}, minmax(46px, 1fr))`,
          }}
        >
          <div className="perf-string-corner">弦 / 品</div>
          {FRETS.map((fret) => (
            <div
              key={`head-${fret}`}
              className={`perf-string-fret-head${
                fret > 0 && [3, 5, 7, 9, 12].includes(fret) ? ' marker' : ''
              }`}
            >
              {fret}
            </div>
          ))}
          {layoutDef.strings.map((str, stringIndex) => (
            <Fragment key={str.name}>
              <div className="perf-string-label" title={`${str.name} 空弦`}>
                <strong>{str.name}</strong>
                <span>{noteName(str.open)}</span>
              </div>
              {FRETS.map((fret) => {
                const pitch = str.open + fret
                const active = activePitches.has(pitch)
                const inScale = Boolean(
                  scaleHighlight && scalePitchClasses?.has(((pitch % 12) + 12) % 12),
                )
                const mutedHit = mutedPitch === pitch
                return (
                  <div
                    key={`${stringIndex}-${fret}`}
                    data-string-pitch={pitch}
                    data-string-index={stringIndex}
                    data-fret={fret}
                    data-active={active ? 'true' : undefined}
                    data-in-scale={inScale ? 'true' : undefined}
                    className={`perf-string-cell${fret === 0 ? ' open' : ''}${
                      active ? ' active' : ''
                    }${inScale ? ' in-scale' : ''}${mutedHit ? ' muted-hit' : ''}`}
                    title={`${str.name} ${fret} 品 · ${noteName(pitch)}`}
                  >
                    <span className="perf-string-note">
                      {active || mutedHit ? noteName(pitch) : ''}
                    </span>
                  </div>
                )
              })}
            </Fragment>
          ))}
        </div>
      </div>

      <div className="perf-keys-hint">
        {layoutDef.label} · 0–{FRET_COUNT} 品 · {layoutDef.strings.length} 弦 · 当前布局{' '}
        {layoutDef.shortLabel}
        {mutedMode ? ' · 闷音模式开（短音）' : ''}
      </div>
    </div>
  )
}
