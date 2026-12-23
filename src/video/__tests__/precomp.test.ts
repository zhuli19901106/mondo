import { describe, expect, it } from 'vitest'
import {
  createDefaultCanvas,
  createVisualClip,
  createVisualTrack,
  normalizePrecomps,
  type SourceMedia,
} from '../model'
import { createCompoundFromClips, collectVisualAudioClips } from '../precomps'
import { evaluateAllVisualLayers, evaluateVisualLayers } from '../evaluate'
import { computeSequenceEndFrame, hasAudibleAudioInRange } from '../exportPlan'
import { fromPersisted, toPersisted } from '../../project/schema'

const videoMedia: SourceMedia = {
  id: 'mv',
  name: 'v.mp4',
  file: 'media/mv.mp4',
  kind: 'video',
  duration: 10,
  sampleRate: 48000,
  channels: 2,
  storage: 'managed',
  video: { width: 640, height: 360, hasAudio: true, durationSec: 10 },
}

describe('R2-D compound clips / pre-composition', () => {
  it('packs selected clips into a precomp and leaves a compound clip on the main timeline', () => {
    const canvas = createDefaultCanvas()
    const track = createVisualTrack(0, 'V1')
    const subtitle = createVisualTrack(0, 'S1', 'subtitle')
    const clips = [
      createVisualClip({
        id: 'a',
        trackId: track.id,
        kind: 'video',
        name: 'A',
        mediaId: 'mv',
        startTime: 2,
        duration: 3,
      }),
      createVisualClip({
        id: 'b',
        trackId: subtitle.id,
        kind: 'text',
        name: 'B',
        startTime: 3,
        duration: 1,
      }),
    ]
    const result = createCompoundFromClips(
      { canvas, tracks: [track, subtitle], clips },
      ['a', 'b'],
      '组合',
    )
    expect(result.ok).toBe(true)
    const state = result.state!
    expect(state.clips).toHaveLength(1)
    expect(state.clips[0]).toMatchObject({
      kind: 'compound',
      name: '组合',
      startTime: 2,
      duration: 3,
      precompId: result.precomp!.id,
      trackId: track.id,
    })
    expect(state.precomps).toHaveLength(1)
    expect(result.precomp!.tracks.map((t) => t.kind)).toEqual(['video', 'subtitle'])
    expect(result.precomp!.clips.map((clip) => [clip.name, clip.startTime, clip.duration])).toEqual([
      ['A', 0, 3],
      ['B', 1, 1],
    ])
    // shared media/text data preserved
    expect(result.precomp!.clips[0]?.mediaId).toBe('mv')
    expect(result.precomp!.clips[1]?.kind).toBe('text')
  })

  it('rejects locked clips and selections without a video-track clip', () => {
    const canvas = createDefaultCanvas()
    const track = createVisualTrack(0, 'V1')
    const subtitle = createVisualTrack(0, 'S1', 'subtitle')
    const clips = [
      createVisualClip({
        id: 'a',
        trackId: track.id,
        kind: 'video',
        name: 'A',
        mediaId: 'mv',
        startTime: 0,
        duration: 2,
        locked: true,
      }),
      createVisualClip({
        id: 'b',
        trackId: subtitle.id,
        kind: 'text',
        name: 'B',
        startTime: 0,
        duration: 1,
      }),
    ]
    expect(createCompoundFromClips({ canvas, tracks: [track, subtitle], clips }, ['a']).ok).toBe(false)
    expect(createCompoundFromClips({ canvas, tracks: [track, subtitle], clips }, ['b']).ok).toBe(false)
    expect(createCompoundFromClips({ canvas, tracks: [track, subtitle], clips }, []).ok).toBe(false)
  })

  it('evaluates nested layers with render keys and handles missing or cyclic references safely', () => {
    const canvas = createDefaultCanvas()
    const track = createVisualTrack(0, 'V1')
    const innerVideo = createVisualClip({
      id: 'inner',
      trackId: 'it',
      kind: 'video',
      name: 'Inner',
      mediaId: 'mv',
      startTime: 1,
      duration: 2,
    })
    const innerTrack = createVisualTrack(0, 'InnerTrack')
    innerVideo.trackId = innerTrack.id
    const compound = createVisualClip({
      id: 'outer',
      trackId: track.id,
      kind: 'compound',
      name: 'Outer',
      startTime: 5,
      duration: 3,
      sourceIn: 0.5,
      precompId: 'p1',
    })
    const project = {
      canvas,
      visualTracks: [track],
      visualClips: [compound],
      media: { mv: videoMedia },
      precomps: [
        {
          id: 'p1',
          name: 'P1',
          canvas,
          tracks: [innerTrack],
          clips: [innerVideo],
        },
      ],
    }
    const top = evaluateVisualLayers(project, 5.5)
    expect(top[0]).toMatchObject({
      kind: 'compound',
      precompId: 'p1',
      precompTimeSec: 1,
      renderKey: 'outer',
      missingMedia: false,
    })
    const all = evaluateAllVisualLayers(project, 5.5)
    expect(all.map((item) => item.layer.kind)).toEqual(['compound', 'video'])
    expect(all[1]?.depth).toBe(1)
    expect(all[1]?.layer.renderKey).toBe('outer/inner')
    expect(all[1]?.layer.sourceTimeSec).toBe(0)

    const missing = evaluateVisualLayers({ ...project, precomps: [] }, 5.5)
    expect(missing[0]?.missingMedia).toBe(true)
    expect(missing[0]?.geo).toBeNull()
    expect(evaluateAllVisualLayers({ ...project, precomps: [] }, 5.5)).toHaveLength(1)

    // cyclic reference must not recurse forever or throw
    const cyclicClip = createVisualClip({
      id: 'cycle',
      trackId: innerTrack.id,
      kind: 'compound',
      name: 'Cycle',
      startTime: 0,
      duration: 2,
      precompId: 'p1',
    })
    const cyclicProject = {
      ...project,
      precomps: [
        {
          id: 'p1',
          name: 'P1',
          canvas,
          tracks: [innerTrack],
          clips: [cyclicClip],
        },
      ],
    }
    expect(evaluateAllVisualLayers(cyclicProject, 5.5).every((item) => item.depth < 4)).toBe(true)
  })

  it('persists precomps through schema v14 round-trip and validates malformed data', () => {
    const canvas = createDefaultCanvas()
    const track = createVisualTrack(0, 'V1')
    const compound = createVisualClip({
      id: 'outer',
      trackId: track.id,
      kind: 'compound',
      name: 'Outer',
      startTime: 0,
      duration: 2,
      precompId: 'p1',
    })
    const project = {
      name: 'P',
      sampleRate: 48000,
      tempo: 120,
      masterGain: 1,
      timeSignature: '4/4' as const,
      key: { root: 'C' as const, mode: 'major' as const },
      tracks: [],
      clips: [],
      media: {},
      canvas,
      visualTracks: [track],
      visualClips: [compound],
      precomps: [
        {
          id: 'p1',
          name: 'P1',
          canvas,
          tracks: [createVisualTrack(0, 'Inner')],
          clips: [
            createVisualClip({
              id: 'inner',
              trackId: 'placeholder',
              kind: 'image',
              name: 'Img',
              mediaId: 'mi',
              startTime: 0,
              duration: 2,
            }),
          ],
        },
      ],
    }
    project.precomps[0]!.clips[0]!.trackId = project.precomps[0]!.tracks[0]!.id
    const persisted = toPersisted(project, {})
    expect(persisted.precomps?.[0]?.visualTracks?.[0]?.clips).toHaveLength(1)
    const loaded = fromPersisted(JSON.parse(JSON.stringify(persisted)), {})
    expect(loaded.project.precomps?.[0]).toMatchObject({ id: 'p1', name: 'P1' })
    expect(loaded.project.precomps?.[0]?.clips[0]).toMatchObject({ kind: 'image', mediaId: 'mi' })
    expect(loaded.project.visualClips[0]).toMatchObject({ kind: 'compound', precompId: 'p1' })

    expect(normalizePrecomps([{ name: 'Bad' }, null, { id: 'x' }])).toHaveLength(2)
    expect(normalizePrecomps('bad')).toEqual([])
  })

  it('expands nested video audio respecting compound time windows and export planning', () => {
    const canvas = createDefaultCanvas()
    const track = createVisualTrack(0, 'V1')
    const innerTrack = createVisualTrack(0, 'Inner')
    const innerVideo = createVisualClip({
      id: 'iv',
      trackId: innerTrack.id,
      kind: 'video',
      name: 'Inner',
      mediaId: 'mv',
      startTime: 1,
      duration: 4,
      sourceIn: 2,
      audio: { muted: false, gain: 1 },
    })
    const compound = createVisualClip({
      id: 'outer',
      trackId: track.id,
      kind: 'compound',
      name: 'Outer',
      startTime: 5,
      duration: 2,
      sourceIn: 2,
      precompId: 'p1',
    })
    const project = {
      canvas,
      tracks: [],
      clips: [],
      media: { mv: videoMedia },
      visualTracks: [track],
      visualClips: [compound],
      precomps: [{ id: 'p1', name: 'P1', canvas, tracks: [innerTrack], clips: [innerVideo] }],
    }
    // precomp local time window [2,4] maps to inner video local [1,3] which is inside its [1,5) range
    const expanded = collectVisualAudioClips(project)
    expect(expanded).toHaveLength(1)
    expect(expanded[0]).toMatchObject({
      id: 'outer/iv',
      mediaId: 'mv',
      startTime: 5,
      duration: 2,
      sourceIn: 3,
    })
    expect(computeSequenceEndFrame(project)).toBe(210)
    expect(hasAudibleAudioInRange(project, 0, 10)).toBe(true)
    // window where compound is absent
    const shifted = { ...project, visualClips: [{ ...compound, startTime: 20 }] }
    expect(collectVisualAudioClips(shifted)[0]?.startTime).toBe(20)
    expect(hasAudibleAudioInRange(shifted, 0, 10)).toBe(false)
  })
})
