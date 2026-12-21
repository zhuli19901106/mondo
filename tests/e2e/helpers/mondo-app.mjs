// R0 真实 Electron E2E 测试夹具：隔离 MONDO_HOME / userData，启动生产构建窗口，收集运行时错误。
import { _electron as electron } from 'playwright-core'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const TEMP_BASE = process.env.MONDO_E2E_TMP || join(process.env.TEMP || tmpdir(), 'opencode')

export function createTestEnv() {
  mkdirSync(TEMP_BASE, { recursive: true })
  const base = mkdtempSync(join(TEMP_BASE, 'mondo-e2e-'))
  const home = join(base, 'home')
  const userData = join(base, 'userData')
  const project = join(base, 'project')
  mkdirSync(home, { recursive: true })
  mkdirSync(userData, { recursive: true })
  return {
    base,
    home,
    userData,
    project,
    cleanup() {
      try {
        rmSync(base, { recursive: true, force: true })
      } catch {
        /* ignore */
      }
    },
  }
}

export async function launchMondo(env) {
  const launchStartedAt = Date.now()
  const envVars = {
    ...process.env,
    MONDO_HOME: env.home,
    MONDO_USER_DATA_DIR: env.userData,
    ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
  }
  delete envVars.ELECTRON_RENDERER_URL
  const app = await electron.launch({
    executablePath: require('electron'),
    args: ['.'],
    cwd: ROOT,
    env: envVars,
    timeout: 45000,
  })

  const consoleMessages = []
  const pageErrors = []
  const dialogs = []
  const attach = (p) => {
    p.on('console', (msg) => {
      const type = msg.type()
      if (type === 'error' || type === 'warning') {
        consoleMessages.push({ type, text: msg.text() })
      }
    })
    p.on('pageerror', (err) => pageErrors.push(String(err)))
    p.on('dialog', async (d) => {
      dialogs.push({ type: d.type(), message: d.message() })
      try {
        await d.accept()
      } catch {
        /* ignore */
      }
    })
  }

  const page = await app.firstWindow({ timeout: 45000 })
  attach(page)
  app.on('window', attach)
  await page.waitForSelector('.menu-bar', { timeout: 45000 })
  const menuReadyMs = Date.now() - launchStartedAt
  await page.waitForSelector('.arrange-view', { timeout: 45000 })
  const arrangeReadyMs = Date.now() - launchStartedAt
  await page.waitForTimeout(400)
  const settledMs = Date.now() - launchStartedAt

  return {
    app,
    page,
    env,
    root: ROOT,
    consoleMessages,
    pageErrors,
    dialogs,
    /** 真实冷启动计时（ms）：从 spawn Electron 到菜单/编曲视图可见及 400ms 稳定后。 */
    metrics: {
      coldStartMs: arrangeReadyMs,
      menuReadyMs,
      arrangeReadyMs,
      settledMs,
    },
    /** 拦截主进程“选择目录/文件”对话框，返回固定路径。 */
    async setOpenDialogPath(target) {
      await app.evaluate(
        ({ dialog }, p) => {
          dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
        },
        target,
      )
    },
    /** 拦截主进程“保存文件”对话框。 */
    async setSaveDialogPath(target) {
      await app.evaluate(
        ({ dialog }, p) => {
          dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })
        },
        target,
      )
    },
    async close() {
      // 测试工程可能未保存（dirty），主进程会在窗口 close 时弹原生保存确认并阻塞；
      // 测试收尾直接强制退出进程，避免对话框挂住 runner。
      // 强制退出不会等 Chromium 后台落盘，先显式 flush DOMStorage（localStorage）再退出，
      // 避免跨重启 Provenance 恢复用例偶发丢数据。
      try {
        await Promise.race([
          app.evaluate(({ BrowserWindow, app: electronApp, session }) => {
            const flush = () => {
              try {
                session.defaultSession.flushStorageData()
              } catch {
                /* ignore */
              }
            }
            flush()
            // 脏工程窗口 close 会弹原生确认阻塞 runner；destroy 跳过 close 事件，
            // 然后走正常 app.quit() 让 Chromium 优雅关闭并确保 localStorage 落盘。
            for (const win of BrowserWindow.getAllWindows()) {
              try {
                win.destroy()
              } catch {
                /* ignore */
              }
            }
            setTimeout(() => {
              try {
                flush()
                electronApp.quit()
              } catch {
                /* ignore */
              }
            }, 120)
          }),
          new Promise((resolve) => setTimeout(resolve, 2000)),
        ])
      } catch {
        /* ignore */
      }
      try {
        await Promise.race([
          app.close(),
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ])
      } catch {
        /* ignore */
      }
      // 兜底：quit 被阻塞/超时时强制退出，避免残留 Electron 进程拖住后续用例。
      try {
        await Promise.race([
          app.evaluate(({ app: electronApp }) => electronApp.exit(0)),
          new Promise((resolve) => setTimeout(resolve, 1000)),
        ])
      } catch {
        /* ignore */
      }
    },
  }
}

export async function waitFor(predicate, timeoutMs = 10000, label = 'condition') {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    try {
      if (predicate()) return
    } catch {
      /* ignore */
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs}ms`)
}

export function attachRuntimeErrorCollection(mondo) {
  const errors = () => [
    ...mondo.pageErrors.map((text) => `pageerror: ${text}`),
    ...mondo.consoleMessages
      .filter((msg) => msg.type === 'error')
      .map((msg) => `console.error: ${msg.text}`),
  ]
  return errors
}
