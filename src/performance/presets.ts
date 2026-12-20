// 演奏台内置预设、GM 鼓垫映射与电脑键盘映射。

import { createTrack, type AudioTrack } from '../audio/Clip'
import type {
  InstrumentPreset,
  PerformancePresetKind,
  PerformanceSurface,
} from './events'

export type StringsLayout = 'guitar' | 'bass'

export const PERFORMANCE_PRESETS: InstrumentPreset[] = [
  {
    id: 'synth-sine',
    name: '正弦波',
    kind: 'synth',
    surface: 'keys',
    source: 'built-in:sine',
    program: 80,
    volume: 0.8,
    pan: 0,
  },
  {
    id: 'synth-square',
    name: '方波',
    kind: 'synth',
    surface: 'keys',
    source: 'built-in:square',
    program: 81,
    volume: 0.78,
    pan: 0,
  },
  {
    id: 'synth-sawtooth',
    name: '锯齿波',
    kind: 'synth',
    surface: 'keys',
    source: 'built-in:sawtooth',
    program: 82,
    volume: 0.78,
    pan: 0,
  },
  {
    id: 'synth-triangle',
    name: '三角波',
    kind: 'synth',
    surface: 'keys',
    source: 'built-in:triangle',
    program: 83,
    volume: 0.8,
    pan: 0,
  },
  {
    id: 'drums-gm',
    name: 'GM 鼓组',
    kind: 'drumKit',
    surface: 'pads',
    source: 'gm:drums',
    volume: 0.9,
    pan: 0,
  },
  {
    id: 'strings-guitar-saw',
    name: '吉他 · 锯齿主音',
    kind: 'synth',
    surface: 'strings',
    source: 'built-in:sawtooth',
    program: 82,
    volume: 0.82,
    pan: -0.08,
    params: { stringsLayout: 'guitar' },
  },
  {
    id: 'strings-bass-triangle',
    name: '贝斯 · 三角主音',
    kind: 'synth',
    surface: 'strings',
    source: 'built-in:triangle',
    program: 83,
    volume: 0.86,
    pan: 0.04,
    params: { stringsLayout: 'bass' },
  },
]

export function presetSurfaceLabel(surface: PerformanceSurface): string {
  switch (surface) {
    case 'pads':
      return '鼓垫'
    case 'strings':
      return '弦乐'
    default:
      return '键盘'
  }
}

export function presetKindLabel(kind: PerformancePresetKind): string {
  switch (kind) {
    case 'drumKit':
      return 'GM 鼓组'
    case 'sampler':
      return '采样器'
    case 'sf2':
      return 'SF2 音色'
    default:
      return '内置合成器'
  }
}

export function stringsLayoutForPreset(
  preset: InstrumentPreset | null | undefined,
): StringsLayout {
  return preset?.params?.['stringsLayout'] === 'bass' ? 'bass' : 'guitar'
}

export function describeTrackInstrument(track: AudioTrack): string {
  if (track.drumKit) return 'GM 鼓组'
  if (track.sampler) return `采样 · ${track.sampler.sampleName}`
  if (track.instrument?.name) return track.instrument.name
  return '默认三角波'
}

/** 内置波形 source → GM 占位 program 号（与 SoundFontLoader.BUILT_IN_INSTRUMENTS 对齐）。 */
export function builtInProgramForSource(source: string): number {
  switch (source) {
    case 'built-in:sine':
      return 80
    case 'built-in:square':
      return 81
    case 'built-in:sawtooth':
      return 82
    case 'built-in:triangle':
      return 83
    default:
      return 0
  }
}

/**
 * 由工程轨构造绑定预设（不写工程；供统一预设目录与演出时展示）。
 * 覆盖用户 SF2、采样器、GM 鼓组、内置音色/默认合成器；surface/source/volume/pan 均有明确默认。
 */
export function presetForTrack(track: AudioTrack): InstrumentPreset {
  const name = describeTrackInstrument(track)
  let kind: PerformancePresetKind = 'synth'
  let source = 'built-in:triangle'
  let program: number | undefined = 83
  let surface: PerformanceSurface = 'keys'
  const params: Record<string, number | string> = { trackName: track.name }

  if (track.drumKit) {
    kind = 'drumKit'
    source = 'gm:drums'
    program = undefined
    surface = 'pads'
  } else if (track.sampler) {
    kind = 'sampler'
    source = `sampler:${track.sampler.sampleMediaId ?? track.sampler.sampleFile}`
    program = undefined
    params['sampleName'] = track.sampler.sampleName
    params['sampleFile'] = track.sampler.sampleFile
  } else if (track.instrument) {
    if (track.instrument.source.startsWith('built-in:')) {
      kind = 'synth'
      source = track.instrument.source
      program = track.instrument.program ?? builtInProgramForSource(source)
    } else {
      kind = 'sf2'
      source = track.instrument.source
      program = track.instrument.program
    }
  }
  return {
    id: `track:${track.id}`,
    name,
    kind,
    trackId: track.id,
    surface,
    source,
    program,
    volume: Number.isFinite(track.gain) ? Math.max(0, Math.min(2, track.gain)) : 1,
    pan: Number.isFinite(track.pan) ? Math.max(-1, Math.min(1, track.pan)) : 0,
    params,
  }
}

/** 由临时预设构造轻量试听轨道（Take 预览 / 无目标轨试听用；不写工程）。 */
export function previewTrackForPreset(preset: InstrumentPreset): AudioTrack {
  const track = createTrack(0, 'midi', preset.name || '演奏试听')
  track.name = preset.name || '演奏试听'
  if (preset.kind === 'drumKit' || preset.source === 'gm:drums') {
    track.drumKit = true
  } else {
    track.instrument = {
      source: preset.source,
      program: preset.program ?? builtInProgramForSource(preset.source),
      name: preset.name,
    }
  }
  return track
}

export type PadBankId = 'A' | 'B'

export interface DrumPadDef {
  pitch: number
  label: string
  short: string
}

export const PAD_BANKS: Record<PadBankId, DrumPadDef[]> = {
  A: [
    { pitch: 36, label: '底鼓', short: 'Kick' },
    { pitch: 38, label: '军鼓', short: 'Snare' },
    { pitch: 42, label: '闭镲', short: 'Hat' },
    { pitch: 46, label: '开镲', short: 'Open Hat' },
    { pitch: 39, label: '拍手', short: 'Clap' },
    { pitch: 37, label: '边击', short: 'Rim' },
    { pitch: 49, label: '强音镲', short: 'Crash' },
    { pitch: 51, label: '叮叮镲', short: 'Ride' },
  ],
  B: [
    { pitch: 41, label: '低音堂鼓', short: 'Tom L' },
    { pitch: 45, label: '中音堂鼓', short: 'Tom M' },
    { pitch: 48, label: '高音堂鼓', short: 'Tom H' },
    { pitch: 56, label: '牛铃', short: 'Cowbell' },
    { pitch: 53, label: '叮叮镲 2', short: 'Ride 2' },
    { pitch: 57, label: '强音镲 2', short: 'Crash 2' },
    { pitch: 44, label: '踏板镲', short: 'Pedal Hat' },
    { pitch: 54, label: '铃鼓', short: 'Tamb' },
  ],
}

export const PAD_BANK_IDS: PadBankId[] = ['A', 'B']

/** 电脑键盘 → 相对 C4 的半音偏移（保留 Riff 草稿台常用键位，避开全局 M/Q）。 */
export const PERFORMANCE_KEYBOARD_SEMITONES: Record<string, number> = {
  KeyA: 0,
  KeyW: 1,
  KeyS: 2,
  KeyE: 3,
  KeyD: 4,
  KeyF: 5,
  KeyT: 6,
  KeyG: 7,
  KeyY: 8,
  KeyH: 9,
  KeyU: 10,
  KeyJ: 11,
  KeyK: 12,
  KeyO: 13,
  KeyL: 14,
  KeyP: 15,
  Semicolon: 16,
  Quote: 17,
}

export const PERFORMANCE_KEYBOARD_HINT = "A W S E D F T G Y H U J K O L P ; '"
