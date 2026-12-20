import { describe, expect, it } from 'vitest'
import type { DesktopCapturerSource } from 'electron'
import { selectLoopbackStreams } from '../displayMedia'

const fakeSource = (id: string) =>
  ({
    id,
    name: id,
    thumbnail: {},
    display_id: '',
    appIcon: null,
  }) as unknown as DesktopCapturerSource

describe('system audio loopback stream selection', () => {
  it('selects first screen with loopback audio on Windows only', () => {
    const sources = [fakeSource('screen:1:0'), fakeSource('screen:2:0')]
    const win = selectLoopbackStreams(sources, 'win32')
    expect(win.video?.id).toBe('screen:1:0')
    expect(win.audio).toBe('loopback')
    expect(selectLoopbackStreams(sources, 'darwin')).toEqual({})
    expect(selectLoopbackStreams(sources, 'linux')).toEqual({})
  })

  it('returns empty selection when no sources are available', () => {
    expect(selectLoopbackStreams([], 'win32')).toEqual({})
    expect(selectLoopbackStreams(null, 'win32')).toEqual({})
  })
})
