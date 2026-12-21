import type { SamplerSettings } from './Clip'

export interface SampleTriggerOptions {
  pitch: number
  velocity: number
  when: number
  durationSec: number
}

/** 实时采样演奏与离线 Bounce 共用同一重采样/滤波/增益映射。 */
export function samplerPlaybackRate(pitch: number, rootNote: number): number {
  return Math.pow(2, (pitch - rootNote) / 12)
}

/** 采样器键区映射：超出 keyLow..keyHigh（按大小自动纠正反向输入）不发音。 */
export function samplerKeyInRange(
  settings: Pick<SamplerSettings, 'keyLow' | 'keyHigh'>,
  pitch: number,
): boolean {
  const low = Math.min(settings.keyLow, settings.keyHigh)
  const high = Math.max(settings.keyLow, settings.keyHigh)
  return pitch >= low && pitch <= high
}

export function samplerCutoffHz(cutoff: number): number {
  return Math.max(40, Math.min(20000, cutoff))
}

export function samplerPeakGain(gain: number, velocity: number): number {
  return (
    Math.max(0, Math.min(1.5, gain)) *
    Math.max(0, Math.min(1, velocity / 127))
  )
}

/** 用 AudioBufferSourceNode 重采样一个 sample；短 one-shot 的默认方案。 */
export function triggerSampleNote(
  ctx: BaseAudioContext,
  dest: AudioNode,
  buffer: AudioBuffer,
  settings: SamplerSettings,
  opts: SampleTriggerOptions,
): void {
  if (!samplerKeyInRange(settings, opts.pitch)) return
  const rate = samplerPlaybackRate(opts.pitch, settings.rootNote)
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.playbackRate.value = rate

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.value = samplerCutoffHz(settings.cutoff)
  filter.Q.value = 0.7

  const gain = ctx.createGain()
  const peak = samplerPeakGain(settings.gain, opts.velocity)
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
