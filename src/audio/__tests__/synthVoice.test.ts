import { describe, expect, it } from 'vitest'
import { findVoiceToSteal } from '../SynthEngine'

describe('SynthEngine voice stealing', () => {
  it('does not steal future-scheduled notes', () => {
    const voices = Array.from({ length: 200 }, (_, i) => ({
      startedAt: 10 + i,
      endsAt: 20 + i,
    }))
    expect(findVoiceToSteal(voices, 5)).toBe(-1)
  })

  it('steals the oldest currently active voice', () => {
    const voices = Array.from({ length: 64 }, (_, i) => ({
      startedAt: 4.9 - i * 0.01,
      endsAt: 100,
    }))
    expect(findVoiceToSteal(voices, 5)).toBe(63)
  })

  it('ignores future voices when counting active voices', () => {
    const future = Array.from({ length: 100 }, (_, i) => ({
      startedAt: 50 + i,
      endsAt: 60 + i,
    }))
    const active = Array.from({ length: 64 }, (_, i) => ({
      startedAt: 4.9 - i * 0.01,
      endsAt: 100,
    }))
    expect(findVoiceToSteal([...future, ...active], 5)).toBe(163)
  })
})
