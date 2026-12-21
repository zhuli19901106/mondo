// 演奏台输入路由（B0/B1）：统一输入事件 → 目标音色 → LiveInstrumentRuntime。
// 负责目标轨/临时预设解析、八度/移调/力度曲线、延音、活动音反馈与集中清理；不写工程状态。
// B1 增加：路由后事件出口（供给 Take 录制器），实际发声的音高/力度直接可用于转换。

import { getAudioEngine } from '../audio/AudioEngine'
import {
  LiveInstrumentRuntime,
  type LiveInstrumentConfig,
  type LiveRuntimeLike,
} from '../audio/LiveInstrumentRuntime'
import { resolveBuiltInSynthParams } from '../audio/SoundFontLoader'
import { DEFAULT_SYNTH } from '../audio/SynthEngine'
import { useProjectStore } from '../state/projectStore'
import type { AudioTrack } from '../audio/Clip'
import type {
  InstrumentPreset,
  PerformancePresetKind,
  PerformanceSource,
  RoutedAutomationSink,
  RoutedPerformanceSink,
} from './events'
import {
  defaultControllerMappings,
  normalizeControllerMappings,
  resolveControllerAutomation,
  type ControllerMapping,
} from './controllerMapping'
import type { TrackAutomationParameter } from '../audio/Clip'
import { builtInProgramForSource, PERFORMANCE_PRESETS } from './presets'
import {
  applyVelocityCurve,
  clampPerformancePitch,
  mapPerformancePitch,
} from './inputMath'

export type PerformanceTarget =
  | { kind: 'track'; trackId: string }
  | { kind: 'preset'; presetId: string }

export interface ResolvedLiveTarget {
  config: LiveInstrumentConfig
  targetLabel: string
  presetName: string
  presetKind: PerformancePresetKind
  /** 完整音色快照（录制 Take / 接受时新建轨道使用） */
  preset?: InstrumentPreset
  warning?: string
  ctx?: AudioContext | null
  dest?: AudioNode | null
  /** 懒建立 AudioContext/目标节点（默认解析器在首次发声时才创建上下文，避免挂载时空上下文告警）。 */
  prepare?: () => { ctx: AudioContext; dest: AudioNode }
}

export interface InputRouterSnapshot {
  target: PerformanceTarget | null
  targetLabel: string
  presetName: string
  presetKind: PerformancePresetKind
  /** 完整音色快照（含 source/program/kind/trackId） */
  preset: InstrumentPreset | null
  error: string | null
  octave: number
  transpose: number
  velocityCurve: number
  volume: number
  sustainDown: boolean
  activePitches: number[]
  voiceCount: number
}

export type TargetResolver = (target: PerformanceTarget) => ResolvedLiveTarget

interface ActiveNoteEntry {
  mapped: number
  source: PerformanceSource
  pointerId?: string
  /** B4-3 MPE 成员通道（0..15） */
  channel?: number
}

function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, value))
}

function trackLiveConfig(track: AudioTrack): {
  config: LiveInstrumentConfig
  warning?: string
} {
  const engine = getAudioEngine()
  if (track.drumKit) {
    return { config: { kind: 'drumKit', name: 'GM 鼓组' } }
  }
  if (track.sampler) {
    const sampler = track.sampler
    const buffer = engine.getBuffer(sampler.sampleMediaId ?? sampler.sampleFile) ?? null
    if (buffer) {
      return {
        config: {
          kind: 'sampler',
          name: `采样 · ${sampler.sampleName}`,
          samplerSettings: sampler,
          sampleBuffer: buffer,
        },
      }
    }
    return {
      config: {
        kind: 'synth',
        name: '三角波（采样未加载）',
        synthParams: resolveBuiltInSynthParams('built-in:triangle') ?? DEFAULT_SYNTH,
      },
      warning: '采样源尚未加载，已回退为默认三角波。',
    }
  }
  if (track.instrument) {
    const source = track.instrument.source
    if (source.startsWith('built-in:')) {
      const params = resolveBuiltInSynthParams(source)
      if (params) {
        return {
          config: {
            kind: 'synth',
            name: track.instrument.name ?? source,
            synthParams: params,
          },
        }
      }
    } else {
      const sf = engine.getInstrument(source)
      if (sf) {
        return {
          config: {
            kind: 'sf2',
            name: track.instrument.name ?? source,
            program: track.instrument.program,
            soundFont: sf,
          },
        }
      }
      return {
        config: {
          kind: 'synth',
          name: '三角波（SF2 未加载）',
          synthParams: resolveBuiltInSynthParams('built-in:triangle') ?? DEFAULT_SYNTH,
        },
        warning: '该轨道 SF2 音色尚未加载，已回退为默认三角波。',
      }
    }
  }
  return {
    config: {
      kind: 'synth',
      name: '三角波（默认）',
      synthParams: resolveBuiltInSynthParams('built-in:triangle') ?? DEFAULT_SYNTH,
    },
  }
}

function presetSnapshotForTrack(
  track: AudioTrack,
  config: LiveInstrumentConfig,
  warning?: string,
): InstrumentPreset {
  let source = 'built-in:triangle'
  if (track.drumKit) {
    source = 'gm:drums'
  } else if (track.sampler) {
    source = warning
      ? 'built-in:triangle'
      : `sampler:${track.sampler.sampleMediaId ?? track.sampler.sampleFile}`
  } else if (track.instrument) {
    source = warning ? 'built-in:triangle' : track.instrument.source
  }
  const program =
    track.instrument?.program ?? builtInProgramForSource(source) ?? undefined
  return {
    id: `track:${track.id}`,
    name: config.name,
    kind: config.kind,
    trackId: track.id,
    surface: config.kind === 'drumKit' ? 'pads' : 'keys',
    source,
    program,
    volume: Number.isFinite(track.gain) ? Math.max(0, Math.min(2, track.gain)) : 1,
    pan: Number.isFinite(track.pan) ? Math.max(-1, Math.min(1, track.pan)) : 0,
    params: { trackName: track.name },
  }
}

/** 默认解析器：读取工程当前轨道/预设与 AudioEngine；仅返回节点准备函数，不立即创建上下文。 */
export function resolveDefaultLiveTarget(target: PerformanceTarget): ResolvedLiveTarget {
  const engine = getAudioEngine()
  if (target.kind === 'track') {
    const state = useProjectStore.getState()
    const track = state.project.tracks.find(
      (t) => t.id === target.trackId && t.kind === 'midi',
    )
    if (!track) throw new Error('目标 MIDI 轨不存在')
    const { config, warning } = trackLiveConfig(track)
    const tracksSnapshot = state.project.tracks
    const resolved: ResolvedLiveTarget = {
      config,
      targetLabel: track.name,
      presetName: config.name,
      presetKind: config.kind,
      preset: presetSnapshotForTrack(track, config, warning),
      prepare: () => engine.getLiveOutput(track, tracksSnapshot),
    }
    if (warning) resolved.warning = warning
    return resolved
  }
  const preset = PERFORMANCE_PRESETS.find((p) => p.id === target.presetId)
  if (!preset) throw new Error('演奏预设不存在')
  const config: LiveInstrumentConfig =
    preset.kind === 'drumKit'
      ? { kind: 'drumKit', name: preset.name }
      : {
          kind: 'synth',
          name: preset.name,
          synthParams: resolveBuiltInSynthParams(preset.source) ?? DEFAULT_SYNTH,
        }
  return {
    config,
    targetLabel: preset.name,
    presetName: preset.name,
    presetKind: preset.kind,
    preset: { ...preset },
    prepare: () => engine.getLiveOutput(null),
  }
}

function presetFromResolved(
  target: PerformanceTarget,
  resolved: ResolvedLiveTarget,
): InstrumentPreset {
  if (resolved.preset) return { ...resolved.preset }
  const source =
    resolved.config.kind === 'drumKit'
      ? 'gm:drums'
      : resolved.config.kind === 'synth'
        ? 'built-in:triangle'
        : resolved.config.kind === 'sf2'
          ? 'file:unknown.sf2'
          : 'sampler:unknown'
  return {
    id: target.kind === 'track' ? `track:${target.trackId}` : target.presetId,
    name: resolved.presetName || resolved.config.name,
    kind: resolved.presetKind,
    trackId: target.kind === 'track' ? target.trackId : undefined,
    surface: resolved.presetKind === 'drumKit' ? 'pads' : 'keys',
    source,
    program: resolved.config.program,
    volume: 0.8,
    pan: 0,
  }
}

export class InputRouter {
  private runtime: LiveRuntimeLike
  private resolveTarget: TargetResolver
  private target: PerformanceTarget | null = null
  private resolvedTarget: ResolvedLiveTarget | null = null
  private prepared = false
  private targetLabel = ''
  private presetName = ''
  private presetKind: PerformancePresetKind = 'synth'
  private preset: InstrumentPreset | null = null
  private error: string | null = null
  private octave = 0
  private transpose = 0
  private velocityCurve = 1
  private volume = 0.8
  private sustainDown = false
  private pitchBendValue = 0
  /** 原始按下音高 → 映射后音高栈（允许八度变化/多指同音时正确 noteOff）。 */
  private activeStacks = new Map<number, ActiveNoteEntry[]>()
  private listeners = new Set<() => void>()
  private sink: RoutedPerformanceSink | null = null
  private automationSink: RoutedAutomationSink | null = null
  private controllerMappings: ControllerMapping[] = defaultControllerMappings()

  constructor(options: {
    runtime?: LiveRuntimeLike
    resolveTarget?: TargetResolver
  } = {}) {
    this.runtime = options.runtime ?? new LiveInstrumentRuntime()
    this.resolveTarget = options.resolveTarget ?? resolveDefaultLiveTarget
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** 设置路由后事件出口（Take 录制器 / 测试桩）；传 null 断开。 */
  setEventSink(sink: RoutedPerformanceSink | null): void {
    this.sink = sink
  }

  /** B4-2 自动化事件出口（自动化录制器 / 测试桩）；传 null 断开。 */
  setAutomationSink(sink: RoutedAutomationSink | null): void {
    this.automationSink = sink
  }

  /** 发出白名单自动化事件（界面滑杆/外接 CC 共用；归一化值 clamp 0..1）。 */
  emitAutomation(
    parameter: TrackAutomationParameter,
    value: number,
    source: PerformanceSource = 'touch',
  ): void {
    if (parameter !== 'volume' && parameter !== 'pan') return
    const safe = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0
    this.automationSink?.automation({ source, parameter, value: safe })
  }

  /** B4-3 控制器映射：设置外接 CC -> volume/pan 白名单映射（仅会话内存，不写工程）。 */
  setControllerMappings(mappings: ControllerMapping[]): void {
    this.controllerMappings = normalizeControllerMappings(mappings)
    this.emit()
  }

  getControllerMappings(): ControllerMapping[] {
    return this.controllerMappings.map((mapping) => ({ ...mapping }))
  }

  /**
   * B4-3 外接 MIDI CC：按当前控制器映射转发到自动化 sink；
   * 默认映射 CC7 音量 / CC10 声像（与 B4-2 一致），未匹配/禁用 CC 安全忽略并计数。
   * 返回是否命中并发出自动化事件。
   */
  handleControlChange(controller: number, value: number, channel?: number): boolean {
    this.runtime.setController?.(controller, value)
    const resolved = resolveControllerAutomation(
      this.controllerMappings,
      controller,
      value,
      channel,
    )
    if (resolved) {
      this.emitAutomation(resolved.parameter, resolved.value, 'midi')
      return true
    }
    this.automationSink?.ignored?.(`CC${controller}`)
    return false
  }

  notifyAutomationIgnored(reason: string): void {
    this.automationSink?.ignored?.(reason)
  }

  /** B4-3 MPE：成员通道独立音高弯音 -1..1（不改变全局弯音/录制音高）。 */
  setChannelPitchBend(channel: number, value: number): void {
    if (this.prepared) this.runtime.setChannelPitchBend?.(channel, value)
  }

  /** R0-BQ：外部 MIDI 通道压力转发给 SF2 默认调制器求值。 */
  setChannelPressure(value: number): void {
    this.runtime.setChannelPressure?.(value)
  }

  /** B4-3 MPE：关闭/切换时清除成员通道弯音（恢复仅全局弯音）。 */
  clearChannelExpression(): void {
    if (this.prepared) this.runtime.clearChannelPitchBends?.()
  }

  private emit(): void {
    for (const listener of Array.from(this.listeners)) {
      try {
        listener()
      } catch {
        /* ignore */
      }
    }
  }

  getSnapshot(): InputRouterSnapshot {
    return {
      target: this.target,
      targetLabel: this.targetLabel,
      presetName: this.presetName,
      presetKind: this.presetKind,
      preset: this.preset ? { ...this.preset } : null,
      error: this.error,
      octave: this.octave,
      transpose: this.transpose,
      velocityCurve: this.velocityCurve,
      volume: this.volume,
      sustainDown: this.sustainDown,
      activePitches: Array.from(this.activeStacks.keys()).sort((a, b) => a - b),
      voiceCount: this.runtime.getVoiceCount(),
    }
  }

  getTarget(): PerformanceTarget | null {
    return this.target
  }

  private targetExists(target: PerformanceTarget): boolean {
    const state = useProjectStore.getState()
    if (target.kind === 'track') {
      return state.project.tracks.some((t) => t.id === target.trackId && t.kind === 'midi')
    }
    return PERFORMANCE_PRESETS.some((p) => p.id === target.presetId)
  }

  /** 把当前按住/踏板状态通过出口收尾（录制器关闭音符），然后清空状态。 */
  private releaseActiveToSink(): void {
    const sink = this.sink
    if (sink) {
      for (const stack of this.activeStacks.values()) {
        for (let i = stack.length - 1; i >= 0; i -= 1) {
          const entry = stack[i]!
          sink.noteOff({
            source: entry.source,
            pitch: entry.mapped,
            pointerId: entry.pointerId,
          })
        }
      }
      if (this.sustainDown) sink.sustain(false)
    }
    this.activeStacks.clear()
    this.sustainDown = false
  }

  /** 确保有可用目标：优先当前 MIDI 轨 → 首个 MIDI 轨 → 默认临时预设。 */
  ensureDefaultTarget(): PerformanceTarget | null {
    if (this.target && this.targetExists(this.target)) return this.target
    const state = useProjectStore.getState()
    const current =
      state.project.tracks.find(
        (t) => t.id === state.currentTrackId && t.kind === 'midi',
      ) ?? state.project.tracks.find((t) => t.kind === 'midi')
    const target: PerformanceTarget = current
      ? { kind: 'track', trackId: current.id }
      : { kind: 'preset', presetId: PERFORMANCE_PRESETS[0]!.id }
    this.setTarget(target)
    return this.target
  }

  refreshTargetValidity(): void {
    if (this.target && this.targetExists(this.target)) return
    this.ensureDefaultTarget()
  }

  setTarget(target: PerformanceTarget): string | null {
    this.releaseActiveToSink()
    this.runtime.allNotesOff()
    this.target = target
    try {
      const resolved = this.resolveTarget(target)
      this.resolvedTarget = resolved
      this.targetLabel = resolved.targetLabel
      this.presetName = resolved.presetName
      this.presetKind = resolved.presetKind
      this.preset = presetFromResolved(target, resolved)
      this.error = resolved.warning ?? null
      this.pitchBendValue = 0
      this.runtime.setConfig(resolved.config)
      this.prepared = !resolved.prepare
      if (resolved.ctx && resolved.dest) {
        this.runtime.prepare(resolved.ctx, resolved.dest, resolved.config)
        this.runtime.setVolume(this.volume)
        this.prepared = true
      }
      this.emit()
      return null
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.target = null
      this.resolvedTarget = null
      this.prepared = false
      this.targetLabel = ''
      this.presetName = ''
      this.preset = null
      this.error = message
      this.activeStacks.clear()
      this.runtime.allNotesOff()
      this.emit()
      return message
    }
  }

  private ensurePrepared(): boolean {
    if (this.prepared) return true
    const resolved = this.resolvedTarget
    if (!resolved) return false
    try {
      let ctx = resolved.ctx ?? null
      let dest = resolved.dest ?? null
      if ((!ctx || !dest) && resolved.prepare) {
        const output = resolved.prepare()
        ctx = output.ctx
        dest = output.dest
      }
      if (ctx && dest) {
        this.runtime.prepare(ctx, dest, resolved.config)
        this.runtime.setVolume(this.volume)
        if (this.sustainDown) this.runtime.setSustain(true)
        this.runtime.setPitchBend?.(this.pitchBendValue)
      }
      this.prepared = true
      if (this.error && resolved.warning && this.error === resolved.warning) {
        // keep warning visible
      }
      this.emit()
      return true
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err)
      this.emit()
      return false
    }
  }

  setOctave(value: number): void {
    this.octave = Math.max(-2, Math.min(2, Math.round(Number.isFinite(value) ? value : 0)))
    this.emit()
  }

  setTranspose(value: number): void {
    this.transpose = Math.max(-24, Math.min(24, Math.round(Number.isFinite(value) ? value : 0)))
    this.emit()
  }

  setVelocityCurve(gamma: number): void {
    this.velocityCurve = clampNumber(gamma, 0.5, 1.8, 1)
    this.emit()
  }

  setVolume(value: number): void {
    this.volume = clampNumber(value, 0, 1, 0.8)
    this.runtime.setVolume(this.volume)
    this.emit()
  }

  setSustain(down: boolean): void {
    const next = Boolean(down)
    const changed = next !== this.sustainDown
    this.sustainDown = next
    if (this.prepared) this.runtime.setSustain(this.sustainDown)
    if (changed) this.sink?.sustain(this.sustainDown)
    this.emit()
  }

  /** 实时弯音 -1..1（±2 半音；实时显示与 Synth/Sampler/SF2 生效，不进 Take 音符转换）。 */
  setPitchBend(value: number): void {
    const next = clampNumber(value, -1, 1, 0)
    this.pitchBendValue = next
    if (this.prepared) this.runtime.setPitchBend?.(next)
    this.emit()
  }

  noteOn(
    source: PerformanceSource,
    rawPitch: number,
    rawVelocity: number,
    options: { pointerId?: string; transpose?: boolean; channel?: number } = {},
  ): void {
    if (!this.target) this.ensureDefaultTarget()
    if (!this.target) return
    if (!this.ensurePrepared()) return
    const mapped = mapPerformancePitch(rawPitch, {
      octave: this.octave,
      transpose: this.transpose,
      applyTranspose: options.transpose !== false,
    })
    const velocity = applyVelocityCurve(rawVelocity, this.velocityCurve)
    this.runtime.noteOn(mapped, velocity, undefined, options.channel)
    const raw = clampPerformancePitch(rawPitch)
    const entry: ActiveNoteEntry = {
      mapped,
      source,
      pointerId: options.pointerId,
      channel: options.channel,
    }
    const stack = this.activeStacks.get(raw)
    if (stack) stack.push(entry)
    else this.activeStacks.set(raw, [entry])
    this.sink?.noteOn({
      source,
      pitch: mapped,
      velocity,
      pointerId: options.pointerId,
    })
    this.emit()
  }

  noteOff(
    _source: PerformanceSource,
    rawPitch: number,
    options: { pointerId?: string; transpose?: boolean; channel?: number } = {},
  ): void {
    const raw = clampPerformancePitch(rawPitch)
    const stack = this.activeStacks.get(raw)
    if (!stack || stack.length === 0) return
    let idx = stack.length - 1
    if (options.pointerId !== undefined) {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i]!.pointerId === options.pointerId) {
          idx = i
          break
        }
      }
    }
    const [entry] = stack.splice(idx, 1)
    if (!entry) return
    if (stack.length === 0) this.activeStacks.delete(raw)
    if (this.prepared) this.runtime.noteOff(entry.mapped, undefined, entry.channel)
    this.sink?.noteOff({
      source: entry.source,
      pitch: entry.mapped,
      pointerId: entry.pointerId,
    })
    this.emit()
  }

  /** 单次触发（鼓垫 Roll / 重复敲击）：不进活动键栈，不依赖 noteOff。 */
  triggerOneShot(
    source: PerformanceSource,
    rawPitch: number,
    rawVelocity: number,
    options: { transpose?: boolean; durationSec?: number; pointerId?: string } = {},
  ): void {
    if (!this.target) this.ensureDefaultTarget()
    if (!this.target) return
    if (!this.ensurePrepared()) return
    const mapped = mapPerformancePitch(rawPitch, {
      octave: this.octave,
      transpose: this.transpose,
      applyTranspose: options.transpose !== false,
    })
    const velocity = applyVelocityCurve(rawVelocity, this.velocityCurve)
    const durationSec = options.durationSec ?? 0.08
    this.runtime.triggerOnce(mapped, velocity, durationSec)
    this.sink?.oneShot({
      source,
      pitch: mapped,
      velocity,
      pointerId: options.pointerId,
      durationSec,
    })
    this.emit()
  }

  allNotesOff(): void {
    this.releaseActiveToSink()
    this.pitchBendValue = 0
    if (this.prepared) {
      this.runtime.allNotesOff()
      this.runtime.setSustain(false)
      this.runtime.setPitchBend?.(0)
      this.runtime.clearChannelPitchBends?.()
    }
    this.emit()
  }

  /** 测试/卸载时使用：清理运行时。 */
  dispose(): void {
    this.releaseActiveToSink()
    this.pitchBendValue = 0
    this.runtime.dispose()
    this.prepared = false
    this.emit()
  }
}

/** 应用级单例（演奏台界面共享；不创建 AudioContext，直到首次发声）。 */
export const liveInputRouter = new InputRouter()
