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
import { encodeWavFromBuffer, type WavSourceBuffer } from '../../audio/wavEncoder'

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

  it('roundtrips seeds and chord track', () => {
    const project = createProject()
    project.seeds = [
      {
        id: 'seed_1',
        name: '草稿 1',
        duration: 1.4,
        createdAt: 123,
        notes: [createMidiNote(60, 0, 0.4), createMidiNote(64, 0.5, 0.4)],
      },
    ]
    project.chords = [
      { id: 'chord_1', startTime: 0, duration: 2.5, symbol: 'C' },
      { id: 'chord_2', startTime: 2.5, duration: 2.5, symbol: 'Am7' },
    ]
    const persisted = toPersisted(project, {})
    expect(persisted.seeds).toHaveLength(1)
    expect(persisted.chords).toHaveLength(2)
    const loaded = fromPersisted(persisted, {})
    expect(loaded.project.seeds?.[0]?.name).toBe('草稿 1')
    expect(loaded.project.seeds?.[0]?.notes.map((n) => n.pitch)).toEqual([60, 64])
    expect(loaded.project.chords?.map((c) => c.symbol)).toEqual(['C', 'Am7'])
  })

  it('roundtrips track automation and migrates v8 to v9', () => {
    const project = createProject()
    const track = createTrack(0, 'midi', 'AutoTrack')
    track.automation = [
      {
        parameter: 'volume',
        points: [
          { timeSec: 1, value: 0.8 },
          { timeSec: 0, value: 0.4 },
        ],
      },
      {
        parameter: 'pan',
        points: [{ timeSec: 0.5, value: 0.5 }],
      },
    ]
    project.tracks.push(track)
    const persisted = toPersisted(project, {})
    expect(persisted.version).toBe(PROJECT_SCHEMA_VERSION)
    expect(persisted.version).toBe(14)
    expect(persisted.tracks[0]!.automation).toEqual([
      {
        parameter: 'volume',
        points: [
          { timeSec: 0, value: 0.4 },
          { timeSec: 1, value: 0.8 },
        ],
      },
      { parameter: 'pan', points: [{ timeSec: 0.5, value: 0.5 }] },
    ])
    const loaded = fromPersisted(persisted, {})
    expect(loaded.project.tracks[0]?.automation).toEqual(persisted.tracks[0]!.automation)

    // old v8 project without automation loads with undefined automation (no hidden fields)
    const old = createProject()
    const oldTrack = createTrack(0, 'audio', 'Old')
    old.tracks.push(oldTrack)
    const oldPersisted = toPersisted(old, {})
    oldPersisted.version = 8
    delete oldPersisted.tracks[0]!.automation
    const migrated = fromPersisted(oldPersisted, {})
    expect(migrated.project.tracks[0]?.automation).toBeUndefined()
    expect(migrated.project.masterGain).toBe(1)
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

  it('roundtrips per-track audio input device and migrates v9 to v10', () => {
    const project = createProject()
    const track = createTrack(0, 'audio', 'Mic')
    track.inputDeviceId = 'stereo-mix-device-id'
    project.tracks.push(track)
    const persisted = toPersisted(project, {})
    expect(persisted.version).toBe(14)
    expect(persisted.version).toBe(PROJECT_SCHEMA_VERSION)
    expect(persisted.tracks[0]!.inputDeviceId).toBe('stereo-mix-device-id')
    expect(fromPersisted(persisted, {}).project.tracks[0]?.inputDeviceId).toBe(
      'stereo-mix-device-id',
    )

    const oldProject = createProject()
    oldProject.tracks.push(createTrack(0, 'audio', 'Old Mic'))
    const old = toPersisted(oldProject, {})
    old.version = 9
    delete old.tracks[0]!.inputDeviceId
    const migrated = fromPersisted(old, {})
    expect(migrated.project.tracks[0]?.inputDeviceId).toBeUndefined()
  })

  it('roundtrips v11 SourceMedia metadata, prunes unreferenced media and preserves missing placeholders', () => {
    const project = createProject()
    const track = createTrack(0, 'audio', 'Media')
    project.tracks.push(track)
    project.clips.push(createClip(track.id, 'clip.wav', 'm1', 0.5))
    project.media = {
      m1: {
        id: 'm1',
        kind: 'audio',
        name: 'orig.wav',
        file: 'media/m1.wav',
        duration: 0.5,
        sampleRate: 48000,
        channels: 2,
        bitDepth: 16,
        checksum: 'old',
      },
      orphan: {
        id: 'orphan',
        kind: 'audio',
        name: 'orphan.wav',
        file: 'media/orphan.wav',
        duration: 1,
        sampleRate: 48000,
        channels: 2,
        bitDepth: 16,
        checksum: 'orphan',
      },
    }
    const samples = Float32Array.from([0.25, -0.25])
    const source: WavSourceBuffer = {
      numberOfChannels: 1,
      sampleRate: 44100,
      length: samples.length,
      getChannelData: () => samples,
    }
    const wav = encodeWavFromBuffer(source)
    const persisted = toPersisted(project, {
      m1: { mediaId: 'm1', name: 'original.wav', buffer: wav },
    })
    expect(persisted.version).toBe(14)
    expect(persisted.media.m1).toMatchObject({
      id: 'm1',
      name: 'original.wav',
      file: 'media/m1.wav',
      sampleRate: 44100,
      channels: 1,
      bitDepth: 16,
    })
    expect(persisted.media.m1?.duration).toBeCloseTo(2 / 44100, 6)
    expect(persisted.media.m1?.checksum).toMatch(/^[0-9a-f]{16}$/)
    expect(persisted.media.orphan).toBeUndefined()
    expect(persisted.tracks[0]!.clips[0]!.mediaId).toBe('m1')
    const reloaded = fromPersisted(persisted, {})
    expect(reloaded.project.media).toEqual(persisted.media)
    expect(reloaded.project.clips[0]?.kind === 'audio' ? reloaded.project.clips[0].filePath : '').toBe('m1')

    // 缺失 buffer 时保留 runtime 媒体元数据占位，仍清理未引用 orphan
    const missingBuffer = toPersisted(project, {})
    expect(missingBuffer.media.m1).toMatchObject({
      id: 'm1',
      name: 'orig.wav',
      file: 'media/m1.wav',
      duration: 0.5,
      sampleRate: 48000,
      channels: 2,
      bitDepth: 16,
    })
    expect(missingBuffer.media.orphan).toBeUndefined()
  })
})
