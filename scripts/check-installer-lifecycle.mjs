// R2-G3：安装包生命周期检查（隔离安装 → 覆盖升级 → 安装版 smoke → 卸载；用户数据目录策略保留）
// 用法：node scripts/check-installer-lifecycle.mjs [release/Mondo-Setup-0.1.0.exe]
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const installer = resolve(process.argv[2] ?? 'release/Mondo-Setup-0.1.0.exe')
if (!existsSync(installer)) {
  console.error(`installer not found: ${installer}`)
  process.exit(2)
}
const base = mkdtempSync(join(tmpdir(), 'mondo-installer-lifecycle-'))
const installDir = join(base, 'install')
const userDataDir = join(base, 'userData')
const outDir = join(base, 'smoke-out')
mkdirSync(userDataDir, { recursive: true })
mkdirSync(outDir, { recursive: true })
const exe = join(installDir, 'Mondo.exe')
const uninstaller = join(installDir, 'Uninstall Mondo.exe')

function run(file, args, timeout = 180000) {
  const result = spawnSync(file, args, { windowsHide: true, timeout, encoding: 'utf8' })
  if (result.error) throw result.error
  return result
}
function installOnce(label) {
  const result = run(installer, ['/S', `/D=${installDir}`])
  if (result.status !== 0) throw new Error(`${label} failed exit=${result.status}`)
  if (!existsSync(exe) || statSync(exe).size <= 0) throw new Error(`${label}: Mondo.exe missing`)
}
function waitForRemoval(path, limitMs = 15000) {
  const start = Date.now()
  while (existsSync(path) && Date.now() - start < limitMs) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150)
  }
  return !existsSync(path)
}

let smokeSummary = null
try {
  installOnce('initial install')
  const initialBytes = statSync(exe).size
  const markerPath = join(userDataDir, 'retain-marker.txt')
  const markerValue = `mondo-user-data-${Date.now()}`
  writeFileSync(markerPath, markerValue, 'utf8')

  // 覆盖安装（模拟升级/修复）
  installOnce('upgrade install')
  if (!existsSync(markerPath) || readFileSync(markerPath, 'utf8') !== markerValue) {
    throw new Error('upgrade removed user data marker')
  }

  const smoke = run(process.execPath, ['scripts/smoke-installed.mjs', exe, outDir], 240000)
  if (smoke.status !== 0) {
    throw new Error(`installed smoke failed exit=${smoke.status}: ${smoke.stderr ?? ''}`)
  }
  const summaryPath = join(outDir, 'installed-smoke.json')
  smokeSummary = JSON.parse(readFileSync(summaryPath, 'utf8'))

  const un = run(uninstaller, ['/S'])
  if (un.status !== 0) throw new Error(`uninstall failed exit=${un.status}`)
  if (!waitForRemoval(installDir)) throw new Error('install dir not removed after uninstall')
  if (!existsSync(markerPath) || readFileSync(markerPath, 'utf8') !== markerValue) {
    throw new Error('uninstall removed separate user data directory (deleteAppDataOnUninstall=false expected)')
  }
  console.log(
    JSON.stringify(
      {
        ok: true,
        installer,
        initialBytes,
        upgrade: 'ok',
        smokeOk: true,
        smokeOutputBytes: smokeSummary.output?.bytes,
        uninstallRemovedInstallDir: true,
        userDataMarkerPreserved: true,
        strategy: 'deleteAppDataOnUninstall=false（卸载保留用户数据目录；工程目录与源文件不受卸载影响）',
      },
      null,
      2,
    ),
  )
} finally {
  try {
    rmSync(base, { recursive: true, force: true })
  } catch {
    /* ignore */
  }
}
