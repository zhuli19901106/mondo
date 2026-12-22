import { describe, expect, it } from 'vitest'
import {
  allocateSourceMediaId,
  applyRelinkToClips,
  collectAudioMediaRefs,
  collectReferencedMediaIds,
  collectUnreferencedSourceMedia,
  computeMediaChecksum,
  createSourceMediaEntry,
  findMissingMediaRefs,
  findSourceMediaByChecksum,
  mediaDisplayName,
  normalizeSourceMediaEntry,
  normalizeSourceMediaTable,
  parseWavMetadata,
  pruneUnreferencedMedia,
} from '../mediaModel'
import type { AnyClip, AudioClip, AudioTrack, SourceMedia } from '../../audio/Clip'
import { encodeWavFromBuffer } from '../../audio/wavEncoder'

function audioClip(partial: Partial<AudioClip> & { id: string; filePath: string }): AudioClip {
  return {
    kind: 'audio',
    trackId: 't1',
    name: partial.name ?? partial.id,
    startTime: 0,
    duration: 1,
    offset: 0,
    gain: 1,
    ...partial,
  }
}

const midiClip: AnyClip = {
  kind: 'midi',
  id: 'm1',
  trackId: 'tm',
  name: 'midi',
  startTime: 0,
  duration: 1,
  notes: [],
}

describe('R1-A media model pure helpers', () => {
  it('collects audio media refs grouped by mediaId and filters midi/empty paths', () => {
    const clips: AnyClip[] = [
      audioClip({ id: 'a1', filePath: 'm001_a.wav', name: 'A' }),
      audioClip({ id: 'a2', filePath: 'm001_a.wav', name: 'A copy' }),
      audioClip({ id: 'a3', filePath: 'm002_b.wav', name: 'B' }),
      audioClip({ id: 'a4', filePath: '   ', name: 'blank' }),
      midiClip,
    ]
    expect(collectAudioMediaRefs(clips)).toEqual([
      { mediaId: 'm001_a.wav', name: 'A', clipIds: ['a1', 'a2'] },
      { mediaId: 'm002_b.wav', name: 'B', clipIds: ['a3'] },
    ])
    expect(mediaDisplayName({ mediaId: 'm1', name: '  ', clipIds: [] })).toBe('m1')
    expect(mediaDisplayName({ mediaId: 'm1', name: 'Tone', clipIds: [] })).toBe('Tone')
  })

  it('finds missing media refs by buffer availability', () => {
    const clips: AnyClip[] = [
      audioClip({ id: 'a1', filePath: 'm1', name: 'Missing A' }),
      audioClip({ id: 'a2', filePath: 'm1', name: 'Missing A2' }),
      audioClip({ id: 'b1', filePath: 'm2', name: 'Present B' }),
      midiClip,
    ]
    expect(
      findMissingMediaRefs(clips, (clip) => clip.filePath === 'm2'),
    ).toEqual([{ mediaId: 'm1', name: 'Missing A', clipIds: ['a1', 'a2'] }])
    expect(findMissingMediaRefs(clips, () => true)).toEqual([])
    expect(findMissingMediaRefs([], () => false)).toEqual([])
  })

  it('applies relink buffer to every referencing clip, keeps offset and clamps duration', () => {
    const clips: AnyClip[] = [
      audioClip({ id: 'a1', filePath: 'm1', duration: 2, offset: 0.5 }),
      audioClip({ id: 'a2', filePath: 'm1', duration: 1, offset: 1 }),
      audioClip({ id: 'b1', filePath: 'm2', duration: 1 }),
      midiClip,
    ]
    const buffer = { duration: 2 } as unknown as AudioBuffer
    const result = applyRelinkToClips(clips, 'm1', buffer)
    expect(result.clipIds).toEqual(['a1', 'a2'])
    expect(result.clips[0]).toMatchObject({ id: 'a1', buffer, duration: 1.5 })
    expect(result.clips[1]).toMatchObject({ id: 'a2', buffer, duration: 1 })
    expect(result.clips[2]).toBe(clips[2])
    expect(result.clips[3]).toBe(midiClip)
    // 输入不修改
    expect((clips[0] as AudioClip).buffer).toBeUndefined()
    // 替换缓冲短于 offset → 最小 0.001
    const short = applyRelinkToClips(clips, 'm1', { duration: 0.4 } as unknown as AudioBuffer)
    expect((short.clips[0] as AudioClip).duration).toBe(0.001)
  })
})

describe('R1-B SourceMedia model pure helpers', () => {
  it('parses 16/24-bit WAV metadata and computes stable checksums', () => {
    const samples = Float32Array.from([0, 0.25, -0.25, 0.5])
    const source = {
      numberOfChannels: 1,
      sampleRate: 44100,
      length: samples.length,
      getChannelData: () => samples,
    }
    const wav16 = encodeWavFromBuffer(source)
    expect(parseWavMetadata(wav16)).toEqual({
      duration: 4 / 44100,
      sampleRate: 44100,
      channels: 1,
      bitDepth: 16,
    })
    const wav24 = encodeWavFromBuffer(source, { bitDepth: 24 })
    expect(parseWavMetadata(wav24)).toMatchObject({
      sampleRate: 44100,
      channels: 1,
      bitDepth: 24,
    })
    expect(parseWavMetadata(new ArrayBuffer(4))).toBeNull()
    expect(parseWavMetadata(new Uint8Array(64))).toBeNull()
    const checksum = computeMediaChecksum(wav16)
    expect(checksum).toMatch(/^[0-9a-f]{16}$/)
    expect(computeMediaChecksum(new Uint8Array(wav16))).toBe(checksum)
    expect(computeMediaChecksum(wav24)).not.toBe(checksum)
  })

  it('allocates stable media ids, reuses checksum matches and builds entries', () => {
    expect(allocateSourceMediaId('m_safe', new Set())).toBe('m_safe')
    expect(allocateSourceMediaId('m_safe', new Set(['m_safe']), 'abcdef0123456789')).toBe(
      'm_safe_abcdef01',
    )
    expect(allocateSourceMediaId('C:\\Music\\dup take.wav', new Set())).toBe('m_dup_take')
    expect(allocateSourceMediaId('C:\\Music\\dup take.wav', new Set(['m_dup_take']))).toBe(
      'm_dup_take_2',
    )
    const entry = createSourceMediaEntry(
      'm1',
      'Tone A',
      { duration: 1.5, sampleRate: 48000, numberOfChannels: 2 } as AudioBuffer,
      '0000000000000001',
    )
    expect(entry).toEqual({
      id: 'm1',
      name: 'Tone A',
      file: 'media/m1.wav',
      duration: 1.5,
      sampleRate: 48000,
      channels: 2,
      bitDepth: 16,
      checksum: '0000000000000001',
    })
    const table: Record<string, SourceMedia> = { m1: entry }
    expect(findSourceMediaByChecksum(table, '0000000000000001')?.id).toBe('m1')
    expect(findSourceMediaByChecksum(table, 'missing')).toBeNull()
    expect(findSourceMediaByChecksum(undefined, 'x')).toBeNull()
  })

  it('normalizes legacy v10 media entries with inferred duration/metadata', () => {
    const normalized = normalizeSourceMediaEntry(
      {
        file: 'media/m1.wav',
        name: 'clip.wav',
        sampleRate: 44100,
        numChannels: 1,
        length: 176444,
      },
      'm1',
      48000,
    )
    expect(normalized).toEqual({
      id: 'm1',
      name: 'clip.wav',
      file: 'media/m1.wav',
      duration: 2,
      sampleRate: 44100,
      channels: 1,
      bitDepth: 16,
    })
    expect(
      normalizeSourceMediaEntry(
        { id: 'm2', file: 'media/m2.wav', name: 'X', sampleRate: 48000, channels: 2, bitDepth: 24, checksum: 'c' },
        'ignored-key',
        48000,
      ),
    ).toMatchObject({ id: 'm2', channels: 2, bitDepth: 24, checksum: 'c' })
    const emptyNormalized = normalizeSourceMediaEntry(null, 'fallback', 0)
    expect(emptyNormalized).toMatchObject({
      id: 'fallback',
      file: 'media/fallback.wav',
      name: 'fallback.wav',
      sampleRate: 48000,
      channels: 2,
      bitDepth: 16,
      duration: 0,
    })
    expect(normalizeSourceMediaTable({ m: { name: 'n' }, '': { name: 'empty' } }, 44100)).toEqual({
      m: expect.objectContaining({ id: 'm', sampleRate: 44100 }),
    })
  })

  it('identifies and prunes unreferenced media while preserving sampler references', () => {
    const media: Record<string, SourceMedia> = {
      m1: createSourceMediaEntry('m1', 'A', { duration: 1, sampleRate: 48000, numberOfChannels: 2 } as AudioBuffer),
      m2: createSourceMediaEntry('m2', 'B', { duration: 1, sampleRate: 48000, numberOfChannels: 2 } as AudioBuffer),
      unused: createSourceMediaEntry('unused', 'U', { duration: 1, sampleRate: 48000, numberOfChannels: 2 } as AudioBuffer),
    }
    const clips: AnyClip[] = [audioClip({ id: 'a1', filePath: 'm1' }), midiClip]
    const samplerTrack = {
      id: 'tm',
      kind: 'midi' as const,
      name: 'Sampler',
      color: '#000',
      gain: 1,
      pan: 0,
      muted: false,
      solo: false,
      sampler: { sampleFile: 'm2.wav', sampleMediaId: 'm2' },
    } as unknown as AudioTrack
    expect(Array.from(collectReferencedMediaIds(clips, [samplerTrack])).sort()).toEqual(['m1', 'm2'])
    expect(collectUnreferencedSourceMedia(media, clips, [samplerTrack]).map((m) => m.id)).toEqual([
      'unused',
    ])
    expect(Object.keys(pruneUnreferencedMedia(media, clips, [samplerTrack])).sort()).toEqual([
      'm1',
      'm2',
    ])
    expect(pruneUnreferencedMedia(undefined, clips)).toEqual({})
    expect(collectUnreferencedSourceMedia(undefined, clips)).toEqual([])
  })
})
