import { describe, expect, it } from 'vitest'
import {
  resolveProcessTargetClipIds,
  type ProcessScopeClip,
} from '../processScope'

const clips: ProcessScopeClip[] = [
  { id: 'a1', kind: 'audio', trackId: 'ta', startTime: 2 },
  { id: 'a2', kind: 'audio', trackId: 'ta', startTime: 0.5 },
  { id: 'm1', kind: 'midi', trackId: 'ta', startTime: 0 },
  { id: 'b1', kind: 'audio', trackId: 'tb', startTime: 0 },
]

describe('R0-BU Process scope target resolution', () => {
  it('resolves current/selected/track audio targets with filtering and fallback', () => {
    expect(resolveProcessTargetClipIds('current', 'a1', clips, ['a2'])).toEqual(['a1'])
    expect(resolveProcessTargetClipIds('current', 'm1', clips, [])).toEqual([])
    expect(resolveProcessTargetClipIds('current', null, clips, ['a1'])).toEqual([])

    expect(resolveProcessTargetClipIds('selected', 'a1', clips, ['a2', 'm1', 'a2', 'missing', 'b1'])).toEqual([
      'a2',
      'b1',
    ])
    // 选择为空/只有非音频 → 回退锚点
    expect(resolveProcessTargetClipIds('selected', 'a1', clips, [])).toEqual(['a1'])
    expect(resolveProcessTargetClipIds('selected', 'a1', clips, ['m1', 'missing'])).toEqual(['a1'])
    expect(resolveProcessTargetClipIds('selected', 'm1', clips, [])).toEqual([])
  })

  it('resolves track scope in startTime order and ignores other tracks/midi', () => {
    expect(resolveProcessTargetClipIds('track', 'a1', clips, [])).toEqual(['a2', 'a1'])
    expect(resolveProcessTargetClipIds('track', 'b1', clips, [])).toEqual(['b1'])
    expect(resolveProcessTargetClipIds('track', 'missing', clips, [])).toEqual([])
    expect(resolveProcessTargetClipIds('track', null, clips, [])).toEqual([])
  })
})
