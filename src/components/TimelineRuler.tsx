import { useEffect, useRef } from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'

interface Props {
  totalDuration: number
  pxPerSecond: number
  width: number
  scrollLeft: number
}

export function TimelineRuler({ totalDuration, pxPerSecond, width, scrollLeft }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const firstDrawRef = useRef(true)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const cssHeight = 28
    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.round(cssHeight * dpr)

      const ctx = canvas.getContext('2d')!
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, cssHeight)

      ctx.fillStyle = '#1f232a'
      ctx.fillRect(0, 0, width, cssHeight)

      // 绝对时间刻度：秒 / 毫秒
      const niceSteps = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
      const targetPx = 80
      const rawInterval = targetPx / pxPerSecond
      let interval = niceSteps[niceSteps.length - 1]!
      for (const s of niceSteps) {
        if (s >= rawInterval) {
          interval = s
          break
        }
      }

      const end = Math.min(totalDuration, width / pxPerSecond)
      ctx.textBaseline = 'middle'
      ctx.font = '10px -apple-system, "Segoe UI", sans-serif'

      ctx.strokeStyle = '#4a525f'
      ctx.fillStyle = '#a0a5b0'
      for (let t = 0; t <= end + 1e-6; t += interval) {
        const x = t * pxPerSecond
        ctx.beginPath()
        ctx.moveTo(x + 0.5, cssHeight - 11)
        ctx.lineTo(x + 0.5, cssHeight)
        ctx.stroke()
        ctx.fillText(formatAbsTime(t, interval), x + 4, 10)
      }

      // 细分刻度
      ctx.fillStyle = '#6c7280'
      const minor = interval / 5
      for (let t = 0; t <= end + 1e-6; t += minor) {
        const x = t * pxPerSecond
        ctx.fillRect(x, cssHeight - 4, 1, 3)
      }
    }
    if (firstDrawRef.current) {
      firstDrawRef.current = false
      draw()
      return
    }
    // 连续缩放/拖动时屏蔽高频大画布重绘，停止 110ms 后按最新宽度重绘；
    // 期间 canvas CSS 宽度由 render 直接更新并拉伸旧位图。
    const timer = window.setTimeout(draw, 110)
    return () => window.clearTimeout(timer)
  }, [totalDuration, pxPerSecond, width])

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = ref.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const xInCanvas = e.clientX - rect.left
    const t = Math.max(0, (xInCanvas + scrollLeft) / pxPerSecond)

    const state = useProjectStore.getState()
    state.setCurrentTime(t)
    const tracks = state.project.tracks
    const clips = state.project.clips
    void getAudioEngine().seek(tracks, clips, t)
  }

  return (
    <canvas
      ref={ref}
      onClick={handleClick}
      style={{
        cursor: 'pointer',
        width,
        height: 28,
        transform: `translateX(${-scrollLeft}px)`,
      }}
    />
  )
}

function formatAbsTime(seconds: number, step: number): string {
  if (step < 0.1) return `${Math.round(seconds * 1000)}ms`
  if (step < 1) return `${seconds.toFixed(2)}s`
  if (seconds < 60) return `${seconds.toFixed(0)}s`
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}
