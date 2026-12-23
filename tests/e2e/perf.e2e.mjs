// R0-T / R0.8 健壮性基线：真实 Electron 生产构建下测量冷启动、大工程打开、交互延迟、
// 离线 Bounce 速度与内存阈值。运行：pnpm test:perf 或 pnpm test:e2e。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTestEnv, launchMondo, waitFor } from './helpers/mondo-app.mjs'
import { analyzeWav } from './helpers/audio.mjs'
import { LARGE_PROJECT_COUNTS, writeLargeProjectFixture } from './helpers/large-project.mjs'
import { VISUAL_PERF_COUNTS, writeVisualPerfProjectFixture } from './helpers/visual-project.mjs'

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
    return buf.length >= 44 + buf.readUInt32LE(40)
  } catch {
    return false
  }
}

function jsonReady(filePath) {
  try {
    JSON.parse(readFileSync(filePath, 'utf8'))
    return true
  } catch {
    return false
  }
}

/** 在真实任务执行期间轮询主进程 app.getAppMetrics 的 CPU%，记录峰值/均值（宽预算防失控）。 */
async function sampleCpuDuring(app, work) {
  let done = false
  const samples = []
  const run = (async () => {
    try {
      return await work()
    } finally {
      done = true
    }
  })()
  while (!done) {
    try {
      const total = await app.evaluate(({ app: electronApp }) =>
        electronApp
          .getAppMetrics()
          .reduce((sum, metric) => sum + (metric.cpu?.percentCPUUsage ?? 0), 0),
      )
      if (Number.isFinite(total)) samples.push(total)
    } catch {
      /* ignore sampling errors */
    }
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  const result = await run
  const peak = samples.length > 0 ? Math.max(...samples) : 0
  const avg = samples.length > 0 ? samples.reduce((a, b) => a + b, 0) / samples.length : 0
  return {
    result,
    samples: samples.length,
    peakPercent: Math.round(peak),
    avgPercent: Math.round(avg),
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

test('性能基线：冷启动、大工程打开/保存、交互帧与延迟、Bounce、CPU/内存与异常日志', async () => {
  const env = createTestEnv()
  let mondo = null
  try {
    mondo = await launchMondo(env)
    const { page, app } = mondo

    // 1) 冷启动：spawn → 菜单/编曲视图可见（launchMondo 内真实计时）
    const coldStartMs = mondo.metrics.coldStartMs
    assert.ok(coldStartMs > 0 && coldStartMs < 15000, `coldStartMs out of budget: ${coldStartMs}`)

    // 2) 大工程：真实 Ctrl+O 打开 schema v10 夹具（24 轨 / 192 片段 / 512 音符）
    // 标题栏在已打开工程时显示工程目录名，因此目录与工程同名便于校验。
    const fixtureDir = join(env.base, '大型性能工程')
    writeLargeProjectFixture(fixtureDir)
    await mondo.setOpenDialogPath(fixtureDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    const openStart = performance.now()
    await page.keyboard.press('Control+o')
    await page.waitForFunction(
      (count) => document.querySelectorAll('.clip-block').length >= count,
      LARGE_PROJECT_COUNTS.totalClips,
      { timeout: 30000 },
    )
    // 等两帧确认已实际绘制
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))
        }),
    )
    const largeProjectOpenMs = performance.now() - openStart
    assert.match(await page.title(), /大型性能工程/)
    // 轨头列表首行是节拍器头（1 个），其后为 24 条真实轨道头
    assert.equal(await page.locator('.track-header-v2').count(), LARGE_PROJECT_COUNTS.totalTracks + 1)
    const arrangeText = await page.locator('.arrange-view').innerText()
    assert.match(arrangeText, /音频轨 8/)
    assert.match(arrangeText, /MIDI 轨 16/)
    assert.equal(await page.locator('.clip-block').count(), LARGE_PROJECT_COUNTS.totalClips)
    assert.equal(
      await page.locator('.clip-block.midi-clip-block').count(),
      LARGE_PROJECT_COUNTS.midiClips,
    )
    assert.equal(
      await page.locator('.clip-block:not(.midi-clip-block)').count(),
      LARGE_PROJECT_COUNTS.audioClips,
    )
    assert.ok(
      largeProjectOpenMs < 15000,
      `largeProjectOpenMs out of budget: ${largeProjectOpenMs}`,
    )

    // 3) 交互延迟：打开命令面板与切换轨道静音按钮到 DOM 生效
    const paletteStart = performance.now()
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]', { timeout: 5000 })
    const commandPaletteOpenMs = performance.now() - paletteStart
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('[data-command-palette]'), undefined, {
      timeout: 5000,
    })
    assert.ok(
      commandPaletteOpenMs < 1500,
      `commandPaletteOpenMs out of budget: ${commandPaletteOpenMs}`,
    )

    // 首行节拍器头的 M 在未启用节拍器时 disabled，排除后取第一条真实轨道。
    const trackMuteSelector = '.track-header-v2 .mini-btn.m:not([disabled])'
    const muteButton = page.locator(trackMuteSelector).first()
    const muteStart = performance.now()
    await muteButton.click()
    await page.waitForFunction(
      (selector) => document.querySelector(selector)?.classList.contains('active') === true,
      trackMuteSelector,
      { timeout: 5000 },
    )
    const trackMuteMs = performance.now() - muteStart
    await muteButton.click()
    await page.waitForFunction(
      (selector) => document.querySelector(selector)?.classList.contains('active') === false,
      trackMuteSelector,
      { timeout: 5000 },
    )
    assert.ok(trackMuteMs < 1000, `trackMuteMs out of budget: ${trackMuteMs}`)

    // 3b) 交互帧：在 40 帧 rAF 中连续变更缩放滑杆 + 横向滚轮平移大工程，采样帧间隔
    const frameStats = await page.evaluate(async () => {
      const zoomInput = document.querySelector('.arrange-toolbar input[type=range]')
      const lanes = document.querySelector('.arrange-view .lanes')
      if (!(zoomInput instanceof HTMLInputElement) || !(lanes instanceof HTMLElement)) return null
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      const gaps = []
      await new Promise((resolve) => {
        let frames = 0
        let last = performance.now()
        const step = (now) => {
          gaps.push(now - last)
          last = now
          frames += 1
          const zoom = 120 + ((frames * 37) % 300)
          setter?.call(zoomInput, String(zoom))
          zoomInput.dispatchEvent(new Event('input', { bubbles: true }))
          zoomInput.dispatchEvent(new Event('change', { bubbles: true }))
          lanes.dispatchEvent(
            new WheelEvent('wheel', {
              deltaX: frames % 2 === 0 ? 120 : -80,
              deltaY: 0,
              bubbles: true,
              cancelable: true,
            }),
          )
          if (frames < 40) requestAnimationFrame(step)
          else resolve(null)
        }
        requestAnimationFrame(step)
      })
      const sorted = [...gaps].sort((a, b) => a - b)
      const avg = gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length)
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0
      return {
        frames: gaps.length,
        avgFrameMs: Number(avg.toFixed(2)),
        maxFrameMs: Number(Math.max(...gaps).toFixed(2)),
        p95FrameMs: Number(p95.toFixed(2)),
        longFrames50: gaps.filter((gap) => gap > 50).length,
        avgFps: Number((1000 / avg).toFixed(1)),
      }
    })
    assert.ok(frameStats, 'frame stats should be collected')
    assert.ok(frameStats.frames >= 30, `too few frames sampled: ${frameStats.frames}`)
    // 预算刻意宽松，仅拦住完全卡死/数量级退化；实测 24 轨连续缩放+平移会触发大量片段重绘
    // （见 BUG-020，后续再专项优化）。
    assert.ok(
      frameStats.avgFps > 5,
      `interaction avgFps out of budget: ${frameStats.avgFps} (${frameStats.avgFrameMs}ms/frame)`,
    )
    assert.ok(
      frameStats.maxFrameMs < 800,
      `interaction maxFrameMs out of budget: ${frameStats.maxFrameMs}`,
    )

    // 4) 内存快照：主进程 app.getAppMetrics + 渲染进程 performance.memory
    async function appMemoryMB() {
      const metrics = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics())
      let totalMB = 0
      let rendererMB = 0
      for (const metric of metrics) {
        const mb = (metric.memory?.workingSetSize ?? 0) / 1024
        totalMB += mb
        if (metric.type === 'Tab' || metric.type === 'Renderer') rendererMB += mb
      }
      return { totalMB, rendererMB, processCount: metrics.length }
    }
    const memoryBefore = await appMemoryMB()
    async function jsHeapMB() {
      try {
        return await page.evaluate(() => {
          const memory = performance.memory
          if (!memory) return null
          return {
            usedMB: memory.usedJSHeapSize / 1048576,
            totalMB: memory.totalJSHeapSize / 1048576,
            limitMB: memory.jsHeapSizeLimit / 1048576,
          }
        })
      } catch {
        return null
      }
    }
    const heapBefore = await jsHeapMB()

    // 5) 大工程离线 Bounce：24 轨（含效果/自动化/混响发送）→ 18s 立体声 WAV
    const bouncePath = join(env.base, 'large-project-bounce.wav')
    await mondo.setSaveDialogPath(bouncePath)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    let largeProjectBounceMs = 0
    const cpuDuringBounce = await sampleCpuDuring(app, async () => {
      const bounceStart = performance.now()
      await page.keyboard.press('Control+Shift+M')
      await waitFor(() => wavReady(bouncePath), 30000, 'large project bounce WAV')
      largeProjectBounceMs = performance.now() - bounceStart
    })
    assert.ok(cpuDuringBounce.samples > 0, 'should collect CPU samples during Bounce')
    assert.ok(
      cpuDuringBounce.peakPercent < 1600,
      `CPU peak percent out of budget: ${cpuDuringBounce.peakPercent}`,
    )
    const wav = analyzeWav(bouncePath)
    assert.equal(wav.channels, 2)
    assert.equal(wav.sampleRate, 48000)
    assert.equal(wav.bits, 16)
    assert.ok(
      Math.abs(wav.durationSec - 18) < 0.15,
      `large project bounce duration should be ~18s: ${wav.durationSec}`,
    )
    assert.ok(wav.peak > 0.02 && wav.peak < 0.98, `large project bounce peak out of range: ${wav.peak}`)
    assert.ok(wav.rms > 0.005, `large project bounce rms too low: ${wav.rms}`)
    assert.ok(
      largeProjectBounceMs < 20000,
      `largeProjectBounceMs out of budget: ${largeProjectBounceMs}`,
    )

    const memoryAfter = await appMemoryMB()
    const heapAfter = await jsHeapMB()
    assert.ok(
      memoryAfter.totalMB < 2048,
      `total working set out of budget: ${memoryAfter.totalMB.toFixed(1)} MB`,
    )
    if (heapAfter) {
      assert.ok(heapAfter.usedMB < 512, `renderer JS heap out of budget: ${heapAfter.usedMB.toFixed(1)} MB`)
    }

    // 6) 大工程保存：确保脏工程（真实静音切换）→ 命令面板 file:save → 标题去脏 + JSON 可解析
    if (!(await page.title()).endsWith('*')) {
      await muteButton.click()
      await page.waitForFunction(
        (selector) => document.querySelector(selector)?.classList.contains('active') === true,
        trackMuteSelector,
        { timeout: 5000 },
      )
      await page.waitForFunction(() => document.title.endsWith('*'), undefined, { timeout: 5000 })
    }
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    const saveStart = performance.now()
    await page.keyboard.press('Control+Shift+P')
    await page.waitForSelector('[data-command-palette]')
    await page.locator('[data-command-palette-input]').fill('file:save')
    await page.waitForTimeout(120)
    await page.locator('[data-command-palette-input]').press('Enter')
    await page.waitForFunction(() => !document.title.endsWith('*'), undefined, { timeout: 15000 })
    const projectJsonPath = join(fixtureDir, 'project.json')
    await waitFor(() => jsonReady(projectJsonPath), 10000, 'saved large project JSON')
    const largeProjectSaveMs = performance.now() - saveStart
    const saved = JSON.parse(readFileSync(projectJsonPath, 'utf8'))
    assert.equal(saved.version, 14)
    assert.equal(saved.tracks.length, LARGE_PROJECT_COUNTS.totalTracks)
    assert.equal(saved.midiClips.length, LARGE_PROJECT_COUNTS.midiClips)
    assert.equal(saved.tracks.find((track) => track.kind === 'audio').clips.length, 8)
    assert.ok(saved.media?.loop_1k, 'saved large project should keep media entry')
    assert.ok(
      readFileSync(join(fixtureDir, 'media', 'loop_1k.wav')).length > 1000,
      'saved large project media WAV should exist',
    )
    assert.ok(
      largeProjectSaveMs < 10000,
      `largeProjectSaveMs out of budget: ${largeProjectSaveMs}`,
    )

    // 7) 异常退出/错误记录：主进程 unhandledRejection 处理器写入 <userData>/logs/errors.log
    const probeMessage = `mondo-perf-probe-${Date.now()}`
    await app.evaluate(({ app: electronApp }, message) => {
      process.emit('unhandledRejection', new Error(message), Promise.resolve())
      return Boolean(electronApp)
    }, probeMessage)
    const errorLogPath = join(env.userData, 'logs', 'errors.log')
    await waitFor(
      () => {
        try {
          return readFileSync(errorLogPath, 'utf8').includes(probeMessage)
        } catch {
          return false
        }
      },
      5000,
      'abnormal error log record',
    )
    const logged = readFileSync(errorLogPath, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const probeRecord = logged.find((record) => record.message === probeMessage)
    assert.ok(probeRecord, 'error log should contain unhandledRejection probe record')
    assert.equal(probeRecord.kind, 'unhandledRejection')
    assert.match(probeRecord.at, /^\d{4}-\d{2}-\d{2}T/)
    const reportedLogPath = await page.evaluate(() => window.mondo.getErrorLogPath())
    assert.equal(reportedLogPath.toLowerCase(), errorLogPath.toLowerCase())

    const metrics = {
      coldStartMs: Math.round(coldStartMs),
      menuReadyMs: Math.round(mondo.metrics.menuReadyMs),
      largeProjectOpenMs: Math.round(largeProjectOpenMs),
      commandPaletteOpenMs: Math.round(commandPaletteOpenMs),
      trackMuteMs: Math.round(trackMuteMs),
      frameStats,
      largeProjectBounceMs: Math.round(largeProjectBounceMs),
      cpuDuringBounce: {
        samples: cpuDuringBounce.samples,
        peakPercent: cpuDuringBounce.peakPercent,
        avgPercent: cpuDuringBounce.avgPercent,
      },
      largeProjectSaveMs: Math.round(largeProjectSaveMs),
      abnormalErrorLog: { kind: probeRecord.kind, file: 'logs/errors.log' },
      memoryBefore: {
        totalMB: Math.round(memoryBefore.totalMB),
        rendererMB: Math.round(memoryBefore.rendererMB),
        processCount: memoryBefore.processCount,
      },
      memoryAfter: {
        totalMB: Math.round(memoryAfter.totalMB),
        rendererMB: Math.round(memoryAfter.rendererMB),
        processCount: memoryAfter.processCount,
      },
      jsHeapBefore: heapBefore
        ? { usedMB: Math.round(heapBefore.usedMB), limitMB: Math.round(heapBefore.limitMB) }
        : null,
      jsHeapAfter: heapAfter
        ? { usedMB: Math.round(heapAfter.usedMB), limitMB: Math.round(heapAfter.limitMB) }
        : null,
      bounceWav: {
        durationSec: Number(wav.durationSec.toFixed(3)),
        peak: Number(wav.peak.toFixed(4)),
        rms: Number(wav.rms.toFixed(4)),
        size: wav.size,
      },
      fixture: LARGE_PROJECT_COUNTS,
    }
    console.log(`MONDO_PERF ${JSON.stringify(metrics)}`)
    assert.deepEqual(runtimeErrors(mondo), [])
  } finally {
    if (mondo) await mondo.close()
    env.cleanup()
  }
})

test('R2-G2 视觉合成性能：多轨/蒙版/字幕/调色/复合片段预览帧率基线', async () => {
  const env = createTestEnv()
  let mondo = null
  try {
    const fixtureDir = join(env.base, '视觉性能工程')
    writeVisualPerfProjectFixture(fixtureDir)
    mondo = await launchMondo(env)
    const { page } = mondo
    await mondo.setOpenDialogPath(fixtureDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+o')
    await page.waitForSelector('[data-video-workspace]', { timeout: 20000 })
    await page.waitForSelector('[data-video-preview-canvas]', { timeout: 20000 })
    await page.waitForFunction(
      () => /图层 6\/6/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 30000 },
    )
    await page.waitForTimeout(600)

    // 播放期间采样 60 帧 rAF 间隔（覆盖时钟推进 + Canvas2D 同源重绘）
    await page.locator('[data-video-play]').click({ noWaitAfter: true })
    const frameStats = await page.evaluate(async () => {
      const gaps = []
      await new Promise((resolve) => {
        let frames = 0
        let last = performance.now()
        const step = (now) => {
          gaps.push(now - last)
          last = now
          frames += 1
          if (frames < 60) requestAnimationFrame(step)
          else resolve(null)
        }
        requestAnimationFrame(step)
      })
      const sorted = [...gaps].sort((a, b) => a - b)
      const avg = gaps.reduce((sum, value) => sum + value, 0) / Math.max(1, gaps.length)
      const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0
      return {
        frames: gaps.length,
        avgFrameMs: Number(avg.toFixed(2)),
        p95FrameMs: Number(p95.toFixed(2)),
        maxFrameMs: Number(Math.max(...gaps).toFixed(2)),
        longFrames50: gaps.filter((gap) => gap > 50).length,
        avgFps: Number((1000 / avg).toFixed(1)),
      }
    })
    await page.locator('[data-video-play]').click({ noWaitAfter: true })
    await page.locator('[data-video-preview-home]').click()
    await page.waitForFunction(
      () => /图层 6\/6/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 10000 },
    )
    assert.ok(frameStats.frames >= 40, `too few frames: ${frameStats.frames}`)
    assert.ok(
      frameStats.avgFps > 3,
      `visual preview avgFps out of budget: ${frameStats.avgFps} (${frameStats.avgFrameMs}ms)`,
    )
    assert.ok(
      frameStats.maxFrameMs < 2500,
      `visual preview maxFrameMs out of budget: ${frameStats.maxFrameMs}`,
    )
    const backend = await page.locator('[data-video-preview-status]').innerText()
    assert.match(backend, /6\/6/)
    console.log(
      `MONDO_VISUAL_PERF ${JSON.stringify({
        frameStats,
        fixture: VISUAL_PERF_COUNTS,
      })}`,
    )
    assert.deepEqual(runtimeErrors(mondo), [])
  } finally {
    if (mondo) await mondo.close()
    env.cleanup()
  }
})
