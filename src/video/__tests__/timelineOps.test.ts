import { describe, expect, it } from 'vitest'
import { createDefaultCanvas, createVisualTrack, type VisualClip } from '../model'
import { clipFrameSpan } from '../timebase'
import {
  addVisualClip,
  addVisualTrack,
  copyVisualClipProperties,
  copyVisualClips,
  deleteVisualClips,
  duplicateVisualClips,
  moveVisualClip,
  moveVisualClips,
  moveVisualTrack,
  pasteVisualClips,
  removeVisualTrack,
  renameVisualTrack,
  replaceVisualClipMedia,
  resetVisualClipTransform,
  resolveTrackOverlap,
  setVisualClipAudio,
  setVisualClipTransform,
  setVisualTrackHidden,
  setVisualTrackLocked,
  splitVisualClip,
  trimVisualClipEnd,
  trimVisualClipStart,
  type VisualMediaLookup,
  type VisualTimelineState,
} from '../timelineOps'

const MEDIA: VisualMediaLookup = {
  v1: { kind: 'video', duration: 10, name: 'V1.mp4' },
  vshort: { kind: 'video', duration: 2, name: 'Short.mp4' },
  img: { kind: 'image', duration: 0, name: 'Pic.png' },
  aud: { kind: 'audio', duration: 5, name: 'Tone.wav' },
}

function setup() {
  const canvas = createDefaultCanvas()
  const tracks = [createVisualTrack(0, 'Main'), createVisualTrack(1, 'Overlay')]
  let state: VisualTimelineState = { canvas, tracks, clips: [] }
  const mainId = tracks[0]!.id
  const overlayId = tracks[1]!.id
  const first = addVisualClip(
    state,
    { trackId: mainId, mediaId: 'v1', kind: 'video', startFrame: 0, durationFrames: 90 },
    MEDIA,
  )
  expect(first.changed).toBe(true)
  state = first.state
  const v1 = first.createdClipIds![0]!
  const second = addVisualClip(
    state,
    { trackId: overlayId, mediaId: 'img', kind: 'image', startFrame: 60, durationFrames: 60 },
    MEDIA,
  )
  expect(second.changed).toBe(true)
  state = second.state
  const img = second.createdClipIds![0]!
  let nextVideoIndex = 1
  return {
    canvas,
    mainId,
    overlayId,
    v1,
    img,
    get state() {
      return state
    },
    setState(next: VisualTimelineState) {
      state = next
    },
    addVideo(startFrame: number, durationFrames: number, trackId = mainId, mediaId = 'v1') {
      const result = addVisualClip(
        state,
        {
          trackId,
          mediaId,
          kind: 'video',
          name: `V${++nextVideoIndex}.mp4`,
          startFrame,
          durationFrames,
        },
        MEDIA,
      )
      expect(result.changed).toBe(true)
      state = result.state
      return result.createdClipIds![0]!
    },
    clip(id: string): VisualClip {
      return state.clips.find((clip) => clip.id === id)!
    },
    span(id: string) {
      return clipFrameSpan(this.clip(id), 30)
    },
  }
}

function snapshot(state: VisualTimelineState): string {
  return JSON.stringify(state)
}

describe('R2-A visual timeline ops: add/move/overlap', () => {
  it('adds video/images with source-aware durations, frame alignment and validation', () => {
    const mainTrack = createVisualTrack(0, 'Main')
    const overlayTrack = createVisualTrack(1, 'Overlay')
    const baseState: VisualTimelineState = {
      canvas: createDefaultCanvas(),
      tracks: [mainTrack, overlayTrack],
      clips: [],
    }
    const mainId = mainTrack.id
    const overlayId = overlayTrack.id
    let state = baseState
    const initialState = snapshot(state)

    // 默认视频时长 = 媒体剩余可用长度（10s=300 帧）
    const full = addVisualClip(
      state,
      { trackId: mainId, mediaId: 'v1', kind: 'video', startFrame: 30 },
      MEDIA,
    )
    expect(full.changed).toBe(true)
    state = full.state
    expect(full.state.clips).toHaveLength(1)
    const fullClip = full.state.clips.find((clip) => clip.id === full.createdClipIds![0])!
    expect(clipFrameSpan(fullClip, 30)).toEqual({
      startFrame: 30,
      endFrame: 330,
      durationFrames: 300,
    })
    expect(fullClip.sourceIn).toBe(0)
    expect(fullClip.audio).toEqual({ muted: false, gain: 1 })

    // 请求超过源剩余长度时钳制 + warning（另起空轨避免重叠）
    const clamp = addVisualClip(
      state,
      {
        trackId: overlayId,
        mediaId: 'vshort',
        kind: 'video',
        startFrame: 0,
        durationFrames: 100,
      },
      MEDIA,
    )
    expect(clamp.changed).toBe(true)
    expect(clamp.warning).toContain('源媒体剩余可用长度')
    expect(
      clipFrameSpan(clamp.state.clips.find((c) => c.id === clamp.createdClipIds![0])!, 30),
    ).toMatchObject({ startFrame: 0, durationFrames: 60 })
    state = clamp.state

    // 图片默认 4s=120 帧；显式 sourceIn 被忽略为 0（放到下一条空轨/或其他空轨）
    const thirdTrack = createVisualTrack(2, 'Images')
    const withThird: VisualTimelineState = { ...state, tracks: [...state.tracks, thirdTrack] }
    const image = addVisualClip(
      withThird,
      {
        trackId: thirdTrack.id,
        mediaId: 'img',
        kind: 'image',
        startFrame: 200,
        sourceInFrame: 25,
      },
      MEDIA,
    )
    expect(image.changed).toBe(true)
    const imageClip = image.state.clips.find((clip) => clip.id === image.createdClipIds![0])!
    expect(clipFrameSpan(imageClip, 30).durationFrames).toBe(120)
    expect(imageClip.sourceIn).toBe(0)
    expect(imageClip.audio).toBeUndefined()
    state = image.state

    // 非法输入
    expect(
      addVisualClip(state, { trackId: mainId, mediaId: 'aud', kind: 'video', startFrame: 500 }, MEDIA),
    ).toMatchObject({ changed: false, warning: '音频媒体不能添加到视频轨' })
    expect(
      addVisualClip(state, { trackId: mainId, mediaId: 'v1', kind: 'image', startFrame: 500 }, MEDIA),
    ).toMatchObject({ changed: false, warning: '媒体类型与片段类型不匹配' })
    expect(
      addVisualClip(state, { trackId: 'missing', mediaId: 'v1', kind: 'video', startFrame: 500 }, MEDIA),
    ).toMatchObject({ changed: false, warning: '目标视频轨不存在' })
    expect(
      addVisualClip(state, { trackId: mainId, mediaId: 'v1', kind: 'video', startFrame: 40 }, MEDIA),
    ).toMatchObject({ changed: false, warning: '目标位置与同轨片段重叠' })
    expect(
      addVisualClip(
        state,
        { trackId: overlayId, mediaId: 'v1', kind: 'video', startFrame: 400, sourceInFrame: 400 },
        MEDIA,
      ),
    ).toMatchObject({ changed: false, warning: '视频源入点超出媒体时长' })
    expect(
      addVisualClip(
        state,
        { trackId: mainId, mediaId: 'v1', kind: 'video', startFrame: 600 },
        {
          v1: { kind: 'video', duration: 0 },
        },
      ),
    ).toMatchObject({ changed: false, warning: expect.stringContaining('无法确定视频片段时长') })

    // 轨道锁定拒绝
    state = setVisualTrackLocked(state, mainId, true).state
    expect(
      addVisualClip(
        state,
        { trackId: mainId, mediaId: 'v1', kind: 'video', startFrame: 600, durationFrames: 10 },
        MEDIA,
      ),
    ).toMatchObject({ changed: false, warning: '轨道已锁定' })

    // 未修改输入
    expect(snapshot(baseState)).toBe(initialState)
  })

  it('resolves track overlap to nearest free gap and fails when none exists', () => {
    expect(resolveTrackOverlap([], 10, 20)).toEqual({ startFrame: 10, adjusted: false })
    expect(
      resolveTrackOverlap([{ startFrame: 0, endFrame: 100 }], 40, 20),
    ).toEqual({ startFrame: 100, adjusted: true })
    expect(
      resolveTrackOverlap(
        [
          { startFrame: 0, endFrame: 10 },
          { startFrame: 15, endFrame: 25 },
        ],
        12,
        3,
      ),
    ).toEqual({ startFrame: 12, adjusted: false })
    expect(
      resolveTrackOverlap(
        [
          { startFrame: 0, endFrame: 10 },
          { startFrame: 15, endFrame: 25 },
        ],
        11,
        5,
      ),
    ).toEqual({ startFrame: 10, adjusted: true })
  })

  it('moves clips within/across tracks, avoids overlap, clamps negative and respects locks', () => {
    const ctx = setup()
    const secondId = ctx.addVideo(120, 30)
    const before = snapshot(ctx.state)

    const moved = moveVisualClip(ctx.state, { clipId: ctx.v1, deltaFrames: 10 })
    expect(moved.changed).toBe(true)
    expect(moved.warning).toBeUndefined()
    expect(clipFrameSpan(moved.state.clips.find((c) => c.id === ctx.v1)!, 30)).toMatchObject({
      startFrame: 10,
      endFrame: 100,
    })
    expect(snapshot(ctx.state)).toBe(before)

    // 拖入已有片段 → 跳到最近空位
    const overlapMove = moveVisualClip(ctx.state, { clipId: ctx.v1, startFrame: 118 })
    expect(overlapMove.changed).toBe(true)
    expect(overlapMove.warning).toBe('已避开同轨重叠片段')
    const movedSpan = clipFrameSpan(overlapMove.state.clips.find((c) => c.id === ctx.v1)!, 30)
    expect(movedSpan.endFrame <= 120 || movedSpan.startFrame >= 150).toBe(true)

    // 跨轨移动
    const cross = moveVisualClip(ctx.state, {
      clipId: ctx.v1,
      targetTrackId: ctx.overlayId,
      startFrame: 10,
    })
    expect(cross.changed).toBe(true)
    expect(cross.warning).toBe('已避开同轨重叠片段')
    expect(cross.affectedTrackIds.sort()).toEqual([ctx.mainId, ctx.overlayId].sort())
    const crossClip = cross.state.clips.find((c) => c.id === ctx.v1)!
    expect(crossClip.trackId).toBe(ctx.overlayId)
    // 目标轨 60..120 已有图片片段 → 90 帧片段跳到最近空位 [120,210)
    expect(clipFrameSpan(crossClip, 30)).toMatchObject({ startFrame: 120, endFrame: 210 })

    // 负值 clamp 到 0 后仍有 v1 [0,90) 阻挡 → 落在最近空位 [90,120)
    const negative = moveVisualClip(ctx.state, { clipId: secondId, deltaFrames: -500 })
    expect(negative.changed).toBe(true)
    expect(negative.warning).toBe('已避开同轨重叠片段')
    expect(clipFrameSpan(negative.state.clips.find((c) => c.id === secondId)!, 30)).toMatchObject({
      startFrame: 90,
      endFrame: 120,
    })

    // 无变化
    expect(moveVisualClip(ctx.state, { clipId: ctx.v1, startFrame: 0 })).toMatchObject({
      changed: false,
      warning: '片段位置未变化',
    })
    // 锁定拒绝
    const lockedState = setVisualTrackLocked(ctx.state, ctx.overlayId, true).state
    expect(moveVisualClip(lockedState, { clipId: ctx.img, deltaFrames: 5 })).toMatchObject({
      changed: false,
      warning: '轨道已锁定',
    })
    const clipLockedState = {
      ...ctx.state,
      clips: ctx.state.clips.map((clip) =>
        clip.id === ctx.v1 ? { ...clip, locked: true } : clip,
      ),
    }
    expect(moveVisualClip(clipLockedState, { clipId: ctx.v1, deltaFrames: 5 })).toMatchObject({
      changed: false,
      warning: '片段已锁定',
    })
  })

  it('moves multi-selected same-track clips as a group and rejects cross-track groups', () => {
    const ctx = setup()
    const secondId = ctx.addVideo(100, 20)
    const thirdId = ctx.addVideo(200, 20, ctx.overlayId)

    const group = moveVisualClips(ctx.state, {
      clipIds: [ctx.v1, secondId],
      deltaFrames: 30,
    })
    expect(group.changed).toBe(true)
    expect(clipFrameSpan(group.state.clips.find((c) => c.id === ctx.v1)!, 30).startFrame).toBe(30)
    expect(clipFrameSpan(group.state.clips.find((c) => c.id === secondId)!, 30).startFrame).toBe(130)

    const single = moveVisualClips(ctx.state, { clipIds: [ctx.v1], deltaFrames: 10 })
    expect(single.changed).toBe(true)
    expect(clipFrameSpan(single.state.clips.find((c) => c.id === ctx.v1)!, 30).startFrame).toBe(10)

    const mixed = moveVisualClips(ctx.state, {
      clipIds: [ctx.v1, thirdId],
      deltaFrames: 5,
    })
    expect(mixed).toMatchObject({
      changed: false,
      warning: '多选移动仅支持同一轨道上的片段',
    })
    expect(moveVisualClips(ctx.state, { clipIds: [], deltaFrames: 5 })).toMatchObject({
      changed: false,
      warning: '未选择片段',
    })
  })
})

describe('R2-A visual timeline ops: trim/split/delete', () => {
  it('trims start/end with source, neighbor and min-frame limits', () => {
    const ctx = setup()
    const state = ctx.state

    // 左裁向内：sourceIn 增加
    const trimStart = trimVisualClipStart(state, ctx.v1, 30)
    expect(trimStart.changed).toBe(true)
    const trimmedClip = trimStart.state.clips.find((c) => c.id === ctx.v1)!
    expect(clipFrameSpan(trimmedClip, 30)).toMatchObject({ startFrame: 30, endFrame: 90, durationFrames: 60 })
    expect(trimmedClip.sourceIn).toBeCloseTo(1, 6)

    // 向左扩回受 sourceIn=0 限制
    const earlier = trimVisualClipStart(trimStart.state, ctx.v1, 0)
    expect(earlier.changed).toBe(true)
    expect(clipFrameSpan(earlier.state.clips.find((c) => c.id === ctx.v1)!, 30).startFrame).toBe(0)

    // 图片无源限制：左边缘可向右缩短；图片 sourceIn 保持 0
    const imageShrink = trimVisualClipStart(state, ctx.img, 70)
    expect(imageShrink.changed).toBe(true)
    const imgClip = imageShrink.state.clips.find((c) => c.id === ctx.img)!
    expect(clipFrameSpan(imgClip, 30)).toMatchObject({ startFrame: 70, endFrame: 120, durationFrames: 50 })
    expect(imgClip.sourceIn).toBe(0)

    // 左裁向内到至少 1 帧（拖过片段右端时钳制到 endFrame-1）
    const minStartAttempt = trimVisualClipStart(state, ctx.img, 500)
    expect(minStartAttempt).toMatchObject({ changed: true, warning: '片段至少保留 1 帧' })
    const shrunkImage = minStartAttempt.state.clips.find((c) => c.id === ctx.img)!
    expect(clipFrameSpan(shrunkImage, 30)).toMatchObject({
      startFrame: 119,
      endFrame: 120,
      durationFrames: 1,
    })

    // 右裁受源媒体剩余长度限制（v1 10s 从 0 开始，可扩到 300 帧）
    const growEnd = trimVisualClipEnd(state, ctx.v1, 500, MEDIA)
    expect(growEnd.changed).toBe(true)
    expect(growEnd.warning).toBe('已限制为源媒体可用长度')
    expect(clipFrameSpan(growEnd.state.clips.find((c) => c.id === ctx.v1)!, 30).endFrame).toBe(300)

    // 右裁至少 1 帧（试图拖到 0 → 钳制为 start+1 帧）
    const minEndAttempt = trimVisualClipEnd(state, ctx.v1, 0, MEDIA)
    expect(minEndAttempt.changed).toBe(true)
    expect(minEndAttempt.warning).toBe('片段至少保留 1 帧')
    expect(clipFrameSpan(minEndAttempt.state.clips.find((c) => c.id === ctx.v1)!, 30)).toMatchObject({
      startFrame: 0,
      endFrame: 1,
      durationFrames: 1,
    })

    // 相邻片段阻挡：在 v1 后添加片段，v1 右扩不能越过
    const nextId = ctx.addVideo(120, 30)
    const beforeCtx = ctx.state
    const blocked = trimVisualClipEnd(beforeCtx, ctx.v1, 140)
    expect(blocked.changed).toBe(true)
    expect(blocked.warning).toBe('已裁剪到相邻片段边界')
    expect(clipFrameSpan(blocked.state.clips.find((c) => c.id === ctx.v1)!, 30).endFrame).toBe(120)
    expect(ctx.clip(nextId).startTime).toBeCloseTo(4, 6)

    // 左裁被前一片段阻挡（拖到 80 仍被钳制回原起点 120 → 无变化）
    const afterAdd = blocked.state
    const blockedLeft = trimVisualClipStart(afterAdd, nextId, 80)
    expect(blockedLeft.changed).toBe(false)
    expect(blockedLeft.warning).toBe('片段起点未变化')
    expect(clipFrameSpan(blockedLeft.state.clips.find((c) => c.id === nextId)!, 30).startFrame).toBe(120)

    // 缺少媒体时长时视频右裁仍可用于无元数据场景；锁定拒绝
    const locked = {
      ...state,
      clips: state.clips.map((c) => (c.id === ctx.v1 ? { ...c, locked: true } : c)),
    }
    expect(trimVisualClipEnd(locked, ctx.v1, 100)).toMatchObject({
      changed: false,
      warning: '片段已锁定',
    })
  })

  it('splits clips on frame grid, offsets sourceIn and reports linked audio to split', () => {
    const ctx = setup()
    const linkedState: VisualTimelineState = {
      ...ctx.state,
      clips: ctx.state.clips.map((clip) =>
        clip.id === ctx.v1 ? { ...clip, linkedAudioClipId: 'audio-1' } : clip,
      ),
    }
    const split = splitVisualClip(linkedState, ctx.v1, 45)
    expect(split.changed).toBe(true)
    expect(split.createdClipIds).toHaveLength(1)
    expect(split.linkedAudioSplit).toEqual({
      audioClipId: 'audio-1',
      sourceClipId: ctx.v1,
      splitAtTimeSec: 1.5,
    })
    const left = split.state.clips.find((clip) => clip.id === ctx.v1)!
    const right = split.state.clips.find((clip) => clip.id === split.createdClipIds![0])!
    expect(clipFrameSpan(left, 30)).toMatchObject({ startFrame: 0, endFrame: 45, durationFrames: 45 })
    expect(clipFrameSpan(right, 30)).toMatchObject({ startFrame: 45, endFrame: 90, durationFrames: 45 })
    expect(left.linkedAudioClipId).toBe('audio-1')
    expect(right.linkedAudioClipId).toBeUndefined()
    expect(right.sourceIn).toBeCloseTo(1.5, 6)
    expect(right.transform).toEqual(left.transform)
    expect(right.audio).toEqual(left.audio)
    // 左/右索引相邻
    const leftIndex = split.state.clips.findIndex((clip) => clip.id === left.id)
    expect(split.state.clips[leftIndex + 1]?.id).toBe(right.id)

    // 边界/外侧拒绝
    expect(splitVisualClip(ctx.state, ctx.v1, 0)).toMatchObject({ changed: false, warning: '分割点必须在片段内部' })
    expect(splitVisualClip(ctx.state, ctx.v1, 90)).toMatchObject({ changed: false, warning: '分割点必须在片段内部' })
    expect(splitVisualClip(ctx.state, ctx.v1, 91)).toMatchObject({ changed: false, warning: '分割点必须在片段内部' })
    expect(splitVisualClip(ctx.state, ctx.v1, 30.4).state.clips).toHaveLength(3)
  })

  it('deletes clips and ripple-deletes only on affected tracks with lock skips', () => {
    const ctx = setup()
    const secondId = ctx.addVideo(100, 30)
    const thirdId = ctx.addVideo(150, 20)
    const overlayIdBefore = ctx.img

    const del = deleteVisualClips(ctx.state, [ctx.v1], 'delete')
    expect(del.changed).toBe(true)
    expect(del.removedClipIds).toEqual([ctx.v1])
    expect(del.state.clips.map((c) => c.id)).not.toContain(ctx.v1)
    expect(clipFrameSpan(del.state.clips.find((c) => c.id === secondId)!, 30).startFrame).toBe(100)

    const ripple = deleteVisualClips(ctx.state, [ctx.v1, thirdId], 'ripple')
    expect(ripple.changed).toBe(true)
    expect(ripple.removedClipIds?.sort()).toEqual([ctx.v1, thirdId].sort())
    expect(clipFrameSpan(ripple.state.clips.find((c) => c.id === secondId)!, 30)).toMatchObject({
      startFrame: 10,
      endFrame: 40,
    })
    // 其他轨不受影响
    expect(clipFrameSpan(ripple.state.clips.find((c) => c.id === overlayIdBefore)!, 30)).toMatchObject({
      startFrame: 60,
      endFrame: 120,
    })

    // 锁定片段跳过并保留 warning
    const locked = {
      ...ctx.state,
      clips: ctx.state.clips.map((clip) => (clip.id === ctx.v1 ? { ...clip, locked: true } : clip)),
    }
    const partial = deleteVisualClips(locked, [ctx.v1, secondId], 'delete')
    expect(partial.changed).toBe(true)
    expect(partial.warning).toContain('片段已锁定')
    expect(partial.removedClipIds).toEqual([secondId])
    expect(deleteVisualClips(locked, [ctx.v1], 'delete')).toMatchObject({
      changed: false,
      warning: expect.stringContaining('片段已锁定'),
    })
    expect(deleteVisualClips(ctx.state, [], 'delete')).toMatchObject({ changed: false })
  })
})

describe('R2-A visual timeline ops: copy/paste/duplicate/replace/properties', () => {
  it('copies and pastes clips with relative offsets, overlap avoidance and track rules', () => {
    const ctx = setup()
    const copy = copyVisualClips(ctx.state, [ctx.v1])
    expect(copy.clipIds).toEqual([ctx.v1])
    expect(copy.clipboard?.anchorFrame).toBe(0)

    const pasted = pasteVisualClips(ctx.state, copy.clipboard, { atFrame: 200, targetTrackId: ctx.overlayId })
    expect(pasted.changed).toBe(true)
    const pastedClip = pasted.state.clips.find((c) => c.id === pasted.createdClipIds![0])!
    expect(pastedClip.id).not.toBe(ctx.v1)
    expect(pastedClip.trackId).toBe(ctx.overlayId)
    expect(clipFrameSpan(pastedClip, 30)).toMatchObject({ startFrame: 200, endFrame: 290 })

    // 粘贴到已被占用位置 → 最近空位
    const pastedOverlap = pasteVisualClips(ctx.state, copy.clipboard, { atFrame: 30, targetTrackId: ctx.mainId })
    expect(pastedOverlap.changed).toBe(true)
    expect(pastedOverlap.warning).toBe('已避开同轨重叠片段')
    const resolved = pastedOverlap.state.clips.find((c) => c.id === pastedOverlap.createdClipIds![0])!
    expect(clipFrameSpan(resolved, 30).startFrame).not.toBe(30)

    // 按原轨粘贴默认使用锚点
    const pastedSame = pasteVisualClips(ctx.state, copy.clipboard, { atFrame: 300 })
    expect(pastedSame.changed).toBe(true)
    expect(clipFrameSpan(pastedSame.state.clips.find((c) => c.id === pastedSame.createdClipIds![0])!, 30).startFrame).toBe(300)

    // 多轨剪贴板粘贴到同一轨拒绝
    const multiCopy = copyVisualClips(ctx.state, [ctx.v1, ctx.img])
    expect(multiCopy.clipboard?.clips).toHaveLength(2)
    expect(pasteVisualClips(ctx.state, multiCopy.clipboard, { targetTrackId: ctx.overlayId })).toMatchObject({
      changed: false,
      warning: '多轨片段不能粘贴到同一轨道，请选择单轨片段',
    })
    // 多轨按原轨粘贴成功
    const pastedMulti = pasteVisualClips(ctx.state, multiCopy.clipboard, { atFrame: 300 })
    expect(pastedMulti.changed).toBe(true)
    expect(pastedMulti.createdClipIds).toHaveLength(2)

    // 空剪贴板
    expect(pasteVisualClips(ctx.state, null)).toMatchObject({
      changed: false,
      warning: '剪贴板没有可粘贴的片段',
    })
  })

  it('duplicates clips with offset, clears linked audio, and respects locks', () => {
    const ctx = setup()
    const linked = {
      ...ctx.state,
      clips: ctx.state.clips.map((clip) =>
        clip.id === ctx.v1 ? { ...clip, linkedAudioClipId: 'audio-1' } : clip,
      ),
    }
    const dup = duplicateVisualClips(linked, [ctx.v1])
    expect(dup.changed).toBe(true)
    const copy = dup.state.clips.find((c) => c.id === dup.createdClipIds![0])!
    expect(copy.linkedAudioClipId).toBeUndefined()
    expect(clipFrameSpan(copy, 30)).toMatchObject({ startFrame: 90, endFrame: 180 })

    const offsetDup = duplicateVisualClips(ctx.state, [ctx.v1], 15)
    expect(offsetDup.changed).toBe(true)
    // 15 与原件重叠 → 自动找最近空位
    expect(offsetDup.warning).toBe('已避开同轨重叠片段')
    expect(duplicateVisualClips(ctx.state, [])).toMatchObject({ changed: false })
    const locked = {
      ...ctx.state,
      clips: ctx.state.clips.map((clip) => (clip.id === ctx.v1 ? { ...clip, locked: true } : clip)),
    }
    expect(duplicateVisualClips(locked, [ctx.v1])).toMatchObject({
      changed: false,
      warning: '片段已锁定',
    })
  })

  it('replaces clip media with same-type validation and duration clamping', () => {
    const ctx = setup()
    const replaced = replaceVisualClipMedia(ctx.state, ctx.v1, 'vshort', MEDIA)
    expect(replaced.changed).toBe(true)
    expect(replaced.warning).toContain('时长已钳制')
    const clip = replaced.state.clips.find((c) => c.id === ctx.v1)!
    expect(clip.mediaId).toBe('vshort')
    expect(clipFrameSpan(clip, 30)).toMatchObject({ startFrame: 0, endFrame: 60 })

    expect(replaceVisualClipMedia(ctx.state, ctx.v1, 'img', MEDIA)).toMatchObject({
      changed: false,
      warning: '只能替换为同类型媒体',
    })
    expect(replaceVisualClipMedia(ctx.state, ctx.v1, 'missing', MEDIA)).toMatchObject({
      changed: false,
      warning: '找不到替换媒体的元数据',
    })
    // 图片替换保持时长并 sourceIn=0
    const image = replaceVisualClipMedia(ctx.state, ctx.img, 'img', MEDIA)
    expect(image.changed).toBe(true)
    expect(clipFrameSpan(image.state.clips.find((c) => c.id === ctx.img)!, 30).durationFrames).toBe(60)
  })

  it('copies transform/audio properties to targets and skips locked targets', () => {
    const ctx = setup()
    const targetId = ctx.addVideo(200, 20)
    const styled = setVisualClipTransform(ctx.state, ctx.v1, {
      x: 50,
      scale: 0.5,
      rotation: 15,
      opacity: 0.6,
      flipX: true,
      crop: { left: 0.1 },
    }).state
    const styled2 = setVisualClipAudio(styled, ctx.v1, { muted: true, gain: 0.5 }).state
    const copied = copyVisualClipProperties(styled2, [targetId, ctx.img], ctx.v1)
    expect(copied.changed).toBe(true)
    const target = copied.state.clips.find((c) => c.id === targetId)!
    expect(target.transform).toEqual(styled2.clips.find((c) => c.id === ctx.v1)!.transform)
    expect(target.audio).toEqual({ muted: true, gain: 0.5 })
    const image = copied.state.clips.find((c) => c.id === ctx.img)!
    expect(image.transform).toEqual(target.transform)
    expect(image.audio).toBeUndefined()

    const lockedTarget = {
      ...ctx.state,
      clips: ctx.state.clips.map((clip) =>
        clip.id === targetId ? { ...clip, locked: true } : clip,
      ),
    }
    const skipped = copyVisualClipProperties(lockedTarget, [targetId], ctx.v1)
    expect(skipped.changed).toBe(false)
    expect(skipped.warning).toContain('片段已锁定')
  })
})

describe('R2-A visual timeline ops: transform/audio/tracks', () => {
  it('sets/resets transform and audio with normalization, no-op detection and locks', () => {
    const ctx = setup()
    const transformed = setVisualClipTransform(ctx.state, ctx.v1, {
      x: 20,
      y: -10,
      scale: 1000,
      opacity: 3,
      crop: { left: 0.7, right: 0.6 },
      flipY: true,
    })
    expect(transformed.changed).toBe(true)
    const t = transformed.state.clips.find((c) => c.id === ctx.v1)!.transform
    expect(t).toMatchObject({
      x: 20,
      y: -10,
      scale: 100,
      opacity: 1,
      flipY: true,
      crop: { left: 0.7, right: 0.28 },
    })
    expect(setVisualClipTransform(transformed.state, ctx.v1, { x: 20 })).toMatchObject({
      changed: false,
      warning: '画面参数未变化',
    })
    const reset = resetVisualClipTransform(transformed.state, ctx.v1)
    expect(reset.changed).toBe(true)
    expect(reset.state.clips.find((c) => c.id === ctx.v1)!.transform.x).toBe(0)
    expect(resetVisualClipTransform(reset.state, ctx.v1)).toMatchObject({
      changed: false,
      warning: '画面参数已是默认值',
    })

    const audio = setVisualClipAudio(ctx.state, ctx.v1, {
      muted: true,
      gain: 99,
      fadeIn: 0.3,
      fadeOut: 0.2,
    })
    expect(audio.changed).toBe(true)
    expect(audio.state.clips.find((c) => c.id === ctx.v1)!.audio).toEqual({
      muted: true,
      gain: 8,
      fadeIn: 0.3,
      fadeOut: 0.2,
    })
    const clearedFades = setVisualClipAudio(audio.state, ctx.v1, { fadeIn: 0, fadeOut: 0 })
    expect(clearedFades.state.clips.find((c) => c.id === ctx.v1)!.audio).toEqual({
      muted: true,
      gain: 8,
    })
    expect(setVisualClipAudio(ctx.state, ctx.img, { muted: true })).toMatchObject({
      changed: false,
      warning: '图片片段没有内嵌音频参数',
    })
  })

  it('manages tracks: add/reorder/rename/hide/lock/remove with clip cleanup', () => {
    const ctx = setup()
    const added = addVisualTrack(ctx.state, { name: 'Titles', index: 0 })
    expect(added.changed).toBe(true)
    expect(added.state.tracks[0]!.id).toBe(added.createdTrackId)
    expect(added.state.tracks[0]!.name).toBe('Titles')
    expect(added.state.tracks).toHaveLength(3)

    const appended = addVisualTrack(ctx.state)
    expect(appended.state.tracks[2]!.name).toBe('视频轨 3')

    const renamed = renameVisualTrack(ctx.state, ctx.mainId, '  Main Renamed  ')
    expect(renamed.state.tracks[0]!.name).toBe('Main Renamed')
    expect(renameVisualTrack(ctx.state, ctx.mainId, '   ')).toMatchObject({
      changed: false,
      warning: '轨道名称不能为空',
    })
    expect(renameVisualTrack(ctx.state, ctx.mainId, 'Main')).toMatchObject({ changed: false })

    const hidden = setVisualTrackHidden(ctx.state, ctx.mainId, true)
    expect(hidden.state.tracks[0]!.hidden).toBe(true)
    expect(setVisualTrackHidden(hidden.state, ctx.mainId, false).state.tracks[0]).not.toHaveProperty('hidden')
    expect(setVisualTrackHidden(ctx.state, ctx.mainId, false)).toMatchObject({ changed: false })

    const locked = setVisualTrackLocked(ctx.state, ctx.mainId, true)
    expect(locked.state.tracks[0]!.locked).toBe(true)
    expect(setVisualTrackLocked(locked.state, ctx.mainId, false).state.tracks[0]).not.toHaveProperty('locked')
    // 锁定轨仍允许隐藏/移动/重命名/解锁
    expect(setVisualTrackHidden(locked.state, ctx.mainId, true).changed).toBe(true)
    expect(moveVisualTrack(locked.state, ctx.mainId, 1).state.tracks[1]!.id).toBe(ctx.mainId)
    expect(setVisualTrackLocked(locked.state, ctx.mainId, false).changed).toBe(true)

    const reordered = moveVisualTrack(ctx.state, ctx.overlayId, 0)
    expect(reordered.state.tracks.map((track) => track.id)).toEqual([ctx.overlayId, ctx.mainId])
    expect(moveVisualTrack(ctx.state, ctx.overlayId, 99).state.tracks[1]!.id).toBe(ctx.overlayId)
    expect(moveVisualTrack(ctx.state, 'missing', 0)).toMatchObject({ changed: false })
    expect(moveVisualTrack(ctx.state, ctx.mainId, 0)).toMatchObject({ changed: false })

    const removed = removeVisualTrack(ctx.state, ctx.mainId)
    expect(removed.changed).toBe(true)
    expect(removed.removedClipIds).toEqual([ctx.v1])
    expect(removed.state.clips.map((c) => c.id)).toEqual([ctx.img])
    expect(removeVisualTrack(locked.state, ctx.mainId)).toMatchObject({
      changed: false,
      warning: '轨道已锁定',
    })
    const forced = removeVisualTrack(locked.state, ctx.mainId, true)
    expect(forced.changed).toBe(true)
    expect(forced.state.tracks.map((t) => t.id)).toEqual([ctx.overlayId])
    // 空轨道也可删除（0 轨合法）
    const noTracks = removeVisualTrack(forced.state, ctx.overlayId)
    expect(noTracks.changed).toBe(true)
    expect(noTracks.state.tracks).toEqual([])
    expect(noTracks.state.clips).toEqual([])
  })

  it('never mutates input state across representative ops', () => {
    const ctx = setup()
    const before = snapshot(ctx.state)
    moveVisualClip(ctx.state, { clipId: ctx.v1, deltaFrames: 5 })
    trimVisualClipStart(ctx.state, ctx.v1, 10)
    trimVisualClipEnd(ctx.state, ctx.v1, 80)
    splitVisualClip(ctx.state, ctx.v1, 45)
    deleteVisualClips(ctx.state, [ctx.v1], 'ripple')
    duplicateVisualClips(ctx.state, [ctx.v1])
    const clipCopy = copyVisualClips(ctx.state, [ctx.v1]).clipboard!
    pasteVisualClips(ctx.state, clipCopy, { atFrame: 300 })
    setVisualClipTransform(ctx.state, ctx.v1, { x: 12 })
    setVisualClipAudio(ctx.state, ctx.v1, { muted: true })
    replaceVisualClipMedia(ctx.state, ctx.v1, 'vshort', MEDIA)
    copyVisualClipProperties(ctx.state, [ctx.img], ctx.v1)
    addVisualTrack(ctx.state, { name: 'X' })
    removeVisualTrack(ctx.state, ctx.overlayId)
    expect(snapshot(ctx.state)).toBe(before)
  })
})
