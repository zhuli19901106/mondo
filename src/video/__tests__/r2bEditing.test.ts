import { describe, expect, it } from 'vitest'
import {
  createVisualClip,
  createVisualTrack,
  createDefaultCanvas,
  normalizeVisualClip,
} from '../model'
import {
  BLEND_MODES,
  VISUAL_FILTER_PRESETS,
  applyVisualFilterPreset,
  buildCanvasFilterString,
  canvasBlendMode,
  normalizeAnimations,
  normalizeKeyframe,
  normalizeSpeedCurve,
  normalizeVisualChromaKey,
  normalizeVisualFilters,
  normalizeVisualMask,
  normalizeVisualTransition,
  parseHexColor,
} from '../editingModel'
import {
  evaluateBezier,
  evaluateKeyframes,
  getClipAnimatableValue,
  getResolvedAnimatableValue,
  resolveVisualClipAtTime,
} from '../animation'
import {
  clampKeyframeValue,
  collectKeyframeClipboard,
  dragKeyframes,
  ensureKeyframeIds,
  getAnimatablePropertyMeta,
  pasteKeyframesAt,
  resolveKeyframeCurveRange,
  sampleKeyframeCurve,
  snapKeyframeTimeToFrame,
  withUpdatedKeyframe,
} from '../keyframeEditor'
import { evaluateVisualLayers, computeLayerGeometry } from '../evaluate'
import {
  applyVisualClipFilterPreset,
  clearVisualAnimations,
  removeVisualKeyframe,
  removeVisualSpeedKeyframe,
  setVisualClipAudioDucking,
  setVisualClipBlendMode,
  setVisualClipChromaKey,
  setVisualClipFilters,
  setVisualClipMask,
  setVisualClipSpeed,
  setVisualClipSpeedCurve,
  setVisualAnimationKeyframes,
  setVisualClipTransition,
  splitVisualClip,
  trimVisualClipEnd,
  upsertVisualKeyframe,
  upsertVisualSpeedKeyframe,
} from '../timelineOps'
import { sourceTimeAt } from '../timebase'
import {
  averageSpeedOfClip,
  clampSpeedValue,
  integrateClipSpeed,
  sampleSpeedCurve,
  sliceSpeedCurve,
  speedAtLocalTime,
} from '../speedCurve'
import { mapVisualToExtractedAudio } from '../linkedAudio'
import { projectNeedsCanvas2D } from '../compositingPolicy'
import { createProject, createTrack } from '../../audio/Clip'
import { fromPersisted, toPersisted } from '../../project/schema'
import type { SourceMedia } from '../model'

function visualState() {
  const track = createVisualTrack(0, 'Main')
  const clip = createVisualClip({
    id: 'vc1',
    trackId: track.id,
    kind: 'video',
    name: 'clip.mp4',
    mediaId: 'mv',
    startTime: 0,
    duration: 2,
  })
  return { state: { canvas: createDefaultCanvas(), tracks: [track], clips: [clip] }, track, clip }
}

const videoMedia: SourceMedia = {
  id: 'mv',
  name: 'clip.mp4',
  file: 'media/mv.mp4',
  kind: 'video',
  duration: 4,
  sampleRate: 48000,
  channels: 2,
  storage: 'managed',
  video: { width: 640, height: 360, hasAudio: true, durationSec: 4 },
}

describe('R2-B editing model and animation pure helpers', () => {
  it('normalizes filters, presets, blend modes, transition/mask/chroma/keyframes', () => {
    expect(normalizeVisualFilters({ brightness: 2, contrast: -2, blur: 100, vignette: 3 })).toMatchObject({
      brightness: 1,
      contrast: -1,
      blur: 50,
      vignette: 1,
      grain: 0,
    })
    expect(VISUAL_FILTER_PRESETS.length).toBeGreaterThanOrEqual(7)
    expect(applyVisualFilterPreset('mono')).toMatchObject({ saturation: -1, contrast: 0.12 })
    expect(applyVisualFilterPreset('missing')).toEqual(normalizeVisualFilters({}))
    expect(buildCanvasFilterString({ ...normalizeVisualFilters({}), brightness: 0.2, contrast: 0.1, saturation: -0.5, blur: 2 })).toContain('brightness')
    expect(canvasBlendMode('multiply')).toBe('multiply')
    expect(canvasBlendMode('add')).toBe('lighter')
    expect(BLEND_MODES).toContain('screen')
    expect(normalizeVisualTransition({ type: 'wipe', durationSec: 99, direction: 'up' })).toEqual({
      type: 'wipe',
      placement: 'in',
      durationSec: 10,
      direction: 'up',
      easing: 'linear',
    })
    expect(normalizeVisualTransition({ type: 'dissolve', durationSec: 0 })).toBeUndefined()
    expect(normalizeVisualMask({ shape: 'ellipse', x: -2, width: 0.5, feather: 2, invert: true })).toMatchObject({
      shape: 'ellipse',
      x: -1,
      width: 0.5,
      feather: 1,
      invert: true,
    })
    expect(normalizeVisualMask({ shape: 'pen', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] })?.points).toHaveLength(3)
    expect(normalizeVisualMask({ shape: 'nope' })).toBeUndefined()
    expect(normalizeVisualChromaKey({ color: 'red', similarity: 2, spill: -1 })).toMatchObject({
      color: '#00ff00',
      similarity: 1,
      spill: 0,
    })
    expect(parseHexColor('#ff8000')).toEqual({ r: 1, g: 128 / 255, b: 0 })
    expect(parseHexColor('bad')).toBeNull()
    expect(normalizeKeyframe({ timeSec: -1, value: 2, interpolation: 'bezier', bezier: [0.2, 0.1, 0.8, 0.9] })).toMatchObject({
      timeSec: 0,
      value: 2,
      interpolation: 'bezier',
    })
    const tracks = normalizeAnimations([
      { property: 'transform.opacity', keyframes: [{ timeSec: 1, value: 0.5 }] },
      { property: 'audio.gain', keyframes: [{ timeSec: 0, value: 1 }] },
      { property: 'bad.prop', keyframes: [{ timeSec: 0, value: 1 }] },
    ])
    expect(tracks?.map((t) => t.property)).toEqual(['transform.opacity', 'audio.gain'])
  })

  it('evaluates keyframe interpolation, bezier easing and animated clip state', () => {
    expect(evaluateKeyframes([], 1)).toBeUndefined()
    const kfs = [
      { timeSec: 0, value: 0, interpolation: 'linear' as const },
      { timeSec: 2, value: 10, interpolation: 'hold' as const },
      { timeSec: 4, value: 20, interpolation: 'bezier' as const, bezier: [0.25, 0.1, 0.25, 1] as [number, number, number, number] },
    ]
    expect(evaluateKeyframes(kfs, -1)).toBe(0)
    expect(evaluateKeyframes(kfs, 1)).toBe(5)
    expect(evaluateKeyframes(kfs, 3)).toBe(10)
    expect(evaluateKeyframes(kfs, 4)).toBe(20)
    expect(evaluateBezier(0.5, [0.25, 0.1, 0.25, 1])).toBeGreaterThan(0.5)
    const clip = createVisualClip({
      id: 'vc',
      trackId: 't',
      kind: 'video',
      name: 'v',
      mediaId: 'mv',
      duration: 2,
      transform: { x: 0, opacity: 1 },
      filters: { brightness: 0 },
      animations: [
        {
          property: 'transform.x',
          keyframes: [
            { timeSec: 0, value: 0, interpolation: 'linear' },
            { timeSec: 2, value: 200, interpolation: 'linear' },
          ],
        },
        {
          property: 'filters.brightness',
          keyframes: [
            { timeSec: 0, value: 0, interpolation: 'linear' },
            { timeSec: 2, value: 0.5, interpolation: 'linear' },
          ],
        },
        {
          property: 'transform.opacity',
          keyframes: [
            { timeSec: 0, value: 0.2, interpolation: 'linear' },
            { timeSec: 2, value: 1, interpolation: 'linear' },
          ],
        },
      ],
    })
    const resolved = resolveVisualClipAtTime(clip, 1)
    expect(resolved.transform.x).toBeCloseTo(100, 6)
    expect(resolved.transform.opacity).toBeCloseTo(0.6, 6)
    expect(resolved.filters.brightness).toBeCloseTo(0.25, 6)
    expect(getClipAnimatableValue(clip, 'transform.opacity')).toBe(1)
    expect(getClipAnimatableValue(clip, 'filters.brightness')).toBe(0)
  })

  it('edits keyframe curves with frame snapping, property ranges and resolved values', () => {
    expect(getAnimatablePropertyMeta('transform.opacity')).toMatchObject({
      min: 0,
      max: 1,
      range: 'fixed',
    })
    expect(getAnimatablePropertyMeta('unknown.prop').range).toBe('auto')
    expect(snapKeyframeTimeToFrame(0.333, 30)).toBeCloseTo(0.3333, 4)
    expect(snapKeyframeTimeToFrame(0.52, 30)).toBeCloseTo(0.5333, 4)
    expect(snapKeyframeTimeToFrame(-2, 30)).toBe(0)
    expect(snapKeyframeTimeToFrame(1.2, 0)).toBeCloseTo(1.2, 3)
    expect(clampKeyframeValue('transform.opacity', 2)).toBe(1)
    expect(clampKeyframeValue('filters.blur', -3)).toBe(0)
    expect(clampKeyframeValue('transform.opacity', Number.NaN)).toBe(0)
    expect(resolveKeyframeCurveRange('transform.opacity', [0.2, 0.8])).toEqual({
      min: 0,
      max: 1,
    })
    const autoRange = resolveKeyframeCurveRange('transform.x', [100, 200])
    expect(autoRange.min).toBeLessThan(-190)
    expect(autoRange.max).toBeGreaterThan(200)
    expect(resolveKeyframeCurveRange('transform.x', [])).toEqual({ min: 0, max: 1 })
    const samples = sampleKeyframeCurve(
      [
        { timeSec: 0, value: 0, interpolation: 'linear' },
        { timeSec: 2, value: 10, interpolation: 'hold' },
      ],
      0,
      2,
      4,
    )
    expect(samples).toHaveLength(5)
    expect(samples[2]).toEqual({ timeSec: 1, value: 5 })
    expect(samples[4]).toEqual({ timeSec: 2, value: 10 })
    expect(sampleKeyframeCurve([], 3, 2, 2)).toEqual([
      { timeSec: 0, value: 3 },
      { timeSec: 1, value: 3 },
      { timeSec: 2, value: 3 },
    ])
    const updated = withUpdatedKeyframe(
      { timeSec: 0, value: 0.1, interpolation: 'bezier', bezier: [0.2, 0.1, 0.8, 0.9] },
      { timeSec: 0.5, value: 0.4 },
    )
    expect(updated).toMatchObject({
      timeSec: 0.5,
      value: 0.4,
      interpolation: 'bezier',
      bezier: [0.2, 0.1, 0.8, 0.9],
    })
    expect(updated.bezier).not.toBe(
      [0.2, 0.1, 0.8, 0.9],
    )
    const clip = createVisualClip({
      id: 'curve-clip',
      trackId: 't',
      kind: 'video',
      name: 'curve',
      mediaId: 'mv',
      duration: 2,
      transform: { x: 0, opacity: 0.5, anchorX: 0, scale: 1, scaleX: 1, scaleY: 1, rotation: 0, y: 0, anchorY: 0.5, flipX: false, flipY: false, fit: 'contain', crop: { left: 0, top: 0, right: 0, bottom: 0 } } as never,
      animations: [
        {
          property: 'transform.opacity',
          keyframes: [
            { timeSec: 0, value: 0.2, interpolation: 'linear' },
            { timeSec: 2, value: 1, interpolation: 'linear' },
          ],
        },
      ],
    })
    expect(getResolvedAnimatableValue(clip, 'transform.opacity', 1)).toBeCloseTo(0.6, 6)
    expect(getResolvedAnimatableValue(clip, 'audio.gain', 1)).toBe(1)
    expect(getResolvedAnimatableValue(clip, 'unknown.prop', 1)).toBe(0)

    const normalizedIds = ensureKeyframeIds(
      [
        { timeSec: 0, value: 0.2, interpolation: 'linear' },
        { timeSec: 1, value: 0.8, interpolation: 'linear' },
      ],
      'test',
    )
    expect(normalizedIds.every((kf) => Boolean(kf.id))).toBe(true)
    expect(new Set(normalizedIds.map((kf) => kf.id)).size).toBe(2)
    const dragged = dragKeyframes(normalizedIds, [normalizedIds[0]!.id!], 0.5, 0.1, {
      property: 'transform.opacity',
      durationSec: 2,
      fps: 30,
    })
    expect(dragged[0]).toMatchObject({ timeSec: 0.5, value: 0.3 })
    expect(dragged[1]!.value).toBe(0.8)
    const clipboard = collectKeyframeClipboard(
      normalizedIds,
      [normalizedIds[0]!.id!],
      'transform.opacity',
    )!
    expect(clipboard.anchorTimeSec).toBe(0)
    const pasted = pasteKeyframesAt(normalizedIds, clipboard, 1.5, {
      property: 'transform.opacity',
      durationSec: 2,
      fps: 30,
    })
    expect(pasted).toHaveLength(3)
    expect(pasted.find((kf) => kf.timeSec === 1.5)?.value).toBe(0.2)
    const replaced = pasteKeyframesAt(normalizedIds, clipboard, 1, {
      property: 'transform.opacity',
      durationSec: 2,
      fps: 30,
    })
    expect(replaced).toHaveLength(2)
    expect(replaced.find((kf) => kf.timeSec === 1)?.value).toBe(0.2)
    expect(
      sampleSpeedCurve(
        [
          { timeSec: 0, value: 1, interpolation: 'linear' },
          { timeSec: 2, value: 3, interpolation: 'linear' },
        ],
        1,
        2,
        4,
      ),
    ).toHaveLength(5)

    const { state } = visualState()
    const clipId = state.clips[0]!.id
    const inserted = upsertVisualKeyframe(state, clipId, {
      property: 'transform.opacity',
      timeSec: 0,
      value: 0.25,
      interpolation: 'linear',
    })
    expect(inserted.state.clips[0]?.animations?.[0]?.keyframes[0]?.id).toBeTruthy()
    const replacedKeyframes = setVisualAnimationKeyframes(
      inserted.state,
      clipId,
      'transform.opacity',
      [
        { id: 'k1', timeSec: 0, value: 0.4, interpolation: 'linear' },
        { id: 'k2', timeSec: 1.5, value: 0.9, interpolation: 'hold' },
      ],
    )
    expect(replacedKeyframes.changed).toBe(true)
    expect(replacedKeyframes.state.clips[0]?.animations?.[0]?.keyframes).toHaveLength(2)
    expect(
      setVisualAnimationKeyframes(replacedKeyframes.state, clipId, 'transform.opacity', []).state
        .clips[0]?.animations,
    ).toBeUndefined()
  })

  it('resolves transition windows and wipes/dissolves/zoom transform', () => {
    const clip = createVisualClip({
      trackId: 't',
      kind: 'video',
      name: 'v',
      mediaId: 'mv',
      duration: 2,
      transition: { type: 'wipe', placement: 'in', durationSec: 0.5, direction: 'left', easing: 'linear' },
    })
    const atStart = evaluateVisualLayers({ canvas: createDefaultCanvas(), visualTracks: [{ id: 't', kind: 'video', name: 't' }], visualClips: [clip], media: { mv: videoMedia } }, 0.25)
    expect(atStart[0]?.transition?.type).toBe('wipe')
    expect(atStart[0]?.transition?.wipeProgress).toBeCloseTo(0.5, 6)
    const after = evaluateVisualLayers({ canvas: createDefaultCanvas(), visualTracks: [{ id: 't', kind: 'video', name: 't' }], visualClips: [clip], media: { mv: videoMedia } }, 1)
    expect(after[0]?.transition).toBeUndefined()
    const out = evaluateVisualLayers(
      {
        canvas: createDefaultCanvas(),
        visualTracks: [{ id: 't', kind: 'video', name: 't' }],
        visualClips: [
          createVisualClip({
            trackId: 't',
            kind: 'video',
            name: 'v',
            mediaId: 'mv',
            duration: 2,
            transition: { type: 'dissolve', placement: 'out', durationSec: 1, direction: 'left', easing: 'linear' },
          }),
        ],
        media: { mv: videoMedia },
      },
      1.5,
    )
    expect(out[0]?.opacity).toBeCloseTo(0.5, 6)
    expect(resolveVisualClipAtTime(clip, 0.25).transition?.progress).toBeCloseTo(0.5, 6)
  })

  it('supports scaleX/scaleY, blend mode, masks/chroma/ducking and schema v13 roundtrip', () => {
    const { state, clip } = visualState()
    let result = setVisualClipFilters(state, clip.id, { brightness: 0.3, blur: 2 })
    expect(result.changed).toBe(true)
    let current = result.state
    result = applyVisualClipFilterPreset(current, clip.id, 'vivid')
    expect(result.state.clips[0]?.filters).toMatchObject({ contrast: 0.16, saturation: 0.25 })
    current = result.state
    current = setVisualClipBlendMode(current, clip.id, 'screen').state
    current = setVisualClipSpeed(current, clip.id, { speed: 2 }).state
    expect(current.clips[0]?.speed).toBe(2)
    expect(current.clips[0]?.duration).toBeCloseTo(1, 6)
    current = setVisualClipTransition(current, clip.id, { type: 'zoom', placement: 'out', durationSec: 0.5 }).state
    current = setVisualClipMask(current, clip.id, { shape: 'ellipse', feather: 0.1 }).state
    current = setVisualClipChromaKey(current, clip.id, { enabled: true, color: '#00ff00', similarity: 0.4 }).state
    current = setVisualClipAudioDucking(current, clip.id, { enabled: true, amountDb: -18 }).state
    current = upsertVisualKeyframe(current, clip.id, { property: 'transform.opacity', timeSec: 0, value: 0.2 }).state
    current = upsertVisualKeyframe(current, clip.id, { property: 'transform.opacity', timeSec: 1, value: 1, interpolation: 'easeIn' }).state
    expect(current.clips[0]?.animations?.[0]?.keyframes).toHaveLength(2)
    current = removeVisualKeyframe(current, clip.id, { property: 'transform.opacity', timeSec: 0 }).state
    expect(current.clips[0]?.animations?.[0]?.keyframes).toHaveLength(1)
    current = clearVisualAnimations(current, clip.id).state
    expect(current.clips[0]?.animations).toBeUndefined()

    // evaluate advanced layer fields and backend policy
    const clipAdvanced = normalizeVisualClip({
      ...clip,
      transform: { scaleX: 1.5, scaleY: 0.5, blendMode: 'multiply' },
      filters: { brightness: 0.2, temperature: 0.1 },
      mask: { shape: 'rect', x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
      chromaKey: { enabled: true, color: '#00ff00' },
      speed: 2,
    })
    const project = { canvas: createDefaultCanvas(), visualTracks: [state.tracks[0]!], visualClips: [clipAdvanced], media: { mv: videoMedia } }
    const layer = evaluateVisualLayers(project, 0)[0]!
    expect(layer.resolvedTransform.scaleX).toBeCloseTo(1.5, 6)
    expect(layer.blendMode).toBe('multiply')
    expect(layer.filters.brightness).toBe(0.2)
    expect(layer.mask?.shape).toBe('rect')
    expect(layer.chromaKey?.enabled).toBe(true)
    const geo = computeLayerGeometry({ ...clipAdvanced.transform, scale: 1 }, { width: 640, height: 360 }, createDefaultCanvas())
    expect(geo.drawWidth / geo.drawHeight).toBeCloseTo((640 * 1.5) / (360 * 0.5), 3)
    expect(projectNeedsCanvas2D(project)).toBe(true)
    expect(projectNeedsCanvas2D({ canvas: createDefaultCanvas(), visualTracks: [state.tracks[0]!], visualClips: [clip], media: { mv: videoMedia } })).toBe(false)
    const gpuFilterClip = normalizeVisualClip({
      ...clip,
      mask: undefined,
      chromaKey: undefined,
      transform: { blendMode: 'normal' },
      filters: { brightness: 0.3, contrast: -0.1, saturation: 0.2, temperature: 0.1, tint: -0.05 },
    })
    const gpuFilterProject = { canvas: createDefaultCanvas(), visualTracks: [state.tracks[0]!], visualClips: [gpuFilterClip], media: { mv: videoMedia } }
    expect(projectNeedsCanvas2D(gpuFilterProject)).toBe(false)
    const cpuFilterClip = normalizeVisualClip({
      ...clip,
      mask: undefined,
      chromaKey: undefined,
      transform: { blendMode: 'normal' },
      filters: { brightness: 0.3, blur: 2 },
    })
    expect(projectNeedsCanvas2D({ ...gpuFilterProject, visualClips: [cpuFilterClip] })).toBe(true)

    // schema v13 roundtrip via project persistence
    const audioProject = createProject()
    audioProject.visualTracks = [state.tracks[0]!]
    audioProject.visualClips = [clipAdvanced]
    audioProject.media = { mv: videoMedia }
    audioProject.beatMarkers = [0.5, 1.25]
    const audioTrack = { ...createTrack(0, 'audio', 'Extracted'), id: 'audio-track' }
    audioProject.tracks.push(audioTrack)
    audioProject.clips.push({
      kind: 'audio',
      id: 'audio-clip',
      trackId: audioTrack.id,
      name: 'mapped.wav',
      filePath: 'mv',
      startTime: 1,
      duration: 2,
      offset: 0.5,
      gain: 1,
      playbackRate: 2,
      reverse: true,
      preservePitch: true,
    })
    const persisted = toPersisted(audioProject, {})
    expect(persisted.version).toBe(14)
    expect(persisted.beatMarkers).toEqual([0.5, 1.25])
    expect(persisted.tracks[0]?.clips[0]).toMatchObject({
      playbackRate: 2,
      reverse: true,
      preservePitch: true,
    })
    expect(persisted.visualTracks?.[0]?.clips[0]).toMatchObject({
      id: clipAdvanced.id,
      speed: 2,
      transform: expect.objectContaining({ scaleX: 1.5, scaleY: 0.5, blendMode: 'multiply' }),
      filters: expect.objectContaining({ brightness: 0.2 }),
      mask: expect.objectContaining({ shape: 'rect' }),
      chromaKey: expect.objectContaining({ enabled: true }),
    })
    const loaded = fromPersisted(persisted, {})
    expect(loaded.project.visualClips[0]?.filters?.brightness).toBe(0.2)
    expect(loaded.project.visualClips[0]?.animations).toBeUndefined()
    expect(loaded.project.beatMarkers).toEqual([0.5, 1.25])
    const loadedAudio = loaded.project.clips.find((item) => item.id === 'audio-clip')
    expect(loadedAudio).toMatchObject({ playbackRate: 2, reverse: true, preservePitch: true })
  })

  it('supports curve speed mapping, split/trim and linked audio average mapping', () => {
    expect(
      normalizeSpeedCurve([
        { timeSec: 1, value: 9, interpolation: 'hold' },
        { timeSec: 0, value: 0.1, interpolation: 'linear' },
      ]),
    ).toMatchObject([
      { timeSec: 0, value: 0.25 },
      { timeSec: 1, value: 4 },
    ])
    expect(clampSpeedValue(99)).toBe(4)
    expect(clampSpeedValue('bad', 1.5)).toBe(1.5)

    const clip = createVisualClip({
      id: 'speed-clip',
      trackId: 't',
      kind: 'video',
      name: 'speed',
      mediaId: 'mv',
      duration: 2,
      sourceIn: 0.5,
      speedCurve: [
        { timeSec: 0, value: 1, interpolation: 'linear' },
        { timeSec: 2, value: 2, interpolation: 'linear' },
      ],
    })
    expect(speedAtLocalTime(clip, 1)).toBeCloseTo(1.5, 3)
    expect(integrateClipSpeed(clip, 0, 1)).toBeCloseTo(1.25, 2)
    expect(integrateClipSpeed(clip, 0, 2)).toBeCloseTo(3, 2)
    expect(integrateClipSpeed(clip, 1, 2)).toBeCloseTo(1.75, 2)
    expect(averageSpeedOfClip(clip)).toBeCloseTo(1.5, 2)
    expect(sourceTimeAt({ ...clip, startTime: 0 }, 1)).toBeCloseTo(0.5 + 1.25, 2)
    expect(sourceTimeAt({ ...clip, startTime: 0, reverse: true }, 0)).toBeCloseTo(0.5 + 3, 2)
    expect(sourceTimeAt({ ...clip, startTime: 0, reverse: true }, 1)).toBeCloseTo(0.5 + 1.75, 2)
    expect(sourceTimeAt({ ...clip, startTime: 0, freezeFrame: true }, 1)).toBeCloseTo(0.5, 6)
    const sliced = sliceSpeedCurve(clip.speedCurve, 0.5, 1.5, 1)!
    expect(sliced[0]!.timeSec).toBe(0)
    expect(sliced[0]!.value).toBeCloseTo(1.25, 2)
    expect(sliced[sliced.length - 1]!.timeSec).toBe(1)
    expect(sliced[sliced.length - 1]!.value).toBeCloseTo(1.75, 2)

    const mapping = mapVisualToExtractedAudio(clip)
    expect(mapping.playbackRate).toBeCloseTo(1.5, 2)
    expect(mapping.offset).toBe(0.5)
    expect(mapping.warning).toContain('速度曲线')
    const pitchClip = { ...clip, preservePitch: true }
    expect(mapVisualToExtractedAudio(pitchClip)).toMatchObject({
      preservePitch: true,
      playbackRate: expect.any(Number),
    })
    expect(
      mapVisualToExtractedAudio({
        ...clip,
        speedCurve: undefined,
        speed: 2,
        duration: 2,
        sourceIn: 0.5,
      }),
    ).toMatchObject({ playbackRate: 2, offset: 0.5 })

    const { state } = visualState()
    const clipId = state.clips[0]!.id
    let result = upsertVisualSpeedKeyframe(state, clipId, {
      timeSec: 0,
      value: 1,
      interpolation: 'linear',
    })
    expect(result.changed).toBe(true)
    result = upsertVisualSpeedKeyframe(result.state, clipId, {
      timeSec: 2,
      value: 2,
      interpolation: 'linear',
    })
    result = upsertVisualSpeedKeyframe(result.state, clipId, {
      timeSec: 1,
      value: 1.5,
      interpolation: 'linear',
    })
    expect(result.state.clips[0]?.speedCurve).toHaveLength(3)
    expect(setVisualClipSpeed(result.state, clipId, { speed: 2 })).toMatchObject({
      changed: false,
      warning: '已启用速度曲线，请先移除速度曲线再调整基础速度',
    })
    const pitchToggle = setVisualClipSpeed(result.state, clipId, { preservePitch: true })
    expect(pitchToggle.changed).toBe(true)
    expect(pitchToggle.state.clips[0]?.preservePitch).toBe(true)
    const pitchOff = setVisualClipSpeed(pitchToggle.state, clipId, { preservePitch: false })
    expect(pitchOff.changed).toBe(true)
    expect(pitchOff.state.clips[0]?.preservePitch).toBeUndefined()
    const split = splitVisualClip(result.state, clipId, 30)
    expect(split.changed).toBe(true)
    const left = split.state.clips.find((item) => item.id === clipId)!
    const right = split.state.clips.find((item) => item.id !== clipId)!
    expect(left.duration).toBeCloseTo(1, 6)
    expect(right.duration).toBeCloseTo(1, 6)
    expect(right.sourceIn).toBeCloseTo(1.25, 2)
    expect(left.speedCurve).toHaveLength(2)
    expect(left.speedCurve?.[1]).toMatchObject({ timeSec: 1 })
    expect(left.speedCurve?.[1]?.value).toBeCloseTo(1.5, 2)
    expect(right.speedCurve?.[0]).toMatchObject({ timeSec: 0 })
    expect(right.speedCurve?.[0]?.value).toBeCloseTo(1.5, 2)
    expect(right.speedCurve?.[1]?.value).toBeCloseTo(2, 2)

    const reversed = setVisualClipSpeed(result.state, clipId, { reverse: true })
    expect(reversed.changed).toBe(true)
    const reverseSplit = splitVisualClip(reversed.state, clipId, 30)
    const reverseLeft = reverseSplit.state.clips.find((item) => item.id === clipId)!
    const reverseRight = reverseSplit.state.clips.find((item) => item.id !== clipId)!
    expect(reverseLeft.sourceIn).toBeCloseTo(1.75, 2)
    expect(reverseRight.sourceIn).toBeCloseTo(0, 6)
    expect(trimVisualClipEnd(result.state, clipId, 45).changed).toBe(true)

    const removed = removeVisualSpeedKeyframe(result.state, clipId, { timeSec: 1 })
    expect(removed.changed).toBe(true)
    expect(removed.state.clips[0]?.speedCurve).toHaveLength(2)
    const cleared = setVisualClipSpeedCurve(removed.state, clipId, null)
    expect(cleared.changed).toBe(true)
    expect(cleared.state.clips[0]?.speedCurve).toBeUndefined()
  })

  it('maps reverse/freeze speed source time and Canvas2D advanced policy', () => {
    expect(sourceTimeAt({ startTime: 0, sourceIn: 1, duration: 2, speed: 1, freezeFrame: true }, 1.5)).toBe(1)
    expect(sourceTimeAt({ startTime: 0, sourceIn: 0, duration: 2, speed: 1, reverse: true }, 0)).toBe(2)
    expect(sourceTimeAt({ startTime: 0, sourceIn: 0, duration: 2, speed: 1, reverse: true }, 1)).toBe(1)
    expect(sourceTimeAt({ startTime: 0, sourceIn: 0, duration: 2, speed: 2 }, 1)).toBe(2)
  })
})
