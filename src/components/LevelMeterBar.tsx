import { useEffect, useRef } from 'react'
import { getAudioEngine } from '../audio/AudioEngine'

/** 底部横向主输出电平条。 */
export function LevelMeterBar() {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    let raf = 0
    let peak = 0
    let peakAt = 0
    let meterBuffer: Uint8Array | null = null

    const resize = () => {
      const w = canvas.clientWidth || 400
      const h = Math.max(8, Math.round(canvas.clientHeight || 22))
      canvas.width = Math.max(1, Math.floor(w * dpr))
      canvas.height = Math.floor(h * dpr)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)

    const render = () => {
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      const w = canvas.width / dpr
      const h = canvas.height / dpr
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = '#101318'
      ctx.fillRect(0, 0, w, h)

      const analyser = getAudioEngine().getMasterAnalyser()
      let rms = 0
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
        rms = Math.sqrt(sum / meterBuffer.length)
      }
      // 近似 dB 映射：-60dB..0dB
      const db = rms > 0 ? 20 * Math.log10(rms) : -60
      const t = Math.max(0, Math.min(1, (db + 60) / 60))
      const grad = ctx.createLinearGradient(0, 0, w, 0)
      grad.addColorStop(0, '#2f8f4e')
      grad.addColorStop(0.7, '#5db95d')
      grad.addColorStop(0.88, '#e8c33c')
      grad.addColorStop(1, '#d65d6e')
      ctx.fillStyle = grad
      ctx.fillRect(0, 0, w * t, h)

      const now = performance.now()
      if (t > peak) {
        peak = t
        peakAt = now
      } else if (now - peakAt > 700) {
        peak = Math.max(0, peak - 0.004)
      }
      ctx.fillStyle = '#fff6c2'
      ctx.fillRect(Math.max(0, peak * w - 1), 0, 1, h)

      // 刻度
      ctx.fillStyle = 'rgba(255,255,255,0.25)'
      for (const p of [0.25, 0.5, 0.75]) {
        ctx.fillRect(Math.round(w * p), 0, 1, h)
      }
      raf = requestAnimationFrame(render)
    }
    raf = requestAnimationFrame(render)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  return <canvas ref={ref} className="level-meter-bar" title="主输出电平" />
}
