import { describe, expect, it } from 'vitest'
import { formatMediaProbeSummary, parseFfprobeJson } from '../mediaInfo'

describe('R2-0 media probe normalization', () => {
  it('normalizes video/audio stream metadata and rotation', () => {
    const probe = parseFfprobeJson({
      streams: [
        {
          codec_type: 'video',
          codec_name: 'h264',
          width: 1920,
          height: 1080,
          pix_fmt: 'yuv420p',
          r_frame_rate: '30000/1001',
          avg_frame_rate: '30000/1001',
          duration: '2.5',
          color_primaries: 'bt709',
          side_data_list: [{ rotation: -90 }],
        },
        {
          codec_type: 'audio',
          codec_name: 'aac',
          sample_rate: '48000',
          channels: 2,
          duration: '2.5',
        },
      ],
      format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '2.5', filename: 'C:\\videos\\a.mp4' },
    })
    expect(probe.kind).toBe('video')
    expect(probe.durationSec).toBe(2.5)
    expect(probe.sampleRate).toBe(48000)
    expect(probe.channels).toBe(2)
    expect(probe.video).toMatchObject({
      width: 1920,
      height: 1080,
      rotation: 270,
      frameRate: 30000 / 1001,
      hasAudio: true,
      videoCodec: 'h264',
      audioCodec: 'aac',
      bitDepth: 8,
      colorPrimaries: 'bt709',
    })
    expect(probe.video?.variableFrameRate).toBeUndefined()
    expect(formatMediaProbeSummary(probe)).toContain('1920x1080')
  })

  it('normalizes silent/variable frame rate video and image fixture', () => {
    const vfr = parseFfprobeJson({
      streams: [
        {
          codec_type: 'video',
          codec_name: 'hevc',
          width: 640,
          height: 360,
          r_frame_rate: '30/1',
          avg_frame_rate: '20/1',
          tags: { rotate: '90' },
        },
      ],
      format: { format_name: 'mov,mp4', duration: '3.2', filename: 'clip.mp4' },
    })
    expect(vfr.kind).toBe('video')
    expect(vfr.video).toMatchObject({
      width: 640,
      height: 360,
      rotation: 90,
      frameRate: 20,
      variableFrameRate: true,
      hasAudio: false,
      durationSec: 3.2,
    })
    expect(vfr.sampleRate).toBe(0)

    const image = parseFfprobeJson(
      {
        streams: [
          { codec_type: 'video', codec_name: 'png', width: 160, height: 90, pix_fmt: 'rgba' },
        ],
        format: { format_name: 'image2', filename: 'photo.png' },
      },
      { fileName: 'photo.png' },
    )
    expect(image.kind).toBe('image')
    expect(image.image).toEqual({ width: 160, height: 90, format: 'png', hasAlpha: true })
    expect(formatMediaProbeSummary(image)).toBe('160x90 png')

    const audio = parseFfprobeJson({
      streams: [
        {
          codec_type: 'audio',
          codec_name: 'pcm_s16le',
          sample_rate: '48000',
          channels: 2,
          bits_per_sample: 16,
          duration: '0.5',
        },
      ],
      format: { format_name: 'wav', duration: '0.5', filename: 'tone.wav' },
    })
    expect(audio).toMatchObject({ kind: 'audio', durationSec: 0.5, sampleRate: 48000, channels: 2, bitDepth: 16 })
  })

  it('rejects empty probe output with readable error', () => {
    expect(() => parseFfprobeJson({ streams: [], format: {} })).toThrow(/不包含可识别的视频或音频流/)
    expect(() => parseFfprobeJson({ streams: [{ codec_type: 'audio', sample_rate: '0', channels: 0 }] })).toThrow(
      /缺少采样率或声道/,
    )
  })
})
