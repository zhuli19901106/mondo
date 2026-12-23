import { describe, expect, it, vi } from 'vitest'
import {
  applyTextStylePreset,
  createDefaultTextClipData,
  DEFAULT_TEXT_STYLE,
  normalizeTextAnimation,
  normalizeTextClipData,
  normalizeTextStyle,
  resolveTextAnimationFrame,
  TEXT_ANIMATION_PRESETS,
  TEXT_STYLE_PRESETS,
} from '../textModel'
import {
  formatSrtTimestamp,
  formatVttTimestamp,
  inferSubtitleFormat,
  parseSrt,
  parseSubtitleContent,
  parseVtt,
  serializeSrt,
  serializeVtt,
  textClipsToSubtitleCues,
} from '../subtitles'
import {
  addSubtitleClip,
  addVisualTrack,
  addVisualClip,
  applyTextStylePresetToClip,
  applyTextStyleToAllTextClips,
  importSubtitleCues,
  mergeTextClips,
  moveVisualClip,
  nudgeVisualClips,
  replaceTextClipContents,
  setTextClipContent,
  setTextClipStyle,
  splitVisualClip,
} from '../timelineOps'
import { createDefaultCanvas, createVisualClip, createVisualTrack, type SourceMedia } from '../model'
import { evaluateVisualLayers } from '../evaluate'
import { projectNeedsCanvas2D } from '../compositingPolicy'
import { drawTextLayerWithCanvas2D } from '../canvasCompositor'
import { createProject } from '../../audio/Clip'
import { fromPersisted, toPersisted } from '../../project/schema'

function baseState() {
  const track = createVisualTrack(0, '字幕 1', 'subtitle')
  return {
    canvas: createDefaultCanvas(),
    tracks: [track],
    clips: [
      createVisualClip({
        id: 'text1',
        trackId: track.id,
        kind: 'text',
        name: 'Hello',
        startTime: 0,
        duration: 2,
        text: createDefaultTextClipData('Hello\nWorld'),
      }),
    ],
  }
}

describe('R2-C1 text/subtitle model, SRT/VTT and timeline ops', () => {
  it('normalizes text styles and applies presets', () => {
    expect(DEFAULT_TEXT_STYLE).toMatchObject({
      fontSize: 48,
      fontWeight: 'bold',
      align: 'center',
      verticalAlign: 'bottom',
    })
    const normalized = normalizeTextStyle({
      fontSize: 999,
      fontWeight: 'weird',
      italic: true,
      color: 'red',
      backgroundColor: '#ABCDEF',
      backgroundOpacity: 5,
      outlineWidth: 100,
      shadowBlur: -1,
      lineHeight: 9,
      letterSpacing: 999,
      padding: -3,
      boxWidth: 0,
      safeMargin: 9,
      align: 'bad',
      verticalAlign: 'bad',
    })
    expect(normalized.fontSize).toBe(400)
    expect(normalized.color).toBe('#ffffff')
    expect(normalized.backgroundColor).toBe('#abcdef')
    expect(normalized.backgroundOpacity).toBe(1)
    expect(normalized.outlineWidth).toBe(24)
    expect(normalized.shadowBlur).toBe(0)
    expect(normalized.lineHeight).toBe(3)
    expect(normalized.letterSpacing).toBe(40)
    expect(normalized.padding).toBe(0)
    expect(normalized.boxWidth).toBe(0.05)
    expect(normalized.safeMargin).toBe(0.25)
    expect(normalized.align).toBe('center')
    expect(normalized.verticalAlign).toBe('bottom')
    expect(normalized.fontWeight).toBe('bold')
    expect(TEXT_STYLE_PRESETS.length).toBeGreaterThanOrEqual(4)
    expect(applyTextStylePreset(normalized, 'subtitle-yellow')).toMatchObject({
      color: '#ffe45c',
      align: 'center',
    })
    expect(applyTextStylePreset(normalized, 'missing')).toEqual(normalized)
    expect(TEXT_ANIMATION_PRESETS.map((preset) => preset.id)).toEqual([
      'none',
      'fade-in',
      'slide-up',
      'pop-in',
      'typewriter',
    ])
    expect(normalizeTextAnimation({ preset: 'bad', durationSec: 99 })).toEqual({
      preset: 'none',
      durationSec: 10,
    })
    expect(
      resolveTextAnimationFrame({ preset: 'typewriter', durationSec: 1 }, 0.5, '你好世界'),
    ).toEqual({ alpha: 1, scale: 1, offsetYRatio: 0, visibleChars: 2 })
    expect(resolveTextAnimationFrame({ preset: 'fade-in', durationSec: 1 }, 0.2, 'A').alpha).toBeLessThan(1)
    expect(
      normalizeTextClipData({
        content: 'Hello',
        translation: '你好',
        showTranslation: true,
        animation: { preset: 'slide-up', durationSec: 0.8 },
      }),
    ).toMatchObject({
      translation: '你好',
      showTranslation: true,
      animation: { preset: 'slide-up', durationSec: 0.8 },
    })
    expect(normalizeTextClipData({ content: 'A\r\nB', style: {}, role: 'text' })).toMatchObject({
      content: 'A\nB',
      role: 'text',
    })
  })

  it('parses and serializes SRT with malformed entries reported', () => {
    const srt = [
      '1',
      '00:00:01,000 --> 00:00:02,500',
      'Hello',
      'World',
      '',
      '2',
      '00:00:03,000 --> 00:00:04,000',
      '你好',
      '',
      '3',
      'bad timing',
      'ignored',
      '',
    ].join('\n')
    const parsed = parseSrt(srt)
    expect(parsed.format).toBe('srt')
    expect(parsed.errors).toHaveLength(1)
    expect(parsed.cues).toEqual([
      { startSec: 1, endSec: 2.5, text: 'Hello\nWorld' },
      { startSec: 3, endSec: 4, text: '你好' },
    ])
    const serialized = serializeSrt(parsed.cues)
    expect(serialized).toContain('1\n00:00:01,000 --> 00:00:02,500\nHello\nWorld')
    expect(parseSrt(serialized).cues).toEqual(parsed.cues)
    expect(formatSrtTimestamp(3661.234)).toBe('01:01:01,234')
    expect(
      parseSrt('1\n00:00:05,000 --> 00:00:04,000\nbad\n\n2\n00:00:00,000 --> 00:00:01,000\n\n').errors,
    ).toEqual([
      '第 1 段：结束时间必须大于开始时间',
      '第 2 段文本为空',
    ])
  })

  it('parses and serializes VTT, skipping NOTE/STYLE blocks and requiring WEBVTT header', () => {
    const vtt = [
      'WEBVTT - demo',
      '',
      'NOTE comment block',
      'ignored',
      '',
      'cue-1',
      '00:00:00.500 --> 00:00:01.000 align:start position:10%',
      '<b>Hello</b>',
      '',
      '00:01.200 --> 00:02.000',
      'World',
      '',
    ].join('\n')
    const parsed = parseVtt(vtt)
    expect(parsed.errors).toEqual([])
    expect(parsed.cues).toEqual([
      { startSec: 0.5, endSec: 1, text: 'Hello' },
      { startSec: 1.2, endSec: 2, text: 'World' },
    ])
    const serialized = serializeVtt(parsed.cues)
    expect(serialized.startsWith('WEBVTT\n\n')).toBe(true)
    expect(parseVtt(serialized).cues).toEqual(parsed.cues)
    expect(formatVttTimestamp(0.5)).toBe('00:00:00.500')
    expect(parseVtt('00:00:01.000 --> 00:00:02.000\nbad').errors[0]).toContain('WEBVTT')
    expect(serializeVtt([])).toBe('WEBVTT\n')
  })

  it('infers format and extracts subtitle cues from text clips', () => {
    expect(inferSubtitleFormat('a.srt')).toBe('srt')
    expect(inferSubtitleFormat('a.vtt')).toBe('vtt')
    expect(inferSubtitleFormat('a.txt', 'WEBVTT\n\n')).toBe('vtt')
    expect(inferSubtitleFormat('a.txt', '1\n00:00:00,000 --> 00:00:01,000\na')).toBe('srt')
    expect(parseSubtitleContent('x.vtt', 'WEBVTT\n\n').format).toBe('vtt')
    expect(
      textClipsToSubtitleCues([
        { kind: 'text', startTime: 2, duration: 1, text: { content: 'B' } },
        { kind: 'video', startTime: 0, duration: 4 },
        { kind: 'text', startTime: 0, duration: 1.5, text: { content: 'A' } },
      ]),
    ).toEqual([
      { startSec: 0, endSec: 1.5, text: 'A' },
      { startSec: 2, endSec: 3, text: 'B' },
    ])
  })

  it('edits subtitle clips, styles, presets, batch apply, import and split/trim/move', () => {
    const track = createVisualTrack(0, '字幕 1', 'subtitle')
    let state = { canvas: createDefaultCanvas(), tracks: [track], clips: [] as ReturnType<typeof createVisualClip>[] }
    const added = addSubtitleClip(state, {
      trackId: track.id,
      startFrame: 0,
      durationFrames: 60,
      content: 'First',
    })
    expect(added.changed).toBe(true)
    const firstId = added.createdClipIds![0]!
    state = added.state
    expect(state.clips[0]).toMatchObject({
      kind: 'text',
      mediaId: '',
      text: { content: 'First', role: 'subtitle' },
    })
    const second = addSubtitleClip(state, {
      trackId: track.id,
      startFrame: 90,
      durationFrames: 30,
      content: 'Second',
    })
    const secondId = second.createdClipIds![0]!
    state = second.state
    const contentUpdated = setTextClipContent(state, firstId, 'Edited\nLine')
    expect(contentUpdated.changed).toBe(true)
    state = contentUpdated.state
    expect(state.clips.find((clip) => clip.id === firstId)?.text?.content).toBe('Edited\nLine')
    const styleUpdated = setTextClipStyle(state, firstId, {
      color: '#ffee00',
      fontSize: 72,
      align: 'left',
      backgroundOpacity: 0,
    })
    expect(styleUpdated.changed).toBe(true)
    state = styleUpdated.state
    expect(state.clips.find((clip) => clip.id === firstId)?.text?.style).toMatchObject({
      color: '#ffee00',
      fontSize: 72,
      align: 'left',
      backgroundOpacity: 0,
    })
    const preset = applyTextStylePresetToClip(state, firstId, 'text-title')
    expect(preset.changed).toBe(true)
    state = preset.state
    expect(state.clips.find((clip) => clip.id === firstId)?.text?.style).toMatchObject({
      fontSize: 96,
      verticalAlign: 'top',
    })
    // 改回自定义后批量应用到全部
    state = setTextClipStyle(state, firstId, { color: '#ff0000' }).state
    const appliedAll = applyTextStyleToAllTextClips(state, firstId)
    expect(appliedAll.changed).toBe(true)
    expect(appliedAll.affectedClipIds).toEqual([secondId])
    state = appliedAll.state
    expect(state.clips.find((clip) => clip.id === secondId)?.text?.style.color).toBe('#ff0000')

    const imported = importSubtitleCues(state, [
      { startSec: 5, endSec: 6, text: 'Imported A' },
      { startSec: 6.2, endSec: 7.4, text: 'Imported B' },
    ])
    expect(imported.changed).toBe(true)
    expect(imported.createdClipIds).toHaveLength(2)
    state = imported.state
    expect(state.clips.filter((clip) => clip.kind === 'text')).toHaveLength(4)

    const videoTrack = createVisualTrack(1, '视频 1', 'video')
    state = { ...state, tracks: [...state.tracks, videoTrack] }
    expect(moveVisualClip(state, { clipId: firstId, targetTrackId: videoTrack.id })).toMatchObject({
      changed: false,
      warning: '文本/字幕片段只能移动到字幕轨',
    })
    expect(
      addVisualClip(state, {
        trackId: track.id,
        mediaId: 'm_video',
        kind: 'video',
        startFrame: 200,
        durationFrames: 10,
      }),
    ).toMatchObject({ changed: false, warning: '字幕轨只能添加文本片段' })
    const split = splitVisualClip(state, firstId, 30)
    expect(split.changed).toBe(true)
    expect(split.state.clips.find((clip) => clip.id === firstId)?.sourceIn).toBe(0)
    expect(split.state.clips.find((clip) => clip.id !== firstId && clip.startTime === 1)?.sourceIn).toBe(0)

    // 新建字幕轨含自动创建轨道
    const noTrackState = { canvas: createDefaultCanvas(), tracks: [], clips: [] as ReturnType<typeof createVisualClip>[] }
    const autoTrack = addVisualTrack(noTrackState, { kind: 'subtitle' })
    expect(autoTrack.changed).toBe(true)
    expect(autoTrack.state.tracks[0]).toMatchObject({ kind: 'subtitle' })
    const autoClip = addSubtitleClip(noTrackState, { startFrame: 0, content: 'Auto' })
    expect(autoClip.createdTrackId).toBeTruthy()
    expect(autoClip.state.tracks[0]?.kind).toBe('subtitle')
    expect(autoClip.state.clips[0]?.kind).toBe('text')
    expect(
      addVisualClip(autoClip.state, {
        trackId: autoClip.createdTrackId!,
        mediaId: 'm',
        kind: 'image',
        startFrame: 10,
        durationFrames: 5,
      }),
    ).toMatchObject({ changed: false })
  })

  it('evaluates text layers and renders text through Canvas2D drawing path', () => {
    const state = baseState()
    const project = {
      canvas: state.canvas,
      visualTracks: state.tracks,
      visualClips: state.clips,
      media: {} as Record<string, SourceMedia>,
    }
    const active = evaluateVisualLayers(project, 1)
    expect(active).toHaveLength(1)
    expect(active[0]).toMatchObject({
      kind: 'text',
      missingMedia: false,
      sourceTimeSec: 0,
      text: { content: 'Hello\nWorld' },
    })
    expect(active[0]!.geo?.sourceWidth).toBe(state.canvas.width)
    expect(evaluateVisualLayers(project, 3)).toHaveLength(0)
    expect(projectNeedsCanvas2D(project)).toBe(true)

    const fillText = vi.fn()
    const strokeText = vi.fn()
    const fillRect = vi.fn()
    const fakeCtx = {
      canvas: { width: 1920, height: 1080 },
      save: vi.fn(),
      restore: vi.fn(),
      setTransform: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fillRect,
      fillText,
      strokeText,
      measureText: vi.fn((text: string) => ({ width: text.length * 20 })),
      transform: vi.fn(),
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      filter: 'none',
      font: '',
      textBaseline: '',
      textAlign: '',
      fillStyle: '',
      strokeStyle: '',
      lineJoin: '',
      lineWidth: 1,
      shadowColor: '',
      shadowBlur: 0,
      shadowOffsetY: 0,
    } as unknown as CanvasRenderingContext2D
    drawTextLayerWithCanvas2D(fakeCtx, active[0]!, active[0]!.text!, 1, 1, 1920, 1080)
    expect(fillRect).toHaveBeenCalled()
    expect(fillText).toHaveBeenCalledTimes(2)
    expect(fillText.mock.calls[0]![0]).toBe('Hello')
    expect(fillText.mock.calls[1]![0]).toBe('World')
    // 描边场景
    const stroked = {
      ...state,
      clips: [
        {
          ...state.clips[0]!,
          text: createDefaultTextClipData('Outline', {
            style: normalizeTextStyle({ outlineWidth: 3, backgroundOpacity: 0, shadow: false }),
          }),
        },
      ],
    }
    const strokedLayer = evaluateVisualLayers(
      { canvas: state.canvas, visualTracks: state.tracks, visualClips: stroked.clips },
      1,
    )[0]!
    const strokeSpy = vi.fn()
    const ctx2 = {
      ...(fakeCtx as unknown as Record<string, unknown>),
      strokeText: strokeSpy,
    } as unknown as CanvasRenderingContext2D
    drawTextLayerWithCanvas2D(ctx2, strokedLayer, strokedLayer.text!, 1, 1, 1920, 1080)
    expect(strokeSpy).toHaveBeenCalledWith('Outline', expect.any(Number), expect.any(Number))
  })

  it('persists schema v14 text tracks/clips and roundtrips with v13 compatibility', () => {
    const state = baseState()
    const project = createProject()
    project.visualTracks = state.tracks
    project.visualClips = state.clips.map((clip) => ({
      ...clip,
      text: {
        ...clip.text!,
        style: normalizeTextStyle({ color: '#ffee00', fontSize: 64 }),
      },
    }))
    const persisted = toPersisted(project, {})
    expect(persisted.version).toBe(14)
    expect(persisted.visualTracks?.[0]?.kind).toBe('subtitle')
    expect(persisted.visualTracks?.[0]?.clips[0]).toMatchObject({
      kind: 'text',
      mediaId: '',
      text: { content: 'Hello\nWorld', style: expect.objectContaining({ color: '#ffee00', fontSize: 64 }) },
    })
    const loaded = fromPersisted(persisted, {})
    expect(loaded.project.visualTracks[0]?.kind).toBe('subtitle')
    expect(loaded.project.visualClips[0]).toMatchObject({
      kind: 'text',
      mediaId: '',
      text: { content: 'Hello\nWorld', style: expect.objectContaining({ color: '#ffee00', fontSize: 64 }) },
    })
    // R2-C：转写文档随工程持久化并规范化
    project.transcripts = [
      {
        id: 'tr_roundtrip',
        mediaId: 'm_video',
        provider: '本地模拟',
        createdAt: 123456,
        segments: [{ id: 'seg_1', startSec: 0.1, endSec: 1.2, text: '转写文本' }],
      },
    ]
    const withTranscript = toPersisted(project, {})
    expect(withTranscript.version).toBe(14)
    expect(withTranscript.transcripts).toHaveLength(1)
    const loadedWithTranscript = fromPersisted(withTranscript, {})
    expect(loadedWithTranscript.project.transcripts?.[0]).toMatchObject({
      id: 'tr_roundtrip',
      mediaId: 'm_video',
      segments: [{ id: 'seg_1', startSec: 0.1, endSec: 1.2, text: '转写文本' }],
    })
    // v13 旧工程加载自动迁移到 v14（无文本片段）
    const v13 = { ...persisted, version: 13, visualTracks: [] }
    const migrated = fromPersisted(v13 as unknown as typeof persisted, {})
    expect(migrated.project.visualTracks).toEqual([])
    expect(migrated.project.visualClips).toEqual([])
  })

  it('merges subtitle clips, find-replaces text and nudges clip times', () => {
    const state = baseState()
    const second = createVisualClip({
      id: 'text2',
      trackId: state.tracks[0]!.id,
      kind: 'text',
      name: 'World',
      startTime: 2,
      duration: 1,
      text: createDefaultTextClipData('World\nLine', {
        style: normalizeTextStyle({ color: '#ff0000' }),
      }),
    })
    const withTwo = { ...state, clips: [...state.clips, second] }
    const replaced = replaceTextClipContents(withTwo, 'World', 'Mondo')
    expect(replaced.changed).toBe(true)
    expect(replaced.affectedClipIds).toEqual(['text1', 'text2'])
    expect(replaced.state.clips.find((clip) => clip.id === 'text1')?.text?.content).toBe(
      'Hello\nMondo',
    )
    expect(replaced.state.clips.find((clip) => clip.id === 'text2')?.text?.content).toBe(
      'Mondo\nLine',
    )
    expect(replaceTextClipContents(withTwo, '', 'x').changed).toBe(false)

    const merged = mergeTextClips(withTwo, ['text1', 'text2'])
    expect(merged.changed).toBe(true)
    expect(merged.removedClipIds).toEqual(['text1', 'text2'])
    expect(merged.createdClipIds).toHaveLength(1)
    const mergedClip = merged.state.clips.find((clip) => clip.id === merged.createdClipIds![0])!
    expect(mergedClip).toMatchObject({
      kind: 'text',
      startTime: 0,
      duration: 3,
      text: { content: 'Hello\nWorld\nWorld\nLine' },
    })
    expect(merged.state.clips).toHaveLength(1)
    expect(mergeTextClips(withTwo, ['text1']).changed).toBe(false)

    const nudged = nudgeVisualClips(state, ['text1'], 30)
    expect(nudged.changed).toBe(true)
    expect(nudged.state.clips[0]?.startTime).toBe(1)
    expect(nudgeVisualClips(state, [], 1).changed).toBe(false)

    // 合并范围内存在未选中片段时拒绝
    const blocking = createVisualClip({
      id: 'text3',
      trackId: state.tracks[0]!.id,
      kind: 'text',
      name: 'Blocking',
      startTime: 1,
      duration: 0.5,
      text: createDefaultTextClipData('Blocking'),
    })
    const blockedState = { ...state, clips: [...state.clips, blocking] }
    expect(mergeTextClips(blockedState, ['text1']).changed).toBe(false)
    expect(mergeTextClips(blockedState, ['text1', 'text3']).changed).toBe(true)
  })
})
