import { useEffect, useRef } from 'react'

interface Props {
  totalDuration: number
  pxPerSecond: number
  width: number
  scrollLeft: number
}

export function TimelineRuler({ totalDuration, pxPerSecond, width, scrollLeft }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    const cssHeight = 28
    canvas.width = width * dpr
    canvas.height = cssHeight * dpr
    canvas.style.width = `${width}px`
    canvas.style.height = `${cssHeight}px`

    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, cssHeight)

    ctx.fillStyle = '#1f232a'
    ctx.fillRect(0, 0, width, cssHeight)

    const targetTickPx = 80
    const rawInterval = targetTickPx / pxPerSecond

    const niceSteps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
    let interval = niceSteps[niceSteps.length - 1]!
    for (const s of niceSteps) {
      if (s >= rawInterval) {
        interval = s
        break
      }
    }

    ctx.strokeStyle = '#4a525f'
    ctx.fillStyle = '#a0a5b0'
    ctx.font = '10px -apple-system, sans-serif'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 1

    const end = Math.min(totalDuration, width / pxPerSecond)
    for (let t = 0; t <= end + 0.001; t += interval) {
      const x = t * pxPerSecond
      ctx.beginPath()
      ctx.moveTo(x + 0.5, cssHeight - 10)
      ctx.lineTo(x + 0.5, cssHeight)
      ctx.stroke()

      const label = formatTime(t)
      ctx.fillText(label, x + 4, 10)
    }

    for (let t = 0; t <= end + 0.001; t += interval / 5) {
      const x = t * pxPerSecond
      ctx.fillStyle = '#6c7280'
      ctx.fillRect(x, cssHeight - 4, 1, 3)
      ctx.fillStyle = '#a0a5b0'
    }
  }, [totalDuration, pxPerSecond, width, scrollLeft])

  return <canvas ref={ref} />
}

function formatTime(seconds: number): string {
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)}s`
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}