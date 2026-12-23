// R2-G：可选长素材/多轨压力测试（不纳入日常 pnpm test:e2e；运行 pnpm test:stress）
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTestEnv, launchMondo } from './helpers/mondo-app.mjs'
import { extractFrameRgba, probeMediaFile, writeSolidVideoFixture } from './helpers/video.mjs'
import { writeVisualPerfProjectFixture } from './helpers/visual-project.mjs'

function runtimeErrors(mondo) {
  return [
    ...mondo.pageErrors.map((text) => `pageerror: ${text}`),
    ...mondo.consoleMessages
      .filter((msg) => msg.type === 'error')
      .map((msg) => `console.error: ${msg.text()}`),
  ]
}

test('R2-G stress：10 分钟 1080p / 4K 30fps 自动代理与多轨视觉预览压力', async () => {
  const env = createTestEnv()
  let mondo = null
  try {
    const { page } = mondo = await launchMondo(env)
    const app = mondo.app
    const fixtureDir = join(env.base, '压力视觉工程')
    writeVisualPerfProjectFixture(fixtureDir)
    await mondo.setOpenDialogPath(fixtureDir)
    await page.keyboard.press('Control+o')
    await page.waitForSelector('[data-video-workspace]', { timeout: 30000 })
    await page.waitForFunction(
      () => /图层 6\/6/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 30000 },
    )
    await page.waitForTimeout(500)

    const memoryBefore = await app.evaluate(({ app: electronApp }) => {
      let totalMB = 0
      for (const metric of electronApp.getAppMetrics()) {
        totalMB += (metric.memory?.workingSetSize ?? 0) / 1024
      }
      return Math.round(totalMB)
    })

    // 多轨视觉（5 轨/6 片段/蒙版/字幕/调色/复合片段）播放 60 帧采样
    await page.locator('[data-video-play]').click({ noWaitAfter: true })
    const visualFrameStats = await page.evaluate(async () => {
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
      return {
        frames: gaps.length,
        avgFrameMs: Number(avg.toFixed(2)),
        p95FrameMs: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]?.toFixed(2) ?? 0),
        maxFrameMs: Number(Math.max(...gaps).toFixed(2)),
        avgFps: Number((1000 / avg).toFixed(1)),
      }
    })
    await page.locator('[data-video-play]').click({ noWaitAfter: true })
    await page.locator('[data-video-preview-home]').click()

    // 10 分钟 1080p（降低帧率以控制夹具编码时间，仍验证时长/代理链路）
    const longPath = join(env.base, 'long-10min-1080p.mp4')
    writeSolidVideoFixture(longPath, {
      width: 1920,
      height: 1080,
      fps: 2,
      seconds: 600,
      color: 'red',
    })
    const fourKPath = join(env.base, 'uhd-30fps.mp4')
    writeSolidVideoFixture(fourKPath, {
      width: 3840,
      height: 2160,
      fps: 30,
      seconds: 1,
      color: 'green',
    })
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: true,
        videoProxyHeight: 720,
        videoLongSourceThresholdSec: 120,
        videoStoragePolicy: 'managed',
      }),
    )

    const longStart = Date.now()
    await mondo.setOpenDialogPath(longPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-media-card]').length === 4,
      undefined,
      { timeout: 180000 },
    )
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('[data-video-media-card]')].some(
          (card) =>
            /1920×1080/.test(card.textContent ?? '') &&
            card.querySelector('[data-video-media-proxy]')?.getAttribute('data-proxy-active') ===
              'true',
        ),
      undefined,
      { timeout: 180000 },
    )
    const longProxyMs = Date.now() - longStart

    const uhdStart = Date.now()
    await mondo.setOpenDialogPath(fourKPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-media-card]').length === 5,
      undefined,
      { timeout: 120000 },
    )
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('[data-video-media-card]')].some(
          (card) =>
            /3840×2160/.test(card.textContent ?? '') &&
            card.querySelector('[data-video-media-proxy]')?.getAttribute('data-proxy-active') ===
              'true',
        ),
      undefined,
      { timeout: 120000 },
    )
    const fourKProxyMs = Date.now() - uhdStart

    const proxyDir = join(env.userData, 'cache', 'proxies')
    const proxyFiles = readdirSync(proxyDir, { recursive: true })
      .map((entry) => String(entry))
      .filter((entry) => entry.endsWith('-720p.mp4'))
    assert.ok(proxyFiles.length >= 2, `expected 2 auto proxies, got ${proxyFiles.join(',')}`)
    const probes = proxyFiles.map((entry) => {
      const probe = probeMediaFile(join(proxyDir, entry))
      const stream = probe.streams.find((item) => item.codec_type === 'video')
      return {
        width: Number(stream?.width),
        height: Number(stream?.height),
        durationSec: Number(probe.format?.duration),
      }
    })
    assert.ok(probes.some((item) => item.width === 1280 && item.height === 720 && item.durationSec > 590))
    assert.ok(probes.some((item) => item.width === 1280 && item.height === 720 && item.durationSec < 5))

    const memoryAfter = await app.evaluate(({ app: electronApp }) => {
      let totalMB = 0
      for (const metric of electronApp.getAppMetrics()) {
        totalMB += (metric.memory?.workingSetSize ?? 0) / 1024
      }
      return Math.round(totalMB)
    })
    assert.ok(visualFrameStats.avgFps > 3, `stress visual fps too low: ${visualFrameStats.avgFps}`)
    assert.ok(longProxyMs < 180000, `long proxy too slow: ${longProxyMs}ms`)
    assert.ok(fourKProxyMs < 120000, `4K proxy too slow: ${fourKProxyMs}ms`)
    assert.ok(memoryAfter < 2400, `stress memory too high: ${memoryAfter}MB`)
    assert.ok(visualFrameStats.frames >= 40)
    assert.deepEqual(runtimeErrors(mondo), [])

    console.log(
      `MONDO_STRESS ${JSON.stringify({
        visualFrameStats,
        longProxyMs,
        fourKProxyMs,
        memoryBeforeMB: memoryBefore,
        memoryAfterMB: memoryAfter,
        proxies: probes,
        fixture: { longSourceSec: 600, longFps: 2, fourKSec: 1, fourKFps: 30 },
      })}`,
    )
  } finally {
    if (mondo) await mondo.close()
    env.cleanup()
  }
})
