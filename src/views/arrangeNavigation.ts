// 多轨区域滚轮/触摸板手势（Audition 风格）：
// - 多轨时间线区域双指滑动：平移（deltaX 左右、deltaY 上下），不缩放
// - 双指捏合（浏览器派发 ctrl+wheel）或 Ctrl+滚轮：以指针位置为锚缩放时间线
// - 左侧轨道面板双指上下滑动：调整音轨高度（上滑增大、下滑减小）

export type ArrangeTrackHeight = 'S' | 'M' | 'L'

export const TRACK_HEIGHT_ORDER: ArrangeTrackHeight[] = ['S', 'M', 'L']
export const TRACK_HEIGHT_WHEEL_THRESHOLD = 24

export interface ArrangeWheelInput {
  zone: 'lanes' | 'trackList'
  deltaX: number
  deltaY: number
  ctrlKey: boolean
  shiftKey: boolean
  pxPerSecond: number
  scrollLeft: number
  scrollTop: number
  maxScrollTop: number
  clientX: number
  rectLeft: number
  rectWidth: number
  trackHeight: ArrangeTrackHeight
  trackHeightAccum: number
}

export type ArrangeWheelAction =
  | { kind: 'pan'; scrollLeft: number; scrollTop: number }
  | { kind: 'zoom'; pxPerSecond: number; scrollLeft: number }
  | { kind: 'trackHeight'; trackHeight: ArrangeTrackHeight }
  | { kind: 'none' }

export interface ArrangeWheelResult {
  action: ArrangeWheelAction
  preventDefault: boolean
  trackHeightAccum: number
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

export function computeArrangeWheel(input: ArrangeWheelInput): ArrangeWheelResult {
  if (input.zone === 'trackList') {
    if (Math.abs(input.deltaY) < 0.01) {
      return {
        action: { kind: 'none' },
        preventDefault: true,
        trackHeightAccum: input.trackHeightAccum,
      }
    }
    const accum = input.trackHeightAccum + input.deltaY
    if (Math.abs(accum) < TRACK_HEIGHT_WHEEL_THRESHOLD) {
      return { action: { kind: 'none' }, preventDefault: true, trackHeightAccum: accum }
    }
    const dir = accum > 0 ? -1 : 1
    const idx = TRACK_HEIGHT_ORDER.indexOf(input.trackHeight)
    const nextIdx = clamp(idx + dir, 0, TRACK_HEIGHT_ORDER.length - 1)
    const next = TRACK_HEIGHT_ORDER[nextIdx]!
    return {
      action: next === input.trackHeight ? { kind: 'none' } : { kind: 'trackHeight', trackHeight: next },
      preventDefault: true,
      trackHeightAccum: 0,
    }
  }

  if (input.ctrlKey) {
    const factor = clamp(Math.exp(-input.deltaY * 0.004), 0.7, 1.4)
    const next = clamp(input.pxPerSecond * factor, 20, 800)
    if (Math.abs(next - input.pxPerSecond) < 0.01) {
      return {
        action: { kind: 'none' },
        preventDefault: true,
        trackHeightAccum: input.trackHeightAccum,
      }
    }
    const localX = clamp(input.clientX - input.rectLeft, 0, input.rectWidth)
    const timeAtMouse = (input.scrollLeft + localX) / input.pxPerSecond
    return {
      action: {
        kind: 'zoom',
        pxPerSecond: next,
        scrollLeft: Math.max(0, timeAtMouse * next - localX),
      },
      preventDefault: true,
      trackHeightAccum: input.trackHeightAccum,
    }
  }

  let dx = input.deltaX
  let dy = input.deltaY
  if (input.shiftKey && Math.abs(dx) < Math.abs(dy)) {
    dx = dy
    dy = 0
  }
  return {
    action: {
      kind: 'pan',
      scrollLeft: Math.max(0, input.scrollLeft + dx),
      scrollTop: clamp(input.scrollTop + dy, 0, Math.max(0, input.maxScrollTop)),
    },
    preventDefault: true,
    trackHeightAccum: input.trackHeightAccum,
  }
}
