import { describe, expect, it } from 'vitest'
import type { PerformanceEvent, PerformanceTake } from '../events'
import { PERFORMANCE_PRESETS } from '../presets'
import {
  addRetainedTake,
  isStepTake,
  removeRetainedTake,
  selectRetainedTake,
  summarizeTakeForLibrary,
  takeKind,
  takeKindLabel,
} from '../takeLibrary'

let seq = 0
function ev(
  tSec: number,
  kind: PerformanceEvent['kind'],
  extra: Partial<PerformanceEvent> = {},
): PerformanceEvent {
  seq += 1
  return { id: `lib_${seq}`, tSec, source: 'keyboard', kind, ...extra }
}

function noteEvents(pitches: number[], source: PerformanceEvent['source'] = 'keyboard') {
  const events: PerformanceEvent[] = []
  pitches.forEach((pitch, index) => {
    events.push(
      ev(index * 0.5, 'noteOn', { pitch, velocity: 90, pointerId: `p${index}`, source }),
    )
    events.push(ev(index * 0.5 + 0.4, 'noteOff', { pitch, pointerId: `p${index}`, source }))
  })
  return events
}

function makeTake(id: string, overrides: Partial<PerformanceTake> = {}): PerformanceTake {
  return {
    id,
    targetTrackId: 'track_1',
    preset: PERFORMANCE_PRESETS[0]!,
    events: noteEvents([60]),
    tempo: 120,
    timeSig: '4/4',
    startTime: 0,
    createdAtSec: 1000,
    durationSec: 1,
    ...overrides,
  }
}

describe('B4-1b3 take library (retained take summaries and selection)', () => {
  it('summarizes normal, overdub, punch and step takes', () => {
    const normal = makeTake('normal', { events: noteEvents([60, 64]) })
    const normalEntry = summarizeTakeForLibrary(normal)
    expect(normalEntry).toMatchObject({
      id: 'normal',
      kind: 'take',
      label: 'Take',
      presetName: PERFORMANCE_PRESETS[0]!.name,
      noteCount: 2,
    })
    expect(normalEntry.durationSec).toBeGreaterThanOrEqual(0.9)

    const overdub = makeTake('overdub', {
      events: noteEvents([60, 64]),
      durationSec: 2.5,
      loopOverdub: { loopLengthSec: 2, passCount: 2 },
    })
    expect(takeKind(overdub)).toBe('overdub')
    expect(takeKindLabel(overdub)).toBe('叠录×2')
    const overdubEntry = summarizeTakeForLibrary(overdub)
    expect(overdubEntry).toMatchObject({ kind: 'overdub', label: '叠录×2', noteCount: 2 })
    expect(overdubEntry.durationSec).toBe(2)

    const punch = makeTake('punch', {
      events: noteEvents([67]),
      startTime: 1,
      punchRange: { startTime: 1, endTime: 2 },
    })
    expect(takeKind(punch)).toBe('punch')
    expect(summarizeTakeForLibrary(punch)).toMatchObject({
      kind: 'punch',
      label: 'Punch',
      noteCount: 1,
      durationSec: 1,
    })

    const step = makeTake('step', {
      events: noteEvents([60, 62], 'step'),
    })
    expect(isStepTake(step)).toBe(true)
    expect(takeKind(step)).toBe('step')
    expect(summarizeTakeForLibrary(step)).toMatchObject({
      kind: 'step',
      label: 'Step',
      noteCount: 2,
    })
    expect(isStepTake(normal)).toBe(false)
  })

  it('adds deduped entries, caps the list, removes and selects with swap', () => {
    const a = makeTake('a')
    const b = makeTake('b', { events: noteEvents([62, 64]) })
    const c = makeTake('c', { events: noteEvents([67]), durationSec: 0.5 })
    let list = addRetainedTake([], a)
    expect(list.map((e) => e.id)).toEqual(['a'])
    list = addRetainedTake(list, a)
    expect(list.map((e) => e.id)).toEqual(['a'])
    list = addRetainedTake(list, b)
    expect(list.map((e) => e.id)).toEqual(['a', 'b'])
    // cap = 2: adding c drops oldest a
    const capped = addRetainedTake(list, c, 2)
    expect(capped.map((e) => e.id)).toEqual(['b', 'c'])
    expect(removeRetainedTake(list, 'a').map((e) => e.id)).toEqual(['b'])

    // select a with no active preview -> a active, b remains retained
    const selNoActive = selectRetainedTake(list, 'a', null)
    expect(selNoActive?.selected.id).toBe('a')
    expect(selNoActive?.nextList.map((e) => e.id)).toEqual(['b'])
    // select b while c is active -> c gets retained, b becomes active (swap/replace)
    const listWithB = addRetainedTake([], b)
    const selWithActive = selectRetainedTake(listWithB, 'b', c)
    expect(selWithActive?.selected.id).toBe('b')
    expect(selWithActive?.nextList.map((e) => e.id)).toEqual(['c'])
    // active already same as selected -> not duplicated back into list
    const listWithA = addRetainedTake([], a)
    const selSame = selectRetainedTake(listWithA, 'a', a)
    expect(selSame?.nextList).toEqual([])
    expect(selectRetainedTake(listWithA, 'missing', c)).toBeNull()
  })
})
