import { describe, expect, it } from 'vitest'
import {
  createMidiClip,
  createMidiNote,
  isMidiClip,
} from '../../audio/Clip'
import type { PerformanceTake } from '../events'
import { PERFORMANCE_PRESETS } from '../presets'
import { removeNotesInPunchRange } from '../punch'
import { takeClipDuration } from '../take'

function absNotes(clip: ReturnType<typeof createMidiClip>) {
  return clip.notes
    .map((note) => ({
      pitch: note.pitch,
      start: Number((clip.startTime + note.startSec).toFixed(6)),
      duration: Number(note.durationSec.toFixed(6)),
    }))
    .sort((a, b) => a.start - b.start || a.pitch - b.pitch)
}

describe('B4-1b punch range cleanup', () => {
  it('removes notes inside the range, preserves outside notes, and trims/splits cross-boundary notes', () => {
    const trackId = 'track_lead'
    const clip = createMidiClip(
      trackId,
      [
        createMidiNote(60, 0.2, 0.3, 90), // 0.2–0.5 keep
        createMidiNote(62, 1.2, 0.3, 90), // 1.2–1.5 fully inside -> removed
        createMidiNote(64, 0.5, 1.0, 90), // 0.5–1.5 crosses start -> keep left 0.5–1.0
        createMidiNote(65, 1.6, 1.0, 90), // 1.6–2.6 crosses end -> keep right 2.0–2.6
        createMidiNote(67, 0.8, 1.6, 90), // 0.8–2.4 spans both -> split 0.8–1.0 + 2.0–2.4
      ],
      4,
      0,
      'Old',
    )
    const result = removeNotesInPunchRange([clip], trackId, { startTime: 1, endTime: 2 })
    expect(result.removedNotes).toBe(1)
    expect(result.trimmedNotes).toBe(3)
    expect(result.removedClips).toBe(0)
    expect(result.clips).toHaveLength(1)
    const updated = result.clips[0]!
    expect(isMidiClip(updated)).toBe(true)
    if (!isMidiClip(updated)) return
    expect(absNotes(updated)).toEqual([
      { pitch: 60, start: 0.2, duration: 0.3 },
      { pitch: 64, start: 0.5, duration: 0.5 },
      { pitch: 67, start: 0.8, duration: 0.2 },
      { pitch: 65, start: 2, duration: 0.6 },
      { pitch: 67, start: 2, duration: 0.4 },
    ])
    // 输入 clip/notes 未被修改
    expect(clip.notes).toHaveLength(5)
    expect(clip.notes[1]!.durationSec).toBe(0.3)
  })

  it('handles non-zero clip offsets and removes emptied clips only on target track', () => {
    const target = 'track_a'
    const other = 'track_b'
    const emptied = createMidiClip(
      target,
      [createMidiNote(60, 0.1, 0.2, 90), createMidiNote(62, 0.5, 0.3, 90)], // abs 1.1–1.3, 1.5–1.8 inside [1,2]
      2,
      1,
      'EmptyAfter',
    )
    const outside = createMidiClip(
      target,
      [createMidiNote(64, 0.1, 0.4, 90)], // abs 2.1–2.5 outside
      1,
      2,
      'Outside',
    )
    const otherTrack = createMidiClip(other, [createMidiNote(67, 0.5, 0.5, 90)], 2, 1, 'Other')
    const result = removeNotesInPunchRange([emptied, outside, otherTrack], target, {
      startTime: 1,
      endTime: 2,
    })
    expect(result.removedNotes).toBe(2)
    expect(result.removedClips).toBe(1)
    expect(result.clips).toHaveLength(2)
    expect(result.clips.some((clip) => clip.id === emptied.id)).toBe(false)
    expect(result.clips.some((clip) => clip.id === outside.id)).toBe(true)
    expect(result.clips.some((clip) => clip.id === otherTrack.id)).toBe(true)
    expect(result.clips.find((clip) => clip.id === otherTrack.id)?.kind).toBe('midi')
  })

  it('returns unchanged copy for invalid or empty ranges', () => {
    const clip = createMidiClip('t', [createMidiNote(60, 0.1, 0.2, 90)], 1, 0, 'C')
    const invalid = removeNotesInPunchRange([clip], 't', { startTime: 2, endTime: 1 })
    expect(invalid.removedNotes).toBe(0)
    expect(invalid.clips).toEqual([clip])
    const missingTrack = removeNotesInPunchRange([clip], '', { startTime: 0, endTime: 1 })
    expect(missingTrack.clips).toEqual([clip])
    expect(missingTrack.removedNotes).toBe(0)
  })

  it('uses punch range length for take clip duration', () => {
    const take: PerformanceTake = {
      id: 'punch_take',
      targetTrackId: 't',
      preset: PERFORMANCE_PRESETS[0]!,
      events: [],
      tempo: 120,
      timeSig: '4/4',
      startTime: 2,
      createdAtSec: 1,
      durationSec: 0.6,
      punchRange: { startTime: 2, endTime: 3.5 },
    }
    expect(takeClipDuration(take, [createMidiNote(60, 0, 0.5, 90)])).toBe(1.5)
  })
})
