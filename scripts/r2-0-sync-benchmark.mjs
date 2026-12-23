// R2-0：真实 Electron 视频元素 + WebAudio 音频主时钟同步原型基准。
// 用法：node scripts/r2-0-sync-benchmark.mjs [--seconds 3] [--out file.json]

import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runFfmpeg, writeSolidVideoFixture } from '../tests/e2e/helpers/video.mjs'

const require = createRequire(import.meta.url)
const electronPath = require('electron')

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue
    const key = argv[i].slice(2)
    const next = argv[i + 1]
    if (next && !next.startsWith('--')) {
      out[key] = next
      i++
    } else {
      out[key] = true
    }
  }
  return out
}

function runElectron(htmlPath) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(electronPath, [join(process.cwd(), 'scripts', 'r2-0-sync-electron.cjs'), htmlPath], {
      cwd: process.cwd(),
      env: { ...process.env, ELECTRON_DISABLE_SECURITY_WARNINGS: 'true' },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
    })
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        /* ignore */
      }
      rejectRun(new Error(`sync probe timed out: ${stderr.slice(-1000)}`))
    }, 180_000)
    child.once('error', (err) => {
      clearTimeout(timer)
      rejectRun(err)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      const match = /R2_0_SYNC_RESULT:(\{.*\})/.exec(stdout)
      if (match) {
        resolveRun({ result: JSON.parse(match[1]), stdout, stderr, exitCode: code })
        return
      }
      rejectRun(new Error(`sync probe failed (exit ${code}): ${stderr.slice(-1000)}\n${stdout.slice(-1000)}`))
    })
  })
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const seconds = Number(args.seconds ?? 3)
  const tempDir = mkdtempSync(join(tmpdir(), 'mondo-r2-sync-'))
  try {
    const videoPath = join(tempDir, 'sync-source.mp4')
    const wavPath = join(tempDir, 'sync-audio.wav')
    writeSolidVideoFixture(videoPath, {
      width: 640,
      height: 360,
      fps: 30,
      seconds,
      color: 'blue',
      audioFreq: 440,
      audioSampleRate: 48000,
      audioAmplitude: 0.2,
    })
    runFfmpeg([
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      videoPath,
      '-vn',
      '-acodec',
      'pcm_s16le',
      '-ar',
      '48000',
      '-ac',
      '2',
      wavPath,
    ])
    const wavBase64 = readFileSync(wavPath).toString('base64')
    const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>R2-0 sync probe</title></head>
<body style="background:#000;margin:0">
<video id="v" src="./sync-source.mp4" muted playsinline preload="auto" style="width:640px;height:360px"></video>
<script>
(async () => {
  const video = document.getElementById('v')
  try {
    await new Promise((resolve, reject) => {
      if (video.readyState >= 2) return resolve()
      video.addEventListener('canplay', resolve, { once: true })
      video.addEventListener('error', () => reject(new Error('video error')), { once: true })
    })
    const ctx = new AudioContext({ sampleRate: 48000 })
    const bytes = Uint8Array.from(atob(${JSON.stringify(wavBase64)}), (c) => c.charCodeAt(0))
    const audioBuffer = await ctx.decodeAudioData(bytes.buffer.slice(0))
    const source = ctx.createBufferSource()
    source.buffer = audioBuffer
    const gain = ctx.createGain()
    gain.gain.value = 0
    source.connect(gain).connect(ctx.destination)
    video.pause()
    video.currentTime = 0
    await new Promise((resolve) => {
      if (video.currentTime === 0) return resolve()
      video.addEventListener('seeked', resolve, { once: true })
    })
    await ctx.resume()
    const startCtx = ctx.currentTime + 0.1
    source.start(startCtx)
    const wallStart = performance.now()
    const playPromise = video.play()
    playPromise.catch(() => {})
    let running = true
    let rvfc = 0
    let raf = 0
    const samples = []
    let lastVideoTime = 0
    let corrections = 0
    let lastCorrectionAt = -1
    let presentedMediaTime = null
    const syncThresholdMs = ${Number(args.thresholdMs ?? 150)}
    const syncCooldownSec = ${Number(args.cooldownSec ?? 2)}
    const rateGain = ${Number(args.rateGain ?? 1.5)}
    const onFrame = (now, metadata) => {
      rvfc += 1
      if (metadata && typeof metadata.mediaTime === 'number') presentedMediaTime = metadata.mediaTime
      if (running) video.requestVideoFrameCallback(onFrame)
    }
    if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(onFrame)
    const tick = () => {
      raf += 1
      if (!running) return
      const audioT = ctx.currentTime - startCtx
      if (audioT >= 0 && audioT < ${seconds} - 0.02) {
        const expected = Math.max(0, audioT)
        let diff = video.currentTime - expected
        // 音频主时钟追帧：小幅偏差用 playbackRate 微调，大偏差/丢帧时 seek（带冷却，避免频繁跳帧）
        if (audioT > 0.25 && Math.abs(diff) * 1000 > syncThresholdMs && audioT - lastCorrectionAt > syncCooldownSec) {
          video.currentTime = expected
          corrections += 1
          lastCorrectionAt = audioT
          diff = video.currentTime - expected
        } else if (audioT > 0.25) {
          const rate = Math.max(0.94, Math.min(1.06, 1 - diff * rateGain))
          const rounded = Math.round(rate * 100) / 100
          if (rounded !== video.playbackRate) video.playbackRate = rounded
        }
        const videoT = video.currentTime
        lastVideoTime = videoT
        samples.push({
          audioT,
          videoT,
          presentedMediaTime,
          rate: video.playbackRate,
          diffMs: (videoT - audioT) * 1000,
          presentedDiffMs: presentedMediaTime === null ? null : (presentedMediaTime - audioT) * 1000,
        })
      }
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
    await new Promise((resolve) => setTimeout(resolve, ${Math.max(1000, Math.round(seconds * 1000 - 700))}))
    running = false
    video.pause()
    try { source.stop() } catch {}
    await ctx.close()
    const allDiffs = samples.map((s) => Math.abs(s.diffMs))
    const steadyStart = Math.max(0.8, ${seconds} * 0.4)
    const steadySampleObjs = samples.filter((s) => s.audioT >= steadyStart)
    const steady = steadySampleObjs.map((s) => Math.abs(s.diffMs))
    const sorted = [...steady].sort((a, b) => a - b)
    const percentileOf = (arr, p) => {
      if (!arr.length) return null
      const s = [...arr].sort((a, b) => a - b)
      return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))]
    }
    const avg = (arr) => arr.length ? arr.reduce((sum, v) => sum + v, 0) / arr.length : null
    const lastSamples = samples.filter((s) => s.audioT >= ${seconds} - 1).map((s) => Math.abs(s.diffMs))
    const lastSorted = [...lastSamples].sort((a, b) => a - b)
    const presented = samples.filter((s) => s.presentedDiffMs !== null).map((s) => s.presentedDiffMs)
    const steadyPresented = steadySampleObjs.filter((s) => s.presentedDiffMs !== null).map((s) => s.presentedDiffMs)
    const absPresented = presented.map((v) => Math.abs(v))
    const absSteadyPresented = steadyPresented.map((v) => Math.abs(v))
    window.__r2Result = {
      samples: samples.length,
      rvfcCount: rvfc,
      rafCount: raf,
      videoFrameRate: rvfc / Math.max(0.001, samples[samples.length - 1]?.audioT ?? 1),
      rafRate: raf / Math.max(0.001, samples[samples.length - 1]?.audioT ?? 1),
      audioElapsedSec: samples[samples.length - 1]?.audioT ?? 0,
      videoElapsedSec: lastVideoTime,
      wallElapsedSec: (performance.now() - wallStart) / 1000,
      audioContextState: ctx.state,
      audioContextTime: ctx.currentTime,
      sampleRate: ctx.sampleRate,
      syncCorrections: corrections,
      avgAbsDiffMsAll: avg(allDiffs),
      settledSamples: steady.length,
      settledFromSec: steadyStart,
      avgAbsDiffMsSettled: avg(steady),
      p95AbsDiffMsSettled: percentileOf(steady, 0.95),
      maxAbsDiffMsSettled: sorted.length ? sorted[sorted.length - 1] : null,
      avgAbsDiffMsLastSec: avg(lastSamples),
      maxAbsDiffMsLastSec: lastSorted.length ? lastSorted[lastSorted.length - 1] : null,
      presentedSamples: presented.length,
      presentedAvgDiffMs: avg(presented),
      presentedMaxAbsDiffMs: absPresented.length ? Math.max(...absPresented) : null,
      presentedP95AbsDiffMsSettled: percentileOf(absSteadyPresented, 0.95),
      presentedMaxAbsDiffMsSettled: absSteadyPresented.length ? Math.max(...absSteadyPresented) : null,
      avgPlaybackRateSettled: avg(steadySampleObjs.map((s) => s.rate)),
      videoWidth: video.videoWidth,
      videoHeight: video.videoHeight,
      durationSec: video.duration,
    }
  } catch (err) {
    window.__r2Result = { error: String(err && err.stack || err) }
  }
})()
</script></body></html>`
    const htmlPath = join(tempDir, 'probe.html')
    writeFileSync(htmlPath, html, 'utf8')
    const run = await runElectron(htmlPath)
    const result = {
      kind: 'electron-audio-master-sync-probe',
      timestamp: new Date().toISOString(),
      sourceDurationSec: seconds,
      electron: require('electron/package.json').version,
      syncConfig: {
        thresholdMs: Number(args.thresholdMs ?? 150),
        cooldownSec: Number(args.cooldownSec ?? 2),
        rateGain: Number(args.rateGain ?? 1.5),
        rateRange: [0.94, 1.06],
      },
      htmlUrl: pathToFileURL(htmlPath).href.replace(tempDir, '<temp>'),
      metrics: run.result,
      exitCode: run.exitCode,
    }
    if (args.out) {
      const outPath = resolve(String(args.out))
      writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`)
    }
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    if (run.result?.error) process.exitCode = 1
  } finally {
    try {
      rmSync(tempDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
