// 演奏台统一预设目录（B3）：
// 内置 4 波形 + 吉他/贝斯 + GM 鼓组（临时预设，不绑定轨道）
// + 工程 MIDI 轨绑定预设（用户 SF2 / 采样器 / 鼓组 / 内置或默认合成器）。

import type { AudioTrack, Project } from '../audio/Clip'
import type { InstrumentPreset, PerformanceSurface } from './events'
import { PERFORMANCE_PRESETS, presetForTrack } from './presets'

export type PresetBindingKind = 'temp' | 'track'

export interface CatalogPresetEntry {
  /** 传给目标选择器的值：`preset:<id>` 或 `track:<trackId>` */
  targetValue: string
  preset: InstrumentPreset
  binding: PresetBindingKind
  group: 'builtin' | 'user-sf2' | 'sampler' | 'track'
  surface: PerformanceSurface
  volume: number
  pan: number
}

function withDefaults(preset: InstrumentPreset): InstrumentPreset {
  return {
    ...preset,
    volume: preset.volume ?? 0.8,
    pan: preset.pan ?? 0,
    params: preset.params ? { ...preset.params } : undefined,
  }
}

function boundGroupForTrack(track: AudioTrack): CatalogPresetEntry['group'] {
  if (track.sampler) return 'sampler'
  if (!track.drumKit && track.instrument && !track.instrument.source.startsWith('built-in:')) {
    return 'user-sf2'
  }
  return 'track'
}

/**
 * 统一预设目录：
 * - builtIns：内置临时预设（4 波形 + 吉他/贝斯 + GM 鼓组），均带 surface/source/program/volume/pan；
 * - bound：工程 MIDI 轨绑定预设（用户 SF2 / 采样器 / 鼓组 / 内置/默认）；
 * - entries：合并后的可选项列表（目标值唯一，`preset:*` 与 `track:*`）。
 */
export function buildPerformancePresetCatalog(project: Pick<Project, 'tracks'>): {
  builtIns: InstrumentPreset[]
  bound: Array<InstrumentPreset & { trackId: string; trackName: string }>
  entries: CatalogPresetEntry[]
} {
  const builtIns = PERFORMANCE_PRESETS.map(withDefaults)
  const bound = project.tracks
    .filter((track) => track.kind === 'midi')
    .map((track) => {
      const preset = withDefaults(presetForTrack(track))
      return {
        ...preset,
        trackId: track.id,
        trackName: track.name,
      }
    })
  const entries: CatalogPresetEntry[] = [
    ...builtIns.map((preset) => ({
      targetValue: `preset:${preset.id}`,
      preset,
      binding: 'temp' as const,
      group: 'builtin' as const,
      surface: preset.surface,
      volume: preset.volume ?? 0.8,
      pan: preset.pan ?? 0,
    })),
    ...bound.map((preset) => ({
      targetValue: `track:${preset.trackId}`,
      preset,
      binding: 'track' as const,
      group: boundGroupForTrack(
        project.tracks.find((t) => t.id === preset.trackId)!,
      ),
      surface: preset.surface,
      volume: preset.volume ?? 1,
      pan: preset.pan ?? 0,
    })),
  ]
  return { builtIns, bound, entries }
}
