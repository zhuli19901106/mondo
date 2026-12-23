// R2-G：本地发布验证驱动（跨平台；默认 typecheck + test + audit + build；可选 --full / --installer）
import { spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

const args = new Set(process.argv.slice(2))
if (args.has('--help') || args.has('-h')) {
  console.log(`用法：pnpm verify:release [--full] [--stress] [--installer]
  默认：发布资产预检 → typecheck → test → audit:capabilities → build
  --full：额外运行真实 Electron E2E（test:e2e）
  --stress：额外运行可选长素材/多轨压力测试（test:stress）
  --installer：额外构建 NSIS 安装包（build:installer）`)
  process.exit(0)
}

const requiredAssets = [
  'docs/RELEASE-NOTES.md',
  'docs/RELEASE-CHECKLIST.md',
  'resources/media-tools/LICENSE-NOTICE.txt',
  'resources/media-tools/COPYING-GPL-3.0.txt',
]
for (const asset of requiredAssets) {
  const full = resolve(asset)
  if (!existsSync(full) || statSync(full).size <= 0) {
    console.error(`[verify:release] missing required release asset: ${asset}`)
    process.exit(1)
  }
}
console.log(`[verify:release] release assets ok (${requiredAssets.length})`)

const windows = process.platform === 'win32'
const steps = ['typecheck', 'test', 'audit:capabilities', 'build']
if (args.has('--full')) steps.push('test:e2e')
if (args.has('--stress')) steps.push('test:stress')
if (args.has('--installer')) steps.push('build:installer')

const startedAt = Date.now()
for (const step of steps) {
  console.log(`\n[verify:release] >>> pnpm ${step}`)
  const result = windows
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', `pnpm ${step}`], {
        stdio: 'inherit',
        cwd: resolve(process.cwd()),
      })
    : spawnSync('pnpm', [step], {
        stdio: 'inherit',
        cwd: resolve(process.cwd()),
      })
  if (result.status !== 0) {
    console.error(`\n[verify:release] FAILED at pnpm ${step} (exit ${result.status ?? 'unknown'})`)
    process.exit(result.status ?? 1)
  }
}

if (args.has('--installer')) {
  const installer = resolve('release', 'Mondo-Setup-0.1.0.exe')
  if (!existsSync(installer)) {
    console.error(`[verify:release] installer not found after build: ${installer}`)
    process.exit(1)
  }
  console.log(`\n[verify:release] installer ready: ${installer}`)
  console.log('下一步人工/自动安装 smoke：node scripts/smoke-installed.mjs <安装目录/Mondo.exe>')
}

const seconds = ((Date.now() - startedAt) / 1000).toFixed(1)
console.log(`\n[verify:release] PASS (${steps.join(' → ')}) in ${seconds}s`)
