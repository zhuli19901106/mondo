// R0.4 golden WAV：真实 Electron 生产构建中，经真实菜单/命令面板导入 440Hz WAV，
// 再用真实 Bounce 命令离线渲染导出，并用 WAV 头 + PCM 指标对照 golden。
// 运行：pnpm test:e2e（会先 pnpm build）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTestEnv, launchMondo, waitFor } from './helpers/mondo-app.mjs'
import {
  analyzeWav,
  compareWavCorrelation,
  writeMidiToneFile,
  writeToneWav,
} from './helpers/audio.mjs'
import { assertWavGolden, TONE_440_GOLDEN } from './helpers/golden.mjs'
import { SAMPLER_PROJECT_COUNTS, writeSamplerProjectFixture } from './helpers/sampler-project.mjs'
import { GOLDEN_SF2, writeGoldenSf2 } from './helpers/sf2.mjs'
import { SF2_PROJECT_COUNTS, writeSf2ProjectFixture } from './helpers/sf2-project.mjs'

const MIDI_A4_440_GOLDEN = Object.freeze({
  channels: 2,
  sampleRate: 48000,
  bits: 16,
  durationSec: 3.0,
  durationToleranceSec: 0.06,
  minPeak: 0.05,
  maxPeak: 0.95,
  minRms: 0.01,
  dominantFrequencyHz: 440,
  frequencyToleranceHz: 4,
})

async function withMondo(fn) {
  const env = createTestEnv()
  const mondo = await launchMondo(env)
  try {
    await fn(mondo, env)
  } finally {
    await mondo.close()
    env.cleanup()
  }
}

function runtimeErrors(mondo) {
  return [
    ...mondo.pageErrors.map((text) => `pageerror: ${text}`),
    ...mondo.consoleMessages
      .filter((msg) => msg.type === 'error')
      .map((msg) => `console.error: ${msg.text()}`),
  ]
}

/** 等待 WAV 完整写出（RIFF 头已落盘），避免 existsSync 命中刚开始写入的空文件。 */
function wavReady(filePath) {
  try {
    const buf = readFileSync(filePath)
    if (
      buf.length < 44 ||
      buf.toString('ascii', 0, 4) !== 'RIFF' ||
      buf.toString('ascii', 8, 12) !== 'WAVE' ||
      buf.toString('ascii', 36, 40) !== 'data'
    ) {
      return false
    }
    // 等到声明的 PCM data chunk 完整落盘，避免半截 WAV 被 analyzeWav 读取
    return buf.length >= 44 + buf.readUInt32LE(40)
  } catch {
    return false
  }
}

/** 等待 JSON 文件写完且可解析（仅 existsSync 可能在写入中途返回 true）。 */
function jsonReady(filePath) {
  try {
    JSON.parse(readFileSync(filePath, 'utf8'))
    return true
  } catch {
    return false
  }
}

/** 通过原生 setter + input/change 事件设置 range 控件，触发 React onChange。 */
async function setRangeValue(locator, value) {
  await locator.evaluate(
    (el, v) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(el, String(v))
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    },
    value,
  )
}

test('golden WAV：导入 440Hz 音频 → 真实 Electron 离线 Bounce → 48k/16bit/立体声/主频指标', async () => {
  await withMondo(async (mondo, env) => {
    const { page, app } = mondo
    const sourcePath = join(env.base, 'golden-tone-440.wav')
    const bouncedPath = join(env.base, 'golden-bounce.wav')
    writeToneWav(sourcePath, { freq: 440, seconds: 1.5, sampleRate: 48000, amplitude: 0.3 })
    const sourceBytesBefore = readFileSync(sourcePath)

    await mondo.setOpenDialogPath(sourcePath)
    await mondo.setSaveDialogPath(bouncedPath)

    // 1) 真实 UI 入口：命令面板导入音频
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const paletteInput = page.locator('[data-command-palette-input]')
    await paletteInput.fill('importAudio')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('.clip-block:not(.midi-clip-block)', { timeout: 15000 })
    await page.waitForSelector('.track-header-v2', { timeout: 10000 })
    assert.equal(await page.locator('[data-command-palette]').count(), 0)

    // 2) 真实 Bounce 命令（Ctrl+Shift+M）离线渲染并写出 WAV
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(bouncedPath), 25000, 'bounce WAV written')

    const wav = analyzeWav(bouncedPath)
    assertWavGolden(wav, TONE_440_GOLDEN)

    // 导入不得改写用户源文件
    assert.deepEqual(readFileSync(sourcePath), sourceBytesBefore)
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('golden WAV：导入 440Hz MIDI → 单步撤销/重做 → 离线 Bounce 内置合成器', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const midiPath = join(env.base, 'golden-a4.mid')
    const bouncedPath = join(env.base, 'golden-midi-bounce.wav')
    writeMidiToneFile(midiPath, { midiNote: 69, seconds: 1, bpm: 120, name: 'Golden A4' })
    const midiBytesBefore = readFileSync(midiPath)

    await mondo.setOpenDialogPath(midiPath)
    await mondo.setSaveDialogPath(bouncedPath)

    // 1) 真实 UI 导入 MIDI（命令面板）；导入内部建轨+建片段应合并为单个事务
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const paletteInput = page.locator('[data-command-palette-input]')
    await paletteInput.fill('importMidi')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('.midi-clip-block', { timeout: 15000 })
    await page.waitForSelector('.track-header-v2 .instrument-btn', { timeout: 10000 })
    assert.equal(await page.locator('.track-header-v2 .instrument-btn').count(), 1)

    // 单次撤销应同时移除导入创建的 MIDI 轨与片段；重做恢复
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(250)
    assert.equal(await page.locator('.track-header-v2 .instrument-btn').count(), 0)
    assert.equal(await page.locator('.midi-clip-block').count(), 0)
    await page.keyboard.press('Control+y')
    await page.waitForTimeout(250)
    assert.equal(await page.locator('.track-header-v2 .instrument-btn').count(), 1)
    assert.equal(await page.locator('.midi-clip-block').count(), 1)

    // 2) 真实 Bounce（Ctrl+Shift+M）离线渲染内置合成器音色
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(bouncedPath), 25000, 'MIDI bounce WAV written')

    const wav = analyzeWav(bouncedPath)
    assertWavGolden(wav, MIDI_A4_440_GOLDEN)
    assert.deepEqual(readFileSync(midiPath), midiBytesBefore)
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('golden WAV：真实 AUTO 编辑器添加音量自动化 → 单次撤销/重做 → 离线 Bounce 包络生效', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const sourcePath = join(env.base, 'golden-automation-440.wav')
    const bouncedPath = join(env.base, 'golden-automation-bounce.wav')
    writeToneWav(sourcePath, { freq: 440, seconds: 1.5, sampleRate: 48000, amplitude: 0.3 })

    await mondo.setOpenDialogPath(sourcePath)
    await mondo.setSaveDialogPath(bouncedPath)

    // 1) 导入 440Hz 音频
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const paletteInput = page.locator('[data-command-palette-input]')
    await paletteInput.fill('importAudio')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('.clip-block:not(.midi-clip-block)', { timeout: 15000 })

    // 2) 通过真实轨道头 AUTO 按钮打开轨道自动化编辑器，点击音量曲线添加两个点
    const autoButton = page.locator('[data-track-automation-open]').first()
    await autoButton.click()
    await page.waitForSelector('[data-testid="automation-dialog"]')
    const curve = page.locator('.automation-curve[data-param="volume"] .automation-curve-bg')
    await curve.waitFor({ state: 'visible' })
    const box = await curve.boundingBox()
    assert.ok(box, 'volume automation curve should have a bounding box')
    await page.mouse.click(box.x + box.width * 0.02, box.y + box.height * 0.85)
    await page.waitForTimeout(80)
    await page.mouse.click(box.x + box.width * 0.98, box.y + box.height * 0.15)
    await page.waitForTimeout(80)
    const points = page.locator('[data-auto-curve-point][data-param="volume"]')
    assert.equal(await points.count(), 2)
    const firstValue = Number(await points.nth(0).getAttribute('data-value'))
    const secondValue = Number(await points.nth(1).getAttribute('data-value'))
    assert.ok(firstValue < 0.3, `first automation value should be low: ${firstValue}`)
    assert.ok(secondValue > 0.7, `second automation value should be high: ${secondValue}`)

    // 同时在声像曲线添加两个点：前段偏左、后段偏右
    const panCurve = page.locator('.automation-curve[data-param="pan"] .automation-curve-bg')
    await panCurve.scrollIntoViewIfNeeded()
    const panBox = await panCurve.boundingBox()
    assert.ok(panBox, 'pan automation curve should have a bounding box')
    await page.mouse.click(panBox.x + panBox.width * 0.05, panBox.y + panBox.height * 0.9)
    await page.waitForTimeout(80)
    await page.mouse.click(panBox.x + panBox.width * 0.65, panBox.y + panBox.height * 0.1)
    await page.waitForTimeout(80)
    const panPoints = page.locator('[data-auto-curve-point][data-param="pan"]')
    assert.equal(await panPoints.count(), 2)

    // 接受写入（单次提交，可撤销/重做）
    await page.locator('[data-auto-accept]').click()
    await page.waitForTimeout(250)
    assert.equal(await page.locator('[data-testid="automation-dialog"]').count(), 0)
    assert.equal(await page.locator('.auto-btn.active').count(), 1)
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(250)
    assert.equal(await page.locator('.auto-btn.active').count(), 0)
    await page.keyboard.press('Control+y')
    await page.waitForTimeout(250)
    assert.equal(await page.locator('.auto-btn.active').count(), 1)

    // 3) 真实 Bounce：验证音量包络使后段 RMS 明显高于前段
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(bouncedPath), 25000, 'automation bounce WAV written')

    const wav = analyzeWav(bouncedPath, {
      segments: [
        { name: 'early', startSec: 0.1, endSec: 0.4 },
        { name: 'late', startSec: 1.0, endSec: 1.3 },
      ],
    })
    assertWavGolden(wav, {
      ...TONE_440_GOLDEN,
      minPeak: 0.03,
      minRms: 0.02,
    })
    assert.ok(
      wav.segments.early.rms > 0.005,
      `early segment rms too low: ${wav.segments.early.rms}`,
    )
    // 音量自动化：后段 RMS 明显高于前段
    assert.ok(
      wav.segments.late.rms > wav.segments.early.rms * 1.5,
      `late rms ${wav.segments.late.rms} should exceed early rms ${wav.segments.early.rms} by >1.5x`,
    )
    // 声像自动化：前段左声道占优，后段右声道占优
    assert.ok(
      wav.segments.early.channelRms[0] > wav.segments.early.channelRms[1] * 1.5,
      `early should lean left: ${JSON.stringify(wav.segments.early.channelRms)}`,
    )
    assert.ok(
      wav.segments.late.channelRms[1] > wav.segments.late.channelRms[0] * 1.5,
      `late should lean right: ${JSON.stringify(wav.segments.late.channelRms)}`,
    )
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('golden WAV：真实效果链添加反相 → 两次离线 Bounce 波形反相关且幅度一致', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const sourcePath = join(env.base, 'golden-fx-440.wav')
    const baselinePath = join(env.base, 'golden-fx-baseline.wav')
    const invertedPath = join(env.base, 'golden-fx-inverted.wav')
    writeToneWav(sourcePath, { freq: 440, seconds: 1.5, sampleRate: 48000, amplitude: 0.3 })

    await mondo.setOpenDialogPath(sourcePath)
    await mondo.setSaveDialogPath(baselinePath)

    // 1) 导入 440Hz 音频并先导出一份基线 Bounce
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const paletteInput = page.locator('[data-command-palette-input]')
    await paletteInput.fill('importAudio')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('.clip-block:not(.midi-clip-block)', { timeout: 15000 })
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(baselinePath), 25000, 'baseline WAV written')
    const baseline = analyzeWav(baselinePath)
    assertWavGolden(baseline, TONE_440_GOLDEN)

    // 2) 经真实命令面板给首条轨道添加 Invert Phase 效果，再导出第二份 Bounce
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await page.locator('[data-command-palette-input]').fill('addInvertPhase')
    await page.waitForTimeout(120)
    await page.locator('[data-command-palette-input]').press('Enter')
    await page.waitForTimeout(250)
    assert.equal(await page.locator('[data-command-palette]').count(), 0)

    await mondo.setSaveDialogPath(invertedPath)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(invertedPath), 25000, 'inverted WAV written')

    const inverted = analyzeWav(invertedPath)
    assertWavGolden(inverted, TONE_440_GOLDEN)
    const comparison = compareWavCorrelation(baselinePath, invertedPath, {
      startSec: 0.05,
      endSec: 1.4,
    })
    assert.ok(
      comparison.correlation < -0.98,
      `inverted bounce should be anti-correlated: ${comparison.correlation}`,
    )
    assert.ok(
      Math.abs(comparison.rmsA - comparison.rmsB) < 0.002,
      `RMS should stay equal after phase invert: ${comparison.rmsA} vs ${comparison.rmsB}`,
    )
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('golden WAV：MIDI 片段真实渲染为音频轨 → 单步撤销/重做 → 保存媒体 WAV 指标', async () => {
  await withMondo(async (mondo, env) => {
    const { page, app } = mondo
    const midiPath = join(env.base, 'golden-render-a4.mid')
    writeMidiToneFile(midiPath, { midiNote: 69, seconds: 1, bpm: 120, name: 'Render A4' })
    await mondo.setOpenDialogPath(midiPath)

    // 1) 导入 MIDI 并选中 MIDI 片段
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const paletteInput = page.locator('[data-command-palette-input]')
    await paletteInput.fill('importMidi')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('.midi-clip-block', { timeout: 15000 })
    await page.locator('.midi-clip-block').click()
    await page.waitForTimeout(120)

    // 2) 通过真实命令面板把 MIDI 片段渲染为音频片段（新建音频轨 + 片段 + 源轨静音应为单事务）
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await page.locator('[data-command-palette-input]').fill('renderMidiToAudio')
    await page.waitForTimeout(120)
    await page.locator('[data-command-palette-input]').press('Enter')
    await page.waitForFunction(
      () =>
        document.querySelectorAll('.clip-block:not(.midi-clip-block)').length === 1 &&
        document.querySelectorAll('.track-header-v2 .track-input-select').length === 1,
      undefined,
      { timeout: 20000 },
    )

    // 单步撤销同时移除新建音频轨/片段，保留 MIDI 片段；重做恢复
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(250)
    assert.equal(await page.locator('.clip-block:not(.midi-clip-block)').count(), 0)
    assert.equal(await page.locator('.track-header-v2 .track-input-select').count(), 0)
    assert.equal(await page.locator('.midi-clip-block').count(), 1)
    await page.keyboard.press('Control+y')
    await page.waitForTimeout(250)
    assert.equal(await page.locator('.clip-block:not(.midi-clip-block)').count(), 1)
    assert.equal(await page.locator('.track-header-v2 .track-input-select').count(), 1)

    // 3) 保存工程，检查 project.json 与 media WAV 指标（主频 440Hz / 双声道 / 时长 ≈ 2.5s）
    await app.evaluate(
      ({ dialog }, dir) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
      },
      env.project,
    )
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    const projectJson = join(env.project, 'project.json')
    await waitFor(() => jsonReady(projectJson), 15000, 'rendered project.json saved')
    const persisted = JSON.parse(readFileSync(projectJson, 'utf8'))
    assert.equal(persisted.version, 10)
    const audioTrack = persisted.tracks.find((track) => track.kind === 'audio')
    assert.ok(audioTrack, 'rendered project should contain new audio track')
    const audioClip = audioTrack.clips[0]
    assert.ok(audioClip, 'rendered audio track should contain audio clip')
    const midiTrack = persisted.tracks.find((track) => track.kind === 'midi')
    assert.equal(midiTrack?.muted, true)
    const mediaFile = join(env.project, 'media', `${audioClip.mediaId}.wav`)
    assert.ok(existsSync(mediaFile), `rendered media WAV should exist: ${mediaFile}`)
    const wav = analyzeWav(mediaFile)
    assert.equal(wav.bits, 16)
    assert.equal(wav.channels, 2)
    assert.ok(Math.abs(wav.dominantFrequencyHz - 440) <= 4, `freq: ${wav.dominantFrequencyHz}`)
    assert.ok(wav.durationSec > 2.4 && wav.durationSec < 2.65, `duration: ${wav.durationSec}`)
    assert.ok(wav.peak > 0.03, `peak: ${wav.peak}`)
    assert.ok(wav.rms > 0.01, `rms: ${wav.rms}`)
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('golden WAV：真实双击打开编辑器 → 命令面板导出选区 WAV → 头部/PCM 指标', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const sourcePath = join(env.base, 'golden-selection-source.wav')
    const exportedPath = join(env.base, 'golden-selection-export.wav')
    writeToneWav(sourcePath, { freq: 440, seconds: 1.5, sampleRate: 48000, amplitude: 0.3 })
    const sourceBytesBefore = readFileSync(sourcePath)
    await mondo.setOpenDialogPath(sourcePath)
    await mondo.setSaveDialogPath(exportedPath)

    // 1) 导入音频
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const paletteInput = page.locator('[data-command-palette-input]')
    await paletteInput.fill('importAudio')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('.clip-block:not(.midi-clip-block)', { timeout: 15000 })

    // 2) 真实双击音频片段进入编辑器，在波形上拖拽选择 10%–90% 区间（约 1.2s）
    await page.locator('.clip-block:not(.midi-clip-block)').dblclick()
    await page.waitForSelector('.detail-view .waveform')
    const waveform = page.locator('.detail-view .waveform')
    const wfBox = await waveform.boundingBox()
    assert.ok(wfBox, 'detail waveform should have a bounding box')
    await page.mouse.move(wfBox.x + wfBox.width * 0.1, wfBox.y + wfBox.height * 0.5)
    await page.mouse.down()
    await page.mouse.move(wfBox.x + wfBox.width * 0.9, wfBox.y + wfBox.height * 0.5, {
      steps: 8,
    })
    await page.mouse.up()
    await page.waitForTimeout(150)
    assert.match(await page.locator('.editor-foot').innerText(), /选区/)

    // 3) 命令面板导出选区 WAV（应可用）
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await page.locator('[data-command-palette-input]').fill('exportSelectionWav')
    await page.waitForTimeout(120)
    const exportItem = page.locator(
      '.command-palette [data-command-id="file:exportSelectionWav"]',
    )
    assert.equal(await exportItem.getAttribute('data-command-enabled'), 'true')
    await page.locator('[data-command-palette-input]').press('Enter')
    await waitFor(() => wavReady(exportedPath), 10000, 'selection WAV written')

    const wav = analyzeWav(exportedPath)
    assert.equal(wav.bits, 16)
    assert.equal(wav.channels, 1)
    assert.ok(wav.durationSec > 1.12 && wav.durationSec < 1.28, `duration: ${wav.durationSec}`)
    assert.ok(
      Math.abs(wav.dominantFrequencyHz - 440) <= 4,
      `freq: ${wav.dominantFrequencyHz}`,
    )
    assert.ok(wav.peak > 0.05, `peak: ${wav.peak}`)
    assert.ok(wav.rms > 0.03, `rms: ${wav.rms}`)
    assert.deepEqual(readFileSync(sourcePath), sourceBytesBefore)
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('golden WAV：轨道头音量/声像控件真实调节 → 再 Bounce 验证增益比例与硬左声像', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const sourcePath = join(env.base, 'golden-header-440.wav')
    const baselinePath = join(env.base, 'golden-header-baseline.wav')
    const adjustedPath = join(env.base, 'golden-header-adjusted.wav')
    writeToneWav(sourcePath, { freq: 440, seconds: 1.5, sampleRate: 48000, amplitude: 0.3 })
    await mondo.setOpenDialogPath(sourcePath)
    await mondo.setSaveDialogPath(baselinePath)

    // 1) 导入音频并导出基线 Bounce
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const paletteInput = page.locator('[data-command-palette-input]')
    await paletteInput.fill('importAudio')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('.clip-block:not(.midi-clip-block)', { timeout: 15000 })
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(baselinePath), 25000, 'header baseline WAV written')
    const baseline = analyzeWav(baselinePath)
    assertWavGolden(baseline, TONE_440_GOLDEN)

    // 2) 真实轨道头音量旋钮弹层 → 操作滑杆至 gain=0.25 (-12.0 dB)
    const knobs = page.locator('.track-header-v2:has(.track-input-select) .thv-row.bottom .knob')
    await knobs.nth(0).click()
    await page.waitForSelector('.value-knob-popover .value-knob-slider')
    const volumeSlider = page.locator('.value-knob-popover .value-knob-slider')
    await setRangeValue(volumeSlider, 0.25)
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.value-knob-popover .value-knob-current').innerText(), '-12.0 dB')
    await page.mouse.click(5, 5)
    await page.waitForTimeout(100)

    // 3) 真实声像旋钮弹层 → 操作滑杆至 pan=-1 (L100 硬左)
    await knobs.nth(1).click()
    await page.waitForSelector('.value-knob-popover .value-knob-slider')
    const panSlider = page.locator('.value-knob-popover .value-knob-slider')
    await setRangeValue(panSlider, -1)
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.value-knob-popover .value-knob-current').innerText(), 'L100')
    await page.mouse.click(5, 5)
    await page.waitForTimeout(100)

    // 4) 再次导出 Bounce，验证 0.25 倍 RMS、约 0.353 倍单声道峰值与硬左声像
    await mondo.setSaveDialogPath(adjustedPath)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(adjustedPath), 25000, 'header adjusted WAV written')

    const adjusted = analyzeWav(adjustedPath, {
      segments: [{ name: 'mid', startSec: 0.05, endSec: 1.4 }],
    })
    assertWavGolden(adjusted, {
      ...TONE_440_GOLDEN,
      minPeak: 0.03,
      minRms: 0.01,
    })
    const rmsRatio = adjusted.rms / baseline.rms
    assert.ok(rmsRatio > 0.21 && rmsRatio < 0.29, `gain RMS ratio should be ~0.25: ${rmsRatio}`)
    const peakRatio = adjusted.peak / baseline.peak
    assert.ok(peakRatio > 0.30 && peakRatio < 0.41, `hard-left peak ratio should be ~0.353: ${peakRatio}`)
    const comparison = compareWavCorrelation(baselinePath, adjustedPath, {
      startSec: 0.05,
      endSec: 1.4,
      channel: 0,
    })
    assert.ok(comparison.correlation > 0.98, `waveform should stay correlated: ${comparison.correlation}`)
    const channelRms = adjusted.segments.mid.channelRms
    assert.ok(
      channelRms[0] > channelRms[1] * 10,
      `hard-left pan should make left >> right: ${JSON.stringify(channelRms)}`,
    )
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('golden WAV：效果器架真实 UI 添加增益/EQ/压缩/延迟/滤波/混响/失真/合唱/镶边/移相/限制器/颤音/多段动态/自动声像/噪声门并调参 + 预设单步撤销重做 + 自定义预设收藏持久化 + 预设库导出/删除/合并与替换导入 → Bounce 验证 -6dB、1k -12dB 衰减、压缩衰减、延迟尾音、高通衰减、混响尾音、失真波峰因数、合唱/镶边/移相去相关、限制器天花板、颤音包络、预设尾音、多段中频压制、自动声像左右摆动、预设往返与噪声门开闭', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const sourcePath = join(env.base, 'golden-fx-1k.wav')
    const baselinePath = join(env.base, 'golden-fx-baseline.wav')
    const gainPath = join(env.base, 'golden-fx-gain.wav')
    const eqPath = join(env.base, 'golden-fx-eq.wav')
    const compPath = join(env.base, 'golden-fx-comp.wav')
    const delayPath = join(env.base, 'golden-fx-delay.wav')
    const filterPath = join(env.base, 'golden-fx-filter.wav')
    const reverbPath = join(env.base, 'golden-fx-reverb.wav')
    const distortionPath = join(env.base, 'golden-fx-distortion.wav')
    const chorusPath = join(env.base, 'golden-fx-chorus.wav')
    const flangerPath = join(env.base, 'golden-fx-flanger.wav')
    const phaserPath = join(env.base, 'golden-fx-phaser.wav')
    const limiterPath = join(env.base, 'golden-fx-limiter.wav')
    const tremoloPath = join(env.base, 'golden-fx-tremolo.wav')
    const presetPath = join(env.base, 'golden-fx-preset.wav')
    const multibandPath = join(env.base, 'golden-fx-multiband.wav')
    const autopanPath = join(env.base, 'golden-fx-autopan.wav')
    const noiseGateClosedPath = join(env.base, 'golden-fx-noisegate-closed.wav')
    const noiseGateOpenPath = join(env.base, 'golden-fx-noisegate-open.wav')
    // 0.6 峰值用于触发 Chromium DynamicsCompressor 的真实压缩（低电平会因自动补偿增益反而变大）
    writeToneWav(sourcePath, { freq: 1000, seconds: 1.5, sampleRate: 48000, amplitude: 0.6 })
    const sourceBytesBefore = readFileSync(sourcePath)
    const segmentSpec = [
      { name: 'mid', startSec: 0.05, endSec: 1.4 },
      { name: 'tail', startSec: 1.6, endSec: 2.6 },
      // Tremolo 2Hz 满深度：0.125s 处增益峰值、0.375s 处增益谷值
      { name: 'tremoloLoud', startSec: 0.105, endSec: 0.145 },
      { name: 'tremoloQuiet', startSec: 0.355, endSec: 0.395 },
      // Auto-Pan 1Hz 满深度：0.25s 处声像最右、0.75s 处声像最左
      { name: 'autopanRight', startSec: 0.15, endSec: 0.35 },
      { name: 'autopanLeft', startSec: 0.65, endSec: 0.85 },
    ]
    const TONE_1K_GOLDEN = {
      channels: 2,
      sampleRate: 48000,
      bits: 16,
      durationSec: 3.5,
      durationToleranceSec: 0.06,
      minPeak: 0.05,
      maxPeak: 0.95,
      minRms: 0.02,
      dominantFrequencyHz: 1000,
      frequencyToleranceHz: 5,
    }

    async function bounceTo(filePath) {
      await mondo.setSaveDialogPath(filePath)
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      })
      await page.keyboard.press('Control+Shift+M')
      await waitFor(() => wavReady(filePath), 25000, `${filePath} written`)
      return analyzeWav(filePath, { segments: segmentSpec })
    }

    // 1) 导入 1kHz 源音频并导出基线 Bounce
    await mondo.setOpenDialogPath(sourcePath)
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const paletteInput = page.locator('[data-command-palette-input]')
    await paletteInput.fill('importAudio')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('.clip-block:not(.midi-clip-block)', { timeout: 15000 })
    const baseline = await bounceTo(baselinePath)
    assertWavGolden(baseline, TONE_1K_GOLDEN)
    assert.ok(baseline.segments.mid.rms > 0.25, `baseline rms: ${baseline.segments.mid.rms}`)

    // 2) 真实轨道头 FX 按钮打开效果器架
    await page.locator('.track-header-v2 .fx-btn').first().click()
    await page.waitForSelector('.effect-rack')
    const addMenuButton = (index) => page.locator('.effect-rack .add-menu button').nth(index)

    // 3) 添加增益效果（菜单顺序：0 均衡 / 1 压缩 / 2 增益 / 3 声像 / 4 反相）
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(2).click()
    await page.waitForSelector('.fx-card .fx-slider input[type=range]')
    const gainCard = page.locator('.fx-card').first()
    await setRangeValue(gainCard.locator('.fx-slider input[type=range]').first(), 0.5)
    await page.waitForTimeout(120)
    assert.equal(await gainCard.locator('.fx-slider-top strong').first().innerText(), '-6.0 dB')
    const gainWav = await bounceTo(gainPath)
    assertWavGolden(gainWav, { ...TONE_1K_GOLDEN, minPeak: 0.05, minRms: 0.05 })
    const gainRatio = gainWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(gainRatio > 0.44 && gainRatio < 0.56, `gain effect RMS ratio should be ~0.5: ${gainRatio}`)

    // 4) 移除增益效果 → 添加均衡 → 把 1kHz 频段拉到 -12.0 dB（避免削波，验证衰减）
    await gainCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(0).click()
    await page.waitForSelector('.fx-eq')
    const eqCard = page.locator('.fx-card').first()
    const fader = eqCard.locator('.fx-eq-faders .fx-eq-fader-col').nth(5).locator('.fx-eq-fader-v')
    await setRangeValue(fader, -12)
    await page.waitForTimeout(120)
    assert.equal(
      await eqCard.locator('.fx-eq-faders .fx-eq-fader-col').nth(5).locator('.fx-eq-db').innerText(),
      '-12.0',
    )
    const eqWav = await bounceTo(eqPath)
    assertWavGolden(eqWav, { ...TONE_1K_GOLDEN, minPeak: 0.05, minRms: 0.04 })
    const eqRatio = eqWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(eqRatio > 0.21 && eqRatio < 0.29, `1kHz -12dB EQ RMS ratio should be ~0.25: ${eqRatio}`)

    // 5) 移除均衡 → 添加压缩 → 阈值 -60dB / 压缩比 20:1 / 启动 0ms / 释放 100ms
    // 效果链位于声像之后，每声道峰值约 0.42；该组合在 Chromium DynamicsCompressor 上呈真实衰减。
    await eqCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(1).click()
    await page.waitForSelector('.fx-comp')
    const compCard = page.locator('.fx-card').first()
    const compSliders = compCard.locator('.fx-comp-grid .fx-slider input[type=range]')
    assert.equal(await compSliders.count(), 4)
    await setRangeValue(compSliders.nth(0), -60)
    await setRangeValue(compSliders.nth(1), 20)
    await setRangeValue(compSliders.nth(2), 0)
    await setRangeValue(compSliders.nth(3), 0.1)
    await page.waitForTimeout(120)
    const compDisplays = await compCard.locator('.fx-comp-grid .fx-slider-top strong').allInnerTexts()
    assert.deepEqual(compDisplays, ['-60.0 dB', '20.0:1', '0 ms', '100 ms'])
    const compWav = await bounceTo(compPath)
    assertWavGolden(compWav, { ...TONE_1K_GOLDEN, minPeak: 0.05, minRms: 0.03 })
    const compRatio = compWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(
      compRatio > 0.25 && compRatio < 0.5,
      `compressor -60dB/20:1 on 0.6 peak tone should reduce RMS: ${compRatio}`,
    )

    // 6) R0-AO 移除压缩 → 添加延迟 → 250ms / 反馈 50% / 混合 50%
    // 1kHz 正弦在 250ms 延迟下正好同相（250 周期），稳态叠加约 0.5 + 0.5/(1-0.5) = 1.5×。
    await compCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(5).click()
    await page.waitForSelector('.fx-delay')
    const delayCard = page.locator('.fx-card').first()
    const delaySliders = delayCard.locator('.fx-delay .fx-slider input[type=range]')
    assert.equal(await delaySliders.count(), 3)
    await setRangeValue(delaySliders.nth(0), 0.25)
    await setRangeValue(delaySliders.nth(1), 0.5)
    await setRangeValue(delaySliders.nth(2), 0.5)
    await page.waitForTimeout(120)
    const delayDisplays = await delayCard
      .locator('.fx-delay .fx-slider-top strong')
      .allInnerTexts()
    assert.deepEqual(delayDisplays, ['250 ms', '50%', '50%'])
    const delayWav = await bounceTo(delayPath)
    assertWavGolden(delayWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.05,
      minRms: 0.04,
      maxPeak: 0.98,
    })
    // 1.5s 片段结束后，延迟反馈在 tail（1.6–2.6s）产生可测回声能量；基线 tail 近似静音。
    assert.ok(
      delayWav.segments.tail.rms > 0.03,
      `delay feedback tail should retain audible echo: ${delayWav.segments.tail.rms}`,
    )
    assert.ok(
      delayWav.segments.tail.rms > baseline.segments.tail.rms * 10,
      `delay tail RMS should exceed dry baseline tail: ${delayWav.segments.tail.rms} vs ${baseline.segments.tail.rms}`,
    )

    // 7) R0-AP 移除延迟 → 添加滤波 → 高通 4000Hz / Q 1.0（1kHz 基频 2 阶高通约衰减 -24dB）
    await delayCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(6).click()
    await page.waitForSelector('.fx-filter')
    const filterCard = page.locator('.fx-card').first()
    await filterCard.locator('.fx-filter-mode select').selectOption('1')
    const filterSliders = filterCard.locator('.fx-filter .fx-slider input[type=range]')
    assert.equal(await filterSliders.count(), 2)
    await setRangeValue(filterSliders.nth(0), 4000)
    await setRangeValue(filterSliders.nth(1), 1)
    await page.waitForTimeout(120)
    assert.equal(await filterCard.locator('.fx-filter-mode select').inputValue(), '1')
    assert.deepEqual(
      await filterCard.locator('.fx-filter .fx-slider-top strong').allInnerTexts(),
      ['4.00 kHz', '1.0'],
    )
    const filterWav = await bounceTo(filterPath)
    assertWavGolden(filterWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.01,
      minRms: 0.005,
      maxPeak: 0.95,
      frequencyToleranceHz: 10,
    })
    const filterRatio = filterWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(
      filterRatio > 0.03 && filterRatio < 0.12,
      `4kHz high-pass should attenuate 1kHz tone to ~0.06 ratio: ${filterRatio}`,
    )

    // 8) R0-AQ 移除滤波 → 添加混响 → 衰减 1.2s / 混合 50%（Convolver 尾音延续至源片段结束之后）
    await filterCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(7).click()
    await page.waitForSelector('.fx-reverb')
    const reverbCard = page.locator('.fx-card').first()
    const reverbSliders = reverbCard.locator('.fx-reverb .fx-slider input[type=range]')
    assert.equal(await reverbSliders.count(), 2)
    await setRangeValue(reverbSliders.nth(0), 1.2)
    await setRangeValue(reverbSliders.nth(1), 0.5)
    await page.waitForTimeout(120)
    assert.deepEqual(
      await reverbCard.locator('.fx-reverb .fx-slider-top strong').allInnerTexts(),
      ['1.2 s', '50%'],
    )
    const reverbWav = await bounceTo(reverbPath)
    assertWavGolden(reverbWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.02,
      minRms: 0.01,
      maxPeak: 0.95,
      dominantFrequencyHz: undefined,
    })
    assert.ok(
      reverbWav.segments.tail.rms > 0.01,
      `reverb convolution tail should remain audible after clip end: ${reverbWav.segments.tail.rms}`,
    )
    assert.ok(
      reverbWav.segments.tail.rms > baseline.segments.tail.rms * 5,
      `reverb tail RMS should exceed dry baseline tail: ${reverbWav.segments.tail.rms} vs ${baseline.segments.tail.rms}`,
    )

    // 9) R0-AR 移除混响 → 添加失真 → 驱动 20 / 混合 100% / 输出 50%
    await reverbCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(8).click()
    await page.waitForSelector('.fx-distortion')
    const distortionCard = page.locator('.fx-card').first()
    const distortionSliders = distortionCard.locator('.fx-distortion .fx-slider input[type=range]')
    assert.equal(await distortionSliders.count(), 3)
    await setRangeValue(distortionSliders.nth(0), 20)
    await setRangeValue(distortionSliders.nth(1), 1)
    await setRangeValue(distortionSliders.nth(2), 0.5)
    await page.waitForTimeout(120)
    assert.deepEqual(
      await distortionCard.locator('.fx-distortion .fx-slider-top strong').allInnerTexts(),
      ['x20.0', '100%', '50%'],
    )
    const distortionWav = await bounceTo(distortionPath)
    assertWavGolden(distortionWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.1,
      minRms: 0.1,
      maxPeak: 0.95,
      frequencyToleranceHz: 10,
    })
    // tanh 高驱动把正弦压成近方波：RMS/峰值（波峰因数）从正弦 ~0.71 提升到 >0.9
    const baselineCrest = baseline.segments.mid.rms / baseline.segments.mid.peak
    const distortionCrest = distortionWav.segments.mid.rms / distortionWav.segments.mid.peak
    assert.ok(
      baselineCrest > 0.65 && baselineCrest < 0.76,
      `dry sine crest factor should be ~0.71: ${baselineCrest}`,
    )
    assert.ok(
      distortionCrest > 0.9 && distortionCrest < 1.0,
      `tanh distortion should flatten the tone into near-square crest factor: ${distortionCrest}`,
    )
    const distortionRatio = distortionWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(
      distortionRatio > 1.05 && distortionRatio < 1.3,
      `drive 20 / output 50% should raise RMS ratio to ~1.17: ${distortionRatio}`,
    )

    // 10) R0-AS 移除失真 → 添加合唱 → 速率 1Hz / 深度 6ms / 基础延迟 12ms / 混合 50%
    await distortionCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(9).click()
    await page.waitForSelector('.fx-chorus')
    const chorusCard = page.locator('.fx-card').first()
    const chorusSliders = chorusCard.locator('.fx-chorus .fx-slider input[type=range]')
    assert.equal(await chorusSliders.count(), 4)
    await setRangeValue(chorusSliders.nth(0), 1)
    await setRangeValue(chorusSliders.nth(1), 0.006)
    await setRangeValue(chorusSliders.nth(2), 0.012)
    await setRangeValue(chorusSliders.nth(3), 0.5)
    await page.waitForTimeout(120)
    assert.deepEqual(
      await chorusCard.locator('.fx-chorus .fx-slider-top strong').allInnerTexts(),
      ['1.00 Hz', '6 ms', '12 ms', '50%'],
    )
    const chorusWav = await bounceTo(chorusPath)
    assertWavGolden(chorusWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.05,
      minRms: 0.05,
      maxPeak: 0.95,
      dominantFrequencyHz: undefined,
    })
    const chorusRatio = chorusWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(
      chorusRatio > 0.45 && chorusRatio < 1.25,
      `chorus dry+wet should keep RMS in a plausible comb range: ${chorusRatio}`,
    )
    const chorusComparison = compareWavCorrelation(baselinePath, chorusPath, {
      startSec: 0.05,
      endSec: 1.4,
      channel: 0,
    })
    assert.ok(
      chorusComparison.correlation < 0.85 && chorusComparison.correlation > -0.2,
      `LFO-modulated chorus delay should decorrelate the tone from dry baseline: ${chorusComparison.correlation}`,
    )

    // 11) R0-AT 移除合唱 → 添加镶边 → 速率 0.5Hz / 深度 2ms / 基础延迟 3ms / 反馈 60% / 混合 50%
    await chorusCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(10).click()
    await page.waitForSelector('.fx-flanger')
    const flangerCard = page.locator('.fx-card').first()
    const flangerSliders = flangerCard.locator('.fx-flanger .fx-slider input[type=range]')
    assert.equal(await flangerSliders.count(), 5)
    await setRangeValue(flangerSliders.nth(0), 0.5)
    await setRangeValue(flangerSliders.nth(1), 0.002)
    await setRangeValue(flangerSliders.nth(2), 0.003)
    await setRangeValue(flangerSliders.nth(3), 0.6)
    await setRangeValue(flangerSliders.nth(4), 0.5)
    await page.waitForTimeout(120)
    assert.deepEqual(
      await flangerCard.locator('.fx-flanger .fx-slider-top strong').allInnerTexts(),
      ['0.50 Hz', '2 ms', '3 ms', '60%', '50%'],
    )
    const flangerWav = await bounceTo(flangerPath)
    assertWavGolden(flangerWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.05,
      minRms: 0.05,
      maxPeak: 0.95,
      dominantFrequencyHz: undefined,
    })
    const flangerRatio = flangerWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(
      flangerRatio > 0.35 && flangerRatio < 1.4,
      `flanger dry+wet+feedback should keep RMS in a plausible comb range: ${flangerRatio}`,
    )
    const flangerComparison = compareWavCorrelation(baselinePath, flangerPath, {
      startSec: 0.05,
      endSec: 1.4,
      channel: 0,
    })
    assert.ok(
      flangerComparison.correlation < 0.85 && flangerComparison.correlation > -0.3,
      `feedback-modulated flanger delay should decorrelate the tone from dry baseline: ${flangerComparison.correlation}`,
    )

    // 12) R0-AU 移除镶边 → 添加移相 → 速率 0.5Hz / 中心 1000Hz / 深度 800Hz / 混合 50%
    await flangerCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(11).click()
    await page.waitForSelector('.fx-phaser')
    const phaserCard = page.locator('.fx-card').first()
    const phaserSliders = phaserCard.locator('.fx-phaser .fx-slider input[type=range]')
    assert.equal(await phaserSliders.count(), 4)
    await setRangeValue(phaserSliders.nth(0), 0.5)
    await setRangeValue(phaserSliders.nth(1), 1000)
    await setRangeValue(phaserSliders.nth(2), 800)
    await setRangeValue(phaserSliders.nth(3), 0.5)
    await page.waitForTimeout(120)
    assert.deepEqual(
      await phaserCard.locator('.fx-phaser .fx-slider-top strong').allInnerTexts(),
      ['0.50 Hz', '1.00 kHz', '800 Hz', '50%'],
    )
    const phaserWav = await bounceTo(phaserPath)
    assertWavGolden(phaserWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.05,
      minRms: 0.05,
      maxPeak: 0.95,
      dominantFrequencyHz: undefined,
    })
    const phaserRatio = phaserWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(
      phaserRatio > 0.4 && phaserRatio < 1.4,
      `phaser dry+allpass should keep RMS in a plausible phase-mix range: ${phaserRatio}`,
    )
    const phaserComparison = compareWavCorrelation(baselinePath, phaserPath, {
      startSec: 0.05,
      endSec: 1.4,
      channel: 0,
    })
    assert.ok(
      phaserComparison.correlation < 0.85 && phaserComparison.correlation > -0.6,
      `sweeping 4-stage allpass phaser should decorrelate the tone from dry baseline: ${phaserComparison.correlation}`,
    )

    // 13) R0-AV 移除移相 → 添加限制器 → 天花板 -12 dB / 混合 100%（软限制 tanh 天花板）
    await phaserCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(12).click()
    await page.waitForSelector('.fx-limiter')
    const limiterCard = page.locator('.fx-card').first()
    const limiterSliders = limiterCard.locator('.fx-limiter .fx-slider input[type=range]')
    assert.equal(await limiterSliders.count(), 2)
    await setRangeValue(limiterSliders.nth(0), -12)
    await setRangeValue(limiterSliders.nth(1), 1)
    await page.waitForTimeout(120)
    assert.deepEqual(
      await limiterCard.locator('.fx-limiter .fx-slider-top strong').allInnerTexts(),
      ['-12.0 dB', '100%'],
    )
    const limiterWav = await bounceTo(limiterPath)
    assertWavGolden(limiterWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.05,
      minRms: 0.05,
      maxPeak: 0.95,
      dominantFrequencyHz: undefined,
    })
    const ceilingLinear = Math.pow(10, -12 / 20)
    // 效果链位于声像之前：基线 0.6 源幅度经等功率声像后峰值约 0.424，限制器天花板同样按该声道增益折算
    const channelPanGain = baseline.segments.mid.peak / 0.6
    const expectedCeiling = ceilingLinear * channelPanGain
    assert.ok(
      limiterWav.segments.mid.peak <= expectedCeiling * 1.01,
      `limiter peak ${limiterWav.segments.mid.peak} should not exceed channel ceiling ${expectedCeiling}`,
    )
    assert.ok(
      limiterWav.segments.mid.peak > expectedCeiling * 0.85,
      `limiter peak ${limiterWav.segments.mid.peak} should approach channel ceiling ${expectedCeiling}`,
    )
    const limiterPeakRatio = limiterWav.segments.mid.peak / baseline.segments.mid.peak
    assert.ok(
      limiterPeakRatio > 0.34 && limiterPeakRatio < 0.48,
      `ceiling -12dB should reduce 0.6 peak to ~0.41 ratio: ${limiterPeakRatio}`,
    )
    const limiterRmsRatio = limiterWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(
      limiterRmsRatio > 0.42 && limiterRmsRatio < 0.56,
      `ceiling -12dB should reduce RMS ratio to ~0.50: ${limiterRmsRatio}`,
    )

    // 14) R0-AW 移除限制器 → 添加颤音 → 速率 2Hz / 深度 100%（增益在 0..1 间正弦摆动）
    await limiterCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(13).click()
    await page.waitForSelector('.fx-tremolo')
    const tremoloCard = page.locator('.fx-card').first()
    const tremoloSliders = tremoloCard.locator('.fx-tremolo .fx-slider input[type=range]')
    assert.equal(await tremoloSliders.count(), 2)
    await setRangeValue(tremoloSliders.nth(0), 2)
    await setRangeValue(tremoloSliders.nth(1), 1)
    await page.waitForTimeout(120)
    assert.deepEqual(
      await tremoloCard.locator('.fx-tremolo .fx-slider-top strong').allInnerTexts(),
      ['2.00 Hz', '100%'],
    )
    const tremoloWav = await bounceTo(tremoloPath)
    assertWavGolden(tremoloWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.05,
      minRms: 0.05,
      maxPeak: 0.95,
      dominantFrequencyHz: undefined,
    })
    // 满深度正弦振幅调制：平均增益 0.5 → 增益 RMS = sqrt(0.375) ≈ 0.612，峰值仍约为 1
    const tremoloRmsRatio = tremoloWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(
      tremoloRmsRatio > 0.52 && tremoloRmsRatio < 0.68,
      `full-depth tremolo should scale RMS by ~0.612: ${tremoloRmsRatio}`,
    )
    const tremoloPeakRatio = tremoloWav.segments.mid.peak / baseline.segments.mid.peak
    assert.ok(
      tremoloPeakRatio > 0.85 && tremoloPeakRatio < 1.05,
      `tremolo peak should reach ~1 when LFO passes max: ${tremoloPeakRatio}`,
    )
    const loudRms = tremoloWav.segments.tremoloLoud.rms
    const quietRms = tremoloWav.segments.tremoloQuiet.rms
    assert.ok(
      loudRms > baseline.segments.mid.rms * 0.8,
      `tremolo loud window near LFO peak should approach baseline RMS: ${loudRms}`,
    )
    assert.ok(
      quietRms < baseline.segments.mid.rms * 0.2,
      `tremolo quiet window near LFO trough should be strongly attenuated: ${quietRms}`,
    )
    assert.ok(
      loudRms > quietRms * 5,
      `tremolo loud/quiet envelope contrast should be > 5x: ${loudRms} vs ${quietRms}`,
    )

    // 15) R0-AX 移除颤音 → 添加延迟 → 选择“长回声 450ms”预设 → 单步 Ctrl+Z/Ctrl+Y 整组切回/恢复 → Bounce 尾音
    await tremoloCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(5).click()
    await page.waitForSelector('.fx-delay')
    const presetCard = page.locator('.fx-card').first()
    const presetSelect = presetCard.locator('.fx-preset-select')
    assert.equal(await presetSelect.count(), 1)
    assert.equal(await presetSelect.inputValue(), 'custom')
    const presetOptionValues = await presetSelect
      .locator('option')
      .evaluateAll((options) => options.map((o) => o.value))
    assert.deepEqual(presetOptionValues, ['custom', 'slapback', 'echo', 'dub'])
    await presetSelect.selectOption('echo')
    await page.waitForTimeout(120)
    assert.equal(await presetSelect.inputValue(), 'echo')
    assert.deepEqual(
      await presetCard.locator('.fx-delay .fx-slider-top strong').allInnerTexts(),
      ['450 ms', '50%', '50%'],
    )
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(150)
    assert.equal(await presetSelect.inputValue(), 'custom')
    assert.deepEqual(
      await presetCard.locator('.fx-delay .fx-slider-top strong').allInnerTexts(),
      ['250 ms', '30%', '30%'],
    )
    await page.keyboard.press('Control+y')
    await page.waitForTimeout(150)
    assert.equal(await presetSelect.inputValue(), 'echo')
    assert.deepEqual(
      await presetCard.locator('.fx-delay .fx-slider-top strong').allInnerTexts(),
      ['450 ms', '50%', '50%'],
    )
    const presetWav = await bounceTo(presetPath)
    assertWavGolden(presetWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.05,
      minRms: 0.04,
      maxPeak: 0.98,
    })
    assert.ok(
      presetWav.segments.tail.rms > 0.03,
      `preset echo tail should retain audible echo: ${presetWav.segments.tail.rms}`,
    )
    assert.ok(
      presetWav.segments.tail.rms > baseline.segments.tail.rms * 10,
      `preset echo tail RMS should exceed dry baseline tail: ${presetWav.segments.tail.rms} vs ${baseline.segments.tail.rms}`,
    )

    // 16) R0-AY 移除延迟 → 添加多段动态 → 低频 0dB / 中频 -60dB / 高频 0dB / 压缩比 20:1（仅中频带 1kHz 被强压缩）
    await presetCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(14).click()
    await page.waitForSelector('.fx-multiband')
    const multibandCard = page.locator('.fx-card').first()
    const multibandSliders = multibandCard.locator('.fx-multiband .fx-slider input[type=range]')
    assert.equal(await multibandSliders.count(), 4)
    await setRangeValue(multibandSliders.nth(0), 0)
    await setRangeValue(multibandSliders.nth(1), -60)
    await setRangeValue(multibandSliders.nth(2), 0)
    await setRangeValue(multibandSliders.nth(3), 20)
    await page.waitForTimeout(120)
    assert.deepEqual(
      await multibandCard.locator('.fx-multiband .fx-slider-top strong').allInnerTexts(),
      ['0.0 dB', '-60.0 dB', '0.0 dB', '20.0:1'],
    )
    const multibandWav = await bounceTo(multibandPath)
    assertWavGolden(multibandWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.03,
      minRms: 0.003,
      maxPeak: 0.95,
      frequencyToleranceHz: 10,
    })
    const multibandRatio = multibandWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(
      multibandRatio > 0.01 && multibandRatio < 0.08,
      `only the 1kHz mid band compressed at -60dB/20:1 should leave mostly band leakage (~0.023 ratio): ${multibandRatio}`,
    )
    const multibandPeakRatio = multibandWav.segments.mid.peak / baseline.segments.mid.peak
    assert.ok(
      multibandPeakRatio < 0.2,
      `mid band heavy compression should reduce peak to <20% of baseline: ${multibandPeakRatio}`,
    )

    // 17) R0-AZ 移除多段动态 → 添加自动声像 → 速率 1Hz / 深度 100%（0.25s 最右、0.75s 最左）
    await multibandCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(15).click()
    await page.waitForSelector('.fx-autopan')
    const autopanCard = page.locator('.fx-card').first()
    const autopanSliders = autopanCard.locator('.fx-autopan .fx-slider input[type=range]')
    assert.equal(await autopanSliders.count(), 2)
    await setRangeValue(autopanSliders.nth(0), 1)
    await setRangeValue(autopanSliders.nth(1), 1)
    await page.waitForTimeout(120)
    assert.deepEqual(
      await autopanCard.locator('.fx-autopan .fx-slider-top strong').allInnerTexts(),
      ['1.00 Hz', '100%'],
    )
    const autopanWav = await bounceTo(autopanPath)
    assertWavGolden(autopanWav, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.05,
      minRms: 0.05,
      maxPeak: 0.95,
      dominantFrequencyHz: undefined,
    })
    const rightRms = autopanWav.segments.autopanRight.channelRms
    const leftRms = autopanWav.segments.autopanLeft.channelRms
    assert.ok(
      rightRms[1] > rightRms[0] * 3,
      `autopan right window (0.15-0.35s) should favor right channel: ${rightRms}`,
    )
    assert.ok(
      leftRms[0] > leftRms[1] * 3,
      `autopan left window (0.65-0.85s) should favor left channel: ${leftRms}`,
    )
    const autopanRmsRatio = autopanWav.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(
      autopanRmsRatio > 0.6 && autopanRmsRatio < 1.25,
      `equal-power autopan should preserve overall RMS within range: ${autopanRmsRatio}`,
    )

    // 18) R0-BA 自定义预设：保存当前 Auto-Pan 参数为“我的自动声像” → 自动匹配/收藏 → 改参数后再应用 → localStorage 持久化
    await autopanCard.locator('.fx-preset-save-btn').click()
    await autopanCard.locator('.fx-preset-name').fill('我的自动声像')
    await autopanCard.locator('.fx-preset-save-submit').click()
    await page.waitForTimeout(120)
    const userPresetValue = await autopanCard.locator('.fx-preset-select').inputValue()
    assert.match(userPresetValue, /^u_/)
    assert.equal(
      await autopanCard.locator('.fx-preset-select option:checked').innerText(),
      '我的自动声像',
    )
    const favButton = autopanCard.locator('.fx-preset-fav')
    assert.equal(await favButton.innerText(), '☆')
    await favButton.click()
    await page.waitForTimeout(80)
    assert.equal(await favButton.innerText(), '★')
    assert.equal(
      await autopanCard.locator('.fx-preset-select option:checked').innerText(),
      '★ 我的自动声像',
    )
    const autopanSlidersAfter = autopanCard.locator('.fx-autopan .fx-slider input[type=range]')
    await setRangeValue(autopanSlidersAfter.nth(1), 0.5)
    await page.waitForTimeout(120)
    assert.equal(await autopanCard.locator('.fx-preset-select').inputValue(), 'custom')
    await autopanCard.locator('.fx-preset-select').selectOption(userPresetValue)
    await page.waitForTimeout(120)
    assert.deepEqual(
      await autopanCard.locator('.fx-autopan .fx-slider-top strong').allInnerTexts(),
      ['1.00 Hz', '100%'],
    )
    const storedPresets = await page.evaluate(() =>
      localStorage.getItem('mondo.effectPresets.v1'),
    )
    assert.ok(
      storedPresets && storedPresets.includes('我的自动声像'),
      `user preset should persist to localStorage: ${storedPresets}`,
    )
    const parsedStoredPresets = JSON.parse(storedPresets)
    assert.equal(parsedStoredPresets.version, 1)
    assert.equal(parsedStoredPresets.presets.length, 1)
    assert.equal(parsedStoredPresets.presets[0].type, 'autopan')
    assert.equal(parsedStoredPresets.presets[0].name, '我的自动声像')
    assert.deepEqual(parsedStoredPresets.favorites, [`autopan:${userPresetValue}`])

    // 19) R0-BB 预设库导出 JSON → 删除自定义预设（应用内确认弹窗）→ 从导出文件导入恢复
    const exportPresetPath = join(env.base, 'mondo-effect-presets.json')
    await mondo.setSaveDialogPath(exportPresetPath)
    await page.locator('.effect-rack-header .rack-export-presets').click()
    let exportedLibrary = null
    await waitFor(
      () => {
        try {
          const parsed = JSON.parse(readFileSync(exportPresetPath, 'utf8'))
          if (parsed && parsed.kind === 'mondo.effect-presets') {
            exportedLibrary = parsed
            return true
          }
        } catch {
          /* 等待导出文件完整写入 */
        }
        return false
      },
      10000,
      'preset library exported',
    )
    assert.ok(exportedLibrary, 'preset library export should be valid JSON')
    assert.equal(exportedLibrary.version, 1)
    assert.equal(exportedLibrary.kind, 'mondo.effect-presets')
    assert.equal(exportedLibrary.presets.length, 1)
    assert.equal(exportedLibrary.presets[0].type, 'autopan')
    assert.equal(exportedLibrary.presets[0].name, '我的自动声像')
    assert.deepEqual(exportedLibrary.favorites, [`autopan:${userPresetValue}`])

    await autopanCard.locator('.fx-preset-delete').click()
    await page.waitForSelector('[data-testid="confirm-dialog"]')
    assert.match(
      await page.locator('[data-testid="confirm-dialog"]').innerText(),
      /删除自定义预设/,
    )
    await page.locator('[data-testid="confirm-dialog"] [data-confirm-ok]').click()
    await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog"]'))
    await page.waitForTimeout(120)
    assert.equal(await autopanCard.locator('.fx-preset-select').inputValue(), 'custom')
    assert.equal(await autopanCard.locator('.fx-preset-fav').isDisabled(), true)
    const deletedStored = JSON.parse(
      await page.evaluate(() => localStorage.getItem('mondo.effectPresets.v1')),
    )
    assert.deepEqual(deletedStored.presets, [])
    assert.deepEqual(deletedStored.favorites, [])

    await mondo.setOpenDialogPath(exportPresetPath)
    await page.locator('.effect-rack-header .rack-import-presets').click()
    await page.locator('.effect-rack-header .rack-import-merge').click()
    await page.waitForSelector('[data-testid="confirm-dialog"]')
    const mergePreviewText = await page.locator('[data-testid="confirm-dialog"]').innerText()
    assert.match(mergePreviewText, /合并导入用户预设库/)
    assert.match(mergePreviewText, /含 1 个预设、1 个收藏/)
    assert.match(mergePreviewText, /保留现有 0 个预设/)
    await page.locator('[data-testid="confirm-dialog"] [data-confirm-ok]').click()
    await page.waitForFunction(
      (expected) => document.querySelector('.fx-card .fx-preset-select')?.value === expected,
      userPresetValue,
      { timeout: 10000 },
    )
    assert.equal(await autopanCard.locator('.fx-preset-fav').innerText(), '★')
    assert.deepEqual(
      await autopanCard.locator('.fx-autopan .fx-slider-top strong').allInnerTexts(),
      ['1.00 Hz', '100%'],
    )
    const restoredStored = JSON.parse(
      await page.evaluate(() => localStorage.getItem('mondo.effectPresets.v1')),
    )
    assert.equal(restoredStored.presets[0].id, userPresetValue)
    assert.equal(restoredStored.presets[0].name, '我的自动声像')
    assert.ok(restoredStored.favorites.includes(`autopan:${userPresetValue}`))

    // R0-BG：保存第二个临时预设 → “替换全部…” 预览计数并确认 → 仅保留导出文件中的 1 个预设/1 个收藏
    const autopanDepthAfter = autopanCard.locator('.fx-autopan .fx-slider input[type=range]').nth(1)
    await setRangeValue(autopanDepthAfter, 0.5)
    await page.waitForTimeout(120)
    await autopanCard.locator('.fx-preset-save-btn').click()
    await autopanCard.locator('.fx-preset-name').fill('临时预设')
    await autopanCard.locator('.fx-preset-save-submit').click()
    await page.waitForTimeout(120)
    assert.equal(
      JSON.parse(await page.evaluate(() => localStorage.getItem('mondo.effectPresets.v1'))).presets
        .length,
      2,
    )
    await mondo.setOpenDialogPath(exportPresetPath)
    await page.locator('.effect-rack-header .rack-import-presets').click()
    await page.locator('.effect-rack-header .rack-import-replace').click()
    await page.waitForSelector('[data-testid="confirm-dialog"]')
    const replacePreviewText = await page.locator('[data-testid="confirm-dialog"]').innerText()
    assert.match(replacePreviewText, /替换导入用户预设库/)
    assert.match(replacePreviewText, /含 1 个预设、1 个收藏/)
    assert.match(replacePreviewText, /清空当前 2 个预设与 1 个收藏/)
    await page.locator('[data-testid="confirm-dialog"] [data-confirm-ok]').click()
    await page.waitForFunction(() => {
      try {
        const stored = JSON.parse(localStorage.getItem('mondo.effectPresets.v1') ?? '')
        return (
          stored.presets?.length === 1 &&
          stored.presets[0]?.name === '我的自动声像' &&
          stored.favorites?.length === 1
        )
      } catch {
        return false
      }
    })
    const replacedStored = JSON.parse(
      await page.evaluate(() => localStorage.getItem('mondo.effectPresets.v1')),
    )
    assert.equal(replacedStored.presets[0].id, userPresetValue)
    assert.deepEqual(replacedStored.favorites, [`autopan:${userPresetValue}`])

    // 20) R0-BD 移除自动声像 → 添加噪声门（AudioWorklet）→ 阈值 -3dB 关闭 → 阈值 -12dB 打开
    await autopanCard.locator('.fx-remove').click()
    await page.waitForFunction(() => document.querySelectorAll('.fx-card').length === 0)
    await page.locator('.effect-rack .fx-add-btn').click()
    await addMenuButton(16).click()
    await page.waitForSelector('.fx-noisegate')
    const noiseGateCard = page.locator('.fx-card').first()
    const noiseGateSliders = noiseGateCard.locator('.fx-noisegate .fx-slider input[type=range]')
    assert.equal(await noiseGateSliders.count(), 4)
    await setRangeValue(noiseGateSliders.nth(0), -3)
    await setRangeValue(noiseGateSliders.nth(1), 0.005)
    await setRangeValue(noiseGateSliders.nth(2), 0.15)
    await setRangeValue(noiseGateSliders.nth(3), -60)
    await page.waitForTimeout(120)
    assert.deepEqual(
      await noiseGateCard.locator('.fx-noisegate .fx-slider-top strong').allInnerTexts(),
      ['-3.0 dB', '5 ms', '150 ms', '-60.0 dB'],
    )
    const noiseGateClosed = await bounceTo(noiseGateClosedPath)
    assertWavGolden(noiseGateClosed, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.00005,
      minRms: 0.00003,
      maxPeak: 0.95,
      dominantFrequencyHz: undefined,
    })
    const gateClosedRatio = noiseGateClosed.segments.mid.peak / baseline.segments.mid.peak
    assert.ok(
      gateClosedRatio < 0.01,
      `threshold -3dB above 0.6 input peak should close gate to ~range -60dB: ${gateClosedRatio}`,
    )
    await setRangeValue(noiseGateSliders.nth(0), -12)
    await page.waitForTimeout(120)
    const noiseGateOpen = await bounceTo(noiseGateOpenPath)
    assertWavGolden(noiseGateOpen, {
      ...TONE_1K_GOLDEN,
      minPeak: 0.1,
      minRms: 0.1,
      maxPeak: 0.95,
      frequencyToleranceHz: 10,
    })
    const gateOpenRmsRatio = noiseGateOpen.segments.mid.rms / baseline.segments.mid.rms
    assert.ok(
      gateOpenRmsRatio > 0.9 && gateOpenRmsRatio < 1.05,
      `threshold -12dB below input peak should open gate and preserve RMS: ${gateOpenRmsRatio}`,
    )
    const gateOpenPeakRatio = noiseGateOpen.segments.mid.peak / baseline.segments.mid.peak
    assert.ok(
      gateOpenPeakRatio > 0.9 && gateOpenPeakRatio < 1.05,
      `open gate should preserve peak: ${gateOpenPeakRatio}`,
    )
    assert.deepEqual(readFileSync(sourcePath), sourceBytesBefore)
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('golden WAV：采样器工程真实打开/编辑器换源与 Root note → Bounce 频率映射与保存重载', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const fixtureDir = join(env.base, '采样器工程')
    writeSamplerProjectFixture(fixtureDir)
    await mondo.setOpenDialogPath(fixtureDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+o')
    await page.waitForSelector('.track-header-v2 .instrument-btn.sampler', { timeout: 15000 })
    await page.waitForSelector('.clip-block.midi-clip-block', { timeout: 15000 })
    assert.match(await page.title(), /采样器工程/)

    const goldenBase = {
      channels: 2,
      sampleRate: 48000,
      bits: 16,
      durationSec: SAMPLER_PROJECT_COUNTS.bounceDurationSec,
      durationToleranceSec: 0.06,
      minPeak: 0.03,
      maxPeak: 0.95,
      minRms: 0.01,
    }
    async function bounceTo(filePath, expectedFreq, tolerance = 5) {
      await mondo.setSaveDialogPath(filePath)
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      })
      await page.keyboard.press('Control+Shift+M')
      await waitFor(() => wavReady(filePath), 25000, `${filePath} written`)
      const wav = analyzeWav(filePath)
      assertWavGolden(wav, {
        ...goldenBase,
        dominantFrequencyHz: expectedFreq,
        frequencyToleranceHz: tolerance,
      })
      assert.ok(wav.peak > 0.05, `sampler bounce peak too low: ${wav.peak}`)
      return wav
    }

    // 1) 初始工程：采样源 440Hz、root=60、MIDI 音高 C5(72) → rate 2 → 880Hz
    await bounceTo(join(env.base, 'sampler-baseline.wav'), 880)

    // 2) 真实采样器编辑器换源到 Tone B(880Hz)，root 仍 60 → rate 2 → 1760Hz
    await page.locator('.track-header-v2 .instrument-btn.sampler').first().click()
    await page.waitForSelector('.sampler-editor')
    const sourceSelect = page.locator('.sampler-editor select')
    const optionValues = await sourceSelect
      .locator('option')
      .evaluateAll((opts) => opts.map((o) => o.value))
    assert.deepEqual(optionValues, ['tone_a', 'tone_b'])
    await sourceSelect.selectOption('tone_b')
    await page.waitForTimeout(120)
    assert.match(await page.locator('.sampler-editor .sampler-sub').innerText(), /Tone B 880/)
    await page.locator('.sampler-editor .assistant-primary').click()
    await page.waitForFunction(() => !document.querySelector('.sampler-editor'))
    await bounceTo(join(env.base, 'sampler-source-b.wav'), 1760, 8)

    // 3) 再次打开编辑器，Root note 改为 72(C5) → rate 1 → 880Hz
    await page.locator('.track-header-v2 .instrument-btn.sampler').first().click()
    await page.waitForSelector('.sampler-editor')
    const rootInput = page.locator('.sampler-editor .sampler-root-row input')
    await rootInput.fill('72')
    await page.waitForTimeout(100)
    assert.equal(await page.locator('.sampler-editor .sampler-root-row strong').innerText(), 'C5')
    await page.locator('.sampler-editor .assistant-primary').click()
    await page.waitForFunction(() => !document.querySelector('.sampler-editor'))
    await bounceTo(join(env.base, 'sampler-root72.wav'), 880)

    // 4) Ctrl+S 保存已加载工程，断言 project.json sampler 字段与媒体文件落盘
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    const projectJsonPath = join(fixtureDir, 'project.json')
    await waitFor(
      () => {
        try {
          const saved = JSON.parse(readFileSync(projectJsonPath, 'utf8'))
          const track = saved.tracks?.find((t) => t.id === 't_sampler')
          return (
            track?.sampler?.sampleFile === 'tone_b' &&
            track.sampler.sampleMediaId === 'tone_b' &&
            track.sampler.rootNote === 72
          )
        } catch {
          return false
        }
      },
      10000,
      'saved sampler project',
    )
    const saved = JSON.parse(readFileSync(projectJsonPath, 'utf8'))
    assert.equal(saved.version, 10)
    const savedSampler = saved.tracks.find((t) => t.id === 't_sampler').sampler
    assert.equal(savedSampler.sampleName, 'Tone B 880')
    assert.equal(savedSampler.rootNote, 72)
    assert.equal(savedSampler.sampleMediaId, 'tone_b')
    assert.ok(existsSync(join(fixtureDir, 'media', 'tone_a.wav')))
    assert.ok(existsSync(join(fixtureDir, 'media', 'tone_b.wav')))

    // 等标题去脏再 Ctrl+N，避免文件已落盘但 isDirty 尚未清除时弹出未保存确认
    await page.waitForFunction(() => !document.title.endsWith('*'), undefined, { timeout: 10000 })

    // 5) 新建空工程后重新打开已保存工程，重载后 Bounce 仍为 880Hz
    await page.keyboard.press('Control+n')
    await page.waitForFunction(
      () => document.querySelectorAll('.track-header-v2').length <= 1,
      undefined,
      { timeout: 10000 },
    )
    await page.keyboard.press('Control+o')
    await page.waitForSelector('.track-header-v2 .instrument-btn.sampler', { timeout: 15000 })
    await page.waitForSelector('.clip-block.midi-clip-block', { timeout: 15000 })
    await bounceTo(join(env.base, 'sampler-reloaded.wav'), 880)
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('golden WAV：真实 .sf2 载入/Program 切换/生成器 pan/attenuation/pmod+imod 调制器/initialFilterFc 低通 → 离线 Bounce 与保存元数据', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const sf2Path = join(env.base, GOLDEN_SF2.fileName)
    writeGoldenSf2(sf2Path)
    const fixtureDir = join(env.base, 'SF2 工程')
    writeSf2ProjectFixture(fixtureDir)
    await mondo.setOpenDialogPath(fixtureDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+o')
    await page.waitForSelector('.track-header-v2 .instrument-btn', { timeout: 15000 })
    await page.waitForSelector('.clip-block.midi-clip-block', { timeout: 15000 })
    assert.match(await page.title(), /SF2 工程/)

    const baseGolden = {
      channels: 2,
      sampleRate: 48000,
      bits: 16,
      durationSec: SF2_PROJECT_COUNTS.bounceDurationSec,
      durationToleranceSec: 0.06,
      minPeak: 0.03,
      maxPeak: 0.95,
      minRms: 0.01,
    }
    async function bounceTo(filePath, expectedFreq, tolerance = 5) {
      await mondo.setSaveDialogPath(filePath)
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      })
      await page.keyboard.press('Control+Shift+M')
      await waitFor(() => wavReady(filePath), 25000, `${filePath} written`)
      const wav = analyzeWav(filePath)
      assertWavGolden(wav, {
        ...baseGolden,
        dominantFrequencyHz: expectedFreq,
        frequencyToleranceHz: tolerance,
      })
      assert.ok(wav.peak > 0.03, `SF2 bounce peak too low: ${wav.peak}`)
      return wav
    }

    // 1) 打开 SF2 工程（初始音色名“未载入 SF2”）→ 打开音色选择器 → 真实按钮载入 golden.sf2
    await page.locator('.track-header-v2 .instrument-btn').first().click()
    await page.waitForSelector('.instrument-picker')
    await mondo.setOpenDialogPath(sf2Path)
    await page.locator('.instrument-picker .picker-load-btn').click()
    // 载入成功后自动选中首个 preset（program 0）并关闭选择器
    await page.waitForFunction(() => !document.querySelector('.instrument-picker'), undefined, {
      timeout: 10000,
    })
    assert.equal(await page.locator('.instrument-picker .picker-error').count(), 0)
    assert.match(
      await page.locator('.track-header-v2 .instrument-btn').first().innerText(),
      /golden\.sf2 - Golden A 440/,
    )

    // 2) program 0 → A4(69) 根音 69 → Bounce 440Hz
    const program0Wav = await bounceTo(join(env.base, 'sf2-program-0.wav'), 440)

    // 3) 再次打开选择器，断言用户 SF2 四个 preset，选择 program 2 → Bounce 880Hz
    await page.locator('.track-header-v2 .instrument-btn').first().click()
    await page.waitForSelector('.instrument-picker .picker-item-sub')
    const presetButtons = page.locator('.instrument-picker .picker-item-sub')
    assert.equal(await presetButtons.count(), 8)
    assert.deepEqual(
      (await presetButtons.allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim()),
      ['[0] Golden A 440', '[2] Golden B 880', '[4] Golden Split', '[6] Golden Stereo', '[8] Golden Panned', '[10] Golden Modulated', '[12] Golden Filtered', '[14] Golden ModEnv'],
    )
    await page
      .locator('.instrument-picker .picker-item-sub', { hasText: 'Golden B 880' })
      .click()
    await page.waitForFunction(() => !document.querySelector('.instrument-picker'))
    assert.match(
      await page.locator('.track-header-v2 .instrument-btn').first().innerText(),
      /golden\.sf2 - Golden B 880/,
    )
    await bounceTo(join(env.base, 'sf2-program-2.wav'), 880, 8)

    // 3b) R0-AE 多 zone 键区：Golden Split 的高键区(72..127, 660Hz)在低键区(0..71, 440Hz)之前，
    // A4(69) 必须命中低键区 440Hz 样本；旧单 zone 解析会取首 zone 得到约 554Hz。
    await page.locator('.track-header-v2 .instrument-btn').first().click()
    await page.waitForSelector('.instrument-picker .picker-item-sub')
    await page
      .locator('.instrument-picker .picker-item-sub', { hasText: 'Golden Split' })
      .click()
    await page.waitForFunction(() => !document.querySelector('.instrument-picker'))
    assert.match(
      await page.locator('.track-header-v2 .instrument-btn').first().innerText(),
      /golden\.sf2 - Golden Split/,
    )
    await bounceTo(join(env.base, 'sf2-split-low.wav'), 440)

    // 3c) R0-AG stereo linked sample：Golden Stereo 左声道 440Hz / 右声道 880Hz，
    // Bounce 后逐声道测频验证左右声道来自各自 linked sample。
    await page.locator('.track-header-v2 .instrument-btn').first().click()
    await page.waitForSelector('.instrument-picker .picker-item-sub')
    await page
      .locator('.instrument-picker .picker-item-sub', { hasText: 'Golden Stereo' })
      .click()
    await page.waitForFunction(() => !document.querySelector('.instrument-picker'))
    assert.match(
      await page.locator('.track-header-v2 .instrument-btn').first().innerText(),
      /golden\.sf2 - Golden Stereo/,
    )
    const stereoPath = join(env.base, 'sf2-stereo.wav')
    await bounceTo(stereoPath, 440)
    const stereoWav = analyzeWav(stereoPath)
    assert.equal(stereoWav.channels, 2)
    assert.ok(
      stereoWav.channelFrequenciesHz.length >= 2,
      `expected per-channel frequencies: ${stereoWav.channelFrequenciesHz}`,
    )
    assert.ok(
      Math.abs(stereoWav.channelFrequenciesHz[0] - 440) <= 5,
      `left channel should be 440Hz: ${stereoWav.channelFrequenciesHz[0]}`,
    )
    assert.ok(
      Math.abs(stereoWav.channelFrequenciesHz[1] - 880) <= 8,
      `right channel should be 880Hz: ${stereoWav.channelFrequenciesHz[1]}`,
    )

    // 3d) R0-BH generators 48/17：Golden Panned = -6dB attenuation + pan 满右
    await page.locator('.track-header-v2 .instrument-btn').first().click()
    await page.waitForSelector('.instrument-picker .picker-item-sub')
    await page
      .locator('.instrument-picker .picker-item-sub', { hasText: 'Golden Panned' })
      .click()
    await page.waitForFunction(() => !document.querySelector('.instrument-picker'))
    assert.match(
      await page.locator('.track-header-v2 .instrument-btn').first().innerText(),
      /golden\.sf2 - Golden Panned/,
    )
    const pannedPath = join(env.base, 'sf2-panned.wav')
    await mondo.setSaveDialogPath(pannedPath)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(pannedPath), 25000, 'panned SF2 bounce written')
    const pannedWav = analyzeWav(pannedPath, {
      segments: [{ name: 'mid', startSec: 0.2, endSec: 1.0 }],
    })
    assertWavGolden(pannedWav, {
      ...baseGolden,
      dominantFrequencyHz: undefined,
      maxPeak: 0.5,
      minRms: 0.01,
    })
    assert.ok(pannedWav.peak > 0.03, `panned SF2 bounce peak too low: ${pannedWav.peak}`)
    const pannedRms = pannedWav.segments.mid.channelRms
    assert.ok(
      pannedRms[1] > pannedRms[0] * 10,
      `pan +500 should send signal to right channel: ${pannedRms}`,
    )
    assert.ok(pannedRms[0] < 0.01, `pan +500 should silence left channel: ${pannedRms[0]}`)
    assert.ok(
      Math.abs(pannedWav.channelFrequenciesHz[1] - 440) <= 5,
      `panned right channel should still be 440Hz: ${pannedWav.channelFrequenciesHz}`,
    )
    const baseSegWav = analyzeWav(join(env.base, 'sf2-program-0.wav'), {
      segments: [{ name: 'mid', startSec: 0.2, endSec: 1.0 }],
    })
    const pannedRatio = pannedWav.segments.mid.rms / baseSegWav.segments.mid.rms
    assert.ok(
      pannedRatio > 0.35 && pannedRatio < 0.75,
      `60cB attenuation + full-right pan should reduce overall RMS to ~0.5: ${pannedRatio}`,
    )
    assert.ok(program0Wav.peak > 0.03)

    // 3e) R0-BL pmod/imod 显式调制器：Golden Modulated
    //     velocity(100) → pan +500*100/127（右偏）+ initialAttenuation +100*100/127 cB
    await page.locator('.track-header-v2 .instrument-btn').first().click()
    await page.waitForSelector('.instrument-picker .picker-item-sub')
    await page
      .locator('.instrument-picker .picker-item-sub', { hasText: 'Golden Modulated' })
      .click()
    await page.waitForFunction(() => !document.querySelector('.instrument-picker'))
    assert.match(
      await page.locator('.track-header-v2 .instrument-btn').first().innerText(),
      /golden\.sf2 - Golden Modulated/,
    )
    const modulatedPath = join(env.base, 'sf2-modulated.wav')
    await bounceTo(modulatedPath, 440)
    const modulatedWav = analyzeWav(modulatedPath, {
      segments: [{ name: 'mid', startSec: 0.2, endSec: 1.0 }],
    })
    const modVel = 100 / 127
    const modChannelRms = modulatedWav.segments.mid.channelRms
    assert.ok(
      modChannelRms[1] > modChannelRms[0] * 3,
      `velocity→pan modulator should shift right (expected >x3): ${modChannelRms}`,
    )
    assert.ok(
      Math.abs(modulatedWav.channelFrequenciesHz[1] - 440) <= 8,
      `modulated right channel should be 440Hz: ${modulatedWav.channelFrequenciesHz}`,
    )
    const modulatedRatio = modulatedWav.segments.mid.rms / baseSegWav.segments.mid.rms
    const expectedAttenuation = Math.pow(10, -(100 * modVel) / 200)
    assert.ok(
      modulatedRatio > expectedAttenuation * 0.75 && modulatedRatio < expectedAttenuation * 1.25,
      `velocity→attenuation modulator RMS ratio should be near ${expectedAttenuation}: ${modulatedRatio}`,
    )

    // 3f) R0-BM igen 8/9 initialFilterFc/initialFilterQ + 默认 velocity→filterFc 调制：
    //     cutoff(7000c) 再被 velocity(100) 默认调制拉低约 510c；440Hz 经低通后 RMS 明显低于基线。
    await page.locator('.track-header-v2 .instrument-btn').first().click()
    await page.waitForSelector('.instrument-picker .picker-item-sub')
    await page
      .locator('.instrument-picker .picker-item-sub', { hasText: 'Golden Filtered' })
      .click()
    await page.waitForFunction(() => !document.querySelector('.instrument-picker'))
    assert.match(
      await page.locator('.track-header-v2 .instrument-btn').first().innerText(),
      /golden\.sf2 - Golden Filtered/,
    )
    const filteredPath = join(env.base, 'sf2-filtered.wav')
    await bounceTo(filteredPath, 440)
    const filteredWav = analyzeWav(filteredPath, {
      segments: [{ name: 'mid', startSec: 0.2, endSec: 1.0 }],
    })
    const filteredRatio = filteredWav.segments.mid.rms / baseSegWav.segments.mid.rms
    assert.ok(
      filteredRatio > 0.15 && filteredRatio < 0.85,
      `initialFilterFc lowpass should attenuate 440Hz vs baseline: ${filteredRatio}`,
    )
    assert.ok(
      Math.abs(filteredWav.channelFrequenciesHz[0] - 440) <= 8,
      `filtered tone should remain 440Hz: ${filteredWav.channelFrequenciesHz}`,
    )

    // 3g) R0-BQ ModEnv → filter cutoff：attack 0.25s 把 cutoff 从 8000c 压到 2000c，
    //     早期段仍通过 440Hz，后段被低通大幅压低，RMS 明显下降。
    await page.locator('.track-header-v2 .instrument-btn').first().click()
    await page.waitForSelector('.instrument-picker .picker-item-sub')
    await page
      .locator('.instrument-picker .picker-item-sub', { hasText: 'Golden ModEnv' })
      .click()
    await page.waitForFunction(() => !document.querySelector('.instrument-picker'))
    assert.match(
      await page.locator('.track-header-v2 .instrument-btn').first().innerText(),
      /golden\.sf2 - Golden ModEnv/,
    )
    const modEnvPath = join(env.base, 'sf2-modenv.wav')
    await bounceTo(modEnvPath, 440)
    const modEnvWav = analyzeWav(modEnvPath, {
      segments: [
        { name: 'early', startSec: 0.02, endSec: 0.08 },
        { name: 'late', startSec: 0.6, endSec: 0.95 },
      ],
    })
    const envEarlyRms = modEnvWav.segments.early.rms
    const envLateRms = modEnvWav.segments.late.rms
    assert.ok(
      envEarlyRms > envLateRms * 3,
      `ModEnv closing filter should decay RMS early→late: early=${envEarlyRms} late=${envLateRms}`,
    )
    assert.ok(envLateRms > 0, `late envelope segment should remain non-silent: ${envLateRms}`)

    // 再切回 Golden B 880，供后续保存断言 program=2
    await page.locator('.track-header-v2 .instrument-btn').first().click()
    await page.waitForSelector('.instrument-picker .picker-item-sub')
    await page
      .locator('.instrument-picker .picker-item-sub', { hasText: 'Golden B 880' })
      .click()
    await page.waitForFunction(() => !document.querySelector('.instrument-picker'))

    // 4) 通过命令面板保存工程（file:save），等标题去脏后断言引用的 SF2 源/Program 落盘
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await page.locator('[data-command-palette-input]').fill('file:save')
    await page.waitForTimeout(120)
    await page.locator('[data-command-palette-input]').press('Enter')
    await page.waitForFunction(() => !document.title.endsWith('*'), undefined, {
      timeout: 10000,
    })
    const projectJsonPath = join(fixtureDir, 'project.json')
    await waitFor(
      () => {
        try {
          const saved = JSON.parse(readFileSync(projectJsonPath, 'utf8'))
          const track = saved.tracks?.find((t) => t.id === 't_sf2')
          return track?.instrument?.source === 'file:golden.sf2' && track.instrument.program === 2
        } catch {
          return false
        }
      },
      10000,
      'saved SF2 project',
    )
    const saved = JSON.parse(readFileSync(projectJsonPath, 'utf8'))
    assert.equal(saved.version, 10)
    const savedInstrument = saved.tracks.find((t) => t.id === 't_sf2').instrument
    assert.equal(savedInstrument.source, 'file:golden.sf2')
    assert.equal(savedInstrument.program, 2)
    assert.match(savedInstrument.name, /Golden B 880/)
    const savedSf2Path = join(fixtureDir, 'media', 'instruments', 'golden.sf2')
    assert.ok(existsSync(savedSf2Path), 'SF2 bytes should be saved into media/instruments')
    assert.deepEqual(runtimeErrors(mondo), [])

    // 5) R0-AF：关闭应用后重启，重开工程应从 media/instruments 重新绑定 SF2，
    // 无需重新选择 .sf2 即可 Bounce Golden B 880，且选择器可列出 3 个持久化 preset。
    await mondo.close()
    let second = null
    let third = null
    try {
      second = await launchMondo(env)
      const p2 = second.page
      const loadedGoldenB = () => {
        const btn = document.querySelector('.track-header-v2 .instrument-btn')
        return /golden\.sf2 - Golden B 880/.test(btn?.textContent ?? '')
      }
      let autoLoaded = false
      try {
        await p2.waitForFunction(loadedGoldenB, undefined, { timeout: 2000 })
        autoLoaded = true
      } catch {
        autoLoaded = false
      }
      if (!autoLoaded) {
        await second.setOpenDialogPath(fixtureDir)
        await p2.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        })
        await p2.keyboard.press('Control+o')
        await p2.waitForFunction(loadedGoldenB, undefined, { timeout: 15000 })
      }
      assert.match(await p2.title(), /SF2 工程/)

      const reopenedPath = join(env.base, 'sf2-reopen-golden-b.wav')
      await second.setSaveDialogPath(reopenedPath)
      await p2.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      })
      await p2.keyboard.press('Control+Shift+M')
      await waitFor(() => wavReady(reopenedPath), 30000, 'reopened SF2 bounce WAV written')
      const reopenedWav = analyzeWav(reopenedPath)
      assertWavGolden(reopenedWav, {
        ...baseGolden,
        dominantFrequencyHz: 880,
        frequencyToleranceHz: 8,
      })
      assert.ok(reopenedWav.peak > 0.03, `reopened SF2 bounce peak too low: ${reopenedWav.peak}`)

      await p2.locator('.track-header-v2 .instrument-btn').first().click()
      await p2.waitForSelector('.instrument-picker .picker-item-sub')
      const reopenedPresets = p2.locator('.instrument-picker .picker-item-sub')
      assert.equal(await reopenedPresets.count(), 8)
      assert.deepEqual(
        (await reopenedPresets.allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim()),
        ['[0] Golden A 440', '[2] Golden B 880', '[4] Golden Split', '[6] Golden Stereo', '[8] Golden Panned', '[10] Golden Modulated', '[12] Golden Filtered', '[14] Golden ModEnv'],
      )
      await p2.keyboard.press('Escape')
      await p2.waitForFunction(() => !document.querySelector('.instrument-picker'))
      assert.deepEqual(runtimeErrors(second), [])
      await second.close()
      second = null

      // 6) R0-AF：删除工程内 SF2 文件后重开，应显示非阻塞缺失 warning 而不是静默无声。
      rmSync(savedSf2Path, { force: true })
      third = await launchMondo(env)
      const p3 = third.page
      const warningToast = p3.locator('[data-notification-host] [data-notification-kind="warning"]')
      await p3.waitForTimeout(900)
      const hasAutoWarning = (await warningToast.count()) > 0
      if (!hasAutoWarning) {
        await third.setOpenDialogPath(fixtureDir)
        await p3.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        })
        await p3.keyboard.press('Control+o')
      }
      await p3.waitForFunction(
        () => {
          const toasts = [
            ...document.querySelectorAll(
              '[data-notification-host] [data-notification-kind="warning"]',
            ),
          ]
          return toasts.some((el) => /SF2 音色文件缺失/.test(el.textContent ?? ''))
        },
        undefined,
        { timeout: 15000 },
      )
      const missingToast = p3
        .locator('[data-notification-host] [data-notification-kind="warning"]')
        .filter({ hasText: 'SF2 音色文件缺失' })
        .first()
      const missingText = await missingToast.innerText()
      assert.match(missingText, /golden\.sf2 - Golden B 880/)
      assert.deepEqual(runtimeErrors(third), [])
      await third.close()
      third = null
    } finally {
      if (second) await second.close()
      if (third) await third.close()
    }
  })
})

test('采样器缺失源报错、键区越界提示与越界音符 Bounce 静音（R0-X）', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const fixtureDir = join(env.base, '采样器限制')
    writeSamplerProjectFixture(fixtureDir)
    const projectJsonPath = join(fixtureDir, 'project.json')
    // 把夹具采样器改成缺失源：打开编辑器应立即提示，且可从现有音频片段重新选源恢复
    const persisted = JSON.parse(readFileSync(projectJsonPath, 'utf8'))
    const sampler = persisted.tracks.find((t) => t.id === 't_sampler').sampler
    sampler.sampleFile = 'missing_tone'
    sampler.sampleMediaId = 'missing_tone'
    sampler.sampleName = 'Missing Tone'
    sampler.rootNote = 60
    sampler.keyLow = 24
    sampler.keyHigh = 96
    writeFileSync(projectJsonPath, JSON.stringify(persisted, null, 2), 'utf8')

    await mondo.setOpenDialogPath(fixtureDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+o')
    await page.waitForSelector('.track-header-v2 .instrument-btn.sampler', { timeout: 15000 })
    await page.waitForSelector('.clip-block.midi-clip-block', { timeout: 15000 })
    assert.match(await page.title(), /采样器限制/)

    // 1) 打开编辑器：缺失源立即报错
    await page.locator('.track-header-v2 .instrument-btn.sampler').first().click()
    await page.waitForSelector('.sampler-editor [data-sampler-error]')
    assert.match(
      await page.locator('.sampler-editor [data-sampler-error]').innerText(),
      /采样源缺失或尚未载入：Missing Tone/,
    )

    // 2) 从真实源下拉选 tone_a 恢复，错误消失；试听可触发
    await page.locator('.sampler-editor select').selectOption('tone_a')
    await page.waitForFunction(() => !document.querySelector('.sampler-editor [data-sampler-error]'))
    await page.locator('.sampler-root-row button').click()
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.sampler-editor [data-sampler-error]').count(), 0)

    // 3) 设置 keyLow=80 / keyHigh=90（root 60 与 MIDI 音符 72 均越界）→ 试听提示越界
    const rangeInputs = page.locator('.sampler-editor .sampler-field-row input')
    await rangeInputs.nth(0).fill('80')
    await rangeInputs.nth(1).fill('90')
    await page.locator('.sampler-root-row button').click()
    await page.waitForSelector('.sampler-editor [data-sampler-error]')
    assert.match(
      await page.locator('.sampler-editor [data-sampler-error]').innerText(),
      /超出键区 80–90/,
    )

    // 4) 应用后真实离线 Bounce：越界音符不触发采样器，输出静音
    await page.locator('.sampler-editor .assistant-primary').click()
    await page.waitForFunction(() => !document.querySelector('.sampler-editor'))
    const silentPath = join(env.base, 'sampler-out-of-range.wav')
    await mondo.setSaveDialogPath(silentPath)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(silentPath), 25000, 'silent sampler bounce written')
    const wav = analyzeWav(silentPath)
    assert.equal(wav.channels, 2)
    assert.equal(wav.sampleRate, 48000)
    assert.equal(wav.bits, 16)
    assert.ok(Math.abs(wav.durationSec - 7.5) < 0.1, `duration: ${wav.durationSec}`)
    assert.ok(wav.peak < 0.001, `out-of-range sampler bounce should be silent, peak=${wav.peak}`)
    assert.ok(wav.rms < 0.0005, `out-of-range sampler bounce should be silent, rms=${wav.rms}`)
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('golden WAV：音频片段离线变速变调（WSOLA+重采样）→ Bounce 880Hz/时长与撤销恢复', async () => {
  await withMondo(async (mondo, env) => {
    const { page, app } = mondo
    const sourcePath = join(env.base, 'time-transform-source.wav')
    writeToneWav(sourcePath, { freq: 440, seconds: 1.5, sampleRate: 48000, amplitude: 0.3 })

    await mondo.setOpenDialogPath(sourcePath)
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const paletteInput = page.locator('[data-command-palette-input]')
    await paletteInput.fill('importAudio')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('.clip-block:not(.midi-clip-block)', { timeout: 15000 })
    await page.waitForSelector('.track-header-v2', { timeout: 10000 })
    await page.locator('.clip-block:not(.midi-clip-block)').first().click()
    await page.waitForTimeout(120)

    // 1) 打开变速变调对话框（真实命令面板 → 对话框），+12 半音保持时长 → 880Hz Bounce
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await paletteInput.fill('timeStretch')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('[data-time-semitones]', { timeout: 5000 })
    assert.match(await page.locator('[data-time-duration]').innerText(), /1\.50s/)
    await page.locator('[data-time-semitones]').fill('12')
    assert.match(await page.locator('[data-time-duration]').innerText(), /1\.50s/)
    await page.locator('[data-time-apply]').click()
    await page.waitForFunction(() => !document.querySelector('[data-time-apply]'), undefined, {
      timeout: 10000,
    })

    const pitchPath = join(env.base, 'time-pitch-up-octave.wav')
    await mondo.setSaveDialogPath(pitchPath)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(pitchPath), 25000, 'pitch-shift bounce written')
    const pitchWav = analyzeWav(pitchPath)
    assert.equal(pitchWav.channels, 2)
    assert.equal(pitchWav.sampleRate, 48000)
    assert.equal(pitchWav.bits, 16)
    assert.ok(
      Math.abs(pitchWav.durationSec - 3.5) < 0.1,
      `pitch-only should keep 1.5s clip (+2s tail): ${pitchWav.durationSec}`,
    )
    assert.ok(
      Math.abs(pitchWav.dominantFrequencyHz - 880) <= 10,
      `+12 semitones should bounce ~880Hz: ${pitchWav.dominantFrequencyHz}`,
    )
    assert.ok(pitchWav.peak > 0.08, `pitch-shift peak too low: ${pitchWav.peak}`)
    assert.ok(pitchWav.rms > 0.02, `pitch-shift rms too low: ${pitchWav.rms}`)

    // 2) Ctrl+Z 撤销恢复原 440Hz
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(250)
    const undoPath = join(env.base, 'time-pitch-undone.wav')
    await mondo.setSaveDialogPath(undoPath)
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(undoPath), 25000, 'undo bounce written')
    const undoWav = analyzeWav(undoPath)
    assert.ok(
      Math.abs(undoWav.dominantFrequencyHz - 440) <= 6,
      `undo should restore 440Hz: ${undoWav.dominantFrequencyHz}`,
    )
    assert.ok(Math.abs(undoWav.durationSec - 3.5) < 0.1, `undo duration: ${undoWav.durationSec}`)

    // 3) 保持音高拉伸 2×：片段 1.5s → 3.0s，Bounce 5.0s 且仍 440Hz
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await paletteInput.fill('timeStretch')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('[data-time-stretch]', { timeout: 5000 })
    await page.locator('[data-time-stretch]').fill('2')
    assert.match(await page.locator('[data-time-duration]').innerText(), /3\.00s/)
    await page.locator('[data-time-apply]').click()
    await page.waitForFunction(() => !document.querySelector('[data-time-apply]'), undefined, {
      timeout: 10000,
    })

    const stretchPath = join(env.base, 'time-stretch-2x.wav')
    await mondo.setSaveDialogPath(stretchPath)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(stretchPath), 25000, 'time-stretch bounce written')
    const stretchWav = analyzeWav(stretchPath)
    assert.ok(
      Math.abs(stretchWav.durationSec - 5.0) < 0.12,
      `2x stretch clip 3.0s (+2s tail) should bounce 5.0s: ${stretchWav.durationSec}`,
    )
    assert.ok(
      Math.abs(stretchWav.dominantFrequencyHz - 440) <= 6,
      `time stretch should preserve 440Hz: ${stretchWav.dominantFrequencyHz}`,
    )
    assert.ok(stretchWav.peak > 0.08, `stretch peak too low: ${stretchWav.peak}`)
    assert.ok(stretchWav.rms > 0.02, `stretch rms too low: ${stretchWav.rms}`)

    // 4) 保存工程：新片段时长落盘为 3.0s 且媒体 WAV 存在
    await app.evaluate(
      ({ dialog }, dir) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
      },
      env.project,
    )
    await page.keyboard.press('Control+s')
    const projectJson = join(env.project, 'project.json')
    await waitFor(() => jsonReady(projectJson), 15000, 'time-transform project.json')
    const persisted = JSON.parse(readFileSync(projectJson, 'utf8'))
    const audioTrack = persisted.tracks.find((t) => t.kind === 'audio')
    const clip = audioTrack?.clips?.[0]
    assert.ok(clip, 'saved project should contain processed audio clip')
    assert.ok(
      Math.abs(clip.duration - 3.0) < 0.05,
      `persisted processed clip duration should be ~3.0s: ${clip.duration}`,
    )
    const mediaFile = join(env.project, 'media', `${clip.mediaId}.wav`)
    assert.ok(existsSync(mediaFile), `processed media wav should exist: ${mediaFile}`)
    const mediaWav = analyzeWav(mediaFile)
    assert.ok(Math.abs(mediaWav.dominantFrequencyHz - 440) <= 6, `media wav 440Hz: ${mediaWav.dominantFrequencyHz}`)
    assert.ok(Math.abs(mediaWav.durationSec - 3.0) < 0.06, `media wav 3.0s: ${mediaWav.durationSec}`)

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('批量处理：多文件变速变调+峰值标准化，失败报告与继续队列，输出目录 WAV 指标', async () => {
  await withMondo(async (mondo, env) => {
    const { page, app } = mondo
    const fileA = join(env.base, 'batch-a.wav')
    const fileB = join(env.base, 'batch-b.wav')
    const fileBad = join(env.base, 'batch-bad.wav')
    const outputDir = join(env.base, 'batch-out')
    mkdirSync(outputDir, { recursive: true })
    writeToneWav(fileA, { freq: 440, seconds: 0.5, sampleRate: 48000, amplitude: 0.2 })
    writeToneWav(fileB, { freq: 880, seconds: 0.5, sampleRate: 48000, amplitude: 0.2 })
    writeFileSync(fileBad, 'this is not an audio file', 'utf8')

    // 打开批量处理面板（真实命令面板 entry）
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const paletteInput = page.locator('[data-command-palette-input]')
    await paletteInput.fill('batchProcess')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('[data-batch-add]', { timeout: 5000 })

    // 1) 真实多选音频对话框（注入 2 个有效 WAV + 1 个损坏文件）
    await app.evaluate(
      ({ dialog }, files) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files })
      },
      [fileA, fileB, fileBad],
    )
    await page.locator('[data-batch-add]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-batch-job]').length === 3,
      undefined,
      { timeout: 5000 },
    )
    const names = await page
      .locator('[data-batch-job-name]')
      .evaluateAll((els) => els.map((el) => el.textContent ?? ''))
    assert.deepEqual(names, ['batch-a.wav', 'batch-b.wav', 'batch-bad.wav'])

    // 2) 选择输出目录
    await app.evaluate(
      ({ dialog }, dir) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
      },
      outputDir,
    )
    await page.locator('[data-batch-pick-dir]').click()
    await page.waitForFunction(
      (dir) => (document.querySelector('[data-batch-output-path]')?.textContent ?? '').includes(dir),
      outputDir,
      { timeout: 5000 },
    )

    // 3) +12 半音 + 峰值标准化 -1dBFS，运行队列
    await page.locator('[data-batch-semitones]').fill('12')
    await page.locator('[data-batch-normalize]').check()
    await page.locator('[data-batch-run]').click()
    await page.waitForFunction(
      () => {
        const text = document.querySelector('[data-batch-summary]')?.textContent ?? ''
        return /完成\s*2/.test(text) && /失败\s*1/.test(text) && !/处理中\s*[1-9]/.test(text)
      },
      undefined,
      { timeout: 30000 },
    )
    const statuses = await page
      .locator('[data-batch-job]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-batch-status')))
    assert.deepEqual(statuses, ['done', 'done', 'error'])
    const badError = await page.locator('[data-batch-job-error]').first().innerText()
    assert.ok(badError.trim().length > 0, 'corrupt file should expose readable failure error')
    assert.equal(await page.locator('[data-batch-retry]').count(), 1)

    // 4) 校验输出文件：A 440→880Hz，B 880→1760Hz，均 0.5s/48k/16bit/双声道/峰值≈0.891
    const outA = join(outputDir, 'batch-a_processed.wav')
    const outB = join(outputDir, 'batch-b_processed.wav')
    assert.ok(existsSync(outA), `batch output A should exist: ${outA}`)
    assert.ok(existsSync(outB), `batch output B should exist: ${outB}`)
    const wavA = analyzeWav(outA)
    const wavB = analyzeWav(outB)
    for (const [label, wav, expectedFreq] of [
      ['A', wavA, 880],
      ['B', wavB, 1760],
    ]) {
      assert.equal(wav.channels, 1, `${label} channels should preserve mono source`)
      assert.equal(wav.sampleRate, 48000, `${label} sampleRate`)
      assert.equal(wav.bits, 16, `${label} bits`)
      assert.ok(
        Math.abs(wav.durationSec - 0.5) < 0.06,
        `${label} duration should stay ~0.5s: ${wav.durationSec}`,
      )
      assert.ok(
        Math.abs(wav.dominantFrequencyHz - expectedFreq) <= Math.max(12, expectedFreq * 0.02),
        `${label} pitch expected ~${expectedFreq}Hz: ${wav.dominantFrequencyHz}`,
      )
      assert.ok(wav.peak > 0.8 && wav.peak < 0.95, `${label} normalized peak ~0.891: ${wav.peak}`)
      assert.ok(wav.rms > 0.1, `${label} rms: ${wav.rms}`)
    }

    // 5) 关闭面板；无控制台/页面错误
    await page.locator('[data-batch-close]').click()
    await page.waitForFunction(() => !document.querySelector('[data-batch-add]'))
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('golden WAV：EffectRegistry 离线 Process 片段（试听预览 → 增益 -6dB → 单步撤销 → 峰值标准化）', async () => {
  await withMondo(async (mondo, env) => {
    const { page, app } = mondo
    const sourcePath = join(env.base, 'process-source.wav')
    writeToneWav(sourcePath, { freq: 440, seconds: 1.0, sampleRate: 48000, amplitude: 0.25 })
    await mondo.setOpenDialogPath(sourcePath)
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    const paletteInput = page.locator('[data-command-palette-input]')
    await paletteInput.fill('importAudio')
    await page.waitForTimeout(120)
    await paletteInput.press('Enter')
    await page.waitForSelector('.clip-block:not(.midi-clip-block)', { timeout: 15000 })
    await page.waitForSelector('.track-header-v2', { timeout: 10000 })
    await page.locator('.clip-block:not(.midi-clip-block)').first().click()
    await page.waitForTimeout(120)

    async function bounceTo(filePath) {
      await mondo.setSaveDialogPath(filePath)
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      })
      await page.keyboard.press('Control+Shift+M')
      await waitFor(() => wavReady(filePath), 25000, `process bounce written: ${filePath}`)
      return analyzeWav(filePath)
    }

    async function openProcessDialog() {
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
      })
      await page.keyboard.press('Control+Shift+P')
      await page.waitForSelector('[data-command-palette]')
      await paletteInput.fill('processAudio')
      await page.waitForTimeout(120)
      await paletteInput.press('Enter')
      await page.waitForSelector('[data-audio-process-dialog]', { timeout: 5000 })
    }

    const baseline = await bounceTo(join(env.base, 'process-baseline.wav'))
    assert.ok(baseline.peak > 0.15 && baseline.peak < 0.21, `baseline peak: ${baseline.peak}`)
    assert.ok(Math.abs(baseline.dominantFrequencyHz - 440) <= 6, `baseline 440Hz: ${baseline.dominantFrequencyHz}`)
    assert.ok(Math.abs(baseline.durationSec - 3.0) < 0.1, `baseline duration: ${baseline.durationSec}`)

    // 1) 真实命令面板打开 Process 对话框：算法来自 EffectRegistry，默认 process:gain（0 dB = 恒等禁用应用）
    await openProcessDialog()
    const dialog = page.locator('[data-audio-process-dialog]')
    assert.equal(await dialog.getAttribute('data-process-id'), 'process:gain')
    assert.equal(await dialog.getAttribute('data-process-noop'), 'true')
    const options = await page
      .locator('[data-process-select] option')
      .evaluateAll((els) => els.map((el) => el.getAttribute('value')))
    assert.deepEqual(options, ['process:gain', 'process:peakNormalize', 'process:timeStretch'])
    assert.equal(await page.locator('[data-process-apply]').isDisabled(), true)
    assert.match(await page.locator('[data-process-description]').innerText(), /作用域：clip/)

    await page.locator('[data-process-param="gainDb"]').fill('-6')
    assert.match(await page.locator('[data-process-param-display="gainDb"]').innerText(), /-6\.0 dB/)
    assert.equal(await page.locator('[data-process-apply]').isDisabled(), false)

    // 试听预览只生成临时缓冲：显示输出时长/峰值，可停止；不修改工程
    await page.locator('[data-process-preview]').click()
    await page.waitForSelector('[data-process-preview-info]')
    const previewInfo = await page.locator('[data-process-preview-info]').innerText()
    assert.match(previewInfo, /时长 1\.00s/, `preview duration: ${previewInfo}`)
    assert.match(previewInfo, /峰值 -18\.0 dBFS/, `preview peak: ${previewInfo}`)
    await page.locator('[data-process-stop]').click()
    assert.equal(await dialog.getAttribute('data-process-previewing'), 'false')

    // 2) 应用 -6 dB：真实 Bounce 峰值约乘 0.5012，时长与 440Hz 保持
    await page.locator('[data-process-apply]').click()
    await page.waitForFunction(() => !document.querySelector('[data-audio-process-dialog]'), undefined, {
      timeout: 10000,
    })
    const gained = await bounceTo(join(env.base, 'process-gain-6db.wav'))
    assert.ok(Math.abs(gained.durationSec - 3.0) < 0.1, `gain duration: ${gained.durationSec}`)
    assert.ok(Math.abs(gained.dominantFrequencyHz - 440) <= 6, `gain 440Hz: ${gained.dominantFrequencyHz}`)
    const ratio = gained.peak / baseline.peak
    assert.ok(
      Math.abs(ratio - Math.pow(10, -6 / 20)) < 0.06,
      `gain -6dB peak ratio ~0.5012: ${ratio}`,
    )

    // 3) Ctrl+Z 单步撤销恢复原始峰值
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+z')
    await page.waitForTimeout(250)
    const undone = await bounceTo(join(env.base, 'process-gain-undone.wav'))
    assert.ok(
      Math.abs(undone.peak - baseline.peak) < 0.02,
      `undo restores peak: ${undone.peak} vs ${baseline.peak}`,
    )

    // 4) 切换峰值标准化（元数据渲染新参数）：-1 dBFS 后 Bounce 峰值 ≈ 0.891
    await openProcessDialog()
    await page.locator('[data-process-select]').selectOption('process:peakNormalize')
    assert.equal(await dialog.getAttribute('data-process-id'), 'process:peakNormalize')
    assert.equal(await page.locator('[data-process-param="targetPeakDb"]').inputValue(), '-1')
    assert.equal(await page.locator('[data-process-apply]').isDisabled(), false)
    await page.locator('[data-process-apply]').click()
    await page.waitForFunction(() => !document.querySelector('[data-audio-process-dialog]'), undefined, {
      timeout: 10000,
    })
    const normalized = await bounceTo(join(env.base, 'process-normalized.wav'))
    // 单声道源片段经轨道居中声像 Bounce 后峰值约为缓冲峰值 × 0.707；标准化后缓冲峰值 ≈ 0.891
    const normalizedRatio = normalized.peak / baseline.peak
    const expectedRatio = Math.pow(10, -1 / 20) / 0.25
    assert.ok(
      Math.abs(normalizedRatio - expectedRatio) < 0.2,
      `peak normalize ratio ~${expectedRatio.toFixed(2)}: ${normalizedRatio}`,
    )
    assert.ok(normalized.peak > 0.54 && normalized.peak < 0.72, `normalized peak: ${normalized.peak}`)
    assert.ok(Math.abs(normalized.dominantFrequencyHz - 440) <= 6, `normalize 440Hz: ${normalized.dominantFrequencyHz}`)
    assert.ok(Math.abs(normalized.durationSec - 3.0) < 0.1, `normalize duration: ${normalized.durationSec}`)

    // 5) 切换变速变调：预计时长随参数更新，Esc 取消不写工程
    await openProcessDialog()
    await page.locator('[data-process-select]').selectOption('process:timeStretch')
    assert.equal(await dialog.getAttribute('data-process-id'), 'process:timeStretch')
    assert.match(await page.locator('[data-process-estimate]').innerText(), /1\.00s/)
    await page.locator('[data-process-param="stretch"]').fill('2')
    assert.match(await page.locator('[data-process-estimate]').innerText(), /2\.00s/)
    await page.locator('[data-process-param="semitones"]').fill('12')
    assert.match(await page.locator('[data-process-param-display="semitones"]').innerText(), /\+12\.0 半音/)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('[data-audio-process-dialog]'))

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})
