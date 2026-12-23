import {
  AnyClip,
  AudioClip,
  AudioTrack,
  DEFAULT_SAMPLE_RATE,
  isAudioClip,
  isMidiClip,
  type MidiClip,
  type MidiNote,
  type TimeSignature,
} from './Clip'
import { getSynthEngine, DEFAULT_SYNTH, type SynthParams } from './SynthEngine'
import {
  emptyAudioEngineDiagnostics,
  type AudioEngineDiagnostics,
} from './deviceManager'
import { ensureNoiseGateWorklet } from './noiseGateWorklet'
import {
  normalizeAudioLatencyMode,
  type AudioLatencyMode,
} from './audioHardwareOptions'
import { triggerSampleNote } from './Sampler'
import { triggerDrumNote } from './DrumSynth'
import {
  SoundFontPlayer,
  resolveBuiltInSynthParams,
  loadSf2,
  type SoundFont,
} from './SoundFontLoader'
import {
  applyClipFade,
  buildMasterGraph,
  buildReverbGraph,
  buildTrackGraph,
  computeTrackGain,
  projectEndSec,
  type ReverbGraph,
  type TrackGraph,
} from './graph'
import { metronomeClicks, transportPosition } from './transportMath'
import { scheduleTrackAutomationOnParams } from './automation'
import {
  prepareAudioPlayback,
  resolveAudioPlaybackWindow,
} from './playback'
import {
  defaultMetronomePattern,
  metronomeBeatsPerBar,
  METRONOME_SOUND_SPECS,
  type MetronomeAccent,
  type MetronomeSettings,
  type MetronomeSoundId,
} from './Metronome'

interface ActiveSource {
  source: AudioBufferSourceNode
  clipGain: GainNode
  clipId: string
  trackId: string
}

interface LoadedBuffer {
  buffer: AudioBuffer
  name: string
}

export interface PlayOptions {
  tempoBpm?: number
  timeSig?: TimeSignature
  loopStart?: number | null
  loopEnd?: number | null
}

const SCHEDULE_AHEAD_SEC = 2
const LOOP_TICK_MS = 250
const START_DELAY_SEC = 0.08

class AudioEngine {
  private ctx: AudioContext | null = null
  private master: ReturnType<typeof buildMasterGraph> | null = null
  private trackNodes = new Map<string, TrackGraph>()
  private active = new Map<string, ActiveSource[]>()
  private midiClipGains = new Map<string, GainNode[]>()
  private buffers = new Map<string, LoadedBuffer>()
  private sfCache = new Map<string, SoundFont>()
  private sfBytes = new Map<string, ArrayBuffer>()
  private preferredOutputDeviceId: string | null = null
  private preferredLatencyMode: AudioLatencyMode = 'interactive'
  private effectSignatures = new Map<string, string>()

  private reverb: ReverbGraph | null = null
  private reverbEnabled = true
  private reverbLevel = 0.5

  private metronomeBus: GainNode | null = null
  private metronomeEnabled = false
  private metronomePattern: MetronomeAccent[] = defaultMetronomePattern('4/4')
  private metronomeSound: MetronomeSoundId = 'beep'
  private metronomeGain = 0.6

  private masterGainValue = 1
  private trackSendAmounts = new Map<string, number>()

  private startCtxTime = 0
  private startProjectTime = 0
  private lastPosition = 0
  private playing = false
  private paused = false
  private pausedAt = 0
  private _hasEnded = false

  private endTimer: number | null = null
  private loopTimer: number | null = null
  private metronomeTimer: number | null = null
  private rollingMetronome = false
  private nextMetronomeProject = 0
  private playbackEndProject: number | null = null
  private nextLoopCtx = 0
  private loopStart = 0
  private loopEnd = 0
  private loopLen = 0

  private scrubSource: AudioBufferSourceNode | null = null
  private scrubGain: GainNode | null = null
  /** R0-BR：Process 预览试听（不写工程/不经过 transport） */
  private previewSource: AudioBufferSourceNode | null = null
  private previewGain: GainNode | null = null
  private clickNodes = new Set<OscillatorNode>()
  private clickBuffers = new Set<AudioBufferSourceNode>()

  private tracksSnapshot: AudioTrack[] = []
  private clipsSnapshot: AnyClip[] = []
  private lastPlayOpts: PlayOptions = {}
  private _onEndedListener: (() => void) | null = null

  get isPlaying(): boolean {
    return this.playing && !this.paused
  }

  get hasEnded(): boolean {
    return this._hasEnded
  }

  setListenerOnEnded(cb: (() => void) | null): void {
    this._onEndedListener = cb
  }

  private notifyEnded(): void {
    if (this._onEndedListener) this._onEndedListener()
  }

  ensureContext(): AudioContext {
    if (this.ctx) return this.ctx
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    this.ctx = new Ctx({
      latencyHint: this.preferredLatencyMode === 'playback' ? 'playback' : 'interactive',
      sampleRate: DEFAULT_SAMPLE_RATE,
    })
    this.master = buildMasterGraph(this.ctx, this.ctx.destination, this.masterGainValue)
    this.metronomeBus = this.ctx.createGain()
    this.metronomeBus.gain.value = this.metronomeEnabled ? this.metronomeGain : 0
    this.metronomeBus.connect(this.master.gain)
    this.reverb = buildReverbGraph(
      this.ctx,
      this.master.gain,
      this.reverbLevel,
      this.reverbEnabled,
    )
    if (this.preferredOutputDeviceId) {
      void this.applyOutputDevice(this.preferredOutputDeviceId)
    }
    void ensureNoiseGateWorklet(this.ctx).then((ok) => {
      if (ok) this.rebuildWorkletEffects()
    })
    return this.ctx
  }

  /** Worklet 模块异步加载完成后重建包含噪声门的轨道效果链。 */
  private rebuildWorkletEffects(): void {
    if (!this.ctx) return
    for (const track of this.tracksSnapshot) {
      if (!(track.effects ?? []).some((e) => e.enabled && e.type === 'noisegate')) continue
      const graph = this.trackNodes.get(track.id)
      if (graph) graph.rebuildEffects(track.effects ?? [])
    }
  }

  // ===== 音频硬件诊断（R0-AK / BUG-001） =====
  getDiagnostics(): AudioEngineDiagnostics {
    if (!this.ctx) return emptyAudioEngineDiagnostics()
    const ctx = this.ctx
    const dest = ctx.destination as AudioDestinationNode & {
      maxChannelCount?: number
      channelCount?: number
    }
    const baseLatency = typeof ctx.baseLatency === 'number' ? ctx.baseLatency : null
    const outputLatency = typeof ctx.outputLatency === 'number' ? ctx.outputLatency : null
    return {
      active: true,
      state: ctx.state,
      sampleRate: ctx.sampleRate,
      baseLatencyMs: baseLatency === null ? null : baseLatency * 1000,
      outputLatencyMs: outputLatency === null ? null : outputLatency * 1000,
      outputChannels: dest.maxChannelCount ?? dest.channelCount ?? null,
      latencyMode: this.preferredLatencyMode,
    }
  }

  /** R0-BK：启动恢复偏好（AudioContext 尚未创建时记录，ensureContext 用其作为 latencyHint）。 */
  setPreferredLatencyMode(mode: unknown): void {
    const next = normalizeAudioLatencyMode(mode)
    if (this.ctx) return
    this.preferredLatencyMode = next
  }

  getLatencyMode(): AudioLatencyMode {
    return this.preferredLatencyMode
  }

  /**
   * R0-BK / BUG-001：切换延迟模式（interactive ↔ playback）。
   * 已创建 AudioContext 时重建上下文（播放/录音中拒绝，避免丢声音/状态）；
   * 轨道图会被释放，工程/缓冲保留，下一次播放按新上下文重建图。
   */
  async setLatencyMode(mode: unknown): Promise<{ ok: boolean; error?: string }> {
    const next = normalizeAudioLatencyMode(mode)
    if (next === this.preferredLatencyMode) return { ok: true }
    if (this.playing) {
      return { ok: false, error: '播放/录音中不能切换延迟模式，请先停止播放后再试' }
    }
    const previous = this.preferredLatencyMode
    this.preferredLatencyMode = next
    if (!this.ctx) return { ok: true }
    const result = await this.rebuildContextForLatency()
    if (!result.ok) {
      this.preferredLatencyMode = previous
      return result
    }
    return { ok: true }
  }

  private async rebuildContextForLatency(): Promise<{ ok: boolean; error?: string }> {
    const old = this.ctx
    this.stopPreviewBuffer()
    this.stopInternal(false)
    for (const graph of this.trackNodes.values()) graph.dispose()
    this.trackNodes.clear()
    this.sendNodes.clear()
    this.trackSendAmounts.clear()
    this.effectSignatures.clear()
    this.active.clear()
    this.midiClipGains.clear()
    this.clickNodes.clear()
    this.clickBuffers.clear()
    this.reverb = null
    this.master = null
    this.metronomeBus = null
    this.ctx = null
    if (old) {
      try {
        await old.close()
      } catch (err) {
        console.warn('[mondo] 关闭旧 AudioContext 失败：', err)
      }
    }
    try {
      const ctx = this.ensureContext()
      if (ctx.state === 'suspended') {
        try {
          await ctx.resume()
        } catch (err) {
          console.warn('[mondo] 新 AudioContext resume 失败：', err)
        }
      }
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: `重建音频上下文失败：${err instanceof Error ? err.message : String(err)}`,
      }
    }
  }

  private async applyOutputDevice(
    deviceId: string | null,
  ): Promise<{ ok: boolean; error?: string }> {
    const ctx = this.ctx as (AudioContext & {
      setSinkId?: (sinkId: string) => Promise<void>
    }) | null
    if (!ctx) return { ok: true }
    if (typeof ctx.setSinkId !== 'function') {
      return { ok: false, error: '当前音频环境不支持切换输出设备' }
    }
    try {
      await ctx.setSinkId(deviceId ?? '')
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: `切换输出设备失败：${err instanceof Error ? err.message : String(err)}`,
      }
    }
  }

  /** R0-AL：持久化偏好可先于 AudioContext 创建设置，ensureContext 时自动应用。 */
  async setPreferredOutputDevice(
    deviceId: string | null,
  ): Promise<{ ok: boolean; error?: string }> {
    const normalized = deviceId && deviceId.trim() ? deviceId.trim() : null
    this.preferredOutputDeviceId = normalized
    if (!this.ctx) return { ok: true }
    return this.applyOutputDevice(normalized)
  }

  async setOutputDevice(deviceId: string | null): Promise<{ ok: boolean; error?: string }> {
    const normalized = deviceId && deviceId.trim() ? deviceId.trim() : null
    this.preferredOutputDeviceId = normalized
    this.ensureContext()
    return this.applyOutputDevice(normalized)
  }

  playTestTone(freq = 440, durationSec = 0.35, gainValue = 0.18): void {
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') void ctx.resume()
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.value = Math.max(20, Math.min(12000, freq))
    const gain = ctx.createGain()
    const dur = Math.max(0.05, Math.min(2, durationSec))
    const level = Math.max(0, Math.min(0.5, gainValue))
    const now = ctx.currentTime
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(level, now + 0.01)
    gain.gain.setValueAtTime(level, now + Math.max(0.02, dur - 0.03))
    gain.gain.linearRampToValueAtTime(0, now + dur)
    osc.connect(gain)
    gain.connect(this.master?.gain ?? ctx.destination)
    osc.start(now)
    osc.stop(now + dur + 0.02)
    osc.onended = () => {
      try {
        osc.disconnect()
      } catch {
        /* 释放阶段忽略：节点可能已断开 */
      }
      try {
        gain.disconnect()
      } catch {
        /* 释放阶段忽略：节点可能已断开 */
      }
    }
  }

  /** R0-AN：声道映射诊断（StereoPanner 硬左/硬右发出测试音；无 StereoPanner 时降级为居中单声道测试音）。 */
  playChannelTestTone(
    channel: 0 | 1,
    freq = channel === 0 ? 440 : 660,
    durationSec = 0.35,
    gainValue = 0.18,
  ): void {
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') void ctx.resume()
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.value = Math.max(20, Math.min(12000, freq))
    const gain = ctx.createGain()
    const dur = Math.max(0.05, Math.min(2, durationSec))
    const level = Math.max(0, Math.min(0.5, gainValue))
    const now = ctx.currentTime
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(level, now + 0.01)
    gain.gain.setValueAtTime(level, now + Math.max(0.02, dur - 0.03))
    gain.gain.linearRampToValueAtTime(0, now + dur)
    osc.connect(gain)
    const dest = this.master?.gain ?? ctx.destination
    let panner: StereoPannerNode | null = null
    if (typeof ctx.createStereoPanner === 'function') {
      panner = ctx.createStereoPanner()
      panner.pan.value = channel === 0 ? -1 : 1
      gain.connect(panner)
      panner.connect(dest)
    } else {
      gain.connect(dest)
    }
    osc.start(now)
    osc.stop(now + dur + 0.02)
    osc.onended = () => {
      try {
        osc.disconnect()
      } catch {
        /* 释放阶段忽略：节点可能已断开 */
      }
      try {
        gain.disconnect()
      } catch {
        /* 释放阶段忽略：节点可能已断开 */
      }
      if (panner) {
        try {
          panner.disconnect()
        } catch {
          /* 释放阶段忽略：节点可能已断开 */
        }
      }
    }
  }

  // ===== Reverb =====
  initReverbBus(level = 0.5): void {
    this.reverbLevel = level
    if (!this.ctx || !this.master) return
    if (!this.reverb) {
      this.reverb = buildReverbGraph(this.ctx, this.master.gain, level, this.reverbEnabled)
    }
  }

  setTrackSend(trackId: string, amount: number): void {
    this.trackSendAmounts.set(trackId, amount)
    const graph = this.trackNodes.get(trackId)
    if (!graph || !this.ctx || !this.reverb) return
    const send = this.getOrCreateSend(trackId, graph)
    if (send) send.gain.setTargetAtTime(amount, this.ctx.currentTime, 0.01)
  }

  private getOrCreateSend(trackId: string, graph: TrackGraph): GainNode | null {
    if (!this.ctx || !this.reverb) return null
    const existing = this.sendNodes.get(trackId)
    if (existing) return existing
    const send = this.ctx.createGain()
    const amount = this.trackSendAmounts.get(trackId) ?? 0
    send.gain.value = amount
    graph.analyser.connect(send)
    send.connect(this.reverb.input)
    this.sendNodes.set(trackId, send)
    return send
  }

  private sendNodes = new Map<string, GainNode>()

  setReverbBusEnabled(enabled: boolean): void {
    this.reverbEnabled = enabled
    if (!this.reverb) return
    this.reverb.setEnabled(enabled, this.reverbLevel)
  }

  setReverbBusLevel(level: number): void {
    this.reverbLevel = level
    if (!this.reverb) return
    this.reverb.setLevel(level)
    this.reverb.setEnabled(this.reverbEnabled, level)
  }

  setMasterGain(value: number): void {
    this.masterGainValue = Math.max(0, Math.min(4, value))
    if (!this.master || !this.ctx) return
    this.master.gain.gain.setTargetAtTime(this.masterGainValue, this.ctx.currentTime, 0.01)
  }

  getMasterGain(): number {
    return this.masterGainValue
  }

  // ===== Metronome =====
  setMetronomeConfig(settings: MetronomeSettings): void {
    const wasEnabled = this.metronomeEnabled
    this.metronomeEnabled = settings.enabled
    this.metronomePattern = settings.pattern.length
      ? settings.pattern
      : defaultMetronomePattern('4/4')
    this.metronomeSound = settings.sound
    this.metronomeGain = Math.max(0, Math.min(1.5, settings.gain))
    if (this.metronomeBus && this.ctx) {
      this.metronomeBus.gain.setTargetAtTime(
        this.metronomeEnabled ? this.metronomeGain : 0,
        this.ctx.currentTime,
        0.01,
      )
    }
    if (!this.playing || !this.rollingMetronome) return
    if (this.metronomeEnabled) {
      if (!wasEnabled || this.metronomeTimer === null) {
        this.startRollingMetronome(this.lastPlayOpts)
      }
    } else if (this.metronomeTimer !== null) {
      clearInterval(this.metronomeTimer)
      this.metronomeTimer = null
    }
  }

  setMetronomeEnabled(enabled: boolean): void {
    this.setMetronomeConfig({
      enabled,
      pattern: this.metronomePattern,
      sound: this.metronomeSound,
      gain: this.metronomeGain,
    })
  }

  /** 立即（或指定 ctx 时间）播一声节拍，用于录音预备拍。 */
  playClickAt(when?: number, strong = true, viaMetronomeBus = false): void {
    if (!this.ctx) return
    const at = when ?? this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = strong ? 'square' : 'sine'
    osc.frequency.value = strong ? 1000 : 800
    const peak = strong ? 0.4 : 0.2
    g.gain.setValueAtTime(peak, at)
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.04)
    const dest = viaMetronomeBus
      ? this.metronomeBus ?? this.master?.gain ?? this.ctx.destination
      : this.master?.gain ?? this.ctx.destination
    osc.connect(g).connect(dest)
    this.clickNodes.add(osc)
    osc.onended = () => {
      this.clickNodes.delete(osc)
      try {
        osc.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      try {
        g.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
    }
    osc.start(at)
    osc.stop(at + 0.06)
  }

  /**
   * R0-BR：Process 预览试听。通过 master 输出播放处理结果，不启动 transport、不写工程；
   * 再次调用或 stopPreviewBuffer 会停止上一次预览。
   */
  previewAudioBuffer(buffer: AudioBuffer, onEnded?: () => void): void {
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') void ctx.resume()
    this.stopPreviewBuffer()
    const target = this.master?.gain ?? ctx.destination
    const gain = ctx.createGain()
    gain.gain.value = 1
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.connect(gain)
    gain.connect(target)
    const cleanup = () => {
      try {
        source.disconnect()
      } catch {
        /* 清理/释放阶段忽略：预览源可能已断开 */
      }
      try {
        gain.disconnect()
      } catch {
        /* 清理/释放阶段忽略：预览增益可能已断开 */
      }
      if (this.previewSource === source) {
        this.previewSource = null
        this.previewGain = null
      }
      onEnded?.()
    }
    source.onended = cleanup
    this.previewSource = source
    this.previewGain = gain
    source.start()
  }

  stopPreviewBuffer(): void {
    const source = this.previewSource
    this.previewSource = null
    this.previewGain = null
    if (!source) return
    try {
      source.stop()
    } catch {
      /* 清理/释放阶段忽略：预览源可能已停止 */
    }
    try {
      source.disconnect()
    } catch {
      /* 清理/释放阶段忽略：预览源可能已断开 */
    }
  }

  /**
   * 演奏台实时输出（B0）：返回交互式 AudioContext 与目标节点。
   * - 传入 MIDI 轨时走该轨的 gain/pan/effects/sends 链路（图输入节点）；
   * - 不传轨时走 master 预览总线（临时预设试听）。
   * 不启动整段 transport，也不写工程。
   */
  getLiveOutput(
    track?: AudioTrack | null,
    allTracks?: AudioTrack[],
  ): { ctx: AudioContext; dest: AudioNode } {
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') void ctx.resume()
    if (track) {
      const tracks = allTracks && allTracks.length > 0 ? allTracks : [track]
      this.tracksSnapshot = tracks
      this.pruneTrackGraphs(tracks)
      const graph = this.getOrCreateTrackGraph(track)
      this.rebuildEffects(track)
      this.applyAllTrackGains(tracks)
      if (track.sends?.reverb !== undefined) {
        this.trackSendAmounts.set(track.id, track.sends.reverb)
      }
      this.getOrCreateSend(track.id, graph)
      return { ctx, dest: graph.input }
    }
    return { ctx, dest: this.master?.gain ?? ctx.destination }
  }

  /** 采样乐器试听：按轨道当前的 sampler 设置触发一个音。 */
  previewSamplerNote(track: AudioTrack, pitch: number, durationSec = 0.5): void {
    const sampler = track.sampler
    if (!sampler) return
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') void ctx.resume()
    const buffer = this.getBuffer(sampler.sampleMediaId ?? sampler.sampleFile)
    if (!buffer) return
    const dest = ctx.createGain()
    dest.gain.value = 1
    dest.connect(this.master?.gain ?? ctx.destination)
    triggerSampleNote(ctx, dest, buffer, sampler, {
      pitch,
      velocity: 110,
      when: ctx.currentTime + 0.02,
      durationSec,
    })
    window.setTimeout(() => {
      try {
        dest.disconnect()
      } catch {
        /* ignore */
      }
    }, (durationSec + sampler.release + 0.5) * 1000)
  }

  /** 试听一段 MIDI 音符（草稿/读法/建议卡用），不改工程，不经过轨道效果。 */
  previewMidiNotes(track: AudioTrack, notes: MidiNote[]): void {
    if (notes.length === 0) return
    const ctx = this.ensureContext()
    this.schedulePreviewMidiNotes(track, notes, ctx.currentTime + 0.04)
  }

  /**
   * 试听一段 MIDI 音符并指定 AudioContext 起始时间（B4 循环叠录监听已录层用）。
   * 返回 stop() 可立即淡出并断开本次试听输出，不影响工程播放/其他试听。
   */
  schedulePreviewMidiNotes(
    track: AudioTrack,
    notes: MidiNote[],
    atCtxTime: number,
  ): { stop: () => void } {
    if (notes.length === 0) return { stop: () => undefined }
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') void ctx.resume()
    const dest = ctx.createGain()
    dest.gain.value = 1
    dest.connect(this.master?.gain ?? ctx.destination)
    const startAt = Number.isFinite(atCtxTime)
      ? Math.max(atCtxTime, ctx.currentTime + 0.005)
      : ctx.currentTime + 0.04
    const sampler = track.sampler
    const sampleBuffer = sampler ? this.getBuffer(sampler.sampleMediaId ?? sampler.sampleFile) : null
    let sfPlayer: SoundFontPlayer | null = null
    let builtinParams: SynthParams = DEFAULT_SYNTH
    if (track.instrument && !sampler) {
      if (track.instrument.source.startsWith('built-in:')) {
        const p = resolveBuiltInSynthParams(track.instrument.source)
        if (p) builtinParams = p
      } else {
        const sf = this.sfCache.get(track.instrument.source)
        if (sf) sfPlayer = new SoundFontPlayer(sf)
      }
    }
    let maxEnd = 0
    for (const note of notes) {
      const when = startAt + note.startSec
      if (track.drumKit) {
        triggerDrumNote(ctx, dest, note, when)
      } else if (sampler && sampleBuffer) {
        triggerSampleNote(ctx, dest, sampleBuffer, sampler, {
          pitch: note.pitch,
          velocity: note.velocity,
          when,
          durationSec: note.durationSec,
        })
      } else if (sfPlayer) {
        sfPlayer.triggerNote(ctx, dest, note, when, {
          program: track.instrument?.program ?? 0,
        })
      } else {
        getSynthEngine().triggerNote(ctx, dest, note, when, builtinParams)
      }
      maxEnd = Math.max(maxEnd, note.startSec + note.durationSec)
    }
    let disconnected = false
    const disconnect = () => {
      if (disconnected) return
      disconnected = true
      try {
        dest.disconnect()
      } catch {
        /* ignore */
      }
    }
    const startLead = Math.max(0, startAt - ctx.currentTime)
    const timer = window.setTimeout(disconnect, (maxEnd + 1.5 + startLead) * 1000)
    let stopped = false
    return {
      stop: () => {
        if (stopped) return
        stopped = true
        window.clearTimeout(timer)
        const now = ctx.currentTime
        try {
          const value = dest.gain.value
          dest.gain.cancelScheduledValues(now)
          dest.gain.setValueAtTime(value, now)
          dest.gain.linearRampToValueAtTime(0, now + 0.015)
        } catch {
          /* ignore */
        }
        window.setTimeout(disconnect, 40)
      },
    }
  }

  /**
   * 试听节拍器音色：按当前速度和拍号连续播放几拍。
   * 走独立的临时 bus，不改变工程里的节拍器音量/开关。
   */
  previewMetronomeSound(
    sound: MetronomeSoundId,
    gain: number,
    tempoBpm: number,
    timeSignature: string,
    seconds = 3,
  ): void {
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') void ctx.resume()
    const dest = ctx.createGain()
    dest.gain.value = Math.max(0, Math.min(1.5, gain))
    dest.connect(this.master?.gain ?? ctx.destination)
    const tempo = tempoBpm > 0 ? tempoBpm : 120
    const beats = metronomeBeatsPerBar(timeSignature)
    const interval = timeSignature === '6/8' ? 60 / tempo / 2 : 60 / tempo
    const count = Math.max(1, Math.min(24, Math.ceil(seconds / interval)))
    const start = ctx.currentTime + 0.06
    for (let i = 0; i < count; i++) {
      this.playMetronomeClick(start + i * interval, i % beats === 0 ? 'strong' : 'weak', sound, dest)
    }
    window.setTimeout(() => {
      try {
        dest.disconnect()
      } catch {
        /* ignore */
      }
    }, (count * interval + 0.6) * 1000)
  }

  // ===== Scrub preview =====
  /**
   * 播放头拖动时的小段试听。只发 60-80ms 的片段，不进入 transport 调度。
   * 会先停掉上一段，避免快速拖动时叠音。
   */
  scrubAt(tracks: AudioTrack[], clips: AnyClip[], time: number, durationSec = 0.08): void {
    const ctx = this.ensureContext()
    this.stopScrub()
    const trackMap = new Map(tracks.map((t) => [t.id, t]))
    for (const clip of clips) {
      if (!isAudioClip(clip)) continue
      const start = clip.startTime
      const end = clip.startTime + clip.duration
      if (time < start || time >= end) continue
      const track = trackMap.get(clip.trackId)
      if (!track || computeTrackGain(track, tracks) <= 0) continue
      const buffer = clip.buffer ?? this.getBuffer(clip.filePath)
      if (!buffer) continue
      const window = resolveAudioPlaybackWindow(clip, buffer.duration, time, time + durationSec)
      if (!window) continue
      const playDuration = window.outputDurationSec
      if (playDuration <= 0.002) continue
      const prepared = prepareAudioPlayback(ctx, buffer, window, clip.preservePitch === true)

      const source = ctx.createBufferSource()
      source.buffer = prepared.buffer
      source.playbackRate.value = prepared.playbackRate
      const gain = ctx.createGain()
      source.connect(gain)
      gain.connect(this.master?.gain ?? ctx.destination)
      const now = ctx.currentTime
      const level = 0.22
      gain.gain.setValueAtTime(0, now)
      gain.gain.linearRampToValueAtTime(level, now + 0.004)
      gain.gain.setValueAtTime(level, now + Math.max(0.005, playDuration - 0.006))
      gain.gain.linearRampToValueAtTime(0, now + playDuration)
      source.start(
        now,
        prepared.bufferOffsetSec,
        prepared.bufferDurationSec,
      )
      source.onended = () => {
        try {
          source.disconnect()
        } catch {
          /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
        }
        try {
          gain.disconnect()
        } catch {
          /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
        }
        if (this.scrubSource === source) {
          this.scrubSource = null
          this.scrubGain = null
        }
      }
      this.scrubSource = source
      this.scrubGain = gain
      return
    }
  }

  stopScrub(): void {
    if (this.scrubSource) {
      try {
        this.scrubSource.stop()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      try {
        this.scrubSource.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      this.scrubSource = null
    }
    if (this.scrubGain) {
      try {
        this.scrubGain.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      this.scrubGain = null
    }
  }

  // ===== Analysers / buffers =====
  getMasterAnalyser(): AnalyserNode | null {
    return this.master?.analyser ?? null
  }

  getTrackAnalyser(trackId: string): AnalyserNode | null {
    return this.trackNodes.get(trackId)?.analyser ?? null
  }

  async loadWav(arrayBuffer: ArrayBuffer, key: string, name: string): Promise<AudioBuffer> {
    const ctx = this.ensureContext()
    const copy = arrayBuffer.slice(0)
    const buffer = await ctx.decodeAudioData(copy)
    this.buffers.set(key, { buffer, name })
    return buffer
  }

  hasBuffer(key: string): boolean {
    return this.buffers.has(key)
  }

  getBuffer(key: string): AudioBuffer | undefined {
    return this.buffers.get(key)?.buffer
  }

  setBuffer(key: string, buffer: AudioBuffer, name: string): void {
    this.buffers.set(key, { buffer, name })
  }

  removeBuffer(key: string): void {
    this.buffers.delete(key)
  }

  /** R1-B：切换/重载工程时清空媒体缓冲，避免旧会话缓存掩盖磁盘媒体缺失。 */
  clearBuffers(): void {
    this.buffers.clear()
  }

  async loadInstrumentFile(sourceKey: string, absPath: string): Promise<void> {
    const ctx = this.ensureContext()
    let buf: ArrayBuffer
    try {
      const response = await fetch(absPath)
      buf = await response.arrayBuffer()
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      throw new Error(`loadInstrumentFile: failed to fetch ${absPath}: ${reason}`)
    }
    const sf = await loadSf2(ctx, buf)
    this.setInstrument(sourceKey, sf, buf)
  }

  hasInstrument(source: string): boolean {
    if (source.startsWith('built-in:')) return true
    return this.sfCache.has(source)
  }

  getInstrument(source: string): SoundFont | null {
    return this.sfCache.get(source) ?? null
  }

  /** R0-AF：SF2 加载时保留原始字节，保存工程时随工程写入 media/instruments。 */
  setInstrument(sourceKey: string, sf: SoundFont, bytes?: ArrayBuffer): void {
    this.sfCache.set(sourceKey, sf)
    if (bytes) this.sfBytes.set(sourceKey, bytes.slice(0))
  }

  getInstrumentBytes(source: string): ArrayBuffer | null {
    const bytes = this.sfBytes.get(source)
    return bytes ? bytes.slice(0) : null
  }

  listInstruments(): Array<{ source: string; sf: SoundFont }> {
    const out: Array<{ source: string; sf: SoundFont }> = []
    for (const [source, sf] of this.sfCache) {
      if (source.startsWith('file:')) out.push({ source, sf })
    }
    return out
  }

  clearInstruments(): void {
    this.sfCache.clear()
    this.sfBytes.clear()
  }

  // ===== Track graph =====
  private getOrCreateTrackGraph(track: AudioTrack): TrackGraph {
    const ctx = this.ensureContext()
    let graph = this.trackNodes.get(track.id)
    if (graph) return graph
    graph = buildTrackGraph(ctx, track, this.tracksSnapshot, this.master!.gain)
    this.trackNodes.set(track.id, graph)
    if (track.sends?.reverb !== undefined) {
      this.trackSendAmounts.set(track.id, track.sends.reverb)
    }
    this.getOrCreateSend(track.id, graph)
    return graph
  }

  rebuildEffects(track: AudioTrack): void {
    if (!this.ctx) return
    const graph = this.trackNodes.get(track.id)
    if (!graph) {
      this.getOrCreateTrackGraph(track)
      return
    }
    const signature = JSON.stringify(track.effects ?? [])
    if (this.effectSignatures.get(track.id) === signature) {
      // 结构没变，只同步参数，避免每次播放都重建整条效果链
      this.syncEffectParams(track)
      return
    }
    graph.rebuildEffects(track.effects ?? [])
    this.effectSignatures.set(track.id, signature)
  }

  syncEffectParams(track: AudioTrack): void {
    const graph = this.trackNodes.get(track.id)
    if (!graph) return
    const map = new Map(graph.effects.map((n) => [n.instance.id, n]))
    for (const inst of track.effects ?? []) {
      if (!inst.enabled) continue
      const node = map.get(inst.id)
      if (node) node.update(inst)
    }
  }

  applyTrackState(track: AudioTrack): void {
    if (!this.ctx) return
    const graph = this.getOrCreateTrackGraph(track)
    const t = this.ctx.currentTime
    graph.gain.gain.cancelScheduledValues(t)
    graph.gain.gain.setTargetAtTime(
      computeTrackGain(track, this.tracksSnapshot.length ? this.tracksSnapshot : [track]),
      t,
      0.01,
    )
    graph.panner.pan.setTargetAtTime(track.pan, t, 0.01)
  }

  private applyAllTrackGains(tracks: AudioTrack[]): void {
    if (!this.ctx) return
    for (const track of tracks) {
      const graph = this.trackNodes.get(track.id)
      if (!graph) continue
      const t = this.ctx.currentTime
      graph.gain.gain.cancelScheduledValues(t)
      graph.gain.gain.setTargetAtTime(computeTrackGain(track, tracks), t, 0.01)
      graph.panner.pan.setTargetAtTime(track.pan, t, 0.01)
    }
  }

  // ===== Transport =====
  async play(
    tracks: AudioTrack[],
    clips: AnyClip[],
    fromTime: number,
    opts?: PlayOptions,
  ): Promise<void> {
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') await ctx.resume()

    this.stopInternal(false)
    this.tracksSnapshot = tracks
    this.clipsSnapshot = clips
    this.lastPlayOpts = opts ?? {}
    const playOpts = this.lastPlayOpts

    this.setMasterGain(this.masterGainValue)
    this.pruneTrackGraphs(tracks)
    for (const track of tracks) {
      const graph = this.getOrCreateTrackGraph(track)
      this.rebuildEffects(track)
      if (track.sends?.reverb !== undefined) {
        this.trackSendAmounts.set(track.id, track.sends.reverb)
      }
      this.getOrCreateSend(track.id, graph)
    }
    this.applyAllTrackGains(tracks)

    const maxEnd = projectEndSec(clips)
    const startAt = ctx.currentTime + START_DELAY_SEC
    this.startCtxTime = startAt
    this.startProjectTime = Math.max(0, fromTime)
    this.lastPosition = this.startProjectTime
    this._hasEnded = false
    this.playing = true
    this.paused = false

    const loopStart = playOpts.loopStart ?? null
    const loopEnd = playOpts.loopEnd ?? null
    const loopActive =
      loopStart !== null &&
      loopEnd !== null &&
      loopEnd - loopStart >= 0.05 &&
      this.startProjectTime < loopEnd

    if (loopActive) {
      this.loopStart = loopStart
      this.loopEnd = loopEnd
      this.loopLen = loopEnd - loopStart
      this.rollingMetronome = false
      this.playbackEndProject = null
      this.scheduleWindow(this.startProjectTime, loopEnd, startAt, playOpts, true)
      this.nextLoopCtx = startAt + (loopEnd - this.startProjectTime)
      this.topUpLoop(playOpts)
      this.loopTimer = window.setInterval(() => this.topUpLoop(playOpts), LOOP_TICK_MS)
    } else {
      this.loopStart = 0
      this.loopEnd = 0
      this.loopLen = 0
      this.rollingMetronome = true
      this.playbackEndProject = maxEnd > this.startProjectTime ? maxEnd : null
      const total = maxEnd - this.startProjectTime
      if (maxEnd > this.startProjectTime) {
        // 音频 / MIDI 一次排到工程末尾；节拍器用滚动窗口，避免长工程一次排几千个 click。
        this.scheduleWindow(this.startProjectTime, maxEnd, startAt, playOpts, false)
        this.startRollingMetronome(playOpts)
        this.endTimer = window.setTimeout(
          () => {
            this._hasEnded = true
            this.playing = false
            this.lastPosition = maxEnd
            this.rollingMetronome = false
            this.stopActiveSources()
            this.clearTimers()
            this.notifyEnded()
          },
          Math.max(50, (total + START_DELAY_SEC + 0.05) * 1000),
        )
      } else {
        // 空工程 / 播放头在内容之后：允许“虚空播放”，节拍器继续走
        this.startRollingMetronome(playOpts)
      }
    }
  }

  private startRollingMetronome(opts: PlayOptions): void {
    if (!this.ctx || !this.playing) return
    const nowProject =
      this.startProjectTime + Math.max(0, this.ctx.currentTime - this.startCtxTime)
    this.nextMetronomeProject = Math.max(this.startProjectTime, nowProject)
    if (this.playbackEndProject !== null) {
      this.nextMetronomeProject = Math.min(this.nextMetronomeProject, this.playbackEndProject)
    }
    if (this.metronomeTimer !== null) {
      clearInterval(this.metronomeTimer)
      this.metronomeTimer = null
    }
    if (!this.metronomeEnabled) return
    this.topUpRollingMetronome(opts)
    this.metronomeTimer = window.setInterval(
      () => this.topUpRollingMetronome(opts),
      LOOP_TICK_MS,
    )
  }

  private topUpRollingMetronome(opts: PlayOptions): void {
    if (!this.ctx || !this.playing || !this.rollingMetronome) return
    if (this.playbackEndProject !== null && this.nextMetronomeProject >= this.playbackEndProject) {
      return
    }
    const nowProject =
      this.startProjectTime + Math.max(0, this.ctx.currentTime - this.startCtxTime)
    if (this.nextMetronomeProject < nowProject) this.nextMetronomeProject = nowProject
    const horizonRaw = nowProject + SCHEDULE_AHEAD_SEC
    const horizon =
      this.playbackEndProject !== null
        ? Math.min(horizonRaw, this.playbackEndProject)
        : horizonRaw
    let guard = 0
    while (this.nextMetronomeProject < horizon) {
      const from = this.nextMetronomeProject
      const to = Math.min(horizon, from + 1)
      if (to <= from) break
      const ctxStart = this.startCtxTime + (from - this.startProjectTime)
      this.scheduleMetronome(from, to, ctxStart, opts)
      this.nextMetronomeProject = to
      guard++
      if (guard >= 16) break
    }
  }

  private topUpLoop(opts: PlayOptions): void {
    if (!this.ctx || !this.playing || this.loopLen <= 0) return
    let guard = 0
    while (this.nextLoopCtx < this.ctx.currentTime + SCHEDULE_AHEAD_SEC) {
      this.scheduleWindow(this.loopStart, this.loopEnd, this.nextLoopCtx, opts)
      this.nextLoopCtx += this.loopLen
      guard++
      // 防御极小循环区间导致一次性排上千个窗口
      if (guard >= 64) break
    }
  }

  private scheduleWindow(
    from: number,
    to: number,
    ctxStart: number,
    opts: PlayOptions,
    includeMetronome = true,
  ): void {
    if (!this.ctx || to <= from) return
    const trackMap = new Map(this.tracksSnapshot.map((t) => [t.id, t]))
    // B4-2：轨道自动化（volume/pan）按窗口调度；实时与离线 Bounce 共用同一映射函数
    for (const track of this.tracksSnapshot) {
      if (!track.automation || track.automation.length === 0) continue
      const graph = this.trackNodes.get(track.id) ?? this.getOrCreateTrackGraph(track)
      scheduleTrackAutomationOnParams(
        graph.gain.gain,
        graph.panner.pan,
        track.automation,
        computeTrackGain(track, this.tracksSnapshot),
        track.pan,
        from,
        to,
        ctxStart,
      )
    }

    for (const clip of this.clipsSnapshot) {
      const track = trackMap.get(clip.trackId)
      if (!track) continue
      const graph = this.getOrCreateTrackGraph(track)
      const clipStart = clip.startTime
      const clipEnd = clip.startTime + clip.duration
      if (clipEnd <= from || clipStart >= to) continue

      if (isAudioClip(clip)) {
        this.scheduleAudioClip(clip, graph, from, to, ctxStart)
      } else if (isMidiClip(clip)) {
        this.scheduleMidiClip(clip, track, graph, from, to, ctxStart)
      }
    }

    if (includeMetronome) this.scheduleMetronome(from, to, ctxStart, opts)
  }

  private scheduleAudioClip(
    clip: AudioClip,
    graph: TrackGraph,
    from: number,
    to: number,
    ctxStart: number,
  ): void {
    if (!this.ctx) return
    const buffer = clip.buffer ?? this.getBuffer(clip.filePath)
    if (!buffer) return
    const window = resolveAudioPlaybackWindow(clip, buffer.duration, from, to)
    if (!window) return

    const playStart = window.playStartSec
    const duration = window.outputDurationSec
    if (duration <= 0) return
    const prepared = prepareAudioPlayback(this.ctx, buffer, window, clip.preservePitch === true)

    const source = this.ctx.createBufferSource()
    source.buffer = prepared.buffer
    source.playbackRate.value = prepared.playbackRate
    const clipGain = this.ctx.createGain()
    applyClipFade(
      clipGain.gain,
      ctxStart + (playStart - from),
      duration,
      clip.gain,
      playStart - clip.startTime,
      clip.duration,
      clip.fadeIn ?? 0,
      clip.fadeOut ?? 0,
    )
    source.connect(clipGain)
    clipGain.connect(graph.input)

    const when = ctxStart + (playStart - from)
    source.start(
      when,
      prepared.bufferOffsetSec,
      prepared.bufferDurationSec,
    )
    source.onended = () => {
      try {
        source.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      try {
        clipGain.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      const list = this.active.get(clip.id)
      if (list) {
        const next = list.filter((s) => s.source !== source)
        if (next.length) this.active.set(clip.id, next)
        else this.active.delete(clip.id)
      }
    }

    const list = this.active.get(clip.id) ?? []
    list.push({ source, clipGain, clipId: clip.id, trackId: clip.trackId })
    this.active.set(clip.id, list)
  }

  private scheduleMidiClip(
    clip: MidiClip,
    track: AudioTrack,
    graph: TrackGraph,
    from: number,
    to: number,
    ctxStart: number,
  ): void {
    if (!this.ctx || clip.notes.length === 0) return
    const midiGain = this.ctx.createGain()
    midiGain.gain.value = 1
    midiGain.connect(graph.input)

    const synth = getSynthEngine()
    let sfPlayer: SoundFontPlayer | null = null
    let builtinParams: SynthParams = DEFAULT_SYNTH
    const sampler = track.sampler
    const sampleKey = sampler ? sampler.sampleMediaId ?? sampler.sampleFile : ''
    const sampleBuffer = sampler ? this.getBuffer(sampleKey) ?? null : null
    if (track.instrument && !sampler) {
      if (track.instrument.source.startsWith('built-in:')) {
        const p = resolveBuiltInSynthParams(track.instrument.source)
        if (p) builtinParams = p
      } else {
        const sf = this.sfCache.get(track.instrument.source)
        if (sf) sfPlayer = new SoundFontPlayer(sf)
      }
    }

    let any = false
    let maxEndSec = 0
    for (const note of clip.notes) {
      const absStart = clip.startTime + note.startSec
      const absEnd = absStart + note.durationSec
      const playStart = Math.max(absStart, from)
      const playEnd = Math.min(absEnd, to)
      if (playEnd <= playStart) continue
      const duration = playEnd - playStart
      if (playEnd > maxEndSec) maxEndSec = playEnd
      const when = ctxStart + (playStart - from)
      const adjusted: MidiNote = { ...note, durationSec: duration }
      if (track.drumKit) {
        triggerDrumNote(this.ctx, midiGain, note, when)
      } else if (sampler && sampleBuffer) {
        triggerSampleNote(this.ctx, midiGain, sampleBuffer, sampler, {
          pitch: note.pitch,
          velocity: note.velocity,
          when,
          durationSec: duration,
        })
      } else if (sfPlayer) {
        sfPlayer.triggerNote(this.ctx, midiGain, adjusted, when, {
          program: track.instrument?.program ?? 0,
        })
      } else {
        synth.triggerNote(this.ctx, midiGain, adjusted, when, builtinParams)
      }
      any = true
    }

    if (!any) {
      midiGain.disconnect()
      return
    }
    const list = this.midiClipGains.get(clip.id) ?? []
    list.push(midiGain)
    this.midiClipGains.set(clip.id, list)

    // 这个窗口内的音符播完后把 gain 回收，避免长循环里无限累积
    const lifeMs = Math.max(1000, (maxEndSec - from + 2) * 1000)
    window.setTimeout(() => {
      const current = this.midiClipGains.get(clip.id)
      if (!current) return
      const next = current.filter((g) => g !== midiGain)
      if (next.length) this.midiClipGains.set(clip.id, next)
      else this.midiClipGains.delete(clip.id)
      try {
        midiGain.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
    }, lifeMs)
  }

  private scheduleMetronome(
    from: number,
    to: number,
    ctxStart: number,
    opts: PlayOptions,
  ): void {
    if (!this.ctx || !this.metronomeBus) return
    const tempo = opts.tempoBpm ?? 120
    const timeSig = opts.timeSig ?? '4/4'
    for (const click of metronomeClicks(from, to, tempo, timeSig, this.metronomePattern)) {
      this.playMetronomeClick(
        ctxStart + (click.sec - from),
        click.accent,
        this.metronomeSound,
      )
    }
  }

  /** 节拍器 click：根据重音和音色生成不同音高 / 噪声脉冲。 */
  private playMetronomeClick(
    when: number,
    accent: MetronomeAccent,
    sound: MetronomeSoundId,
    dest: AudioNode | null = this.metronomeBus,
  ): void {
    if (!this.ctx || !dest || accent === 'none') return
    const spec = METRONOME_SOUND_SPECS[sound] ?? METRONOME_SOUND_SPECS.beep
    const level = accent === 'strong' ? 0.9 : accent === 'weak' ? 0.55 : 0.32
    const duration = accent === 'subdivision' ? spec.duration * 0.7 : spec.duration
    if (spec.noise) {
      this.playNoiseClick(when, duration, level, spec.noise, dest)
      return
    }
    const freq =
      accent === 'strong'
        ? spec.strongFreq
        : accent === 'weak'
          ? spec.weakFreq
          : spec.subdivisionFreq
    const osc = this.ctx.createOscillator()
    const gain = this.ctx.createGain()
    osc.type = spec.waveform
    osc.frequency.setValueAtTime(freq, when)
    if (spec.pitchDrop) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, freq * spec.pitchDrop),
        when + duration,
      )
    }
    gain.gain.setValueAtTime(0.0001, when)
    gain.gain.linearRampToValueAtTime(level, when + 0.003)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration)
    osc.connect(gain)
    gain.connect(dest)
    this.clickNodes.add(osc)
    osc.onended = () => {
      this.clickNodes.delete(osc)
      try {
        osc.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      try {
        gain.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
    }
    osc.start(when)
    osc.stop(when + duration + 0.02)
  }

  private playNoiseClick(
    when: number,
    duration: number,
    level: number,
    kind: 'high' | 'mid' | 'low',
    dest: AudioNode | null = this.metronomeBus,
  ): void {
    if (!this.ctx || !dest) return
    const length = Math.max(1, Math.ceil(this.ctx.sampleRate * duration))
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < length; i++) {
      const decay = 1 - i / length
      data[i] = (Math.random() * 2 - 1) * decay * decay
    }
    const source = this.ctx.createBufferSource()
    source.buffer = buffer
    const filter = this.ctx.createBiquadFilter()
    filter.type = kind === 'low' ? 'lowpass' : kind === 'high' ? 'highpass' : 'bandpass'
    filter.frequency.value = kind === 'low' ? 500 : kind === 'high' ? 2400 : 1400
    filter.Q.value = kind === 'mid' ? 0.9 : 1.4
    const gain = this.ctx.createGain()
    gain.gain.value = level
    source.connect(filter)
    filter.connect(gain)
    gain.connect(dest)
    this.clickBuffers.add(source)
    source.onended = () => {
      this.clickBuffers.delete(source)
      try {
        source.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      try {
        filter.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
      try {
        gain.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
    }
    source.start(when)
    source.stop(when + duration + 0.02)
  }

  /** 播放中更新某个 MIDI clip：停掉旧音符，按新 notes 从当前位置重排。 */
  updateMidiClip(trackId: string, clipId: string, notes: MidiNote[], duration: number): void {
    if (!this.playing || !this.ctx) return
    this.stopMidiClipVoices(clipId)

    const clip = this.clipsSnapshot.find((c) => c.id === clipId)
    if (!clip || !isMidiClip(clip)) return
    const track = this.tracksSnapshot.find((t) => t.id === clip.trackId)
    if (!track) return
    const graph = this.trackNodes.get(track.id)
    if (!graph) return

    const now = this.getCurrentTime()
    const clipEnd = clip.startTime + Math.max(duration, clip.duration)
    if (now >= clipEnd) return

    const nextDuration = Math.max(duration, clip.duration)
    this.clipsSnapshot = this.clipsSnapshot.map((c) =>
      c.id === clipId && c.kind === 'midi'
        ? { ...c, notes, duration: nextDuration }
        : c,
    )

    const updatedClip = { ...clip, notes, duration: nextDuration }
    this.scheduleMidiClip(
      updatedClip,
      track,
      graph,
      Math.max(now, clip.startTime),
      clipEnd,
      this.ctx.currentTime + 0.05,
    )
  }

  private stopMidiClipVoices(clipId: string): void {
    if (!this.ctx) return
    const gains = this.midiClipGains.get(clipId)
    if (!gains) return
    const now = this.ctx.currentTime
    for (const g of gains) {
      try {
        g.gain.cancelScheduledValues(now)
        g.gain.setTargetAtTime(0, now, 0.005)
        window.setTimeout(() => {
          try {
            g.disconnect()
          } catch {
            /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
          }
        }, 60)
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
    }
    this.midiClipGains.delete(clipId)
  }

  async playRange(
    tracks: AudioTrack[],
    clips: AnyClip[],
    fromTime: number,
    toTime: number,
    opts?: PlayOptions,
  ): Promise<void> {
    await this.play(tracks, clips, fromTime, {
      tempoBpm: opts?.tempoBpm ?? this.lastPlayOpts.tempoBpm,
      timeSig: opts?.timeSig ?? this.lastPlayOpts.timeSig,
      loopStart: null,
      loopEnd: null,
    })
    if (toTime <= fromTime) return
    if (this.endTimer !== null) clearTimeout(this.endTimer)
    this.endTimer = window.setTimeout(() => {
      this._hasEnded = true
      this.playing = false
      this.lastPosition = toTime
      this.rollingMetronome = false
      this.stopActiveSources()
      this.clearTimers()
      this.notifyEnded()
    }, Math.max(50, (toTime - fromTime + START_DELAY_SEC) * 1000))
  }

  private stopActiveSources(): void {
    for (const list of this.active.values()) {
      for (const { source, clipGain } of list) {
        try {
          source.stop()
        } catch {
          /* already stopped */
        }
        try {
          source.disconnect()
        } catch {
          /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
        }
        try {
          clipGain.disconnect()
        } catch {
          /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
        }
      }
    }
    this.active.clear()
    for (const osc of Array.from(this.clickNodes)) {
      try {
        osc.stop()
      } catch {
        /* already stopped */
      }
      try {
        osc.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
    }
    this.clickNodes.clear()
    for (const source of Array.from(this.clickBuffers)) {
      try {
        source.stop()
      } catch {
        /* already stopped */
      }
      try {
        source.disconnect()
      } catch {
        /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
      }
    }
    this.clickBuffers.clear()
    for (const id of Array.from(this.midiClipGains.keys())) {
      this.stopMidiClipVoices(id)
    }
    getSynthEngine().panic()
  }

  private clearTimers(): void {
    if (this.endTimer !== null) {
      clearTimeout(this.endTimer)
      this.endTimer = null
    }
    if (this.loopTimer !== null) {
      clearInterval(this.loopTimer)
      this.loopTimer = null
    }
    if (this.metronomeTimer !== null) {
      clearInterval(this.metronomeTimer)
      this.metronomeTimer = null
    }
  }

  private stopInternal(notify: boolean): void {
    const wasPlaying = this.playing
    this.lastPosition = this.getCurrentTime()
    this.clearTimers()
    this.rollingMetronome = false
    this.playbackEndProject = null
    this.stopScrub()
    this.stopActiveSources()
    this.playing = false
    this.paused = false
    if (notify && wasPlaying) this.notifyEnded()
  }

  stop(): void {
    this.stopInternal(true)
  }

  pause(): void {
    if (!this.ctx || !this.playing || this.paused) return
    this.pausedAt = this.getCurrentTime()
    this.stopInternal(false)
    this.paused = true
    this.startProjectTime = this.pausedAt
    this.lastPosition = this.pausedAt
  }

  async resume(tracks: AudioTrack[], clips: AnyClip[]): Promise<void> {
    if (!this.paused) return
    const at = this.pausedAt
    this.paused = false
    await this.play(tracks, clips, at, this.lastPlayOpts)
  }

  async seek(tracks: AudioTrack[], clips: AnyClip[], toTime: number): Promise<void> {
    if (this.playing) {
      await this.play(tracks, clips, toTime, this.lastPlayOpts)
    } else {
      this.startProjectTime = Math.max(0, toTime)
      this.lastPosition = Math.max(0, toTime)
    }
  }

  applyLiveTrackChanges(tracks: AudioTrack[]): void {
    this.tracksSnapshot = tracks
    if (!this.ctx || !this.playing) return
    this.pruneTrackGraphs(tracks)
    this.applyAllTrackGains(tracks)
    for (const t of tracks) {
      this.syncEffectParams(t)
      if (t.sends?.reverb !== undefined) this.setTrackSend(t.id, t.sends.reverb)
    }
  }

  rebuildAllEffects(tracks: AudioTrack[]): void {
    this.tracksSnapshot = tracks
    if (!this.ctx) return
    this.pruneTrackGraphs(tracks)
    for (const t of tracks) this.rebuildEffects(t)
  }

  /** 删除已不存在的轨道图，避免删除/重建轨道后旧节点长期挂在 master 上。 */
  private pruneTrackGraphs(tracks: AudioTrack[]): void {
    const keep = new Set(tracks.map((t) => t.id))
    for (const [id, graph] of Array.from(this.trackNodes.entries())) {
      if (keep.has(id)) continue
      graph.dispose()
      this.trackNodes.delete(id)
      const send = this.sendNodes.get(id)
      if (send) {
        try {
          send.disconnect()
        } catch {
          /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
        }
        this.sendNodes.delete(id)
      }
      this.trackSendAmounts.delete(id)
      this.effectSignatures.delete(id)
    }
  }

  /** 切换工程时清掉旧轨道图 / send，避免残留节点。 */
  resetTracks(): void {
    this.stopPreviewBuffer()
    this.stopInternal(false)
    for (const graph of this.trackNodes.values()) graph.dispose()
    this.trackNodes.clear()
    this.sendNodes.clear()
    this.midiClipGains.clear()
    this.trackSendAmounts.clear()
    this.effectSignatures.clear()
    this.tracksSnapshot = []
    this.clipsSnapshot = []
  }

  getCurrentTime(): number {
    if (!this.ctx) return this.lastPosition
    if (!this.playing) return this.paused ? this.pausedAt : this.lastPosition
    const elapsed = this.ctx.currentTime - this.startCtxTime
    const loop =
      this.loopLen > 0 ? { start: this.loopStart, end: this.loopEnd } : null
    return transportPosition(elapsed, this.startProjectTime, loop)
  }

  /** 录音等场景需要知道当前播放头对应的 ctx 时间。 */
  getContextTimeAt(projectTime: number): number {
    if (!this.ctx) return 0
    return this.ctx.currentTime + (projectTime - this.getCurrentTime())
  }

  /** 最近一次 play 实际开始发声的 AudioContext 时间。 */
  getScheduledStartCtxTime(): number {
    return this.startCtxTime
  }
}

let instance: AudioEngine | null = null
export function getAudioEngine(): AudioEngine {
  if (!instance) instance = new AudioEngine()
  return instance
}
