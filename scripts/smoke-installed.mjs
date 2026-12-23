// R2-A：安装版真实 Electron smoke（隔离 MONDO_HOME / userData）
// 用法：node scripts/smoke-installed.mjs <安装目录/Mondo.exe> [输出目录]
// 覆盖：安装目录媒体工具链与许可文件 → 进入视频工作区 → 真实导入视频 → 加入时间线
//       → 预览红色帧 → 导出 360p/30fps MP4 并校验产物 → 清理退出。
import { createRequire } from 'node:module'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  dominantColorName,
  extractFrameRgba,
  probeMediaFile,
  writeSolidVideoFixture,
} from '../tests/e2e/helpers/video.mjs'

const require = createRequire(import.meta.url)
const { _electron: electron } = require('playwright-core')

const installedExe = process.argv[2] ? resolve(process.argv[2]) : ''
if (!installedExe || !existsSync(installedExe)) {
  console.error('usage: node scripts/smoke-installed.mjs <installed Mondo.exe> [outputDir]')
  process.exit(2)
}

const base = mkdtempSync(join(tmpdir(), 'mondo-installed-smoke-'))
const home = join(base, 'home')
const userData = join(base, 'userData')
const outputDir = process.argv[3] ? resolve(process.argv[3]) : join(base, 'out')
mkdirSync(home, { recursive: true })
mkdirSync(userData, { recursive: true })
mkdirSync(outputDir, { recursive: true })

const installedRoot = dirname(installedExe)
const toolsDir = join(installedRoot, 'resources', 'media-tools')
const licenseNotice = join(toolsDir, 'LICENSE-NOTICE.txt')
const gplText = join(toolsDir, 'COPYING-GPL-3.0.txt')
for (const [label, file, minSize] of [
  ['LICENSE-NOTICE.txt', licenseNotice, 100],
  ['COPYING-GPL-3.0.txt', gplText, 30000],
]) {
  if (!existsSync(file) || statSync(file).size < minSize) {
    throw new Error(`installed package missing ${label}: ${file}`)
  }
}

const videoPath = join(base, 'installed-clip.mp4')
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
const exportPath = join(outputDir, 'installed-video-smoke.mp4')
const batchDir = join(base, 'installed-batch-out')
mkdirSync(batchDir, { recursive: true })
const screenshotPath = join(outputDir, 'installed-preview.png')

const errors = []
const app = await electron.launch({
  executablePath: installedExe,
  args: [],
  cwd: installedRoot,
  env: {
    ...process.env,
    MONDO_HOME: home,
    MONDO_USER_DATA_DIR: userData,
    ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
  },
  timeout: 60000,
})

try {
  const page = await app.firstWindow({ timeout: 60000 })
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })

  await page.waitForSelector('.menu-bar', { timeout: 45000 })
  await page.waitForSelector('.arrange-view', { timeout: 45000 })

  const toolchain = await page.evaluate(() => window.mondo.getMediaToolchainInfo())
  const versions = await page.evaluate(() => window.mondo.getVersions())
  if (!toolchain.ok) throw new Error('packaged media toolchain not ok')
  if (
    !toolchain.tools?.every((tool) =>
      /resources[\\/]+media-tools[\\/]+win32-x64/i.test(tool.path),
    )
  ) {
    throw new Error('packaged binaries not loaded from resources/media-tools/win32-x64')
  }

  // 真实主进程文件对话框替换为固定路径（仅 smoke 进程内）
  await app.evaluate(
    ({ dialog }, { videoPath: openPath, exportPath: savePath }) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [openPath] })
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: savePath })
    },
    { videoPath, exportPath },
  )

  await page.locator('[data-view-video]').click()
  await page.waitForSelector('[data-video-workspace]', { timeout: 15000 })

  // 导入视频 → 加入时间线
  await page.locator('[data-video-import-video]').click()
  await page.waitForSelector('[data-video-media-card]', { timeout: 30000 })
  await page
    .locator('[data-video-media-card]')
    .first()
    .locator('[data-video-media-add]')
    .click()
  await page.waitForSelector('[data-video-clip]', { timeout: 10000 })
  await page.waitForFunction(
    () => /图层 1\/1/.test(document.querySelector('[data-video-preview-status]')?.textContent ?? ''),
    undefined,
    { timeout: 20000 },
  )
  const previewStatus = await page.locator('[data-video-preview-status]').innerText()
  if (/缺失媒体/.test(previewStatus)) {
    throw new Error(`installed preview reports missing media: ${previewStatus}`)
  }
  const screenshot = await page.locator('[data-video-preview-canvas]').screenshot()
  writeFileSync(screenshotPath, screenshot)
  const frame = extractFrameRgba(screenshotPath, 0, { width: 32, height: 18 })
  const color = dominantColorName(frame.averageRgb())
  if (color !== 'red') throw new Error(`installed preview frame color expected red, got ${color}`)

  // 导出 360p/30fps MP4
  await page.locator('[data-video-export]').click()
  await page.waitForSelector('[data-export-video-dialog]', { timeout: 10000 })
  await page.locator('[data-video-export-resolution]').selectOption('360')
  await page.locator('[data-video-export-crf]').fill('30')
  await page.waitForFunction(
    () => /30 帧/.test(document.querySelector('[data-video-export-summary]')?.textContent ?? ''),
    undefined,
    { timeout: 5000 },
  )
  await page.locator('[data-video-export-run]').click({ noWaitAfter: true })
  await page.waitForFunction(
    () => !document.querySelector('[data-export-video-dialog]'),
    undefined,
    { timeout: 90000 },
  )
  if (!existsSync(exportPath)) throw new Error(`installed export missing: ${exportPath}`)
  const probe = probeMediaFile(exportPath)
  const videoStream = probe.streams?.find((stream) => stream.codec_type === 'video')
  const audioStream = probe.streams?.find((stream) => stream.codec_type === 'audio')
  if (videoStream?.codec_name !== 'h264') throw new Error('installed export video codec is not h264')
  if (videoStream?.pix_fmt !== 'yuv420p') throw new Error('installed export pix_fmt is not yuv420p')
  if (videoStream?.width !== 640 || videoStream?.height !== 360) {
    throw new Error(`installed export size unexpected: ${videoStream?.width}x${videoStream?.height}`)
  }
  if (Number(videoStream?.nb_frames) !== 30) {
    throw new Error(`installed export frame count unexpected: ${videoStream?.nb_frames}`)
  }
  if (audioStream?.codec_name !== 'aac' || Number(audioStream?.sample_rate) !== 48000) {
    throw new Error('installed export audio stream is not AAC 48k')
  }

  // R2-G3：安装版功能加固 smoke —— 工程诊断 / 多序列切换 / 批量导出（复用安装版工具链）
  await page.locator('[data-video-open-diagnostics]').click()
  await page.waitForSelector('[data-project-diagnostics]', { timeout: 10000 })
  await page.waitForFunction(
    () => /媒体缓存：/.test(document.querySelector('[data-diagnostics-cache]')?.textContent ?? ''),
    undefined,
    { timeout: 10000 },
  )
  const diagnosticsText = await page.locator('[data-diagnostics-summary]').innerText()
  if (!/主序列/.test(diagnosticsText) || !/1 视觉片段/.test(diagnosticsText)) {
    throw new Error(`installed diagnostics summary unexpected: ${diagnosticsText}`)
  }
  await page.locator('[data-diagnostics-close]').click()
  await page.waitForFunction(() => !document.querySelector('[data-project-diagnostics]'), undefined, {
    timeout: 5000,
  })

  await page.locator('[data-video-open-sequences]').click()
  await page.waitForSelector('[data-sequence-dialog]', { timeout: 10000 })
  await page.locator('[data-sequence-create-blank]').click()
  await page.waitForFunction(
    () =>
      document.querySelectorAll('[data-sequence-row]').length === 2 &&
      document.querySelectorAll('[data-video-clip]').length === 0,
    undefined,
    { timeout: 10000 },
  )
  await page
    .locator('[data-sequence-row]', { hasText: '主序列' })
    .locator('[data-sequence-switch]')
    .click()
  await page.waitForFunction(
    () => document.querySelectorAll('[data-video-clip]').length === 1,
    undefined,
    { timeout: 10000 },
  )
  await page.locator('[data-sequence-close]').click()
  await page.waitForFunction(() => !document.querySelector('[data-sequence-dialog]'), undefined, {
    timeout: 5000,
  })

  await app.evaluate(
    ({ dialog }, dir) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] })
    },
    batchDir,
  )
  await page.locator('[data-video-open-batch-export]').click()
  await page.waitForSelector('[data-batch-export-dialog]', { timeout: 10000 })
  await page.locator('[data-batch-export-run]').click()
  await page.waitForFunction(
    () => document.querySelectorAll('[data-batch-export-result]').length === 1,
    undefined,
    { timeout: 90000 },
  )
  const batchFiles = readdirSync(batchDir).filter((name) => name.endsWith('.mp4'))
  if (batchFiles.length !== 1) {
    throw new Error(`installed batch export expected 1 mp4, got ${batchFiles.length}`)
  }
  const batchProbe = probeMediaFile(join(batchDir, batchFiles[0]))
  const batchVideo = batchProbe.streams?.find((stream) => stream.codec_type === 'video')
  if (Number(batchVideo?.nb_frames) !== 30) {
    throw new Error(`installed batch export frame count unexpected: ${batchVideo?.nb_frames}`)
  }
  await page.locator('[data-batch-export-close]').click()
  await page.waitForFunction(() => !document.querySelector('[data-batch-export-dialog]'), undefined, {
    timeout: 5000,
  })
  if (errors.length > 0) throw new Error(`console/page errors: ${errors.join('; ')}`)

  const summary = {
    installedExe,
    toolchain,
    versions,
    previewStatus,
    previewColor: color,
    output: {
      path: exportPath,
      bytes: statSync(exportPath).size,
      video: {
        codec: videoStream.codec_name,
        pixFmt: videoStream.pix_fmt,
        width: videoStream.width,
        height: videoStream.height,
        frames: Number(videoStream.nb_frames),
      },
      audio: {
        codec: audioStream.codec_name,
        sampleRate: Number(audioStream.sample_rate),
        channels: audioStream.channels,
      },
    },
    license: {
      noticeBytes: readFileSync(licenseNotice).length,
      gplBytes: readFileSync(gplText).length,
    },
    errors,
  }
  writeFileSync(join(outputDir, 'installed-smoke.json'), JSON.stringify(summary, null, 2))
  console.log(JSON.stringify(summary, null, 2))
} finally {
  try {
    await Promise.race([
      app.evaluate(({ BrowserWindow, app: electronApp }) => {
        for (const win of BrowserWindow.getAllWindows()) {
          try {
            win.destroy()
          } catch {
            /* ignore */
          }
        }
        electronApp.quit()
      }),
      new Promise((resolvePromise) => setTimeout(resolvePromise, 2000)),
    ])
  } catch {
    /* ignore */
  }
  try {
    await Promise.race([
      app.close(),
      new Promise((resolvePromise) => setTimeout(resolvePromise, 3000)),
    ])
  } catch {
    /* ignore */
  }
  try {
    rmSync(base, { recursive: true, force: true })
  } catch {
    /* ignore */
  }
}
