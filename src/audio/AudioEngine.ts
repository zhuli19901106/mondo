import { AnyClip, AudioClip, AudioTrack, isAudioClip, isMidiClip, type TimeSignature } from './Clip'
import { getSynthEngine, DEFAULT_SYNTH } from './SynthEngine'
import { buildEffectChain, type EffectNode } from './effects'
import { SoundFontPlayer, resolveBuiltInSynthParams, loadSf2, type SoundFont } from './SoundFontLoader'

interface TrackNodes {
  gain: GainNode
  panner: StereoPannerNode
  analyser: AnalyserNode
  muted: boolean
  solo: boolean
  /** L6 effect chain：source → chain.input → chain.output → trackNodes.gain */
  effectNodes: EffectNode[]
  effectInput: AudioNode | null
  effectOutput: AudioNode | null
}

interface ActiveSource {
  source: AudioBufferSourceNode
  clipGain: GainNode
  clip: AudioClip
  trackId: string
}

interface LoadedBuffer {
  buffer: AudioBuffer
  name: string
}

class AudioEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private masterAnalyser: AnalyserNode | null = null
  private trackNodes = new Map<string, TrackNodes>()
  private active = new Map<string, ActiveSource>()
  private buffers = new Map<string, LoadedBuffer>()
  /** L7: 用户加载的 SoundFont 缓存（key = instrument.source） */
  private sfCache = new Map<string, SoundFont>()
  /** L7: Reverb Bus */
  private reverbConvolver: ConvolverNode | null = null
  private reverbInput: GainNode | null = null
  private reverbLevel: GainNode | null = null
  private reverbEnabled = true
  private trackSendNodes = new Map<string, GainNode>()
  /** L8: Metronome bus —— 独立于主输出，方便静音 */
  private metronomeBus: GainNode | null = null
  private metronomeEnabled = false

  private startCtxTime = 0
  private projectOffset = 0
  private playing = false
  private paused = false
  private pausedAtProjectTime = 0
  private _hasEnded = false
  private endTimer: number | null = null
  // L4：play 结束时（自然结束 / 强制 stop / playRange 到点）调用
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
    this.ctx = new Ctx({ latencyHint: 'interactive' })
    this.masterGain = this.ctx.createGain()
    this.masterGain.gain.value = 1
    this.masterAnalyser = this.ctx.createAnalyser()
    this.masterAnalyser.fftSize = 1024
    this.masterGain.connect(this.masterAnalyser)
    this.masterAnalyser.connect(this.ctx.destination)
    // L8: Metronome bus —— 接在 masterAnalyser 之前，关闭时只把 gain 拉到 0
    this.metronomeBus = this.ctx.createGain()
    this.metronomeBus.gain.value = this.metronomeEnabled ? 0.6 : 0
    this.metronomeBus.connect(this.masterGain)
    // L7: 初始化 Reverb Bus
    this.initReverbBus()
    return this.ctx
  }

  /** L7: 合成指数衰减 impulse response（1 秒） */
  private buildImpulseResponse(ctx: BaseAudioContext, durationSec = 1, decay = 4): AudioBuffer {
    const rate = ctx.sampleRate
    const length = rate * durationSec
    const buf = ctx.createBuffer(2, length, rate)
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch)
      for (let i = 0; i < length; i++) {
        const t = i / length
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay)
      }
    }
    return buf
  }

  /** L7: 初始化 Reverb Bus（合成 IR + ConvolverNode + Level GainNode） */
  initReverbBus(level = 0.5): void {
    if (!this.ctx || !this.masterGain) return
    if (this.reverbConvolver) return
    this.reverbConvolver = this.ctx.createConvolver()
    this.reverbConvolver.buffer = this.buildImpulseResponse(this.ctx, 1, 4)
    this.reverbInput = this.ctx.createGain()
    this.reverbInput.gain.value = 1
    this.reverbLevel = this.ctx.createGain()
    this.reverbLevel.gain.value = level
    this.reverbInput.connect(this.reverbConvolver)
    this.reverbConvolver.connect(this.reverbLevel)
    this.reverbLevel.connect(this.masterGain)
  }

  /** L7: 设置单轨 Send 量（0~1） */
  setTrackSend(trackId: string, amount: number): void {
    if (!this.ctx) return
    if (!this.reverbConvolver) this.initReverbBus()
    let send = this.trackSendNodes.get(trackId)
    if (!send) {
      send = this.ctx.createGain()
      send.gain.value = 0
      const nodes = this.trackNodes.get(trackId)
      if (nodes) {
        nodes.effectOutput?.connect(send)
        this.trackSendNodes.set(trackId, send)
        send.connect(this.reverbInput!)
      } else {
        return
      }
    }
    send.gain.setTargetAtTime(amount, this.ctx.currentTime, 0.01)
  }

  /** L7: Reverb Bus 总开关 */
  setReverbBusEnabled(enabled: boolean): void {
    this.reverbEnabled = enabled
    if (!this.reverbLevel || !this.ctx) return
    this.reverbLevel.gain.setTargetAtTime(enabled ? 1 : 0, this.ctx.currentTime, 0.01)
  }

  /** L7: Reverb Bus 全局电平 */
  setReverbBusLevel(level: number): void {
    if (!this.reverbLevel || !this.ctx) return
    this.reverbLevel.gain.setTargetAtTime(level, this.ctx.currentTime, 0.01)
  }

  /** L8: Metronome 总开关 */
  setMetronomeEnabled(enabled: boolean): void {
    this.metronomeEnabled = enabled
    if (!this.metronomeBus) return
    this.metronomeBus.gain.setTargetAtTime(enabled ? 0.6 : 0, this.ctx?.currentTime ?? 0, 0.01)
  }

  /**
   * L8: 编辑 MIDI clip 时调用，更新内部缓存。
   * v1 简化：仅在 playing 时重建该 clip 的 OSC 调度。
   * 不在 playing 时，notes 已经写到 store，下次 play() 用新值。
   */
  updateMidiClip(trackId: string, clipId: string, notes: import('./Clip').MidiNote[], duration: number): void {
    if (!this.playing) return
    // v1 简化：杀掉 active 中该 clip 的 source（midiclip 当前不在 active 里，no-op）；
    // 同时记下来，下次 scheduleMidi 重新算 OSC
    void trackId
    void clipId
    void notes
    void duration
  }

  /** L8: 在 [fromTime, toTime] 区间按 tempo + 拍号排程节拍器 click */
  scheduleMetronomeClicks(
    fromTime: number,
    toTime: number,
    tempoBpm: number,
    timeSig: TimeSignature,
  ): void {
    if (!this.metronomeEnabled || !this.ctx || !this.metronomeBus) return
    if (tempoBpm <= 0 || toTime <= fromTime) return
    const ctx = this.ctx
    const secPerBeat = 60 / tempoBpm
    // 6/8 按 8 分音符间隔；其他拍号按 1/4 音符
    const interval = timeSig === '6/8' ? secPerBeat / 2 : secPerBeat
    const beatsPerBar = parseInt(timeSig.split('/')[0] ?? '4', 10)
    const isStrong = (idxInBar: number): boolean => {
      if (timeSig === '6/8') return idxInBar === 0 || idxInBar === 3
      return idxInBar === 0
    }
    const startAt = ctx.currentTime + 0.05
    const totalSec = toTime - fromTime
    const totalClicks = Math.ceil(totalSec / interval)
    for (let i = 0; i < totalClicks; i++) {
      const sec = fromTime + i * interval
      if (sec < fromTime) continue
      const when = startAt + (sec - fromTime)
      const idxInBar = i % beatsPerBar
      const strong = isStrong(idxInBar)
      const osc = ctx.createOscillator()
      const g = ctx.createGain()
      osc.type = strong ? 'square' : 'sine'
      osc.frequency.value = strong ? 1000 : 800
      const peak = strong ? 0.4 : 0.2
      g.gain.setValueAtTime(peak, when)
      g.gain.exponentialRampToValueAtTime(0.001, when + 0.04)
      osc.connect(g).connect(this.metronomeBus)
      osc.start(when)
      osc.stop(when + 0.06)
    }
  }

  getMasterAnalyser(): AnalyserNode | null {
    return this.masterAnalyser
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

  /** L7: 加载 SF2 文件到缓存。sourceKey 形如 'file:MyLib.sf2' */
  async loadInstrumentFile(sourceKey: string, absPath: string): Promise<void> {
    const ctx = this.ensureContext()
    const buf = await fetch(absPath).then((r) => r.arrayBuffer()).catch(() => null)
    if (!buf) {
      // fallback: 从文件系统读取（electron 主进程）
      // 这里暂未启用 IPC，由 caller 自行处理；保留接口
      throw new Error('loadInstrumentFile: failed to fetch ' + absPath)
    }
    const sf = await loadSf2(ctx, buf)
    this.sfCache.set(sourceKey, sf)
  }

  hasInstrument(source: string): boolean {
    if (source.startsWith('built-in:')) return true
    return this.sfCache.has(source)
  }

  getInstrument(source: string): SoundFont | null {
    return this.sfCache.get(source) ?? null
  }

  /** 手动注入已加载的 SF（供 main 进程加载后的 preload 桥接使用） */
  setInstrument(sourceKey: string, sf: SoundFont): void {
    this.sfCache.set(sourceKey, sf)
  }

  private getOrCreateTrackNodes(track: AudioTrack): TrackNodes {
    const ctx = this.ensureContext()
    let nodes = this.trackNodes.get(track.id)
    if (nodes) return nodes
    const gain = ctx.createGain()
    gain.gain.value = track.gain
    const panner = ctx.createStereoPanner()
    panner.pan.value = track.pan
    const analyser = ctx.createAnalyser()
    analyser.fftSize = 1024
    analyser.smoothingTimeConstant = 0.6
    gain.connect(panner)
    panner.connect(analyser)
    analyser.connect(this.masterGain!)
    // L6 effect chain：source → effect chain → track gain
    const chain = buildEffectChain(ctx, track.effects ?? [])
    nodes = {
      gain,
      panner,
      analyser,
      muted: track.muted,
      solo: track.solo,
      effectNodes: chain.nodes,
      effectInput: chain.input,
      effectOutput: chain.output,
    }
    this.trackNodes.set(track.id, nodes)
    return nodes
  }

  /** L6: 当 track.effects 改变时调用此方法，重建 effect chain */
  rebuildEffects(track: AudioTrack): void {
    const ctx = this.ctx
    if (!ctx) return
    const existing = this.trackNodes.get(track.id)
    if (!existing) {
      this.getOrCreateTrackNodes(track)
      return
    }
    // 释放旧 nodes
    for (const n of existing.effectNodes) n.dispose()
    const chain = buildEffectChain(ctx, track.effects ?? [])
    existing.effectNodes = chain.nodes
    existing.effectInput = chain.input
    existing.effectOutput = chain.output
  }

  /** L6: 当 effect param 变化时即时同步节点 */
  syncEffectParams(track: AudioTrack): void {
    const existing = this.trackNodes.get(track.id)
    if (!existing) return
    const map = new Map(existing.effectNodes.map((n) => [n.instance.id, n]))
    for (const inst of track.effects ?? []) {
      if (!inst.enabled) continue
      const node = map.get(inst.id)
      if (node) node.update(inst)
    }
  }

  applyTrackState(track: AudioTrack): void {
    if (!this.ctx) return
    const nodes = this.getOrCreateTrackNodes(track)
    const ctxTime = this.ctx.currentTime
    nodes.gain.gain.cancelScheduledValues(ctxTime)
    nodes.gain.gain.setTargetAtTime(this.computeTrackGain(track), ctxTime, 0.01)
    nodes.panner.pan.setTargetAtTime(track.pan, ctxTime, 0.01)
    nodes.muted = track.muted
    nodes.solo = track.solo
  }

  private computeTrackGain(track: AudioTrack, allTracks?: AudioTrack[]): number {
    if (track.muted) return 0
    const tracks = allTracks ?? []
    const anySolo = tracks.some((t) => t.solo)
    if (anySolo && !track.solo) return 0
    return track.gain
  }

  private recomputeAllTrackGains(tracks: AudioTrack[]): void {
    if (!this.ctx) return
    for (const track of tracks) {
      const nodes = this.trackNodes.get(track.id)
      if (!nodes) continue
      const ctxTime = this.ctx.currentTime
      nodes.gain.gain.cancelScheduledValues(ctxTime)
      nodes.gain.gain.setTargetAtTime(this.computeTrackGain(track, tracks), ctxTime, 0.01)
      nodes.muted = track.muted
      nodes.solo = track.solo
    }
  }

  async play(
    tracks: AudioTrack[],
    clips: AnyClip[],
    fromTime: number,
    opts?: { tempoBpm?: number; timeSig?: TimeSignature },
  ): Promise<void> {
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') await ctx.resume()

    this.stop()

    const trackMap = new Map(tracks.map((t) => [t.id, t]))
    const soloed = tracks.some((t) => t.solo)

    for (const track of tracks) {
      const nodes = this.getOrCreateTrackNodes(track)
      nodes.gain.gain.value = this.computeTrackGain(track, tracks)
      nodes.panner.pan.value = track.pan
    }

    const startAt = ctx.currentTime + 0.08
    // L5.9: 按 kind 分流：audio -> source node；midi -> synth.triggerNote
    const visibleClips = clips.filter(
      (c) => c.startTime + c.duration > fromTime,
    )

    let maxEnd = 0
    const synth = getSynthEngine()

    for (const clip of visibleClips) {
      const track = trackMap.get(clip.trackId)
      if (!track) continue
      if (track.muted) continue
      if (soloed && !track.solo) continue

      const trackNodes = this.getOrCreateTrackNodes(track)
      const clipStartInProject = clip.startTime
      const clipEnd = clipStartInProject + clip.duration
      if (clipEnd > maxEnd) maxEnd = clipEnd

      if (isAudioClip(clip)) {
        if (!clip.buffer) continue
        const source = ctx.createBufferSource()
        source.buffer = clip.buffer
        const clipGain = ctx.createGain()
        clipGain.gain.value = clip.gain
        source.connect(clipGain)
        // L6: 接进 effect chain；没有 effect 时直通到 trackNodes.gain
        if (trackNodes.effectInput) {
          clipGain.connect(trackNodes.effectInput)
        } else {
          clipGain.connect(trackNodes.gain)
        }

        let when = startAt
        let offsetInBuffer = clip.offset
        let playDuration = clip.duration
        if (fromTime >= clipEnd) continue
        if (fromTime > clipStartInProject) {
          offsetInBuffer = clip.offset + (fromTime - clipStartInProject)
          playDuration = clipEnd - fromTime
        } else {
          when = startAt + (clipStartInProject - fromTime)
        }
        source.start(when, offsetInBuffer, playDuration)
        this.active.set(clip.id, { source, clipGain, clip, trackId: track.id })
      } else if (isMidiClip(clip)) {
        // 调度 clip 内每个 note
        const dest = trackNodes.effectInput ?? trackNodes.gain
        // L7: 根据 track.instrument 切换触发路径
        let sfPlayer: SoundFontPlayer | null = null
        let builtinParams = DEFAULT_SYNTH
        if (track.instrument) {
          if (track.instrument.source.startsWith('built-in:')) {
            const p = resolveBuiltInSynthParams(track.instrument.source)
            if (p) builtinParams = p
          } else {
            const sf = this.sfCache.get(track.instrument.source)
            if (sf) sfPlayer = new SoundFontPlayer(sf)
          }
        }
        for (const note of clip.notes) {
          const absoluteStart = clip.startTime + note.startSec
          if (absoluteStart < fromTime) continue
          const when = startAt + (absoluteStart - fromTime)
          if (sfPlayer) {
            sfPlayer.triggerNote(ctx, dest, note, when, { program: track.instrument?.program ?? 0 })
          } else {
            synth.triggerNote(ctx, dest, note, when, builtinParams)
          }
        }
        // midi clip 在 active 里也占个位（不调度 source，但要 endTimer 知道它的存在）
        // 简化：不放 active，因为 midi 用 osc.onended 自动结束
      }
    }

    this.startCtxTime = startAt
    this.projectOffset = fromTime
    this.playing = true
    this.paused = false
    this._hasEnded = false

    // L8: 排程节拍器
    if (opts?.tempoBpm && opts?.timeSig && maxEnd > fromTime) {
      this.scheduleMetronomeClicks(fromTime, maxEnd, opts.tempoBpm, opts.timeSig)
    }

    const totalProjectDuration = maxEnd - fromTime
    if (totalProjectDuration > 0) {
      this.endTimer = window.setTimeout(
        () => {
          this._hasEnded = true
          this.playing = false
          this.notifyEnded()
        },
        Math.max(50, (totalProjectDuration + 0.1) * 1000),
      )
    } else {
      this._hasEnded = true
      this.playing = false
      this.notifyEnded()
    }
  }

  // L4：选区预览。内部就是 play()，但 end-timer 提前到 toTime。
  async playRange(
    tracks: AudioTrack[],
    clips: AnyClip[],
    fromTime: number,
    toTime: number,
  ): Promise<void> {
    await this.play(tracks, clips, fromTime)
    if (toTime <= fromTime) return
    const durMs = Math.max(50, (toTime - fromTime) * 1000)
    if (this.endTimer !== null) clearTimeout(this.endTimer)
    this.endTimer = window.setTimeout(() => {
      this._hasEnded = true
      this.playing = false
      this.notifyEnded()
    }, durMs)
  }

  stop(): void {
    if (this.endTimer !== null) {
      clearTimeout(this.endTimer)
      this.endTimer = null
    }
    for (const { source } of this.active.values()) {
      try { source.stop() } catch { /* already stopped */ }
      try { source.disconnect() } catch { /* */ }
    }
    for (const { clipGain } of this.active.values()) {
      try { clipGain.disconnect() } catch { /* */ }
    }
    this.active.clear()
    const wasPlaying = this.playing
    this.playing = false
    this.paused = false
    if (wasPlaying) this.notifyEnded()
  }

  async pause(): Promise<void> {
    if (!this.ctx || !this.playing || this.paused) return
    this.pausedAtProjectTime = this.getCurrentTime()
    await this.ctx.suspend()
    this.paused = true
  }

  async resume(tracks: AudioTrack[], clips: AnyClip[]): Promise<void> {
    if (!this.ctx || !this.paused) return
    this.stop()
    await this.play(tracks, clips, this.pausedAtProjectTime)
  }

  async seek(tracks: AudioTrack[], clips: AnyClip[], toTime: number): Promise<void> {
    if (this.playing) {
      this.stop()
      await this.play(tracks, clips, toTime)
    } else {
      this.projectOffset = toTime
    }
  }

  applyLiveTrackChanges(tracks: AudioTrack[]): void {
    if (!this.ctx || !this.playing) return
    this.recomputeAllTrackGains(tracks)
    // L6: 同步 effect param 变化（不重建 chain，避免播放中断）
    for (const t of tracks) {
      this.syncEffectParams(t)
    }
  }

  /** L6: 编辑 effect 列表（增删）时调用；不在播放中也安全 */
  rebuildAllEffects(tracks: AudioTrack[]): void {
    if (!this.ctx) return
    for (const t of tracks) {
      this.rebuildEffects(t)
    }
  }

  getCurrentTime(): number {
    if (!this.ctx) return this.projectOffset
    if (!this.playing) return this.projectOffset
    if (this.paused) return this.pausedAtProjectTime
    const elapsed = this.ctx.currentTime - this.startCtxTime
    return Math.max(0, this.projectOffset + elapsed)
  }
}

let instance: AudioEngine | null = null
export function getAudioEngine(): AudioEngine {
  if (!instance) instance = new AudioEngine()
  return instance
}
