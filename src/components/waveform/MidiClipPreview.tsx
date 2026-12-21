// 在 TrackLane 上画 midi clip 的钢琴键预览。
// 水平方向 = 时间，垂直方向 = pitch。
// 一个小 note 矩形 = 音块。

import { useEffect, useRef } from 'react'
import type { MidiClip } from '../../audio/Clip'

interface Props {
  clip: MidiClip
  height: number
  trackColor: string
}

const PITCH_RANGE = 36 // 显示 3 个八度（C2~C5）

export function MidiClipPreview({ clip, height, trackColor }: Props) {
  const ref = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let timer: number | null = null
    const draw = () => {
      if (canvas.clientWidth < 1 || canvas.clientHeight < 1) return
      const dpr = window.devicePixelRatio || 1
      const width = canvas.clientWidth
      const cssHeight = canvas.clientHeight
      canvas.width = Math.max(1, Math.floor(width * dpr))
      canvas.height = Math.max(1, Math.floor(cssHeight * dpr))
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, cssHeight)
      ctx.fillStyle = trackColor + '33'
      ctx.fillRect(0, 0, width, cssHeight)

      // 找 clip 内 pitch 范围
      if (clip.notes.length === 0) return
      let minPitch = 127
      let maxPitch = 0
      for (const n of clip.notes) {
        if (n.pitch < minPitch) minPitch = n.pitch
        if (n.pitch > maxPitch) maxPitch = n.pitch
      }
      // 至少展开到 24 半音（2 八度）
      const span = Math.max(PITCH_RANGE, maxPitch - minPitch + 4)
      const basePitch = minPitch - 2
      // CSS 宽度 = clip.duration * pxPerSecond；用实际 CSS 宽换算，避免逐帧订阅 pxPerSecond
      const scale = width / Math.max(0.001, clip.duration)

      ctx.fillStyle = trackColor
      for (const n of clip.notes) {
        const x = n.startSec * scale
        const w = Math.max(1, n.durationSec * scale)
        const yFrac = 1 - (n.pitch - basePitch) / span
        const h = Math.max(2, cssHeight / span)
        const y = yFrac * cssHeight - h
        ctx.fillStyle = trackColor
        ctx.globalAlpha = 0.4 + 0.4 * (n.velocity / 127)
        ctx.fillRect(x, y, w, h)
      }
      ctx.globalAlpha = 1
    }
    // 连续缩放时 ResizeObserver 持续触发：重置延迟，稳定后仅重绘一次
    const schedule = () => {
      if (canvas.clientWidth < 1 || canvas.clientHeight < 1) return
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
  }, [clip, clip.notes, clip.duration, height, trackColor])

  return <canvas ref={ref} className="midi-preview" style={{ height }} />
}
