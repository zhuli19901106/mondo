// 演奏台和弦/音阶辅助（B3，纯函数）：按工程调性生成自然音阶与 7 级三和弦。

import type { ProjectKey } from '../audio/Clip'
import { pitchClassName } from '../audio/theory'

export type ScaleMode = 'major' | 'minor'

const KEY_ROOT_PC: Record<ProjectKey['root'], number> = {
  C: 0,
  G: 7,
  D: 2,
  A: 9,
  E: 4,
  B: 11,
  'F#': 6,
}

const SCALE_INTERVALS: Record<ScaleMode, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
}

const ROMAN_BY_MODE: Record<ScaleMode, string[]> = {
  major: ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'],
  minor: ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII'],
}

export interface DiatonicChordAssist {
  degree: number
  roman: string
  symbol: string
  /** C4 附近的三和弦音高（根音在八度 4，保证在键盘 C4–C6 区域可见） */
  pitches: number[]
}

export function projectKeyRootPc(key: ProjectKey): number {
  return KEY_ROOT_PC[key.root] ?? 0
}

/** 当前调性自然音阶的 7 个音级 pitch class（用于 Keys/Strings 高亮）。 */
export function scalePitchClassesForProjectKey(key: ProjectKey): Set<number> {
  const mode: ScaleMode = key.mode === 'minor' ? 'minor' : 'major'
  const root = projectKeyRootPc(key)
  return new Set(SCALE_INTERVALS[mode].map((interval) => (root + interval) % 12))
}

function triadQuality(thirdInterval: number, fifthInterval: number): string {
  if (thirdInterval === 4 && fifthInterval === 7) return ''
  if (thirdInterval === 3 && fifthInterval === 7) return 'm'
  if (thirdInterval === 3 && fifthInterval === 6) return 'dim'
  if (thirdInterval === 4 && fifthInterval === 8) return 'aug'
  return ''
}

/** 自然音阶 7 级三和弦（根音在八度 4；major 用自然大调，minor 用自然小调）。 */
export function buildDiatonicChords(key: ProjectKey): DiatonicChordAssist[] {
  const mode: ScaleMode = key.mode === 'minor' ? 'minor' : 'major'
  const root = projectKeyRootPc(key)
  const intervals = SCALE_INTERVALS[mode]
  const romans = ROMAN_BY_MODE[mode]
  const tonicMidi = 60 + root

  return Array.from({ length: 7 }, (_, degree) => {
    const offsets = [0, 2, 4].map((step) => {
      const index = degree + step
      return intervals[index % 7]! + Math.floor(index / 7) * 12
    })
    const rootPc = (root + offsets[0]!) % 12
    const thirdInterval = offsets[1]! - offsets[0]!
    const fifthInterval = offsets[2]! - offsets[0]!
    const symbol = `${pitchClassName(rootPc)}${triadQuality(thirdInterval, fifthInterval)}`
    return {
      degree,
      roman: romans[degree]!,
      symbol,
      pitches: offsets.map((offset) => Math.max(0, Math.min(127, tonicMidi + offset))),
    }
  })
}
