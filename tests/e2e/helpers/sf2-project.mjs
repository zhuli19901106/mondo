// R0-W：落盘 schema v10 SF2 工程夹具（MIDI 轨引用 file:golden.sf2 + 1 个 1s A4 音符）。
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const SF2_PROJECT_COUNTS = Object.freeze({
  clipDurationSec: 1.5,
  notePitch: 69,
  bounceDurationSec: 3.5,
})

export function writeSf2ProjectFixture(dir) {
  mkdirSync(dir, { recursive: true })
  const persisted = {
    version: 10,
    name: 'SF2 工程',
    sampleRate: 48000,
    tempo: 120,
    duration: SF2_PROJECT_COUNTS.clipDurationSec,
    media: {},
    tracks: [
      {
        id: 't_sf2',
        kind: 'midi',
        name: 'SF2 轨',
        color: '#7a5ea8',
        gain: 1,
        pan: 0,
        muted: false,
        solo: false,
        instrument: {
          source: 'file:golden.sf2',
          program: 0,
          name: '未载入 SF2',
        },
        effects: [],
        clips: [],
      },
    ],
    midiClips: [
      {
        trackId: 't_sf2',
        clip: {
          id: 'mc_sf2',
          name: 'SF2 Note',
          startTime: 0,
          duration: SF2_PROJECT_COUNTS.clipDurationSec,
          notes: [
            {
              id: 'n_sf2',
              pitch: SF2_PROJECT_COUNTS.notePitch,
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
