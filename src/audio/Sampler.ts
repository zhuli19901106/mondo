import type { SamplerSettings } from './Clip'

export interface SampleTriggerOptions {
  pitch: number
  velocity: number
  when: number
  durationSec: number
}

/** 用 AudioBufferSourceNode 重采样一个 sample；短 one-shot 的默认方案。 */
export function triggerSampleNote(
  ctx: BaseAudioContext,
  dest: AudioNode,
  buffer: AudioBuffer,
  settings: SamplerSettings,
  opts: SampleTriggerOptions,
): void {
  const rate = Math.pow(2, (opts.pitch - settings.rootNote) / 12)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.playbackRate.value = rate

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = Math.max(40, Math.min(20000, settings.cutoff))
  filter.Q.value = 0.7

  const gain = ctx.createGain()
  const peak = Math.max(0, Math.min(1.5, settings.gain)) * Math.max(0, Math.min(1, opts.velocity / 127))
  const attack = Math.max(0.001, settings.attack)
  const decay = Math.max(0.001, settings.decay)
  const sustain = Math.max(0, Math.min(1, settings.sustain))
  const release = Math.max(0.01, settings.release)
  const holdEnd = opts.when + Math.max(attack + decay, opts.durationSec)
  const stop = holdEnd + release

  gain.gain.setValueAtTime(0, opts.when)
  gain.gain.linearRampToValueAtTime(peak, opts.when + attack)
  gain.gain.linearRampToValueAtTime(peak * sustain, opts.when + attack + decay)
  gain.gain.setValueAtTime(peak * sustain, holdEnd)
  gain.gain.linearRampToValueAtTime(0, stop)

  source.connect(filter)
  filter.connect(gain)
  gain.connect(dest)
  source.start(opts.when)
  source.stop(stop + 0.02)
  source.onended = () => {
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
}
