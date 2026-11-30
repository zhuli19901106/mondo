import { describe, expect, it } from 'vitest'
import {
  PROJECT_SCHEMA_VERSION,
  fromPersisted,
  toPersisted,
  type PersistedProject,
} from '../schema'
import {
  createClip,
  createMidiClip,
  createMidiNote,
  createProject,
  createTrack,
} from '../../audio/Clip'

describe('project schema', () => {
  it('roundtrips masterGain and clip fades', () => {
    const project = createProject()
    const track = createTrack(0, 'audio', 'Audio')
    project.tracks.push(track)
    const clip = {
      ...createClip(track.id, 'a.wav', 'a.wav', 4),
      fadeIn: 0.5,
      fadeOut: 0.25,
    }
    project.clips.push(clip)
    project.masterGain = 0.75
    project.name = 'Test'

    const persisted = toPersisted(project, {})
    expect(persisted.version).toBe(PROJECT_SCHEMA_VERSION)
    expect(persisted.masterGain).toBe(0.75)
    expect(persisted.tracks[0]!.clips[0]!.fadeIn).toBe(0.5)
    expect(persisted.tracks[0]!.clips[0]!.fadeOut).toBe(0.25)

    const loaded = fromPersisted(persisted, {})
    expect(loaded.project.masterGain).toBe(0.75)
    expect(loaded.project.clips[0]).toMatchObject({ fadeIn: 0.5, fadeOut: 0.25 })
  })

  it('keeps midi clips through roundtrip', () => {
    const project = createProject()
    const track = createTrack(0, 'midi', 'MIDI')
    project.tracks.push(track)
    project.clips.push(
      createMidiClip(track.id, [createMidiNote(60, 0, 1)], 4, 0, 'M'),
    )
    const persisted = toPersisted(project, {})
    const loaded = fromPersisted(persisted, {})
    const midi = loaded.project.clips.find((c) => c.kind === 'midi')
    expect(midi).toBeTruthy()
    expect(midi!.kind === 'midi' && midi!.notes.length).toBe(1)
  })

  it('uses the provided mediaId map instead of raw file paths', () => {
    const project = createProject()
    const track = createTrack(0, 'audio', 'Audio')
    project.tracks.push(track)
    project.clips.push(createClip(track.id, 'a.wav', 'C:\\Users\\me\\a.wav', 4))
    const persisted = toPersisted(project, {}, {
      mediaIdMap: { 'C:\\Users\\me\\a.wav': 'm000_a' },
    })
    expect(persisted.tracks[0]!.clips[0]!.mediaId).toBe('m000_a')
  })

  it('roundtrips metronome pattern and sound', () => {
    const project = createProject()
    project.metronomeEnabled = true
    project.metronomeMuted = true
    project.metronomePattern = ['strong', 'weak', 'subdivision', 'none']
    project.metronomeSound = 'africa1'
    project.metronomeGain = 0.8

    const persisted = toPersisted(project, {})
    const loaded = fromPersisted(persisted, {})
    expect(loaded.project.metronomeEnabled).toBe(true)
    expect(loaded.project.metronomeMuted).toBe(true)
    expect(loaded.project.metronomePattern).toEqual([
      'strong',
      'weak',
      'subdivision',
      'none',
    ])
    expect(loaded.project.metronomeSound).toBe('africa1')
    expect(loaded.project.metronomeGain).toBe(0.8)
  })

  it('roundtrips track effects', () => {
    const project = createProject()
    const track = createTrack(0, 'audio', 'Audio')
    track.effects = [
      {
        id: 'fx_eq',
        type: 'eq',
        enabled: true,
        params: { lowFreq: 100, lowGain: 3, highFreq: 8000, highGain: -4 },
      },
    ]
    project.tracks.push(track)
    const persisted = toPersisted(project, {})
    expect(persisted.tracks[0]!.effects).toHaveLength(1)
    const loaded = fromPersisted(persisted, {})
    expect(loaded.project.tracks[0]?.effects?.[0]?.type).toBe('eq')
    expect(loaded.project.tracks[0]?.effects?.[0]?.params.lowGain).toBe(3)
  })

  it('migrates a v7 project to v8', () => {    const v7: PersistedProject = {
      version: 7,
      name: 'Old',
      sampleRate: 44100,
      tempo: 120,
      duration: 0,
      media: {},
      tracks: [],
      midiClips: [],
      groups: [],
      timeSignature: '4/4',
      key: { root: 'C', mode: 'major' },
      metronomeEnabled: false,
    }
    const loaded = fromPersisted(v7, {})
    expect(loaded.project.masterGain).toBe(1)
  })
})
