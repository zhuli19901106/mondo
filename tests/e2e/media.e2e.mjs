// R2-A 真实 Electron 媒体服务 E2E：真实 preload IPC、staging 流式导入、查重、受控协议 Range/加载、
// 缩略图/代理/内嵌音频提取缓存与转正（不依赖 UI 工作区，后续视频工作区 UI 切片继续覆盖）。
// 运行：pnpm build && node --test tests/e2e/media.e2e.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { createTestEnv, launchMondo } from './helpers/mondo-app.mjs'
import { probeMediaFile, writeImageFixture, writeSolidVideoFixture } from './helpers/video.mjs'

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

test('R2-A 媒体服务：真实对话框/流式导入/查重/协议 Range/缩略图/代理/内嵌音频缓存与转正', async () => {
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
    writeImageFixture(imagePath, { width: 160, height: 90, color: 'yellow' })
    const videoBefore = readFileSync(videoPath)

    // 1) 真实对话框 + preload openVisualFiles
    await mondo.setOpenDialogPath(videoPath)
    const openedVideo = await page.evaluate(() => window.mondo.openVisualFiles('video'))
    assert.equal(openedVideo.length, 1)
    assert.equal(openedVideo[0].fileName, 'clip.mp4')
    assert.equal(openedVideo[0].filePath, videoPath)
    assert.equal(openedVideo[0].size, videoBefore.length)
    await mondo.setOpenDialogPath(imagePath)
    const openedImage = await page.evaluate(() => window.mondo.openVisualFiles('image'))
    assert.equal(openedImage.length, 1)
    assert.equal(openedImage[0].fileName, 'pic.png')

    // 2) 主进程流式导入（staging）+ 进度事件 + 缩略图
    await page.evaluate(() => {
      window.__mediaProgress = []
      window.__mediaProgressOff = window.mondo.onMediaJobProgress((event) => {
        window.__mediaProgress.push(event)
      })
    })
    const imported = await page.evaluate(
      ({ filePath }) =>
        window.mondo.importVisualMedia({
          filePath,
          kindHint: 'video',
          jobId: 'e2e-import',
          generateThumbnail: true,
        }),
      { filePath: videoPath },
    )
    assert.equal(imported.reused, false)
    assert.equal(imported.media.id, 'm_clip')
    assert.equal(imported.media.kind, 'video')
    assert.equal(imported.media.name, 'clip.mp4')
    assert.equal(imported.media.file, 'media/m_clip.mp4')
    assert.equal(imported.media.storage, 'managed')
    assert.equal(imported.media.checksumAlgo, 'sha256')
    assert.match(imported.media.checksum, /^[0-9a-f]{64}$/)
    assert.equal(imported.media.video.width, 640)
    assert.equal(imported.media.video.height, 360)
    assert.equal(imported.media.video.hasAudio, true)
    assert.equal(imported.runtimePath, join(env.userData, 'media-staging', 'm_clip.mp4'))
    assert.equal(existsSync(imported.runtimePath), true)
    assert.deepEqual(readFileSync(imported.runtimePath), videoBefore)
    assert.deepEqual(readFileSync(videoPath), videoBefore)
    assert.match(imported.url, /^mondo-media:\/\/media\/[0-9a-f]{32}$/)
    assert.equal(imported.thumbnail.cached, false)
    assert.equal(imported.thumbnail.path, join(
      env.userData,
      'cache',
      'thumbs',
      'm_clip',
      `${imported.media.checksum.slice(0, 16)}.png`,
    ))
    assert.equal(existsSync(imported.thumbnail.path), true)

    const progress = await page.evaluate(() => {
      window.__mediaProgressOff?.()
      return window.__mediaProgress
    })
    assert.ok(progress.some((event) => event.jobId === 'e2e-import' && event.phase === 'probing'))
    assert.ok(progress.some((event) => event.phase === 'copying' && (event.processedBytes ?? 0) > 0))
    assert.equal(progress[progress.length - 1].phase, 'done')

    // 3) 相同内容改名校验复用（不重复复制）
    const copyPath = join(env.base, 'copy-clip.mp4')
    copyFileSync(videoPath, copyPath)
    const reused = await page.evaluate(
      ({ filePath, existingMedia }) =>
        window.mondo.importVisualMedia({
          filePath,
          kindHint: 'video',
          existingMedia,
          jobId: 'e2e-import-reuse',
        }),
      { filePath: copyPath, existingMedia: { [imported.media.id]: imported.media } },
    )
    assert.equal(reused.reused, true)
    assert.equal(reused.media.id, imported.media.id)
    assert.equal(reused.runtimePath, imported.runtimePath)
    assert.equal(reused.thumbnail, undefined)
    assert.deepEqual(
      readdirSync(join(env.userData, 'media-staging')).filter((name) => name.endsWith('.mp4')),
      ['m_clip.mp4'],
    )

    // 4) 真实渲染层经 mondo-media:// 加载视频/缩略图 + Range 请求
    const loaded = await page.evaluate(
      async ({ videoUrl, thumbUrl }) => {
        const video = document.createElement('video')
        video.muted = true
        video.preload = 'auto'
        video.src = videoUrl
        document.body.appendChild(video)
        await new Promise((resolve, reject) => {
          video.addEventListener('loadedmetadata', resolve, { once: true })
          video.addEventListener('error', () => reject(new Error('video load failed')), {
            once: true,
          })
        })
        const info = {
          width: video.videoWidth,
          height: video.videoHeight,
          duration: video.duration,
        }
        const rangeRes = await fetch(videoUrl, { headers: { Range: 'bytes=0-99' } })
        const rangeBuf = await rangeRes.arrayBuffer()
        const range = {
          status: rangeRes.status,
          contentRange: rangeRes.headers.get('content-range'),
          contentLength: rangeRes.headers.get('content-length'),
          acceptRanges: rangeRes.headers.get('accept-ranges'),
          bytes: rangeBuf.byteLength,
        }
        const img = new Image()
        img.src = thumbUrl
        await new Promise((resolve, reject) => {
          img.addEventListener('load', resolve, { once: true })
          img.addEventListener('error', () => reject(new Error('thumbnail load failed')), {
            once: true,
          })
        })
        const thumb = { width: img.naturalWidth, height: img.naturalHeight }
        video.remove()
        return { info, range, thumb }
      },
      { videoUrl: imported.url, thumbUrl: imported.thumbnail.url },
    )
    assert.equal(loaded.info.width, 640)
    assert.equal(loaded.info.height, 360)
    assert.ok(Math.abs(loaded.info.duration - 1.5) < 0.2)
    assert.equal(loaded.range.status, 206)
    assert.match(loaded.range.contentRange ?? '', /^bytes 0-99\//)
    assert.equal(loaded.range.contentLength, '100')
    assert.equal(loaded.range.acceptRanges, 'bytes')
    assert.equal(loaded.range.bytes, 100)
    assert.equal(loaded.thumb.width, 320)
    assert.equal(loaded.thumb.height, 180)

    // 5) 图片对话框导入（staging）与 linked 选项不复制
    const importedImage = await page.evaluate(
      ({ filePath }) => window.mondo.importVisualMedia({ filePath, kindHint: 'image' }),
      { filePath: imagePath },
    )
    assert.equal(importedImage.media.kind, 'image')
    assert.equal(importedImage.media.duration, 0)
    assert.equal(importedImage.media.image.width, 160)
    assert.equal(importedImage.media.image.height, 90)
    assert.equal(importedImage.runtimePath, join(env.userData, 'media-staging', 'm_pic.png'))
    assert.equal(existsSync(importedImage.runtimePath), true)
    const linked = await page.evaluate(
      ({ filePath }) =>
        window.mondo.importVisualMedia({ filePath, kindHint: 'image', storagePolicy: 'linked' }),
      { filePath: imagePath },
    )
    assert.equal(linked.media.storage, 'linked')
    assert.equal(linked.media.linkedPath, imagePath)
    assert.equal(linked.runtimePath, imagePath)
    assert.equal(linked.reused, false)

    // 6) 540p 代理（导出/预览后续共用；此处验证真实缓存产物）
    const proxy = await page.evaluate(
      ({ media, runtimePath }) =>
        window.mondo.generateMediaProxy(media, runtimePath, {
          height: 540,
          crf: 30,
          jobId: 'e2e-proxy',
        }),
      { media: imported.media, runtimePath: imported.runtimePath },
    )
    assert.equal(proxy.height, 540)
    assert.equal(proxy.cached, false)
    assert.equal(proxy.path, join(
      env.userData,
      'cache',
      'proxies',
      'm_clip',
      `${imported.media.checksum.slice(0, 16)}-540p.mp4`,
    ))
    assert.equal(existsSync(proxy.path), true)
    const proxyProbe = probeMediaFile(proxy.path)
    const proxyVideo = proxyProbe.streams.find((stream) => stream.codec_type === 'video')
    assert.equal(proxyVideo.width, 960)
    assert.equal(proxyVideo.height, 540)
    assert.equal(proxyProbe.streams.some((stream) => stream.codec_type === 'audio'), false)

    // 7) 内嵌音频提取缓存 + 转正为受管音频 SourceMedia（origin=extracted）
    const extracted = await page.evaluate(
      ({ media, runtimePath }) =>
        window.mondo.extractEmbeddedAudio(media, runtimePath, { jobId: 'e2e-extract' }),
      { media: imported.media, runtimePath: imported.runtimePath },
    )
    assert.equal(extracted.cached, false)
    assert.equal(extracted.sampleRate, 48000)
    assert.equal(extracted.channels, 2)
    assert.equal(extracted.bitDepth, 16)
    assert.ok(Math.abs(extracted.durationSec - 1.5) < 0.2)
    assert.equal(existsSync(extracted.path), true)
    assert.equal(statSync(extracted.path).size, extracted.bytes)
    const wavHeader = readFileSync(extracted.path).subarray(0, 44)
    assert.equal(wavHeader.toString('ascii', 0, 4), 'RIFF')
    assert.equal(wavHeader.readUInt16LE(22), 2)
    assert.equal(wavHeader.readUInt32LE(24), 48000)

    const adopted = await page.evaluate(
      ({ media, extractedResult }) => window.mondo.adoptExtractedAudio(media, extractedResult),
      { media: imported.media, extractedResult: extracted },
    )
    assert.equal(adopted.reused, false)
    assert.equal(adopted.media.kind, 'audio')
    assert.equal(adopted.media.origin.kind, 'extracted')
    assert.equal(adopted.media.checksumAlgo, 'fnv1a32x2')
    assert.match(adopted.media.checksum, /^[0-9a-f]{16}$/)
    assert.match(adopted.media.id, /^m_clip_audio_[0-9a-f]{8}$/)
    assert.equal(adopted.runtimePath, join(env.userData, 'media-staging', `${adopted.media.id}.wav`))
    assert.equal(existsSync(adopted.runtimePath), true)
    assert.equal(statSync(adopted.runtimePath).size, extracted.bytes)
    const fetchedAudioBytes = await page.evaluate(async (url) => {
      const res = await fetch(url)
      return (await res.arrayBuffer()).byteLength
    }, adopted.url)
    assert.equal(fetchedAudioBytes, extracted.bytes)

    assert.deepEqual(runtimeErrors(mondo), [])
  })
})

test('R2-G 长素材与 4K：自动代理、长音频提取缓存清理与代理取消', async () => {
  await withMondo(async (mondo, env) => {
    const { page } = mondo
    const longPath = join(env.base, 'long-media.mp4')
    const uhdPath = join(env.base, 'uhd.mp4')
    writeSolidVideoFixture(longPath, {
      width: 1280,
      height: 720,
      fps: 5,
      seconds: 125,
      color: 'red',
      audioFreq: 440,
      audioSampleRate: 48000,
      audioAmplitude: 0.15,
    })
    writeSolidVideoFixture(uhdPath, {
      width: 3840,
      height: 2160,
      fps: 2,
      seconds: 1,
      color: 'blue',
    })
    await page.evaluate(() =>
      window.mondo.setUserSettings({
        videoProxyEnabled: true,
        videoProxyHeight: 720,
        videoLongSourceThresholdSec: 100,
        videoStoragePolicy: 'managed',
      }),
    )
    const settingsAfter = await page.evaluate(() => window.mondo.getUserState())
    assert.equal(settingsAfter.settings.videoLongSourceThresholdSec, 100)
    await page.locator('[data-view-video]').click()
    await page.waitForSelector('[data-video-workspace]')

    // 长素材（≥120s）：导入后自动生成 720p 预览代理且不阻塞 UI 完成
    await mondo.setOpenDialogPath(longPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-media-card]').length === 1,
      undefined,
      { timeout: 90000 },
    )
    await page.waitForFunction(
      () =>
        document
          .querySelector('[data-video-media-card] [data-video-media-proxy]')
          ?.getAttribute('data-proxy-active') === 'true',
      undefined,
      { timeout: 90000 },
    )
    assert.match(await page.locator('[data-video-media-card]').first().innerText(), /预览代理/)
    assert.equal(await page.locator('[data-video-media-card] [data-video-long-media-hint]').count(), 0)
    await page.waitForFunction(
      () => /代理/.test(document.querySelector('[data-video-preview-proxy-state]')?.textContent ?? ''),
      undefined,
      { timeout: 10000 },
    )
    const proxyDir = join(env.userData, 'cache', 'proxies')
    const proxiesAfterLong = readdirSync(proxyDir, { recursive: true })
      .map((entry) => String(entry))
      .filter((entry) => entry.endsWith('.mp4'))
    assert.ok(proxiesAfterLong.length >= 1, `long proxy missing: ${proxiesAfterLong.join(',')}`)
    const longProxyPath = join(
      proxyDir,
      proxiesAfterLong.find((entry) => entry.includes('-720p.mp4')) ?? proxiesAfterLong[0],
    )
    const longProxyProbe = probeMediaFile(longProxyPath)
    const longProxyVideo = longProxyProbe.streams.find((stream) => stream.codec_type === 'video')
    assert.equal(longProxyVideo.width, 1280)
    assert.equal(longProxyVideo.height, 720)
    assert.ok(Math.abs(Number(longProxyProbe.format.duration) - 125) < 2)
    assert.equal(longProxyProbe.streams.some((stream) => stream.codec_type === 'audio'), false)

    // 4K：高于代理高度触发自动 720p 代理，保留原分辨率元数据
    await mondo.setOpenDialogPath(uhdPath)
    await page.locator('[data-video-import-video]').click()
    await page.waitForFunction(
      () => document.querySelectorAll('[data-video-media-card]').length === 2,
      undefined,
      { timeout: 60000 },
    )
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('[data-video-media-card]')].every(
          (card) =>
            card.querySelector('[data-video-media-proxy]')?.getAttribute('data-proxy-active') ===
            'true',
        ),
      undefined,
      { timeout: 60000 },
    )
    assert.match(
      await page.locator('[data-video-media-card]').nth(1).innerText(),
      /3840×2160/,
    )
    const proxiesAfterUhd = readdirSync(proxyDir, { recursive: true })
      .map((entry) => String(entry))
      .filter((entry) => entry.endsWith('.mp4'))
    const uhdProxyPath = join(
      proxyDir,
      proxiesAfterUhd.find(
        (entry) => !proxiesAfterLong.includes(entry) && entry.includes('-720p.mp4'),
      ) ??
        proxiesAfterUhd.find((entry) => !proxiesAfterLong.includes(entry)) ??
        proxiesAfterUhd[0],
    )
    const uhdProxyProbe = probeMediaFile(uhdProxyPath)
    const uhdProxyVideo = uhdProxyProbe.streams.find((stream) => stream.codec_type === 'video')
    assert.equal(uhdProxyVideo.width, 1280)
    assert.equal(uhdProxyVideo.height, 720)

    // 长音频提取（125s -> ~24MB PCM WAV）与按桶缓存清理
    const longAudioCopy = join(env.base, 'long-audio.mp4')
    copyFileSync(longPath, longAudioCopy)
    const importedAudio = await page.evaluate(
      ({ filePath }) =>
        window.mondo.importVisualMedia({
          filePath,
          kindHint: 'video',
          jobId: 'r2g-long-audio',
          generateThumbnail: false,
        }),
      { filePath: longAudioCopy },
    )
    assert.ok(Math.abs(importedAudio.media.duration - 125) < 2)
    const extracted = await page.evaluate(
      ({ media, runtimePath }) =>
        window.mondo.extractEmbeddedAudio(media, runtimePath, { jobId: 'r2g-long-extract' }),
      { media: importedAudio.media, runtimePath: importedAudio.runtimePath },
    )
    assert.equal(extracted.sampleRate, 48000)
    assert.equal(extracted.channels, 2)
    assert.ok(Math.abs(extracted.durationSec - 125) < 2)
    assert.ok(extracted.bytes > 20_000_000, `long extracted WAV too small: ${extracted.bytes}`)
    assert.equal(existsSync(extracted.path), true)
    const statsBeforeClear = await page.evaluate(() => window.mondo.getMediaCacheStats())
    assert.ok(statsBeforeClear.audioExtract.files >= 1)
    assert.ok(statsBeforeClear.audioExtract.bytes > 20_000_000)
    const cleared = await page.evaluate(() =>
      window.mondo.clearMediaCache(['audioExtract']),
    )
    assert.equal(cleared.stats.audioExtract.files, 0)
    assert.equal(existsSync(extracted.path), false)

    // 代理生成取消：不产生目标缓存/临时文件
    const cancelResult = await page.evaluate(
      async ({ media, runtimePath }) => {
        const pending = window.mondo
          .generateMediaProxy(media, runtimePath, {
            height: 540,
            crf: 30,
            jobId: 'r2g-proxy-cancel',
          })
          .then((result) => ({ ok: true, height: result.height }))
          .catch((err) => ({ ok: false, error: String(err?.message ?? err) }))
        await new Promise((resolve) => setTimeout(resolve, 30))
        const cancelled = await window.mondo.cancelMediaJob('r2g-proxy-cancel')
        const outcome = await pending
        return { cancelled, outcome }
      },
      { media: importedAudio.media, runtimePath: importedAudio.runtimePath },
    )
    assert.equal(cancelResult.cancelled, true)
    assert.equal(cancelResult.outcome.ok, false)
    assert.match(cancelResult.outcome.error ?? '', /取消/)
    const cancelledTarget = join(
      proxyDir,
      importedAudio.media.id,
      `${importedAudio.media.checksum.slice(0, 16)}-540p.mp4`,
    )
    assert.equal(existsSync(cancelledTarget), false)
    const leftover = readdirSync(proxyDir, { recursive: true })
      .map((entry) => String(entry))
      .filter((entry) => entry.includes(importedAudio.media.id) && entry.includes('540p'))
    assert.deepEqual(leftover, [])
    assert.deepEqual(runtimeErrors(mondo), [])
  })
})
