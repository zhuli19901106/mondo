import { describe, expect, it } from 'vitest'
import { createMidiNote } from '../../audio/Clip'
import { scoreFromMidiNotes } from '../midiAdapter'
import {
  analyzeScoreFollowingAudioBuffer,
  analyzeScoreFollowingPcm,
  mapAudioTimeToScore,
  scoreSecToTick,
  scoreTickToSec,
  type ScoreFollowResult,
} from '../scoreFollowing'

const SAMPLE_RATE = 22050

function makeScore(pitches: number[], noteDur = 0.5) {
  const notes = pitches.map((pitch, i) =>
    createMidiNote(pitch, i * noteDur, noteDur, 90),
  )
  return scoreFromMidiNotes(notes, {
    tempo: 120,
    timeSignature: '4/4',
    key: { root: 'C', mode: 'major' },
    grid: 'off',
    ppq: 960,
    clef: 'treble',
    partName: 'Follow Test',
  })
}

function synthNotes(
  pitches: number[],
  noteDur = 0.5,
  options: { leadInSec?: number; tailSec?: number; sampleRate?: number } = {},
): Float32Array {
  const sampleRate = options.sampleRate ?? SAMPLE_RATE
  const leadIn = options.leadInSec ?? 0
  const tail = options.tailSec ?? 0
  const totalSec = leadIn + pitches.length * noteDur + tail
  const output = new Float32Array(Math.ceil(totalSec * sampleRate))
  for (let index = 0; index < pitches.length; index += 1) {
    const pitch = pitches[index]!
    const freq = 440 * 2 ** ((pitch - 69) / 12)
    const startSec = leadIn + index * noteDur
    const noteSec = Math.max(0.05, noteDur - 0.015)
    const startSample = Math.floor(startSec * sampleRate)
    const len = Math.floor(noteSec * sampleRate)
    const attack = Math.max(1, Math.floor(0.006 * sampleRate))
    const release = Math.max(1, Math.floor(0.018 * sampleRate))
    for (let i = 0; i < len && startSample + i < output.length; i += 1) {
      const t = i / sampleRate
      const env = Math.min(1, i / attack, (len - i) / release)
      output[startSample + i]! += 0.5 * Math.max(0, env) * Math.sin(2 * Math.PI * freq * t)
    }
  }
  return output
}

function makeNoise(seconds = 4, sampleRate = SAMPLE_RATE): Float32Array {
  const n = Math.ceil(seconds * sampleRate)
  const out = new Float32Array(n)
  let seed = 0x12345678
  for (let i = 0; i < n; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    out[i] = (seed / 0xffffffff) * 2 - 1
  }
  return out
}

const MELODY = [60, 62, 64, 67, 69, 67, 64, 60] // C D E G A G E C, 4s @120

describe('score following (A5-1 local chroma + DTW)', () => {
  it('aligns a matching synthetic performance and maps audio time to score time/tick', () => {
    const score = makeScore(MELODY)
    const pcm = synthNotes(MELODY, 0.5)
    const result = analyzeScoreFollowingPcm(pcm, SAMPLE_RATE, score)
    expect(result.success).toBe(true)
    expect(result.points.length).toBeGreaterThanOrEqual(20)
    expect(result.averageConfidence).toBeGreaterThan(0.8)
    expect(result.minConfidence).toBeGreaterThan(0.6)
    expect(result.offsetSec).toBe(0)
    expect(result.scoreDurationSec).toBeCloseTo(4, 5)
    expect(result.frameSec).toBe(0.1)
    // 点按音频时间单调递增、谱面时间基本单调
    for (let i = 1; i < result.points.length; i += 1) {
      expect(result.points[i]!.audioTimeSec).toBeGreaterThan(result.points[i - 1]!.audioTimeSec)
      expect(result.points[i]!.scoreTimeSec).toBeGreaterThanOrEqual(
        result.points[i - 1]!.scoreTimeSec - 0.15,
      )
    }
    const near = (audioTime: number, scoreTime: number, tolerance = 0.3) => {
      const mapped = mapAudioTimeToScore(result, audioTime)
      expect(mapped).not.toBeNull()
      expect(Math.abs(mapped!.scoreTimeSec - scoreTime)).toBeLessThan(tolerance)
    }
    near(0.5, 0.5)
    near(2.0, 2.0)
    near(3.5, 3.5)
    const mappedMid = mapAudioTimeToScore(result, 2.0)!
    expect(mappedMid.confidence).toBeGreaterThan(0.7)
    const tickScore = makeScore(MELODY)
    const tick = scoreSecToTick(tickScore, mappedMid.scoreTimeSec)
    expect(scoreTickToSec(tickScore, tick)).toBeCloseTo(mappedMid.scoreTimeSec, 1)
    expect(result.points.some((p) => p.scoreTick > 0)).toBe(true)
    expect(result.warnings.join(' ')).not.toContain('匹配度较低')
  })

  it('warps time with DTW for a slower performance and supports audio offset slicing', () => {
    const score = makeScore(MELODY)
    const slower = synthNotes(MELODY, 0.6) // 4.8s vs score 4s
    const slowResult = analyzeScoreFollowingPcm(slower, SAMPLE_RATE, score)
    expect(slowResult.success).toBe(true)
    expect(slowResult.averageConfidence).toBeGreaterThan(0.75)
    const mid = mapAudioTimeToScore(slowResult, 2.4)
    expect(mid).not.toBeNull()
    expect(Math.abs(mid!.scoreTimeSec - 2.0)).toBeLessThan(0.4)
    const end = mapAudioTimeToScore(slowResult, 4.6)
    expect(end).not.toBeNull()
    expect(end!.scoreTimeSec).toBeGreaterThan(3.5)

    // offsetSec 切片：前 0.5s 静音 + 4s 演奏；结果 audioTimeSec 使用源时间轴
    const withLead = synthNotes(MELODY, 0.5, { leadInSec: 0.5 })
    const sliced = analyzeScoreFollowingPcm(withLead, SAMPLE_RATE, score, { offsetSec: 0.5 })
    expect(sliced.success).toBe(true)
    expect(sliced.offsetSec).toBeCloseTo(0.5, 3)
    expect(sliced.points[0]!.audioTimeSec).toBeGreaterThanOrEqual(0.5)
    const mapped = mapAudioTimeToScore(sliced, 0.6)
    expect(mapped).not.toBeNull()
    expect(Math.abs(mapped!.scoreTimeSec - 0.1)).toBeLessThan(0.3)

    // 未传 offset 时自动裁掉首尾静音
    const autoTrim = analyzeScoreFollowingPcm(withLead, SAMPLE_RATE, score)
    expect(autoTrim.success).toBe(true)
    expect(autoTrim.points[0]!.audioTimeSec).toBeGreaterThanOrEqual(0.45)
    const atOne = mapAudioTimeToScore(autoTrim, 1.0)
    expect(atOne).not.toBeNull()
    expect(Math.abs(atOne!.scoreTimeSec - 0.5)).toBeLessThan(0.3)
  })

  it('rejects mismatched melodies, silence, noise, short audio, empty score and over-limit durations', () => {
    const score = makeScore(MELODY)
    const transposed = MELODY.map((pitch) => pitch + 6) // tritone shift, disjoint pitch classes
    const mismatch = analyzeScoreFollowingPcm(synthNotes(transposed, 0.5), SAMPLE_RATE, score)
    expect(mismatch.success).toBe(false)
    expect(mismatch.points).toEqual([])
    expect(mismatch.warnings.join(' ')).toContain('匹配度较低')
    expect(mismatch.averageConfidence ?? 1).toBeLessThan(0.68)

    const silence = new Float32Array(Math.ceil(2 * SAMPLE_RATE))
    const silentResult = analyzeScoreFollowingPcm(silence, SAMPLE_RATE, score)
    expect(silentResult.success).toBe(false)
    expect(silentResult.warnings.join(' ')).toContain('静音')

    const short = analyzeScoreFollowingPcm(
      synthNotes([60], 0.12),
      SAMPLE_RATE,
      score,
    )
    expect(short.success).toBe(false)
    expect(short.warnings.join(' ')).toContain('过短')

    const noise = analyzeScoreFollowingPcm(makeNoise(4), SAMPLE_RATE, score)
    expect(noise.success).toBe(false)
    expect(noise.warnings.join(' ')).toContain('噪声')

    const emptyScore = makeScore([])
    const empty = analyzeScoreFollowingPcm(synthNotes(MELODY, 0.5), SAMPLE_RATE, emptyScore)
    expect(empty.success).toBe(false)
    expect(empty.warnings.join(' ')).toContain('没有可对齐的音符')

    const tooLong = analyzeScoreFollowingPcm(synthNotes(MELODY, 0.5), SAMPLE_RATE, score, {
      maxDurationSec: 1,
    })
    expect(tooLong.success).toBe(false)
    expect(tooLong.warnings.join(' ')).toContain('超过本切片上限')
    expect(mapAudioTimeToScore(tooLong, 1)).toBeNull()
  })

  it('analyzes multi-channel AudioBuffer via downmix and offset/duration slice without mutating channel data', () => {
    const score = makeScore(MELODY)
    const pcm = synthNotes(MELODY, 0.5)
    const prefix = Math.floor(0.5 * SAMPLE_RATE)
    const left = new Float32Array(prefix + pcm.length)
    left.set(pcm, prefix)
    const right = new Float32Array(left.length)
    for (let i = 0; i < pcm.length; i += 1) right[prefix + i] = pcm[i]! * 0.5
    const backup = left[prefix + 100]!
    const fakeBuffer = {
      sampleRate: SAMPLE_RATE,
      length: left.length,
      numberOfChannels: 2,
      duration: left.length / SAMPLE_RATE,
      getChannelData: (channel: number) => (channel === 0 ? left : right),
    } as unknown as AudioBuffer
    const result = analyzeScoreFollowingAudioBuffer(fakeBuffer, score, {
      offsetSec: 0.5,
      durationSec: 4,
    })
    expect(result.success).toBe(true)
    expect(result.averageConfidence).toBeGreaterThan(0.75)
    expect(result.offsetSec).toBeCloseTo(0.5, 3)
    expect(result.durationSec).toBeCloseTo(4, 2)
    expect(result.points[0]!.audioTimeSec).toBeGreaterThanOrEqual(0.5)
    expect(left[prefix + 100]).toBe(backup)
    const mapped = mapAudioTimeToScore(result, 1.0)
    expect(mapped).not.toBeNull()
    expect(Math.abs(mapped!.scoreTimeSec - 0.5)).toBeLessThan(0.3)
    expect(
      analyzeScoreFollowingAudioBuffer({} as AudioBuffer, score).success,
    ).toBe(false)
  })

  it('clamps mapping before/after aligned points and handles invalid input safely', () => {
    const score = makeScore(MELODY)
    const result = analyzeScoreFollowingPcm(synthNotes(MELODY, 0.5), SAMPLE_RATE, score)
    const first = result.points[0]!
    const last = result.points[result.points.length - 1]!
    expect(mapAudioTimeToScore(result, -1)!.scoreTimeSec).toBe(first.scoreTimeSec)
    expect(mapAudioTimeToScore(result, 999)!.scoreTimeSec).toBe(last.scoreTimeSec)
    const failed: ScoreFollowResult = { ...result, success: false, points: [] }
    expect(mapAudioTimeToScore(failed, 1)).toBeNull()
    expect(mapAudioTimeToScore(null, 1)).toBeNull()
    expect(mapAudioTimeToScore(result, Number.NaN)).toBeNull()
    expect(mapAudioTimeToScore(result, 0.3)!.scoreTimeSec).toBeGreaterThanOrEqual(0)
    expect(
      analyzeScoreFollowingPcm(new Float32Array(0), SAMPLE_RATE, score).success,
    ).toBe(false)
    expect(
      analyzeScoreFollowingPcm(new Float32Array(1000), 0, score).success,
    ).toBe(false)
  })
})
