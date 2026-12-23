// R2-A 视频工作区真实 Electron E2E（B1-5 手动剪辑基础）：视图入口、真实对话框导入视频/图片、
// 时间线添加、WebGL2/Canvas2D 预览、检查器画面参数、分割/删除/撤销、提取音频切回音频工作区。
// 运行：pnpm build && node --test tests/e2e/video.e2e.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { basename as pathBasename, join } from 'node:path'
import { createTestEnv, launchMondo, waitFor } from './helpers/mondo-app.mjs'
import {
  dominantColorName,
  extractFrameRgba,
  probeMediaFile,
  runFfmpeg,
  writeImageFixture,
  writeSolidVideoFixture,
} from './helpers/video.mjs'
import { analyzeWav, writeToneWav } from './helpers/audio.mjs'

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

async function paletteRun(page, query) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
  await page.keyboard.press('Control+Shift+P')
  await page.waitForSelector('[data-command-palette]')
  const input = page.locator('[data-command-palette-input]')
  await input.fill(query)
  await page.waitForTimeout(120)
  await input.press('Enter')
}

async function setRangeValue(locator, value) {
  await locator.evaluate((el, next) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    setter.call(el, String(next))
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
}

async function waitCanvasFrame(page, env, name, width = 64, height = 36) {
  const shot = await page.locator('[data-video-preview-canvas]').screenshot()
  const file = join(env.base, name)
  writeFileSync(file, shot)
  return extractFrameRgba(file, 0, { width, height })
}

test('R2-A 视频工作区：导入→时间线→预览→检查器/撤销→分割删除→提取音频', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const videoPath = join(env.base, 'clip.mp4')
    const imagePath = join(env.base, 'pic.png')
    writeSolidVideoFixture(videoPath, {
      width: 640,
      height: 360,
      fps: 30,
      seconds: 1.5,
      color: 'red',
      audioFreq: 440,
      audioSampleRate: 48000,
      audioAmplitude: 0.2,
    })
    writeImageFixture(imagePath, { width: 320, height: 180, color: 'yellow' })
    const videoBefore = readFileSync(videoPath)

    // 1) 视图入口（传输条按钮）
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    assert.match(await page.locator('[data-video-workspace-title]').innerText(), /视频剪辑/)
    assert.equal(await page.locator('[data-video-timeline-empty]').count(), 1)

    // 2) 真实对话框导入视频 + 图片（主进程流式复制 staging、缩略图）
    await mondo.setOpenDialogPath(videoPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForSelector('[data-video-media-card]')
    assert.equal(await page.locator('[data-video-media-card]').count(), 1)
    assert.match(await page.locator('[data-video-media-card]').innerText(), /clip\.mp4/)
    assert.match(await page.locator('[data-video-media-card]').innerText(), /640×360/)
    await page.waitForSelector('[data-video-media-card] img')
    // 2b) 手动生成 720p 预览代理并切换回原片（导出始终使用原媒体）
    await page.locator('[data-video-media-proxy]').first().click()
    await page.waitForFunction(
      () =>
        document.querySelector('[data-video-media-proxy]')?.getAttribute('data-proxy-active') === 'true',
      undefined,
      { timeout: 20000 },
    )
    assert.match(await page.locator('[data-video-media-card]').first().innerText(), /预览代理/)
    await page.locator('[data-video-media-proxy]').first().click()
    await page.waitForFunction(
      () =>
        document.querySelector('[data-video-media-proxy]')?.getAttribute('data-proxy-active') === 'false',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-media-proxy]').first().click()
    await page.waitForFunction(
      () =>
        document.querySelector('[data-video-media-proxy]')?.getAttribute('data-proxy-active') === 'true',
      undefined,
      { timeout: 5000 },
    )

    // 首选项：链接存储 + 540p 代理高度（后续图片导入应记录 linked 风险状态）
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoStoragePolicy: 'linked',
        videoProxyHeight: 540,
        videoProxyEnabled: false,
      }),
    )
    await mondo.setOpenDialogPath(imagePath)
    await page.locator('[data-video-import-image]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-media-card]').length === 2,
      undefined,
      { timeout: 15000 },
    )
    const imageCardText = await page
      .locator('[data-video-media-card]', { hasText: 'pic.png' })
      .innerText()
    assert.match(imageCardText, /图片/)
    assert.match(imageCardText, /链接/)
    assert.deepEqual(readFileSync(videoPath), videoBefore)

    // 3) 将视频加入时间线 → 预览真正渲染红帧
    await page
      .locator('[data-video-media-card]', { hasText: 'clip.mp4' })
      .locator('[data-video-media-add]')
      .click()
    await page.waitForSelector('[data-video-clip]')
    assert.equal(await page.locator('[data-video-clip]').count(), 1)
    assert.equal(await page.locator('[data-video-clip]').getAttribute('data-clip-kind'), 'video')
    await page.waitForFunction(
      () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )
    await page.waitForTimeout(250)
    const previewStatus = await page.locator('[data-video-preview-status]').innerText()
    assert.match(previewStatus, /WebGL2 合成|CPU Canvas2D 兼容渲染/)
    assert.doesNotMatch(previewStatus, /缺失媒体/)
    const redFrame = await waitCanvasFrame(page, env, 'video-preview-red.png')
    assert.equal(dominantColorName(redFrame.averageRgb()), 'red')

    // 3b) 播放预览：内嵌音频提取/解码启动，音频时钟驱动时间前进；暂停停住
    // noWaitAfter：播放按钮不触发导航；避免 Electron 音频初始化期间 Playwright 卡在导航等待
    await page.locator('[data-video-play]').click({ noWaitAfter: true })
    await page.waitForFunction(
      () =>
        parseFloat(document.querySelector('[data-video-preview-time]')?.textContent ?? '0') > 0.25,
      undefined,
      { timeout: 8000 },
    )
    await page.locator('[data-video-play]').click({ noWaitAfter: true })
    await page.waitForFunction(
      () => /播放预览/.test(document.querySelector('[data-video-play]')?.getAttribute('title') ?? ''),
      undefined,
      { timeout: 5000 },
    )
    const pausedTime = parseFloat(
      (await page.locator('[data-video-preview-time]').innerText()).split('/')[0] ?? '0',
    )
    await page.waitForTimeout(250)
    const pausedLater = parseFloat(
      (await page.locator('[data-video-preview-time]').innerText()).split('/')[0] ?? '0',
    )
    assert.ok(Math.abs(pausedLater - pausedTime) < 0.05, 'paused preview time stays fixed')
    assert.equal(await page.locator('[data-video-preview-error]').count(), 0)
    // 回到起点，后续检查器/分割步骤从 0 开始
    await page.locator('[data-video-preview-home]').click()
    await page.waitForFunction(
      () => /^0\.00 \//.test(document.querySelector('[data-video-preview-time]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )

    // 4) 检查器：X 偏移实时反映到预览（左侧出现黑色留白），不透明度、翻转、重置
    const xField = page.locator('[data-video-field="x"]')
    await xField.fill('120')
    await xField.press('Enter')
    await page.waitForTimeout(300)
    assert.equal(await xField.inputValue(), '120')
    const shiftedFrame = await waitCanvasFrame(page, env, 'video-preview-shifted.png')
    assert.equal(dominantColorName(shiftedFrame.pixel(0, 18)), 'black')
    assert.equal(dominantColorName(shiftedFrame.pixel(32, 18)), 'red')

    const opacity = page.locator('[data-video-opacity]')
    await opacity.evaluate((el) => {
      const input = el
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, '0.5')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await page.waitForTimeout(300)
    assert.equal(await opacity.inputValue(), '0.5')
    const dimFrame = await waitCanvasFrame(page, env, 'video-preview-dim.png')
    const center = dimFrame.pixel(32, 18)
    assert.ok(center[0] > 80 && center[0] < 190, `half opacity red center=${center}`)
    assert.ok(center[1] < 60 && center[2] < 60, `half opacity red center=${center}`)

    await page.locator('[data-video-flip-x]').click()
    assert.equal(await page.locator('[data-video-flip-x]').getAttribute('aria-pressed'), 'true')
    await page.locator('[data-video-reset-transform]').click()
    await page.waitForTimeout(150)
    assert.equal(await xField.inputValue(), '0')
    assert.equal(await opacity.inputValue(), '1')
    assert.equal(await page.locator('[data-video-flip-x]').getAttribute('aria-pressed'), 'false')

    // 5) 时间线：标尺 seek 1s → 分割 → 删除 → 撤销恢复
    const ruler = page.locator('[data-video-ruler]')
    const rulerBox = await ruler.boundingBox()
    assert.ok(rulerBox && rulerBox.width > 80)
    await page.mouse.click(rulerBox.x + 80, rulerBox.y + rulerBox.height / 2)
    await page.waitForTimeout(100)
    assert.match(await page.locator('[data-video-preview-time]').innerText(), /1\.0\d \/ 1\.50s/)
    await page.locator('[data-video-split]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 2,
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-delete]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 1,
      undefined,
      { timeout: 5000 },
    )
    await page.keyboard.press('Control+z')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 2,
      undefined,
      { timeout: 5000 },
    )
    // 缩放/多选/右键菜单基础交互
    const zoomLabel = page.locator('[data-video-zoom-label]')
    const initialZoom = await zoomLabel.innerText()
    await page.locator('[data-video-zoom-in]').click()
    await page.waitForFunction(
      (prev) => document.querySelector('[data-video-zoom-label]')?.textContent !== prev,
      initialZoom,
      { timeout: 3000 },
    )
    await page.locator('[data-video-zoom-out]').click()
    await page.waitForFunction(
      (prev) => document.querySelector('[data-video-zoom-label]')?.textContent === prev,
      initialZoom,
      { timeout: 3000 },
    )
    await page.locator('[data-video-clip]').first().click()
    await page.locator('[data-video-clip]').nth(1).click({ modifiers: ['Shift'] })
    assert.equal(await page.locator('.video-clip.selected').count(), 2)
    await page.locator('[data-video-clip]').first().click({ button: 'right' })
    await page.waitForSelector('[data-video-context-menu]')
    assert.equal(await page.locator('[data-video-context-action]').count(), 6)
    assert.equal(await page.locator('[data-video-context-action="extract-audio"]').count(), 1)
    assert.equal(
      await page.locator('[data-video-context-action="extract-audio"]').isEnabled(),
      true,
    )
    await page.locator('[data-video-timeline-toolbar] strong').click()
    await page.waitForFunction(() => !document.querySelector('[data-video-context-menu]'))

    // 6) 选中视频片段提取音频（UI 入口）→ 进度/取消控件可见 → 原视频静音/链接 → 切回音频工作区
    await page.locator('[data-video-clip][data-clip-kind="video"]').first().click()
    await page.waitForSelector('[data-video-field="x"]')
    await page.evaluate(() => {
      window.__extractUiSeen = { progress: false, cancel: false, status: '' }
      const check = () => {
        if (document.querySelector('[data-video-extract-progress]')) {
          window.__extractUiSeen.progress = true
        }
        if (document.querySelector('[data-video-extract-cancel]')) {
          window.__extractUiSeen.cancel = true
        }
        const status = document.querySelector('[data-video-extract-status]')?.textContent
        if (status) window.__extractUiSeen.status = status
      }
      const observer = new MutationObserver(check)
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true,
      })
      window.__extractUiSeenObserver = observer
      check()
    })
    await page.locator('[data-video-extract-audio]').click()
    await page.waitForFunction(
      () =>
        /已提取音频片段/.test(
          document.querySelector('[data-video-extract-message]')?.textContent ?? '',
        ),
      undefined,
      { timeout: 20000 },
    )
    const extractUiSeen = await page.evaluate(() => {
      window.__extractUiSeenObserver?.disconnect()
      return window.__extractUiSeen
    })
    assert.equal(extractUiSeen.progress, true)
    assert.equal(extractUiSeen.cancel, true)
    assert.match(extractUiSeen.status, /提取|解码|转正|写入/)
    assert.match(await page.locator('[data-video-extract-message]').innerText(), /已提取音频片段/)
    await page.waitForSelector('[data-video-goto-audio]')
    await page.locator('[data-video-goto-audio]').click()
    await page.waitForSelector('.arrange-view', { timeout: 10000 })
    assert.match(await page.locator('.arrange-view').innerText(), /音频|clip_audio/)

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-A 视频工程：保存/另存为/重开/缺失视觉媒体重链写回', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const videoPath = join(env.base, 'persist-clip.mp4')
    const imagePath = join(env.base, 'persist-pic.png')
    writeSolidVideoFixture(videoPath, {
      width: 640,
      height: 360,
      fps: 30,
      seconds: 1.5,
      color: 'red',
      audioFreq: 440,
      audioSampleRate: 48000,
      audioAmplitude: 0.2,
    })
    writeImageFixture(imagePath, { width: 320, height: 180, color: 'yellow' })

    // 1) 导入视频 + 图片并加入时间线
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(videoPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForSelector('[data-video-media-card]')
    await mondo.setOpenDialogPath(imagePath)
    await page.locator('[data-video-import-image]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-media-card]').length === 2,
      undefined,
      { timeout: 15000 },
    )
    await page
      .locator('[data-video-media-card]', { hasText: 'persist-clip.mp4' })
      .locator('[data-video-media-add]')
      .click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 1,
      undefined,
      { timeout: 10000 },
    )
    await page
      .locator('[data-video-media-card]', { hasText: 'persist-pic.png' })
      .locator('[data-video-media-add]')
      .click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 2,
      undefined,
      { timeout: 10000 },
    )

    // 2) 保存到工程 A：project.json + 受管视觉媒体复制到 <dir>/media
    const projA = join(env.base, 'video-save-a')
    const projB = join(env.base, 'video-save-b')
    await mondo.setOpenDialogPath(projA)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    await waitFor(
      () => existsSync(join(projA, 'project.json')),
      30000,
      'video project A saved',
    )
    const savedA = JSON.parse(readFileSync(join(projA, 'project.json'), 'utf8'))
    assert.equal(savedA.version, 14)
    assert.equal(savedA.visualTracks.flatMap((track) => track.clips).length, 2)
    const mediaFilesA = readdirSync(join(projA, 'media'))
    const videoFileA = mediaFilesA.find((name) => name.endsWith('.mp4'))
    const imageFileA = mediaFilesA.find((name) => name.endsWith('.png'))
    assert.ok(videoFileA, 'video copied to project media')
    assert.ok(imageFileA, 'image copied to project media')
    assert.equal(
      readFileSync(join(projA, 'media', videoFileA)).equals(readFileSync(videoPath)),
      true,
    )
    assert.equal(
      readFileSync(join(projA, 'media', imageFileA)).equals(readFileSync(imagePath)),
      true,
    )
    const snapshotA = readFileSync(join(projA, 'project.json'))

    // 3) 另存为工程 B：A 不被修改，B 复制出独立媒体
    await mondo.setOpenDialogPath(projB)
    await paletteRun(page, 'saveAs')
    await waitFor(
      () => existsSync(join(projB, 'project.json')),
      30000,
      'video project B saved',
    )
    const mediaFilesB = readdirSync(join(projB, 'media'))
    assert.ok(mediaFilesB.some((name) => name.endsWith('.mp4')))
    assert.ok(mediaFilesB.some((name) => name.endsWith('.png')))
    assert.deepEqual(readFileSync(join(projA, 'project.json')), snapshotA)
    assert.equal(
      readFileSync(join(projB, 'media', videoFileA)).equals(readFileSync(videoPath)),
      true,
    )

    // 4) 修改变换不保存 → 重新打开 B 恢复已保存状态（含 video 视图/时间线/预览）
    await page.locator('[data-video-clip][data-clip-kind="video"]').first().click()
    await page.waitForSelector('[data-video-field="x"]')
    const xField = page.locator('[data-video-field="x"]')
    await xField.fill('50')
    await xField.press('Enter')
    await page.waitForTimeout(150)
    assert.equal(await xField.inputValue(), '50')

    await mondo.setOpenDialogPath(projB)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+o')
    await page.waitForFunction(
      () =>
        !!document.querySelector('[data-video-workspace]') &&
        document.querySelectorAll('[data-video-clip]').length === 2,
      undefined,
      { timeout: 20000 },
    )
    await page.waitForFunction(
      () => !document.querySelector('[data-video-field="x"]'),
      undefined,
      { timeout: 20000 },
    )
    await page.waitForFunction(
      () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )
    await page.locator('[data-video-clip][data-clip-kind="video"]').first().click()
    await page.waitForSelector('[data-video-field="x"]')
    assert.equal(await page.locator('[data-video-field="x"]').inputValue(), '0')

    // 5) 删除工程 B 的视频媒体文件 → 重开提示缺失/预览占位 → 重链替换并保存写回
    rmSync(join(projB, 'media', videoFileA))
    await mondo.setOpenDialogPath(projB)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+o')
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('[data-notification-host] [data-notification-kind="warning"]')].some(
          (el) => /视觉媒体文件缺失/.test(el.textContent ?? ''),
        ),
      undefined,
      { timeout: 20000 },
    )
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-video-clip]').length === 2 &&
        /缺失媒体/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )

    await paletteRun(page, 'file:relinkMissingMedia')
    await page.waitForSelector('[data-missing-media-dialog]')
    assert.equal(
      await page.locator('[data-missing-media-kind="video"]').count(),
      1,
    )
    await mondo.setOpenDialogPath(videoPath)
    await page.locator('[data-missing-media-relink]').first().click()
    await page.waitForSelector('[data-missing-media-empty]', { timeout: 20000 })
    await page.locator('[data-missing-media-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-missing-media-dialog]'),
      undefined,
      { timeout: 5000 },
    )
    await page.waitForFunction(
      () =>
        !/缺失媒体/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? '') &&
        /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )

    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    await waitFor(
      () => {
        try {
          const saved = JSON.parse(readFileSync(join(projB, 'project.json'), 'utf8'))
          const clips = saved.visualTracks.flatMap((track) => track.clips)
          const videoClip = clips.find((clip) => clip.kind === 'video')
          return (
            !!videoClip &&
            saved.media?.[videoClip.mediaId]?.kind === 'video' &&
            existsSync(join(projB, 'media', pathBasename(saved.media[videoClip.mediaId].file)))
          )
        } catch {
          return false
        }
      },
      20000,
      'relinked video media saved into project B',
    )

    // 6) 移除视觉媒体：确认弹窗（Esc 取消不删）→ 单事务同时移除引用片段 → Ctrl+Z 恢复
    const imageCard = page
      .locator('[data-video-media-card]')
      .filter({ hasText: 'persist-pic.png' })
    await imageCard.locator('[data-video-media-remove]').click()
    await page.waitForSelector('[data-testid="confirm-dialog"]')
    assert.match(await page.locator('[data-testid="confirm-dialog"]').innerText(), /同时删除时间线上 1 个引用片段/)
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('[data-testid="confirm-dialog"]'))
    assert.equal(await page.locator('[data-video-media-card]').count(), 2)
    assert.equal(await page.locator('[data-video-clip]').count(), 2)
    await imageCard.locator('[data-video-media-remove]').click()
    await page.locator('[data-confirm-ok]').click()
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-video-media-card]').length === 1 &&
        document.querySelectorAll('[data-video-clip]').length === 1,
      undefined,
      { timeout: 5000 },
    )
    await page.keyboard.press('Control+z')
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-video-media-card]').length === 2 &&
        document.querySelectorAll('[data-video-clip]').length === 2,
      undefined,
      { timeout: 5000 },
    )

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-A MP4 导出：真实 FFmpeg H.264/AAC 产物、帧/音频指标与取消不改旧文件', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const videoPath = join(env.base, 'export-clip.mp4')
    writeSolidVideoFixture(videoPath, {
      width: 640,
      height: 360,
      fps: 30,
      seconds: 1.5,
      color: 'red',
      audioFreq: 440,
      audioSampleRate: 48000,
      audioAmplitude: 0.3,
    })
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(videoPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page
      .locator('[data-video-media-card]')
      .locator('[data-video-media-add]')
      .click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 1,
      undefined,
      { timeout: 10000 },
    )
    await page.waitForFunction(
      () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )

    // 1) 通过工作区按钮打开导出对话框，设置 360p/30fps/CRF 30
    await page.locator('[data-video-export]').click()
    await page.waitForSelector('[data-export-video-dialog]')
    await page.locator('[data-video-export-resolution]').selectOption('360')
    await page.locator('[data-video-export-fps]').selectOption('30')
    const crfInput = page.locator('[data-video-export-crf]')
    await crfInput.fill('30')
    await page.waitForFunction(
      () =>
        /640×360 · 30 fps/.test(
          document.querySelector('[data-video-export-target]')?.textContent ?? '',
        ),
      undefined,
      { timeout: 5000 },
    )
    assert.match(await page.locator('[data-video-export-frames]').innerText(), /45/)
    assert.match(
      await page.locator('[data-video-export-audio-summary]').innerText(),
      /AAC 192 kbps · 48000 Hz/,
    )

    const outPath = join(env.base, 'video-export.mp4')
    await mondo.setSaveDialogPath(outPath)
    await page.locator('[data-video-export-run]').click()
    await waitFor(() => existsSync(outPath), 60000, 'exported mp4 exists')
    await page.waitForFunction(
      () => !document.querySelector('[data-export-video-dialog]'),
      undefined,
      { timeout: 30000 },
    )

    // 2) 真实产物断言：H.264 yuv420p 640x360 30fps 45 帧 + AAC 48k stereo + 红色帧 + 440Hz 音频
    const probe = probeMediaFile(outPath)
    const videoStream = probe.streams.find((stream) => stream.codec_type === 'video')
    const audioStream = probe.streams.find((stream) => stream.codec_type === 'audio')
    assert.ok(videoStream, 'video stream exists')
    assert.ok(audioStream, 'audio stream exists')
    assert.equal(videoStream.codec_name, 'h264')
    assert.equal(videoStream.width, 640)
    assert.equal(videoStream.height, 360)
    assert.equal(videoStream.pix_fmt, 'yuv420p')
    assert.equal(Number(videoStream.nb_frames), 45)
    assert.equal(audioStream.codec_name, 'aac')
    assert.equal(Number(audioStream.sample_rate), 48000)
    assert.equal(Number(audioStream.channels), 2)
    assert.ok(
      Math.abs(Number(probe.format.duration) - 1.5) < 0.25,
      `duration=${probe.format.duration}`,
    )
    const frame = extractFrameRgba(outPath, 0.8, { width: 32, height: 18 })
    assert.equal(dominantColorName(frame.averageRgb()), 'red')
    const wavPath = join(env.base, 'video-export-audio.wav')
    runFfmpeg([
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      outPath,
      '-vn',
      '-ac',
      '2',
      '-ar',
      '48000',
      '-c:a',
      'pcm_s16le',
      wavPath,
    ])
    const audio = analyzeWav(wavPath, { segments: [{ name: 'mid', startSec: 0.3, endSec: 1.2 }] })
    assert.ok(
      Math.abs(audio.dominantFrequencyHz - 440) < 12,
      `freq=${audio.dominantFrequencyHz}`,
    )
    assert.ok(audio.rms > 0.008, `audio rms=${audio.rms}`)
    assert.ok(audio.segments.mid.rms > 0.008, `mid rms=${audio.segments.mid.rms}`)

    // 3) 已有目标文件 + 取消：旧文件不得被覆盖/截断
    const cancelPath = join(env.base, 'existing-output.mp4')
    writeFileSync(cancelPath, 'OLD-CONTENT')
    await page.locator('[data-video-export]').click()
    await page.waitForSelector('[data-export-video-dialog]')
    await page.locator('[data-video-export-resolution]').selectOption('720')
    await page.locator('[data-video-export-fps]').selectOption('60')
    await mondo.setSaveDialogPath(cancelPath)
    await page.locator('[data-video-export-run]').click()
    await page.waitForSelector('[data-video-export-cancel]', { timeout: 5000 })
    await page.locator('[data-video-export-cancel]').click()
    await page.waitForFunction(
      () => /已取消导出/.test(document.querySelector('[data-video-export-status]')?.textContent ?? ''),
      undefined,
      { timeout: 15000 },
    )
    assert.equal(readFileSync(cancelPath, 'utf8'), 'OLD-CONTENT')
    const leftovers = readdirSync(env.base).filter((name) => /\.tmp\.mp4$|mondo-export/.test(name))
    assert.deepEqual(leftovers, [])
    await page.locator('[data-video-export-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-export-video-dialog]'),
      undefined,
      { timeout: 5000 },
    )

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-A 提取音频默认静音原视频：删除独立片段后导出 MP4 不含原视频音轨（无双声）', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const videoPath = join(env.base, 'mute-source.mp4')
    writeSolidVideoFixture(videoPath, {
      width: 320,
      height: 180,
      fps: 30,
      seconds: 1,
      color: 'blue',
      audioFreq: 880,
      audioSampleRate: 48000,
      audioAmplitude: 0.3,
    })
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(videoPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page.locator('[data-video-media-card] [data-video-media-add]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 1,
      undefined,
      { timeout: 10000 },
    )
    await page.waitForSelector('[data-video-extract-audio]')
    await page.waitForFunction(
      () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )

    // 默认提取：split-independent → 原视频 audio.muted=true + linkedAudioClipId
    await page.locator('[data-video-extract-audio]').click()
    await page.waitForFunction(
      () => /已提取音频片段/.test(document.querySelector('[data-video-extract-message]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )
    assert.equal(await page.locator('[data-video-audio-muted]').isChecked(), true)
    await page.locator('[data-video-goto-audio]').click()
    await page.waitForSelector('.arrange-view', { timeout: 10000 })
    await page.waitForSelector('.clip-block:not(.midi-clip-block)')
    await paletteRun(page, 'edit:delete')
    await page.waitForFunction(
      () => document.querySelectorAll('.clip-block:not(.midi-clip-block)').length === 0,
      undefined,
      { timeout: 5000 },
    )

    // 回视频工作区导出：视频已静音且无独立音频片段 → 自动无音轨
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await page.locator('[data-video-export]').click()
    await page.waitForSelector('[data-export-video-dialog]')
    await page.locator('[data-video-export-resolution]').selectOption('360')
    await page.locator('[data-video-export-fps]').selectOption('30')
    await page.waitForFunction(
      () => /无音轨/.test(document.querySelector('[data-video-export-audio-summary]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    const outPath = join(env.base, 'muted-export.mp4')
    await mondo.setSaveDialogPath(outPath)
    await page.locator('[data-video-export-run]').click()
    await waitFor(() => existsSync(outPath), 60000, 'muted export exists')
    await page.waitForFunction(
      () => !document.querySelector('[data-export-video-dialog]'),
      undefined,
      { timeout: 30000 },
    )
    const probe = probeMediaFile(outPath)
    const videoStream = probe.streams.find((stream) => stream.codec_type === 'video')
    assert.ok(videoStream, 'video stream exists')
    assert.equal(Number(videoStream.nb_frames), 30)
    assert.equal(
      probe.streams.some((stream) => stream.codec_type === 'audio'),
      false,
      'muted original video should not contribute audio track',
    )
    const frame = extractFrameRgba(outPath, 0.4, { width: 32, height: 18 })
    assert.equal(dominantColorName(frame.averageRgb()), 'blue')

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-A 视频工程崩溃恢复：未保存视觉媒体从 staging 恢复并可预览', async () => {
  const env = createTestEnv()
  let mondo = await launchMondo(env)
  try {
    const videoPath = join(env.base, 'recovery-clip.mp4')
    writeSolidVideoFixture(videoPath, {
      width: 320,
      height: 180,
      fps: 30,
      seconds: 1,
      color: 'red',
      audioFreq: 440,
      audioSampleRate: 48000,
      audioAmplitude: 0.2,
    })
    const page = mondo.page
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(videoPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page.locator('[data-video-media-add]').click()
    await page.waitForSelector('[data-video-clip]')
    await page.waitForFunction(
      () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )
    const snapshotPath = join(env.userData, 'recovery', 'snapshot.json')
    await waitFor(() => existsSync(snapshotPath), 15000, 'video recovery snapshot written')
    const snapshotMeta = JSON.parse(readFileSync(snapshotPath, 'utf8'))
    const snapshotProject = JSON.parse(snapshotMeta.projectJson)
    assert.equal(snapshotProject.version, 14)
    assert.equal(snapshotProject.visualTracks.flatMap((track) => track.clips).length, 1)
    assert.equal(snapshotMeta.sourceDir, null)

    try {
      await mondo.app.evaluate(({ app }) => app.exit(1))
    } catch {
      // 异常退出会中断调试连接
    }
    await new Promise((resolve) => setTimeout(resolve, 800))
    mondo = null
    assert.ok(existsSync(snapshotPath), 'crash keeps recovery snapshot')

    const second = await launchMondo(env)
    try {
      await second.page.waitForSelector('[data-recovery-dialog]', { timeout: 15000 })
      await second.page.locator('[data-recovery-restore]').click()
      await second.page.waitForFunction(
        () => !document.querySelector('[data-recovery-dialog]'),
        undefined,
        { timeout: 15000 },
      )
      await second.page.waitForFunction(
        () =>
          !!document.querySelector('[data-video-workspace]') &&
          document.querySelectorAll('[data-video-clip]').length === 1,
        undefined,
        { timeout: 20000 },
      )
      await second.page.waitForFunction(
        () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
        undefined,
        { timeout: 20000 },
      )
      const shot = await second.page.locator('[data-video-preview-canvas]').screenshot()
      const file = join(env.base, 'recovery-preview.png')
      writeFileSync(file, shot)
      const frame = extractFrameRgba(file, 0, { width: 32, height: 18 })
      assert.equal(dominantColorName(frame.averageRgb()), 'red')
      assert.equal(existsSync(snapshotPath), false)
      assert.deepEqual(runtimeErrors(second), [])
    } finally {
      await second.close()
    }
  } finally {
    if (mondo) await mondo.close()
    env.cleanup()
  }
})

test('R2-A 视频工作区交互：默认画布偏好/视频命令/拖入时间线/滚轮平移', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const videoPath = join(env.base, 'ui-clip.mp4')
    const imagePath = join(env.base, 'ui-pic.png')
    writeSolidVideoFixture(videoPath, {
      width: 320,
      height: 180,
      fps: 30,
      seconds: 1,
      color: 'blue',
    })
    writeImageFixture(imagePath, { width: 160, height: 90, color: 'yellow' })

    // 首选项默认画布 → 新建工程应用
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoCanvasWidth: 1280,
        videoCanvasHeight: 720,
        videoCanvasFps: 25,
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
      }),
    )
    await paletteRun(page, 'file:new')
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await page.waitForFunction(
      () => /1280×720 · 25fps/.test(document.querySelector('[data-video-canvas-info]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )

    await mondo.setOpenDialogPath(videoPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForSelector('[data-video-media-card]')

    // 视频命令：新增视频轨
    await paletteRun(page, 'video:addTrack')
    await page.waitForSelector('[data-video-lane]')

    // 媒体卡拖到轨道：按 x 坐标落点添加片段
    await page.evaluate(() => {
      const card = document.querySelector('[data-video-media-card]')
      const lane = document.querySelector('[data-video-lane]')
      if (!card || !lane) throw new Error('missing card or lane')
      const mediaId = card.getAttribute('data-media-id') ?? ''
      const rect = lane.getBoundingClientRect()
      const dt = new DataTransfer()
      dt.setData('application/x-mondo-visual-media', JSON.stringify({ mediaId }))
      const options = {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        clientX: rect.left + 40,
        clientY: rect.top + 10,
      }
      lane.dispatchEvent(new DragEvent('dragover', options))
      lane.dispatchEvent(new DragEvent('drop', options))
    })
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 1,
      undefined,
      { timeout: 5000 },
    )

    // 视频命令：重复选中片段 → 撤销 → 重新选中
    await paletteRun(page, 'video:duplicateSelected')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 2,
      undefined,
      { timeout: 5000 },
    )
    await paletteRun(page, 'edit:undo')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 1,
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-clip]').first().click()

    // 视频命令：删除选中片段 → 命令撤销恢复
    await paletteRun(page, 'video:deleteSelected')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 0,
      undefined,
      { timeout: 5000 },
    )
    await paletteRun(page, 'edit:undo')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 1,
      undefined,
      { timeout: 5000 },
    )

    // 放大时间线并加入 4s 图片片段，Shift+滚轮横向平移
    await mondo.setOpenDialogPath(imagePath)
    await page.locator('[data-video-import-image]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-media-card]').length === 2,
      undefined,
      { timeout: 15000 },
    )
    for (let i = 0; i < 10; i += 1) {
      const zoomIn = page.locator('[data-video-zoom-in]')
      if (!(await zoomIn.isEnabled())) break
      await zoomIn.click()
    }
    await page
      .locator('[data-video-media-card]', { hasText: 'ui-pic.png' })
      .locator('[data-video-media-add]')
      .click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 2,
      undefined,
      { timeout: 10000 },
    )
    const scrollMetrics = await page.locator('.video-timeline-scroll').evaluate((el) => ({
      overflow: el.scrollWidth > el.clientWidth,
      before: el.scrollLeft,
    }))
    assert.equal(scrollMetrics.overflow, true, 'zoomed timeline should be horizontally scrollable')
    await page.locator('.video-timeline-scroll').evaluate((el) => {
      el.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          shiftKey: true,
          deltaY: 180,
        }),
      )
    })
    await page.waitForFunction(
      () => (document.querySelector('.video-timeline-scroll')?.scrollLeft ?? 0) > 0,
      undefined,
      { timeout: 3000 },
    )

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-A 提取音频：目标音频轨选择与视频片段右键菜单提取入口（共享进度/取消控件）', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const videoPath = join(env.base, 'extract-context.mp4')
    writeSolidVideoFixture(videoPath, {
      width: 320,
      height: 180,
      fps: 30,
      seconds: 1,
      color: 'blue',
      audioFreq: 440,
      audioSampleRate: 48000,
      audioAmplitude: 0.2,
    })
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
      }),
    )
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(videoPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForSelector('[data-video-media-card]')
    const addButton = page
      .locator('[data-video-media-card]')
      .first()
      .locator('[data-video-media-add]')
    await addButton.click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 1,
      undefined,
      { timeout: 10000 },
    )
    await addButton.click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 2,
      undefined,
      { timeout: 10000 },
    )

    // 创建已有音频轨并在检查器选择为目标轨
    await paletteRun(page, 'multitrack:addAudio')
    await page.locator('[data-video-clip]').first().click()
    await page.waitForSelector('[data-video-extract-target-track]')
    await page.waitForFunction(
      () =>
        Array.from(document.querySelectorAll('[data-video-extract-target-track] option')).some(
          (option) => option.textContent === '音频 1',
        ),
      undefined,
      { timeout: 5000 },
    )
    const targetSelect = page.locator('[data-video-extract-target-track]')
    await targetSelect.selectOption({ label: '音频 1' })
    assert.notEqual(await targetSelect.inputValue(), '')

    await page.evaluate(() => {
      window.__extractUiSeen = { progress: false, cancel: false }
      const check = () => {
        if (document.querySelector('[data-video-extract-progress]')) {
          window.__extractUiSeen.progress = true
        }
        if (document.querySelector('[data-video-extract-cancel]')) {
          window.__extractUiSeen.cancel = true
        }
      }
      const observer = new MutationObserver(check)
      observer.observe(document.body, { childList: true, subtree: true, attributes: true })
      window.__extractUiSeenObserver = observer
      check()
    })
    await page.locator('[data-video-extract-audio]').click()
    await page.waitForFunction(
      () =>
        /已提取音频片段/.test(
          document.querySelector('[data-video-extract-message]')?.textContent ?? '',
        ),
      undefined,
      { timeout: 20000 },
    )
    const firstSeen = await page.evaluate(() => {
      window.__extractUiSeenObserver?.disconnect()
      return window.__extractUiSeen
    })
    assert.equal(firstSeen.progress, true)
    assert.equal(firstSeen.cancel, true)
    assert.equal(await page.locator('[data-video-audio-muted]').isChecked(), true)
    await page.locator('[data-video-goto-audio]').click()
    await page.waitForSelector('.arrange-view', { timeout: 10000 })
    await page.waitForSelector('.clip-block:not(.midi-clip-block)')
    assert.match(await page.locator('.arrange-view').innerText(), /音频 1/)

    // 返回视频工作区，从第二个片段右键菜单提取（默认新建音频轨）
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 2,
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-clip]').nth(1).click({ button: 'right' })
    await page.waitForSelector('[data-video-context-menu]')
    await page.waitForFunction(() => !document.querySelector('[data-video-extract-message]'))
    const extractAction = page.locator('[data-video-context-action="extract-audio"]')
    assert.equal(await extractAction.count(), 1)
    assert.equal(await extractAction.isEnabled(), true)
    await page.evaluate(() => {
      window.__extractUiSeen = { progress: false, cancel: false }
      const check = () => {
        if (document.querySelector('[data-video-extract-progress]')) {
          window.__extractUiSeen.progress = true
        }
        if (document.querySelector('[data-video-extract-cancel]')) {
          window.__extractUiSeen.cancel = true
        }
      }
      const observer = new MutationObserver(check)
      observer.observe(document.body, { childList: true, subtree: true, attributes: true })
      window.__extractUiSeenObserver = observer
      check()
    })
    await extractAction.click()
    await page.waitForFunction(() => !document.querySelector('[data-video-context-menu]'))
    await page.waitForFunction(
      () =>
        /已提取音频片段/.test(
          document.querySelector('[data-video-extract-message]')?.textContent ?? '',
        ),
      undefined,
      { timeout: 20000 },
    )
    const secondSeen = await page.evaluate(() => {
      window.__extractUiSeenObserver?.disconnect()
      return window.__extractUiSeen
    })
    assert.equal(secondSeen.progress, true)
    assert.equal(secondSeen.cancel, true)
    assert.equal(await page.locator('[data-video-audio-muted]').isChecked(), true)
    await page.waitForSelector('[data-video-goto-audio]')
    await page.locator('[data-video-goto-audio]').click()
    await page.waitForSelector('.arrange-view', { timeout: 10000 })
    await page.waitForFunction(
      () => document.querySelectorAll('.clip-block:not(.midi-clip-block)').length === 2,
      undefined,
      { timeout: 10000 },
    )
    const arrangeText = await page.locator('.arrange-view').innerText()
    assert.match(arrangeText, /音频 1/)
    assert.match(arrangeText, /extract-context\.mp4 音频/)

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-B 视觉编辑：滤镜/色度键/蒙版/混合模式/关键帧预览与导出像素断言', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const imagePath = join(env.base, 'r2b-red.png')
    writeImageFixture(imagePath, { width: 320, height: 180, color: 'red' })
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
        videoImageDurationSec: 1,
      }),
    )
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(imagePath)
    await page.locator('[data-video-import-image]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page.locator('[data-video-media-card] [data-video-media-add]').click()
    await page.waitForSelector('[data-video-clip]')
    await page.waitForFunction(
      () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )
    const setRange = async (selector, value) => {
      await page.locator(selector).evaluate(
        (el, next) => {
          const input = el
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(input, String(next))
          input.dispatchEvent(new Event('input', { bubbles: true }))
          input.dispatchEvent(new Event('change', { bubbles: true }))
        },
        value,
      )
    }

    const baseline = await waitCanvasFrame(page, env, 'r2b-baseline.png')
    assert.equal(dominantColorName(baseline.pixel(32, 18)), 'red')

    // 亮度滤镜（基础调色走 WebGL2 片元着色器路径）
    await setRange('[data-video-filter="brightness"]', -0.5)
    await page.waitForFunction(
      () => /WebGL2 合成/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 8000 },
    )
    await page.waitForTimeout(250)
    const darkened = await waitCanvasFrame(page, env, 'r2b-filter.png')
    const darkCenter = darkened.pixel(32, 18)
    assert.ok(darkCenter[0] > 40 && darkCenter[0] < 190, `darkened red center=${darkCenter}`)
    await setRange('[data-video-filter="brightness"]', 0)
    await page.waitForFunction(
      () => /WebGL2 合成/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 8000 },
    )

    // 混合模式切换 + 关键帧曲线编辑（帧吸附、数值修改、拖动、列表增删）
    await page.locator('[data-video-blend-mode]').selectOption('screen')
    assert.equal(await page.locator('[data-video-blend-mode]').inputValue(), 'screen')
    await page.locator('[data-video-blend-mode]').selectOption('normal')
    await page.waitForSelector('[data-video-keyframe-add]')
    await page.waitForSelector('[data-video-keyframe-editor]')
    await page.locator('[data-video-keyframe-add]').click()
    await page.waitForSelector('[data-video-keyframe-row]')
    assert.equal(await page.locator('[data-video-keyframe-row]').count(), 1)
    assert.equal(await page.locator('[data-video-keyframe-point]').count(), 1)
    const keyframeValueInput = page.locator('[data-video-keyframe-field="value"]').first()
    await keyframeValueInput.fill('0.35')
    await keyframeValueInput.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('[data-video-keyframe-field="value"]')?.value === '0.35',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-ruler]').click({ position: { x: 50, y: 10 } })
    await page.locator('[data-video-keyframe-add]').click()
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-video-keyframe-row]').length === 2 &&
        document.querySelectorAll('[data-video-keyframe-point]').length === 2,
      undefined,
      { timeout: 5000 },
    )
    const secondPoint = page.locator('[data-video-keyframe-point]').nth(1)
    const pointBox = await secondPoint.boundingBox()
    assert.ok(pointBox, 'second keyframe point visible')
    const beforeDragTime = await page.locator('[data-video-keyframe-field="time"]').nth(1).inputValue()
    await page.mouse.move(pointBox.x + pointBox.width / 2, pointBox.y + pointBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      pointBox.x + pointBox.width / 2 + 24,
      pointBox.y + pointBox.height / 2 - 18,
      { steps: 5 },
    )
    await page.mouse.up()
    await page.waitForFunction(
      (before) => {
        const inputs = document.querySelectorAll('[data-video-keyframe-field="time"]')
        return inputs.length === 2 && inputs[1].value !== before
      },
      beforeDragTime,
      { timeout: 5000 },
    )
    // 单选 + 复制关键帧 + 粘贴到播放头
    const firstPoint = page.locator('[data-video-keyframe-point]').first()
    const firstBox = await firstPoint.boundingBox()
    assert.ok(firstBox, 'first keyframe point visible')
    await page.mouse.click(firstBox.x + firstBox.width / 2, firstBox.y + firstBox.height / 2)
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-keyframe-point][data-keyframe-selected="true"]').length === 1,
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-keyframe-copy]').click()
    await page.locator('[data-video-ruler]').click({ position: { x: 25, y: 10 } })
    await page.locator('[data-video-keyframe-paste]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-keyframe-row]').length === 3,
      undefined,
      { timeout: 5000 },
    )
    for (let remaining = 2; remaining >= 0; remaining -= 1) {
      await page.locator('[data-video-keyframe-delete]').first().click()
      await page.waitForFunction(
        (expected) => document.querySelectorAll('[data-video-keyframe-row]').length === expected,
        remaining,
        { timeout: 5000 },
      )
    }

    // 色度键：纯红画面键出为画布背景（黑）
    await page.locator('[data-video-chroma-enabled]').check()
    await page.waitForSelector('[data-video-chroma-color]')
    await page.locator('[data-video-chroma-color]').evaluate((el) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(el, '#ff0000')
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await page.waitForFunction(
      () => /CPU Canvas2D/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 8000 },
    )
    await page.waitForTimeout(300)
    const keyed = await waitCanvasFrame(page, env, 'r2b-chroma.png')
    const keyedCenter = keyed.pixel(32, 18)
    assert.ok(
      keyedCenter.slice(0, 3).every((channel) => channel < 30),
      `chroma keyed center=${keyedCenter}`,
    )
    await page.locator('[data-video-chroma-enabled]').uncheck()

    // 椭圆蒙版：中心保留红色，四角透明为背景
    await page.locator('[data-video-mask-shape]').selectOption('ellipse')
    await page.waitForFunction(
      () => /CPU Canvas2D/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 8000 },
    )
    await page.waitForTimeout(300)
    const masked = await waitCanvasFrame(page, env, 'r2b-mask.png')
    assert.equal(dominantColorName(masked.pixel(32, 18)), 'red')
    assert.ok(
      masked.pixel(1, 1).slice(0, 3).every((channel) => channel < 25),
      `masked corner=${masked.pixel(1, 1)}`,
    )
    await page.waitForFunction(
      () => /基础调色|转场|蒙版/.test(document.querySelector('[data-video-inspector]')?.textContent ?? ''),
    )

    // 滤镜 + 蒙版一起导出 360p/30fps 1s MP4（30 帧）
    await setRange('[data-video-filter="brightness"]', -0.3)
    await page.waitForTimeout(200)
    await page.locator('[data-video-export]').click()
    await page.waitForSelector('[data-export-video-dialog]')
    await page.locator('[data-video-export-resolution]').selectOption('360')
    await page.locator('[data-video-export-crf]').fill('30')
    await page.waitForFunction(
      () => /30 帧/.test(document.querySelector('[data-video-export-summary]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    const outPath = join(env.base, 'r2b-export.mp4')
    await mondo.setSaveDialogPath(outPath)
    await page.locator('[data-video-export-run]').click({ noWaitAfter: true })
    await page.waitForFunction(
      () => !document.querySelector('[data-export-video-dialog]'),
      undefined,
      { timeout: 90000 },
    )
    assert.equal(existsSync(outPath), true)
    const probe = probeMediaFile(outPath)
    const videoStream = probe.streams.find((stream) => stream.codec_type === 'video')
    assert.ok(videoStream)
    assert.equal(videoStream.codec_name, 'h264')
    assert.equal(Number(videoStream.nb_frames), 30)
    assert.equal(videoStream.width, 640)
    assert.equal(videoStream.height, 360)
    const frame = extractFrameRgba(outPath, 0.2, { width: 64, height: 36 })
    const center = frame.pixel(32, 18)
    const corner = frame.pixel(1, 1)
    assert.ok(center[0] > 80 && center[1] < 40 && center[2] < 40, `export center=${center}`)
    assert.ok(
      corner.slice(0, 3).every((channel) => channel < 25),
      `export masked corner=${corner}`,
    )

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-B3/B4 音频桥增强：变速倒放提取映射/响度/自动闪避/节拍点/导出预设', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const mainPath = join(env.base, 'bridge-main.mp4')
    const voicePath = join(env.base, 'bridge-voice.mp4')
    writeSolidVideoFixture(mainPath, {
      width: 320,
      height: 180,
      fps: 30,
      seconds: 1,
      color: 'red',
      audioFreq: 440,
      audioSampleRate: 48000,
      audioAmplitude: 0.3,
    })
    writeSolidVideoFixture(voicePath, {
      width: 320,
      height: 180,
      fps: 30,
      seconds: 1,
      color: 'blue',
      audioFreq: 660,
      audioSampleRate: 48000,
      audioAmplitude: 0.25,
    })
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
      }),
    )
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(mainPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForSelector('[data-video-media-card]')
    await mondo.setOpenDialogPath(voicePath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-media-card]').length === 2,
      undefined,
      { timeout: 20000 },
    )
    await page
      .locator('[data-video-media-card]', { hasText: 'bridge-main.mp4' })
      .locator('[data-video-media-add]')
      .click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 1,
      undefined,
      { timeout: 10000 },
    )
    await page.locator('[data-video-add-track]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-lane]').length === 2,
      undefined,
      { timeout: 5000 },
    )
    await page.evaluate(() => {
      const cards = [...document.querySelectorAll('[data-video-media-card]')]
      const voiceCard = cards.find((el) => (el.textContent ?? '').includes('bridge-voice.mp4'))
      const lanes = [...document.querySelectorAll('[data-video-lane]')]
      const lane = lanes[lanes.length - 1]
      if (!voiceCard || !lane) throw new Error('missing voice card or second lane')
      const mediaId = voiceCard.getAttribute('data-media-id') ?? ''
      const rect = lane.getBoundingClientRect()
      const dt = new DataTransfer()
      dt.setData('application/x-mondo-visual-media', JSON.stringify({ mediaId }))
      const options = {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        clientX: rect.left + 4,
        clientY: rect.top + 10,
      }
      lane.dispatchEvent(new DragEvent('dragover', options))
      lane.dispatchEvent(new DragEvent('drop', options))
    })
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 2,
      undefined,
      { timeout: 10000 },
    )
    await page
      .locator('[data-video-clip]', { hasText: 'bridge-main.mp4' })
      .click()
    await page.waitForSelector('[data-video-speed]')
    await page.locator('[data-video-speed]').evaluate((el) => {
      const input = el
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(input, '2')
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await page.locator('[data-video-reverse]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-video-reverse]')?.getAttribute('aria-pressed') === 'true',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-speed-curve-toggle]').click()
    await page.waitForSelector('[data-video-speed-curve-row]')
    assert.equal(await page.locator('[data-video-speed-curve-row]').count(), 2)
    assert.equal(await page.locator('[data-video-speed]').isDisabled(), true)
    await page.waitForSelector('[data-video-speed-curve-editor]')
    assert.equal(await page.locator('[data-video-speed-curve-point]').count(), 2)
    const speedPoint = page.locator('[data-video-speed-curve-point]').first()
    const speedBox = await speedPoint.boundingBox()
    assert.ok(speedBox, 'speed curve point visible')
    const beforeSpeedTime = await page.locator('[data-video-keyframe-field="speed-time"]').first().inputValue()
    await page.mouse.move(speedBox.x + speedBox.width / 2, speedBox.y + speedBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(
      speedBox.x + speedBox.width / 2 + 24,
      speedBox.y + speedBox.height / 2,
      { steps: 4 },
    )
    await page.mouse.up()
    await page.waitForFunction(
      (before) => {
        const input = document.querySelector('[data-video-keyframe-field="speed-time"]')
        return Boolean(input) && input.value !== before
      },
      beforeSpeedTime,
      { timeout: 5000 },
    )
    await page.locator('[data-video-preserve-pitch]').check()
    await page.waitForFunction(
      () => document.querySelector('[data-video-preserve-pitch]')?.checked === true,
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-extract-audio]').click()
    await page.waitForFunction(
      () => (document.querySelector('[data-video-extract-message]')?.textContent ?? '').includes('已提取'),
      undefined,
      { timeout: 30000 },
    )
    await page.waitForSelector('[data-video-loudness]')
    const loudnessText = await page.locator('[data-video-loudness]').innerText()
    assert.match(loudnessText, /RMS/)
    assert.match(loudnessText, /LUFS/)
    assert.match(loudnessText, /非认证/)

    await page.locator('[data-video-ducking-enabled]').check()
    await page.waitForSelector('[data-video-ducking-apply]')
    await page.waitForFunction(
      () => !document.querySelector('[data-video-ducking-apply]')?.hasAttribute('disabled'),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-ducking-apply]').click()
    await page.waitForFunction(
      () => /已写入 .* 个音量自动化点/.test(document.querySelector('[data-video-ducking-message]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )

    const ruler = page.locator('[data-video-ruler]')
    await ruler.click({ position: { x: 50, y: 10 } })
    await page.locator('[data-video-beat-add]').click()
    await page.waitForSelector('[data-video-beat-item]')
    await page.waitForSelector('[data-video-beat-marker-line]')
    await page.waitForFunction(
      () => !document.querySelector('[data-video-beat-detect]')?.hasAttribute('disabled'),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-beat-detect]').click()
    await page.waitForFunction(
      () => (document.querySelector('[data-video-beat-message]')?.textContent ?? '').length > 0,
      undefined,
      { timeout: 5000 },
    )
    const detectMessage = await page.locator('[data-video-beat-message]').innerText()
    assert.match(detectMessage, /已检测|未检测|不在当前|已存在/)

    const projDir = join(env.base, 'r2b-audio-bridge')
    await mondo.setOpenDialogPath(projDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    await waitFor(
      () => existsSync(join(projDir, 'project.json')),
      30000,
      'R2-B audio bridge project saved',
    )
    const saved = JSON.parse(readFileSync(join(projDir, 'project.json'), 'utf8'))
    assert.equal(saved.version, 14)
    assert.ok(Array.isArray(saved.beatMarkers) && saved.beatMarkers.length >= 1)
    assert.ok(
      saved.beatMarkers.some((time) => Math.abs(time - 0.5) < 0.06),
      `manual beat marker near 0.5s: ${JSON.stringify(saved.beatMarkers)}`,
    )
    const flatVisual = saved.visualTracks.flatMap((track) => track.clips)
    const mainVisual = flatVisual.find((clip) => clip.name === 'bridge-main.mp4')
    assert.ok(mainVisual, 'main visual clip saved')
    assert.equal(mainVisual.speed, 2)
    assert.equal(mainVisual.reverse, true)
    assert.equal(mainVisual.speedCurve?.length, 2)
    assert.equal(mainVisual.preservePitch, true)
    assert.equal(mainVisual.audioDucking?.enabled, true)
    assert.ok(mainVisual.linkedAudioClipId, 'visual clip linked to extracted audio')
    const audioTrack = saved.tracks.find((track) => track.kind === 'audio')
    assert.ok(audioTrack, 'audio track saved')
    assert.equal(audioTrack.clips.length, 1)
    const mappedAudio = audioTrack.clips[0]
    assert.equal(mappedAudio.id, mainVisual.linkedAudioClipId)
    assert.ok(
      Math.abs(mappedAudio.playbackRate - 2) < 0.05,
      `mapped audio playbackRate=${mappedAudio.playbackRate}`,
    )
    assert.equal(mappedAudio.reverse, true)
    assert.equal(mappedAudio.preservePitch, true)
    assert.ok(mappedAudio.duration <= 0.51, `mapped audio duration=${mappedAudio.duration}`)
    assert.ok(
      mainVisual.speedCurve[0].timeSec > 0,
      `speed curve first point should be dragged: ${JSON.stringify(mainVisual.speedCurve)}`,
    )
    const volumeLane = audioTrack.automation?.find((lane) => lane.parameter === 'volume')
    assert.ok(volumeLane && volumeLane.points.length > 0, 'ducking volume automation saved')
    assert.ok(
      volumeLane.points.some((point) => point.value < 0.5),
      `ducking points=${JSON.stringify(volumeLane.points)}`,
    )

    await page.locator('[data-video-export]').click()
    await page.waitForSelector('[data-export-video-dialog]')
    await page.locator('[data-video-export-preset]').selectOption('small360')
    assert.equal(await page.locator('[data-video-export-resolution]').inputValue(), '360')
    assert.equal(await page.locator('[data-video-export-fps]').inputValue(), '30')
    assert.equal(await page.locator('[data-video-export-crf]').inputValue(), '28')
    const dialogText = await page.locator('[data-export-video-dialog]').innerText()
    assert.match(dialogText, /响度估算（非认证）/)
    await page.locator('[data-video-export-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-export-video-dialog]'),
      undefined,
      { timeout: 5000 },
    )

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-C1 字幕传统核心：文本轨/样式编辑/SRT与VTT导入导出/预览导出同源', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const imagePath = join(env.base, 'subtitle-bg.png')
    writeImageFixture(imagePath, { width: 640, height: 360, color: 'red' })
    const srtPath = join(env.base, 'sample-cues.srt')
    writeFileSync(
      srtPath,
      [
        '1',
        '00:00:00,000 --> 00:00:00,800',
        'Hello Subtitle',
        '',
        '2',
        '00:00:01,000 --> 00:00:01,800',
        'Second Line',
        '',
      ].join('\n'),
      'utf8',
    )
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
        videoImageDurationSec: 2,
      }),
    )
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(imagePath)
    await page.locator('[data-video-import-image]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page.locator('[data-video-media-card] [data-video-media-add]').click()
    await page.waitForSelector('[data-video-clip]')
    await page.waitForFunction(
      () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )

    // 导入 SRT：自动创建字幕轨 + 2 个文本片段
    await mondo.setOpenDialogPath(srtPath)
    await page.locator('[data-video-import-subtitle]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip][data-clip-kind="text"]').length === 2,
      undefined,
      { timeout: 10000 },
    )
    assert.equal(await page.locator('[data-track-kind="subtitle"]').count(), 1)
    await page.waitForFunction(
      () => /CPU Canvas2D/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 10000 },
    )
    await page.waitForFunction(
      () => /图层 2\/2/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 10000 },
    )

    const firstTextClip = page.locator('[data-video-clip][data-clip-kind="text"]').first()
    await firstTextClip.click()
    await page.waitForSelector('[data-text-content]')
    assert.equal(await page.locator('[data-text-content]').inputValue(), 'Hello Subtitle')
    await page.locator('[data-text-content]').fill('Hello Mondo')
    await page.waitForFunction(
      () => document.querySelector('[data-text-content]')?.value === 'Hello Mondo',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-text-style-preset]').selectOption('subtitle-yellow')
    await page.waitForFunction(
      () => document.querySelector('[data-text-style="color"]')?.value === '#ffe45c',
      undefined,
      { timeout: 5000 },
    )
    const fontSizeInput = page.locator('[data-text-style="fontSize"]')
    await fontSizeInput.fill('72')
    await fontSizeInput.press('Enter')
    await page.waitForTimeout(150)

    // 预览像素：红底 + 黄色字幕（Canvas2D 同源路径）
    await page.waitForTimeout(300)
    const previewFrame = await waitCanvasFrame(page, env, 'r2c-subtitle-preview.png', 320, 180)
    let previewYellow = 0
    for (let i = 0; i < previewFrame.buffer.length; i += 4) {
      const r = previewFrame.buffer[i]
      const g = previewFrame.buffer[i + 1]
      const b = previewFrame.buffer[i + 2]
      if (r > 180 && g > 150 && b < 170) previewYellow += 1
    }
    assert.ok(previewYellow > 5, `preview should contain yellow subtitle pixels: ${previewYellow}`)

    // 时间线添加手动文本片段并批量应用样式
    await page.locator('[data-video-add-text]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip][data-clip-kind="text"]').length === 3,
      undefined,
      { timeout: 5000 },
    )
    await page.waitForSelector('[data-text-content]')
    await page.locator('[data-text-content]').fill('Manual Note')
    await page.waitForFunction(
      () => document.querySelector('[data-text-content]')?.value === 'Manual Note',
      undefined,
      { timeout: 5000 },
    )
    await firstTextClip.click()
    await page.waitForFunction(
      () => document.querySelector('[data-text-content]')?.value === 'Hello Mondo',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-text-apply-all]').click()
    await page.waitForTimeout(150)
    await page.locator('[data-video-clip][data-clip-kind="text"]').nth(1).click()
    await page.waitForFunction(
      () => document.querySelector('[data-text-style="color"]')?.value === '#ffe45c',
      undefined,
      { timeout: 5000 },
    )

    // 保存工程：schema v14 + 字幕轨/文本片段样式
    const projDir = join(env.base, 'r2c-subtitle-project')
    await mondo.setOpenDialogPath(projDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    await waitFor(
      () => existsSync(join(projDir, 'project.json')),
      30000,
      'R2-C subtitle project saved',
    )
    const saved = JSON.parse(readFileSync(join(projDir, 'project.json'), 'utf8'))
    assert.equal(saved.version, 14)
    const subtitleTrack = saved.visualTracks.find((track) => track.kind === 'subtitle')
    assert.ok(subtitleTrack, 'subtitle track saved')
    assert.equal(subtitleTrack.clips.length, 3)
    assert.equal(subtitleTrack.clips[0].text.content, 'Hello Mondo')
    assert.equal(subtitleTrack.clips[0].text.style.color, '#ffe45c')
    assert.equal(subtitleTrack.clips[0].text.style.fontSize, 72)
    assert.equal(subtitleTrack.clips[2].text.content, 'Manual Note')
    assert.equal(subtitleTrack.clips[2].text.style.color, '#ffe45c')

    // 导出 SRT/VTT
    await page.locator('[data-video-clip][data-clip-kind="text"]').first().click()
    const srtOut = join(env.base, 'exported-cues.srt')
    await mondo.setSaveDialogPath(srtOut)
    await page.locator('[data-text-export-srt]').click()
    await waitFor(() => existsSync(srtOut), 10000, 'SRT exported')
    await waitFor(
      () => {
        try {
          return readFileSync(srtOut, 'utf8').includes('Hello Mondo')
        } catch {
          return false
        }
      },
      10000,
      'SRT content ready',
    )
    const srtText = readFileSync(srtOut, 'utf8')
    assert.match(srtText, /00:00:00,000 --> 00:00:00,800/)
    assert.match(srtText, /Hello Mondo/)
    assert.match(srtText, /Manual Note/)
    const vttOut = join(env.base, 'exported-cues.vtt')
    await mondo.setSaveDialogPath(vttOut)
    await page.locator('[data-text-export-vtt]').click()
    await waitFor(() => existsSync(vttOut), 10000, 'VTT exported')
    await waitFor(
      () => {
        try {
          return readFileSync(vttOut, 'utf8').includes('Hello Mondo')
        } catch {
          return false
        }
      },
      10000,
      'VTT content ready',
    )
    const vttText = readFileSync(vttOut, 'utf8')
    assert.ok(vttText.startsWith('WEBVTT\n\n'), 'VTT header')
    assert.match(vttText, /00:00:00\.000 --> 00:00:00\.800/)
    assert.match(vttText, /Manual Note/)

    // 导出 MP4：预览与离线导出同源文字像素
    await page.locator('[data-video-export]').click()
    await page.waitForSelector('[data-export-video-dialog]')
    await page.locator('[data-video-export-resolution]').selectOption('360')
    await page.locator('[data-video-export-crf]').fill('30')
    await page.waitForFunction(
      () => /144 帧/.test(document.querySelector('[data-video-export-summary]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    const mp4Out = join(env.base, 'r2c-subtitle-export.mp4')
    await mondo.setSaveDialogPath(mp4Out)
    await page.locator('[data-video-export-run]').click({ noWaitAfter: true })
    await page.waitForFunction(
      () => !document.querySelector('[data-export-video-dialog]'),
      undefined,
      { timeout: 90000 },
    )
    assert.equal(existsSync(mp4Out), true)
    const probe = probeMediaFile(mp4Out)
    const videoStream = probe.streams.find((stream) => stream.codec_type === 'video')
    assert.ok(videoStream)
    assert.equal(videoStream.codec_name, 'h264')
    assert.equal(Number(videoStream.nb_frames), 144)
    assert.equal(videoStream.width, 640)
    assert.equal(videoStream.height, 360)
    const exportedFrame = extractFrameRgba(mp4Out, 0.2, { width: 320, height: 180 })
    let exportYellow = 0
    for (let i = 0; i < exportedFrame.buffer.length; i += 4) {
      const r = exportedFrame.buffer[i]
      const g = exportedFrame.buffer[i + 1]
      const b = exportedFrame.buffer[i + 2]
      if (r > 170 && g > 140 && b < 180) exportYellow += 1
    }
    assert.ok(exportYellow > 5, `exported frame should contain yellow subtitle pixels: ${exportYellow}`)

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-D1 完整调色：调整层/HSL/曲线/3D LUT导入应用与预览导出一致', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const imagePath = join(env.base, 'grading-red.png')
    writeImageFixture(imagePath, { width: 640, height: 360, color: 'red' })
    const lutPath = join(env.base, 'invert.cube')
    writeFileSync(
      lutPath,
      [
        'TITLE "Invert Test"',
        'LUT_3D_SIZE 2',
        '1 1 1',
        '0 1 1',
        '1 0 1',
        '0 0 1',
        '1 1 0',
        '0 1 0',
        '1 0 0',
        '0 0 0',
      ].join('\n'),
      'utf8',
    )
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
        videoImageDurationSec: 2,
      }),
    )
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(imagePath)
    await page.locator('[data-video-import-image]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page.locator('[data-video-media-card] [data-video-media-add]').click()
    await page.waitForSelector('[data-video-clip]')
    await page.waitForFunction(
      () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )
    await page.waitForTimeout(250)
    const baseline = await waitCanvasFrame(page, env, 'r2d-baseline.png', 160, 90)
    const basePixel = baseline.pixel(80, 45)
    assert.ok(basePixel[0] > 170 && basePixel[1] < 90 && basePixel[2] < 90, `baseline red=${basePixel}`)

    // 新增调整层（新建最上层轨道，覆盖下方画面）
    await page.locator('[data-video-add-adjustment]').click()
    await page.waitForSelector('[data-video-clip][data-clip-kind="adjustment"]')
    await page.waitForSelector('[data-color-grading-panel]')
    await page.waitForFunction(
      () => /图层 2\/2/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 10000 },
    )
    // 调整层默认时长 5s，图片 2s：取 0.5s 处仍在图片/调整层共同覆盖范围
    await page.waitForTimeout(300)

    // HSL 去饱和 → 红图变灰
    const sat = page.locator('[data-grading-hsl="saturation"]')
    await setRangeValue(sat, -1)
    await page.waitForTimeout(350)
    const grayFrame = await waitCanvasFrame(page, env, 'r2d-gray.png', 160, 90)
    const grayPixel = grayFrame.pixel(80, 45)
    assert.ok(
      Math.abs(grayPixel[0] - grayPixel[1]) < 30 &&
        Math.abs(grayPixel[1] - grayPixel[2]) < 30 &&
        grayPixel[0] < 200,
      `desaturated pixel=${grayPixel}`,
    )

    // 重置后导入 .cube 反转 LUT
    await page.locator('[data-grading-reset]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-grading-hsl="saturation"]')?.value === '0',
      undefined,
      { timeout: 5000 },
    )
    await page.waitForTimeout(250)
    await mondo.setOpenDialogPath(lutPath)
    await page.locator('[data-grading-import-lut]').click()
    await page.waitForFunction(
      () => (document.querySelector('[data-grading-lut]')?.value ?? '') !== '',
      undefined,
      { timeout: 10000 },
    )
    assert.match(await page.locator('[data-grading-message]').innerText(), /Invert Test/)
    await page.waitForTimeout(350)
    const cyanFrame = await waitCanvasFrame(page, env, 'r2d-cyan.png', 160, 90)
    const cyanPixel = cyanFrame.pixel(80, 45)
    assert.ok(
      cyanPixel[0] < 150 && cyanPixel[1] > 170 && cyanPixel[2] > 170,
      `inverted LUT pixel=${cyanPixel}`,
    )

    // 调色工作区 / 示波器 / 视频效果预设导出导入
    await page.locator('[data-video-open-grading]').click()
    await page.waitForSelector('[data-grading-workspace]')
    await page.waitForSelector('[data-grading-scope]')
    await page.waitForSelector('[data-grading-scope-rgb-parade]')
    await page.waitForSelector('[data-grading-scope-vectorscope]')
    await page.waitForFunction(
      () => /平均亮度|不可采样/.test(document.querySelector('[data-grading-scope-avg]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    const workspacePresetPath = join(env.base, 'r2d-effect-preset.json')
    await mondo.setSaveDialogPath(workspacePresetPath)
    await page.locator('[data-grading-workspace] [data-grading-export-preset]').click()
    await waitFor(() => existsSync(workspacePresetPath), 10000, 'video effect preset exported')
    await waitFor(
      () => {
        try {
          return JSON.parse(readFileSync(workspacePresetPath, 'utf8')).kind === 'mondo.video-effect-presets'
        } catch {
          return false
        }
      },
      10000,
      'video effect preset JSON ready',
    )
    const workspacePreset = JSON.parse(readFileSync(workspacePresetPath, 'utf8'))
    assert.equal(workspacePreset.kind, 'mondo.video-effect-presets')
    assert.ok(workspacePreset.presets[0].colorGrading?.lutId)
    await page.locator('[data-grading-workspace] [data-grading-reset]').click()
    await page.waitForFunction(
      () => (document.querySelector('[data-grading-workspace] [data-grading-lut]')?.value ?? '') === '',
      undefined,
      { timeout: 5000 },
    )
    await mondo.setOpenDialogPath(workspacePresetPath)
    await page.locator('[data-grading-workspace] [data-grading-import-preset]').click()
    await page.waitForFunction(
      () => (document.querySelector('[data-grading-workspace] [data-grading-lut]')?.value ?? '') !== '',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-grading-workspace-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-grading-workspace]'),
      undefined,
      { timeout: 5000 },
    )
    await page.waitForTimeout(350)

    // 保存工程：LUT 库与调整层调色持久化
    const projDir = join(env.base, 'r2d-grading-project')
    await mondo.setOpenDialogPath(projDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    await waitFor(() => existsSync(join(projDir, 'project.json')), 30000, 'R2-D1 project saved')
    const saved = JSON.parse(readFileSync(join(projDir, 'project.json'), 'utf8'))
    assert.equal(saved.version, 14)
    assert.equal(saved.colorLuts?.length, 1)
    assert.equal(saved.colorLuts[0].size, 2)
    const adjustmentTrack = saved.visualTracks.find((track) =>
      track.clips?.some((clip) => clip.kind === 'adjustment'),
    )
    assert.ok(adjustmentTrack, 'adjustment track saved')
    const adjustment = adjustmentTrack.clips.find((clip) => clip.kind === 'adjustment')
    assert.ok(adjustment.colorGrading?.lutId, 'adjustment LUT id saved')

    // 导出 360p/30fps 2s MP4，确认与预览同源（中心像素为反转后的青色）
    await page.locator('[data-video-export]').click()
    await page.waitForSelector('[data-export-video-dialog]')
    await page.locator('[data-video-export-resolution]').selectOption('360')
    await page.locator('[data-video-export-crf]').fill('30')
    await page.waitForFunction(
      () => /150 帧/.test(document.querySelector('[data-video-export-summary]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    const mp4Out = join(env.base, 'r2d-grading.mp4')
    await mondo.setSaveDialogPath(mp4Out)
    await page.locator('[data-video-export-run]').click({ noWaitAfter: true })
    await page.waitForFunction(
      () => !document.querySelector('[data-export-video-dialog]'),
      undefined,
      { timeout: 90000 },
    )
    assert.equal(existsSync(mp4Out), true)
    const probe = probeMediaFile(mp4Out)
    const videoStream = probe.streams.find((stream) => stream.codec_type === 'video')
    assert.equal(Number(videoStream?.nb_frames), 150)
    const exported = extractFrameRgba(mp4Out, 0.5, { width: 160, height: 90 })
    const exportedPixel = exported.pixel(80, 45)
    assert.ok(
      exportedPixel[0] < 160 && exportedPixel[1] > 150 && exportedPixel[2] > 150,
      `exported grading pixel=${exportedPixel}`,
    )
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-D2/D3 转场预设与视频源入点滑移（滑移 clip）', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const videoPath = join(env.base, 'slip.mp4')
    writeSolidVideoFixture(videoPath, {
      width: 640,
      height: 360,
      fps: 30,
      seconds: 3,
      color: 'green',
    })
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
      }),
    )
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(videoPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page.locator('[data-video-media-card] [data-video-media-add]').click()
    await page.waitForSelector('[data-video-clip]')
    await page.waitForFunction(
      () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )
    // 拖右裁剪手柄缩短片段，腾出源媒体余量
    const trimHandle = page.locator('[data-video-trim="end"]').first()
    const handleBox = await trimHandle.boundingBox()
    assert.ok(handleBox, 'trim end handle visible')
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2)
    await page.mouse.down()
    await page.mouse.move(handleBox.x + handleBox.width / 2 - 90, handleBox.y + handleBox.height / 2, { steps: 4 })
    await page.mouse.up()
    await page.waitForTimeout(150)
    // 选择转场预设：放大进入，检查类型/位置/时长
    await page.locator('[data-video-transition-preset]').selectOption('zoom-in')
    await page.waitForFunction(
      () => document.querySelector('[data-video-transition-type]')?.value === 'zoom',
      undefined,
      { timeout: 5000 },
    )
    assert.equal(await page.locator('[data-video-transition-placement]').inputValue(), 'in')
    assert.equal(await page.locator('[data-video-transition-duration]').inputValue(), '0.5')
    // 滑移源入点（不移动时间线起点）
    const sourceIn = page.locator('[data-video-field="source-in"]')
    assert.ok(await sourceIn.count(), 'source-in field exists')
    await sourceIn.fill('0.4')
    await sourceIn.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('[data-video-field="source-in"]')?.value === '0.4',
      undefined,
      { timeout: 5000 },
    )
    const projDir = join(env.base, 'r2d-slip-project')
    await mondo.setOpenDialogPath(projDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    await waitFor(() => existsSync(join(projDir, 'project.json')), 30000, 'slip project saved')
    const saved = JSON.parse(readFileSync(join(projDir, 'project.json'), 'utf8'))
    const clip = saved.visualTracks[0].clips[0]
    assert.equal(clip.transition?.type, 'zoom')
    assert.equal(clip.transition?.placement, 'in')
    assert.ok(Math.abs(clip.sourceIn - 0.4) < 0.03, `sourceIn=${clip.sourceIn}`)
    assert.ok(Math.abs(clip.startTime - 0) < 0.001, 'timeline start unchanged')
    // undo 两次：先撤滑移再撤转场
    await paletteRun(page, 'edit:undo')
    await page.waitForFunction(
      () => document.querySelector('[data-video-field="source-in"]')?.value === '0',
      undefined,
      { timeout: 5000 },
    )
    await paletteRun(page, 'edit:undo')
    await page.waitForFunction(
      () => (document.querySelector('[data-video-transition-type]')?.value ?? '') === '',
      undefined,
      { timeout: 5000 },
    )
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-D 高级传统：多机位基础手动切换与多蒙版组合/钢笔路径', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const videoA = join(env.base, 'cam-a.mp4')
    const videoB = join(env.base, 'cam-b.mp4')
    writeSolidVideoFixture(videoA, { width: 640, height: 360, fps: 30, seconds: 1, color: 'red' })
    writeSolidVideoFixture(videoB, { width: 640, height: 360, fps: 30, seconds: 1, color: 'green' })
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
      }),
    )
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(videoA)
    await page.locator('[data-video-import-video]').click()
    await page.waitForSelector('[data-video-media-card]')
    await mondo.setOpenDialogPath(videoB)
    await page.locator('[data-video-import-video]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-media-card]').length === 2,
      undefined,
      { timeout: 15000 },
    )
    const cards = page.locator('[data-video-media-card]')
    await cards.nth(0).locator('[data-video-media-add]').click()
    await page.waitForSelector('[data-video-clip]')
    await cards.nth(1).locator('[data-video-media-add]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip][data-clip-kind="video"]').length === 2,
      undefined,
      { timeout: 10000 },
    )

    // 多机位手动切换：0s 机位1 → 0.5s 切机位2 → 生成新视频轨并可撤销
    await page.locator('[data-video-open-multicam]').click()
    await page.waitForSelector('[data-multicam-workspace]')
    await page.locator('[data-multicam-cut-time]').fill('0.5')
    await page.locator('[data-multicam-angle="1"]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-multicam-segment]').length === 2,
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-multicam-apply]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-multicam-workspace]'),
      undefined,
      { timeout: 10000 },
    )
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip][data-clip-kind="video"]').length === 4,
      undefined,
      { timeout: 10000 },
    )
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('[data-video-track-row]')].some((row) =>
          /多机位切换/.test(row.textContent ?? ''),
        ),
      undefined,
      { timeout: 5000 },
    )
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await paletteRun(page, 'edit:undo')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip][data-clip-kind="video"]').length === 2,
      undefined,
      { timeout: 10000 },
    )

    // 多蒙版组合 + 钢笔路径点/关键帧 UI
    await page.locator('[data-video-clip][data-clip-kind="video"]').first().click()
    await page.waitForSelector('[data-video-mask-shape]')
    await page.locator('[data-video-mask-shape]').selectOption('pen')
    await page.waitForSelector('[data-video-mask-points]')
    await page.locator('[data-video-mask-path-keyframe]').click()
    await page.waitForFunction(
      () => /记录路径关键帧（1）/.test(document.querySelector('[data-video-mask-path-keyframe]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-mask-add]').click()
    await page.waitForSelector('[data-video-mask-extra]')
    await page.locator('[data-video-mask-extra-combine="0"]').selectOption('subtract')
    assert.equal(await page.locator('[data-video-mask-extra]').count(), 1)
    assert.equal(await page.locator('[data-video-mask-extra-combine="0"]').inputValue(), 'subtract')
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-D 复合片段/预合成：打包/内部编辑/嵌套持久化/预览导出同源', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const imagePath = join(env.base, 'compound-red.png')
    writeImageFixture(imagePath, { width: 640, height: 360, color: 'red' })
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
        videoImageDurationSec: 2,
      }),
    )
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(imagePath)
    await page.locator('[data-video-import-image]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page.locator('[data-video-media-card] [data-video-media-add]').click()
    await page.waitForSelector('[data-video-clip][data-clip-kind="image"]')
    await page.waitForFunction(
      () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )
    await page.waitForTimeout(300)
    const before = await waitCanvasFrame(page, env, 'compound-before.png', 160, 90)
    assert.ok(before.pixel(80, 45)[0] > 170, `image baseline pixel=${before.pixel(80, 45)}`)

    // 选中图片片段并打包为复合片段
    await page.locator('[data-video-clip][data-clip-kind="image"]').first().click()
    await page.locator('[data-video-create-compound]').click()
    await page.waitForSelector('[data-video-clip][data-clip-kind="compound"]')
    assert.equal(await page.locator('[data-video-clip][data-clip-kind="image"]').count(), 0)
    await page.waitForTimeout(350)
    const nestedFrame = await waitCanvasFrame(page, env, 'compound-nested.png', 160, 90)
    const nestedPixel = nestedFrame.pixel(80, 45)
    assert.ok(
      nestedPixel[0] > 170 && nestedPixel[1] < 90 && nestedPixel[2] < 90,
      `compound render pixel=${nestedPixel}`,
    )

    // 内部编辑：不透明度 50%
    await page.waitForSelector('[data-video-open-precomp]')
    await page.locator('[data-video-open-precomp]').click()
    await page.waitForSelector('[data-precomp-editor]')
    await page.locator('[data-precomp-clip]').first().click()
    await page.waitForSelector('[data-precomp-opacity]')
    await setRangeValue(page.locator('[data-precomp-opacity]'), 0.5)
    await page.waitForTimeout(350)
    await page.locator('[data-precomp-editor-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-precomp-editor]'),
      undefined,
      { timeout: 5000 },
    )
    await page.waitForTimeout(400)
    const dimmedFrame = await waitCanvasFrame(page, env, 'compound-dimmed.png', 160, 90)
    const dimmedPixel = dimmedFrame.pixel(80, 45)
    assert.ok(
      dimmedPixel[0] < nestedPixel[0] - 40 && dimmedPixel[0] > 50 && dimmedPixel[1] < 90,
      `compound opacity edit pixel=${dimmedPixel} baseline=${nestedPixel}`,
    )

    // 保存工程：precomps 嵌套持久化
    const projDir = join(env.base, 'r2d-compound-project')
    await mondo.setOpenDialogPath(projDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    await waitFor(() => existsSync(join(projDir, 'project.json')), 30000, 'compound project saved')
    const saved = JSON.parse(readFileSync(join(projDir, 'project.json'), 'utf8'))
    assert.equal(saved.version, 14)
    assert.equal(saved.precomps?.length, 1)
    const savedCompound = saved.visualTracks
      .flatMap((track) => track.clips ?? [])
      .find((clip) => clip.kind === 'compound')
    assert.ok(savedCompound?.precompId, 'compound clip saved with precompId')
    const savedInner = saved.precomps[0].visualTracks
      .flatMap((track) => track.clips ?? [])
      .find((clip) => clip.kind === 'image')
    assert.ok(savedInner, 'nested image saved')
    assert.ok(Math.abs((savedInner.transform?.opacity ?? 1) - 0.5) < 0.01)

    // 导出 360p/30fps 2s MP4（60 帧），验证嵌套内部编辑后的像素与预览一致
    await page.locator('[data-video-export]').click()
    await page.waitForSelector('[data-export-video-dialog]')
    await page.locator('[data-video-export-resolution]').selectOption('360')
    await page.locator('[data-video-export-crf]').fill('30')
    const mp4Out = join(env.base, 'r2d-compound.mp4')
    await mondo.setSaveDialogPath(mp4Out)
    await page.locator('[data-video-export-run]').click({ noWaitAfter: true })
    await page.waitForFunction(
      () => !document.querySelector('[data-export-video-dialog]'),
      undefined,
      { timeout: 90000 },
    )
    assert.equal(existsSync(mp4Out), true)
    const probe = probeMediaFile(mp4Out)
    const videoStream = probe.streams.find((stream) => stream.codec_type === 'video')
    assert.equal(Number(videoStream?.nb_frames), 60)
    const exported = extractFrameRgba(mp4Out, 0.5, { width: 160, height: 90 })
    const exportedPixel = exported.pixel(80, 45)
    assert.ok(
      exportedPixel[0] > 50 &&
        exportedPixel[0] < 200 &&
        exportedPixel[1] < 95 &&
        exportedPixel[2] < 95,
      `exported compound pixel=${exportedPixel}`,
    )
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-D 批量导出：多预设本地队列输出到目录', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const imagePath = join(env.base, 'batch-red.png')
    writeImageFixture(imagePath, { width: 640, height: 360, color: 'red' })
    const outDir = join(env.base, 'batch-out')
    await import('node:fs').then((fs) => fs.mkdirSync(outDir, { recursive: true }))
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
        videoImageDurationSec: 1,
      }),
    )
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(imagePath)
    await page.locator('[data-video-import-image]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page.locator('[data-video-media-card] [data-video-media-add]').click()
    await page.waitForSelector('[data-video-clip][data-clip-kind="image"]')

    await page.locator('[data-video-open-batch-export]').click()
    await page.waitForSelector('[data-batch-export-dialog]')
    await page.locator('[data-batch-export-preset="fast720"]').check()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-batch-export-item]').length === 2,
      undefined,
      { timeout: 5000 },
    )
    await mondo.setOpenDialogPath(outDir)
    await page.locator('[data-batch-export-run]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-batch-export-result]').length === 2,
      undefined,
      { timeout: 90000 },
    )
    const files = readdirSync(outDir).filter((name) => name.endsWith('.mp4')).sort()
    assert.equal(files.length, 2)
    assert.ok(files.some((name) => name.includes('small360')))
    assert.ok(files.some((name) => name.includes('fast720')))
    const small = probeMediaFile(join(outDir, files.find((name) => name.includes('small360'))))
    const fast = probeMediaFile(join(outDir, files.find((name) => name.includes('fast720'))))
    const smallVideo = small.streams.find((stream) => stream.codec_type === 'video')
    const fastVideo = fast.streams.find((stream) => stream.codec_type === 'video')
    assert.equal(Number(smallVideo?.width), 640)
    assert.equal(Number(smallVideo?.height), 360)
    assert.equal(Number(smallVideo?.nb_frames), 30)
    assert.equal(Number(fastVideo?.width), 1280)
    assert.equal(Number(fastVideo?.height), 720)
    assert.equal(Number(fastVideo?.nb_frames), 30)
    await page.locator('[data-batch-export-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-batch-export-dialog]'),
      undefined,
      { timeout: 5000 },
    )
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-D 多序列/本地搜索/本地模板包：切换/保存/搜索定位/模板往返', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const imagePath = join(env.base, 'seq-bg.png')
    const srtPath = join(env.base, 'seq.srt')
    writeImageFixture(imagePath, { width: 640, height: 360, color: 'red' })
    writeFileSync(
      srtPath,
      ['1', '00:00:00,000 --> 00:00:01,000', 'Hello World from Mondo', ''].join('\n'),
      'utf8',
    )
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
        videoImageDurationSec: 3,
      }),
    )
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(imagePath)
    await page.locator('[data-video-import-image]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page.locator('[data-video-media-card] [data-video-media-add]').click()
    await page.waitForSelector('[data-video-clip][data-clip-kind="image"]')
    await mondo.setOpenDialogPath(srtPath)
    await page.locator('[data-video-import-subtitle]').click()
    await page.waitForSelector('[data-video-clip][data-clip-kind="text"]')

    // 本地字幕搜索 + 定位
    await page.locator('[data-video-open-search]').click()
    await page.waitForSelector('[data-subtitle-search-dialog]')
    await page.locator('[data-subtitle-search-input]').fill('hello')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-subtitle-search-result]').length === 1,
      undefined,
      { timeout: 5000 },
    )
    assert.match(await page.locator('[data-subtitle-search-summary]').innerText(), /找到 1 处匹配/)
    await page.locator('[data-subtitle-search-from]').fill('1')
    await page.waitForFunction(
      () => /找到 0 处匹配/.test(document.querySelector('[data-subtitle-search-summary]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-subtitle-search-from]').fill('')
    await page.waitForFunction(
      () => /找到 1 处匹配/.test(document.querySelector('[data-subtitle-search-summary]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-subtitle-search-locate]').click()
    await page.waitForFunction(
      () => /已定位到/.test(document.querySelector('[data-subtitle-search-message]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-subtitle-search-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-subtitle-search-dialog]'),
      undefined,
      { timeout: 5000 },
    )

    // 本地字体库：登记系统字体文件 → FontFace 加载 → 应用到当前字幕 → 移除
    const fontPath = 'C:\\Windows\\Fonts\\arial.ttf'
    if (existsSync(fontPath)) {
      await page.waitForSelector('[data-text-open-font-library]')
      await page.locator('[data-text-open-font-library]').click()
      await page.waitForSelector('[data-font-library-dialog]')
      await mondo.setOpenDialogPath(fontPath)
      await page.locator('[data-local-font-add]').click()
      await page.waitForFunction(
        () => document.querySelectorAll('[data-local-font-item]').length === 1,
        undefined,
        { timeout: 15000 },
      )
      const fontFamily = await page.locator('[data-local-font-family]').first().innerText()
      assert.match(fontFamily, /Arial/i)
      await page.locator('[data-local-font-apply]').first().click()
      await page.waitForFunction(
        (family) =>
          (document.querySelector('[data-text-style="fontFamily"]')?.value ?? '').includes(family),
        fontFamily,
        { timeout: 5000 },
      )
      await page.locator('[data-local-font-remove]').first().click()
      await page.waitForFunction(
        () => document.querySelectorAll('[data-local-font-item]').length === 0,
        undefined,
        { timeout: 5000 },
      )
      await page.locator('[data-font-library-close]').click()
      await page.waitForFunction(
        () => !document.querySelector('[data-font-library-dialog]'),
        undefined,
        { timeout: 5000 },
      )
    }

    // 本地模板包：字幕样式捕获/改变/应用 + 效果捕获/应用 + 导出/导入
    await page.locator('[data-video-clip][data-clip-kind="text"]').first().click()
    await page.waitForSelector('[data-text-style="fontSize"]')
    await page.locator('[data-video-open-templates]').click()
    await page.waitForSelector('[data-template-library-dialog]')
    await page.locator('[data-template-capture-subtitle]').click()
    await page.waitForSelector('[data-template-subtitle-item]')
    await page.locator('[data-template-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-template-library-dialog]'),
      undefined,
      { timeout: 5000 },
    )
    const fontField = page.locator('[data-text-style="fontSize"]')
    await fontField.fill('90')
    await fontField.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('[data-text-style="fontSize"]')?.value === '90',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-open-templates]').click()
    await page.waitForSelector('[data-template-subtitle-item]')
    await page.locator('[data-template-apply-subtitle]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-text-style="fontSize"]')?.value === '48',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-template-close]').click()

    await page.locator('[data-video-clip][data-clip-kind="image"]').first().click()
    await page.waitForSelector('[data-video-transition-preset]')
    await page.locator('[data-video-transition-preset]').selectOption('zoom-in')
    await page.waitForFunction(
      () => document.querySelector('[data-video-transition-type]')?.value === 'zoom',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-open-templates]').click()
    await page.waitForSelector('[data-template-library-dialog]')
    await page.locator('[data-template-capture-effect]').click()
    await page.waitForSelector('[data-template-effect-item]')
    const packPath = join(env.base, 'local-template-pack.json')
    await mondo.setSaveDialogPath(packPath)
    await page.locator('[data-template-export]').click()
    await waitFor(() => existsSync(packPath), 10000, 'local template pack exported')
    await waitFor(
      () => {
        try {
          return JSON.parse(readFileSync(packPath, 'utf8')).kind === 'mondo.local-template-pack'
        } catch {
          return false
        }
      },
      10000,
      'local template pack JSON ready',
    )
    const pack = JSON.parse(readFileSync(packPath, 'utf8'))
    assert.equal(pack.kind, 'mondo.local-template-pack')
    assert.equal(pack.subtitleTemplates.length, 1)
    assert.equal(pack.effectPresets.length, 1)
    assert.equal(pack.effectPresets[0].transition.type, 'zoom')
    await page.locator('[data-template-remove-end]').count()
    await page.locator('[data-template-remove-subtitle]').click()
    await page.locator('[data-template-remove-effect]').click()
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-template-subtitle-item]').length === 0 &&
        document.querySelectorAll('[data-template-effect-item]').length === 0,
      undefined,
      { timeout: 5000 },
    )
    await mondo.setOpenDialogPath(packPath)
    await page.locator('[data-template-import]').click()
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-template-subtitle-item]').length === 1 &&
        document.querySelectorAll('[data-template-effect-item]').length === 1,
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-template-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-template-library-dialog]'),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-transition-type]').selectOption('')
    await page.waitForFunction(
      () => (document.querySelector('[data-video-transition-type]')?.value ?? '') === '',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-video-open-templates]').click()
    await page.waitForSelector('[data-template-effect-item]')
    await page.locator('[data-template-apply-effect]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-video-transition-type]')?.value === 'zoom',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-template-close]').click()

    // 多序列：新建空白并切换，再切回主序列恢复片段，保存持久化
    await page.locator('[data-video-open-sequences]').click()
    await page.waitForSelector('[data-sequence-dialog]')
    assert.equal(await page.locator('[data-sequence-row]').count(), 1)
    await page.locator('[data-sequence-new-name]').fill('空序列')
    await page.locator('[data-sequence-create-blank]').click()
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-sequence-row]').length === 2 &&
        /空序列/.test(
          document.querySelector('[data-sequence-row][data-sequence-active="true"]')?.textContent ?? '',
        ),
      undefined,
      { timeout: 5000 },
    )
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 0,
      undefined,
      { timeout: 5000 },
    )
    const mainRow = page.locator('[data-sequence-row]', { hasText: '主序列' })
    await mainRow.locator('[data-sequence-switch]').click()
    await page.waitForFunction(
      () =>
        /主序列/.test(
          document.querySelector('[data-sequence-row][data-sequence-active="true"]')?.textContent ?? '',
        ),
      undefined,
      { timeout: 5000 },
    )
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip]').length === 2,
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-sequence-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-sequence-dialog]'),
      undefined,
      { timeout: 5000 },
    )

    const projDir = join(env.base, 'r2d-sequences-project')
    await mondo.setOpenDialogPath(projDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    await waitFor(() => existsSync(join(projDir, 'project.json')), 30000, 'sequences project saved')
    const saved = JSON.parse(readFileSync(join(projDir, 'project.json'), 'utf8'))
    assert.equal(saved.version, 14)
    assert.equal(saved.activeSequenceName, '主序列')
    assert.equal(saved.visualSequences?.length, 1)
    assert.equal(saved.visualSequences[0].name, '空序列')
    assert.ok(saved.visualTracks.flatMap((track) => track.clips ?? []).length >= 2)

    // 工程诊断：当前主序列 Canvas2D 同源原因、片段统计与缓存统计
    await page.locator('[data-video-open-diagnostics]').click()
    await page.waitForSelector('[data-project-diagnostics]')
    await page.waitForFunction(
      () => /媒体缓存：/.test(document.querySelector('[data-diagnostics-cache]')?.textContent ?? ''),
      undefined,
      { timeout: 10000 },
    )
    assert.match(await page.locator('[data-diagnostics-sequence]').innerText(), /主序列/)
    assert.match(await page.locator('[data-diagnostics-counts]').innerText(), /2 视觉片段/)
    assert.match(await page.locator('[data-diagnostics-backend]').innerText(), /Canvas2D/)
    assert.match(
      await page.locator('[data-diagnostics-reasons]').innerText(),
      /文本|Canvas2D/,
    )
    await page.locator('[data-diagnostics-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-project-diagnostics]'),
      undefined,
      { timeout: 5000 },
    )
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-F/G 完整多序列：独立音频轨/片段切换与 Bounce/保存', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const toneA = join(env.base, 'seq-tone-440.wav')
    const toneB = join(env.base, 'seq-tone-880.wav')
    writeToneWav(toneA, { freq: 440, seconds: 1.5, sampleRate: 48000, amplitude: 0.3 })
    writeToneWav(toneB, { freq: 880, seconds: 1.5, sampleRate: 48000, amplitude: 0.3 })

    // 主序列导入 440Hz 音频
    await mondo.setOpenDialogPath(toneA)
    await paletteRun(page, 'importAudio')
    await page.waitForSelector('.clip-block:not(.midi-clip-block)', { timeout: 15000 })
    assert.equal(await page.locator('.clip-block:not(.midi-clip-block)').count(), 1)

    // 新建空白序列并切换：音频片段清空
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await page.locator('[data-video-open-sequences]').click()
    await page.waitForSelector('[data-sequence-dialog]')
    await page.locator('[data-sequence-new-name]').fill('空音频序列')
    await page.locator('[data-sequence-create-blank]').click()
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-sequence-row]').length === 2 &&
        /空音频序列/.test(
          document.querySelector('[data-sequence-row][data-sequence-active="true"]')?.textContent ??
            '',
        ) &&
        /音频 0 轨/.test(
          document.querySelector('[data-sequence-row][data-sequence-active="true"]')
            ?.textContent ?? '',
        ),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-sequence-close]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-sequence-dialog]'),
      undefined,
      { timeout: 5000 },
    )
    await paletteRun(page, 'view:switchArrange')
    await page.waitForSelector('.arrange-view')
    await page.waitForFunction(
      () => document.querySelectorAll('.clip-block:not(.midi-clip-block)').length === 0,
      undefined,
      { timeout: 5000 },
    )

    // 空白序列导入 880Hz 音频并 Bounce，断言主频 880
    await mondo.setOpenDialogPath(toneB)
    await paletteRun(page, 'importAudio')
    await page.waitForFunction(
      () => document.querySelectorAll('.clip-block:not(.midi-clip-block)').length === 1,
      undefined,
      { timeout: 15000 },
    )
    const bouncedB = join(env.base, 'sequence-b-bounce.wav')
    await mondo.setSaveDialogPath(bouncedB)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(bouncedB), 25000, 'sequence B bounce WAV')
    const wavB = analyzeWav(bouncedB)
    assert.ok(
      Math.abs(wavB.dominantFrequencyHz - 880) < 15,
      `sequence B frequency=${wavB.dominantFrequencyHz}`,
    )
    assert.ok(wavB.rms > 0.02)

    // 切回主序列：恢复 440Hz 音频并 Bounce
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await page.locator('[data-video-open-sequences]').click()
    await page.waitForSelector('[data-sequence-dialog]')
    await page
      .locator('[data-sequence-row]', { hasText: '主序列' })
      .locator('[data-sequence-switch]')
      .click()
    await page.waitForFunction(
      () =>
        /主序列/.test(
          document.querySelector('[data-sequence-row][data-sequence-active="true"]')?.textContent ??
            '',
        ) &&
        /音频 1 轨/.test(
          document.querySelector('[data-sequence-row][data-sequence-active="true"]')
            ?.textContent ?? '',
        ),
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-sequence-close]').click()
    await paletteRun(page, 'view:switchArrange')
    await page.waitForSelector('.arrange-view')
    await page.waitForFunction(
      () => document.querySelectorAll('.clip-block:not(.midi-clip-block)').length === 1,
      undefined,
      { timeout: 5000 },
    )
    const bouncedA = join(env.base, 'sequence-a-bounce.wav')
    await mondo.setSaveDialogPath(bouncedA)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+Shift+M')
    await waitFor(() => wavReady(bouncedA), 25000, 'sequence A bounce WAV')
    const wavA = analyzeWav(bouncedA)
    assert.ok(
      Math.abs(wavA.dominantFrequencyHz - 440) < 12,
      `sequence A frequency=${wavA.dominantFrequencyHz}`,
    )

    // 保存 v14：活动序列主轨为 440，后台序列 audioTracks 含 880 音频
    const projDir = join(env.base, 'r2g-audio-sequences-project')
    await mondo.setOpenDialogPath(projDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    await waitFor(() => existsSync(join(projDir, 'project.json')), 30000, 'audio sequences saved')
    const saved = JSON.parse(readFileSync(join(projDir, 'project.json'), 'utf8'))
    assert.equal(saved.version, 14)
    assert.ok(saved.tracks.some((track) => track.kind === 'audio' && track.clips.length === 1))
    const savedSeqB = saved.visualSequences.find((seq) => seq.name === '空音频序列')
    assert.ok(savedSeqB, 'background audio sequence saved')
    assert.equal(savedSeqB.audioTracks.length, 1)
    assert.equal(savedSeqB.audioTracks[0].clips.length, 1)
    assert.ok(savedSeqB.audioTracks[0].clips[0].mediaId, 'sequence clip mediaId saved')
    assert.ok(saved.media[savedSeqB.audioTracks[0].clips[0].mediaId], 'sequence media retained')
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-C1/C5 字幕增强：动画/双语/字体提示/无烧录sidecar/本地规则CutPlan波纹联动', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const imagePath = join(env.base, 'proofread-bg.png')
    writeImageFixture(imagePath, { width: 640, height: 360, color: 'red' })
    const srtPath = join(env.base, 'proofread.srt')
    writeFileSync(
      srtPath,
      [
        '1',
        '00:00:00,000 --> 00:00:00,800',
        'Hello',
        '',
        '2',
        '00:00:01,000 --> 00:00:01,800',
        'Hello',
        '',
        '3',
        '00:00:03,200 --> 00:00:04,000',
        '嗯，',
        '',
      ].join('\n'),
      'utf8',
    )
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
        videoImageDurationSec: 5,
      }),
    )
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(imagePath)
    await page.locator('[data-video-import-image]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page.locator('[data-video-media-card] [data-video-media-add]').click()
    await page.waitForSelector('[data-video-clip]')
    await mondo.setOpenDialogPath(srtPath)
    await page.locator('[data-video-import-subtitle]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip][data-clip-kind="text"]').length === 3,
      undefined,
      { timeout: 10000 },
    )

    // 字体缺失提示 + 动画预设 + 手动双语译文
    await page.locator('[data-video-clip][data-clip-kind="text"]').first().click()
    await page.waitForSelector('[data-text-content]')
    const fontField = page.locator('[data-text-style="fontFamily"]')
    await fontField.fill('NoSuchFontFamilyXYZ, sans-serif')
    await page.waitForFunction(
      () =>
        /NoSuchFontFamilyXYZ/.test(
          document.querySelector('[data-text-style="fontFamily"]')?.value ?? '',
        ),
      undefined,
      { timeout: 5000 },
    )
    assert.match(await page.locator('[data-text-font-warning]').innerText(), /NoSuchFontFamilyXYZ/)
    await page.locator('[data-text-translation]').fill('你好')
    await page.locator('[data-text-show-translation]').check()
    await page.waitForFunction(
      () => document.querySelector('[data-text-show-translation]')?.checked === true,
      undefined,
      { timeout: 5000 },
    )
    // 关键词高亮规则：绿色关键词在红底预览中可见
    await page.locator('[data-text-keywords]').fill('Hello')
    await setRangeValue(page.locator('[data-text-keyword-color]'), '#00ff00')
    await page.waitForFunction(
      () => document.querySelector('[data-text-keyword-color]')?.value === '#00ff00',
      undefined,
      { timeout: 5000 },
    )
    await page.waitForTimeout(350)
    const keywordFrame = await waitCanvasFrame(page, env, 'r2c-keyword-preview.png', 320, 180)
    let keywordGreen = 0
    for (let i = 0; i < keywordFrame.buffer.length; i += 4) {
      if (keywordFrame.buffer[i] < 130 && keywordFrame.buffer[i + 1] > 160 && keywordFrame.buffer[i + 2] < 140) {
        keywordGreen += 1
      }
    }
    assert.ok(keywordGreen > 5, `keyword highlight green pixels=${keywordGreen}`)
    // 动画预设（后续导出时不烧录，不影响 sidecar）
    await page.locator('[data-text-animation-preset]').selectOption('typewriter')
    await page.locator('[data-text-animation-duration]').fill('1')
    await page.locator('[data-text-animation-duration]').press('Enter')

    // 样式模板包导出 → 改字号 → 导入模板恢复样式/动画/关键词规则（单事务）
    const templatePath = join(env.base, 'r2c-style-template.json')
    await mondo.setSaveDialogPath(templatePath)
    await page.locator('[data-text-export-template]').click()
    await waitFor(() => existsSync(templatePath), 10000, 'style template exported')
    await waitFor(
      () => {
        try {
          return (
            JSON.parse(readFileSync(templatePath, 'utf8')).kind ===
            'mondo.subtitle-style-templates'
          )
        } catch {
          return false
        }
      },
      10000,
      'style template JSON ready',
    )
    const templateJson = JSON.parse(readFileSync(templatePath, 'utf8'))
    assert.equal(templateJson.kind, 'mondo.subtitle-style-templates')
    assert.equal(templateJson.templates[0].keywords, 'Hello')
    assert.equal(templateJson.templates[0].animation.preset, 'typewriter')
    const sizeField = page.locator('[data-text-style="fontSize"]')
    await sizeField.fill('90')
    await sizeField.press('Enter')
    await page.waitForFunction(
      () => document.querySelector('[data-text-style="fontSize"]')?.value === '90',
      undefined,
      { timeout: 5000 },
    )
    await mondo.setOpenDialogPath(templatePath)
    await page.locator('[data-text-import-template]').click()
    await page.waitForFunction(
      () => document.querySelector('[data-text-style="fontSize"]')?.value === '48',
      undefined,
      { timeout: 5000 },
    )

    // 无烧录导出 + SRT sidecar：画面无字幕像素，sidecar 包含双语文本
    await page.locator('[data-video-export]').click()
    await page.waitForSelector('[data-export-video-dialog]')
    await page.locator('[data-video-export-resolution]').selectOption('360')
    await page.locator('[data-video-export-crf]').fill('30')
    await page.locator('[data-video-export-burn-text]').uncheck()
    await page.locator('[data-video-export-sidecar]').selectOption('srt')
    await page.waitForFunction(
      () => /150 帧/.test(document.querySelector('[data-video-export-summary]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    const mp4Out = join(env.base, 'r2c-noburn.mp4')
    await mondo.setSaveDialogPath(mp4Out)
    await page.locator('[data-video-export-run]').click({ noWaitAfter: true })
    await page.waitForFunction(
      () => !document.querySelector('[data-export-video-dialog]'),
      undefined,
      { timeout: 90000 },
    )
    assert.equal(existsSync(mp4Out), true)
    const sidecar = join(env.base, 'r2c-noburn.srt')
    await waitFor(() => existsSync(sidecar), 10000, 'SRT sidecar written')
    const sidecarText = readFileSync(sidecar, 'utf8')
    assert.match(sidecarText, /Hello\n你好/)
    assert.match(sidecarText, /嗯，/)
    const frame = extractFrameRgba(mp4Out, 0.4, { width: 320, height: 180 })
    assert.equal(dominantColorName(frame.averageRgb()), 'red')

    // 打开字幕校对工作区：本地规则检测 → CutPlan 预览 → 接受单事务波纹删减 → undo 恢复
    await page.locator('[data-video-open-proofread]').click()
    await page.waitForSelector('[data-transcript-workspace]')
    await page.locator('[data-proofread-long-pause]').fill('0.8')
    await page.locator('[data-proofread-analyze]').click()
    await page.waitForSelector('[data-proofread-candidate]')
    const candidateCount = await page.locator('[data-proofread-candidate]').count()
    assert.ok(candidateCount >= 3, `expected >=3 candidates, got ${candidateCount}`)
    const summary = await page.locator('[data-proofread-cutplan]').innerText()
    assert.match(summary, /波纹删减/)
    await page.locator('[data-proofread-accept]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-transcript-workspace]'),
      undefined,
      { timeout: 10000 },
    )
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip][data-clip-kind="text"]').length === 1,
      undefined,
      { timeout: 10000 },
    )
    await page.locator('[data-video-clip][data-clip-kind="text"]').first().click()
    assert.equal(await page.locator('[data-text-content]').inputValue(), 'Hello')
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await paletteRun(page, 'edit:undo')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip][data-clip-kind="text"]').length === 3,
      undefined,
      { timeout: 10000 },
    )
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-C2/C3/C4 语音服务：配置测试→ASR字幕识别校对接受撤销→TTS试听配音入轨导出', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const videoPath = join(env.base, 'speech.mp4')
    writeSolidVideoFixture(videoPath, {
      width: 640,
      height: 360,
      fps: 30,
      seconds: 1.5,
      color: 'blue',
      audioFreq: 440,
      audioSampleRate: 48000,
      audioAmplitude: 0.25,
    })
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: false,
        videoStoragePolicy: 'managed',
      }),
    )

    // 1) 首选项「语音服务」独立配置页：默认离线模拟可用，不依赖 AI 助手配置
    await paletteRun(page, 'edit:preferences')
    await page.waitForSelector('[data-pref-cat="speech"]')
    await page.locator('[data-pref-cat="speech"]').click()
    await page.waitForSelector('[data-speech-panel]')
    assert.equal(await page.locator('[data-speech-provider-id="speech_mock"]').count(), 1)
    await page
      .locator('[data-speech-provider-id="speech_mock"] [data-speech-provider-action="test"]')
      .click()
    await page.waitForFunction(
      () => /本地模拟服务可用/.test(document.querySelector('[data-speech-message]')?.textContent ?? ''),
      undefined,
      { timeout: 8000 },
    )
    await page.keyboard.press('Escape')
    await page.waitForFunction(
      () => !document.querySelector('[data-speech-panel]'),
      undefined,
      { timeout: 5000 },
    )

    // 2) 导入含音频视频并加入视觉时间线
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')
    await mondo.setOpenDialogPath(videoPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForSelector('[data-video-media-card]')
    await page.locator('[data-video-media-card] [data-video-media-add]').click()
    await page.waitForSelector('[data-video-clip]')
    await page.waitForFunction(
      () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
      undefined,
      { timeout: 20000 },
    )

    // 3) ASR 识别：显式发送范围提示 → 预览 → 校对文本 → 接受写入字幕轨 + 转写文档
    await page.locator('[data-video-open-speech-asr]').click()
    await page.waitForSelector('[data-speech-workbench]')
    assert.equal(await page.locator('[data-speech-asr-provider]').inputValue(), 'speech_mock')
    const scopeText = await page.locator('[data-speech-asr-scope]').innerText()
    assert.match(scopeText, /speech\.mp4/)
    assert.match(scopeText, /离线模拟/)
    await page.locator('[data-speech-asr-run]').click()
    await page.waitForSelector('[data-speech-asr-preview]', { timeout: 20000 })
    const asrRows = page.locator('[data-speech-asr-row]')
    assert.ok((await asrRows.count()) >= 1, 'ASR preview has rows')
    await page.locator('[data-speech-asr-text]').first().fill('识别校对文本')
    await page.locator('[data-speech-asr-accept]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-speech-workbench]'),
      undefined,
      { timeout: 10000 },
    )
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip][data-clip-kind="text"]').length === 1,
      undefined,
      { timeout: 10000 },
    )
    assert.equal(await page.locator('[data-track-kind="subtitle"]').count(), 1)
    await page.locator('[data-video-clip][data-clip-kind="text"]').first().click()
    await page.waitForFunction(
      () => document.querySelector('[data-text-content]')?.value === '识别校对文本',
      undefined,
      { timeout: 5000 },
    )

    // 4) 保存工程：转写文档 + 字幕片段（schema v14）
    const projDir = join(env.base, 'r2c-speech-project')
    await mondo.setOpenDialogPath(projDir)
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    await waitFor(() => existsSync(join(projDir, 'project.json')), 30000, 'speech project saved')
    let saved = JSON.parse(readFileSync(join(projDir, 'project.json'), 'utf8'))
    assert.equal(saved.version, 14)
    assert.equal(saved.transcripts?.[0]?.segments?.[0]?.text, '识别校对文本')
    assert.equal(saved.transcripts?.[0]?.provider, '本地模拟（离线）')
    const subtitleTrack = saved.visualTracks.find((track) => track.kind === 'subtitle')
    assert.ok(subtitleTrack, 'subtitle track created from ASR')
    assert.equal(subtitleTrack.clips[0].text.content, '识别校对文本')

    // 5) 撤销 / 重做：接受识别为单事务（字幕轨 + 转写文档一起恢复）
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await paletteRun(page, 'edit:undo')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip][data-clip-kind="text"]').length === 0,
      undefined,
      { timeout: 10000 },
    )
    await paletteRun(page, 'edit:redo')
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-clip][data-clip-kind="text"]').length === 1,
      undefined,
      { timeout: 10000 },
    )

    // 6) TTS：从字幕片段打开，试听不写工程 → 接受生成配音入音频轨
    await page.locator('[data-video-clip][data-clip-kind="text"]').first().click()
    await page.waitForSelector('[data-text-synthesize]')
    await page.locator('[data-text-synthesize]').click()
    await page.waitForSelector('[data-speech-workbench]')
    await page.waitForFunction(
      () => document.querySelector('[data-speech-tts-text]')?.value === '识别校对文本',
      undefined,
      { timeout: 5000 },
    )
    await page.locator('[data-speech-tts-load-voices]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('#speech-tts-voice-options option').length > 0,
      undefined,
      { timeout: 8000 },
    )
    await page.locator('[data-speech-tts-text]').fill('配音测试文本')
    await page.locator('[data-speech-tts-preview]').click()
    await page.waitForFunction(
      () => /合成完成/.test(document.querySelector('[data-speech-tts-status]')?.textContent ?? ''),
      undefined,
      { timeout: 15000 },
    )
    assert.match(await page.locator('[data-speech-tts-result]').innerText(), /未写入工程/)
    await page.locator('[data-speech-tts-accept]').click()
    await page.waitForFunction(
      () => !document.querySelector('[data-speech-workbench]'),
      undefined,
      { timeout: 15000 },
    )
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('[data-audio-reference-lane]')].some((el) =>
          /配音/.test(el.textContent ?? ''),
        ),
      undefined,
      { timeout: 10000 },
    )
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    })
    await page.keyboard.press('Control+s')
    await waitFor(
      () => {
        try {
          const parsed = JSON.parse(readFileSync(join(projDir, 'project.json'), 'utf8'))
          return parsed.tracks?.some((track) =>
            track.clips?.some((clip) => String(clip.name).includes('配音')),
          )
        } catch {
          return false
        }
      },
      30000,
      'TTS project saved',
    )
    saved = JSON.parse(readFileSync(join(projDir, 'project.json'), 'utf8'))
    const voiceTrack = saved.tracks.find((track) =>
      (track.clips ?? []).some((clip) => String(clip.name).includes('配音')),
    )
    assert.ok(voiceTrack, 'generated audio track saved')
    const voiceClip = voiceTrack.clips.find((clip) => String(clip.name).includes('配音'))
    const voiceMedia = saved.media?.[voiceClip.mediaId]
    assert.ok(voiceMedia, 'generated audio media entry saved')
    assert.equal(voiceMedia.origin?.kind, 'generated')
    assert.match(String(voiceMedia.origin?.provider), /本地模拟/)

    // 7) 导出 MP4：包含生成配音音轨且非静音（TTS → 音频轨 → 导出闭环）
    await page.locator('[data-video-export]').click()
    await page.waitForSelector('[data-export-video-dialog]')
    await page.locator('[data-video-export-resolution]').selectOption('360')
    await page.locator('[data-video-export-crf]').fill('30')
    await page.waitForFunction(
      () => /45 帧/.test(document.querySelector('[data-video-export-summary]')?.textContent ?? ''),
      undefined,
      { timeout: 5000 },
    )
    const mp4Out = join(env.base, 'r2c-speech-export.mp4')
    await mondo.setSaveDialogPath(mp4Out)
    await page.locator('[data-video-export-run]').click({ noWaitAfter: true })
    await page.waitForFunction(
      () => !document.querySelector('[data-export-video-dialog]'),
      undefined,
      { timeout: 90000 },
    )
    assert.equal(existsSync(mp4Out), true)
    const probe = probeMediaFile(mp4Out)
    assert.ok(probe.streams.find((stream) => stream.codec_type === 'audio'), 'exported MP4 has audio')
    const voiceWav = join(env.base, 'r2c-speech-export-audio.wav')
    runFfmpeg(['-y', '-i', mp4Out, '-vn', '-acodec', 'pcm_s16le', '-ar', '48000', '-ac', '1', voiceWav])
    const exportedAudio = analyzeWav(voiceWav)
    assert.ok(exportedAudio.rms > 0.0015, `exported voice audio rms=${exportedAudio.rms}`)

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})
