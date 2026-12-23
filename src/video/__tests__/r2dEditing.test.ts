import { describe, expect, it } from 'vitest'
import { createDefaultCanvas, createVisualClip, createVisualTrack, type SourceMedia } from '../model'
import { TRANSITION_PRESETS } from '../editingModel'
import {
  applyTextTemplateToClip,
  setTextClipMeta,
  slipVisualClip,
} from '../timelineOps'
import { getResolvedAnimatableValue, resolveMaskPathAtTime } from '../animation'
import { computeScopeFromRgba, scopeChannelPolyline, scopeHistogramPolyline } from '../scope'
import {
  applyVisualEffectPreset,
  setVisualClipExtraMasks,
} from '../timelineOps'
import {
  buildMulticamSegments,
  normalizeMulticamSwitches,
  upsertMulticamSwitch,
  type MulticamSource,
} from '../multicam'
import {
  parseVisualEffectPresetPackage,
  serializeVisualEffectPresetPackage,
} from '../visualPresetPackage'
import { normalizeVisualMask } from '../editingModel'
import { evaluateVisualLayers } from '../evaluate'
import { projectNeedsCanvas2D } from '../compositingPolicy'
import { createDefaultColorGrading } from '../colorGrading'
import { fromPersisted, toPersisted } from '../../project/schema'
import { createProject } from '../../audio/Clip'
import {
  parseTextStyleTemplatePackage,
  serializeTextStyleTemplatePackage,
  createDefaultTextClipData,
  normalizeTextStyle,
} from '../textModel'

describe('R2-D2/D3/D4 editing, transition presets, templates and keyword rules', () => {
  it('exposes serializable transition presets', () => {
    expect(TRANSITION_PRESETS.length).toBeGreaterThanOrEqual(5)
    expect(TRANSITION_PRESETS.map((item) => item.transition.type)).toEqual(
      expect.arrayContaining(['dissolve', 'wipe', 'slide', 'zoom', 'rotate']),
    )
    for (const preset of TRANSITION_PRESETS) {
      expect(preset.transition.durationSec).toBeGreaterThan(0.05)
      expect(JSON.parse(JSON.stringify(preset.transition))).toEqual(preset.transition)
    }
  })

  it('slips the video source in point within available media range', () => {
    const track = createVisualTrack(0, '视频', 'video')
    const clip = createVisualClip({
      id: 'v1',
      trackId: track.id,
      kind: 'video',
      name: 'clip.mp4',
      mediaId: 'm1',
      startTime: 0,
      duration: 1.5,
      sourceIn: 0,
    })
    const media: Record<string, SourceMedia> = {
      m1: {
        id: 'm1',
        name: 'clip.mp4',
        file: 'media/m1.mp4',
        kind: 'video',
        duration: 5,
        sampleRate: 48000,
        channels: 2,
        video: { width: 640, height: 360, durationSec: 5, hasAudio: false },
      },
    }
    const state = { canvas: createDefaultCanvas(), tracks: [track], clips: [clip] }
    const slipped = slipVisualClip(state, clip.id, 1.2, media)
    expect(slipped.changed).toBe(true)
    expect(slipped.state.clips[0]?.sourceIn).toBeCloseTo(1.2, 3)
    const clamped = slipVisualClip(state, clip.id, 99, media)
    expect(clamped.state.clips[0]?.sourceIn).toBeCloseTo(3.5, 3)
    expect(clamped.warning).toMatch(/限制/)
    expect(slipVisualClip(state, clip.id, 0, media).changed).toBe(false)
    expect(slipVisualClip(state, clip.id, 1, undefined).changed).toBe(false)
  })

  it('animates mask geometry/feather keyframes with existing animation evaluation', () => {
    const track = createVisualTrack(0, '视频', 'video')
    const clip = createVisualClip({
      id: 'm1',
      trackId: track.id,
      kind: 'image',
      name: 'image',
      mediaId: 'img',
      startTime: 0,
      duration: 2,
      mask: {
        shape: 'ellipse',
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        rotation: 0,
        feather: 0,
        expansion: 0,
        invert: false,
      },
      animations: [
        {
          property: 'mask.feather',
          keyframes: [
            { timeSec: 0, value: 0, interpolation: 'linear' },
            { timeSec: 1, value: 0.5, interpolation: 'linear' },
          ],
        },
        {
          property: 'mask.x',
          keyframes: [
            { timeSec: 0, value: 0, interpolation: 'linear' },
            { timeSec: 2, value: 0.4, interpolation: 'linear' },
          ],
        },
      ],
    })
    expect(getResolvedAnimatableValue(clip, 'mask.feather', 0.5)).toBeCloseTo(0.25, 4)
    expect(getResolvedAnimatableValue(clip, 'mask.x', 1)).toBeCloseTo(0.2, 4)
  })

  it('supports multi-mask combination, pen path keyframes and color scopes/presets', () => {
    const mask = normalizeVisualMask({
      shape: 'pen',
      points: [
        { x: 0.2, y: 0.2 },
        { x: 0.8, y: 0.2 },
        { x: 0.8, y: 0.8 },
        { x: 0.2, y: 0.8 },
      ],
      pathKeyframes: [
        {
          timeSec: 0,
          points: [
            { x: 0.2, y: 0.2 },
            { x: 0.8, y: 0.2 },
            { x: 0.8, y: 0.8 },
            { x: 0.2, y: 0.8 },
          ],
        },
        {
          timeSec: 2,
          points: [
            { x: 0.4, y: 0.4 },
            { x: 1, y: 0.4 },
            { x: 1, y: 1 },
            { x: 0.4, y: 1 },
          ],
        },
      ],
    })!
    const mid = resolveMaskPathAtTime(mask, 1)
    expect(mid.points?.[0]).toMatchObject({ x: 0.3, y: 0.3 })
    expect(mid.points?.[2]).toMatchObject({ x: 0.9, y: 0.9 })

    const track = createVisualTrack(0, '视频', 'video')
    const clip = createVisualClip({
      id: 'mm1',
      trackId: track.id,
      kind: 'image',
      name: 'image',
      mediaId: 'img',
      startTime: 0,
      duration: 1,
      mask,
      extraMasks: [
        {
          shape: 'ellipse',
          x: 0.5,
          y: 0.5,
          width: 0.4,
          height: 0.4,
          rotation: 0,
          feather: 0,
          expansion: 0,
          invert: false,
          combine: 'subtract',
        },
      ],
    })
    const state = { canvas: createDefaultCanvas(), tracks: [track], clips: [clip] }
    const layers = evaluateVisualLayers(
      { canvas: state.canvas, visualTracks: [track], visualClips: [clip], media: {} },
      0.5,
    )
    expect(layers[0]?.extraMasks?.[0]).toMatchObject({ combine: 'subtract' })
    const changed = setVisualClipExtraMasks(state, 'mm1', [])
    expect(changed.changed).toBe(true)
    expect(changed.state.clips[0]?.extraMasks).toBeUndefined()

    const scope = computeScopeFromRgba(
      new Uint8ClampedArray([
        255, 0, 0, 255, 0, 255, 0, 255,
        0, 0, 255, 255, 255, 255, 255, 255,
      ]),
      2,
      2,
      8,
    )
    expect(scope.histogram.reduce((sum, item) => sum + item, 0)).toBe(4)
    expect(scope.waveform).toHaveLength(8)
    expect(scope.rgbParade.red).toHaveLength(8)
    expect(scope.rgbParade.green).toHaveLength(8)
    expect(scope.rgbParade.blue).toHaveLength(8)
    expect(scope.vectorscope.length).toBeGreaterThan(0)
    expect(scope.averageLuma).toBeGreaterThan(0)
    expect(scopeHistogramPolyline(scope.histogram)).toContain(',')
    expect(scopeChannelPolyline(scope.rgbParade.red)).toContain(',')

    const presetJson = serializeVisualEffectPresetPackage([
      {
        name: '测试调色',
        filters: { contrast: 0.2 },
        colorGrading: {
          ...createDefaultColorGrading(),
          hsl: { hue: 30, saturation: 0.2, lightness: 0.1 },
        },
        transition: {
          type: 'zoom',
          placement: 'in',
          durationSec: 0.5,
          direction: 'left',
          easing: 'easeOut',
        },
      },
    ])
    const parsedPreset = parseVisualEffectPresetPackage(presetJson)
    expect(parsedPreset.ok).toBe(true)
    expect(parsedPreset.presets[0]?.name).toBe('测试调色')
    const applied = applyVisualEffectPreset(state, 'mm1', parsedPreset.presets[0]!)
    expect(applied.changed).toBe(true)
    expect(applied.state.clips[0]?.filters?.contrast).toBeCloseTo(0.2, 4)
    expect(applied.state.clips[0]?.transition?.type).toBe('zoom')
    expect(parseVisualEffectPresetPackage('{}').ok).toBe(false)
  })

  it('plans manual multicam switching segments with switch points and source limits', () => {
    const sources: MulticamSource[] = [
      { id: 'a', name: 'camA', mediaId: 'ma', durationSec: 4, sourceInSec: 0 },
      { id: 'b', name: 'camB', mediaId: 'mb', durationSec: 3, sourceInSec: 1 },
    ]
    let switches = normalizeMulticamSwitches([], 2, 4)
    expect(switches).toEqual([{ timeSec: 0, sourceIndex: 0 }])
    switches = upsertMulticamSwitch(switches, 1.5, 1, 2, 4)
    switches = upsertMulticamSwitch(switches, 2.5, 0, 2, 4)
    expect(switches.map((item) => [item.timeSec, item.sourceIndex])).toEqual([
      [0, 0],
      [1.5, 1],
      [2.5, 0],
    ])
    const segments = buildMulticamSegments(sources, switches)
    expect(segments).toHaveLength(3)
    expect(segments[0]).toMatchObject({ sourceIndex: 0, startSec: 0, durationSec: 1.5 })
    expect(segments[1]).toMatchObject({ sourceIndex: 1, startSec: 1.5, durationSec: 0.5 })
    expect(segments[1]?.sourceInSec).toBeCloseTo(2.5, 3)
    expect(segments[2]).toMatchObject({ sourceIndex: 0, startSec: 2.5, durationSec: 1.5 })
    expect(buildMulticamSegments([], switches)).toEqual([])
  })

  it('exports/imports subtitle style templates and stores keyword highlight rules', () => {
    const json = serializeTextStyleTemplatePackage([
      {
        name: '品牌黄字',
        style: normalizeTextStyle({ color: '#ffe45c', fontSize: 60, outlineWidth: 3 }),
        animation: { preset: 'slide-up', durationSec: 0.6 },
        keywords: 'Mondo，首播',
        keywordColor: '#00ffcc',
      },
    ])
    const parsed = parseTextStyleTemplatePackage(json)
    expect(parsed.ok).toBe(true)
    expect(parsed.templates[0]).toMatchObject({
      name: '品牌黄字',
      style: { color: '#ffe45c', fontSize: 60 },
      animation: { preset: 'slide-up', durationSec: 0.6 },
      keywords: 'Mondo，首播',
      keywordColor: '#00ffcc',
    })
    expect(parseTextStyleTemplatePackage('{"kind":"bad"}').ok).toBe(false)
    expect(parseTextStyleTemplatePackage('not json').ok).toBe(false)

    const track = createVisualTrack(0, '字幕', 'subtitle')
    const clip = createVisualClip({
      id: 't1',
      trackId: track.id,
      kind: 'text',
      name: '测试',
      startTime: 0,
      duration: 2,
      text: createDefaultTextClipData('Mondo 首播'),
    })
    const state = { canvas: createDefaultCanvas(), tracks: [track], clips: [clip] }
    const meta = setTextClipMeta(state, 't1', {
      keywords: 'Mondo,首播',
      keywordColor: '#00ff00',
      translation: 'Mondo Premiere',
      showTranslation: true,
    })
    expect(meta.changed).toBe(true)
    expect(meta.state.clips[0]?.text).toMatchObject({
      keywords: 'Mondo,首播',
      keywordColor: '#00ff00',
      translation: 'Mondo Premiere',
      showTranslation: true,
    })
    const applied = applyTextTemplateToClip(meta.state, 't1', parsed.templates[0]!)
    expect(applied.changed).toBe(true)
    expect(applied.state.clips[0]?.text).toMatchObject({
      style: { color: '#ffe45c', fontSize: 60 },
      animation: { preset: 'slide-up', durationSec: 0.6 },
      keywords: 'Mondo，首播',
      keywordColor: '#00ffcc',
    })
    expect(applyTextTemplateToClip(applied.state, 't1', parsed.templates[0]!).changed).toBe(false)
  })
})
