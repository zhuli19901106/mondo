import { describe, expect, it } from 'vitest'
import {
  applySoundFontModulators,
  evaluateSoundFontModulatorSource,
  mergeSoundFontModulators,
  SF2_DEFAULT_MODULATORS,
} from '../soundFontModulators'

describe('R0-BL SoundFont modulator evaluation', () => {
  it('evaluates linear velocity/key sources, direction, bipolar, switch curves and rejects unsupported sources', () => {
    const input = { velocity: 100, key: 69 }
    expect(evaluateSoundFontModulatorSource(0, input)).toBe(1)
    expect(evaluateSoundFontModulatorSource(0x0002, input)).toBeCloseTo(100 / 127, 6)
    expect(evaluateSoundFontModulatorSource(0x0003, input)).toBeCloseTo(69 / 127, 6)
    // Direction bit 8：反向（max→min）
    expect(evaluateSoundFontModulatorSource(0x0102, input)).toBeCloseTo(27 / 127, 6)
    expect(evaluateSoundFontModulatorSource(0x0102, { velocity: 127, key: 60 })).toBe(0)
    // Polarity bit 9：双极 -1..1
    expect(evaluateSoundFontModulatorSource(0x0202, { velocity: 0, key: 60 })).toBe(-1)
    expect(evaluateSoundFontModulatorSource(0x0202, { velocity: 127, key: 60 })).toBe(1)
    // Type 3 switch：>=0.5 输出 1，否则 0
    expect(evaluateSoundFontModulatorSource(0x0c02, { velocity: 100, key: 60 })).toBe(1)
    expect(evaluateSoundFontModulatorSource(0x0c02, { velocity: 20, key: 60 })).toBe(0)
    // Type 1 concave：0x0402 正向 velocity 100；0x0502 负向 concave（默认 velocity→attenuation）
    expect(evaluateSoundFontModulatorSource(0x0402, input)).toBeCloseTo(0.2802, 3)
    expect(evaluateSoundFontModulatorSource(0x0502, input)).toBeCloseTo(0.04325, 4)
    // Type 2 convex 是 concave 镜像
    expect(evaluateSoundFontModulatorSource(0x0802, input)).toBeCloseTo(
      1 - evaluateSoundFontModulatorSource(0x0402, { velocity: 27, key: 69 })!,
      4,
    )
    // CC 源、未知 general index、非法输入均不应用
    expect(evaluateSoundFontModulatorSource(0x0082, input)).toBeNull()
    expect(evaluateSoundFontModulatorSource(0x1002, input)).toBeNull()
    expect(evaluateSoundFontModulatorSource(0x0004, input)).toBeNull()
    expect(evaluateSoundFontModulatorSource(Number.NaN, input)).toBeNull()

    // R0-BQ：CC7 音量 / CC11 表情（negative concave）与 CC10 pan（bipolar linear）源
    expect(evaluateSoundFontModulatorSource(0x0587, { velocity: 127, key: 60 })).toBeNull()
    expect(
      evaluateSoundFontModulatorSource(0x0587, { velocity: 127, key: 60, cc: { 7: 0 } }),
    ).toBe(1)
    expect(
      evaluateSoundFontModulatorSource(0x0587, { velocity: 127, key: 60, cc: { 7: 127 } }),
    ).toBe(0)
    expect(
      evaluateSoundFontModulatorSource(0x028a, { velocity: 127, key: 60, cc: { 10: 0 } }),
    ).toBeCloseTo(-1, 6)
    expect(
      evaluateSoundFontModulatorSource(0x028a, { velocity: 127, key: 60, cc: { 10: 127 } }),
    ).toBeCloseTo(1, 6)
    expect(
      evaluateSoundFontModulatorSource(0x028a, { velocity: 127, key: 60, cc: { 10: 64 } }),
    ).toBeCloseTo((64 / 127) * 2 - 1, 5)
    // 通道压力源（0x000D）需显式 channelPressure，未提供时忽略
    expect(evaluateSoundFontModulatorSource(0x000d, { velocity: 127, key: 60 })).toBeNull()
    expect(
      evaluateSoundFontModulatorSource(0x000d, {
        velocity: 127,
        key: 60,
        channelPressure: 127,
      }),
    ).toBe(1)
  })

  it('applies supported destinations, amount source scaling, transform and tracks ignored modulators', () => {
    const mods = [
      { src: 0x0002, dest: 17, amount: 500, amtSrc: 0, transform: 0 },
      { src: 0x0002, dest: 48, amount: 100, amtSrc: 0, transform: 0 },
      { src: 0x0002, dest: 14, amount: 2, amtSrc: 0, transform: 2 },
      { src: 0x0002, dest: 13, amount: 100, amtSrc: 0, transform: 0 },
      { src: 0x0002, dest: 6, amount: 50, amtSrc: 0, transform: 0 },
      { src: 0x0002, dest: 48 | 0x8000, amount: 50, amtSrc: 0, transform: 0 },
      { src: 0x0082, dest: 48, amount: 50, amtSrc: 0, transform: 0 },
      { src: 0x0002, dest: 48, amount: 50, amtSrc: 0x0002, transform: 0 },
      { src: 0x0002, dest: 8, amount: -1200, amtSrc: 0, transform: 0 },
      { src: 0x0002, dest: 9, amount: 120, amtSrc: 0, transform: 0 },
    ]
    const result = applySoundFontModulators(mods, { velocity: 100, key: 69 }, {
      attenuationCb: 10,
      pan: -20,
      filterFcCents: 13500,
      filterQCb: 0,
    })
    const vel = 100 / 127
    expect(result.pan).toBeCloseTo(-20 + 500 * vel, 4)
    expect(result.attenuationCb).toBeCloseTo(10 + 100 * vel + 50 * vel * vel, 4)
    expect(result.coarseTuneSemitones).toBeCloseTo(2 * vel, 5)
    expect(result.fineTuneCents).toBeCloseTo(100 * vel, 4)
    expect(result.filterFcCents).toBeCloseTo(13500 - 1200 * vel, 4)
    expect(result.filterQCb).toBeCloseTo(120 * vel, 4)
    expect(result.vibLfoToPitchCents).toBeCloseTo(50 * vel, 4)
    expect(result.applied).toBe(8)
    expect(result.ignored).toBe(2)
    expect(result.unsupportedDestinations).toEqual([])

    const clamped = applySoundFontModulators(
      [
        { src: 0x0002, dest: 48, amount: 2000, amtSrc: 0, transform: 0 },
        { src: 0x0002, dest: 17, amount: -1000, amtSrc: 0, transform: 0 },
      ],
      { velocity: 127, key: 60 },
      { attenuationCb: 100, pan: 400 },
    )
    expect(clamped.attenuationCb).toBe(1440)
    expect(clamped.pan).toBe(-500)

    const unchanged = applySoundFontModulators([], { velocity: 64, key: 60 }, {
      attenuationCb: 60,
      pan: 500,
    })
    expect(unchanged).toMatchObject({
      attenuationCb: 60,
      pan: 500,
      coarseTuneSemitones: 0,
      fineTuneCents: 0,
      filterFcCents: 13500,
      filterQCb: 0,
      vibLfoToPitchCents: 0,
      applied: 0,
      ignored: 0,
    })
  })

  it('merges default note-on modulators with preset add and instrument replace semantics', () => {
    expect(SF2_DEFAULT_MODULATORS.map((mod) => mod.dest)).toEqual([48, 8, 6, 6, 48, 17, 48])
    const merged = mergeSoundFontModulators(
      [{ src: 0x0102, dest: 8, amount: 0, amtSrc: 0, transform: 0 }],
      [
        { src: 0x0102, dest: 8, amount: 600, amtSrc: 0, transform: 0 },
        { src: 0x0002, dest: 17, amount: 500, amtSrc: 0, transform: 0 },
      ],
    )
    // 默认 velocity→attenuation 保留；默认 velocity→filter 被 zone 替换为 +600；
    // preset 对 default filter 的 +0 先应用后被 zone 替换。
    const att = merged.find((mod) => mod.dest === 48)
    const filter = merged.find((mod) => mod.dest === 8)
    const pan = merged.find((mod) => mod.src === 0x0002 && mod.dest === 17)
    expect(att).toEqual({ src: 0x0502, dest: 48, amount: 960, amtSrc: 0, transform: 0 })
    expect(filter).toEqual({ src: 0x0102, dest: 8, amount: 600, amtSrc: 0, transform: 0 })
    expect(pan).toEqual({ src: 0x0002, dest: 17, amount: 500, amtSrc: 0, transform: 0 })
    const evaluated = applySoundFontModulators(merged, { velocity: 127, key: 69 })
    // vel 127：attenuation 默认 -> 0；filter 600（绝对 cents 13500+600 -> 钳制 13500）；pan 500
    expect(evaluated.attenuationCb).toBe(0)
    expect(evaluated.filterFcCents).toBe(13500)
    expect(evaluated.pan).toBe(500)

    const fullCc = applySoundFontModulators(
      mergeSoundFontModulators(),
      { velocity: 127, key: 69, cc: { 1: 127, 7: 127, 10: 127, 11: 127 }, channelPressure: 127 },
    )
    expect(fullCc.attenuationCb).toBe(0)
    expect(fullCc.pan).toBe(500)
    expect(fullCc.vibLfoToPitchCents).toBeCloseTo(100, 5)
    const silentCc = applySoundFontModulators(
      mergeSoundFontModulators(),
      { velocity: 127, key: 69, cc: { 1: 0, 7: 0, 10: 0, 11: 0 }, channelPressure: 0 },
    )
    expect(silentCc.attenuationCb).toBe(1440)
    expect(silentCc.pan).toBe(-500)
    expect(silentCc.vibLfoToPitchCents).toBe(0)
    // 无 CC/通道压力输入时默认 CC 调制器均被忽略（不改变离线/无控制输入回放）
    const noControllers = applySoundFontModulators(mergeSoundFontModulators(), {
      velocity: 127,
      key: 69,
    })
    expect(noControllers.vibLfoToPitchCents).toBe(0)
  })
})
