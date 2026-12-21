// R0.4 golden WAV 断言框架：以 WAV 头 + PCM 指标（时长/采样率/声道/位深/峰值/RMS/主频）
// 对照期望 golden，而不是只检查“文件存在”或日志文本。
import assert from 'node:assert/strict'

export const TONE_440_GOLDEN = Object.freeze({
  channels: 2,
  sampleRate: 48000,
  bits: 16,
  durationSec: 3.5,
  durationToleranceSec: 0.06,
  minPeak: 0.1,
  maxPeak: 0.95,
  minRms: 0.03,
  dominantFrequencyHz: 440,
  frequencyToleranceHz: 4,
})

/** 断言实际 WAV 指标落在 golden 容差内；失败信息直接带真实值，便于定位。 */
export function assertWavGolden(actual, golden = {}) {
  const spec = { ...TONE_440_GOLDEN, ...golden }
  const failures = []
  const check = (ok, message) => {
    if (!ok) failures.push(message)
  }
  if (spec.channels !== undefined) {
    check(actual.channels === spec.channels, `channels ${actual.channels} != ${spec.channels}`)
  }
  if (spec.sampleRate !== undefined) {
    check(actual.sampleRate === spec.sampleRate, `sampleRate ${actual.sampleRate} != ${spec.sampleRate}`)
  }
  if (spec.bits !== undefined) {
    check(actual.bits === spec.bits, `bits ${actual.bits} != ${spec.bits}`)
  }
  if (spec.durationSec !== undefined) {
    const tol = spec.durationToleranceSec ?? 0.05
    check(
      Math.abs(actual.durationSec - spec.durationSec) <= tol,
      `durationSec ${actual.durationSec.toFixed(3)} not within ${spec.durationSec}±${tol}`,
    )
  }
  if (spec.minPeak !== undefined) {
    check(actual.peak >= spec.minPeak, `peak ${actual.peak.toFixed(4)} < ${spec.minPeak}`)
  }
  if (spec.maxPeak !== undefined) {
    check(actual.peak <= spec.maxPeak, `peak ${actual.peak.toFixed(4)} > ${spec.maxPeak}`)
  }
  if (spec.minRms !== undefined) {
    check(actual.rms >= spec.minRms, `rms ${actual.rms.toFixed(4)} < ${spec.minRms}`)
  }
  if (spec.dominantFrequencyHz !== undefined) {
    const tol = spec.frequencyToleranceHz ?? 5
    check(
      Math.abs(actual.dominantFrequencyHz - spec.dominantFrequencyHz) <= tol,
      `dominantFrequencyHz ${actual.dominantFrequencyHz.toFixed(2)} not within ${spec.dominantFrequencyHz}±${tol}`,
    )
  }
  assert.deepEqual(
    failures,
    [],
    `WAV golden mismatch:\n- ${failures.join('\n- ')}\nactual=${JSON.stringify(actual)}`,
  )
  return actual
}
