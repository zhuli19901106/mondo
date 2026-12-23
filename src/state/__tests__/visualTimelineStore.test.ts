import { beforeEach, describe, expect, it } from 'vitest'
import { createProject } from '../../audio/Clip'
import type { SourceMedia } from '../../video/model'
import { clipFrameSpan } from '../../video/timebase'
import {
  addVisualClip,
  addVisualTrack,
  deleteVisualClips,
  setVisualClipTransform,
} from '../../video/timelineOps'
import { useProjectStore } from '../projectStore'

function visualMedia(): Record<string, SourceMedia> {
  return {
    m_video: {
      id: 'm_video',
      name: 'clip.mp4',
      file: 'media/m_video.mp4',
      kind: 'video',
      duration: 5,
      sampleRate: 48000,
      channels: 2,
      checksum: 'a'.repeat(64),
      checksumAlgo: 'sha256',
      storage: 'managed',
      video: { width: 640, height: 360, hasAudio: true, durationSec: 5 },
    },
    m_image: {
      id: 'm_image',
      name: 'pic.png',
      file: 'media/m_image.png',
      kind: 'image',
      duration: 0,
      sampleRate: 0,
      channels: 0,
      checksum: 'b'.repeat(64),
      checksumAlgo: 'sha256',
      storage: 'managed',
      image: { width: 160, height: 90, format: 'png' },
    },
  }
}

function resetStore(): void {
  const fresh = { ...createProject(), media: visualMedia() }
  useProjectStore.setState({
    project: fresh,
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
  // 同步 store 闭包内的 lastCommittedProject，再清空测试起点的历史
  useProjectStore.getState().commit('__test_sync__')
  useProjectStore.setState({
    past: [],
    future: [],
    isDirty: false,
    _lastLabel: null,
    _lastCommitAt: 0,
  })
}

function addTrackAndClip() {
  const store = useProjectStore.getState()
  const trackResult = store.runVisualTimelineOp((timeline) =>
    addVisualTrack(timeline, { name: 'Main' }),
  )
  expect(trackResult.changed).toBe(true)
  const trackId = trackResult.createdTrackId!
  const clipResult = useProjectStore.getState().runVisualTimelineOp(
    (timeline) =>
      addVisualClip(
        timeline,
        {
          trackId,
          mediaId: 'm_video',
          kind: 'video',
          name: 'clip.mp4',
          startFrame: 0,
          durationFrames: 30,
        },
        undefined,
      ),
    { selectCreated: true },
  )
  expect(clipResult.changed).toBe(true)
  return { trackId, clipId: clipResult.createdClipIds![0]! }
}

describe('R2-A visual timeline store integration (schema v12)', () => {
  beforeEach(resetStore)

  it('runs visual timeline ops as undoable project commits with independent selection', () => {
    const { trackId, clipId } = addTrackAndClip()
    const state = useProjectStore.getState()
    expect(state.project.visualTracks.map((track) => track.id)).toEqual([trackId])
    expect(state.project.visualClips.map((clip) => clip.id)).toEqual([clipId])
    expect(state.isDirty).toBe(true)
    expect(state.past.length).toBe(2)
    expect(state.visualSelection).toEqual({
      clipIds: [clipId],
      currentClipId: clipId,
      trackId,
    })
    // 旧音频/MIDI 选择域未被改动
    expect(state.selectedClipIds).toEqual([])
    expect(state.currentClipId).toBeNull()

    // 失败操作不提交、不改变工程
    const before = state.project
    const pastBefore = state.past.length
    const failed = state.runVisualTimelineOp((timeline) =>
      addVisualClip(
        timeline,
        {
          trackId,
          mediaId: 'm_video',
          kind: 'video',
          startFrame: 10,
          durationFrames: 10,
        },
        undefined,
      ),
    )
    expect(failed.changed).toBe(false)
    expect(failed.warning).toBe('目标位置与同轨片段重叠')
    expect(useProjectStore.getState().project).toBe(before)
    expect(useProjectStore.getState().past.length).toBe(pastBefore)

    // 添加图片片段（selectCreated 选中新片段）
    const imageResult = useProjectStore.getState().runVisualTimelineOp(
      (timeline) =>
        addVisualClip(
          timeline,
          {
            trackId,
            mediaId: 'm_image',
            kind: 'image',
            startFrame: 40,
            durationFrames: 15,
          },
          undefined,
        ),
      { selectCreated: true },
    )
    expect(imageResult.changed).toBe(true)
    const imageId = imageResult.createdClipIds![0]!
    expect(useProjectStore.getState().visualSelection.clipIds).toEqual([imageId])
    expect(useProjectStore.getState().project.visualClips).toHaveLength(2)
    expect(clipFrameSpan(useProjectStore.getState().project.visualClips[1]!, 30)).toMatchObject({
      startFrame: 40,
      durationFrames: 15,
    })

    // undo 移除图片片段且清理失效选择；redo 恢复片段
    useProjectStore.getState().undo()
    const afterUndo = useProjectStore.getState()
    expect(afterUndo.project.visualClips.map((clip) => clip.id)).toEqual([clipId])
    expect(afterUndo.visualSelection.clipIds).toEqual([])
    expect(afterUndo.visualSelection.currentClipId).toBeNull()
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.visualClips).toHaveLength(2)
  })

  it('coalesces transform drags only when an explicit coalesce key is provided', () => {
    const { clipId } = addTrackAndClip()
    const basePast = useProjectStore.getState().past.length

    useProjectStore.getState().runVisualTimelineOp(
      (timeline) => setVisualClipTransform(timeline, clipId, { x: 10 }),
      { coalesceKey: `transform:${clipId}:x` },
    )
    useProjectStore.getState().runVisualTimelineOp(
      (timeline) => setVisualClipTransform(timeline, clipId, { x: 20 }),
      { coalesceKey: `transform:${clipId}:x` },
    )
    const coalesced = useProjectStore.getState()
    expect(coalesced.project.visualClips.find((clip) => clip.id === clipId)?.transform.x).toBe(20)
    expect(coalesced.past.length).toBe(basePast + 1)

    // 不传 coalesceKey 的连续操作各自形成撤销步骤
    useProjectStore.getState().runVisualTimelineOp((timeline) =>
      setVisualClipTransform(timeline, clipId, { x: 30 }),
    )
    useProjectStore.getState().runVisualTimelineOp((timeline) =>
      setVisualClipTransform(timeline, clipId, { x: 40 }),
    )
    const separate = useProjectStore.getState()
    expect(separate.past.length).toBe(basePast + 3)

    useProjectStore.getState().undo()
    expect(
      useProjectStore.getState().project.visualClips.find((clip) => clip.id === clipId)?.transform.x,
    ).toBe(30)
    useProjectStore.getState().undo()
    expect(
      useProjectStore.getState().project.visualClips.find((clip) => clip.id === clipId)?.transform.x,
    ).toBe(20)
    useProjectStore.getState().undo()
    expect(
      useProjectStore.getState().project.visualClips.find((clip) => clip.id === clipId)?.transform.x,
    ).toBe(0)
    useProjectStore.getState().redo()
    expect(
      useProjectStore.getState().project.visualClips.find((clip) => clip.id === clipId)?.transform.x,
    ).toBe(20)
  })

  it('supports visual selection modes, clipboard copy/paste and pruning after delete/undo', () => {
    const { trackId, clipId } = addTrackAndClip()
    const second = useProjectStore.getState().runVisualTimelineOp(
      (timeline) =>
        addVisualClip(
          timeline,
          { trackId, mediaId: 'm_video', kind: 'video', startFrame: 50, durationFrames: 20 },
          undefined,
        ),
      { selectCreated: false },
    )
    const secondId = second.createdClipIds![0]!
    expect(secondId).not.toBe(clipId)

    const store = useProjectStore.getState()
    store.selectVisualClips([clipId, 'missing'])
    expect(useProjectStore.getState().visualSelection).toEqual({
      clipIds: [clipId],
      currentClipId: clipId,
      trackId,
    })
    store.selectVisualClips([secondId], 'add')
    expect(useProjectStore.getState().visualSelection.clipIds).toEqual([clipId, secondId])
    store.selectVisualClips([clipId], 'toggle')
    expect(useProjectStore.getState().visualSelection.clipIds).toEqual([secondId])
    store.selectVisualClips([clipId], 'toggle')
    expect(useProjectStore.getState().visualSelection.clipIds).toEqual([secondId, clipId])
    store.selectVisualTrack('missing')
    expect(useProjectStore.getState().visualSelection.trackId).toBeNull()
    store.selectVisualTrack(trackId)
    expect(useProjectStore.getState().visualSelection.trackId).toBe(trackId)

    store.selectVisualClip(clipId)
    expect(store.copyVisualSelection()).toEqual([clipId])
    expect(useProjectStore.getState().visualClipboard?.clips.map((clip) => clip.id)).toEqual([
      clipId,
    ])
    expect(useProjectStore.getState().visualClipboard?.anchorFrame).toBe(0)

    const pasted = useProjectStore.getState().pasteVisualClipboard({ atFrame: 90 })
    expect(pasted.changed).toBe(true)
    const pastedId = pasted.createdClipIds![0]!
    expect(pastedId).not.toBe(clipId)
    expect(useProjectStore.getState().project.visualClips).toHaveLength(3)
    expect(useProjectStore.getState().visualSelection.clipIds).toEqual([pastedId])
    expect(
      clipFrameSpan(
        useProjectStore.getState().project.visualClips.find((clip) => clip.id === pastedId)!,
        30,
      ),
    ).toMatchObject({ startFrame: 90, durationFrames: 30 })

    // 删除选中的粘贴片段后选择自动清理；撤销后片段恢复
    const deleted = useProjectStore.getState().runVisualTimelineOp((timeline) =>
      deleteVisualClips(timeline, useProjectStore.getState().visualSelection.clipIds, 'delete'),
    )
    expect(deleted.changed).toBe(true)
    expect(useProjectStore.getState().visualSelection.clipIds).toEqual([])
    expect(useProjectStore.getState().visualSelection.currentClipId).toBeNull()
    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.visualClips.some((clip) => clip.id === pastedId)).toBe(
      true,
    )

    // 清空选择不影响工程
    useProjectStore.getState().clearVisualSelection()
    expect(useProjectStore.getState().visualSelection).toEqual({
      clipIds: [],
      currentClipId: null,
      trackId: null,
    })
    // 空剪贴板粘贴失败不提交
    useProjectStore.setState({ visualClipboard: null })
    const failedPaste = useProjectStore.getState().pasteVisualClipboard()
    expect(failedPaste.changed).toBe(false)
    expect(failedPaste.warning).toBe('剪贴板没有可粘贴的片段')
  })

  it('updates canvas settings via normalized commit and undo/redo', () => {
    const store = useProjectStore.getState()
    expect(store.project.canvas).toMatchObject({ width: 1920, height: 1080, frameRate: 30 })
    expect(store.setVisualCanvas({ width: 1281, height: 721, background: '#AABBCC' })).toBe(true)
    expect(useProjectStore.getState().project.canvas).toMatchObject({
      width: 1282,
      height: 722,
      background: '#aabbcc',
    })
    const pastAfter = useProjectStore.getState().past.length
    expect(useProjectStore.getState().setVisualCanvas({ width: 1282 })).toBe(false)
    expect(useProjectStore.getState().past.length).toBe(pastAfter)
    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.canvas).toMatchObject({
      width: 1920,
      height: 1080,
      background: '#000000',
    })
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.canvas.width).toBe(1282)
  })

  it('registers imported visual media into Project.media once and restores it via undo/redo', () => {
    const media: SourceMedia = {
      id: 'm_newclip',
      name: 'new.mp4',
      file: 'media/m_newclip.mp4',
      kind: 'video',
      duration: 3,
      sampleRate: 48000,
      channels: 2,
      checksum: 'c'.repeat(64),
      checksumAlgo: 'sha256',
      storage: 'managed',
      origin: { kind: 'imported', createdAt: 99 },
      video: { width: 1280, height: 720, hasAudio: true, durationSec: 3 },
    }
    expect(useProjectStore.getState().registerVisualMedia(media)).toBe(true)
    expect(useProjectStore.getState().registerVisualMedia(media, {
      runtimePath: '/tmp/media/m_newclip.mp4',
      url: 'mondo-media://media/token-new',
      thumbnailUrl: 'mondo-media://media/token-thumb',
    })).toBe(false)
    expect(useProjectStore.getState().visualMediaRuntime.m_newclip).toEqual({
      runtimePath: '/tmp/media/m_newclip.mp4',
      url: 'mondo-media://media/token-new',
      thumbnailUrl: 'mondo-media://media/token-thumb',
    })
    expect(useProjectStore.getState().project.media?.m_newclip).toEqual(media)
    const pastAfter = useProjectStore.getState().past.length
    expect(useProjectStore.getState().registerVisualMedia(media)).toBe(false)
    expect(useProjectStore.getState().past.length).toBe(pastAfter)
    useProjectStore.getState().setVisualMediaRuntime('m_newclip', null)
    expect(useProjectStore.getState().visualMediaRuntime.m_newclip).toBeUndefined()
    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.media?.m_newclip).toBeUndefined()
    expect(useProjectStore.getState().project.media?.m_video).toBeDefined()
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.media?.m_newclip).toEqual(media)
  })

  it('removes visual media and its referencing clips in one undoable commit', () => {
    const { clipId } = addTrackAndClip()
    useProjectStore.getState().setVisualMediaRuntime('m_video', {
      runtimePath: '/tmp/media/m_video.mp4',
      url: 'mondo-media://media/token-video',
    })
    const pastBefore = useProjectStore.getState().past.length
    const result = useProjectStore.getState().removeVisualMedia('m_video')
    expect(result).toEqual({ ok: true, removedClipIds: [clipId] })
    expect(useProjectStore.getState().project.media?.m_video).toBeUndefined()
    expect(useProjectStore.getState().project.visualClips).toEqual([])
    expect(useProjectStore.getState().visualSelection.clipIds).toEqual([])
    expect(useProjectStore.getState().past.length).toBe(pastBefore + 1)
    // 撤销恢复媒体表与片段，运行时映射保留可直接预览
    useProjectStore.getState().undo()
    expect(useProjectStore.getState().project.media?.m_video).toBeDefined()
    expect(useProjectStore.getState().project.visualClips.map((clip) => clip.id)).toEqual([clipId])
    expect(useProjectStore.getState().visualMediaRuntime.m_video?.url).toContain('token-video')
    useProjectStore.getState().redo()
    expect(useProjectStore.getState().project.media?.m_video).toBeUndefined()
    expect(useProjectStore.getState().project.visualClips).toEqual([])
    expect(useProjectStore.getState().removeVisualMedia('missing')).toMatchObject({ ok: false })
  })
})
