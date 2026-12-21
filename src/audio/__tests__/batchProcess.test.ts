import { describe, expect, it } from 'vitest'
import {
  applyBatchProcessing,
  buildBatchOutputName,
  buildUniqueBatchOutputPath,
  cancelPendingBatchJobs,
  normalizeBatchOptions,
  normalizePeakChannels,
  summarizeBatchJobs,
} from '../batchProcess'

function sine(freq: number, seconds: number, sampleRate = 48000, amp = 0.2): Float32Array {
  const out = new Float32Array(Math.round(seconds * sampleRate))
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.sin((2 * Math.PI * freq * i) / sampleRate) * amp
  }
  return out
}

function peak(data: Float32Array): number {
  let max = 0
  for (const v of data) max = Math.max(max, Math.abs(v))
  return max
}

function estimateFreqByCrossings(data: Float32Array, sampleRate: number): number {
  const start = Math.max(1, Math.floor(data.length * 0.2))
  const end = Math.min(data.length - 1, Math.floor(data.length * 0.8))
  let first = -1
  let last = -1
  let count = 0
  for (let i = start; i < end; i++) {
    const a = data[i - 1] ?? 0
    const b = data[i] ?? 0
    if (a <= 0 && b > 0) {
      const pos = i - 1 + (b - a > 1e-9 ? -a / (b - a) : 0)
      if (first < 0) first = pos
      last = pos
      count++
    }
  }
  return count >= 2 ? ((count - 1) * sampleRate) / (last - first) : 0
}

describe('R0-BO batch processing helpers', () => {
  it('normalizes options and normalizes peaks without changing silent input', () => {
    expect(
      normalizeBatchOptions({ semitones: 99, stretch: 9, normalize: true, targetPeakDb: 6 }),
    ).toEqual({ semitones: 12, stretch: 2, normalize: true, targetPeakDb: 0 })
    expect(normalizeBatchOptions({ semitones: -99, stretch: 0.01 })).toEqual({
      semitones: -12,
      stretch: 0.5,
      normalize: false,
      targetPeakDb: -1,
    })
    expect(
      normalizeBatchOptions({ semitones: Number.NaN, stretch: Number.NaN, targetPeakDb: Number.NaN }),
    ).toEqual({ semitones: 0, stretch: 1, normalize: false, targetPeakDb: -1 })

    const quiet = sine(440, 0.1, 48000, 0.1)
    const normalized = normalizePeakChannels([quiet], -1)[0]!
    expect(peak(normalized)).toBeCloseTo(Math.pow(10, -1 / 20), 4)
    expect(peak(quiet)).toBeCloseTo(0.1, 4)
    const silent = new Float32Array(10)
    const silentOut = normalizePeakChannels([silent], -1)[0]!
    expect(Array.from(silentOut)).toEqual(Array.from(silent))
    expect(silentOut).not.toBe(silent)
  })

  it('builds sanitized unique output paths and summarizes/cancels queue jobs', () => {
    expect(buildBatchOutputName('C:\\Music\\Take 01.wav', '_out')).toBe('Take 01_out.wav')
    expect(buildBatchOutputName('song.mp3', '/bad:name*?')).toBe('song_bad_name_.wav')
    expect(buildBatchOutputName('.hidden', '')).toBe('audio.wav')

    const used = new Set<string>()
    const first = buildUniqueBatchOutputPath('C:\\out', 'Take.wav', '_x', used)
    const second = buildUniqueBatchOutputPath('C:\\out', 'Take.wav', '_x', used)
    const third = buildUniqueBatchOutputPath('C:\\out', 'TAKE.WAV', '_x', used)
    expect(first).toBe('C:\\out\\Take_x.wav')
    expect(second).toBe('C:\\out\\Take_x_2.wav')
    expect(third).toBe('C:\\out\\TAKE_x_3.wav')
    const posix = buildUniqueBatchOutputPath('/tmp/out/', 'a.wav', '_p', new Set())
    expect(posix).toBe('/tmp/out/a_p.wav')

    const jobs = [
      { id: '1', status: 'pending' as const },
      { id: '2', status: 'done' as const },
      { id: '3', status: 'error' as const },
      { id: '4', status: 'pending' as const },
    ]
    expect(summarizeBatchJobs(jobs)).toEqual({
      total: 4,
      pending: 2,
      running: 0,
      done: 1,
      error: 1,
      cancelled: 0,
    })
    const cancelled = cancelPendingBatchJobs(jobs)
    expect(cancelled.map((j) => j.status)).toEqual(['cancelled', 'done', 'error', 'cancelled'])
    expect(summarizeBatchJobs(cancelled)).toMatchObject({
      pending: 0,
      done: 1,
      error: 1,
      cancelled: 2,
    })
  })

  it('applies the combined DSP chain (pitch shift + peak normalization) without mutating input', () => {
    const source = sine(440, 0.25, 48000, 0.12)
    const sourceSnapshot = new Float32Array(source)
    const [processed] = applyBatchProcessing([source], {
      semitones: 12,
      stretch: 1,
      normalize: true,
      targetPeakDb: -1,
    })
    expect(source).toEqual(sourceSnapshot)
    expect(processed!.length).toBe(source.length)
    const freq = estimateFreqByCrossings(processed!, 48000)
    expect(freq).toBeGreaterThan(850)
    expect(freq).toBeLessThan(910)
    expect(peak(processed!)).toBeCloseTo(Math.pow(10, -1 / 20), 3)

    const [copied] = applyBatchProcessing([source], {
      semitones: 0,
      stretch: 1,
      normalize: false,
    })
    expect(copied).toEqual(source)
    expect(copied).not.toBe(source)
    expect(applyBatchProcessing([], {})).toEqual([])
  })
})
