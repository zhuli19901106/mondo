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
    // v11 → v12 迁移默认：音频媒体补 kind/checksumAlgo；视觉域默认画布/空轨
    expect(project.media?.m1?.kind).toBe('audio')
    expect(project.media?.m1?.checksumAlgo).toBe('fnv1a32x2')
    expect(project.canvas).toEqual({
      width: 1920,
      height: 1080,
      frameRate: 30,
      sampleRate: 48000,
      colorSpace: 'sRGB',
      background: '#000000',
    })
    expect(project.visualTracks).toEqual([])
    expect(project.visualClips).toEqual([])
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
      expect(persisted.version).toBe(14)
      expect(persisted.media.m1).toMatchObject({
        id: 'm1',
        name: 'clip.wav',
        file: 'media/m1.wav',
        sampleRate: 44100,
        channels: 1,
        bitDepth: 16,
      })
      expect(persisted.media.m1?.duration).toBeCloseTo(2, 5)
      expect(persisted.media.m1?.kind).toBe('audio')
      expect(persisted.media.m1?.checksumAlgo).toBe('fnv1a32x2')
      expect(persisted.canvas).toEqual({
        width: 1920,
        height: 1080,
        frameRate: 30,
        sampleRate: 48000,
        colorSpace: 'sRGB',
        background: '#000000',
      })
      expect(persisted.visualTracks).toEqual([])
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

describe('R2-A schema v12 visual foundation fixture', () => {
  const v12Fixture = {
    version: 12,
    name: 'R2-A v12 fixture',
    sampleRate: 48000,
    tempo: 120,
    duration: 11,
    masterGain: 0.9,
    ui: { trackHeight: 'L', view: 'arrange', reverbBusEnabled: true, reverbBusLevel: 0.4 },
    snapping: { enabled: true, grid: true, clipEdges: true, playhead: true, gridDivision: 'beat' },
    favorites: ['view:zoomIn'],
    tracks: [
      {
        id: 't_audio',
        kind: 'audio',
        name: 'Audio',
        color: '#5db95d',
        gain: 1,
        pan: 0,
        muted: false,
        solo: false,
        clips: [
          {
            id: 'ac_source',
            mediaId: 'm_audio',
            name: 'tone.wav',
            startTime: 0,
            duration: 2,
            offset: 0,
            gain: 1,
          },
          {
            id: 'ac_extracted',
            mediaId: 'm_extracted',
            name: 'clip.mp4_audio.wav',
            startTime: 5,
            duration: 3,
            offset: 1,
            gain: 0.8,
            fadeIn: 0.1,
            fadeOut: 0.2,
          },
        ],
      },
      {
        id: 't_midi',
        kind: 'midi',
        name: 'MIDI',
        color: '#5a8fd0',
        gain: 1,
        pan: 0,
        muted: false,
        solo: false,
        clips: [],
      },
    ],
    midiClips: [],
    groups: [],
    canvas: {
      width: 1280,
      height: 720,
      frameRate: 30,
      sampleRate: 48000,
      colorSpace: 'sRGB',
      background: '#112233',
    },
    visualTracks: [
      {
        id: 'vt_top',
        kind: 'video',
        name: 'Overlay',
        color: '#e8923c',
        clips: [
          {
            id: 'vc_image',
            trackId: 'vt_top',
            kind: 'image',
            name: 'Logo',
            mediaId: 'm_image',
            startTime: 1,
            duration: 2.5,
            sourceIn: 0,
            color: '#ffcc00',
            locked: true,
            transform: {
              x: 120,
              y: -40,
              scale: 0.5,
              rotation: 15,
              anchorX: 0.5,
              anchorY: 0.5,
              opacity: 0.75,
              crop: { left: 0.1, top: 0.05, right: 0.1, bottom: 0.05 },
              flipX: true,
              flipY: false,
              fit: 'contain',
            },
          },
        ],
      },
      {
        id: 'vt_main',
        kind: 'video',
        name: 'Main',
        clips: [
          {
            id: 'vc_video',
            trackId: 'vt_main',
            kind: 'video',
            name: 'clip.mp4',
            mediaId: 'm_video',
            startTime: 0,
            duration: 4.5,
            sourceIn: 0.5,
            audio: { muted: true, gain: 0.8, fadeIn: 0.2, fadeOut: 0.3 },
            linkedAudioClipId: 'ac_extracted',
            transform: {
              x: 0,
              y: 0,
              scale: 1,
              rotation: 0,
              anchorX: 0.5,
              anchorY: 0.5,
              opacity: 1,
              crop: { left: 0, top: 0, right: 0, bottom: 0 },
              flipX: false,
              flipY: false,
              fit: 'contain',
            },
          },
          {
            id: 'vc_video_no_transform',
            trackId: 'vt_main',
            kind: 'video',
            name: 'NoTransform.mp4',
            mediaId: 'm_video',
            startTime: 5,
            duration: 2,
          },
        ],
      },
      {
        id: 'vt_empty',
        kind: 'video',
        name: 'Empty',
        clips: [],
      },
    ],
    media: {
      m_audio: {
        id: 'm_audio',
        kind: 'audio',
        file: 'media/m_audio.wav',
        name: 'tone.wav',
        duration: 2,
        sampleRate: 48000,
        channels: 2,
        bitDepth: 16,
        checksum: 'aaaaaaaaaaaaaaaa',
        checksumAlgo: 'fnv1a32x2',
        storage: 'managed',
        origin: { kind: 'recorded', createdAt: 123 },
      },
      m_extracted: {
        id: 'm_extracted',
        kind: 'audio',
        file: 'media/m_extracted.wav',
        name: 'clip.mp4_audio.wav',
        duration: 6,
        sampleRate: 48000,
        channels: 2,
        bitDepth: 16,
        checksum: 'bbbbbbbbbbbbbbbb',
        checksumAlgo: 'fnv1a32x2',
        storage: 'managed',
        origin: { kind: 'extracted', provider: 'ffmpeg', createdAt: 456 },
      },
      m_video: {
        id: 'm_video',
        kind: 'video',
        file: 'media/m_video.mp4',
        name: 'clip.mp4',
        duration: 5,
        sampleRate: 48000,
        channels: 2,
        bitDepth: 8,
        checksum: 'cccccccccccccccc',
        checksumAlgo: 'sha256',
        storage: 'managed',
        origin: { kind: 'imported' },
        video: {
          width: 1920,
          height: 1080,
          rotation: 0,
          pixelAspectRatio: 1,
          frameRate: 30,
          container: 'mp4',
          videoCodec: 'h264',
          audioCodec: 'aac',
          hasAudio: true,
          durationSec: 5,
          bitDepth: 8,
          colorPrimaries: 'bt709',
          colorTransfer: 'bt709',
          colorMatrix: 'bt709',
        },
      },
      m_image: {
        id: 'm_image',
        kind: 'image',
        file: 'media/m_image.png',
        name: 'logo.png',
        duration: 0,
        sampleRate: 0,
        channels: 0,
        checksum: 'dddddddddddddddd',
        checksumAlgo: 'sha256',
        storage: 'linked',
        linkedPath: 'D:\\assets\\logo.png',
        origin: { kind: 'imported', provider: 'local' },
        image: { width: 1024, height: 512, format: 'png', hasAlpha: true },
      },
      m_orphan: {
        id: 'm_orphan',
        kind: 'audio',
        file: 'media/m_orphan.wav',
        name: 'orphan.wav',
        duration: 1,
        sampleRate: 48000,
        channels: 2,
        bitDepth: 16,
      },
    },
  } as unknown as PersistedProject

  it('loads v12 visual/audio/media fields and flattens visual clips into runtime domain', () => {
    const loaded = fromPersisted(v12Fixture, {})
    const project = loaded.project

    expect(PROJECT_SCHEMA_VERSION).toBe(14)
    expect(project.canvas).toEqual({
      width: 1280,
      height: 720,
      frameRate: 30,
      sampleRate: 48000,
      colorSpace: 'sRGB',
      background: '#112233',
    })
    expect(project.visualTracks).toEqual([
      { id: 'vt_top', kind: 'video', name: 'Overlay', color: '#e8923c' },
      { id: 'vt_main', kind: 'video', name: 'Main' },
      { id: 'vt_empty', kind: 'video', name: 'Empty' },
    ])
    expect(project.visualClips.map((clip) => clip.id)).toEqual([
      'vc_image',
      'vc_video',
      'vc_video_no_transform',
    ])

    const imageClip = project.visualClips[0]!
    expect(imageClip.kind).toBe('image')
    expect(imageClip).toMatchObject({
      trackId: 'vt_top',
      mediaId: 'm_image',
      startTime: 1,
      duration: 2.5,
      sourceIn: 0,
      color: '#ffcc00',
      locked: true,
    })
    expect(imageClip.audio).toBeUndefined()
    expect(imageClip.transform).toEqual({
      x: 120,
      y: -40,
      scale: 0.5,
      rotation: 15,
      anchorX: 0.5,
      anchorY: 0.5,
      opacity: 0.75,
      crop: { left: 0.1, top: 0.05, right: 0.1, bottom: 0.05 },
      flipX: true,
      flipY: false,
      fit: 'contain',
    })

    const videoClip = project.visualClips[1]!
    expect(videoClip).toMatchObject({
      kind: 'video',
      sourceIn: 0.5,
      linkedAudioClipId: 'ac_extracted',
      audio: { muted: true, gain: 0.8, fadeIn: 0.2, fadeOut: 0.3 },
    })

    const defaultClip = project.visualClips[2]!
    expect(defaultClip.sourceIn).toBe(0)
    expect(defaultClip.transform).toEqual({
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
      anchorX: 0.5,
      anchorY: 0.5,
      opacity: 1,
      crop: { left: 0, top: 0, right: 0, bottom: 0 },
      flipX: false,
      flipY: false,
      fit: 'contain',
    })
    expect(defaultClip.audio).toEqual({ muted: false, gain: 1 })

    expect(project.media?.m_video).toMatchObject({
      id: 'm_video',
      kind: 'video',
      file: 'media/m_video.mp4',
      duration: 5,
      sampleRate: 48000,
      channels: 2,
      bitDepth: 8,
      checksumAlgo: 'sha256',
      storage: 'managed',
      origin: { kind: 'imported' },
      video: {
        width: 1920,
        height: 1080,
        rotation: 0,
        pixelAspectRatio: 1,
        frameRate: 30,
        container: 'mp4',
        videoCodec: 'h264',
        audioCodec: 'aac',
        hasAudio: true,
        durationSec: 5,
        bitDepth: 8,
        colorPrimaries: 'bt709',
        colorTransfer: 'bt709',
        colorMatrix: 'bt709',
      },
    })
    expect(project.media?.m_image).toMatchObject({
      id: 'm_image',
      kind: 'image',
      duration: 0,
      sampleRate: 0,
      channels: 0,
      checksumAlgo: 'sha256',
      storage: 'linked',
      linkedPath: 'D:\\assets\\logo.png',
      origin: { kind: 'imported', provider: 'local' },
      image: { width: 1024, height: 512, format: 'png', hasAlpha: true },
    })
    expect(project.media?.m_extracted?.origin).toEqual({
      kind: 'extracted',
      provider: 'ffmpeg',
      createdAt: 456,
    })
    expect(project.clips.map((clip) => clip.id)).toEqual(['ac_source', 'ac_extracted'])
    expect(project.media?.m_orphan?.kind).toBe('audio')
  })

  it('re-saves v12 visual tracks nested, prunes unreferenced media and roundtrips', () => {
    const loaded = fromPersisted(v12Fixture, {})
    const persisted = toPersisted(loaded.project, {})
    expect(persisted.version).toBe(14)
    expect(persisted.duration).toBe(8)
    expect(persisted.canvas).toEqual(loaded.project.canvas)
    expect(persisted.visualTracks?.map((track) => track.id)).toEqual([
      'vt_top',
      'vt_main',
      'vt_empty',
    ])
    expect(persisted.visualTracks?.[0]?.clips.map((clip) => clip.id)).toEqual(['vc_image'])
    expect(persisted.visualTracks?.[1]?.clips.map((clip) => clip.id)).toEqual([
      'vc_video',
      'vc_video_no_transform',
    ])
    expect(persisted.visualTracks?.[2]?.clips).toEqual([])
    expect(persisted.media.m_orphan).toBeUndefined()
    expect(Object.keys(persisted.media).sort()).toEqual([
      'm_audio',
      'm_extracted',
      'm_image',
      'm_video',
    ])
    expect(persisted.media.m_video?.kind).toBe('video')
    expect(persisted.media.m_image?.linkedPath).toBe('D:\\assets\\logo.png')
    expect(persisted.media.m_audio?.checksumAlgo).toBe('fnv1a32x2')

    const reloaded = fromPersisted(persisted, {})
    expect(reloaded.project.canvas).toEqual(loaded.project.canvas)
    expect(reloaded.project.visualTracks).toEqual(loaded.project.visualTracks)
    expect(reloaded.project.visualClips).toEqual(loaded.project.visualClips)
    expect(reloaded.project.media).toEqual(persisted.media)
    expect(reloaded.project.media).not.toHaveProperty('m_orphan')
    expect(reloaded.project.clips.map((clip) => clip.id)).toEqual(['ac_source', 'ac_extracted'])
    expect(reloaded.project.tracks.map((track) => track.id)).toEqual(['t_audio', 't_midi'])
  })
})
