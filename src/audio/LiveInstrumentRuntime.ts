// 实时演奏底座（B0）：统一 noteOn / noteOff / allNotesOff / sustain / 音量。
// 复用现有内置合成器参数、GM 鼓组合成、采样器与 SF2 数据结构；与离线整段调度分开，避免互相抢声。

import type { SamplerSettings } from './Clip'
import { triggerDrumNote } from './DrumSynth'
import {
  samplerCutoffHz,
  samplerKeyInRange,
  samplerPeakGain,
  samplerPlaybackRate,
} from './Sampler'
import { selectSf2Zones, type SoundFont } from './SoundFontLoader'
import {
  applySoundFontModulators,
  mergeSoundFontModulators,
  sf2FilterCutoffHz,
  sf2FilterQ,
} from './soundFontModulators'
import {
  DEFAULT_SYNTH,
  midiNoteToFreq,
  type SynthParams,
} from './SynthEngine'

export interface LiveInstrumentConfig {
  kind: 'synth' | 'sf2' | 'sampler' | 'drumKit'
  name: string
  synthParams?: SynthParams
  program?: number
  soundFont?: SoundFont | null
  samplerSettings?: SamplerSettings
  sampleBuffer?: AudioBuffer | null
}

export interface LiveRuntimeLike {
  prepare(ctx: AudioContext, dest: AudioNode, config: LiveInstrumentConfig): void
  setConfig(config: LiveInstrumentConfig): void
  setDestination(dest: AudioNode): void
  setVolume(value: number): void
  setSustain(down: boolean): void
  /** 可选：实时音高弯音 -1..1（±2 半音；鼓组一击不适用） */
  setPitchBend?(value: number): void
  /** B4-3 MPE：成员通道独立音高弯音 -1..1（与全局弯音叠加） */
  setChannelPitchBend?(channel: number, value: number): void
  /** B4-3 MPE：清空全部成员通道弯音并恢复仅全局弯音 */
  clearChannelPitchBends?(): void
  /** R0-BQ：SF2 默认 CC 调制器输入（CC1/CC7/CC10/CC11 等） */
  setController?(controller: number, value: number): void
  /** R0-BQ：SF2 默认通道压力调制器输入（0..127） */
  setChannelPressure?(value: number): void
  noteOn(pitch: number, velocity: number, when?: number, channel?: number): void
  noteOff(pitch: number, when?: number, channel?: number): void
  triggerOnce(pitch: number, velocity: number, durationSec?: number): void
  allNotesOff(when?: number): void
  getVoiceCount(): number
  dispose(): void
}

export const MAX_LIVE_VOICES = 24

interface LiveVoice {
  id: number
  pitch: number
  startedAt: number
  active: boolean
  heldBySustain: boolean
  releaseTime: number
  /** B4-3 MPE：成员通道（0..15）；null 表示普通全局通道 */
  channel: number | null
  release(when: number): void
  /** 实时弯音：相对基础音高的半音偏移 */
  setBend(bendSemitones: number): void
  kill(): void
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function safeCancelAndHold(param: AudioParam, when: number): void {
  try {
    param.cancelAndHoldAtTime(when)
  } catch {
    try {
      param.cancelScheduledValues(when)
    } catch {
      /* ignore */
    }
  }
}

export class LiveInstrumentRuntime implements LiveRuntimeLike {
  private ctx: AudioContext | null = null
  private dest: AudioNode | null = null
  private output: GainNode | null = null
  private config: LiveInstrumentConfig = {
    kind: 'synth',
    name: '三角波',
    synthParams: DEFAULT_SYNTH,
  }
  private voices: LiveVoice[] = []
  private sustainDown = false
  private pitchBend = 0
  private channelBends = new Map<number, number>()
  private controllers = new Map<number, number>()
  private channelPressure: number | null = null
  private volume = 0.8
  private nextVoiceId = 1

  prepare(ctx: AudioContext, dest: AudioNode, config: LiveInstrumentConfig): void {
    if (this.ctx && this.ctx !== ctx) {
      this.killAllVoices()
      try {
        this.output?.disconnect()
      } catch {
        /* ignore */
      }
      this.output = null
    }
    this.allNotesOff()
    this.ctx = ctx
    this.dest = dest
    if (!this.output) {
      this.output = ctx.createGain()
      this.output.gain.value = this.volume
    }
    try {
      this.output.disconnect()
    } catch {
      /* ignore */
    }
    this.output.connect(dest)
    this.output.gain.setTargetAtTime(this.volume, ctx.currentTime, 0.01)
    this.config = config
    this.sustainDown = false
    this.pitchBend = 0
    this.channelBends.clear()
    if (ctx.state === 'suspended') void ctx.resume()
  }

  setConfig(config: LiveInstrumentConfig): void {
    this.allNotesOff()
    this.config = config
    this.sustainDown = false
    this.pitchBend = 0
    this.channelBends.clear()
  }

  setDestination(dest: AudioNode): void {
    this.dest = dest
    if (!this.output) return
    try {
      this.output.disconnect()
    } catch {
      /* ignore */
    }
    this.output.connect(dest)
  }

  setVolume(value: number): void {
    this.volume = clamp(Number.isFinite(value) ? value : 0.8, 0, 1.5)
    if (this.output && this.ctx) {
      this.output.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02)
    }
  }

  setSustain(down: boolean): void {
    this.sustainDown = down
    if (!down && this.ctx) {
      const now = this.ctx.currentTime
      for (const voice of this.voices) {
        if (voice.active && voice.heldBySustain) {
          voice.heldBySustain = false
          voice.release(now)
        }
      }
    }
  }

  setPitchBend(value: number): void {
    this.pitchBend = Number.isFinite(value) ? clamp(value, -1, 1) : 0
    this.applyVoiceBends()
  }

  setChannelPitchBend(channel: number, value: number): void {
    if (!Number.isInteger(channel) || channel < 0 || channel > 15) return
    const next = Number.isFinite(value) ? clamp(value, -1, 1) : 0
    this.channelBends.set(channel, next)
    this.applyVoiceBends()
  }

  clearChannelPitchBends(): void {
    if (this.channelBends.size === 0) return
    this.channelBends.clear()
    this.applyVoiceBends()
  }

  setController(controller: number, value: number): void {
    if (!Number.isInteger(controller) || controller < 0 || controller > 127) return
    this.controllers.set(
      controller,
      Number.isFinite(value) ? clamp(Math.round(value), 0, 127) : 0,
    )
  }

  setChannelPressure(value: number): void {
    this.channelPressure = Number.isFinite(value) ? clamp(Math.round(value), 0, 127) : 0
  }

  private applyVoiceBends(): void {
    for (const voice of this.voices) {
      if (!voice.active) continue
      const channelBend =
        voice.channel !== null ? this.channelBends.get(voice.channel) ?? 0 : 0
      const total = clamp(this.pitchBend + channelBend, -2, 2)
      voice.setBend(total * 2)
    }
  }

  private removeVoice(voice: LiveVoice): void {
    const idx = this.voices.indexOf(voice)
    if (idx >= 0) this.voices.splice(idx, 1)
  }

  private stealIfNeeded(): void {
    if (!this.ctx) return
    const active = this.voices.filter((v) => v.active)
    if (active.length < MAX_LIVE_VOICES) return
    let oldest = active[0]!
    for (const v of active) {
      if (v.startedAt < oldest.startedAt) oldest = v
    }
    oldest.kill()
  }

  noteOn(pitch: number, velocity: number, when?: number, channel?: number): void {
    if (!this.ctx || !this.output) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()
    const p = clamp(Math.round(pitch), 0, 127)
    const v = clamp(Math.round(velocity), 1, 127)
    const t = Math.max(ctx.currentTime, Number.isFinite(when) ? when! : ctx.currentTime)
    const voiceChannel =
      typeof channel === 'number' && Number.isInteger(channel) && channel >= 0 && channel <= 15
        ? channel
        : null
    this.stealIfNeeded()
    const voice = this.buildVoice(p, v, t)
    if (voice) {
      voice.channel = voiceChannel
      this.voices.push(voice)
      if (voiceChannel !== null) {
        const bend =
          clamp(this.pitchBend + (this.channelBends.get(voiceChannel) ?? 0), -2, 2) * 2
        voice.setBend(bend)
      }
    }
  }

  noteOff(pitch: number, when?: number, channel?: number): void {
    if (!this.ctx) return
    const p = clamp(Math.round(pitch), 0, 127)
    const now = Math.max(this.ctx.currentTime, Number.isFinite(when) ? when! : this.ctx.currentTime)
    const voiceChannel =
      typeof channel === 'number' && Number.isInteger(channel) && channel >= 0 && channel <= 15
        ? channel
        : undefined
    const voice = this.voices.find(
      (item) =>
        item.active &&
        item.pitch === p &&
        (voiceChannel === undefined || item.channel === voiceChannel),
    )
    if (!voice) return
    if (this.sustainDown) {
      voice.heldBySustain = true
      return
    }
    voice.release(now)
  }

  triggerOnce(pitch: number, velocity: number, durationSec = 0.08): void {
    if (!this.ctx || !this.output) return
    const ctx = this.ctx
    if (ctx.state === 'suspended') void ctx.resume()
    const p = clamp(Math.round(pitch), 0, 127)
    const v = clamp(Math.round(velocity), 1, 127)
    const t = ctx.currentTime
    this.stealIfNeeded()
    const voice = this.buildVoice(p, v, t)
    if (!voice) return
    this.voices.push(voice)
    const hold = Math.max(0.02, Math.min(1.5, durationSec))
    voice.release(t + hold)
  }

  allNotesOff(when?: number): void {
    if (!this.ctx) {
      this.sustainDown = false
      return
    }
    const now = Math.max(
      this.ctx.currentTime,
      Number.isFinite(when) ? when! : this.ctx.currentTime,
    )
    for (const voice of this.voices) {
      if (voice.active) {
        voice.heldBySustain = false
        voice.release(now)
      }
    }
    this.sustainDown = false
    this.channelBends.clear()
  }

  private killAllVoices(): void {
    for (const voice of this.voices.slice()) {
      voice.kill()
    }
    this.voices = []
    this.sustainDown = false
    this.channelBends.clear()
  }

  getVoiceCount(): number {
    let count = 0
    for (const voice of this.voices) if (voice.active) count++
    return count
  }

  dispose(): void {
    this.killAllVoices()
    try {
      this.output?.disconnect()
    } catch {
      /* ignore */
    }
    this.output = null
    this.ctx = null
    this.dest = null
    this.controllers.clear()
    this.channelPressure = null
  }

  // ===== 各音源 voice 构造 =====

  private buildVoice(pitch: number, velocity: number, when: number): LiveVoice | null {
    if (!this.ctx || !this.output) return null
    if (this.config.kind === 'drumKit') {
      triggerDrumNote(
        this.ctx,
        this.output,
        { pitch, velocity },
        when,
      )
      return null
    }
    if (
      this.config.kind === 'sampler' &&
      this.config.samplerSettings &&
      this.config.sampleBuffer
    ) {
      if (!samplerKeyInRange(this.config.samplerSettings, pitch)) return null
      return this.buildSamplerVoice(
        this.config.samplerSettings,
        this.config.sampleBuffer,
        pitch,
        velocity,
        when,
      )
    }
    if (this.config.kind === 'sf2' && this.config.soundFont) {
      const voice = this.buildSf2Voice(
        this.config.soundFont,
        this.config.program ?? 0,
        pitch,
        velocity,
        when,
      )
      if (voice) return voice
    }
    const params =
      this.config.kind === 'synth'
        ? this.config.synthParams ?? DEFAULT_SYNTH
        : DEFAULT_SYNTH
    return this.buildSynthVoice(params, pitch, velocity, when)
  }

  private buildSynthVoice(
    params: SynthParams,
    pitch: number,
    velocity: number,
    when: number,
  ): LiveVoice {
    const ctx = this.ctx!
    const output = this.output!
    const env = params.envelope
    const attack = clamp(env.attack, 0.001, 2)
    const decay = clamp(env.decay, 0.001, 2)
    const sustain = clamp(env.sustain, 0, 1)
    const releaseTime = clamp(env.release, 0.02, 2)
    const peak = (velocity / 127) * clamp(params.masterGain, 0, 1.5)

    const osc = ctx.createOscillator()
    osc.type = params.waveform
    osc.frequency.value = midiNoteToFreq(pitch + this.pitchBend * 2)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, when)
    gain.gain.linearRampToValueAtTime(peak, when + attack)
    gain.gain.linearRampToValueAtTime(peak * sustain, when + attack + decay)
    osc.connect(gain)
    gain.connect(output)
    osc.start(when)

    let cleaned = false
    let voice: LiveVoice | null = null
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      if (voice) {
        voice.active = false
        this.removeVoice(voice)
      }
      try {
        osc.disconnect()
      } catch {
        /* ignore */
      }
      try {
        gain.disconnect()
      } catch {
        /* ignore */
      }
    }
    voice = {
      id: this.nextVoiceId++,
      pitch,
      startedAt: when,
      channel: null,
      active: true,
      heldBySustain: false,
      releaseTime,
      release: (releaseAt: number) => {
        if (!voice || !voice.active) return
        voice.active = false
        const t = Math.max(ctx.currentTime, releaseAt)
        safeCancelAndHold(gain.gain, t)
        try {
          gain.gain.linearRampToValueAtTime(0.0001, t + releaseTime)
        } catch {
          /* ignore */
        }
        try {
          osc.stop(t + releaseTime + 0.03)
        } catch {
          /* ignore */
        }
      },
      setBend: (bendSemitones: number) => {
        const freq = midiNoteToFreq(pitch + bendSemitones)
        try {
          osc.frequency.setTargetAtTime(freq, ctx.currentTime, 0.01)
        } catch {
          osc.frequency.value = freq
        }
      },
      kill: () => {
        if (voice) voice.active = false
        try {
          osc.stop()
        } catch {
          /* ignore */
        }
        cleanup()
      },
    }
    osc.onended = cleanup
    return voice
  }

  private buildSamplerVoice(
    settings: SamplerSettings,
    buffer: AudioBuffer,
    pitch: number,
    velocity: number,
    when: number,
  ): LiveVoice {
    const ctx = this.ctx!
    const output = this.output!
    const attack = clamp(settings.attack, 0.001, 2)
    const decay = clamp(settings.decay, 0.001, 2)
    const sustain = clamp(settings.sustain, 0, 1)
    const releaseTime = clamp(settings.release, 0.02, 2)
    const peak = samplerPeakGain(settings.gain, velocity)

    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = samplerPlaybackRate(
      pitch + this.pitchBend * 2,
      settings.rootNote,
    )
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = samplerCutoffHz(settings.cutoff)
    filter.Q.value = 0.7
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, when)
    gain.gain.linearRampToValueAtTime(peak, when + attack)
    gain.gain.linearRampToValueAtTime(peak * sustain, when + attack + decay)
    source.connect(filter)
    filter.connect(gain)
    gain.connect(output)
    source.start(when)

    let cleaned = false
    let voice: LiveVoice | null = null
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      if (voice) {
        voice.active = false
        this.removeVoice(voice)
      }
      try {
        source.disconnect()
      } catch {
        /* ignore */
      }
      try {
        filter.disconnect()
      } catch {
        /* ignore */
      }
      try {
        gain.disconnect()
      } catch {
        /* ignore */
      }
    }
    voice = {
      id: this.nextVoiceId++,
      pitch,
      startedAt: when,
      channel: null,
      active: true,
      heldBySustain: false,
      releaseTime,
      release: (releaseAt: number) => {
        if (!voice || !voice.active) return
        voice.active = false
        const t = Math.max(ctx.currentTime, releaseAt)
        safeCancelAndHold(gain.gain, t)
        try {
          gain.gain.linearRampToValueAtTime(0.0001, t + releaseTime)
        } catch {
          /* ignore */
        }
        try {
          source.stop(t + releaseTime + 0.03)
        } catch {
          /* ignore */
        }
      },
      setBend: (bendSemitones: number) => {
        const rate = samplerPlaybackRate(pitch + bendSemitones, settings.rootNote)
        try {
          source.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.01)
        } catch {
          source.playbackRate.value = rate
        }
      },
      kill: () => {
        if (voice) voice.active = false
        try {
          source.stop()
        } catch {
          /* ignore */
        }
        cleanup()
      },
    }
    source.onended = cleanup
    return voice
  }

  private buildSf2Voice(
    sf: SoundFont,
    program: number,
    pitch: number,
    velocity: number,
    when: number,
  ): LiveVoice | null {
    const ctx = this.ctx!
    const output = this.output!
    const presetInfo = sf.findByProgram(program)
    if (!presetInfo) return null
    // R0-AH：实时 voice 按 pitch/velocity 触发全部匹配 zone，并合并为一个 LiveVoice
    // （统一释放/弯音/抢占计数；多个重叠 zone 可同时叠加发声）。
    const zones = selectSf2Zones(presetInfo, pitch, velocity)
    if (zones.length === 0) return null
    const releaseTime = 0.06
    const peak = clamp(velocity / 127, 0, 1)
    const layers: Array<{
      source: AudioBufferSourceNode
      filter: BiquadFilterNode | null
      gain: GainNode
      panner: StereoPannerNode | null
      zoneRootKey: number
      pitchOffset: number
      lfoOscs: OscillatorNode[]
      modEnvSource: ConstantSourceNode | null
      releaseSec: number
      modGains: GainNode[]
    }> = []
    for (const zone of zones) {
      const sample = sf.samples[zone.sampleIndex]
      if (!sample) continue
      const ccValues: Record<number, number> = {}
      for (const [controller, value] of this.controllers) ccValues[controller] = value
      const modulation = applySoundFontModulators(
        mergeSoundFontModulators(presetInfo.modulators, zone.modulators),
        {
          velocity,
          key: pitch,
          cc: ccValues,
          channelPressure: this.channelPressure ?? undefined,
        },
        {
          attenuationCb: zone.attenuationCb ?? 0,
          pan: zone.pan ?? 0,
          filterFcCents: zone.filterFcCents ?? 13500,
          filterQCb: zone.filterQCb ?? 0,
          vibLfoToPitchCents: zone.vibLfo?.toPitchCents ?? 0,
        },
      )
      const pitchOffset = modulation.coarseTuneSemitones + modulation.fineTuneCents / 100
      const source = ctx.createBufferSource()
      source.buffer = sample.buffer
      source.playbackRate.value = Math.pow(
        2,
        (pitch + this.pitchBend * 2 - zone.rootKey + pitchOffset) / 12,
      )
      if (sample.loop && sample.loopEnd > sample.loopStart && sample.sampleRate > 0) {
        source.loop = true
        source.loopStart = sample.loopStart / sample.sampleRate
        source.loopEnd = sample.loopEnd / sample.sampleRate
      }
      // R0-BH：igen 48 衰减与 igen 17 pan；R0-BL：叠加 pmod/imod 调制后的衰减/声像/音高
      const attenuationGain = modulation.attenuationCb
        ? Math.pow(10, -modulation.attenuationCb / 200)
        : 1
      const zonePeak = peak * attenuationGain
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0, when)
      gain.gain.linearRampToValueAtTime(zonePeak, when + 0.005)
      let panner: StereoPannerNode | null = null
      if (modulation.pan !== 0) {
        panner = ctx.createStereoPanner()
        panner.pan.value = Math.max(-1, Math.min(1, modulation.pan / 500))
      }
      let filter: BiquadFilterNode | null = null
      const hasFilterMod =
        Math.abs(zone.modLfo?.toFilterFcCents ?? 0) > 1e-6 ||
        Math.abs(zone.modEnv?.toFilterFcCents ?? 0) > 1e-6
      if (
        !(
          modulation.filterFcCents >= 13400 &&
          modulation.filterQCb <= 0 &&
          !hasFilterMod
        )
      ) {
        filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        const nyquistLimit = Math.max(20, ctx.sampleRate * 0.49)
        filter.frequency.value = Math.max(
          20,
          Math.min(nyquistLimit, sf2FilterCutoffHz(modulation.filterFcCents)),
        )
        filter.Q.value = sf2FilterQ(modulation.filterQCb)
        source.connect(filter)
        filter.connect(gain)
      } else {
        source.connect(gain)
      }
      if (panner) {
        gain.connect(panner)
        panner.connect(output)
      } else {
        gain.connect(output)
      }

      // R0-BQ：实时 ModLFO / VibLFO（Oscillator→depth Gain→detune；delay 通过 Gain 0→depth）
      const lfoOscs: OscillatorNode[] = []
      const modGains: GainNode[] = []
      const attachLiveLfo = (
        freqHz: number,
        delaySec: number,
        targets: Array<{ param: AudioParam; depth: number }>,
      ) => {
        const active = targets.filter((target) => Math.abs(target.depth) > 1e-6)
        if (active.length === 0) return
        const osc = ctx.createOscillator()
        osc.type = 'sine'
        osc.frequency.value = Math.max(0.01, Math.min(100, freqHz))
        osc.start(when)
        lfoOscs.push(osc)
        const delay = Math.max(0, Number.isFinite(delaySec) ? delaySec : 0)
        for (const target of active) {
          const depthGain = ctx.createGain()
          if (delay > 0) {
            depthGain.gain.setValueAtTime(0, when)
            depthGain.gain.setValueAtTime(target.depth, when + delay)
          } else {
            depthGain.gain.value = target.depth
          }
          osc.connect(depthGain)
          depthGain.connect(target.param)
          modGains.push(depthGain)
        }
      }
      if (zone.modLfo) {
        const targets: Array<{ param: AudioParam; depth: number }> = [
          { param: source.detune, depth: zone.modLfo.toPitchCents },
        ]
        if (filter) {
          targets.push({ param: filter.detune, depth: zone.modLfo.toFilterFcCents })
        }
        attachLiveLfo(zone.modLfo.freqHz, zone.modLfo.delaySec, targets)
      }
      if (zone.vibLfo || Math.abs(modulation.vibLfoToPitchCents) > 1e-6) {
        const vibFreq = zone.vibLfo?.freqHz ?? 8.176
        const vibDelay = zone.vibLfo?.delaySec ?? 0
        attachLiveLfo(vibFreq, vibDelay, [
          { param: source.detune, depth: modulation.vibLfoToPitchCents },
        ])
      }
      let modEnvSource: ConstantSourceNode | null = null
      let releaseSec = 0.06
      if (
        zone.modEnv &&
        (Math.abs(zone.modEnv.toPitchCents) > 1e-6 ||
          Math.abs(zone.modEnv.toFilterFcCents) > 1e-6)
      ) {
        const env = zone.modEnv
        releaseSec = Math.max(0.01, env.releaseSec)
        modEnvSource = ctx.createConstantSource()
        const offset = modEnvSource.offset
        offset.value = 0
        const delayEnd = when + Math.max(0, env.delaySec)
        offset.setValueAtTime(0, when)
        offset.setValueAtTime(0, delayEnd)
        const attackEnd = delayEnd + Math.max(0.001, env.attackSec)
        offset.linearRampToValueAtTime(1, attackEnd)
        const holdEnd = attackEnd + Math.max(0, env.holdSec)
        offset.setValueAtTime(1, holdEnd)
        const decayEnd = holdEnd + Math.max(0.001, env.decaySec)
        offset.linearRampToValueAtTime(clamp(env.sustain, 0, 1), decayEnd)
        modEnvSource.start(when)
        if (Math.abs(env.toPitchCents) > 1e-6) {
          const depthGain = ctx.createGain()
          depthGain.gain.value = env.toPitchCents
          modEnvSource.connect(depthGain)
          depthGain.connect(source.detune)
          modGains.push(depthGain)
        }
        if (filter && Math.abs(env.toFilterFcCents) > 1e-6) {
          const depthGain = ctx.createGain()
          depthGain.gain.value = env.toFilterFcCents
          modEnvSource.connect(depthGain)
          depthGain.connect(filter.detune)
          modGains.push(depthGain)
        }
      }
      source.start(when)
      layers.push({
        source,
        filter,
        gain,
        panner,
        zoneRootKey: zone.rootKey,
        pitchOffset,
        lfoOscs,
        modEnvSource,
        releaseSec,
        modGains,
      })
    }
    if (layers.length === 0) return null

    let cleaned = false
    let voice: LiveVoice | null = null
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      if (voice) {
        voice.active = false
        this.removeVoice(voice)
      }
      for (const layer of layers) {
        for (const lfo of layer.lfoOscs) {
          try {
            lfo.stop()
          } catch {
            /* ignore */
          }
          try {
            lfo.disconnect()
          } catch {
            /* ignore */
          }
        }
        if (layer.modEnvSource) {
          try {
            layer.modEnvSource.stop()
          } catch {
            /* ignore */
          }
          try {
            layer.modEnvSource.disconnect()
          } catch {
            /* ignore */
          }
        }
        for (const modGain of layer.modGains) {
          try {
            modGain.disconnect()
          } catch {
            /* ignore */
          }
        }
        try {
          layer.source.disconnect()
        } catch {
          /* ignore */
        }
        if (layer.filter) {
          try {
            layer.filter.disconnect()
          } catch {
            /* ignore */
          }
        }
        try {
          layer.gain.disconnect()
        } catch {
          /* ignore */
        }
        if (layer.panner) {
          try {
            layer.panner.disconnect()
          } catch {
            /* ignore */
          }
        }
      }
    }
    for (const layer of layers) layer.source.onended = cleanup
    voice = {
      id: this.nextVoiceId++,
      pitch,
      startedAt: when,
      channel: null,
      active: true,
      heldBySustain: false,
      releaseTime,
      release: (releaseAt: number) => {
        if (!voice || !voice.active) return
        voice.active = false
        const t = Math.max(ctx.currentTime, releaseAt)
        for (const layer of layers) {
          safeCancelAndHold(layer.gain.gain, t)
          try {
            layer.gain.gain.linearRampToValueAtTime(0.0001, t + releaseTime)
          } catch {
            /* ignore */
          }
          if (layer.modEnvSource) {
            const envRelease = Math.max(layer.releaseSec, releaseTime)
            safeCancelAndHold(layer.modEnvSource.offset, t)
            try {
              layer.modEnvSource.offset.linearRampToValueAtTime(0, t + envRelease)
            } catch {
              /* ignore */
            }
            try {
              layer.modEnvSource.stop(t + envRelease + 0.03)
            } catch {
              /* ignore */
            }
          }
          for (const lfo of layer.lfoOscs) {
            try {
              lfo.stop(t + releaseTime + 0.05)
            } catch {
              /* ignore */
            }
          }
          try {
            layer.source.stop(t + releaseTime + 0.03)
          } catch {
            /* ignore */
          }
        }
      },
      setBend: (bendSemitones: number) => {
        for (const layer of layers) {
          const rate = Math.pow(
            2,
            (pitch + bendSemitones - layer.zoneRootKey + layer.pitchOffset) / 12,
          )
          try {
            layer.source.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.01)
          } catch {
            layer.source.playbackRate.value = rate
          }
        }
      },
      kill: () => {
        if (voice) voice.active = false
        for (const layer of layers) {
          try {
            layer.source.stop()
          } catch {
            /* ignore */
          }
        }
        cleanup()
      },
    }
    return voice
  }
}
