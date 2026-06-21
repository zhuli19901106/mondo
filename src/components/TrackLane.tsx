import { useEffect, useRef } from 'react'
import { useProjectStore } from '../state/projectStore'
import { AudioClip } from '../audio/Clip'

interface Props {
  trackId: string
}

export function TrackLane({ trackId }: Props) {
  const track = useProjectStore((s) => s.project.tracks.find((t) => t.id === trackId))
  const clips = useProjectStore((s) => s.project.clips.filter((c) => c.trackId === trackId))
  const pxPerSecond = useProjectStore((s) => s.pxPerSecond)

  if (!track) return null

  return (
    <div className="lane">
      {clips.map((clip) => (
        <ClipBlock key={clip.id} clip={clip} pxPerSecond={pxPerSecond} trackColor={track.color} />
      ))}
    </div>
  )
}

interface ClipBlockProps {
  clip: AudioClip
  pxPerSecond: number
  trackColor: string
}

function ClipBlock({ clip, pxPerSecond, trackColor }: ClipBlockProps) {
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const selectClip = useProjectStore((s) => s.selectClip)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const buffer = clip.buffer

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !buffer) return
    const dpr = window.devicePixelRatio || 1
    const cssWidth = Math.max(2, clip.duration * pxPerSecond)
    const cssHeight = canvas.parentElement?.clientHeight ?? 52
    canvas.width = cssWidth * dpr
    canvas.height = cssHeight * dpr
    canvas.style.width = `${cssWidth}px`
    canvas.style.height = `${cssHeight}px`

    const ctx = canvas.getContext('2d')!
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, cssWidth, cssHeight)

    const channelData = buffer.getChannelData(0)
    const samplesPerPixel = Math.max(1, Math.floor(channelData.length / cssWidth))
    const mid = cssHeight / 2
    const amp = (cssHeight / 2) * 0.9

    ctx.fillStyle = trackColor
    ctx.globalAlpha = 0.85
    for (let x = 0; x < cssWidth; x++) {
      const start = x * samplesPerPixel
      const end = Math.min(channelData.length, start + samplesPerPixel)
      let min = 1
      let max = -1
      for (let i = start; i < end; i++) {
        const v = channelData[i]!
        if (v < min) min = v
        if (v > max) max = v
      }
      if (min > max) { min = 0; max = 0 }
      const y1 = mid - max * amp
      const y2 = mid - min * amp
      ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1))
    }
    ctx.globalAlpha = 1
  }, [buffer, pxPerSecond, clip.duration, trackColor])

  const left = clip.startTime * pxPerSecond
  const width = Math.max(2, clip.duration * pxPerSecond)
  const selected = currentClipId === clip.id

  return (
    <div
      className={`clip-block ${selected ? 'selected' : ''}`}
      style={{ left, width, background: `${trackColor}33`, borderColor: trackColor }}
      onClick={(e) => {
        e.stopPropagation()
        selectClip(clip.id)
      }}
      title={clip.name}
    >
      <canvas ref={canvasRef} />
      <div className="label">{clip.name}</div>
    </div>
  )
}