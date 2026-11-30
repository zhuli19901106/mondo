// 简易软件合成器。
// 4-voice 多音，每个 voice = OscillatorNode + GainNode（ADSR）。
// 鼓点用白噪声 + 短包络。
//
// 设计目标：够用来听 MIDI 音符，不是音乐工作站。
// - sine / square / sawtooth / triangle 四种基本波形
// - ADSR 包络（attack / decay / sustain / release）
// - 4 voice 抢声策略：超出时停掉最早启动的 voice

import type { MidiNote } from './Clip'

export type Waveform = 'sine' | 'square' | 'sawtooth' | 'triangle'

export interface AdsrEnvelope {
  attack: number  // 秒，0~2
  decay: number   // 秒，0~2
  sustain: number // 0~1
  release: number // 秒，0~3
}

export interface SynthParams {
  waveform: Waveform
  envelope: AdsrEnvelope
  masterGain: number // 0~1
}

export const DEFAULT_SYNTH: SynthParams = {
  waveform: 'triangle',
  envelope: { attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.2 },
  masterGain: 0.6,
}

// MIDI note number → 频率 (Hz)，A4 = 440Hz = 69
export function midiNoteToFreq(note: number): number {
  return 440 * Math.pow(2, (note - 69) / 12)
}

interface Voice {
  osc: OscillatorNode
  gain: GainNode
  startedAt: number
  endsAt: number
}

const MAX_VOICES = 64

/** 在“当前正在响”的 voice 里找最老的；未来才开始的音符不能抢。 */
export function findVoiceToSteal(
  voices: Array<{ startedAt: number; endsAt: number }>,
  startTime: number,
  maxVoices = MAX_VOICES,
): number {
  let oldest = -1
  let activeCount = 0
  for (let i = 0; i < voices.length; i++) {
    const v = voices[i]!
    if (v.startedAt <= startTime + 0.01 && v.endsAt > startTime) {
      activeCount++
      if (oldest < 0 || v.startedAt < voices[oldest]!.startedAt) oldest = i
    }
  }
  return activeCount >= maxVoices ? oldest : -1
}

export class SynthEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private voices: Voice[] = []

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext()
      this.master = this.ctx.createGain()
      this.master.gain.value = 1
      this.master.connect(this.ctx.destination)
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  setMasterGain(value: number): void {
    if (!this.master) return
    this.master.gain.value = value
  }

  // 在 ctx.currentTime + 0 处启动一个 note
  // 真实调度是 start(time) + offset，这里传 ctx + 绝对时间
  // 用 BaseAudioContext 让 OfflineAudioContext 也能传
  triggerNote(
    ctx: BaseAudioContext,
    dest: AudioNode,
    note: MidiNote,
    when: number, // 工程时间线上的绝对时间（秒）
    params: SynthParams = DEFAULT_SYNTH,
  ): void {
    const { waveform, envelope, masterGain } = params
    const freq = midiNoteToFreq(note.pitch)
    const velocity = Math.max(0, Math.min(1, note.velocity / 127))
    const startTime = when
    const endTime = startTime + note.durationSec
    const releaseStart = Math.max(startTime + envelope.attack + envelope.decay, endTime)
    const stopTime = releaseStart + envelope.release

    // 抢声只处理“当前正在响”的 voice。
    // 播放时会一次性调度整首曲子的未来音符；不能把未来音符当成 oldest 抢掉，
    // 否则长工程里先调度的轨道会整条静音。
    const stealIndex = findVoiceToSteal(this.voices, startTime)
    if (stealIndex >= 0) {
      const oldest = this.voices[stealIndex]!
      try {
        oldest.osc.stop()
      } catch {
        // 已经被 stop 过
      }
      oldest.osc.disconnect()
      oldest.gain.disconnect()
      this.voices.splice(stealIndex, 1)
    }

    const osc = ctx.createOscillator()
    osc.type = waveform
    osc.frequency.value = freq
    const gain = ctx.createGain()
    gain.gain.value = 0
    osc.connect(gain)
    gain.connect(dest)

    // ADSR：用 setValueAtTime / linearRampToValueAtTime
    const peak = velocity * masterGain
    const sustainLevel = peak * envelope.sustain
    gain.gain.setValueAtTime(0, startTime)
    gain.gain.linearRampToValueAtTime(peak, startTime + envelope.attack)
    gain.gain.linearRampToValueAtTime(sustainLevel, startTime + envelope.attack + envelope.decay)
    gain.gain.setValueAtTime(sustainLevel, releaseStart)
    gain.gain.linearRampToValueAtTime(0, stopTime)

    osc.start(startTime)
    osc.stop(stopTime + 0.02)

    osc.onended = () => {
      gain.disconnect()
      osc.disconnect()
      const idx = this.voices.findIndex((v) => v.osc === osc)
      if (idx >= 0) this.voices.splice(idx, 1)
    }

    this.voices.push({ osc, gain, startedAt: startTime, endsAt: stopTime + 0.02 })
  }

  // 鼓噪：一段白噪声 + 快速包络
  triggerDrumHit(
    ctx: BaseAudioContext,
    dest: AudioNode,
    when: number,
    duration = 0.1,
    level = 0.4,
  ): void {
    const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * duration), ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length)
    }
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const gain = ctx.createGain()
    gain.gain.value = level
    src.connect(gain)
    gain.connect(dest)
    src.start(when)
    src.stop(when + duration)
    src.onended = () => {
      src.disconnect()
      gain.disconnect()
    }
  }

  panic(): void {
    // 停掉所有 voice
    for (const v of this.voices) {
      try {
        v.osc.stop()
      } catch {
        // ignore
      }
      v.osc.disconnect()
      v.gain.disconnect()
    }
    this.voices = []
  }
}

// 全局单例
let _instance: SynthEngine | null = null
export function getSynthEngine(): SynthEngine {
  if (!_instance) _instance = new SynthEngine()
  return _instance
}
