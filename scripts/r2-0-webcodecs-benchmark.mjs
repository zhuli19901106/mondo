// R2-0：探测 Electron 内置 WebCodecs 编码能力（用于与 FFmpeg frame-pipe 基准对比选型）。
// 用法：node scripts/r2-0-webcodecs-benchmark.mjs [--out file.json]

import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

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

function runElectronProbe(htmlPath) {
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
      rejectRun(new Error(`WebCodecs probe timed out: ${stderr.slice(-1000)}`))
    }, 30_000)
    child.once('error', (err) => {
      clearTimeout(timer)
      rejectRun(err)
    })
    child.once('close', (code) => {
      clearTimeout(timer)
      const match = /R2_0_SYNC_RESULT:(\{.*\})/.exec(stdout)
      if (match) {
        resolveRun({ result: JSON.parse(match[1]), exitCode: code })
        return
      }
      rejectRun(new Error(`WebCodecs probe failed (exit ${code}): ${stderr.slice(-1000)}\n${stdout.slice(-1000)}`))
    })
  })
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const tempDir = mkdtempSync(join(tmpdir(), 'mondo-r2-webcodecs-'))
  try {
    const html = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<script>
(async () => {
  const out = {
    userAgent: navigator.userAgent,
    secureContext: window.isSecureContext,
    hasVideoEncoder: typeof VideoEncoder !== 'undefined',
    hasAudioEncoder: typeof AudioEncoder !== 'undefined',
    hasVideoDecoder: typeof VideoDecoder !== 'undefined',
    video: [],
    audio: [],
  }
  try {
    const videoCodecs = [
      ['avc1.42E01E', 'baseline'],
      ['avc1.4D401F', 'main'],
      ['avc1.640028', 'high'],
      ['vp8', 'vp8'],
      ['vp09.00.40.08', 'vp9'],
      ['av01.0.04M.08', 'av1'],
    ]
    for (const [codec, label] of videoCodecs) {
      for (const hardwareAcceleration of ['no-preference', 'prefer-software', 'prefer-hardware']) {
        if (!out.hasVideoEncoder) continue
        try {
          const base = { codec, width: 1920, height: 1080, bitrate: 8_000_000, framerate: 30 }
          if (codec.startsWith('avc1')) base.avc = { format: 'avc' }
          const res = await VideoEncoder.isConfigSupported({ ...base, hardwareAcceleration })
          out.video.push({ codec, label, hardwareAcceleration, supported: !!res.supported })
        } catch (err) {
          out.video.push({ codec, label, hardwareAcceleration, supported: false, error: String(err) })
        }
      }
    }
    for (const codec of ['mp4a.40.2', 'opus']) {
      for (const hardwareAcceleration of ['no-preference', 'prefer-software']) {
        if (!out.hasAudioEncoder) continue
        try {
          const res = await AudioEncoder.isConfigSupported({
            codec,
            sampleRate: 48000,
            numberOfChannels: 2,
            bitrate: 192_000,
            hardwareAcceleration,
          })
          out.audio.push({ codec, hardwareAcceleration, supported: !!res.supported })
        } catch (err) {
          out.audio.push({ codec, hardwareAcceleration, supported: false, error: String(err) })
        }
      }
    }
    window.__r2Result = out
  } catch (err) {
    window.__r2Result = { error: String(err && err.stack || err) }
  }
})()
</script></body></html>`
    const htmlPath = join(tempDir, 'webcodecs-probe.html')
    writeFileSync(htmlPath, html, 'utf8')
    const run = await runElectronProbe(htmlPath)
    const result = {
      kind: 'electron-webcodecs-capability-probe',
      timestamp: new Date().toISOString(),
      electron: require('electron/package.json').version,
      result: run.result,
      exitCode: run.exitCode,
    }
    if (args.out) {
      writeFileSync(resolve(String(args.out)), `${JSON.stringify(result, null, 2)}\n`)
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
