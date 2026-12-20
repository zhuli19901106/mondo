// 实时演奏底座（B0）：统一 noteOn / noteOff / allNotesOff / sustain / 音量。
// 复用现有内置合成器参数、GM 鼓组合成、采样器与 SF2 数据结构；与离线整段调度分开，避免互相抢声。

import type { SamplerSettings } from './Clip'
import { triggerDrumNote } from './DrumSynth'
import {
  samplerCutoffHz,
  samplerPeakGain,
  samplerPlaybackRate,
} from './Sampler'
import type { SoundFont } from './SoundFontLoader'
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
    const sample = sf.samples[presetInfo.sampleIndex]
    if (!sample) return null
    const releaseTime = 0.06
    const source = ctx.createBufferSource()
    source.buffer = sample.buffer
    source.playbackRate.value = Math.pow(
      2,
      (pitch + this.pitchBend * 2 - presetInfo.rootKey) / 12,
    )
    const gain = ctx.createGain()
    const peak = clamp(velocity / 127, 0, 1)
    gain.gain.setValueAtTime(0, when)
    gain.gain.linearRampToValueAtTime(peak, when + 0.005)
    source.connect(gain)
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
        const rate = Math.pow(2, (pitch + bendSemitones - presetInfo.rootKey) / 12)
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
}
