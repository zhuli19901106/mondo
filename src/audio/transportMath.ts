// 传输层纯函数：方便单测，也避免实时 / 离线各写一套时间逻辑。

import type { MetronomeAccent } from './Metronome'
import { defaultMetronomePattern } from './Metronome'

export interface LoopRegion {
  start: number
  end: number
}

/** 由播放起点和已流逝时间，算出当前工程时间（循环时自动回绕）。 */
export function transportPosition(
  elapsed: number,
  startProjectTime: number,
  loop: LoopRegion | null,
): number {
  if (elapsed < 0) return startProjectTime
  if (loop && loop.end > loop.start && startProjectTime < loop.end) {
    const len = loop.end - loop.start
    const firstSpan = loop.end - startProjectTime
    if (elapsed < firstSpan) return startProjectTime + elapsed
    return loop.start + ((elapsed - firstSpan) % len)
  }
  return startProjectTime + elapsed
}

export interface MetronomeClick {
  sec: number
  strong: boolean
  accent: MetronomeAccent
  beatIndex: number
}

/**
 * 排程 [from, to) 区间内的节拍器点击。
 * pattern 按拍循环；不传时使用拍号默认重音。
 */
export function metronomeClicks(
  from: number,
  to: number,
  tempoBpm: number,
  timeSig: string,
  pattern?: MetronomeAccent[],
): MetronomeClick[] {
  if (tempoBpm <= 0 || to <= from) return []
  const secPerBeat = 60 / tempoBpm
  const compound = timeSig === '6/8'
  const interval = compound ? secPerBeat / 2 : secPerBeat
  const beatsPerBar = compound ? 6 : parseInt(timeSig.split('/')[0] ?? '4', 10)
  const accents = pattern && pattern.length > 0 ? pattern : defaultMetronomePattern(timeSig)
  const first = Math.max(0, Math.ceil(from / interval - 1e-9))
  const last = Math.max(0, Math.ceil(to / interval - 1e-9))
  const out: MetronomeClick[] = []
  for (let i = first; i < last; i++) {
    const sec = i * interval
    if (sec < from || sec >= to) continue
    const beatIndex = i % beatsPerBar
    const accent = accents[beatIndex] ?? 'weak'
    out.push({ sec, strong: accent === 'strong', accent, beatIndex })
  }
  return out
}
