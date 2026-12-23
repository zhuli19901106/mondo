import { describe, expect, it } from 'vitest'
import { createProject } from '../../audio/Clip'
import {
  applyColorGradingToImageData,
  applyColorGradingToRgb,
  createDefaultColorGrading,
  evaluateCurve,
  normalizeColorGrading,
  parseCubeLut,
  withCurvePoint,
} from '../colorGrading'
import {
  addAdjustmentClip,
  setVisualClipColorGrading,
} from '../timelineOps'
import { createDefaultCanvas, createVisualClip, createVisualTrack } from '../model'
import { evaluateVisualLayers } from '../evaluate'
import { projectNeedsCanvas2D } from '../compositingPolicy'
import { fromPersisted, toPersisted } from '../../project/schema'

function identityCube(size = 2): string {
  const lines = ['TITLE "Identity Test"', `LUT_3D_SIZE ${size}`]
  for (let b = 0; b < size; b += 1) {
    for (let g = 0; g < size; g += 1) {
      for (let r = 0; r < size; r += 1) {
        lines.push(`${r / (size - 1)} ${g / (size - 1)} ${b / (size - 1)}`)
      }
    }
  }
  return lines.join('\n')
}

function invertCube(): string {
  const lines = ['LUT_3D_SIZE 2']
  for (let b = 0; b < 2; b += 1) {
    for (let g = 0; g < 2; g += 1) {
      for (let r = 0; r < 2; r += 1) {
        lines.push(`${1 - r} ${1 - g} ${1 - b}`)
      }
    }
  }
  return lines.join('\n')
}

describe('R2-D1 color grading, LUT and adjustment layer', () => {
  it('parses .cube LUTs, rejects invalid data, and applies LUT strength/trilinear lookup', () => {
    const parsed = parseCubeLut(identityCube(2), 'identity.cube')
    expect(parsed.ok).toBe(true)
    expect(parsed.lut).toMatchObject({ name: 'Identity Test', size: 2 })
    expect(parsed.lut?.data).toHaveLength(24)
    const identity = { id: 'lut_id', ...parsed.lut! }
    expect(applyColorGradingToRgb(0.2, 0.4, 0.6, createDefaultColorGrading(), [identity])).toEqual([
      0.2, 0.4, 0.6,
    ])
    const invParsed = parseCubeLut(invertCube(), 'invert.cube')
    expect(invParsed.ok).toBe(true)
    const invert = { id: 'lut_inv', ...invParsed.lut! }
    const full = applyColorGradingToRgb(
      0.2,
      0.4,
      0.6,
      { ...createDefaultColorGrading(), lutId: 'lut_inv', lutStrength: 1 },
      [invert],
    )
    expect(full[0]).toBeCloseTo(0.8, 4)
    expect(full[1]).toBeCloseTo(0.6, 4)
    expect(full[2]).toBeCloseTo(0.4, 4)
    const half = applyColorGradingToRgb(
      0.2,
      0.4,
      0.6,
      { ...createDefaultColorGrading(), lutId: 'lut_inv', lutStrength: 0.5 },
      [invert],
    )
    expect(half[0]).toBeCloseTo(0.5, 4)
    expect(parseCubeLut('LUT_3D_SIZE 2\n0 0 0', 'bad.cube').ok).toBe(false)
    expect(parseCubeLut('not a lut', 'bad.cube').ok).toBe(false)
    expect(parseCubeLut('LUT_3D_SIZE 99', 'bad.cube').ok).toBe(false)
  })

  it('normalizes and applies curves, wheels, HSL and imageData pixel passes', () => {
    const base = normalizeColorGrading({})
    expect(evaluateCurve(base.curves.master, 0.5)).toBeCloseTo(0.5, 5)
    const curve = withCurvePoint(base, 'master', 2, 0.75)
    expect(evaluateCurve(curve.curves.master, 0.5)).toBeCloseTo(0.75, 5)
    const lifted = applyColorGradingToRgb(0.5, 0.5, 0.5, curve)
    expect(lifted[0]).toBeGreaterThan(0.7)
    const warm = applyColorGradingToRgb(0.3, 0.3, 0.3, {
      ...base,
      wheels: { ...base.wheels, shadows: { x: 0.8, y: 0, luminance: 0 } },
    })
    expect(warm[0]).toBeGreaterThan(warm[2])
    const desat = applyColorGradingToRgb(0.8, 0.2, 0.2, {
      ...base,
      hsl: { hue: 0, saturation: -1, lightness: 0 },
    })
    expect(Math.abs(desat[0] - desat[1])).toBeLessThan(0.001)
    const pixels = { data: [255, 0, 0, 255, 0, 255, 0, 255] }
    applyColorGradingToImageData(pixels, {
      ...base,
      curves: { ...base.curves, master: [{ x: 0, y: 1 }, { x: 1, y: 0 }] },
    })
    expect(pixels.data[0]).toBe(0)
    expect(pixels.data[4]).toBe(255)
  })

  it('creates adjustment clips, applies grading ops, evaluates without media and persists LUTs', () => {
    const track = createVisualTrack(0, '视频轨', 'video')
    const state = { canvas: createDefaultCanvas(), tracks: [track], clips: [] as ReturnType<typeof createVisualClip>[] }
    const added = addAdjustmentClip(state, { startFrame: 0, durationFrames: 90 })
    expect(added.changed).toBe(true)
    const clip = added.state.clips[0]!
    expect(clip.kind).toBe('adjustment')
    expect(clip.mediaId).toBe('')
    // 调整层默认新建最上层轨道，作用于下方画面；无轨道也可创建
    const empty = addAdjustmentClip({ canvas: createDefaultCanvas(), tracks: [], clips: [] })
    expect(empty.changed).toBe(true)
    expect(empty.state.tracks).toHaveLength(1)
    const top = addAdjustmentClip(state, { startFrame: 0, durationFrames: 30 })
    expect(top.state.tracks).toHaveLength(2)
    expect(top.state.tracks[0]?.id).toBe(top.createdTrackId)
    const graded = setVisualClipColorGrading(added.state, clip.id, {
      ...createDefaultColorGrading(),
      hsl: { hue: 20, saturation: 0.2, lightness: 0.1 },
    })
    expect(graded.changed).toBe(true)
    const gradedClip = graded.state.clips[0]!
    expect(gradedClip.colorGrading?.hsl.hue).toBe(20)
    expect(setVisualClipColorGrading(graded.state, clip.id, createDefaultColorGrading()).state.clips[0]?.colorGrading).toBeUndefined()

    const parsed = parseCubeLut(identityCube(2), 'id.cube')
    const lut = { id: 'lut_test', ...parsed.lut! }
    const project = createProject()
    project.visualTracks = graded.state.tracks
    project.visualClips = graded.state.clips
    project.colorLuts = [lut]
    expect(projectNeedsCanvas2D(project)).toBe(true)
    const layers = evaluateVisualLayers(project, 1)
    expect(layers).toHaveLength(1)
    expect(layers[0]).toMatchObject({
      kind: 'adjustment',
      missingMedia: false,
      sourceSize: { width: 1920, height: 1080 },
    })
    expect(layers[0]!.colorGrading?.hsl.hue).toBe(20)
    const persisted = toPersisted(project, {})
    expect(persisted.colorLuts).toHaveLength(1)
    const loaded = fromPersisted(persisted, {})
    expect(loaded.project.colorLuts?.[0]).toMatchObject({ id: 'lut_test', size: 2 })
    expect(loaded.project.visualClips[0]?.colorGrading?.hsl.hue).toBe(20)
  })
})
