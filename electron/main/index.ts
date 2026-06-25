import { app, BrowserWindow, ipcMain, dialog, shell, Menu, MenuItemConstructorOptions } from 'electron'
import { join } from 'node:path'
import * as path from 'node:path'
import { promises as fs } from 'node:fs'
import { pathToFileURL } from 'node:url'

const isDev = !app.isPackaged

const MEDIA_EXTENSIONS = new Set(['wav', 'mp3', 'flac', 'ogg', 'm4a'])

let mainWindow: BrowserWindow | null = null
let lastMenuSnapshot = ''
let lastFavorites: string[] = []
let currentProjectDir: string | null = null

function sendMenuAction(action: string, payload?: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('menu:action', action, payload)
  }
}

/**
 * 快照协议：`"id:enabled:checked;id2:1:0;..."`
 * - enabled: "0" = disabled, "1" = enabled（缺省为 1）
 * - checked: "0" = unchecked, "1" = checked（缺省为 0）
 * 仅出现过的 id 会被覆盖；未出现 = enabled 默认 true / checked 默认 false
 */
export interface MenuItemState {
  enabled: boolean
  checked: boolean
}

function parseEnableSnapshot(snapshot: string): Map<string, MenuItemState> {
  const m = new Map<string, MenuItemState>()
  if (!snapshot) return m
  for (const part of snapshot.split(';')) {
    if (!part) continue
    const [id, en, ch] = part.split(':')
    if (!id) continue
    m.set(id, {
      enabled: en !== '0',
      checked: ch === '1',
    })
  }
  return m
}

/** 复用 L6.x 文档：File / Edit / Multitrack / Clip / Effects / Favorites / View / Window / Help */
function buildAppMenu(): void {
  const isMac = process.platform === 'darwin'
  const snap = parseEnableSnapshot(lastMenuSnapshot)
  const isEn = (id: string) => snap.get(id)?.enabled !== false // 默认 enabled
  const isCh = (id: string) => snap.get(id)?.checked === true // 默认 false
  const mkItem = (
    label: string,
    action: string,
    opts: { accelerator?: string; enabled?: boolean; payload?: unknown; type?: 'normal' | 'checkbox' | 'separator'; checked?: boolean } = {},
  ): MenuItemConstructorOptions => ({
    label,
    accelerator: opts.accelerator,
    enabled: opts.enabled ?? isEn(action),
    type: opts.type,
    checked: opts.checked ?? (opts.type === 'checkbox' ? isCh(action) : undefined),
    click: () => sendMenuAction(action, opts.payload),
  })
  const sep: MenuItemConstructorOptions = { type: 'separator' }
  const disabled: MenuItemConstructorOptions = { label: '(待 L6.x 实现)', enabled: false }

  function buildFavoritesSubmenu(): MenuItemConstructorOptions[] {
    if (lastFavorites.length === 0) {
      return [{ label: '(Empty) Add via right-click', enabled: false }]
    }
    const items: MenuItemConstructorOptions[] = []
    for (const favId of lastFavorites) {
      // 拆 "view:zoomIn" → "Zoom In"；让 native 菜单也能直观看到
      const verb = favId.split(':')[1] ?? favId
      const pretty = verb
        .replace(/([A-Z])/g, ' $1')
        .replace(/^./, (s) => s.toUpperCase())
        .trim()
      items.push({
        label: pretty,
        submenu: [
          { label: 'Run', click: () => sendMenuAction(favId) },
          { type: 'separator' },
          {
            label: 'Remove from Favorites',
            click: () => {
              lastFavorites = lastFavorites.filter((x) => x !== favId)
              buildAppMenu()
            },
          },
        ],
      })
    }
    return items
  }

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              sep,
              { role: 'services' as const },
              sep,
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              sep,
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    // ===== File =====
    {
      label: 'File',
      submenu: [
        mkItem('New', 'file:new', { accelerator: 'CmdOrCtrl+N' }),
        mkItem('Open...', 'file:open', { accelerator: 'CmdOrCtrl+O' }),
        {
          label: 'Open Recent',
          submenu: [
            { label: '(由 renderer 渲染)', enabled: false },
            sep,
            { label: '清空最近', click: () => sendMenuAction('file:clearRecent') },
          ],
        },
        sep,
        mkItem('Close', 'file:close'),
        mkItem('Save', 'file:save', { accelerator: 'CmdOrCtrl+S' }),
        mkItem('Save As...', 'file:saveAs', { accelerator: 'CmdOrCtrl+Shift+S' }),
        mkItem('Revert', 'file:revert', { enabled: isEn('file:revert') }),
        sep,
        mkItem('Import Audio File...', 'file:importAudio'),
        mkItem('Import MIDI...', 'file:importMidi'),
        mkItem('Import MusicXML...', 'file:importMusicXml'),
        sep,
        mkItem('Export Selection as WAV...', 'file:exportSelectionWav', { enabled: isEn('file:exportSelectionWav') }),
        mkItem('Bounce to WAV...', 'file:bounceWav', { accelerator: 'CmdOrCtrl+Shift+M', enabled: isEn('file:bounceWav') }),
        mkItem('Export MIDI as SMF...', 'file:exportMidiSmf', { enabled: isEn('file:exportMidiSmf') }),
        mkItem('Export as MusicXML...', 'file:exportMusicXml', { enabled: isEn('file:exportMusicXml') }),
        sep,
        mkItem('Project Settings...', 'file:projectSettings'),
        sep,
        isMac ? { role: 'close' } : { role: 'quit' },
      ],
    },
    // ===== Edit =====
    {
      label: 'Edit',
      submenu: [
        mkItem('Undo', 'edit:undo', { accelerator: 'CmdOrCtrl+Z', enabled: isEn('edit:undo') }),
        mkItem('Redo', 'edit:redo', { accelerator: 'CmdOrCtrl+Shift+Z', enabled: isEn('edit:redo') }),
        sep,
        mkItem('Cut', 'edit:cut', { accelerator: 'CmdOrCtrl+X', enabled: isEn('edit:cut') }),
        mkItem('Copy', 'edit:copy', { accelerator: 'CmdOrCtrl+C', enabled: isEn('edit:copy') }),
        mkItem('Paste', 'edit:paste', { accelerator: 'CmdOrCtrl+V', enabled: isEn('edit:paste') }),
        mkItem('Delete', 'edit:delete', { accelerator: 'Delete', enabled: isEn('edit:delete') }),
        sep,
        mkItem('Duplicate', 'edit:duplicate', { accelerator: 'CmdOrCtrl+D' }),
        mkItem('Select All', 'edit:selectAll', { accelerator: 'CmdOrCtrl+A' }),
        mkItem('Deselect', 'edit:deselect', { accelerator: 'Escape' }),
        sep,
        mkItem('Preferences...', 'edit:preferences'),
      ],
    },
    // ===== Multitrack =====
    {
      label: 'Multitrack',
      submenu: [
        mkItem('Add Audio Track', 'multitrack:addAudio'),
        mkItem('Add MIDI Track', 'multitrack:addMidi'),
        sep,
        mkItem('Delete Track', 'multitrack:delete', { enabled: isEn('multitrack:delete') }),
        mkItem('Rename Track...', 'multitrack:rename'),
        mkItem('Track Color...', 'multitrack:color'),
        sep,
        mkItem('Mute All Tracks', 'multitrack:muteAll', { enabled: isEn('multitrack:muteAll') }),
        mkItem('Unmute All', 'multitrack:unmuteAll', { enabled: isEn('multitrack:unmuteAll') }),
        mkItem('Unsolo All', 'multitrack:unsoloAll', { enabled: isEn('multitrack:unsoloAll') }),
        sep,
        mkItem('Arm for Recording', 'multitrack:arm'),
        mkItem('Track Mixer...', 'multitrack:mixer'),
      ],
    },
    // ===== Clip (阶段 3) =====
    {
      label: 'Clip',
      submenu: [
        mkItem('Rename Clip...', 'clip:rename', { enabled: isEn('clip:rename') }),
        mkItem('Clip Color...', 'clip:color', { enabled: isEn('clip:color') }),
        mkItem('Clip Gain...', 'clip:gain', { enabled: isEn('clip:gain') }),
        mkItem('Clip Properties...', 'clip:properties', { enabled: isEn('clip:properties') }),
        sep,
        mkItem('Split at Playhead', 'clip:splitAtPlayhead', { enabled: isEn('clip:splitAtPlayhead') }),
        mkItem('Split at Selection Edges', 'clip:splitAtSelection', { enabled: isEn('clip:splitAtSelection') }),
        sep,
        mkItem('Group Clips', 'clip:group', { enabled: isEn('clip:group') }),
        mkItem('Ungroup Clips', 'clip:ungroup', { enabled: isEn('clip:ungroup') }),
        sep,
        mkItem('Lock Clip', 'clip:lock', { enabled: isEn('clip:lock') }),
        mkItem('Unlock Clip', 'clip:unlock', { enabled: isEn('clip:unlock') }),
        mkItem('Snap to Zero Crossings', 'clip:snapToZero', { enabled: isEn('clip:snapToZero') }),
      ],
    },
    // ===== Effects (阶段 4) =====
    {
      label: 'Effects',
      submenu: [
        mkItem('Add Gain', 'effects:addGain'),
        mkItem('Add Pan', 'effects:addPan'),
        mkItem('Add Invert Phase', 'effects:addInvertPhase'),
        sep,
        mkItem('Bypass All', 'effects:bypassAll', { enabled: isEn('effects:bypassAll') }),
        mkItem('Remove All', 'effects:removeAll', { enabled: isEn('effects:removeAll') }),
        sep,
        mkItem('Toggle Effect Rack', 'effects:toggleRack'),
      ],
    },
    // ===== Transport (L8.1) =====
    {
      label: 'Transport',
      submenu: [
        {
          label: 'Tempo',
          submenu: [
            mkItem('60 BPM',  'transport:setTempo', { payload: 60 }),
            mkItem('80 BPM',  'transport:setTempo', { payload: 80 }),
            mkItem('100 BPM', 'transport:setTempo', { payload: 100 }),
            mkItem('120 BPM', 'transport:setTempo', { payload: 120 }),
            mkItem('140 BPM', 'transport:setTempo', { payload: 140 }),
            mkItem('160 BPM', 'transport:setTempo', { payload: 160 }),
          ],
        },
        {
          label: 'Time Signature',
          submenu: [
            mkItem('4/4', 'transport:setTimeSig-4/4', { type: 'checkbox' }),
            mkItem('3/4', 'transport:setTimeSig-3/4', { type: 'checkbox' }),
            mkItem('6/8', 'transport:setTimeSig-6/8', { type: 'checkbox' }),
            mkItem('7/8', 'transport:setTimeSig-7/8', { type: 'checkbox' }),
          ],
        },
        {
          label: 'Key',
          submenu: [
            // Major
            mkItem('C Major',  'transport:setKey-C-major',  { type: 'checkbox' }),
            mkItem('G Major',  'transport:setKey-G-major',  { type: 'checkbox' }),
            mkItem('D Major',  'transport:setKey-D-major',  { type: 'checkbox' }),
            mkItem('A Major',  'transport:setKey-A-major',  { type: 'checkbox' }),
            mkItem('E Major',  'transport:setKey-E-major',  { type: 'checkbox' }),
            mkItem('B Major',  'transport:setKey-B-major',  { type: 'checkbox' }),
            mkItem('F# Major', 'transport:setKey-F#-major', { type: 'checkbox' }),
            sep,
            // Minor
            mkItem('A Minor', 'transport:setKey-A-minor', { type: 'checkbox' }),
            mkItem('E Minor', 'transport:setKey-E-minor', { type: 'checkbox' }),
            mkItem('B Minor', 'transport:setKey-B-minor', { type: 'checkbox' }),
            mkItem('D Minor', 'transport:setKey-D-minor', { type: 'checkbox' }),
            mkItem('G Minor', 'transport:setKey-G-minor', { type: 'checkbox' }),
          ],
        },
        sep,
        mkItem('Toggle Metronome', 'transport:toggleMetronome', {
          accelerator: 'M',
          type: 'checkbox',
          checked: isCh('transport:toggleMetronome'),
        }),
      ],
    },
    // ===== Favorites (阶段 5) =====
    {
      label: 'Favorites',
      submenu: buildFavoritesSubmenu(),
    },
    // ===== View (阶段 5) =====
    {
      label: 'View',
      submenu: [
        mkItem('Zoom In', 'view:zoomIn', { accelerator: 'Ctrl+=', enabled: isEn('view:zoomIn') }),
        mkItem('Zoom Out', 'view:zoomOut', { accelerator: 'Ctrl+-', enabled: isEn('view:zoomOut') }),
        mkItem('Zoom to Fit', 'view:zoomFit', { accelerator: 'Ctrl+0' }),
        mkItem('Zoom to Selection', 'view:zoomSelection', { accelerator: 'Ctrl+Shift+0', enabled: isEn('view:zoomSelection') }),
        sep,
        {
          label: 'Snapping',
          submenu: [
            mkItem('Snap to Grid', 'view:snapGrid', { accelerator: 'Shift+G', type: 'checkbox' }),
            mkItem('Snap to Clip Edges', 'view:snapClipEdges', { accelerator: 'Shift+E', type: 'checkbox' }),
            mkItem('Snap to Playhead', 'view:snapPlayhead', { accelerator: 'Shift+P', type: 'checkbox' }),
          ],
        },
        sep,
        {
          label: 'Show / Hide',
          submenu: [
            mkItem('Time Ruler', 'view:showTimeRuler', { type: 'checkbox' }),
            mkItem('Mini-map', 'view:showMiniMap', { type: 'checkbox' }),
            mkItem('Track Header Details', 'view:showHeaderDetails', { type: 'checkbox' }),
            mkItem('Media Browser', 'view:showMediaBrowser', { type: 'checkbox' }),
            mkItem('Level Meters', 'view:showLevelMeters', { type: 'checkbox' }),
          ],
        },
        {
          label: 'Track Height',
          submenu: [
            mkItem('Small', 'view:trackHeightS', { type: 'checkbox' }),
            mkItem('Medium', 'view:trackHeightM', { type: 'checkbox' }),
            mkItem('Large', 'view:trackHeightL', { type: 'checkbox' }),
          ],
        },
        sep,
        {
          label: 'View Mode',
          submenu: [
            mkItem('Arrange', 'view:switchArrange', { type: 'checkbox' }),
            mkItem('Detail', 'view:switchDetail', { type: 'checkbox' }),
            mkItem('Mixer', 'view:switchMixer', { type: 'checkbox' }),
          ],
        },
        sep,
        mkItem('Toggle Reverb Bus', 'reverbBus:toggle'),
      ],
    },
    // ===== Window (L6.6) =====
    {
      label: 'Window',
      submenu: [
        mkItem('New Project Window', 'window:new', { accelerator: 'CmdOrCtrl+Shift+N' }),
        mkItem('Close Window', 'window:close', { accelerator: 'CmdOrCtrl+W', enabled: BrowserWindow.getAllWindows().length > 1 }),
        sep,
        { role: 'minimize' },
        mkItem('Toggle Full Screen', 'window:fullscreen'),
        isDev
          ? mkItem('Toggle DevTools', 'window:devtools', { accelerator: 'CmdOrCtrl+Shift+I' })
          : { type: 'separator' as const },
      ],
    },
    // ===== Help (L6.6) =====
    {
      label: 'Help',
      submenu: [
        mkItem('Documentation', 'help:documentation'),
        mkItem('Shortcuts', 'help:shortcuts'),
        sep,
        mkItem('About Mondo', 'help:about'),
        mkItem('Open Logs Folder', 'help:openLogs'),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function createProjectWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#1a1d23',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  win.on('ready-to-show', () => {
    win.show()
  })

  win.on('closed', () => {
    // 引用失效：让 mainWindow 指向剩余窗口的第一个
    if (mainWindow === win) {
      mainWindow = BrowserWindow.getAllWindows()[0] ?? null
    }
    // 关闭后刷新 Window 菜单的 enable（Close Window 项）
    buildAppMenu()
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  if (isDev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
  return win
}

app.whenReady().then(() => {
  buildAppMenu()

  mainWindow = createProjectWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createProjectWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// ===== IPC handlers =====

ipcMain.handle('dialog:openWav', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Open WAV file',
    properties: ['openFile'],
    filters: [
      { name: 'Audio', extensions: ['wav', 'mp3', 'flac', 'ogg', 'm4a'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })

  if (result.canceled || result.filePaths.length === 0) {
    return null
  }

  const filePath = result.filePaths[0]
  const stat = await fs.stat(filePath)
  return {
    filePath,
    fileName: filePath.split(/[\\/]/).pop() ?? filePath,
    size: stat.size,
    fileUrl: pathToFileURL(filePath).toString(),
  }
})

ipcMain.handle('fs:readFile', async (_event, filePath: string) => {
  const buffer = await fs.readFile(filePath)
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength)
})

ipcMain.handle('dialog:pickProjectDirectory', async (_event, mode: 'save' | 'open') => {
  if (mode === 'save') {
    const result = await dialog.showOpenDialog({
      title: 'Choose folder to save project into',
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Save Here',
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  } else {
    const result = await dialog.showOpenDialog({
      title: 'Open .mondo-project folder',
      properties: ['openDirectory'],
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  }
})

interface MediaBufferPayload {
  mediaId: string
  name: string
  buffer: ArrayBuffer
}

ipcMain.handle(
  'project:save',
  async (_event, dirPath: string, projectJson: string, mediaBuffers: MediaBufferPayload[]) => {
    currentProjectDir = dirPath
    const mediaDir = join(dirPath, 'media')
    await fs.mkdir(mediaDir, { recursive: true })
    const tmpJson = join(dirPath, 'project.json.tmp')
    const finalJson = join(dirPath, 'project.json')
    await fs.writeFile(tmpJson, projectJson, 'utf8')
    await fs.rename(tmpJson, finalJson)
    for (const m of mediaBuffers) {
      const target = join(mediaDir, `${m.mediaId}.wav`)
      const buf = Buffer.from(m.buffer)
      await fs.writeFile(target, buf)
    }
    return { ok: true, dirPath }
  },
)

ipcMain.handle('project:load', async (_event, dirPath: string) => {
  currentProjectDir = dirPath
  const jsonPath = join(dirPath, 'project.json')
  const raw = await fs.readFile(jsonPath, 'utf8')
  const projectJson = JSON.parse(raw)
  const mediaDir = join(dirPath, 'media')
  const mediaFiles: { mediaId: string; name: string; buffer: ArrayBuffer }[] = []
  let entries: string[] = []
  try {
    entries = await fs.readdir(mediaDir)
  } catch {
    entries = []
  }
  for (const entry of entries) {
    const ext = entry.split('.').pop()?.toLowerCase() ?? ''
    if (!MEDIA_EXTENSIONS.has(ext)) continue
    const mediaId = entry.replace(/\.[^.]+$/, '')
    const full = join(mediaDir, entry)
    const buf = await fs.readFile(full)
    mediaFiles.push({
      mediaId,
      name: entry,
      buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    })
  }
  return { projectJson, mediaFiles }
})

ipcMain.handle('fs:listMedia', async (_event, dirPath: string) => {
  let entries: string[] = []
  try {
    entries = await fs.readdir(dirPath)
  } catch {
    return []
  }
  const results: { name: string; path: string; size: number; mtimeMs: number }[] = []
  for (const name of entries) {
    const ext = name.split('.').pop()?.toLowerCase() ?? ''
    if (!MEDIA_EXTENSIONS.has(ext)) continue
    const full = join(dirPath, name)
    try {
      const stat = await fs.stat(full)
      if (stat.isFile()) {
        results.push({ name, path: full, size: stat.size, mtimeMs: stat.mtimeMs })
      }
    } catch {
      // skip
    }
  }
  return results
})

ipcMain.handle('app:setDirty', () => {
  // Renderer is the source of truth; this is a notification hook for future use.
  return true
})

ipcMain.handle('app:setTitle', (_event, title: string) => {
  if (mainWindow) mainWindow.setTitle(title)
  return true
})

// ===== L5 IPC =====

ipcMain.handle('dialog:saveWav', async (_event, defaultName: string) => {
  const result = await dialog.showSaveDialog({
    title: 'Save WAV',
    defaultPath: defaultName.endsWith('.wav') ? defaultName : `${defaultName}.wav`,
    filters: [{ name: 'WAV', extensions: ['wav'] }],
  })
  if (result.canceled || !result.filePath) return null
  return result.filePath
})

ipcMain.handle('dialog:openMusicXml', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Open MusicXML',
    properties: ['openFile'],
    filters: [
      { name: 'MusicXML', extensions: ['xml', 'musicxml', 'mxl'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]
  // .mxl 是 zip 压缩的 MusicXML；本版本不支持
  if (filePath.toLowerCase().endsWith('.mxl')) {
    throw new Error('.mxl (compressed MusicXML) is not supported in this version')
  }
  const buf = await fs.readFile(filePath, 'utf8')
  return { filePath, fileName: filePath.split(/[\\/]/).pop() ?? filePath, content: buf }
})

ipcMain.handle('dialog:saveMusicXml', async (_event, defaultName: string) => {
  const result = await dialog.showSaveDialog({
    title: 'Save MusicXML',
    defaultPath: defaultName.endsWith('.xml') ? defaultName : `${defaultName}.xml`,
    filters: [
      { name: 'MusicXML', extensions: ['xml', 'musicxml'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (result.canceled || !result.filePath) return null
  return result.filePath
})

ipcMain.handle('fs:writeFile', async (_event, filePath: string, contents: string | ArrayBuffer) => {
  if (typeof contents === 'string') {
    await fs.writeFile(filePath, contents, 'utf8')
  } else {
    await fs.writeFile(filePath, Buffer.from(contents))
  }
  return true
})

ipcMain.handle('fs:readFileBytes', async (_event, filePath: string) => {
  const buf = await fs.readFile(filePath)
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
})

// ===== L6 IPC =====

ipcMain.handle('dialog:openMidi', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Open MIDI file',
    properties: ['openFile'],
    filters: [
      { name: 'MIDI', extensions: ['mid', 'midi'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]
  const buf = await fs.readFile(filePath)
  return {
    filePath,
    fileName: filePath.split(/[\\/]/).pop() ?? filePath,
    bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
  }
})

ipcMain.handle('dialog:saveMidi', async (_event, defaultName: string) => {
  const result = await dialog.showSaveDialog({
    title: 'Save MIDI file',
    defaultPath: defaultName.endsWith('.mid') ? defaultName : `${defaultName}.mid`,
    filters: [
      { name: 'MIDI', extensions: ['mid', 'midi'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (result.canceled || !result.filePath) return null
  return result.filePath
})

/** renderer 推送的菜单 enable 快照，main 据此 rebuild menu */
ipcMain.handle('menu:setEnableSnapshot', async (_event, snapshot: string) => {
  if (snapshot === lastMenuSnapshot) return false
  lastMenuSnapshot = snapshot
  buildAppMenu()
  return true
})

ipcMain.handle('menu:setFavorites', async (_event, ids: string[]) => {
  if (!Array.isArray(ids)) return false
  const same =
    ids.length === lastFavorites.length && ids.every((x, i) => x === lastFavorites[i])
  if (same) return false
  lastFavorites = ids.slice()
  buildAppMenu()
  return true
})

// ===== L6.6 Window / Help IPC =====

ipcMain.handle('window:newProject', async () => {
  createProjectWindow()
  // 多窗口后 Window 菜单 enable 需刷新
  buildAppMenu()
  return true
})

ipcMain.handle('window:close', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (win) win.close()
  return true
})

ipcMain.handle('shell:openLogs', async () => {
  const dir = join(app.getPath('userData'), 'logs')
  await fs.mkdir(dir, { recursive: true })
  await shell.openPath(dir)
  return true
})

ipcMain.handle('app:getVersions', async () => {
  return {
    app: app.getVersion(),
    electron: process.versions.electron ?? 'unknown',
    node: process.versions.node ?? 'unknown',
    builtAt: new Date().toISOString(),
  }
})

ipcMain.handle('window:devtools', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (win) win.webContents.toggleDevTools()
  return true
})

// ===== L7 Instruments =====
ipcMain.handle('instruments:openSf2', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Open SoundFont',
    properties: ['openFile'],
    filters: [
      { name: 'SoundFont', extensions: ['sf2'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]!
  const name = filePath.split(/[\\/]/).pop() ?? filePath
  return { path: filePath, name }
})

ipcMain.handle('instruments:readSf2', async (_event, absPath: string) => {
  const buf = await fs.readFile(absPath)
  // 返回 ArrayBuffer 视图的 bytes
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
})

// ===== L7 Loops =====
async function copyLoopToProject(absPath: string, projectDir: string, kind: 'audio' | 'midi'): Promise<string> {
  const loopsDir = path.join(projectDir, 'media', 'loops')
  await fs.mkdir(loopsDir, { recursive: true })
  const base = path.basename(absPath)
  let dest = path.join(loopsDir, base)
  // 避免覆盖
  let i = 1
  while (true) {
    try {
      await fs.access(dest)
      const ext = path.extname(base)
      const stem = base.slice(0, base.length - ext.length)
      dest = path.join(loopsDir, `${stem}_${i}${ext}`)
      i++
    } catch {
      break
    }
  }
  await fs.copyFile(absPath, dest)
  return path.relative(projectDir, dest)
}

ipcMain.handle('loops:importAudio', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!currentProjectDir) return null
  const result = await dialog.showOpenDialog(win!, {
    title: 'Import Audio Loop',
    properties: ['openFile'],
    filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'ogg', 'flac'] }],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]!
  const name = path.basename(filePath)
  const relPath = await copyLoopToProject(filePath, currentProjectDir, 'audio')
  return { path: relPath, name, kind: 'audio' as const }
})

ipcMain.handle('loops:importMidi', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (!currentProjectDir) return null
  const result = await dialog.showOpenDialog(win!, {
    title: 'Import MIDI Loop',
    properties: ['openFile'],
    filters: [{ name: 'MIDI', extensions: ['mid', 'midi'] }],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]!
  const name = path.basename(filePath)
  const relPath = await copyLoopToProject(filePath, currentProjectDir, 'midi')
  return { path: relPath, name, kind: 'midi' as const }
})

