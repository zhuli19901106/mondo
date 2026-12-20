import { describe, expect, it } from 'vitest'
import { decideMidiPermission } from '../midiPermission'

describe('decideMidiPermission (main process policy)', () => {
  it('gates both MIDI permission names by the user preference (Electron 31 sends midiSysex for sysex:false)', () => {
    expect(decideMidiPermission('midi', true)).toBe('allow')
    expect(decideMidiPermission('midi', false)).toBe('deny-disabled')
    expect(decideMidiPermission('midiSysex', true)).toBe('allow')
    expect(decideMidiPermission('midiSysex', false)).toBe('deny-disabled')
  })

  it('leaves unrelated permissions alone', () => {
    expect(decideMidiPermission('media', true)).toBe('not-midi')
    expect(decideMidiPermission('notifications', false)).toBe('not-midi')
  })
})
