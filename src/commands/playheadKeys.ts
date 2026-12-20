// 左右方向键移动红色播放头。
// 按住时不是固定步长，而是从很慢开始指数加速；右侧以工程内容末尾为边界。

import { getAudioEngine } from '../audio/AudioEngine'
import { useProjectStore } from '../state/projectStore'
import { detailClipContext, seekDetailClip } from '../audio/detailTransport'
import { scoreClipContext, seekScoreClip } from '../audio/scoreTransport'
import { ensurePlayheadVisible } from '../components/playheadScroll'

const INITIAL_SEC_PER_SEC = 0.35
const ACCEL_PER_SEC = 3.2
const MAX_SEC_PER_SEC = 5000
const EMPTY_PROJECT_END_SEC = 30

let direction: -1 | 0 | 1 = 0
let raf = 0
let startedAt = 0
let lastAt = 0

function isTextInput(target: EventTarget | null): boolean {
  if (!target) return false
  const el = target as HTMLElement
  if (!el.tagName) return false
  const tag = el.tagName.toUpperCase()
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  return el.isContentEditable
}

function projectEnd(): number {
  let max = 0
  for (const clip of useProjectStore.getState().project.clips) {
    max = Math.max(max, clip.startTime + clip.duration)
  }
  // 空工程没有波形可作边界，用默认可见时间线长度，保证左右键仍然可用。
  return max > 0 ? max : EMPTY_PROJECT_END_SEC
}

function stop(): void {
  direction = 0
  if (raf) {
    cancelAnimationFrame(raf)
    raf = 0
  }
}

function viewBounds(): { start: number; end: number } {
  const state = useProjectStore.getState()
  if (state.ui.view === 'detail') {
    const ctx = detailClipContext()
    if (ctx) {
      return { start: ctx.clip.startTime, end: ctx.clip.startTime + ctx.clip.duration }
    }
  }
  if (state.ui.view === 'score') {
    const ctx = scoreClipContext()
    if (ctx) {
      return { start: ctx.clip.startTime, end: ctx.clip.startTime + ctx.clip.duration }
    }
  }
  return { start: 0, end: projectEnd() }
}

function moveTo(targetTime: number): void {
  const state = useProjectStore.getState()
  if (state.ui.view === 'detail') {
    const ctx = detailClipContext()
    if (!ctx) return
    const local = Math.max(0, Math.min(ctx.clip.duration, targetTime - ctx.clip.startTime))
    const t = ctx.clip.startTime + local
    if (Math.abs(t - state.currentTime) < 1e-6) return
    seekDetailClip(local)
    return
  }
  if (state.ui.view === 'score') {
    const ctx = scoreClipContext()
    if (!ctx) return
    const t = Math.max(
      ctx.clip.startTime,
      Math.min(ctx.clip.startTime + ctx.clip.duration, targetTime),
    )
    if (Math.abs(t - state.currentTime) < 1e-6) return
    seekScoreClip(t)
    return
  }
  const t = Math.max(0, targetTime)
  if (Math.abs(t - state.currentTime) < 1e-6) return
  state.setCurrentTime(t)
  state.clearPlayStartMarker()
  ensurePlayheadVisible(t, state.pxPerSecond)
  const engine = getAudioEngine()
  if (!engine.isPlaying) {
    void engine.seek(state.project.tracks, state.project.clips, t)
  }
}

function tick(now: number): void {
  if (!direction) return
  const state = useProjectStore.getState()
  const bounds = viewBounds()
  if (direction > 0 && bounds.end <= bounds.start) {
    stop()
    return
  }

  const elapsed = Math.max(0, (now - startedAt) / 1000)
  const secPerSec = Math.min(
    MAX_SEC_PER_SEC,
    INITIAL_SEC_PER_SEC * Math.pow(ACCEL_PER_SEC, elapsed),
  )
  const dt = Math.min(0.05, Math.max(0, (now - lastAt) / 1000))
  lastAt = now
  if (dt <= 0) {
    raf = requestAnimationFrame(tick)
    return
  }
  const deltaSec = direction * secPerSec * dt
  const target =
    direction > 0
      ? Math.max(0, Math.min(bounds.end, state.currentTime + deltaSec))
      : Math.max(bounds.start, state.currentTime + deltaSec)
  if (Math.abs(target - state.currentTime) < 1e-6) {
    // 已经顶到边界，按住继续也不再有意义
    if (direction > 0 || state.currentTime <= bounds.start) stop()
    else raf = requestAnimationFrame(tick)
    return
  }
  moveTo(target)
  raf = requestAnimationFrame(tick)
}

export function installPlayheadKeys(): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    if (isTextInput(e.target)) return
    // Ctrl+←/→ 仍然保留“跳到相邻片段边缘”
    if (e.ctrlKey || e.metaKey || e.altKey) return
    e.preventDefault()

    const dir: -1 | 1 = e.key === 'ArrowLeft' ? -1 : 1
    if (direction === dir) return
    stop()

    const state = useProjectStore.getState()
    const bounds = viewBounds()
    if (dir > 0 && (bounds.end <= bounds.start || state.currentTime >= bounds.end - 1e-6)) return
    if (dir < 0 && state.currentTime <= bounds.start + 1e-6) return

    const engine = getAudioEngine()
    if (engine.isPlaying) {
      engine.pause()
      state.setPlaying(false)
      state.setPaused(false)
    }

    direction = dir
    // 第一次按键先给一个像素的即时反馈，再进入加速循环
    const first =
      dir > 0
        ? Math.max(bounds.start, Math.min(bounds.end, state.currentTime + 1 / Math.max(1, state.pxPerSecond)))
        : Math.max(bounds.start, state.currentTime - 1 / Math.max(1, state.pxPerSecond))
    moveTo(first)
    startedAt = performance.now()
    lastAt = startedAt
    raf = requestAnimationFrame(tick)
  }

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') stop()
  }

  const onBlur = () => stop()

  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)
  return () => {
    stop()
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
  }
}
