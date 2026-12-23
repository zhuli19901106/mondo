import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject, type SourceMedia } from '../../audio/Clip'

const audioEngineMock = vi.hoisted(() => {
  const buffers = new Map<string, { buffer: AudioBuffer; name: string }>()
  const fakeBuffer = {
    duration: 2,
    sampleRate: 48000,
    numberOfChannels: 2,
    length: 96000,
    getChannelData: () => new Float32Array(0),
  } as unknown as AudioBuffer
  const engine = {
    ensureContext: vi.fn(() => ({
      decodeAudioData: vi.fn(async () => fakeBuffer),
    })),
    setBuffer: vi.fn((key: string, buffer: AudioBuffer, name: string) => {
      buffers.set(key, { buffer, name })
    }),
    getBuffer: vi.fn((key: string) => buffers.get(key)?.buffer),
    hasBuffer: vi.fn((key: string) => buffers.has(key)),
    removeBuffer: vi.fn((key: string) => buffers.delete(key)),
    clearBuffers: vi.fn(() => buffers.clear()),
    setMetronomeConfig: vi.fn(),
    setReverbBusEnabled: vi.fn(),
    setReverbBusLevel: vi.fn(),
    setMasterGain: vi.fn(),
    resetTracks: vi.fn(),
    applyLiveTrackChanges: vi.fn(),
    rebuildAllEffects: vi.fn(),
    clearInstruments: vi.fn(),
    setTrackSend: vi.fn(),
    getInstrumentBytes: vi.fn(() => null),
  }
  return { buffers, fakeBuffer, engine }
})

vi.mock('../../audio/AudioEngine', () => ({
  getAudioEngine: () => audioEngineMock.engine,
}))

import { useProjectStore } from '../projectStore'
import {
  addVisualClip,
  addVisualTrack,
  setVisualClipAudioDucking,
  setVisualClipSpeed,
  splitVisualClip,
  trimVisualClipEnd,
  trimVisualClipStart,
} from '../../video/timelineOps'

const originalWindow = globalThis.window

const extracted = {
  path: '/tmp/cache/audio-extract/m_clip/hash.wav',
  token: 'token-wav',
  url: 'mondo-media://media/token-wav',
  bytes: 123456,
  durationSec: 2,
  sampleRate: 48000,
  channels: 2,
  bitDepth: 16,
  cached: false,
}

const adoptedMedia: SourceMedia = {
  id: 'm_clip_audio_12345678',
  name: 'clip_audio_12345678.wav',
  file: 'media/m_clip_audio_12345678.wav',
  kind: 'audio',
  duration: 2,
  sampleRate: 48000,
  channels: 2,
  bitDepth: 16,
  checksum: '0123456789abcdef',
  checksumAlgo: 'fnv1a32x2',
  storage: 'managed',
  origin: { kind: 'extracted', provider: 'ffmpeg', createdAt: 11 },
}

const adopted = {
  media: adoptedMedia,
  runtimePath: '/tmp/media/m_clip_audio_12345678.wav',
  token: 'token-audio',
  url: 'mondo-media://media/token-audio',
  reused: false,
}

function videoMedia(hasAudio = true): SourceMedia {
  return {
    id: 'm_clip',
    name: 'clip.mp4',
    file: 'media/m_clip.mp4',
    kind: 'video',
    duration: 5,
    sampleRate: 48000,
    channels: 2,
    checksum: 'a'.repeat(64),
    checksumAlgo: 'sha256',
    storage: 'managed',
    video: { width: 640, height: 360, hasAudio, durationSec: 5 },
  }
}

let world: {
  extractEmbeddedAudio: ReturnType<typeof vi.fn>
  adoptExtractedAudio: ReturnType<typeof vi.fn>
  readFile: ReturnType<typeof vi.fn>
}

function resetStore(hasAudio = true) {
  audioEngineMock.buffers.clear()
  audioEngineMock.engine.setBuffer.mockClear()
  audioEngineMock.engine.getBuffer.mockClear()
  world = {
    extractEmbeddedAudio: vi.fn(async () => extracted),
    adoptExtractedAudio: vi.fn(async () => adopted),
    readFile: vi.fn(async () => new Uint8Array(64).buffer),
  }
  ;(globalThis as unknown as { window: unknown }).window = { mondo: world }
  const base = createProject()
  const video = videoMedia(hasAudio)
  const fresh = {
    ...base,
    media: { m_clip: video },
  }
  useProjectStore.setState({
    project: fresh,
    past: [],
    future: [],
    isDirty: false,
    projectPath: null,
    selectedClipIds: [],
    currentClipId: null,
    currentTrackId: null,
    visualSelection: { clipIds: [], currentClipId: null, trackId: null },
    visualClipboard: null,
    visualMediaRuntime: {
      m_clip: { runtimePath: '/tmp/staging/m_clip.mp4', url: 'mondo-media://media/video-token' },
    },
    _lastLabel: null,
    _lastCommitAt: 0,
  })
  useProjectStore.getState().commit('__test_sync__')
  useProjectStore.setState({ past: [], future: [], isDirty: false, _lastLabel: null, _lastCommitAt: 0 })

  const trackResult = useProjectStore.getState().runVisualTimelineOp((timeline) =>
    addVisualTrack(timeline, { name: 'Main' }),
  )
  const trackId = trackResult.createdTrackId!
  const clipResult = useProjectStore.getState().runVisualTimelineOp(
    (timeline) =>
      addVisualClip(
        timeline,
        {
          trackId,
          mediaId: 'm_clip',
          kind: 'video',
          name: 'clip.mp4',
          startFrame: 30,
          durationFrames: 60,
          sourceInFrame: 15,
          audio: { muted: false, gain: 0.8, fadeIn: 0.1, fadeOut: 0.2 },
        },
        undefined,
      ),
    { selectCreated: true },
  )
  return { clipId: clipResult.createdClipIds![0]!, trackId }
}

afterAll(() => {
  ;(globalThis as unknown as { window: unknown }).window = originalWindow
})

describe('R2-A visual clip → audio clip extraction bridge (B1-6 store)', () => {
  beforeEach(() => resetStore())

  it('extracts embedded audio into a real AudioClip/track/media in one undoable transaction (split-independent)', async () => {
    const { clipId } = resetStore()
    const before = useProjectStore.getState()
    const pastBefore = before.past.length
    const video = before.project.media!.m_clip!

    const stages: string[] = []
    const result = await useProjectStore
      .getState()
      .extractAudioFromVisualClip(clipId, {
        jobId: 'extract-job-1',
        onStage: (stage) => stages.push(stage),
      })
    expect(stages).toEqual(['extracting', 'decoding', 'adopting', 'committing'])
    expect(result).toMatchObject({
      ok: true,
      audioClipId: expect.stringMatching(/^clip_/),
      trackId: expect.stringMatching(/^track_/),
      mediaId: adoptedMedia.id,
      reusedMedia: false,
      mutedOriginal: true,
    })
    expect(world.extractEmbeddedAudio).toHaveBeenCalledWith(video, '/tmp/staging/m_clip.mp4', {
      jobId: 'extract-job-1',
    })
    expect(world.adoptExtractedAudio).toHaveBeenCalledWith(video, extracted, {
      jobId: 'extract-job-1',
    })
    expect(world.readFile).toHaveBeenCalledWith(extracted.path)

    const state = useProjectStore.getState()
    expect(state.past.length).toBe(pastBefore + 1)
    expect(state.project.tracks).toHaveLength(1)
    const audioTrack = state.project.tracks[0]!
    expect(audioTrack).toMatchObject({ id: result.trackId, kind: 'audio', name: 'clip.mp4 音频' })
    const audioClip = state.project.clips.find((clip) => clip.id === result.audioClipId)!
    if (audioClip.kind !== 'audio') throw new Error('expected extracted audio clip')
    expect(audioClip).toMatchObject({
      kind: 'audio',
      trackId: result.trackId,
      name: 'clip_audio_12345678.wav',
      filePath: adoptedMedia.id,
      buffer: audioEngineMock.fakeBuffer,
      gain: 0.8,
      fadeIn: 0.1,
      fadeOut: 0.2,
    })
    expect(audioClip.startTime).toBeCloseTo(1, 6)
    expect(audioClip.duration).toBeCloseTo(2, 6)
    expect(audioClip.offset).toBeCloseTo(0.5, 6)
    expect(state.project.media?.[adoptedMedia.id]).toEqual(adoptedMedia)

    const visualClip = state.project.visualClips.find((clip) => clip.id === clipId)!
    expect(visualClip.linkedAudioClipId).toBe(result.audioClipId)
    expect(visualClip.audio).toMatchObject({ muted: true, gain: 0.8, fadeIn: 0.1, fadeOut: 0.2 })
    expect(audioEngineMock.engine.setBuffer).toHaveBeenCalledWith(
      adoptedMedia.id,
      audioEngineMock.fakeBuffer,
      adoptedMedia.name,
    )
    // 音频选择域切到新片段；视觉选择保持
    expect(state.selectedClipIds).toEqual([result.audioClipId])
    expect(state.currentClipId).toBe(result.audioClipId)
    expect(state.currentTrackId).toBe(result.trackId)
    expect(state.visualSelection.clipIds).toEqual([clipId])

    // 单步撤销：音频轨/片段/媒体/链接与原视频静音全部回退；重做恢复（缓冲从 engine 重新附着）
    useProjectStore.getState().undo()
    const undone = useProjectStore.getState()
    expect(undone.project.tracks).toHaveLength(0)
    expect(undone.project.clips).toHaveLength(0)
    expect(undone.project.media?.[adoptedMedia.id]).toBeUndefined()
    const undoneVisual = undone.project.visualClips.find((clip) => clip.id === clipId)!
    expect(undoneVisual.linkedAudioClipId).toBeUndefined()
    expect(undoneVisual.audio?.muted).toBe(false)

    useProjectStore.getState().redo()
    const redone = useProjectStore.getState()
    expect(redone.project.tracks).toHaveLength(1)
    const redoneClip = redone.project.clips.find((clip) => clip.id === result.audioClipId)!
    expect(redoneClip.kind === 'audio' ? redoneClip.buffer : undefined).toBe(audioEngineMock.fakeBuffer)
    expect(redone.project.visualClips.find((clip) => clip.id === clipId)?.audio?.muted).toBe(true)
  })

  it('supports linked-copy into an existing audio track without muting the original video audio', async () => {
    const { clipId } = resetStore()
    const existingTrack = useProjectStore.getState().addTrack('audio', 'Existing Audio')
    const beforeTracks = useProjectStore.getState().project.tracks.length
    const result = await useProjectStore.getState().extractAudioFromVisualClip(clipId, {
      linkedCopy: true,
      targetTrackId: existingTrack.id,
    })
    expect(result.ok).toBe(true)
    expect(result.mutedOriginal).toBe(false)
    const state = useProjectStore.getState()
    expect(state.project.tracks).toHaveLength(beforeTracks)
    const clip = state.project.clips.find((item) => item.id === result.audioClipId)!
    expect(clip.kind === 'audio' ? clip.trackId : '').toBe(existingTrack.id)
    const visualClip = state.project.visualClips.find((item) => item.id === clipId)!
    expect(visualClip.audio?.muted).toBe(false)
    expect(visualClip.linkedAudioClipId).toBe(result.audioClipId)
  })

  it('returns readable errors without changing the project or undo history', async () => {
    const { clipId, trackId } = resetStore()
    const state = useProjectStore.getState()
    const pastBefore = state.past.length

    // 不存在的片段
    expect(await state.extractAudioFromVisualClip('missing')).toMatchObject({
      ok: false,
      error: '未找到视频片段',
    })

    // 图片片段
    const imageClipId = state.runVisualTimelineOp(
      (timeline) =>
        addVisualClip(
          timeline,
          {
            trackId,
            mediaId: 'm_img',
            kind: 'image',
            startFrame: 100,
            durationFrames: 10,
          },
          {
            m_clip: { kind: 'video', duration: 5, name: 'clip.mp4' },
            m_img: { kind: 'image', duration: 0, name: 'pic.png' },
          },
        ),
      { selectCreated: true },
    ).createdClipIds![0]!
    expect(
      await useProjectStore.getState().extractAudioFromVisualClip(imageClipId),
    ).toMatchObject({ ok: false, error: '只有视频片段可以提取音频' })

    // 目标轨不存在（提前拒绝，不调用主进程）
    expect(
      await useProjectStore.getState().extractAudioFromVisualClip(clipId, {
        targetTrackId: 'missing-track',
      }),
    ).toMatchObject({ ok: false, error: '目标音频轨不存在' })
    expect(world.extractEmbeddedAudio).not.toHaveBeenCalled()

    // 运行时路径缺失
    useProjectStore.getState().setVisualMediaRuntime('m_clip', null)
    expect(
      await useProjectStore.getState().extractAudioFromVisualClip(clipId),
    ).toMatchObject({ ok: false, error: '媒体运行时路径不可用，请重新导入或加载工程' })
    useProjectStore.setState((s) => ({
      visualMediaRuntime: {
        ...s.visualMediaRuntime,
        m_clip: { runtimePath: '/tmp/staging/m_clip.mp4', url: 'mondo-media://media/v' },
      },
    }))

    // 主进程错误可读且工程不变
    world.extractEmbeddedAudio.mockRejectedValueOnce(new Error('未提取到可用音频轨'))
    const failed = await useProjectStore.getState().extractAudioFromVisualClip(clipId)
    expect(failed).toEqual({ ok: false, error: '未提取到可用音频轨' })
    expect(useProjectStore.getState().project.tracks).toHaveLength(0)
    expect(useProjectStore.getState().project.clips).toHaveLength(0)
    expect(useProjectStore.getState().past.length).toBe(pastBefore + 1) // 仅图片片段操作产生 1 步

    // 已链接的片段拒绝重复提取
    const ok = await useProjectStore.getState().extractAudioFromVisualClip(clipId)
    expect(ok.ok).toBe(true)
    const calls = world.extractEmbeddedAudio.mock.calls.length
    expect(await useProjectStore.getState().extractAudioFromVisualClip(clipId)).toMatchObject({
      ok: false,
      error: '该视频片段已提取音频，可在音频工作区编辑',
    })
    expect(world.extractEmbeddedAudio.mock.calls.length).toBe(calls)
  })

  it('rejects silent videos before calling the media service', async () => {
    const { clipId } = resetStore(false)
    expect(
      await useProjectStore.getState().extractAudioFromVisualClip(clipId),
    ).toMatchObject({ ok: false, error: '该视频没有内嵌音频' })
    expect(world.extractEmbeddedAudio).not.toHaveBeenCalled()
  })

  it('rejects locked visual clips/tracks before calling the media service', async () => {
    const { clipId, trackId } = resetStore()
    useProjectStore.setState((state) => ({
      project: {
        ...state.project,
        visualTracks: state.project.visualTracks.map((track) =>
          track.id === trackId ? { ...track, locked: true } : track,
        ),
      },
    }))
    expect(
      await useProjectStore.getState().extractAudioFromVisualClip(clipId),
    ).toMatchObject({ ok: false, error: '片段或所在轨道已锁定' })
    expect(world.extractEmbeddedAudio).not.toHaveBeenCalled()
  })

  it('supports cancellation signals during extraction without committing partial project state', async () => {
    const { clipId } = resetStore()
    const before = useProjectStore.getState()
    const pastBefore = before.past.length
    const controller = new AbortController()
    const stages: string[] = []
    world.extractEmbeddedAudio.mockImplementationOnce(async () => {
      controller.abort()
      throw new Error('操作已取消')
    })
    const result = await useProjectStore.getState().extractAudioFromVisualClip(clipId, {
      jobId: 'cancel-job',
      signal: controller.signal,
      onStage: (stage) => stages.push(stage),
    })
    expect(result).toEqual({ ok: false, error: '提取已取消' })
    expect(stages).toEqual(['extracting'])
    const after = useProjectStore.getState()
    expect(after.past.length).toBe(pastBefore)
    expect(after.project.tracks).toHaveLength(0)
    expect(after.project.clips).toHaveLength(0)
    expect(after.project.media?.[adoptedMedia.id]).toBeUndefined()
    expect(after.project.visualClips.find((clip) => clip.id === clipId)?.audio?.muted).toBe(false)
    expect(world.adoptExtractedAudio).not.toHaveBeenCalled()
  })

  it('stops after cancellation during decode/adopt and never runs the commit transaction', async () => {
    const { clipId } = resetStore()
    const controller = new AbortController()
    const stages: string[] = []
    world.readFile.mockImplementationOnce(async () => {
      controller.abort()
      return new Uint8Array(64).buffer
    })
    const result = await useProjectStore.getState().extractAudioFromVisualClip(clipId, {
      jobId: 'cancel-decode-job',
      signal: controller.signal,
      onStage: (stage) => stages.push(stage),
    })
    expect(result).toEqual({ ok: false, error: '提取已取消' })
    expect(stages).toEqual(['extracting', 'decoding'])
    expect(world.adoptExtractedAudio).not.toHaveBeenCalled()
    expect(useProjectStore.getState().project.clips).toHaveLength(0)
    expect(useProjectStore.getState().project.media?.[adoptedMedia.id]).toBeUndefined()
  })

  it('maps speed/reverse/freeze into extracted audio and supports audio-only mode', async () => {
    const { clipId } = resetStore()
    const speedResult = useProjectStore.getState().runVisualTimelineOp((timeline) =>
      setVisualClipSpeed(timeline, clipId, { speed: 2, reverse: true }),
    )
    expect(speedResult.changed).toBe(true)
    const mapped = await useProjectStore.getState().extractAudioFromVisualClip(clipId)
    expect(mapped.ok).toBe(true)
    const mappedClip = useProjectStore
      .getState()
      .project.clips.find((clip) => clip.id === mapped.audioClipId) as {
      kind: string
      playbackRate?: number
      reverse?: boolean
      offset: number
      duration: number
    }
    expect(mappedClip.kind).toBe('audio')
    expect(mappedClip.playbackRate).toBe(2)
    expect(mappedClip.reverse).toBe(true)
    expect(mappedClip.offset).toBeCloseTo(0.5, 6)
    expect(mappedClip.duration).toBeCloseTo(1, 6)

    const frozen = resetStore()
    useProjectStore.getState().runVisualTimelineOp((timeline) =>
      setVisualClipSpeed(timeline, frozen.clipId, { freezeFrame: true }),
    )
    const frozenResult = await useProjectStore
      .getState()
      .extractAudioFromVisualClip(frozen.clipId)
    expect(frozenResult.ok).toBe(true)
    expect(frozenResult.warning).toContain('定格')
    const frozenClip = useProjectStore
      .getState()
      .project.clips.find((clip) => clip.id === frozenResult.audioClipId) as {
      gain: number
      playbackRate?: number
    }
    expect(frozenClip.gain).toBe(0)
    expect(frozenClip.playbackRate).toBeUndefined()

    const audioOnly = resetStore()
    const onlyResult = await useProjectStore
      .getState()
      .extractAudioFromVisualClip(audioOnly.clipId, { mode: 'audio-only' })
    expect(onlyResult.ok).toBe(true)
    expect(onlyResult.mutedOriginal).toBe(true)
    const onlyVisual = useProjectStore
      .getState()
      .project.visualClips.find((clip) => clip.id === audioOnly.clipId)!
    expect(onlyVisual.audio?.muted).toBe(true)
    expect(onlyVisual.linkedAudioClipId).toBeUndefined()
  })

  it('splits and trims linked audio in the same undoable visual transaction', async () => {
    const { clipId } = resetStore()
    const extracted = await useProjectStore.getState().extractAudioFromVisualClip(clipId)
    expect(extracted.ok).toBe(true)
    const splitResult = useProjectStore.getState().runVisualTimelineOp((timeline) =>
      splitVisualClip(timeline, clipId, 60),
    )
    expect(splitResult.changed).toBe(true)
    expect(splitResult.linkedAudioSynced).toBe(true)
    const afterSplit = useProjectStore.getState().project
    const audioClips = afterSplit.clips.filter(
      (clip): clip is Extract<typeof clip, { kind: 'audio' }> => clip.kind === 'audio',
    )
    expect(audioClips).toHaveLength(2)
    const leftAudio = audioClips.find((clip) => clip.id === extracted.audioClipId)!
    const rightAudio = audioClips.find((clip) => clip.id !== extracted.audioClipId)!
    expect(leftAudio.startTime).toBeCloseTo(1, 6)
    expect(leftAudio.duration).toBeCloseTo(1, 6)
    expect(leftAudio.offset).toBeCloseTo(0.5, 6)
    expect(rightAudio.startTime).toBeCloseTo(2, 6)
    expect(rightAudio.duration).toBeCloseTo(1, 6)
    expect(rightAudio.offset).toBeCloseTo(1.5, 6)
    const rightVisual = afterSplit.visualClips.find(
      (clip) => clip.id !== clipId && clip.mediaId === 'm_clip',
    )!
    expect(rightVisual.linkedAudioClipId).toBe(rightAudio.id)

    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.clips).toHaveLength(1)
    expect(useProjectStore.getState().project.visualClips).toHaveLength(1)

    const trimEnd = useProjectStore.getState().runVisualTimelineOp((timeline) =>
      trimVisualClipEnd(timeline, clipId, 75),
    )
    expect(trimEnd.changed).toBe(true)
    expect(trimEnd.linkedAudioSynced).toBe(true)
    let linked = useProjectStore
      .getState()
      .project.clips.find((clip) => clip.id === extracted.audioClipId) as {
      startTime: number
      duration: number
      offset: number
    }
    expect(linked.duration).toBeCloseTo(1.5, 6)
    const trimStart = useProjectStore.getState().runVisualTimelineOp((timeline) =>
      trimVisualClipStart(timeline, clipId, 45),
    )
    expect(trimStart.changed).toBe(true)
    linked = useProjectStore
      .getState()
      .project.clips.find((clip) => clip.id === extracted.audioClipId) as {
      startTime: number
      duration: number
      offset: number
    }
    expect(linked.startTime).toBeCloseTo(1.5, 6)
    expect(linked.duration).toBeCloseTo(1, 6)
    expect(linked.offset).toBeCloseTo(1, 6)
  })

  it('auto-applies and manually applies ducking automation with undo, plus beat markers', async () => {
    const { clipId } = resetStore()
    useProjectStore.setState((state) => ({
      project: {
        ...state.project,
        clips: [
          ...state.project.clips,
          {
            kind: 'midi' as const,
            id: 'midi_voice',
            trackId: 'ignored_midi_track',
            name: 'Voice',
            startTime: 1.5,
            duration: 0.5,
            notes: [
              { id: 'n1', pitch: 60, velocity: 100, startSec: 0, durationSec: 0.5 },
            ],
          },
        ],
      },
    }))
    useProjectStore.getState().runVisualTimelineOp((timeline) =>
      setVisualClipAudioDucking(timeline, clipId, {
        enabled: true,
        amountDb: -18,
        attackSec: 0.05,
        releaseSec: 0.1,
      }),
    )
    const extracted = await useProjectStore.getState().extractAudioFromVisualClip(clipId)
    expect(extracted.ok).toBe(true)
    const state = useProjectStore.getState()
    const track = state.project.tracks.find((item) => item.id === extracted.trackId)!
    const volume = track.automation?.find((lane) => lane.parameter === 'volume')
    expect(volume).toBeDefined()
    expect(volume!.points.some((point) => point.value < 0.2)).toBe(true)

    // 撤销提取；重新以无 ducking 提取后再手动应用
    useProjectStore.getState().undo()
    const second = resetStore()
    useProjectStore.setState((current) => ({
      project: {
        ...current.project,
        clips: [
          ...current.project.clips,
          {
            kind: 'midi' as const,
            id: 'midi_voice',
            trackId: 'ignored_midi_track',
            name: 'Voice',
            startTime: 1.5,
            duration: 0.5,
            notes: [
              { id: 'n1', pitch: 60, velocity: 100, startSec: 0, durationSec: 0.5 },
            ],
          },
        ],
      },
    }))
    const extracted2 = await useProjectStore
      .getState()
      .extractAudioFromVisualClip(second.clipId)
    expect(extracted2.ok).toBe(true)
    const applied = useProjectStore
      .getState()
      .applyDuckingToAudioClip(extracted2.audioClipId!, {
        amountDb: -12,
        attackSec: 0.05,
        releaseSec: 0.1,
      })
    expect(applied.ok).toBe(true)
    expect(applied.points).toBeGreaterThan(0)
    const appliedTrack = useProjectStore
      .getState()
      .project.tracks.find((item) => item.id === extracted2.trackId)!
    expect(
      appliedTrack.automation
        ?.find((lane) => lane.parameter === 'volume')
        ?.points.some((point) => point.value < 0.3),
    ).toBe(true)
    useProjectStore.getState().undo()
    const undoneTrack = useProjectStore
      .getState()
      .project.tracks.find((item) => item.id === extracted2.trackId)!
    expect(undoneTrack.automation).toBeUndefined()

    expect(useProjectStore.getState().addBeatMarker(1.25)).toBe(true)
    expect(useProjectStore.getState().addBeatMarker(1.25)).toBe(false)
    expect(useProjectStore.getState().project.beatMarkers).toEqual([1.25])
    expect(useProjectStore.getState().removeBeatMarker(1.25)).toBe(true)
    expect(useProjectStore.getState().project.beatMarkers).toBeUndefined()
    expect(useProjectStore.getState().clearBeatMarkers()).toBe(false)
    const batch = useProjectStore.getState().addBeatMarkers([1.5, 0.5, 1.5])
    expect(batch).toEqual({ added: 2, total: 2 })
    expect(useProjectStore.getState().project.beatMarkers).toEqual([0.5, 1.5])
    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.beatMarkers).toBeUndefined()
  })
})
