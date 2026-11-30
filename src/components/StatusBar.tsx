import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react'
import { useProjectStore } from '../state/projectStore'
import { LevelMeterBar } from './LevelMeterBar'
import { ValueKnob } from './ValueKnob'

const DEFAULT_HEIGHT = 52
const MIN_HEIGHT = 52
const MAX_HEIGHT = DEFAULT_HEIGHT * 2
const STORAGE_KEY = 'mondo:status-bar-height'

function clampHeight(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_HEIGHT
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(value)))
}

function readStoredHeight(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === null) return DEFAULT_HEIGHT
    return clampHeight(Number(raw))
  } catch {
    return DEFAULT_HEIGHT
  }
}

export function StatusBar() {
  const project = useProjectStore((s) => s.project)
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds)
  const currentTime = useProjectStore((s) => s.currentTime)
  const isPlaying = useProjectStore((s) => s.isPlaying)
  const selection = useProjectStore((s) => s.selection)
  const masterGain = useProjectStore((s) => s.project.masterGain ?? 1)
  const setMasterGain = useProjectStore((s) => s.setMasterGain)
  const sessionRestoring = useProjectStore((s) => s.sessionRestoring)

  const [height, setHeight] = useState(readStoredHeight)
  const dragRef = useRef<{ startY: number; startHeight: number; lastHeight: number } | null>(null)

  const commitHeight = (next: number) => {
    const clamped = clampHeight(next)
    setHeight(clamped)
    try {
      window.localStorage.setItem(STORAGE_KEY, String(clamped))
    } catch {
      // ignore
    }
  }

  const stopResize = (e?: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    dragRef.current = null
    document.body.classList.remove('status-resizing')
    if (e) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        // ignore
      }
    }
    commitHeight(drag.lastHeight)
  }

  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = { startY: e.clientY, startHeight: height, lastHeight: height }
    document.body.classList.add('status-resizing')
  }

  const resizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const next = clampHeight(drag.startHeight + drag.startY - e.clientY)
    drag.lastHeight = next
    setHeight(next)
  }

  const clip = project.clips.find((c) => c.id === currentClipId)
  const clipLabel =
    selectedClipIds.length > 1
      ? `已选 ${selectedClipIds.length} 个片段`
      : clip
        ? `片段：${clip.name}`
        : '未选择片段'

  const total = project.clips.reduce(
    (m, c) => Math.max(m, c.startTime + c.duration),
    0,
  )

  const scale = height / DEFAULT_HEIGHT
  const statusStyle = {
    '--status-height': `${height}px`,
    '--status-scale': scale.toFixed(3),
  } as CSSProperties

  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--status-height', `${height}px`)
    root.style.setProperty('--status-scale', scale.toFixed(3))
  }, [height, scale])

  return (
    <div className="status-bar" style={statusStyle}>
      <div
        className="status-resize-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="拖动调整底部状态栏高度"
        aria-valuemin={MIN_HEIGHT}
        aria-valuemax={MAX_HEIGHT}
        aria-valuenow={height}
        tabIndex={0}
        title="上下拖动调整高度（双击恢复默认）"
        onPointerDown={startResize}
        onPointerMove={resizeMove}
        onPointerUp={stopResize}
        onPointerCancel={stopResize}
        onDoubleClick={() => commitHeight(DEFAULT_HEIGHT)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') {
            e.preventDefault()
            commitHeight(height + 8)
          } else if (e.key === 'ArrowDown') {
            e.preventDefault()
            commitHeight(height - 8)
          } else if (e.key === 'Home') {
            e.preventDefault()
            commitHeight(DEFAULT_HEIGHT)
          }
        }}
      />

      <div className="status-info">
        <span>{project.name || '未命名工程'}</span>
        <span>
          {project.tracks.length} 轨 · {project.sampleRate} Hz · {clipLabel}
        </span>
      </div>

      <div className="status-meter-wrap">
        <span className="status-meter-label">主输出</span>
        <LevelMeterBar />
        <div className="status-meter-scale">
          <span>-60</span>
          <span>-24</span>
          <span>-12</span>
          <span>-6</span>
          <span>0 dB</span>
        </div>
      </div>

      <div className="status-selection">
        {selection ? (
          <>
            <span>
              选区 {selection.startLocal.toFixed(3)}s – {selection.endLocal.toFixed(3)}s
            </span>
            <span>时长 {(selection.endLocal - selection.startLocal).toFixed(3)}s</span>
          </>
        ) : (
          <>
            <span>
              {sessionRestoring ? '正在恢复上次工程…' : isPlaying ? '播放中' : '就绪'} ·{' '}
              {formatSeconds(currentTime)}
            </span>
            <span>总长 {formatSeconds(total)}</span>
          </>
        )}
      </div>

      <ValueKnob
        label="主输出"
        value={masterGain}
        min={0}
        max={2}
        step={0.01}
        defaultValue={1}
        format={(v) => `${Math.round(v * 100)}%`}
        onChange={setMasterGain}
        size={Math.round(24 * scale)}
      />
    </div>
  )
}

function formatSeconds(t: number): string {
  const m = Math.floor(t / 60)
  const s = Math.floor(t % 60)
  const ms = Math.floor((t % 1) * 1000)
  return `${m}:${s.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`
}
