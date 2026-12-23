import type {
  CanvasSettings,
  PrecompDefinition,
  SourceMedia,
  VisualClip,
  VisualSequence,
  VisualTrack,
} from '../video/model'
export type { MediaProviderKind, SourceMedia } from '../video/model'
import type { TranscriptDocument } from '../video/transcriptModel'
import type { ColorLut3D } from '../video/colorGrading'
import { createDefaultCanvas, normalizeCanvasSettings } from '../video/model'
import type { MetronomeAccent, MetronomeSoundId } from './Metronome'

// 基础 ID 生成
let idCounter = 0
export function genId(prefix = 'id'): string {
  idCounter += 1
  return `${prefix}_${Date.now().toString(36)}_${idCounter}`
}

// Track 类型
export type TrackKind = 'audio' | 'midi'

// AudioClip —— 不变结构，外加 kind 字段以便将来 AnyClip 联合辨识
export interface AudioClip {
  kind: 'audio'
  id: string
  trackId: string
  name: string
  filePath: string
  startTime: number
  duration: number
  gain: number
  offset: number
  buffer?: AudioBuffer
  /** L6: clip 颜色覆盖（不设则用 track.color） */
  color?: string
  /** L6: 锁定后拒绝拖动 / resize */
  locked?: boolean
  /** M1: 淡入 / 淡出（秒） */
  fadeIn?: number
  fadeOut?: number
  /** R2-B schema v13：提取/映射音频的播放速率（缺省 1；0.25..4） */
  playbackRate?: number
  /** R2-B schema v13：倒放基础（从源区间末端向起点播放） */
  reverse?: boolean
  /** R2-B：变速保持音调策略（基础 WSOLA 时间伸缩；提取音频/内嵌音频调度共用） */
  preservePitch?: boolean
}

// MidiNote —— 最小可用集合
export interface MidiNote {
  id: string
  pitch: number      // 0~127，MIDI note number
  velocity: number   // 0~127
  startSec: number   // 在 clip 内的相对起点
  durationSec: number
  /** 转写置信度（0~1）；仅音频转写写入的 notes 带此字段，手工编辑后会清除 */
  confidence?: number
}

/** 低于该值的转写音符在结果卡 / 钢琴卷帘中标记为「低置信」 */
export const LOW_NOTE_CONFIDENCE = 0.72

// MidiClip —— 不持有 mediaBuffer，notes 直接落 JSON
export interface MidiClip {
  kind: 'midi'
  id: string
  trackId: string
  name: string
  startTime: number  // 在工程时间线上的起点
  duration: number   // clip 在工程上的可见长度
  notes: MidiNote[]
  /** L6: clip 颜色覆盖 */
  color?: string
  /** L6: 锁定 */
  locked?: boolean
}

// 联合类型 —— 渲染 / 调度时按 kind 分流
export type AnyClip = AudioClip | MidiClip

// L6: Group —— 多 clip 分组；不影响单 clip 操作，仅渲染 + 联动移动
export interface ClipGroup {
  id: string
  name: string
  clipIds: string[]
  color?: string
}

// L6: Effect chain
export interface EffectInstance {
  id: string
  type: 'gain' | 'pan' | 'invertPhase' | 'eq' | 'compressor' | 'delay' | 'filter' | 'reverb' | 'distortion' | 'chorus' | 'flanger' | 'phaser' | 'limiter' | 'tremolo' | 'multiband' | 'autopan' | 'noisegate'
  enabled: boolean
  params: Record<string, number>
}

// L7: MIDI 音色引用
export interface InstrumentRef {
  /**
   * 音色来源标识：
   * - 'built-in:<waveform>' 内置占位（sine/square/sawtooth/triangle）
   * - 'file:<relPath>'      用户加载的 SF2 文件（相对工程目录）
   */
  source: string
  /** GM program 号（0~127） */
  program: number
  /** 缓存的乐器显示名（不强制，由 UI 写入） */
  name?: string
}

/** 采样乐器：一个 sample + root note + 键区 + 包络/滤波。 */
export interface SamplerSettings {
  sampleFile: string
  sampleMediaId?: string
  sampleName: string
  rootNote: number
  keyLow: number
  keyHigh: number
  attack: number
  decay: number
  sustain: number
  release: number
  cutoff: number
  gain: number
}

export function isAudioClip(c: AnyClip): c is AudioClip {
  return c.kind === 'audio'
}
export function isMidiClip(c: AnyClip): c is MidiClip {
  return c.kind === 'midi'
}

// Track —— 兼容旧结构
export interface AudioTrack {
  id: string
  kind: TrackKind
  name: string
  color: string
  gain: number
  pan: number
  muted: boolean
  solo: boolean
  /** L6: 录音预备标志（per-track） */
  armed?: boolean
  /** 音频轨录音输入设备 deviceId（undefined = 系统默认输入设备；含 Windows WASAPI 系统回环虚拟设备） */
  inputDeviceId?: string
  /** L6: effect chain */
  effects?: EffectInstance[]
  /** L7: MIDI Track 的音色选择（仅 MIDI Track 有意义） */
  instrument?: InstrumentRef
  /** 采样乐器设置；有值时优先于 instrument 播放 */
  sampler?: SamplerSettings
  /** 是否按 GM 鼓组音色播放（用于风格改编的鼓/打击乐轨） */
  drumKit?: boolean
  /** L7: 每轨 send 量（0~1） */
  sends?: { reverb?: number }
  /** B4-2：轨道自动化曲线（工程时间线秒；value 归一化 0..1，播放/离线共享映射） */
  automation?: TrackAutomationLane[]
}

// ===== L8: 拍号 / 调号 =====
export type TimeSignature = '4/4' | '3/4' | '6/8' | '7/8'
export type KeyRoot = 'C' | 'G' | 'D' | 'A' | 'E' | 'B' | 'F#'
export type KeyMode = 'major' | 'minor'
export interface ProjectKey { root: KeyRoot; mode: KeyMode }

export const TIME_SIGNATURES: TimeSignature[] = ['4/4', '3/4', '6/8', '7/8']
export const KEY_ROOTS: KeyRoot[] = ['C', 'G', 'D', 'A', 'E', 'B', 'F#']

/** 创作工作流：草稿/种子卡。原样保留一段随手弹的 MIDI 动机。 */
export interface SeedCard {
  id: string
  name: string
  notes: MidiNote[]
  duration: number
  sourceClipId?: string
  createdAt: number
}

/** 创作工作流：和弦轨事件（以工程时间线表示的符号和弦）。 */
export interface ChordEvent {
  id: string
  startTime: number
  duration: number
  symbol: string
}

/** B4-2：轨道自动化参数白名单（首切片 CC7 音量 / CC10 声像；CC1/弯音/触后忽略） */
export type TrackAutomationParameter = 'volume' | 'pan'

export interface TrackAutomationPoint {
  /** 工程时间线秒；播放/离线线性插值 */
  timeSec: number
  /** 归一化值 0..1（volume 乘到 track gain；pan 映射 -1..1） */
  value: number
}

export interface TrackAutomationLane {
  parameter: TrackAutomationParameter
  points: TrackAutomationPoint[]
}

export interface Project {
  name: string
  sampleRate: number
  tempo: number
  /** M1: master 推子（线性 0~2） */
  masterGain: number
  /** L8: 拍号，默认 '4/4' */
  timeSignature: TimeSignature
  /** L8: 调号，默认 C major */
  key: ProjectKey
  tracks: AudioTrack[]
  // 按 trackId 索引，渲染 / 调度都走这个
  clips: AnyClip[]
  /** R1-B：工程媒体表（mediaId → SourceMedia）；音频 clip 通过 filePath=mediaId 引用 */
  media?: Record<string, SourceMedia>
  /** R2-A schema v12：视频画布/序列设置（默认 1920×1080@30 / sRGB / 48k） */
  canvas: CanvasSettings
  /** R2-A schema v12：视觉轨元数据/层级顺序（索引 0 最上层；视觉片段在 visualClips） */
  visualTracks: VisualTrack[]
  /** R2-A schema v12：视觉片段扁平规范源（视频/图片；独立于旧音频/MIDI tracks/clips） */
  visualClips: VisualClip[]
  /** L6: clip 分组 */
  groups?: ClipGroup[]
  /** 创作工作流：草稿/种子卡 */
  seeds?: SeedCard[]
  /** 创作工作流：和弦轨事件 */
  chords?: ChordEvent[]
  /** L8: 节拍器总线开关（与工程一起保存） */
  metronomeEnabled?: boolean
  /** 节拍器轨道 M 静音 */
  metronomeMuted?: boolean
  /** 每小节逐拍的重音模式 */
  metronomePattern?: MetronomeAccent[]
  /** 节拍器音色 */
  metronomeSound?: MetronomeSoundId
  /** 节拍器音量（0~1.5） */
  metronomeGain?: number
  /** R2-B schema v13：手动/基础节拍标记（工程时间线秒，升序） */
  beatMarkers?: number[]
  /** R2-C schema v14：ASR 转写文档（工程内可选保存；离线可重开/搜索） */
  transcripts?: TranscriptDocument[]
  /** R2-D：工程级 3D LUT 库（.cube 解析结果；clip 仅引用 lutId） */
  colorLuts?: ColorLut3D[]
  /** R2-D：复合片段/预合成定义（clip.kind='compound' 引用；可选） */
  precomps?: PrecompDefinition[]
  /** R2-D：非当前视觉序列（多序列/多时间线；当前序列始终使用上方 canvas/visualTracks/visualClips） */
  visualSequences?: VisualSequence[]
  activeSequenceId?: string
  activeSequenceName?: string
}

export const TRACK_COLORS = [
  '#5db95d',
  '#5a8fd0',
  '#e8923c',
  '#b76ec0',
  '#4ec0c0',
  '#d65d6e',
  '#bdbd4a',
  '#7a86d6',
]

/** R0-AJ：工程/引擎/离线 Bounce/录音统一默认采样率 48000Hz。 */
export const DEFAULT_SAMPLE_RATE = 48000

export function createProject(canvasOverrides?: Partial<CanvasSettings>): Project {
  return {
    name: '未命名',
    sampleRate: DEFAULT_SAMPLE_RATE,
    tempo: 120,
    masterGain: 1,
    timeSignature: '4/4',
    key: { root: 'C', mode: 'major' },
    tracks: [],
    clips: [],
    canvas: canvasOverrides
      ? normalizeCanvasSettings({ ...createDefaultCanvas(), ...canvasOverrides })
      : createDefaultCanvas(),
    visualTracks: [],
    visualClips: [],
    groups: [],
    seeds: [],
    chords: [],
    metronomeEnabled: false,
    metronomeMuted: false,
    metronomePattern: ['strong', 'weak', 'weak', 'weak'],
    metronomeSound: 'beep',
    metronomeGain: 0.6,
  }
}

export function createTrack(index: number, kind: TrackKind = 'audio', name?: string): AudioTrack {
  return {
    id: genId('track'),
    kind,
    name: name ?? `轨道 ${index + 1}`,
    color: TRACK_COLORS[index % TRACK_COLORS.length]!,
    gain: 1,
    pan: 0,
    muted: false,
    solo: false,
  }
}

export function createClip(
  trackId: string,
  name: string,
  filePath: string,
  duration: number,
  startTime = 0,
): AudioClip {
  return {
    kind: 'audio',
    id: genId('clip'),
    trackId,
    name,
    filePath,
    startTime,
    duration,
    gain: 1,
    offset: 0,
  }
}

export function createMidiClip(
  trackId: string,
  notes: MidiNote[] = [],
  duration: number,
  startTime = 0,
  name = 'MIDI Clip',
): MidiClip {
  return {
    kind: 'midi',
    id: genId('mclip'),
    trackId,
    name,
    startTime,
    duration,
    notes,
  }
}

export function createMidiNote(
  pitch: number,
  startSec: number,
  durationSec: number,
  velocity = 96,
): MidiNote {
  return {
    id: genId('note'),
    pitch,
    velocity,
    startSec,
    durationSec,
  }
}

// ===== L8: Quantize =====

export type QuantizeGrid = 'bar' | 'beat' | 'half' | 'sixteenth'

/** 把每个 note.startSec 按 grid 吸附到最近整数倍。返回新数组（保留 id / pitch / velocity / durationSec） */
export function quantizeNotes(
  notes: MidiNote[],
  grid: QuantizeGrid,
  secPerBeat: number,
  timeSig: TimeSignature,
): MidiNote[] {
  if (secPerBeat <= 0) return notes
  const beatsPerBar = parseInt(timeSig.split('/')[0] ?? '4', 10)
  let step: number
  switch (grid) {
    case 'bar':
      step = secPerBeat * beatsPerBar
      break
    case 'beat':
      step = secPerBeat
      break
    case 'half':
      step = secPerBeat / 2
      break
    case 'sixteenth':
      step = secPerBeat / 4
      break
  }
  if (step <= 0) return notes
  return notes.map((n) => ({
    ...n,
    startSec: Math.round(n.startSec / step) * step,
  }))
}

// ===== L8: Scale / Key Lookup =====

// 7 个大调 + 5 个小调的根音 (C=0, C#=1, ..., B=11)
const ROOT_TO_PC: Record<KeyRoot, number> = {
  C: 0,
  G: 7,
  D: 2,
  A: 9,
  E: 4,
  B: 11,
  'F#': 6,
}
const MINOR_ROOTS: Record<string, number> = {
  A: 9,
  E: 4,
  B: 11,
  D: 2,
  G: 7,
}
// 大调音阶 interval（半音）：0, 2, 4, 5, 7, 9, 11
const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11]
// 小调音阶 interval（半音）：0, 2, 3, 5, 7, 8, 10
const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10]

function scalePcs(key: ProjectKey): Set<number> {
  const rootPc =
    key.mode === 'major'
      ? ROOT_TO_PC[key.root]
      : MINOR_ROOTS[key.root] ?? ROOT_TO_PC[key.root]
  const intervals = key.mode === 'major' ? MAJOR_SCALE : MINOR_SCALE
  return new Set(intervals.map((iv) => (rootPc + iv) % 12))
}

/** 判断 pitch 是否在当前 key 的 12 音阶白名单中 */
export function isNoteInScale(pitch: number, key: ProjectKey): boolean {
  return scalePcs(key).has(((pitch % 12) + 12) % 12)
}
