// R0-T：生成真实落盘的 schema v10 “大工程”夹具（project.json + media WAV），
// 供性能基线测试通过真实 Ctrl+O / Bounce 路径打开与离线渲染。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeToneWav } from './audio.mjs'

export const LARGE_PROJECT_COUNTS = Object.freeze({
  audioTracks: 8,
  midiTracks: 16,
  totalTracks: 24,
  clipsPerTrack: 8,
  audioClips: 64,
  midiClips: 128,
  totalClips: 192,
  midiNotes: 512,
  durationSec: 16,
})

export function writeLargeProjectFixture(dir) {
  const mediaDir = join(dir, 'media')
  mkdirSync(mediaDir, { recursive: true })
  const tonePath = join(mediaDir, 'loop_1k.wav')
  writeToneWav(tonePath, { freq: 1000, seconds: 0.5, sampleRate: 48000, amplitude: 0.12 })

  const tracks = []
  for (let i = 0; i < LARGE_PROJECT_COUNTS.audioTracks; i++) {
    const clips = []
    for (let j = 0; j < LARGE_PROJECT_COUNTS.clipsPerTrack; j++) {
      clips.push({
        id: `a_${i}_${j}`,
        mediaId: 'loop_1k',
        name: `Audio ${i + 1}.${j + 1}`,
        startTime: j * 2,
        duration: 1.5,
        offset: 0,
        gain: 1,
        fadeIn: 0.005,
        fadeOut: 0.005,
      })
    }
    const effects =
      i % 4 === 0
        ? [{ id: `fx_gain_${i}`, type: 'gain', enabled: true, params: { gain: 0.8 } }]
        : []
    const automation =
      i % 3 === 0
        ? [
            {
              parameter: 'volume',
              points: [
                { timeSec: 0, value: 0.75 },
                { timeSec: 8, value: 0.95 },
                { timeSec: 16, value: 0.8 },
              ],
            },
          ]
        : undefined
    tracks.push({
      id: `t_audio_${i}`,
      kind: 'audio',
      name: `音频轨 ${i + 1}`,
      color: '#3f8484',
      gain: 1,
      pan: i % 2 === 0 ? -0.15 : 0.15,
      muted: false,
      solo: false,
      sends: i < 2 ? { reverb: 0.12 } : undefined,
      effects,
      automation,
      clips,
    })
  }

  const sources = ['built-in:sine', 'built-in:triangle', 'built-in:square', 'built-in:sawtooth']
  const midiClips = []
  for (let i = 0; i < LARGE_PROJECT_COUNTS.midiTracks; i++) {
    tracks.push({
      id: `t_midi_${i}`,
      kind: 'midi',
      name: `MIDI 轨 ${i + 1}`,
      color: '#7a5ea8',
      gain: 0.8,
      pan: 0,
      muted: false,
      solo: false,
      instrument: {
        source: sources[i % sources.length],
        program: 80 + (i % sources.length),
      },
      effects: [],
      clips: [],
    })
    for (let j = 0; j < LARGE_PROJECT_COUNTS.clipsPerTrack; j++) {
      const notes = []
      for (let k = 0; k < 4; k++) {
        notes.push({
          id: `n_${i}_${j}_${k}`,
          pitch: 60 + ((i + j + k * 2) % 24),
          velocity: 80,
          startSec: k * 0.5,
          durationSec: 0.35,
        })
      }
      midiClips.push({
        trackId: `t_midi_${i}`,
        clip: {
          id: `mc_${i}_${j}`,
          name: `MIDI ${i + 1}.${j + 1}`,
          startTime: j * 2,
          duration: 2,
          notes,
        },
      })
    }
  }

  const persisted = {
    version: 10,
    name: '大型性能工程',
    sampleRate: 48000,
    tempo: 120,
    duration: LARGE_PROJECT_COUNTS.durationSec,
    media: {
      loop_1k: {
        file: 'media/loop_1k.wav',
        name: 'loop_1k.wav',
        sampleRate: 48000,
        numChannels: 1,
        length: 44 + Math.floor(0.5 * 48000) * 2,
      },
    },
    tracks,
    midiClips,
    groups: [],
    ui: { trackHeight: 'S', view: 'arrange', reverbBusEnabled: true, reverbBusLevel: 0.6 },
    snapping: { enabled: true, grid: true, clipEdges: true, playhead: false, gridDivision: 'bar' },
    favorites: [],
    timeSignature: '4/4',
    key: { root: 'C', mode: 'major' },
    metronomeEnabled: false,
    // 24 轨叠加时预留足够余量，避免 Bounce 产物削波影响产物指标。
    masterGain: 0.35,
    seeds: [],
    chords: [],
  }
  writeFileSync(join(dir, 'project.json'), JSON.stringify(persisted, null, 2), 'utf8')
  return { dir, projectJson: join(dir, 'project.json') }
}