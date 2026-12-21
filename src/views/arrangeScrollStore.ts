// R0-AB/AD / BUG-020：编排区滚动/视口/缩放外部 store。
// 平移/滚轮滚动/缩放时只通知标尺、轨道头列表与片段窗口化等少量订阅者，
// 避免 ArrangeView 整树重渲染；TrackLane 通过可见性签名只在可见集合变化时重渲染。
export interface ArrangeScrollState {
  left: number
  top: number
  width: number
  height: number
  pxPerSecond: number
}

let current: ArrangeScrollState = {
  left: 0,
  top: 0,
  width: 0,
  height: 0,
  pxPerSecond: 100,
}
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export const arrangeScrollStore = {
  getSnapshot: (): ArrangeScrollState => current,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  set: (left: number, top: number): void => {
    const nextLeft = Math.max(0, left)
    const nextTop = Math.max(0, top)
    if (nextLeft === current.left && nextTop === current.top) return
    current = { ...current, left: nextLeft, top: nextTop }
    emit()
  },
  setViewport: (width: number, height: number): void => {
    const nextWidth = Math.max(0, width)
    const nextHeight = Math.max(0, height)
    if (nextWidth === current.width && nextHeight === current.height) return
    current = { ...current, width: nextWidth, height: nextHeight }
    emit()
  },
  setScale: (pxPerSecond: number): void => {
    const next = Math.max(20, Math.min(800, pxPerSecond))
    if (next === current.pxPerSecond) return
    current = { ...current, pxPerSecond: next }
    emit()
  },
  reset: (): void => {
    if (
      current.left === 0 &&
      current.top === 0 &&
      current.width === 0 &&
      current.height === 0 &&
      current.pxPerSecond === 100
    ) {
      return
    }
    current = { left: 0, top: 0, width: 0, height: 0, pxPerSecond: 100 }
    emit()
  },
}
