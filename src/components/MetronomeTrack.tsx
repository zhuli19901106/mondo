import { useEffect, useMemo, useRef } from 'react'
import { useProjectStore } from '../state/projectStore'
import { ValueKnob } from './ValueKnob'
import {
  metronomeAccentColor,
  metronomeBeatsPerBar,
  metronomeSoundLabel,
  METRONOME_ACCENTS,
  normalizeMetronomePattern,
  type MetronomeAccent,
} from '../audio/Metronome'

/** 特殊音轨：节拍器。固定在多轨最上方，和普通轨道同高。 */
export function MetronomeTrackHeader() {
  const enabled = useProjectStore((s) => s.project.metronomeEnabled === true)
  const muted = useProjectStore((s) => s.project.metronomeMuted === true)
  const tempo = useProjectStore((s) => s.project.tempo)
  const gain = useProjectStore((s) => s.project.metronomeGain ?? 0.6)
  const sound = useProjectStore((s) => s.project.metronomeSound ?? 'beep')
  const rawPattern = useProjectStore((s) => s.project.metronomePattern)
  const timeSignature = useProjectStore((s) => s.project.timeSignature)
  const pattern = useMemo(() => normalizeMetronomePattern(rawPattern, timeSignature), [rawPattern, timeSignature])
  const trackHeight = useProjectStore((s) => s.ui.trackHeight)
  const toggleMetronomeMute = useProjectStore((s) => s.toggleMetronomeMute)
  const setMetronomeGain = useProjectStore((s) => s.setMetronomeGain)
  const setMetronomePattern = useProjectStore((s) => s.setMetronomePattern)
  const openPattern = () =>
    window.dispatchEvent(new CustomEvent('mondo:openMetronomePattern'))

  const cycleAccent = (index: number) => {
    const order: MetronomeAccent[] = METRONOME_ACCENTS.map((a) => a.id)
    const current = pattern[index] ?? 'weak'
    const next = order[(order.indexOf(current) + 1) % order.length] ?? 'strong'
    const nextPattern = [...pattern]
    nextPattern[index] = next
    setMetronomePattern(nextPattern)
  }

  return (
    <div
      className={`track-header-v2 height-${trackHeight.toLowerCase()} metronome-header ${enabled ? '' : 'disabled'} ${muted ? 'muted' : ''}`}
      style={{ borderLeft: '4px solid #4ec0c0' }}
    >
      <div className="thv-row top">
        <span className="track-kind midi">♩</span>
        <span className="track-name" title="节拍器是特殊音轨，可单独启用和调节音量">
          节拍器
        </span>
        <span className="metronome-tempo">{tempo} BPM</span>
        <button
          className={`mini-btn m ${muted ? 'active' : ''}`}
          title={
            !enabled
              ? '节拍器未启用（多轨 → 节拍器 → 启用节拍器）'
              : muted
                ? '取消静音节拍器（M）'
                : '静音节拍器（M）'
          }
          disabled={!enabled}
          onClick={toggleMetronomeMute}
        >
          M
        </button>
        <button className="mini-btn" title="编辑节拍模式…" onClick={openPattern}>
          ⚙
        </button>
      </div>
      <div className="thv-row bottom">
        <ValueKnob
          label="音量"
          value={gain}
          min={0}
          max={1.5}
          step={0.01}
          defaultValue={0.6}
          size={trackHeight === 'L' ? 20 : 16}
          format={(v) => `${Math.round(v * 100)}%`}
          onChange={setMetronomeGain}
        />
        <div className="metronome-pattern-mini">
          {pattern.map((accent, i) => {
            const current = METRONOME_ACCENTS.find((a) => a.id === accent)?.label ?? accent
            const order: MetronomeAccent[] = METRONOME_ACCENTS.map((a) => a.id)
            const nextId = order[(order.indexOf(accent) + 1) % order.length] ?? 'strong'
            const next = METRONOME_ACCENTS.find((a) => a.id === nextId)?.label ?? nextId
            const tip = `第 ${i + 1} 拍：${current}（点击切换为${next}）`
            return (
              <button
                type="button"
                key={i}
                className="metronome-pattern-cell"
                style={{
                  background: metronomeAccentColor(accent),
                  color: accent === 'none' ? '#cfd3da' : '#101318',
                }}
                data-tooltip={tip}
                title={tip}
                aria-label={tip}
                onClick={() => cycleAccent(i)}
              >
                {i + 1}
              </button>
            )
          })}
        </div>
        <span className="metronome-sound">{metronomeSoundLabel(sound)}</span>
      </div>
    </div>
  )
}

export function MetronomeTrackLane({ laneHeight }: { laneHeight: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const enabled = useProjectStore((s) => s.project.metronomeEnabled === true)
  const muted = useProjectStore((s) => s.project.metronomeMuted === true)
  const tempo = useProjectStore((s) => s.project.tempo)
  const timeSignature = useProjectStore((s) => s.project.timeSignature)
  const rawPattern = useProjectStore((s) => s.project.metronomePattern)
  const pattern = useMemo(() => normalizeMetronomePattern(rawPattern, timeSignature), [rawPattern, timeSignature])

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let firstDraw = true
    let timer: number | null = null
    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      const w = Math.max(1, canvas.clientWidth)
      const h = Math.max(1, canvas.clientHeight)
      canvas.width = Math.max(1, Math.floor(w * dpr))
      canvas.height = Math.max(1, Math.floor(h * dpr))
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = enabled && !muted ? '#171a20' : '#14161b'
      ctx.fillRect(0, 0, w, h)

      if (!enabled || muted || tempo <= 0) return
      const px = useProjectStore.getState().pxPerSecond
      const beatsPerBar = metronomeBeatsPerBar(timeSignature)
      const interval = timeSignature === '6/8' ? 60 / tempo / 2 : 60 / tempo
      const totalBeats = Math.ceil(w / Math.max(1, px) / interval) + 1

      for (let beat = 0; beat < totalBeats; beat++) {
        const x = beat * interval * px
        if (x > w) break
        const beatIndex = beat % beatsPerBar
        const accent = pattern[beatIndex] ?? 'weak'
        if (beatIndex === 0) {
          ctx.fillStyle = 'rgba(255,255,255,0.10)'
          ctx.fillRect(Math.round(x), 0, 1, h)
        }
        if (accent === 'none') continue
        const color = metronomeAccentColor(accent)
        ctx.globalAlpha = accent === 'strong' ? 0.95 : accent === 'weak' ? 0.75 : 0.55
        ctx.fillStyle = color
        const tickH = accent === 'strong' ? 12 : accent === 'weak' ? 8 : 5
        const tickW = accent === 'strong' ? 3 : 2
        ctx.fillRect(Math.round(x) - 1, 0, tickW, tickH)
        ctx.globalAlpha = 0.14
        ctx.fillRect(Math.round(x), tickH, 1, h - tickH)
        ctx.globalAlpha = 1
      }
    }
    // 缩放改变画布 CSS 宽度时由 ResizeObserver 延迟合并重绘
    const schedule = () => {
      if (firstDraw) {
        firstDraw = false
        draw()
        return
      }
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = null
        draw()
      }, 110)
    }
    const ro = new ResizeObserver(schedule)
    ro.observe(canvas)
    schedule()
    return () => {
      ro.disconnect()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [enabled, muted, tempo, timeSignature, pattern, laneHeight])

  return (
    <div className="lane metronome-lane" style={{ height: laneHeight }}>
      <canvas
        ref={ref}
        className="metronome-lane-canvas"
        style={{ display: 'block', width: '100%', height: laneHeight }}
      />
    </div>
  )
}
