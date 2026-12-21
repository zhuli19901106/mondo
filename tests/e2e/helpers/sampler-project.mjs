// R0-U：生成真实落盘的 schema v10 采样器工程夹具，
// 包含两个音频源（440Hz / 880Hz）与采样器轨上的 C5 MIDI 音符，供真实 Ctrl+O / 编辑器 / Bounce 路径使用。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeToneWav } from './audio.mjs'

export const SAMPLER_PROJECT_COUNTS = Object.freeze({
  audioClipDurationSec: 1.5,
  samplerNotePitch: 72,
  // Bounce end = 最大片段结束时间（音频源轨第二个片段 start 4 + 1.5 = 5.5）+ 2s 尾巴。
  bounceDurationSec: 7.5,
})

export function writeSamplerProjectFixture(dir) {
  const mediaDir = join(dir, 'media')
  mkdirSync(mediaDir, { recursive: true })
  const seconds = 3.0
  writeToneWav(join(mediaDir, 'tone_a.wav'), {
    freq: 440,
    seconds,
    sampleRate: 48000,
    amplitude: 0.3,
  })
  writeToneWav(join(mediaDir, 'tone_b.wav'), {
    freq: 880,
    seconds,
    sampleRate: 48000,
    amplitude: 0.3,
  })
  const wavLength = 44 + Math.floor(seconds * 48000) * 2
  const persisted = {
    version: 10,
    name: '采样器工程',
    sampleRate: 48000,
    tempo: 120,
    duration: 6,
    media: {
      tone_a: {
        file: 'media/tone_a.wav',
        name: 'tone_a.wav',
        sampleRate: 48000,
        numChannels: 1,
        length: wavLength,
      },
      tone_b: {
        file: 'media/tone_b.wav',
        name: 'tone_b.wav',
        sampleRate: 48000,
        numChannels: 1,
        length: wavLength,
      },
    },
    tracks: [
      {
        id: 't_audio',
        kind: 'audio',
        name: '音频源轨',
        color: '#3f8484',
        gain: 1,
        pan: 0,
        muted: true,
        solo: false,
        effects: [],
        clips: [
          {
            id: 'a_tone_a',
            mediaId: 'tone_a',
            name: 'Tone A 440',
            startTime: 0,
            duration: SAMPLER_PROJECT_COUNTS.audioClipDurationSec,
            offset: 0,
            gain: 1,
          },
          {
            id: 'a_tone_b',
            mediaId: 'tone_b',
            name: 'Tone B 880',
            startTime: 4,
            duration: SAMPLER_PROJECT_COUNTS.audioClipDurationSec,
            offset: 0,
            gain: 1,
          },
        ],
      },
      {
        id: 't_sampler',
        kind: 'midi',
        name: '猫叫采样',
        color: '#7a5ea8',
        gain: 1,
        pan: 0,
        muted: false,
        solo: false,
        sampler: {
          sampleFile: 'tone_a',
          sampleMediaId: 'tone_a',
          sampleName: 'Tone A 440',
          rootNote: 60,
          keyLow: 24,
          keyHigh: 96,
          attack: 0.001,
          decay: 0.01,
          sustain: 1,
          release: 0.05,
          cutoff: 20000,
          gain: 0.9,
        },
        effects: [],
        clips: [],
      },
    ],
    midiClips: [
      {
        trackId: 't_sampler',
        clip: {
          id: 'mc_sampler',
          name: 'Sampler C5',
          startTime: 0,
          duration: SAMPLER_PROJECT_COUNTS.audioClipDurationSec,
          notes: [
            {
              id: 'n_sampler_c5',
              pitch: SAMPLER_PROJECT_COUNTS.samplerNotePitch,
              velocity: 100,
              startSec: 0,
              durationSec: 1.0,
            },
          ],
        },
      },
    ],
    groups: [],
    ui: { trackHeight: 'M', view: 'arrange', reverbBusEnabled: false, reverbBusLevel: 0.6 },
    snapping: { enabled: true, grid: true, clipEdges: true, playhead: false, gridDivision: 'bar' },
    favorites: [],
    timeSignature: '4/4',
    key: { root: 'C', mode: 'major' },
    metronomeEnabled: false,
    masterGain: 1,
    seeds: [],
    chords: [],
  }
  writeFileSync(join(dir, 'project.json'), JSON.stringify(persisted, null, 2), 'utf8')
  return { dir, projectJson: join(dir, 'project.json') }
}
