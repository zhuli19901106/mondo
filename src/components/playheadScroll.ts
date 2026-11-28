/** 让红色播放头保持在横向可视区内；键盘移动 / 拖动播放头时调用。 */
export function ensurePlayheadVisible(time: number, pxPerSecond: number, margin = 64): void {
  if (typeof document === 'undefined') return
  const el = document.querySelector<HTMLElement>('.lanes')
  if (!el) return
  const x = Math.max(0, time) * Math.max(1, pxPerSecond)
  const left = el.scrollLeft
  const right = left + el.clientWidth
  if (x < left + margin) {
    el.scrollLeft = Math.max(0, x - margin)
  } else if (x > right - margin) {
    el.scrollLeft = Math.max(0, x - el.clientWidth + margin)
  }
}
