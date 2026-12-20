import type { MidiNote } from './Clip'

/** 实时与离线共用的确定性噪声缓存。 */
const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()

function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = noiseCache.get(ctx)
  if (cached) return cached
  const length = Math.max(1, Math.floor(ctx.sampleRate * 1.2))
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  let s = 0x9e3779b9
  for (let i = 0; i < length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0
    data[i] = (s / 0xffffffff) * 2 - 1
  }
  noiseCache.set(ctx, buffer)
  return buffer
}

function triggerTone(
  ctx: BaseAudioContext,
  dest: AudioNode,
  when: number,
  freq: number,
  endFreq: number,
  duration: number,
  level: number,
  type: OscillatorType,
): void {
  if (level <= 0.001) return
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(Math.max(1, freq), when)
  osc.frequency.exponentialRampToValueAtTime(Math.max(1, endFreq), when + duration)
  gain.gain.setValueAtTime(0.0001, when)
  gain.gain.linearRampToValueAtTime(level, when + 0.004)
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration)
  osc.connect(gain)
  gain.connect(dest)
  osc.start(when)
  osc.stop(when + duration + 0.03)
  osc.onended = () => {
    try {
      gain.disconnect()
      osc.disconnect()
    } catch {
      /* ignore */
    }
  }
}

function triggerNoise(
  ctx: BaseAudioContext,
  dest: AudioNode,
  when: number,
  duration: number,
  level: number,
  filterType: BiquadFilterType,
  frequency: number,
  q = 0.8,
  attack = 0.003,
): void {
  if (level <= 0.001) return
  const src = ctx.createBufferSource()
  src.buffer = noiseBuffer(ctx)
  const filter = ctx.createBiquadFilter()
  filter.type = filterType
  filter.frequency.value = frequency
  filter.Q.value = q
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, when)
  gain.gain.linearRampToValueAtTime(level, when + attack)
  gain.gain.exponentialRampToValueAtTime(0.0001, when + duration)
  src.connect(filter)
  filter.connect(gain)
  gain.connect(dest)
  src.start(when)
  src.stop(when + duration + 0.02)
  src.onended = () => {
    try {
      gain.disconnect()
      filter.disconnect()
      src.disconnect()
    } catch {
      /* ignore */
    }
  }
}

/**
 * 通用 MIDI 鼓组触发（GM 常见映射）
 * 35/36 Kick, 38/40 Snare, 37 Rim, 39 Clap, 41-50 Toms,
 * 42/44 Closed Hat, 46 Open Hat, 49/57 Crash, 51/53/59 Ride。
 */
export function triggerDrumNote(
  ctx: BaseAudioContext,
  dest: AudioNode,
  note: Pick<MidiNote, 'pitch' | 'velocity'>,
  when: number,
): void {
  const level = Math.max(0.04, Math.min(1, note.velocity / 127)) * 0.85
  const pitch = note.pitch
  if (pitch === 35 || pitch === 36) {
    triggerTone(ctx, dest, when, 155, 48, 0.28, level, 'sine')
    triggerNoise(ctx, dest, when, 0.025, level * 0.18, 'highpass', 1800, 0.7, 0.001)
    return
  }
  if (pitch === 38 || pitch === 40) {
    triggerNoise(ctx, dest, when, 0.2, level * 0.78, 'highpass', 1300, 0.7)
    triggerTone(ctx, dest, when, 195, 120, 0.1, level * 0.45, 'triangle')
    return
  }
  if (pitch === 37) {
    triggerTone(ctx, dest, when, 900, 720, 0.045, level * 0.5, 'square')
    triggerNoise(ctx, dest, when, 0.035, level * 0.4, 'highpass', 2200, 0.7)
    return
  }
  if (pitch === 39) {
    triggerNoise(ctx, dest, when, 0.14, level * 0.55, 'bandpass', 1100, 0.8)
    triggerNoise(ctx, dest, when + 0.012, 0.12, level * 0.45, 'bandpass', 1150, 0.8)
    triggerNoise(ctx, dest, when + 0.024, 0.1, level * 0.35, 'bandpass', 1200, 0.8)
    return
  }
  if (pitch >= 41 && pitch <= 50) {
    const base = 210 - (pitch - 41) * 14
    triggerTone(ctx, dest, when, Math.max(70, base), Math.max(45, base * 0.48), 0.26, level * 0.75, 'sine')
    return
  }
  if (pitch === 42 || pitch === 44) {
    triggerNoise(ctx, dest, when, 0.045, level * 0.42, 'highpass', 7600, 0.8)
    return
  }
  if (pitch === 46) {
    triggerNoise(ctx, dest, when, 0.3, level * 0.42, 'highpass', 7000, 0.8)
    return
  }
  if (pitch === 49 || pitch === 57) {
    triggerNoise(ctx, dest, when, 0.85, level * 0.45, 'highpass', 5200, 0.6)
    return
  }
  if (pitch === 51 || pitch === 53 || pitch === 59) {
    triggerNoise(ctx, dest, when, 0.36, level * 0.36, 'bandpass', 6200, 1.2)
    triggerTone(ctx, dest, when, 5200 + (pitch - 51) * 80, 4800, 0.28, level * 0.08, 'sine')
    return
  }
  if (pitch === 56) {
    triggerTone(ctx, dest, when, 760, 620, 0.16, level * 0.32, 'square')
    return
  }
  // 其他未映射音高：给一个短促打击，避免拖成长音
  triggerNoise(ctx, dest, when, 0.08, level * 0.35, 'bandpass', 1800, 0.9)
}
