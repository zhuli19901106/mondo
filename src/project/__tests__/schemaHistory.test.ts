import { describe, expect, it } from 'vitest'
import {
  PROJECT_SCHEMA_VERSION,
  fromPersisted,
  toPersisted,
  type PersistedProject,
} from '../schema'

/**
 * 历史 schema fixture 迁移矩阵：v1..v11 的显式最小 fixture 均可加载到当前版本，
 * 旧字段缺失时填默认值，已有字段不被迁移丢弃；迁移后保存再次加载保持字段一致。
 */
function makeLegacyFixture(version: number): PersistedProject {
  const audioTrack: Record<string, unknown> = {
    id: 't_audio',
    name: 'Audio',
    color: '#5db95d',
    gain: 0.8,
    pan: 0.1,
    muted: false,
    solo: false,
    armed: true,
    effects: [],
    clips: [
      {
        id: 'c1',
        mediaId: 'm1',
        name: 'clip.wav',
        startTime: 0,
        duration: 2,
        offset: 0,
        gain: 1,
        ...(version >= 8 ? { fadeIn: 0.1, fadeOut: 0.2 } : {}),
      },
    ],
  }
  if (version >= 2) audioTrack.kind = 'audio'
  if (version >= 4) {
    audioTrack.effects = [{ id: 'fx1', type: 'gain', enabled: true, params: { gain: 0.5 } }]
    audioTrack.sends = { reverb: 0.2 }
  }
  if (version >= 6) {
    audioTrack.instrument = { source: 'built-in:sawtooth', program: 82, name: 'Saw Lead' }
  }
  if (version >= 9) {
    audioTrack.automation = [
      { parameter: 'volume', points: [{ timeSec: 1, value: 0.5 }] },
    ]
  }
  if (version >= 10) audioTrack.inputDeviceId = 'usb-mic-device-id'

  const tracks: Array<Record<string, unknown>> = [audioTrack]
  if (version >= 2) {
    tracks.push({
      id: 't_midi',
      kind: 'midi',
      name: 'MIDI',
      color: '#5a8fd0',
      gain: 1,
      pan: 0,
      muted: false,
      solo: false,
      clips: [],
    })
  }

  const fixture: Record<string, unknown> = {
    version,
    name: `Legacy v${version}`,
    sampleRate: 44100,
    tempo: 96,
    duration: 2,
    media: {
      m1:
        version >= 11
          ? {
              id: 'm1',
              file: 'media/m1.wav',
              name: 'clip.wav',
              duration: 2,
              sampleRate: 44100,
              channels: 1,
              bitDepth: 16,
              checksum: 'deadbeef00000001',
            }
          : {
              file: 'media/m1.wav',
              name: 'clip.wav',
              sampleRate: 44100,
              numChannels: 1,
              length: 176444,
            },
    },
    tracks,
    midiClips:
      version >= 2
        ? [
            {
              trackId: 't_midi',
              clip: {
                id: 'mc1',
                name: 'Legacy MIDI',
                startTime: 0,
                duration: 4,
                notes: [
                  { id: 'n1', pitch: 60, velocity: 90, startSec: 0, durationSec: 1 },
                ],
              },
            },
          ]
        : undefined,
  }
  if (version >= 3) {
    fixture.groups = [{ id: 'g1', name: 'Group 1', clipIds: ['c1'] }]
  }
  if (version >= 5) {
    fixture.ui = { trackHeight: 'L', view: 'mixer' }
    fixture.snapping = {
      grid: false,
      clipEdges: true,
      playhead: true,
      gridDivision: 'beat',
    }
    fixture.favorites = ['view:zoomIn']
  }
  if (version >= 7) {
    fixture.timeSignature = '3/4'
    fixture.key = { root: 'D', mode: 'minor' }
    fixture.metronomeEnabled = true
    fixture.metronomeMuted = false
    fixture.metronomePattern = ['strong', 'weak', 'weak']
    fixture.metronomeSound = 'africa1'
    fixture.metronomeGain = 0.7
  }
  if (version >= 8) fixture.masterGain = 0.75
  return fixture as unknown as PersistedProject
}

describe('project schema legacy fixture migration matrix (v1..v11)', () => {
  const versions = Array.from({ length: 11 }, (_, index) => index + 1)

  it.each(versions)('loads v%i fixture to current schema with defaults and preserved fields', (version) => {
    const raw = makeLegacyFixture(version)
    const loaded = fromPersisted(raw, {})
    const project = loaded.project

    expect(project.name).toBe(`Legacy v${version}`)
    expect(project.tempo).toBe(96)
    expect(project.sampleRate).toBe(44100)
    expect(project.tracks.length).toBe(version >= 2 ? 2 : 1)
    const audioTrack = project.tracks.find((track) => track.id === 't_audio')
    expect(audioTrack?.kind).toBe('audio')
    expect(audioTrack?.gain).toBe(0.8)
    expect(audioTrack?.pan).toBe(0.1)
    expect(audioTrack?.armed).toBe(true)
    expect(audioTrack?.effects).toEqual(
      version >= 4
        ? [{ id: 'fx1', type: 'gain', enabled: true, params: { gain: 0.5 } }]
        : [],
    )
    expect(audioTrack?.sends).toEqual(version >= 4 ? { reverb: 0.2 } : undefined)
    expect(audioTrack?.instrument).toEqual(
      version >= 6
        ? { source: 'built-in:sawtooth', program: 82, name: 'Saw Lead' }
        : undefined,
    )
    expect(audioTrack?.automation).toEqual(
      version >= 9
        ? [{ parameter: 'volume', points: [{ timeSec: 1, value: 0.5 }] }]
        : undefined,
    )
    expect(audioTrack?.inputDeviceId).toBe(
      version >= 10 ? 'usb-mic-device-id' : undefined,
    )

    const audioClip = project.clips.find((clip) => clip.id === 'c1')
    expect(audioClip?.kind).toBe('audio')
    expect(audioClip?.kind === 'audio' ? audioClip.filePath : undefined).toBe('m1')
    expect(project.media?.m1).toMatchObject({
      id: 'm1',
      name: 'clip.wav',
      file: 'media/m1.wav',
      sampleRate: 44100,
      channels: 1,
      bitDepth: 16,
    })
    expect(project.media?.m1?.duration).toBeCloseTo(2, 5)
    expect(project.media?.m1?.checksum).toBe(
      version >= 11 ? 'deadbeef00000001' : undefined,
    )
    expect(audioClip?.duration).toBe(2)
    expect(audioClip && audioClip.kind === 'audio' ? audioClip.fadeIn : undefined).toBe(
      version >= 8 ? 0.1 : undefined,
    )
    if (version >= 2) {
      const midiClip = project.clips.find((clip) => clip.id === 'mc1')
      expect(midiClip?.kind).toBe('midi')
      expect(midiClip?.kind === 'midi' ? midiClip.notes[0]?.pitch : undefined).toBe(60)
      expect(project.tracks.find((track) => track.id === 't_midi')?.kind).toBe('midi')
    } else {
      expect(project.clips.some((clip) => clip.kind === 'midi')).toBe(false)
    }

    expect(loaded.ui.trackHeight).toBe(version >= 5 ? 'L' : 'M')
    expect(loaded.ui.view).toBe(version >= 5 ? 'mixer' : 'arrange')
    expect(loaded.snapping.grid).toBe(version >= 5 ? false : true)
    expect(loaded.snapping.gridDivision).toBe(version >= 5 ? 'beat' : 'sixteenth')
    expect(loaded.favorites).toEqual(version >= 5 ? ['view:zoomIn'] : [])
    expect(project.masterGain).toBe(version >= 8 ? 0.75 : 1)
    expect(project.timeSignature).toBe(version >= 7 ? '3/4' : '4/4')
    expect(project.key).toEqual(version >= 7 ? { root: 'D', mode: 'minor' } : { root: 'C', mode: 'major' })
    expect(project.metronomeEnabled).toBe(version >= 7 ? true : false)
    expect(project.metronomeSound).toBe(version >= 7 ? 'africa1' : 'beep')
    expect(project.metronomeGain).toBe(version >= 7 ? 0.7 : 0.6)
    expect(project.groups?.map((group) => group.id)).toEqual(version >= 3 ? ['g1'] : [])
  })

  it('re-saves migrated legacy fixtures as current schema and roundtrips', () => {
    for (const version of versions) {
      const loaded = fromPersisted(makeLegacyFixture(version), {})
      const persisted = toPersisted(loaded.project, {})
      expect(persisted.version).toBe(PROJECT_SCHEMA_VERSION)
      expect(persisted.version).toBe(11)
      expect(persisted.media.m1).toMatchObject({
        id: 'm1',
        name: 'clip.wav',
        file: 'media/m1.wav',
        sampleRate: 44100,
        channels: 1,
        bitDepth: 16,
      })
      expect(persisted.media.m1?.duration).toBeCloseTo(2, 5)
      expect(persisted.media.m1?.checksum).toBe(
        version >= 11 ? 'deadbeef00000001' : undefined,
      )
      const reloaded = fromPersisted(persisted, {})
      expect(reloaded.project.name).toBe(loaded.project.name)
      expect(reloaded.project.media?.m1).toEqual(persisted.media.m1)
      expect(reloaded.project.tracks.map((track) => track.id)).toEqual(
        loaded.project.tracks.map((track) => track.id),
      )
      expect(reloaded.project.clips.map((clip) => clip.id)).toEqual(
        loaded.project.clips.map((clip) => clip.id),
      )
      expect(reloaded.project.masterGain).toBe(loaded.project.masterGain)
      expect(reloaded.project.tracks.find((track) => track.id === 't_audio')?.inputDeviceId).toBe(
        version >= 10 ? 'usb-mic-device-id' : undefined,
      )
    }
  })
})
