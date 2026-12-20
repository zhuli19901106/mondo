// 音高拼写 / 调号工具（A1 基础版）。
// 按五度圈调号选择升/降号拼写；后续 A2/A3 可结合和弦上下文与临时记号增强。

import type { KeyMode, KeyRoot, ProjectKey } from '../audio/Clip'
import type { PitchSpelling, PitchStep } from './model'

const SHARP_SPELLING: Array<{ step: PitchStep; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'C', alter: 1 },
  { step: 'D', alter: 0 },
  { step: 'D', alter: 1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'F', alter: 1 },
  { step: 'G', alter: 0 },
  { step: 'G', alter: 1 },
  { step: 'A', alter: 0 },
  { step: 'A', alter: 1 },
  { step: 'B', alter: 0 },
]

const FLAT_SPELLING: Array<{ step: PitchStep; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'D', alter: -1 },
  { step: 'D', alter: 0 },
  { step: 'E', alter: -1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'G', alter: -1 },
  { step: 'G', alter: 0 },
  { step: 'A', alter: -1 },
  { step: 'A', alter: 0 },
  { step: 'B', alter: -1 },
  { step: 'B', alter: 0 },
]

const MAJOR_ROOT_FIFTHS: Record<KeyRoot, number> = {
  C: 0,
  G: 1,
  D: 2,
  A: 3,
  E: 4,
  B: 5,
  'F#': 6,
}

const MINOR_ROOT_FIFTHS: Partial<Record<KeyRoot, number>> = {
  A: 0,
  E: 1,
  B: 2,
  D: -1,
  G: -2,
}

export function spellPitch(pitch: number, fifths = 0): PitchSpelling {
  const p = Math.max(0, Math.min(127, Math.round(pitch)))
  const pc = ((p % 12) + 12) % 12
  const table = fifths < 0 ? FLAT_SPELLING : SHARP_SPELLING
  const item = table[pc]!
  return {
    step: item.step,
    alter: item.alter,
    octave: Math.floor(p / 12) - 1,
  }
}

/** 当前调号中各音级默认的升降号（-1 降、0 还原、1 升）。 */
export function keySignatureAlters(fifths: number): Record<PitchStep, number> {
  const alters: Record<PitchStep, number> = {
    C: 0,
    D: 0,
    E: 0,
    F: 0,
    G: 0,
    A: 0,
    B: 0,
  }
  const f = Math.max(-7, Math.min(7, Math.round(fifths)))
  const sharpOrder: PitchStep[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B']
  const flatOrder: PitchStep[] = ['B', 'E', 'A', 'D', 'G', 'C', 'F']
  if (f > 0) {
    for (let i = 0; i < f; i++) alters[sharpOrder[i]!] = 1
  } else if (f < 0) {
    for (let i = 0; i < -f; i++) alters[flatOrder[i]!] = -1
  }
  return alters
}

/** 五度圈 fifths 对应的大调主音 pitch class（调号 1=C 的基准）。 */
export function fifthsToMajorTonicPc(fifths: number): number {
  const f = Math.max(-7, Math.min(7, Math.round(fifths)))
  return (((f * 7) % 12) + 12) % 12
}

/** 调号主音名（用于简谱 1=X 标注）：如 1=C、1=G、1=Bb、1=F#。 */
export function keySignatureLabel(fifths: number): string {
  const f = Math.max(-7, Math.min(7, Math.round(fifths)))
  const tonic = fifthsToMajorTonicPc(f)
  const sp = spellPitch(60 + tonic, f)
  const acc = sp.alter > 0 ? '#' : sp.alter < 0 ? 'b' : ''
  return `${sp.step}${acc}`
}

export function projectKeyToFifths(key: ProjectKey | undefined | null): number {
  if (!key) return 0
  if (key.mode === 'minor') {
    const minor = MINOR_ROOT_FIFTHS[key.root]
    if (minor !== undefined) return minor
  }
  return MAJOR_ROOT_FIFTHS[key.root] ?? 0
}

/** 显式导出类型方便调用方按 mode 分支（当前拼写只依赖 fifths）。 */
export type SpellingKey = { root: KeyRoot; mode: KeyMode }
