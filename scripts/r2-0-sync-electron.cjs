// R2-0 同步原型 Electron 主进程（临时探针，不属于产品 UI）。
const { app, BrowserWindow } = require('electron')

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

async function main() {
  const htmlPath = process.argv[process.argv.length - 1]
  await app.whenReady()
  const win = new BrowserWindow({
    width: 640,
    height: 360,
    show: true,
    backgroundColor: '#000000',
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  const startedAt = Date.now()
  let done = false
  const failTimer = setTimeout(() => {
    if (done) return
    console.log(`R2_0_SYNC_ERROR:${JSON.stringify({ message: 'timeout waiting for probe result' })}`)
    app.exit(2)
  }, 120000)
  await win.loadFile(htmlPath)
  while (!done && Date.now() - startedAt < 120000) {
    await new Promise((resolve) => setTimeout(resolve, 150))
    try {
      const result = await win.webContents.executeJavaScript('window.__r2Result || null')
      if (result) {
        done = true
        clearTimeout(failTimer)
        console.log(`R2_0_SYNC_RESULT:${JSON.stringify(result)}`)
        app.quit()
        return
      }
    } catch {
      /* 页面尚在初始化 */
    }
  }
  if (!done) {
    clearTimeout(failTimer)
    console.log(`R2_0_SYNC_ERROR:${JSON.stringify({ message: 'no result' })}`)
    app.exit(2)
  }
}

main().catch((err) => {
  console.log(`R2_0_SYNC_ERROR:${JSON.stringify({ message: String(err) })}`)
  app.exit(1)
})
