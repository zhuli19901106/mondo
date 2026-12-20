import { describe, expect, it } from 'vitest'
import { createProject, createTrack, type SamplerSettings } from '../../audio/Clip'
import {
  PERFORMANCE_PRESETS,
  presetForTrack,
  previewTrackForPreset,
  stringsLayoutForPreset,
} from '../presets'
import { buildPerformancePresetCatalog } from '../presetCatalog'

const samplerSettings: SamplerSettings = {
  sampleFile: 'vox.wav',
  sampleMediaId: 'sample-vox',
  sampleName: 'Vox',
  rootNote: 60,
  keyLow: 36,
  keyHigh: 84,
  attack: 0.01,
  decay: 0.1,
  sustain: 0.8,
  release: 0.25,
  cutoff: 6000,
  gain: 0.9,
}

function makeProject() {
  const project = createProject()
  const defaultTrack = createTrack(0, 'midi', 'Default')
  const sf2Track = createTrack(1, 'midi', 'Piano')
  sf2Track.instrument = {
    source: 'file:MyPiano.sf2',
    program: 4,
    name: 'Grand Piano',
  }
  sf2Track.gain = 0.7
  sf2Track.pan = -0.25
  const samplerTrack = createTrack(2, 'midi', 'Vox')
  samplerTrack.sampler = samplerSettings
  samplerTrack.pan = 0.3
  const drumTrack = createTrack(3, 'midi', 'Drums')
  drumTrack.drumKit = true
  drumTrack.gain = 0.9
  const leadTrack = createTrack(4, 'midi', 'Lead')
  leadTrack.instrument = {
    source: 'built-in:sawtooth',
    program: 82,
    name: '锯齿主音',
  }
  project.tracks.push(defaultTrack, sf2Track, samplerTrack, drumTrack, leadTrack)
  return { project, defaultTrack, sf2Track, samplerTrack, drumTrack, leadTrack }
}

describe('unified performance preset catalog (B3)', () => {
  it('built-ins cover 4 waveforms + guitar/bass strings + GM drums with surface/source/volume/pan', () => {
    expect(PERFORMANCE_PRESETS.map((p) => p.id)).toEqual([
      'synth-sine',
      'synth-square',
      'synth-sawtooth',
      'synth-triangle',
      'drums-gm',
      'strings-guitar-saw',
      'strings-bass-triangle',
    ])
    for (const preset of PERFORMANCE_PRESETS) {
      expect(preset.surface).toMatch(/^(keys|pads|strings)$/)
      expect(preset.source.length).toBeGreaterThan(0)
      expect(typeof preset.volume).toBe('number')
      expect(typeof preset.pan).toBe('number')
    }
    const guitar = PERFORMANCE_PRESETS.find((p) => p.id === 'strings-guitar-saw')!
    const bass = PERFORMANCE_PRESETS.find((p) => p.id === 'strings-bass-triangle')!
    expect(guitar.surface).toBe('strings')
    expect(stringsLayoutForPreset(guitar)).toBe('guitar')
    expect(bass.surface).toBe('strings')
    expect(stringsLayoutForPreset(bass)).toBe('bass')
    expect(stringsLayoutForPreset(null)).toBe('guitar')
  })

  it('derives bound presets for project tracks including user SF2, sampler, GM drums and built-in', () => {
    const { project, sf2Track, samplerTrack, drumTrack, leadTrack } = makeProject()
    const catalog = buildPerformancePresetCatalog(project)
    expect(catalog.builtIns).toHaveLength(7)
    expect(catalog.bound).toHaveLength(5)

    const sf2 = catalog.bound.find((p) => p.trackId === sf2Track.id)!
    expect(sf2).toMatchObject({
      id: `track:${sf2Track.id}`,
      trackId: sf2Track.id,
      trackName: 'Piano',
      kind: 'sf2',
      surface: 'keys',
      source: 'file:MyPiano.sf2',
      program: 4,
      volume: 0.7,
      pan: -0.25,
    })

    const sampler = catalog.bound.find((p) => p.trackId === samplerTrack.id)!
    expect(sampler).toMatchObject({
      kind: 'sampler',
      surface: 'keys',
      source: 'sampler:sample-vox',
      volume: 1,
      pan: 0.3,
      params: { sampleName: 'Vox', sampleFile: 'vox.wav' },
    })

    const drums = catalog.bound.find((p) => p.trackId === drumTrack.id)!
    expect(drums).toMatchObject({
      kind: 'drumKit',
      surface: 'pads',
      source: 'gm:drums',
      volume: 0.9,
      pan: 0,
    })

    const lead = catalog.bound.find((p) => p.trackId === leadTrack.id)!
    expect(lead).toMatchObject({
      kind: 'synth',
      surface: 'keys',
      source: 'built-in:sawtooth',
      program: 82,
      volume: 1,
    })

    const entries = new Map(catalog.entries.map((entry) => [entry.targetValue, entry]))
    expect(entries.get('preset:strings-guitar-saw')).toMatchObject({
      binding: 'temp',
      group: 'builtin',
      surface: 'strings',
      volume: 0.82,
      pan: -0.08,
    })
    expect(entries.get(`track:${sf2Track.id}`)).toMatchObject({
      binding: 'track',
      group: 'user-sf2',
      surface: 'keys',
      volume: 0.7,
      pan: -0.25,
    })
    expect(entries.get(`track:${samplerTrack.id}`)).toMatchObject({
      binding: 'track',
      group: 'sampler',
    })
    expect(entries.get(`track:${drumTrack.id}`)).toMatchObject({ group: 'track' })

    // 单轨 helper 与目录一致
    expect(presetForTrack(sf2Track)).toMatchObject({ kind: 'sf2', volume: 0.7, pan: -0.25 })
  })

  it('builds lightweight preview tracks from temp presets (synth/strings/drums)', () => {
    const guitar = previewTrackForPreset(
      PERFORMANCE_PRESETS.find((p) => p.id === 'strings-guitar-saw')!,
    )
    expect(guitar.kind).toBe('midi')
    expect(guitar.instrument).toEqual({
      source: 'built-in:sawtooth',
      program: 82,
      name: '吉他 · 锯齿主音',
    })
    const drums = previewTrackForPreset(
      PERFORMANCE_PRESETS.find((p) => p.id === 'drums-gm')!,
    )
    expect(drums.drumKit).toBe(true)
  })
})
