import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { ensurePlayheadVisible } from './playheadScroll'

interface Props {
  time: number
  pxPerSecond: number
}

interface DragState {
  startX: number
  startTime: number
  maxTime: number
  lastScrubAt: number
}

export function Playhead({ time, pxPerSecond }: Props) {
  const [dragTime, setDragTime] = useState<number | null>(null)
  const drag = useRef<DragState | null>(null)
  const displayTime = dragTime ?? time
  const x = displayTime * pxPerSecond

  useEffect(() => {
    return () => {
      document.body.style.cursor = ''
    }
  }, [])

  const contentEnd = (): number => {
    let max = 0
    for (const clip of useProjectStore.getState().project.clips) {
      max = Math.max(max, clip.startTime + clip.duration)
    }
    // 空工程允许在默认时间线内拖动播放头
    return max > 0 ? max : 30
  }

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    const state = useProjectStore.getState()
    const engine = getAudioEngine()
    const maxTime = contentEnd()
    if (maxTime <= 0) return
    if (engine.isPlaying) {
      engine.pause()
      state.setPlaying(false)
    }
    state.setPaused(false)
    state.clearPlayStartMarker()
    document.body.style.cursor = 'grabbing'
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
    }
    drag.current = {
      startX: e.clientX,
      startTime: time,
      maxTime,
      lastScrubAt: 0,
    }
    setDragTime(time)
  }

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    e.preventDefault()
    e.stopPropagation()
    const t = Math.max(
      0,
      Math.min(d.maxTime, d.startTime + (e.clientX - d.startX) / pxPerSecond),
    )
    const state = useProjectStore.getState()
    state.setCurrentTime(t)
    setDragTime(t)
    ensurePlayheadVisible(t, pxPerSecond)
    const now = performance.now()
    if (now - d.lastScrubAt > 55) {
      d.lastScrubAt = now
      getAudioEngine().scrubAt(state.project.tracks, state.project.clips, t)
    }
  }

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    drag.current = null
    document.body.style.cursor = ''
    setDragTime(null)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
    }
    const state = useProjectStore.getState()
    const engine = getAudioEngine()
    engine.stopScrub()
    void engine.seek(state.project.tracks, state.project.clips, state.currentTime)
  }

  return (
    <div className="playhead" style={{ transform: `translateX(${x}px)` }}>
      <div
        className="playhead-handle"
        title="拖动播放头（左右键可微调）"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
        onDoubleClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
        }}
      />
    </div>
  )
}
