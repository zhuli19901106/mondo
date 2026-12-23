import { describe, expect, it } from 'vitest'
import {
  analyzeAudioLoudness,
  summarizeProjectLoudness,
} from '../analysis'
import {
  addBeatMarker,
  clearBeatMarkers,
  nearestBeatMarker,
  normalizeBeatMarkers,
  removeBeatMarker,
  snapTimeToBeatMarker,
} from '../beatMarkers'
import {
  detectBeatsFromBuffer,
  detectBeatsFromChannels,
  mapSourceBeatsToTimeline,
} from '../beatDetection'
import {
  getPlaybackBuffer,
  normalizeAudioClipRate,
  prepareAudioPlayback,
  resolveAudioPlaybackWindow,
  scheduleOffsetForWindow,
} from '../playback'
import {
  buildDuckingEnvelope,
  collectPrimaryIntervals,
  duckingGainAt,
  duckingGainFromDb,
  mergeDuckingIntoAutomation,
  scheduleDuckingEnvelope,
} from '../../video/ducking'
import { buildBatchExportPlans, batchPlanFileNameHints, BUILTIN_EXPORT_PRESETS } from '../../video/exportBatch'
import { createProject, createTrack, createClip, type Project } from '../Clip'
import { createDefaultCanvas, createVisualClip, createVisualTrack, type SourceMedia } from '../../video/model'

function fakeBuffer(values: number[], sampleRate = 48000, channels = 1): AudioBuffer {
  const data = new Float32Array(values)
  return {
    sampleRate,
    length: data.length,
    duration: data.length / sampleRate,
    numberOfChannels: channels,
    getChannelData: (_ch: number) => data,
  } as unknown as AudioBuffer
}

describe('R2-B audio playback / beat / loudness / ducking / export batch', () => {
  it('resolves forward, speed, reverse and clamped playback windows', () => {
    expect(normalizeAudioClipRate(0.1)).toBe(0.25)
    expect(normalizeAudioClipRate(99)).toBe(4)
    expect(normalizeAudioClipRate(2)).toBe(2)
    expect(normalizeAudioClipRate('bad', 1)).toBe(1)

    const forward = resolveAudioPlaybackWindow(
      { startTime: 1, duration: 2, offset: 0.5, playbackRate: 2 },
      10,
      1,
      5,
    )!
    expect(forward.playStartSec).toBe(1)
    expect(forward.sourceStartSec).toBe(0.5)
    expect(forward.sourceDurationSec).toBe(4)
    expect(forward.outputDurationSec).toBe(2)
    expect(forward.playbackRate).toBe(2)
    expect(forward.reverse).toBe(false)

    const late = resolveAudioPlaybackWindow(
      { startTime: 1, duration: 2, offset: 0.5, playbackRate: 2 },
      10,
      2,
      5,
    )!
    expect(late.playStartSec).toBe(2)
    expect(late.sourceStartSec).toBe(2.5)
    expect(late.outputDurationSec).toBe(1)

    const reverse = resolveAudioPlaybackWindow(
      { startTime: 0, duration: 2, offset: 1, playbackRate: 1, reverse: true },
      10,
    )!
    expect(reverse.reverse).toBe(true)
    expect(reverse.sourceStartSec).toBe(3)
    expect(reverse.sourceDurationSec).toBe(2)
    expect(reverse.outputDurationSec).toBe(2)
    expect(scheduleOffsetForWindow(reverse, 10)).toBe(7)

    // 超出缓冲余量被钳制
    const clamped = resolveAudioPlaybackWindow(
      { startTime: 0, duration: 20, offset: 8 },
      10,
    )!
    expect(clamped.sourceDurationSec).toBe(2)
    expect(clamped.outputDurationSec).toBe(2)
    expect(
      resolveAudioPlaybackWindow({ startTime: 0, duration: 1, offset: 20 }, 10),
    ).toBeNull()

    // 倒放缓冲生成 + 缓存
    let created = 0
    const ctx = {
      createBuffer: (channels: number, length: number, sampleRate: number) => {
        created += 1
        const arr = new Float32Array(length)
        return {
          numberOfChannels: channels,
          length,
          sampleRate,
          duration: length / sampleRate,
          getChannelData: () => arr,
        }
      },
    } as unknown as BaseAudioContext
    const source = fakeBuffer([1, 2, 3, 4])
    const reversed = getPlaybackBuffer(ctx, source, true)
    const reversedAgain = getPlaybackBuffer(ctx, source, true)
    expect(reversed).toBe(reversedAgain)
    expect(created).toBe(1)
    expect(Array.from(reversed.getChannelData(0))).toEqual([4, 3, 2, 1])
    expect(getPlaybackBuffer(ctx, source, false)).toBe(source)
  })

  it('detects local beat markers from energy flux and maps them through speed/reverse/offset', () => {
    const sampleRate = 16000
    const seconds = 4
    const samples = new Float32Array(seconds * sampleRate)
    const expected = [0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5]
    for (const beat of expected) {
      const start = Math.round(beat * sampleRate)
      const len = Math.round(0.035 * sampleRate)
      for (let i = 0; i < len; i += 1) {
        const env = Math.exp(-i / (0.012 * sampleRate))
        samples[start + i] = Math.sin((2 * Math.PI * 900 * i) / sampleRate) * 0.6 * env
      }
    }
    const detected = detectBeatsFromChannels([samples], sampleRate)
    expect(detected.timesSec.length).toBeGreaterThanOrEqual(expected.length - 1)
    for (const beat of expected) {
      const closest = detected.timesSec.reduce(
        (best, time) => Math.min(best, Math.abs(time - beat)),
        Number.POSITIVE_INFINITY,
      )
      expect(closest).toBeLessThan(0.09)
    }
    expect(detected.estimatedBpm).toBeGreaterThan(115)
    expect(detected.estimatedBpm).toBeLessThan(125)
    const bufferLike = {
      numberOfChannels: 1,
      sampleRate,
      length: samples.length,
      duration: seconds,
      getChannelData: () => samples,
    }
    expect(detectBeatsFromBuffer(bufferLike).timesSec.length).toBe(detected.timesSec.length)
    expect(detectBeatsFromChannels([new Float32Array(2048)], sampleRate).timesSec).toEqual([])
    expect(detectBeatsFromChannels([], sampleRate).timesSec).toEqual([])
    expect(
      detectBeatsFromChannels([new Float32Array(100)], 0).timesSec,
    ).toEqual([])

    const mappedForward = mapSourceBeatsToTimeline(
      { startTime: 1, duration: 2, offset: 0.5, playbackRate: 2 },
      [0.5, 0.75, 1, 1.5, 3, 5],
    )
    expect(mappedForward).toEqual([1, 1.125, 1.25, 1.5, 2.25])
    const mappedReverse = mapSourceBeatsToTimeline(
      { startTime: 1, duration: 2, offset: 0.5, playbackRate: 2, reverse: true },
      [0.25, 0.5, 2.5, 4.5, 5],
    )
    expect(mappedReverse).toEqual([1, 2, 3])
  })

  it('prepares pitch-preserved playback buffers with WSOLA and keeps pitch for 2x speed', () => {
    const sampleRate = 8000
    const sourceDuration = 0.5
    const length = Math.round(sampleRate * sourceDuration)
    const samples = new Float32Array(length)
    for (let i = 0; i < length; i += 1) {
      samples[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.5
    }
    const source = {
      sampleRate,
      length,
      duration: sourceDuration,
      numberOfChannels: 1,
      getChannelData: () => samples,
    } as unknown as AudioBuffer
    const createdBuffers: Array<{ length: number; sampleRate: number; data: Float32Array }> = []
    const ctx = {
      createBuffer: (_channels: number, len: number, sr: number) => {
        const data = new Float32Array(len)
        createdBuffers.push({ length: len, sampleRate: sr, data })
        return {
          sampleRate: sr,
          length: len,
          duration: len / sr,
          numberOfChannels: 1,
          getChannelData: () => data,
        }
      },
    } as unknown as BaseAudioContext
    const window = resolveAudioPlaybackWindow(
      { startTime: 0, duration: sourceDuration / 2, offset: 0, playbackRate: 2 },
      source.duration,
    )!
    const normal = prepareAudioPlayback(ctx, source, window, false)
    expect(normal.preservePitchApplied).toBe(false)
    expect(normal.playbackRate).toBe(2)
    expect(normal.bufferDurationSec).toBeCloseTo(sourceDuration, 3)
    expect(normal.bufferOffsetSec).toBe(0)

    const preserved = prepareAudioPlayback(ctx, source, window, true)
    expect(preserved.preservePitchApplied).toBe(true)
    expect(preserved.playbackRate).toBe(1)
    expect(preserved.bufferOffsetSec).toBe(0)
    expect(preserved.buffer.duration).toBeCloseTo(sourceDuration / 2, 2)
    expect(createdBuffers).toHaveLength(1)
    const data = createdBuffers[0]!.data
    let crossings = 0
    for (let i = 1; i < data.length; i += 1) {
      if ((data[i - 1]! <= 0 && data[i]! > 0) || (data[i - 1]! >= 0 && data[i]! < 0)) {
        crossings += 1
      }
    }
    const approxHz = crossings / 2 / (data.length / sampleRate)
    expect(approxHz).toBeGreaterThan(360)
    expect(approxHz).toBeLessThan(520)
  })

  it('manages manual beat markers with normalization, delete, nearest and snap', () => {
    expect(normalizeBeatMarkers([2, 1, -1, 1.0001, 3])).toEqual([1, 2, 3])
    let markers: number[] | undefined = []
    markers = addBeatMarker(markers, 1.23456)
    markers = addBeatMarker(markers, 1.235)
    markers = addBeatMarker(markers, 2.5)
    expect(markers).toEqual([1.235, 2.5])
    expect(nearestBeatMarker(markers, 2.45)).toBe(2.5)
    expect(snapTimeToBeatMarker(markers, 2.43, 0.1)).toMatchObject({
      timeSec: 2.5,
      snapped: true,
      marker: 2.5,
    })
    expect(snapTimeToBeatMarker(markers, 0.1, 0.1).snapped).toBe(false)
    expect(removeBeatMarker(markers, 1.24, 0.05)).toEqual([2.5])
    expect(clearBeatMarkers()).toEqual([])
  })

  it('estimates loudness (non-certified) and summarizes project buffers', () => {
    const half = fakeBuffer(new Array(4800).fill(0.5))
    const metrics = analyzeAudioLoudness(half)
    expect(metrics.rms).toBeCloseTo(0.5, 3)
    expect(metrics.peakDb).toBeCloseTo(-6.02, 1)
    expect(metrics.lufsApprox).toBeGreaterThan(-10)
    expect(metrics.lufsApprox).toBeLessThan(0)
    expect(metrics.lufsApproxCertified).toBe(false)
    const silent = analyzeAudioLoudness(fakeBuffer(new Array(100).fill(0)))
    expect(silent.lufsApprox).toBe(-120)

    const project = createProject()
    const track = createTrack(0, 'audio', 'Audio')
    project.tracks.push(track)
    expect(summarizeProjectLoudness(project)).toBeNull()
    const clip = createClip(track.id, 'clip.wav', 'm1', 0.1)
    clip.buffer = half
    project.clips.push(clip)
    const summary = summarizeProjectLoudness(project)!
    expect(summary.clipCount).toBe(1)
    expect(summary.certified).toBe(false)
    expect(summary.lufsApprox).toBe(metrics.lufsApprox)
  })

  it('builds ducking envelope, merges into track automation and schedules gain ramps', () => {
    expect(duckingGainFromDb(-6)).toBeCloseTo(0.5012, 3)
    const env = buildDuckingEnvelope(
      [
        { startSec: 1, endSec: 2 },
        { startSec: 2.05, endSec: 2.5 },
      ],
      { amountDb: -12, attackSec: 0.1, releaseSec: 0.2, rangeStartSec: 0, rangeEndSec: 4 },
    )
    expect(env[0]).toEqual({ timeSec: 0, gain: 1 })
    expect(duckingGainAt(env, 1.5)).toBeCloseTo(duckingGainFromDb(-12), 4)
    expect(duckingGainAt(env, 1.0 - 0.05)).toBeGreaterThan(duckingGainAt(env, 1.5))
    expect(duckingGainAt(env, 3.5)).toBeCloseTo(1, 4)
    expect(duckingGainAt(env, 2.2)).toBeLessThan(0.5)

    const merged = mergeDuckingIntoAutomation(
      [
        { parameter: 'pan', points: [{ timeSec: 0, value: 0.5 }] },
        {
          parameter: 'volume',
          points: [
            { timeSec: 0, value: 0.8 },
            { timeSec: 1.5, value: 0.6 },
          ],
        },
      ],
      env,
    )
    const volume = merged.find((lane) => lane.parameter === 'volume')!
    expect(volume.points.some((p) => p.value < 0.5)).toBe(true)
    expect(volume.points.find((p) => p.timeSec === 1.5)!.value).toBeLessThan(0.6)
    expect(merged.find((lane) => lane.parameter === 'pan')).toBeDefined()

    const calls: string[] = []
    const param = {
      setValueAtTime: (value: number, time: number) => {
        calls.push(`set:${value.toFixed(2)}@${time.toFixed(2)}`)
        return param
      },
      linearRampToValueAtTime: (value: number, time: number) => {
        calls.push(`ramp:${value.toFixed(2)}@${time.toFixed(2)}`)
        return param
      },
    }
    expect(scheduleDuckingEnvelope(param, env, 0, 4, (t) => t + 10)).toBe(true)
    expect(calls[0]).toMatch(/^set:1\.00@10\.00/)
    expect(calls.some((call) => call.startsWith('ramp:0.25'))).toBe(true)
  })

  it('collects primary intervals from unmuted visual clips and MIDI notes', () => {
    const media: SourceMedia = {
      id: 'mv',
      name: 'v.mp4',
      file: 'media/mv.mp4',
      kind: 'video',
      duration: 5,
      sampleRate: 48000,
      channels: 2,
      storage: 'managed',
      video: { width: 640, height: 360, hasAudio: true, durationSec: 5 },
    }
    const project: Project = {
      ...createProject(),
      media: { mv: media },
      visualClips: [
        createVisualClip({
          id: 'v1',
          trackId: 'vt',
          kind: 'video',
          name: 'v1',
          mediaId: 'mv',
          startTime: 1,
          duration: 2,
          audio: { muted: false, gain: 1 },
        }),
        createVisualClip({
          id: 'v2',
          trackId: 'vt',
          kind: 'video',
          name: 'v2',
          mediaId: 'mv',
          startTime: 4,
          duration: 1,
          audio: { muted: true, gain: 1 },
        }),
      ],
      clips: [
        {
          kind: 'midi',
          id: 'm1',
          trackId: 'tmidi',
          name: 'midi',
          startTime: 0,
          duration: 2,
          notes: [
            { id: 'n1', pitch: 60, velocity: 100, startSec: 0.5, durationSec: 0.5 },
          ],
        },
      ],
    }
    const intervals = collectPrimaryIntervals(project, { excludeVisualClipId: 'v1' })
    expect(intervals).toEqual([{ startSec: 0.5, endSec: 1 }])
    const all = collectPrimaryIntervals(project)
    expect(all.some((item) => item.startSec === 1 && item.endSec === 3)).toBe(true)
    expect(all.some((item) => item.startSec === 4 && item.endSec === 5)).toBe(false)
  })

  it('builds batch export plans for built-in presets', () => {
    const media: SourceMedia = {
      id: 'mv',
      name: 'v.mp4',
      file: 'media/mv.mp4',
      kind: 'video',
      duration: 2,
      sampleRate: 48000,
      channels: 2,
      storage: 'managed',
      video: { width: 640, height: 360, hasAudio: false, durationSec: 2 },
    }
    const project: Project = {
      ...createProject(),
      media: { mv: media },
      visualTracks: [{ ...createVisualTrack(0, 'Main'), id: 'vt' }],
      visualClips: [
        createVisualClip({
          id: 'v1',
          trackId: 'vt',
          kind: 'video',
          name: 'v1',
          mediaId: 'mv',
          startTime: 0,
          duration: 2,
        }),
      ],
    }
    expect(project.canvas).toEqual(createDefaultCanvas())
    const plans = buildBatchExportPlans(project, BUILTIN_EXPORT_PRESETS)
    expect(plans).toHaveLength(4)
    expect(plans[0]!.plan.video.height).toBe(1080)
    expect(plans[1]!.plan.video.fps).toBe(30)
    expect(plans[2]!.plan.video.fps).toBe(60)
    expect(plans[3]!.plan.video.height).toBe(360)
    const hints = batchPlanFileNameHints(plans)
    expect(hints[0]).toContain('high1080')
    expect(hints[0]!.endsWith('.mp4')).toBe(true)
    const fromPlayhead = buildBatchExportPlans(project, BUILTIN_EXPORT_PRESETS.slice(0, 1), {
      fromPlayheadSec: 1,
    })
    expect(fromPlayhead[0]!.plan.timing.startSec).toBeCloseTo(1, 6)
  })
})
