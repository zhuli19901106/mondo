import { beforeEach, describe, expect, it } from 'vitest'
import { createProject } from '../../audio/Clip'
import { encodeWavFromBuffer } from '../../audio/wavEncoder'
import { useProjectStore } from '../../state/projectStore'
import { getSpeechAudioSources, slicePcmWav } from '../speechAudio'
import {
  normalizeTranscriptDocument,
  normalizeTranscriptDocuments,
} from '../transcriptModel'

function makeWav(seconds = 2, sampleRate = 8000, freq = 220): ArrayBuffer {
  const length = Math.round(seconds * sampleRate)
  const data = new Float32Array(length)
  for (let i = 0; i < length; i += 1) {
    data[i] = Math.sin((2 * Math.PI * freq * i) / sampleRate) * 0.25
  }
  return encodeWavFromBuffer(
    {
      numberOfChannels: 1,
      sampleRate,
      length,
      getChannelData: () => data,
    },
    { bitDepth: 16 },
  )
}

function readDurationSec(wav: ArrayBuffer): number {
  const view = new DataView(wav)
  return (view.getUint32(40, true) / 2) / 8000
}

function resetStore(): void {
  useProjectStore.setState({
    project: createProject(),
    past: [],
    future: [],
    isDirty: false,
    projectPath: null,
    currentClipId: null,
    selectedClipIds: [],
    currentTrackId: null,
    visualSelection: { clipIds: [], currentClipId: null, trackId: null },
    visualClipboard: null,
    visualMediaRuntime: {},
    _lastLabel: null,
    _lastCommitAt: 0,
  })
  useProjectStore.getState().commit('__test_sync__')
  useProjectStore.setState({
    past: [],
    future: [],
    isDirty: false,
    _lastLabel: null,
    _lastCommitAt: 0,
  })
}

beforeEach(() => {
  resetStore()
})

describe('R2-C speech workflow helpers', () => {
  it('slices PCM WAV by source range and normalizes transcripts', () => {
    const full = makeWav(2)
    expect(readDurationSec(full)).toBeCloseTo(2, 5)
    const sliced = slicePcmWav(full, 0.5, 0.75)
    expect(sliced.byteLength).toBe(44 + Math.round(0.75 * 8000) * 2)
    expect(readDurationSec(sliced)).toBeCloseTo(0.75, 3)
    // 尾部超出范围时自动钳制
    const tail = slicePcmWav(full, 1.5, 5)
    expect(readDurationSec(tail)).toBeCloseTo(0.5, 3)
    // 非 WAV 数据返回副本
    const bogus = new Uint8Array([1, 2, 3, 4]).buffer
    const copied = slicePcmWav(bogus, 0.1, 1)
    expect(copied).not.toBe(bogus)
    expect(new Uint8Array(copied)).toEqual(new Uint8Array([1, 2, 3, 4]))

    const doc = normalizeTranscriptDocument({
      id: 'tr_demo',
      mediaId: 'm_demo',
      provider: '本地模拟',
      language: 'zh-CN',
      startOffsetSec: 1.25,
      segments: [
        { startSec: 2, endSec: 3, text: ' 第二条 ', confidence: 0.5 },
        { startSec: 0, endSec: 1.2, text: '第一条\n换行', speaker: 'A' },
        { startSec: 1, endSec: 0.5, text: '' },
      ],
    })
    expect(doc).toMatchObject({
      id: 'tr_demo',
      mediaId: 'm_demo',
      provider: '本地模拟',
      startOffsetSec: 1.25,
    })
    expect(doc?.segments.map((segment) => segment.text)).toEqual(['第一条\n换行', '第二条'])
    expect(doc?.segments[1]?.confidence).toBe(0.5)
    expect(normalizeTranscriptDocuments([doc, { ...doc }, null])).toHaveLength(1)
  })

  it('lists speech sources for video/audio clips and accepts transcript into subtitle track in one undo step', () => {
    const store = useProjectStore.getState()
    const project = createProject()
    project.media = {
      m_video: {
        id: 'm_video',
        name: 'talk.mp4',
        file: 'media/m_video.mp4',
        kind: 'video',
        duration: 3,
        sampleRate: 48000,
        channels: 2,
        video: { width: 640, height: 360, hasAudio: true, durationSec: 3 },
      },
      m_audio: {
        id: 'm_audio',
        name: 'voice.wav',
        file: 'media/m_audio.wav',
        kind: 'audio',
        duration: 2,
        sampleRate: 48000,
        channels: 1,
      },
    }
    project.visualTracks = [
      { id: 'vt1', kind: 'video', name: '视频轨', hidden: false, locked: false },
    ]
    project.visualClips = [
      {
        id: 'vc1',
        trackId: 'vt1',
        kind: 'video',
        name: 'talk.mp4',
        mediaId: 'm_video',
        startTime: 1,
        duration: 2,
        sourceIn: 0.5,
        transform: {
          x: 0,
          y: 0,
          scale: 1,
          rotation: 0,
          anchorX: 0.5,
          anchorY: 0.5,
          opacity: 1,
          flipX: false,
          flipY: false,
          fit: 'contain',
          crop: { left: 0, top: 0, right: 0, bottom: 0 },
        },
      },
    ]
    project.tracks = [
      {
        id: 'at1',
        kind: 'audio',
        name: '音频',
        color: '#5db95d',
        gain: 1,
        pan: 0,
        muted: false,
        solo: false,
      },
    ]
    project.clips = [
      {
        kind: 'audio',
        id: 'ac1',
        trackId: 'at1',
        name: 'voice.wav',
        filePath: 'm_audio',
        startTime: 0,
        duration: 2,
        gain: 1,
        offset: 0,
      },
    ]
    useProjectStore.setState({ project, past: [], future: [], isDirty: false })
    store.commit('__test_sync__')
    useProjectStore.setState({ past: [], future: [], isDirty: false })

    const sources = getSpeechAudioSources(project)
    expect(sources.map((item) => item.key)).toEqual(['video:vc1', 'audio:ac1'])
    expect(sources[0]).toMatchObject({ kind: 'video', startOffsetSec: 1, durationSec: 2 })

    const beforeUndoDepth = useProjectStore.getState().past.length
    const accepted = useProjectStore.getState().acceptSpeechTranscript({
      cues: [
        { startSec: 0.2, endSec: 0.9, text: '你好' },
        { startSec: 1, endSec: 1.5, text: '世界' },
      ],
      startOffsetSec: 1.25,
      trackName: '字幕 · 识别',
      transcript: {
        mediaId: 'm_video',
        sourceClipId: 'vc1',
        sourceName: 'talk.mp4',
        language: 'zh-CN',
        provider: '本地模拟',
        model: 'mock-asr',
        segments: [
          { id: 's1', startSec: 0.2, endSec: 0.9, text: '你好' },
          { id: 's2', startSec: 1, endSec: 1.5, text: '世界' },
        ],
      },
    })
    expect(accepted.ok).toBe(true)
    const after = useProjectStore.getState()
    expect(after.past.length).toBe(beforeUndoDepth + 1)
    expect(after.project.visualTracks.some((track) => track.kind === 'subtitle')).toBe(true)
    expect(after.project.visualClips.filter((clip) => clip.kind === 'text')).toHaveLength(2)
    expect(after.project.visualClips.find((clip) => clip.kind === 'text')).toMatchObject({
      startTime: 1.45,
      duration: 0.7,
      text: { content: '你好' },
    })
    expect(after.project.transcripts).toHaveLength(1)
    expect(after.project.transcripts?.[0]).toMatchObject({
      mediaId: 'm_video',
      provider: '本地模拟',
      startOffsetSec: 1.25,
    })
    useProjectStore.getState().undo()
    const undone = useProjectStore.getState().project
    expect(undone.visualTracks.some((track) => track.kind === 'subtitle')).toBe(false)
    expect(undone.transcripts ?? []).toHaveLength(0)
    expect(useProjectStore.getState().redo()).toBeTruthy()
    expect(useProjectStore.getState().project.transcripts).toHaveLength(1)
    expect(
      useProjectStore.getState().project.visualClips.filter((clip) => clip.kind === 'text'),
    ).toHaveLength(2)
  })
})
