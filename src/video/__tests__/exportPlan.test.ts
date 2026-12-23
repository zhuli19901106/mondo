import { describe, expect, it } from 'vitest'
import {
  createClip,
  createMidiClip,
  createMidiNote,
  createProject,
  createTrack,
} from '../../audio/Clip'
import {
  createDefaultCanvas,
  createVisualClip,
  createVisualTrack,
  type SourceMedia,
} from '../model'
import {
  ExportPlanError,
  buildExportFfmpegArgs,
  buildExportPlan,
  computeSequenceEndFrame,
  exportRangeDurationSec,
  exportRangeFromSeconds,
  hasAudibleAudioInRange,
  sequenceEndSec,
} from '../exportPlan'

function expectPlanCode(fn: () => unknown, code: string): void {
  try {
    fn()
  } catch (err) {
    expect(err).toBeInstanceOf(ExportPlanError)
    expect(err).toMatchObject({ code })
    return
  }
  throw new Error(`expected ExportPlanError(${code})`)
}

function makeProject() {
  const project = createProject()
  project.name = '我的/视频:工程'
  project.canvas = { ...createDefaultCanvas(), width: 1280, height: 720, frameRate: 30 }
  return project
}

const videoMedia: SourceMedia = {
  id: 'mv',
  name: 'v.mp4',
  file: 'media/mv.mp4',
  kind: 'video',
  duration: 8,
  sampleRate: 48000,
  channels: 2,
  storage: 'managed',
  video: { width: 1280, height: 720, hasAudio: true, durationSec: 8 },
}
const silentVideoMedia: SourceMedia = {
  ...videoMedia,
  id: 'msilent',
  video: { width: 1280, height: 720, hasAudio: false, durationSec: 8 },
}
const imageMedia: SourceMedia = {
  id: 'mi',
  name: 'i.png',
  file: 'media/mi.png',
  kind: 'image',
  duration: 0,
  sampleRate: 0,
  channels: 0,
  storage: 'managed',
  image: { width: 1280, height: 720 },
}

describe('R2-A export plan pure model', () => {
  it('builds default full-sequence MP4 plan with exact frames/samples and audio detection', () => {
    const project = makeProject()
    const vt = createVisualTrack(0, 'Main')
    project.visualTracks = [vt]
    project.visualClips = [
      createVisualClip({
        id: 'vc1',
        trackId: vt.id,
        kind: 'video',
        name: 'v.mp4',
        mediaId: 'mv',
        startTime: 1,
        duration: 4,
      }),
    ]
    project.tracks.push(createTrack(0, 'audio', 'Audio'))
    project.clips.push(createClip(project.tracks[0]!.id, 'a.wav', 'a', 5.5, 0))
    project.media = { mv: videoMedia }

    expect(sequenceEndSec(project)).toBeCloseTo(5.5, 6)
    expect(computeSequenceEndFrame(project)).toBe(165)
    const plan = buildExportPlan(project)
    expect(plan).toMatchObject({
      format: 'mp4',
      range: { startFrame: 0, endFrame: 165 },
      sequenceFps: 30,
      timing: {
        startSec: 0,
        endSec: 5.5,
        durationSec: 5.5,
        frameCount: 165,
        audioSampleCount: 264000,
      },
      video: {
        width: 1280,
        height: 720,
        fps: 30,
        codec: 'h264',
        preset: 'medium',
        quality: { mode: 'crf', crf: 18 },
        pixelFormat: 'yuv420p',
        hardware: 'off',
      },
      audio: { mode: 'aac', bitrateKbps: 192, sampleRate: 48000, channels: 2 },
      includeAudio: true,
      background: '#000000',
      fileNameHint: '我的_视频_工程_导出.mp4',
    })
    expect(plan.outputPath).toBeUndefined()
  })

  it('omits audio track for image-only / silent/muted video / empty MIDI; includes for unmuted video or MIDI notes', () => {
    const imageProject = makeProject()
    const vt = createVisualTrack(0, 'Main')
    imageProject.visualTracks = [vt]
    imageProject.visualClips = [
      createVisualClip({
        id: 'img',
        trackId: vt.id,
        kind: 'image',
        name: 'i.png',
        mediaId: 'mi',
        startTime: 0,
        duration: 4,
      }),
    ]
    imageProject.media = { mi: imageMedia }
    const imagePlan = buildExportPlan(imageProject)
    expect(imagePlan.includeAudio).toBe(false)
    expect(imagePlan.audio.mode).toBe('none')
    expect(imagePlan.timing).toMatchObject({ frameCount: 120, audioSampleCount: 0 })
    expect(hasAudibleAudioInRange(imageProject, 0, 4)).toBe(false)

    // 无声视频 / 静音视频片段 → 无音轨
    const silent = makeProject()
    silent.visualTracks = [vt]
    silent.media = { msilent: silentVideoMedia, mv: videoMedia }
    silent.visualClips = [
      createVisualClip({
        id: 'sv',
        trackId: vt.id,
        kind: 'video',
        name: 's',
        mediaId: 'msilent',
        startTime: 0,
        duration: 2,
      }),
    ]
    expect(buildExportPlan(silent).audio.mode).toBe('none')
    silent.visualClips = [
      createVisualClip({
        id: 'mv1',
        trackId: vt.id,
        kind: 'video',
        name: 'v',
        mediaId: 'mv',
        startTime: 0,
        duration: 2,
        audio: { muted: true, gain: 1 },
      }),
    ]
    expect(buildExportPlan(silent).audio.mode).toBe('none')
    // 取消静音的内嵌音轨 → AAC
    silent.visualClips = [
      createVisualClip({
        id: 'mv2',
        trackId: vt.id,
        kind: 'video',
        name: 'v',
        mediaId: 'mv',
        startTime: 0,
        duration: 2,
        audio: { muted: false, gain: 1 },
      }),
    ]
    expect(buildExportPlan(silent)).toMatchObject({
      includeAudio: true,
      audio: { mode: 'aac' },
    })

    // MIDI 空片段无音频；有音符则 AAC
    const midiProject = makeProject()
    const mt = createTrack(0, 'midi', 'MIDI')
    midiProject.tracks = [mt]
    midiProject.clips = [createMidiClip(mt.id, [], 2, 0)]
    expect(buildExportPlan(midiProject).audio.mode).toBe('none')
    midiProject.clips = [
      createMidiClip(mt.id, [createMidiNote(60, 0.5, 0.5)], 2, 0),
    ]
    expect(buildExportPlan(midiProject).audio.mode).toBe('aac')
  })

  it('normalizes explicit range, resolution aspect/fps, quality/audio overrides and background', () => {
    const project = makeProject()
    const vt = createVisualTrack(0, 'Main')
    project.visualTracks = [vt]
    project.visualClips = [
      createVisualClip({
        id: 'vc',
        trackId: vt.id,
        kind: 'video',
        name: 'v.mp4',
        mediaId: 'mv',
        startTime: 0,
        duration: 4,
      }),
    ]
    project.media = { mv: videoMedia }

    const ranged = buildExportPlan(project, {
      range: { startFrame: 30, endFrame: 90 },
      outputPath: 'out.mp4',
      fileNameHint: ' custom.mp4 ',
      width: 640,
      fps: 60,
      quality: { mode: 'bitrate', bitrateKbps: 4500.4 },
      audioBitrateKbps: 128,
      background: '#AABBCC',
      hardware: 'prefer',
      preset: 'fast',
    })
    expect(ranged).toMatchObject({
      outputPath: 'out.mp4',
      fileNameHint: 'custom.mp4',
      range: { startFrame: 30, endFrame: 90 },
      timing: {
        startSec: 1,
        endSec: 3,
        durationSec: 2,
        frameCount: 120,
        audioSampleCount: 96000,
      },
      video: {
        width: 640,
        height: 360,
        fps: 60,
        preset: 'fast',
        quality: { mode: 'bitrate', bitrateKbps: 4500 },
        hardware: 'prefer',
      },
      audio: { mode: 'aac', bitrateKbps: 128, sampleRate: 48000, channels: 2 },
      background: '#aabbcc',
    })

    const heightOnly = buildExportPlan(project, { height: 721 })
    expect(heightOnly.video.height % 2).toBe(0)
    expect(heightOnly.video.width % 2).toBe(0)
    expect(heightOnly.video.width / heightOnly.video.height).toBeCloseTo(1280 / 720, 2)

    const widthOnly = buildExportPlan(project, { width: 641 })
    expect(widthOnly.video).toMatchObject({ width: 642 })
    expect(widthOnly.video.height % 2).toBe(0)

    const noAudio = buildExportPlan(project, {
      audioMode: 'none',
      background: 'not-a-color',
    })
    expect(noAudio.audio.mode).toBe('none')
    expect(noAudio.includeAudio).toBe(false)
    expect(noAudio.timing.audioSampleCount).toBe(0)
    expect(noAudio.background).toBe('#000000')
    const forcedAac = buildExportPlan(project, {
      includeAudio: true,
      audioSampleRate: 44100,
      audioBitrateKbps: 256,
    })
    expect(forcedAac).toMatchObject({
      includeAudio: true,
      audio: { mode: 'aac', bitrateKbps: 256, sampleRate: 44100 },
    })
    expect(forcedAac.timing.audioSampleCount).toBe(Math.round((forcedAac.timing.frameCount / 30) * 44100))
  })

  it('rejects empty timeline, invalid ranges/fps/quality/audio with readable codes', () => {
    const project = makeProject()
    expect(() => buildExportPlan(project)).toThrowError(ExportPlanError)
    try {
      buildExportPlan(project)
    } catch (err) {
      expect(err).toMatchObject({ code: 'EMPTY_TIMELINE', message: '时间线为空，没有可导出的内容' })
    }

    const vt = createVisualTrack(0, 'Main')
    project.visualTracks = [vt]
    project.visualClips = [
      createVisualClip({
        id: 'vc',
        trackId: vt.id,
        kind: 'video',
        name: 'v',
        mediaId: 'mv',
        startTime: 0,
        duration: 2,
      }),
    ]
    project.media = { mv: videoMedia }
    expect(() => buildExportPlan(project, { range: { startFrame: 0.5, endFrame: 10 } })).toThrowError(
      /整数帧/,
    )
    expectPlanCode(() => buildExportPlan(project, { range: { startFrame: -1, endFrame: 10 } }), 'INVALID_RANGE')
    expectPlanCode(() => buildExportPlan(project, { range: { startFrame: 20, endFrame: 20 } }), 'INVALID_RANGE')
    expectPlanCode(
      () => buildExportPlan(project, { range: { startFrame: 120, endFrame: 130 } }),
      'RANGE_OUT_OF_BOUNDS',
    )
    expectPlanCode(
      () => buildExportPlan(project, { range: { startFrame: 0, endFrame: 121 } }),
      'RANGE_OUT_OF_BOUNDS',
    )
    expectPlanCode(() => buildExportPlan(project, { fps: 0 }), 'INVALID_FPS')
    expectPlanCode(() => buildExportPlan(project, { fps: 1000 }), 'INVALID_FPS')
    expectPlanCode(
      () => buildExportPlan(project, { quality: { mode: 'crf', crf: 60 } }),
      'INVALID_QUALITY',
    )
    expectPlanCode(
      () => buildExportPlan(project, { quality: { mode: 'bitrate', bitrateKbps: 50 } }),
      'INVALID_QUALITY',
    )
    expectPlanCode(() => buildExportPlan(project, { audioBitrateKbps: 16 }), 'INVALID_AUDIO_BITRATE')
    expectPlanCode(
      () => buildExportPlan(project, { audioSampleRate: 4000 }),
      'INVALID_AUDIO_SAMPLE_RATE',
    )
  })

  it('builds FFmpeg frame-pipe args for CRF/bitrate/audio-none and validates paths', () => {
    const project = makeProject()
    const vt = createVisualTrack(0, 'Main')
    project.visualTracks = [vt]
    project.visualClips = [
      createVisualClip({
        id: 'vc',
        trackId: vt.id,
        kind: 'video',
        name: 'v',
        mediaId: 'mv',
        startTime: 0,
        duration: 2,
      }),
    ]
    project.media = { mv: videoMedia }
    const plan = buildExportPlan(project, {
      range: { startFrame: 0, endFrame: 60 },
      width: 640,
      height: 360,
      fps: 30,
    })
    const args = buildExportFfmpegArgs(plan, {
      outputPath: 'out.mp4',
      audioWavPath: 'audio.wav',
    })
    expect(args.slice(0, 24)).toEqual([
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '640x360', '-r', '30', '-i', 'pipe:0',
      '-i', 'audio.wav', '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'libx264', '-preset', 'medium',
    ])
    expect(args).toContain('-crf')
    expect(args[args.indexOf('-crf') + 1]).toBe('18')
    expect(args).not.toContain('-frames:v')
    expect(args).toContain('-c:a')
    expect(args[args.indexOf('-b:a') + 1]).toBe('192k')
    expect(args.slice(-3)).toEqual(['-movflags', '+faststart', 'out.mp4'])
    expect(args).not.toContain('-shortest')

    const bitratePlan = buildExportPlan(project, {
      quality: { mode: 'bitrate', bitrateKbps: 3000 },
      audioMode: 'none',
    })
    const noAudioArgs = buildExportFfmpegArgs(bitratePlan, { outputPath: 'silent.mp4' })
    expect(noAudioArgs).toContain('-b:v')
    expect(noAudioArgs[noAudioArgs.indexOf('-b:v') + 1]).toBe('3000k')
    expect(noAudioArgs).not.toContain('-crf')
    expect(noAudioArgs).toContain('-an')
    // 仅 rawvideo 输入（无音频输入）
    expect(noAudioArgs.filter((arg) => arg === '-i')).toHaveLength(1)

    expectPlanCode(
      () => buildExportFfmpegArgs(plan, { outputPath: '' }),
      'INVALID_OUTPUT',
    )
    expectPlanCode(
      () => buildExportFfmpegArgs(plan, { outputPath: 'out.mp4' }),
      'MISSING_AUDIO_WAV',
    )
  })

  it('maps time ranges to sequence frames with clamping', () => {
    expect(exportRangeFromSeconds(1.01, 3.01, 30, 200)).toEqual({ startFrame: 30, endFrame: 91 })
    expect(exportRangeFromSeconds(1.01, 3.01, 30, 60)).toEqual({ startFrame: 30, endFrame: 60 })
    expect(exportRangeFromSeconds(2, 2, 30, 200)).toEqual({ startFrame: 60, endFrame: 61 })
    expect(exportRangeFromSeconds(-1, 0.5, 30)).toEqual({ startFrame: 0, endFrame: 15 })
    expect(exportRangeDurationSec({ startFrame: 30, endFrame: 90 }, 30)).toBe(2)
    expect(exportRangeDurationSec({ startFrame: 90, endFrame: 30 }, 30)).toBe(0)
  })
})
