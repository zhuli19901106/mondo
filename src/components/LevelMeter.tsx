import { useEffect, useRef } from 'react'
import { getAudioEngine } from '../audio/AudioEngine'

interface Props {
  trackId?: string
}

export function LevelMeter({ trackId }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    const cssW = 8
    const cssH = 38
    canvas.width = cssW * dpr
    canvas.height = cssH * dpr
    canvas.style.width = `${cssW}px`
    canvas.style.height = `${cssH}px`

    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    let raf = 0
    let peakHold = 0
    let peakDecay = 0
    let peakHoldTime = 0
    let meterBuffer: Uint8Array | null = null

    const render = () => {
      const engine = getAudioEngine()
      const analyser = trackId
        ? engine.getTrackAnalyser(trackId)
        : engine.getMasterAnalyser()

      let level = 0
      if (analyser) {
        if (!meterBuffer || meterBuffer.length !== analyser.fftSize) {
          meterBuffer = new Uint8Array(analyser.fftSize)
        }
        analyser.getByteTimeDomainData(meterBuffer)
        let sum = 0
        for (let i = 0; i < meterBuffer.length; i++) {
          const v = (meterBuffer[i]! - 128) / 128
          sum += v * v
        }
        const rms = Math.sqrt(sum / meterBuffer.length)
        level = Math.min(1, rms * 3)
      }

      ctx.clearRect(0, 0, cssW, cssH)
      ctx.fillStyle = '#1a1d23'
      ctx.fillRect(0, 0, cssW, cssH)

      const filled = level * cssH
      const grad = ctx.createLinearGradient(0, cssH, 0, 0)
      grad.addColorStop(0, '#5db95d')
      grad.addColorStop(0.7, '#e8923c')
      grad.addColorStop(0.95, '#d65d6e')
      ctx.fillStyle = grad
      ctx.fillRect(0, cssH - filled, cssW, filled)

      const now = performance.now()
      if (level > peakHold) {
        peakHold = level
        peakHoldTime = now
        peakDecay = 0
      } else if (now - peakHoldTime > 800) {
        peakHold = Math.max(0, peakHold - 0.02)
      }
      const peakY = cssH - peakHold * cssH
      ctx.fillStyle = peakHold > 0.85 ? '#d65d6e' : '#ffd64e'
      ctx.fillRect(0, peakY, cssW, 1)

      raf = requestAnimationFrame(render)
    }
    raf = requestAnimationFrame(render)
    return () => cancelAnimationFrame(raf)
  }, [trackId])

  return <canvas ref={canvasRef} className="level-meter" title={trackId ? '轨道电平' : '主输出电平'} />
}