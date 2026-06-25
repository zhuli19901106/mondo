// 在 TrackLane 上画 midi clip 的钢琴键预览。
// 水平方向 = 时间，垂直方向 = pitch。
// 一个小 note 矩形 = 音块。

import { useEffect, useRef } from 'react'
import type { MidiClip } from '../../audio/Clip'

interface Props {
  clip: MidiClip
  pxPerSecond: number
  width: number
  height: number
  trackColor: string
}

const PITCH_RANGE = 36 // 显示 3 个八度（C2~C5）

export function MidiClipPreview({ clip, pxPerSecond, width, height, trackColor }: Props) {
  const ref = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.max(1, Math.floor(width * dpr))
    canvas.height = Math.max(1, Math.floor(height * dpr))
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = trackColor + '33'
    ctx.fillRect(0, 0, width, height)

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

    ctx.fillStyle = trackColor
    for (const n of clip.notes) {
      const x = n.startSec * pxPerSecond
      const w = Math.max(1, n.durationSec * pxPerSecond)
      const yFrac = 1 - (n.pitch - basePitch) / span
      const h = Math.max(2, height / span)
      const y = yFrac * height - h
      ctx.fillStyle = trackColor
      ctx.globalAlpha = 0.4 + 0.4 * (n.velocity / 127)
      ctx.fillRect(x, y, w, h)
    }
    ctx.globalAlpha = 1
  }, [clip.notes, clip.duration, pxPerSecond, width, height, trackColor])

  return <canvas ref={ref} className="midi-preview" />
}
