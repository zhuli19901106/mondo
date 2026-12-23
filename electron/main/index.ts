import { app, BrowserWindow, desktopCapturer, ipcMain, dialog, shell, Menu, MenuItemConstructorOptions, screen, protocol, session } from 'electron'
import { join } from 'node:path'
import * as path from 'node:path'
import { existsSync, mkdirSync, rmSync, promises as fs } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  addRecentProject,
  clearRecentProjects,
  removeRecentProject,
  getUserState,
  mondoHomeDir,
  setLastProject,
  setUserSettings,
  setWindowStateSync,
} from './userStore'
import type { MondoWindowState, RecentProjectEntry, ProjectTreeEntry } from '../../src/api/mondoApi'
import type {
  AdoptExtractedAudioOptions,
  ExtractEmbeddedAudioOptions,
  ImportVisualMediaRequest,
  MediaJobOperation,
  MediaJobProgressEvent,
  MediaProxyOptions,
  MediaThumbnailOptions,
  MediaToolchainInfo,
  MediaCacheClearResult,
  MediaCacheStats,
  MediaCacheTarget,
  ProjectMediaAsset,
  ResolveProjectMediaResult,
} from '../../src/api/mediaApi'
import { getMediaToolVersions, resolveMediaToolPaths } from './mediaToolchain'
import type { SourceMedia } from '../../src/video/model'
import { createDefaultLegacyRootResolver, MediaProtocolRegistry } from './mediaProtocol'
import { isAbortError, MediaLibraryService } from './mediaLibrary'
import { cleanupStaleExportDirs, VideoExportManager } from './videoExport'
import type { ExportFfmpegPlan } from '../../src/video/exportContract'
import type { VideoExportStartRequest } from '../../src/api/videoExportApi'
import { METRONOME_SOUNDS } from '../../src/audio/Metronome'
import { registerAiIpc } from './aiIpc'
import { registerSpeechIpc } from './speechIpc'
import { registerMp3Ipc } from './mp3Encode'
import { registerAiSessionsIpc } from './aiSessions'
import { registerSkillsIpc } from './skills'
import { getCurrentProjectDir, setCurrentProjectDir } from './projectDir'
import { decideMidiPermission } from './midiPermission'
import { selectLoopbackStreams } from './displayMedia'
import { appendErrorRecord, errorLogDir, errorLogFilePath } from './errorLog'

const isDev = !app.isPackaged

// R0：自动化/E2E 隔离 userData（localStorage、窗口状态、日志等），不影响真实 ~/.mondo 用户数据。
if (process.env['MONDO_USER_DATA_DIR']) {
  const dir = process.env['MONDO_USER_DATA_DIR']
  mkdirSync(dir, { recursive: true })
  app.setPath('userData', dir)
}

// R0-Y / R0.8 异常退出与错误记录：主进程未捕获异常/Promise 拒绝及子进程崩溃写入
// <userData>/logs/errors.log；日志组件自身失败不影响应用继续运行。
function recordMainError(kind: string, detail: unknown, extra?: Record<string, unknown>): void {
  appendErrorRecord(app.getPath('userData'), kind, detail, extra)
}
process.on('uncaughtException', (err) => {
  recordMainError('uncaughtException', err)
  console.error('[mondo] uncaughtException:', err)
})
process.on('unhandledRejection', (reason) => {
  recordMainError('unhandledRejection', reason)
  console.error('[mondo] unhandledRejection:', reason)
})
app.on('render-process-gone', (_event, contents, details) => {
  recordMainError('render-process-gone', details.reason, {
    exitCode: details.exitCode,
    webContentsId: contents.id,
  })
})
app.on('child-process-gone', (_event, details) => {
  recordMainError('child-process-gone', details.reason, {
    processType: details.type,
    exitCode: details.exitCode,
  })
})

// 本地预览音频通过自定义协议提供，避免 dev（http://localhost）页面直接读 file:// 被 Chromium 拦截。
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'mondo-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

registerAiIpc()
registerSpeechIpc()
registerMp3Ipc()
registerAiSessionsIpc()
registerSkillsIpc()

const MEDIA_EXTENSIONS = new Set(['wav', 'mp3', 'flac', 'ogg', 'm4a'])

let mainWindow: BrowserWindow | null = null
let lastMenuSnapshot = ''
let lastFavorites: string[] = []
let lastRecent: RecentProjectEntry[] = []
let midiInputEnabled = true
let mediaProtocol: MediaProtocolRegistry | null = null
let mediaLibrary: MediaLibraryService | null = null
const videoExports = new VideoExportManager()
const activeMediaJobs = new Map<string, AbortController>()
const dirtyWindowIds = new Set<number>()

function requireMediaLibrary(): MediaLibraryService {
  if (!mediaLibrary) throw new Error('媒体服务尚未初始化')
  return mediaLibrary
}

interface MediaJobSender {
  isDestroyed(): boolean
  send(channel: string, ...args: unknown[]): void
}

async function runMediaJob<T>(
  sender: MediaJobSender,
  jobId: string | undefined,
  runner: (task: {
    signal: AbortSignal
    onProgress: (event: MediaJobProgressEvent) => void
  }) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  if (jobId) {
    const previous = activeMediaJobs.get(jobId)
    if (previous) previous.abort()
    activeMediaJobs.set(jobId, controller)
  }
  const onProgress = (event: MediaJobProgressEvent): void => {
    if (sender.isDestroyed()) return
    sender.send('media:jobProgress', jobId && !event.jobId ? { ...event, jobId } : event)
  }
  try {
    return await runner({ signal: controller.signal, onProgress })
  } catch (err) {
    if (isAbortError(err)) throw new Error('操作已取消')
    throw err
  } finally {
    if (jobId && activeMediaJobs.get(jobId) === controller) activeMediaJobs.delete(jobId)
  }
}

function sendMenuAction(action: string, payload?: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('menu:action', action, payload)
  }
}

function notifyMidiPermissionChanged(enabled: boolean): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('midi:permission-changed', enabled)
  }
}

/** 显式 Web MIDI 权限策略：仅允许非 SysEx MIDI，且受用户偏好开关控制；其他权限保持默认允许。 */
function installMidiPermissionPolicy(): void {
  const ses = session.defaultSession
  ses.setPermissionCheckHandler((_webContents, permission) => {
    const decision = decideMidiPermission(permission, midiInputEnabled)
    if (decision === 'not-midi') return true
    return decision === 'allow'
  })
  ses.setPermissionRequestHandler((_webContents, permission, callback) => {
    const decision = decideMidiPermission(permission, midiInputEnabled)
    if (decision === 'not-midi') {
      callback(true)
      return
    }
    callback(decision === 'allow')
  })
}

/**
 * Windows 系统内录（Stereo Mix 式回环）：
 * 渲染进程 Recorder(source:'system') 调 getDisplayMedia 时，返回主屏视频源并附带系统音频回环。
 * 仅 Windows Electron 支持 audio:'loopback'；其他平台由 Recorder 回退到 Stereo Mix 输入设备。
 */
function installSystemAudioLoopbackPolicy(): void {
  if (process.platform !== 'win32') return
  const ses = session.defaultSession
  ses.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1, height: 1 },
      })
      callback(selectLoopbackStreams(sources, process.platform))
    } catch {
      callback({})
    }
  })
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

  function buildRecentSubmenu(): MenuItemConstructorOptions[] {
    if (lastRecent.length === 0) {
      return [{ label: '（无最近工程）', enabled: false }]
    }
    const items: MenuItemConstructorOptions[] = lastRecent.slice(0, 10).map((project) => ({
      label: `${project.name}  —  ${path.dirname(project.path)}`,
      click: () => sendMenuAction('file:openPath', project.path),
    }))
    items.push(
      { type: 'separator' },
      {
        label: '清空最近',
        click: () => {
          void clearRecentProjects().then((state) => {
            lastRecent = state.recent
            buildAppMenu()
          })
        },
      },
    )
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
          submenu: buildRecentSubmenu(),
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
        mkItem('Export Audio...', 'file:exportAudio', { enabled: isEn('file:exportAudio') }),
        mkItem('Export Selection as WAV...', 'file:exportSelectionWav', { enabled: isEn('file:exportSelectionWav') }),
        mkItem('Bounce to WAV...', 'file:bounceWav', { accelerator: 'CmdOrCtrl+Shift+M', enabled: isEn('file:bounceWav') }),
        mkItem('Bounce to MP3...', 'file:bounceMp3', { enabled: isEn('file:bounceMp3') }),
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
        sep,
        {
          label: 'Metronome',
          submenu: [
            mkItem('Enable Metronome', 'transport:toggleMetronome', {
              accelerator: 'Shift+M',
              type: 'checkbox',
              checked: isCh('transport:toggleMetronome'),
            }),
            mkItem('Mute Metronome', 'transport:toggleMetronomeMute', {
              accelerator: 'M',
              type: 'checkbox',
              checked: isCh('transport:toggleMetronomeMute'),
              enabled: isEn('transport:toggleMetronomeMute'),
            }),
            mkItem('Edit Pattern...', 'metronome:editPattern'),
            {
              label: 'Change Sound',
              submenu: METRONOME_SOUNDS.map((sound) => ({
                label: sound.label,
                type: 'checkbox' as const,
                checked: isCh(`metronome:sound:${sound.id}`),
                click: () => sendMenuAction(`metronome:sound:${sound.id}`),
              })),
            },
          ],
        },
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
        mkItem('Render MIDI Clip to Audio', 'clip:renderMidiToAudio', { enabled: isEn('clip:renderMidiToAudio') }),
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
            mkItem('Score', 'view:switchScore', { type: 'checkbox' }),
            mkItem('Performance', 'view:switchPerformance', { type: 'checkbox' }),
            mkItem('Detail', 'view:switchDetail', { type: 'checkbox' }),
          ],
        },
        sep,
        mkItem('Toggle Reverb Bus', 'reverbBus:toggle'),
      ],
    },
    // ===== Assistant =====
    {
      label: 'Assistant',
      submenu: [
        mkItem('Open / Close Assistant', 'assistant:toggle', {
          accelerator: 'CmdOrCtrl+Shift+A',
        }),
        mkItem('Model API Settings...', 'assistant:settings'),
        mkItem('Clear Conversation', 'assistant:clear'),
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
        mkItem('Open ~/.mondo Folder', 'help:openUserData'),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function windowBoundsFromState(
  saved: MondoWindowState | null,
): { x?: number; y?: number; width: number; height: number; maximized: boolean } {
  if (!saved) return { width: 1440, height: 900, maximized: false }
  const width = Math.max(1024, Math.min(saved.width, 10000))
  const height = Math.max(640, Math.min(saved.height, 10000))
  let x = saved.x
  let y = saved.y
  if (typeof x === 'number' && typeof y === 'number') {
    const display = screen.getDisplayMatching({ x, y, width, height })
    const area = display.workArea
    const visibleW = Math.min(x + width, area.x + area.width) - Math.max(x, area.x)
    const visibleH = Math.min(y + height, area.y + area.height) - Math.max(y, area.y)
    // 显示器拔掉 / 分辨率变化后，别把窗口恢复到屏幕外
    if (visibleW < 200 || visibleH < 120) {
      x = undefined
      y = undefined
    }
  } else {
    x = undefined
    y = undefined
  }
  return { x, y, width, height, maximized: saved.maximized }
}

/** 解析应用图标：开发/构建产物从项目 resources 读取，打包后兼容 process.resourcesPath。 */
function resolveAppIcon(): string | undefined {
  const candidates = [
    join(__dirname, '../../resources/icon.png'),
    join(process.resourcesPath ?? '', 'icon.png'),
    join(process.resourcesPath ?? '', 'app.asar.unpacked/resources/icon.png'),
  ].filter((p) => p.length > 0 && !p.startsWith('icon.png'))
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return candidate
    } catch {
      // ignore
    }
  }
  return undefined
}

function createProjectWindow(savedWindow: MondoWindowState | null = null): BrowserWindow {
  const bounds = windowBoundsFromState(savedWindow)
  const icon = resolveAppIcon()
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#1a1d23',
    icon: icon ?? undefined,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  if (bounds.maximized) win.maximize()

  const windowId = win.webContents.id

  const persistWindowState = () => {
    if (win.isDestroyed()) return
    const normal = win.getNormalBounds()
    setWindowStateSync({
      x: normal.x,
      y: normal.y,
      width: normal.width,
      height: normal.height,
      maximized: win.isMaximized(),
    })
  }

  win.on('ready-to-show', () => {
    win.show()
  })

  win.on('close', (e) => {
    persistWindowState()
    if (!dirtyWindowIds.has(windowId)) return
    e.preventDefault()
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['不保存，直接退出', '取消'],
      defaultId: 1,
      cancelId: 1,
      title: '未保存的修改',
      message: '当前工程还有未保存的修改。',
      detail: '直接退出会丢失这些修改。你可以取消，回到工程里保存。',
    })
    if (choice === 0) {
      dirtyWindowIds.delete(windowId)
      win.destroy()
    }
  })

  win.on('closed', () => {
    dirtyWindowIds.delete(windowId)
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

app.whenReady().then(async () => {
  const icon = resolveAppIcon()
  if (process.platform === 'darwin' && icon && app.dock) app.dock.setIcon(icon)
  const userState = await getUserState()
  lastRecent = userState.recent
  midiInputEnabled = userState.settings.midiInputEnabled !== false
  installMidiPermissionPolicy()
  installSystemAudioLoopbackPolicy()
  buildAppMenu()

  const registry = new MediaProtocolRegistry({
    resolveLegacyRoot: createDefaultLegacyRootResolver(() => {
      const projectDir = getCurrentProjectDir()
      return {
        rendersRoot: projectDir
          ? path.join(projectDir, 'renders')
          : path.join(app.getPath('temp'), 'mondo-previews'),
        tempRoot: path.join(app.getPath('temp'), 'mondo-previews'),
      }
    }),
  })
  mediaProtocol = registry
  mediaLibrary = new MediaLibraryService({
    userDataDir: app.getPath('userData'),
    getProjectDir: getCurrentProjectDir,
    protocol: registry,
    cacheLimitBytes:
      (typeof userState.settings.mediaCacheLimitMb === 'number'
        ? userState.settings.mediaCacheLimitMb
        : 2048) *
      1024 *
      1024,
  })
  protocol.handle('mondo-media', async (request) => registry.handle(request))
  void mediaLibrary
    .cleanupStaleFiles()
    .catch((err) => console.warn('[mondo] 清理过期媒体暂存失败:', err))
  void cleanupStaleExportDirs().catch((err) =>
    console.warn('[mondo] 清理过期导出临时目录失败:', err),
  )

  mainWindow = createProjectWindow(userState.window)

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
    title: '导入音频',
    properties: ['openFile'],
    filters: [
      { name: '音频文件', extensions: ['wav', 'mp3', 'flac', 'ogg', 'm4a'] },
      { name: '所有文件', extensions: ['*'] },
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

interface Sf2BufferPayload {
  name: string
  buffer: ArrayBuffer
}

async function rememberProject(dirPath: string, name?: string): Promise<void> {
  setCurrentProjectDir(dirPath)
  const state = await addRecentProject(dirPath, name)
  lastRecent = state.recent
  await setLastProject(dirPath)
  buildAppMenu()
}

function projectDisplayName(projectJson: unknown): string | undefined {
  if (!projectJson || typeof projectJson !== 'object') return undefined
  const name = (projectJson as Record<string, unknown>)['name']
  return typeof name === 'string' && name.trim().length > 0 ? name.trim() : undefined
}

ipcMain.handle(
  'project:save',
  async (
    _event,
    dirPath: string,
    projectJson: string,
    mediaBuffers: MediaBufferPayload[],
    sf2Files: Sf2BufferPayload[] = [],
    visualAssets: ProjectMediaAsset[] = [],
  ) => {
    const mediaDir = join(dirPath, 'media')
    await fs.mkdir(mediaDir, { recursive: true })
    const tmpJson = join(dirPath, 'project.json.tmp')
    const finalJson = join(dirPath, 'project.json')
    // 先原子写完全部媒体文件（含 SF2 音色），再写 project.json 作为提交标记，
    // 避免崩溃时出现“新工程指向缺失/半截媒体”。
    for (const m of mediaBuffers) {
      const target = join(mediaDir, `${m.mediaId}.wav`)
      const tmpMedia = `${target}.tmp`
      await fs.writeFile(tmpMedia, Buffer.from(m.buffer))
      await fs.rename(tmpMedia, target)
    }
    if (sf2Files.length > 0) {
      const sf2Dir = join(mediaDir, 'instruments')
      await fs.mkdir(sf2Dir, { recursive: true })
      for (const f of sf2Files) {
        const safeName = path.basename(String(f.name || '')).trim()
        if (!safeName || safeName === '.' || safeName === '..') continue
        const target = join(sf2Dir, safeName)
        const tmpSf2 = `${target}.tmp`
        await fs.writeFile(tmpSf2, Buffer.from(f.buffer))
        await fs.rename(tmpSf2, target)
      }
    }
    // R2-A：视觉媒体先复制到目标工程 media/（同目录跳过、链接媒体不复制），再写 project.json
    const visualResult = await requireMediaLibrary().saveProjectVisualMedia(
      dirPath,
      Array.isArray(visualAssets) ? visualAssets : [],
    )
    await fs.writeFile(tmpJson, projectJson, 'utf8')
    await fs.rename(tmpJson, finalJson)
    let displayName: string | undefined
    try {
      displayName = projectDisplayName(JSON.parse(projectJson))
    } catch {
      displayName = undefined
    }
    await rememberProject(dirPath, displayName)
    return {
      ok: true,
      dirPath,
      missingVisualMedia: visualResult.missing,
    }
  },
)

ipcMain.handle('project:setDir', async (_event, dirPath: string | null) => {
  if (!dirPath) {
    setCurrentProjectDir(null)
    return true
  }
  try {
    const stat = await fs.stat(dirPath)
    if (!stat.isDirectory()) return false
  } catch {
    return false
  }
  setCurrentProjectDir(path.resolve(dirPath))
  return true
})

ipcMain.handle('project:dirExists', async (_event, dirPath: string) => {
  if (typeof dirPath !== 'string' || !dirPath.trim()) return false
  try {
    const stat = await fs.stat(dirPath)
    return stat.isDirectory()
  } catch {
    return false
  }
})

ipcMain.handle('project:hasProject', async (_event, dirPath: string) => {
  if (typeof dirPath !== 'string' || !dirPath.trim()) return false
  try {
    const stat = await fs.stat(join(dirPath, 'project.json'))
    return stat.isFile()
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      return false
    }
    return false
  }
})

const PROJECT_TREE_SKIP = new Set(['.git', 'node_modules', 'out', 'dist', '.DS_Store'])

function projectRoot(): string | null {
  const dir = getCurrentProjectDir()
  return dir ? path.resolve(dir) : null
}

function insideProject(target: string): boolean {
  const root = projectRoot()
  if (!root) return false
  const resolved = path.resolve(target)
  return resolved === root || resolved.startsWith(root + path.sep)
}

function validEntryName(name: string): boolean {
  return (
    name.length > 0 &&
    name !== '.' &&
    name !== '..' &&
    !/[\\/]/.test(name) &&
    !name.includes('\0')
  )
}

async function walkProjectTree(
  root: string,
  dir: string,
  depth: number,
): Promise<ProjectTreeEntry[]> {
  if (depth > 5) return []
  let entries: import('node:fs').Dirent[] = []
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
  const out: ProjectTreeEntry[] = []
  for (const entry of entries) {
    if (PROJECT_TREE_SKIP.has(entry.name) || entry.name.startsWith('.')) continue
    const full = path.join(dir, entry.name)
    let stat: import('node:fs').Stats
    try {
      stat = await fs.stat(full)
    } catch {
      continue
    }
    const item: ProjectTreeEntry = {
      name: entry.name,
      path: full,
      relativePath: path.relative(root, full).split(path.sep).join('/'),
      kind: entry.isDirectory() ? 'directory' : 'file',
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    }
    if (entry.isDirectory()) {
      item.children = await walkProjectTree(root, full, depth + 1)
    }
    out.push(item)
  }
  out.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1
    return a.name.localeCompare(b.name, 'zh-CN')
  })
  return out
}

ipcMain.handle('project:tree', async () => {
  const root = projectRoot()
  if (!root) return []
  return walkProjectTree(root, root, 0)
})

ipcMain.handle('project:entryRename', async (_event, entryPath: string, newName: string) => {
  if (!insideProject(entryPath) || !validEntryName(newName)) {
    return { ok: false, error: '名称不合法或路径不在工程内' }
  }
  const target = path.join(path.dirname(entryPath), newName)
  if (!insideProject(target)) return { ok: false, error: '目标路径不在工程内' }
  try {
    await fs.access(target)
    return { ok: false, error: '同名文件已存在' }
  } catch {
    // target does not exist
  }
  try {
    await fs.rename(entryPath, target)
    return { ok: true, path: target }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

ipcMain.handle('project:entryDelete', async (_event, entryPath: string) => {
  const root = projectRoot()
  if (!root || !insideProject(entryPath) || path.resolve(entryPath) === root) {
    return { ok: false, error: '不能删除工程根目录' }
  }
  try {
    const stat = await fs.lstat(entryPath)
    if (stat.isDirectory()) await fs.rm(entryPath, { recursive: true, force: false })
    else await fs.unlink(entryPath)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

ipcMain.handle('project:entryCopy', async (_event, entryPath: string) => {
  if (!insideProject(entryPath)) return { ok: false, error: '路径不在工程内' }
  const dir = path.dirname(entryPath)
  const base = path.basename(entryPath)
  const ext = path.extname(base)
  const stem = ext ? base.slice(0, -ext.length) : base
  let target = path.join(dir, `${stem} - copy${ext}`)
  for (let i = 2; i < 1000; i++) {
    try {
      await fs.access(target)
      target = path.join(dir, `${stem} - copy ${i}${ext}`)
    } catch {
      break
    }
  }
  try {
    const stat = await fs.lstat(entryPath)
    if (stat.isDirectory()) {
      await fs.cp(entryPath, target, { recursive: true, errorOnExist: true, force: false })
    } else {
      await fs.copyFile(entryPath, target, 1)
    }
    return { ok: true, path: target }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

ipcMain.handle('project:entryMkdir', async (_event, name: string) => {
  const root = projectRoot()
  if (!root || !validEntryName(name)) return { ok: false, error: '名称不合法' }
  const target = path.join(root, name)
  try {
    await fs.mkdir(target)
    return { ok: true, path: target }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
})

ipcMain.handle('project:entryReveal', async (_event, entryPath: string) => {
  if (!insideProject(entryPath)) return false
  shell.showItemInFolder(entryPath)
  return true
})

ipcMain.handle('project:entryOpen', async (_event, entryPath: string) => {
  if (!insideProject(entryPath)) return false
  const error = await shell.openPath(entryPath)
  return !error
})

ipcMain.handle('project:load', async (_event, dirPath: string) => {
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
  const sf2Files: { name: string; buffer: ArrayBuffer }[] = []
  const instrumentsDir = join(mediaDir, 'instruments')
  let instrumentEntries: string[] = []
  try {
    instrumentEntries = await fs.readdir(instrumentsDir)
  } catch {
    instrumentEntries = []
  }
  for (const entry of instrumentEntries) {
    if (entry.startsWith('.') || entry.endsWith('.tmp')) continue
    const full = join(instrumentsDir, entry)
    try {
      const stat = await fs.stat(full)
      if (!stat.isFile()) continue
      const buf = await fs.readFile(full)
      sf2Files.push({
        name: entry,
        buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      })
    } catch {
      /* 忽略不可读条目：主进程加载工程继续，缺失音色由渲染层提示 */
    }
  }
  await rememberProject(dirPath, projectDisplayName(projectJson))
  return { projectJson, mediaFiles, sf2Files }
})

// R1-C：自动保存恢复快照（userData/recovery；正常退出自动清理，异常退出保留供下次启动恢复）
function recoveryRootDir(): string {
  return join(app.getPath('userData'), 'recovery')
}

ipcMain.handle(
  'project:writeRecovery',
  async (
    _event,
    projectJson: string,
    mediaBuffers: MediaBufferPayload[],
    sf2Files: Sf2BufferPayload[] = [],
    sourceDir: string | null = null,
  ) => {
    const dir = recoveryRootDir()
    const mediaDir = join(dir, 'media')
    await fs.rm(dir, { recursive: true, force: true })
    await fs.mkdir(mediaDir, { recursive: true })
    for (const m of mediaBuffers) {
      const safeId = String(m.mediaId || '').replace(/[^A-Za-z0-9_-]/g, '_')
      if (!safeId) continue
      const target = join(mediaDir, `${safeId}.wav`)
      const tmp = `${target}.tmp`
      await fs.writeFile(tmp, Buffer.from(m.buffer))
      await fs.rename(tmp, target)
    }
    if (sf2Files.length > 0) {
      const sf2Dir = join(mediaDir, 'instruments')
      await fs.mkdir(sf2Dir, { recursive: true })
      for (const f of sf2Files) {
        const safeName = path.basename(String(f.name || '')).trim()
        if (!safeName || safeName === '.' || safeName === '..') continue
        const target = join(sf2Dir, safeName)
        const tmp = `${target}.tmp`
        await fs.writeFile(tmp, Buffer.from(f.buffer))
        await fs.rename(tmp, target)
      }
    }
    const meta = {
      version: 1,
      savedAt: new Date().toISOString(),
      sourceDir: typeof sourceDir === 'string' && sourceDir.trim() ? sourceDir : null,
      projectJson,
    }
    const tmpMeta = join(dir, 'snapshot.json.tmp')
    await fs.writeFile(tmpMeta, JSON.stringify(meta), 'utf8')
    await fs.rename(tmpMeta, join(dir, 'snapshot.json'))
    return { ok: true, savedAt: meta.savedAt }
  },
)

ipcMain.handle('project:readRecoveryInfo', async () => {
  try {
    const raw = await fs.readFile(join(recoveryRootDir(), 'snapshot.json'), 'utf8')
    const meta = JSON.parse(raw) as {
      version?: unknown
      savedAt?: unknown
      sourceDir?: unknown
      projectJson?: unknown
    }
    if (meta.version !== 1 || typeof meta.projectJson !== 'string') return null
    let name = '未命名工程'
    try {
      const parsed = JSON.parse(meta.projectJson) as { name?: unknown }
      if (typeof parsed.name === 'string' && parsed.name.trim()) name = parsed.name.trim()
    } catch {
      /* 快照 JSON 可读但工程名解析失败时使用默认名称 */
    }
    return {
      savedAt: typeof meta.savedAt === 'string' ? meta.savedAt : '',
      sourceDir: typeof meta.sourceDir === 'string' ? meta.sourceDir : null,
      name,
    }
  } catch {
    return null
  }
})

ipcMain.handle('project:readRecovery', async () => {
  const dir = recoveryRootDir()
  const raw = await fs.readFile(join(dir, 'snapshot.json'), 'utf8')
  const meta = JSON.parse(raw) as {
    version?: unknown
    savedAt?: unknown
    sourceDir?: unknown
    projectJson?: unknown
  }
  if (meta.version !== 1 || typeof meta.projectJson !== 'string') return null
  const projectJson = JSON.parse(meta.projectJson)
  const mediaDir = join(dir, 'media')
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
    const buf = await fs.readFile(join(mediaDir, entry))
    mediaFiles.push({
      mediaId,
      name: entry,
      buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    })
  }
  const sf2Files: { name: string; buffer: ArrayBuffer }[] = []
  const instrumentsDir = join(mediaDir, 'instruments')
  let instrumentEntries: string[] = []
  try {
    instrumentEntries = await fs.readdir(instrumentsDir)
  } catch {
    instrumentEntries = []
  }
  for (const entry of instrumentEntries) {
    if (entry.startsWith('.') || entry.endsWith('.tmp')) continue
    try {
      const full = join(instrumentsDir, entry)
      const stat = await fs.stat(full)
      if (!stat.isFile()) continue
      const buf = await fs.readFile(full)
      sf2Files.push({
        name: entry,
        buffer: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      })
    } catch {
      /* 忽略不可读恢复 SF2 条目 */
    }
  }
  return {
    savedAt: typeof meta.savedAt === 'string' ? meta.savedAt : '',
    sourceDir: typeof meta.sourceDir === 'string' ? meta.sourceDir : null,
    projectJson,
    mediaFiles,
    sf2Files,
  }
})

ipcMain.handle('project:clearRecovery', async () => {
  await fs.rm(recoveryRootDir(), { recursive: true, force: true })
  return true
})

app.on('before-quit', () => {
  try {
    videoExports.disposeAllSync()
  } catch {
    /* 退出清理导出临时任务失败不阻止退出 */
  }
  try {
    rmSync(recoveryRootDir(), { recursive: true, force: true })
  } catch {
    /* 正常退出清理恢复快照失败不阻止退出 */
  }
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

ipcMain.handle('app:setDirty', (event, dirty: boolean) => {
  const id = event.sender.id
  if (dirty) dirtyWindowIds.add(id)
  else dirtyWindowIds.delete(id)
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

ipcMain.handle('dialog:saveMp3', async (_event, defaultName: string) => {
  const result = await dialog.showSaveDialog({
    title: '导出 MP3',
    defaultPath: defaultName.endsWith('.mp3') ? defaultName : `${defaultName}.mp3`,
    filters: [{ name: 'MP3', extensions: ['mp3'] }],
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
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath
  if (filePath.toLowerCase().endsWith('.mxl')) {
    // .mxl：把 ZIP 字节交给渲染进程，由 score/mxl.ts 解析容器并解压
    const buf = await fs.readFile(filePath)
    return {
      filePath,
      fileName,
      content: '',
      bytes: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    }
  }
  const buf = await fs.readFile(filePath, 'utf8')
  return { filePath, fileName, content: buf }
})

ipcMain.handle('dialog:saveMusicXml', async (_event, defaultName: string) => {
  const result = await dialog.showSaveDialog({
    title: 'Save MusicXML',
    defaultPath: defaultName.endsWith('.xml') ? defaultName : `${defaultName}.xml`,
    filters: [
      { name: 'MusicXML', extensions: ['xml', 'musicxml', 'mxl'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (result.canceled || !result.filePath) return null
  return result.filePath
})

ipcMain.handle('dialog:saveJson', async (_event, defaultName: string) => {
  const result = await dialog.showSaveDialog({
    title: 'Save JSON',
    defaultPath: defaultName.endsWith('.json') ? defaultName : `${defaultName}.json`,
    filters: [
      { name: 'JSON', extensions: ['json'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (result.canceled || !result.filePath) return null
  return result.filePath
})

ipcMain.handle('dialog:openJson', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Import preset library JSON',
    properties: ['openFile'],
    filters: [
      { name: 'JSON', extensions: ['json'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath
  const content = await fs.readFile(filePath, 'utf8')
  return { filePath, fileName, content }
})

ipcMain.handle('dialog:openSubtitle', async () => {
  const result = await dialog.showOpenDialog({
    title: '导入字幕（SRT/VTT）',
    properties: ['openFile'],
    filters: [
      { name: '字幕文件', extensions: ['srt', 'vtt'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]!
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath
  const content = await fs.readFile(filePath, 'utf8')
  return { filePath, fileName, content }
})

ipcMain.handle('dialog:openLut', async () => {
  const result = await dialog.showOpenDialog({
    title: '导入 3D LUT（.cube）',
    properties: ['openFile'],
    filters: [
      { name: '3D LUT (.cube)', extensions: ['cube'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]!
  const stat = await fs.stat(filePath)
  if (stat.size > 5 * 1024 * 1024) {
    throw new Error('LUT 文件过大（最多 5MB）')
  }
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath
  const content = await fs.readFile(filePath, 'utf8')
  return { filePath, fileName, content }
})

ipcMain.handle('dialog:openFontFile', async () => {
  const result = await dialog.showOpenDialog({
    title: '选择本地字体文件',
    properties: ['openFile'],
    filters: [
      { name: '字体文件', extensions: ['ttf', 'otf', 'woff', 'woff2'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  const filePath = result.filePaths[0]!
  const stat = await fs.stat(filePath)
  if (!stat.isFile()) return null
  if (stat.size > 20 * 1024 * 1024) {
    throw new Error('字体文件过大（最大 20MB）')
  }
  const buf = await fs.readFile(filePath)
  const bytes = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath
  return { filePath, fileName, bytes }
})

ipcMain.handle('dialog:saveSubtitle', async (_event, defaultName: string, extension: string) => {
  const ext = extension === 'vtt' ? 'vtt' : 'srt'
  const base =
    typeof defaultName === 'string' && defaultName.trim()
      ? defaultName.trim().replace(/\.(srt|vtt)$/i, '')
      : 'subtitles'
  const result = await dialog.showSaveDialog({
    title: ext === 'vtt' ? '导出 WebVTT 字幕' : '导出 SRT 字幕',
    defaultPath: `${base}.${ext}`,
    filters: [
      { name: ext === 'vtt' ? 'WebVTT' : 'SubRip SRT', extensions: [ext] },
      { name: '所有文件', extensions: ['*'] },
    ],
  })
  if (result.canceled || !result.filePath) return null
  return result.filePath
})

ipcMain.handle('dialog:openAudioFiles', async () => {
  const result = await dialog.showOpenDialog({
    title: '批量处理音频文件',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: '音频文件', extensions: ['wav', 'mp3', 'flac', 'ogg', 'm4a'] },
      { name: '所有文件', extensions: ['*'] },
    ],
  })
  if (result.canceled || result.filePaths.length === 0) return []
  const files: Array<Record<string, unknown>> = []
  for (const filePath of result.filePaths) {
    try {
      const stat = await fs.stat(filePath)
      files.push({
        filePath,
        fileName: filePath.split(/[\\/]/).pop() ?? filePath,
        size: stat.size,
        fileUrl: pathToFileURL(filePath).toString(),
      })
    } catch {
      files.push({
        filePath,
        fileName: filePath.split(/[\\/]/).pop() ?? filePath,
        size: 0,
        fileUrl: pathToFileURL(filePath).toString(),
      })
    }
  }
  return files
})

// ===== R2-A：视觉媒体导入 / 协议 / 缩略图 / 代理 / 内嵌音频提取 =====

ipcMain.handle('dialog:openVisualFiles', async (_event, kind: 'video' | 'image') => {
  const isImage = kind === 'image'
  const result = await dialog.showOpenDialog({
    title: isImage ? '导入图片' : '导入视频',
    properties: ['openFile', 'multiSelections'],
    filters: isImage
      ? [
          { name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] },
          { name: '所有文件', extensions: ['*'] },
        ]
      : [
          { name: '视频文件', extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'] },
          { name: '所有文件', extensions: ['*'] },
        ],
  })
  if (result.canceled || result.filePaths.length === 0) return []
  const files: Array<{
    filePath: string
    fileName: string
    size: number
    fileUrl: string
  }> = []
  for (const filePath of result.filePaths) {
    let size = 0
    try {
      const stat = await fs.stat(filePath)
      size = stat.size
    } catch {
      // 对话框选择后文件可能被移动/删除，保留路径交给媒体服务返回可读错误
      size = 0
    }
    files.push({
      filePath,
      fileName: path.basename(filePath),
      size,
      fileUrl: pathToFileURL(filePath).toString(),
    })
  }
  return files
})

ipcMain.handle('media:importVisual', async (event, request: ImportVisualMediaRequest) => {
  const library = requireMediaLibrary()
  return runMediaJob(event.sender, request?.jobId, (task) =>
    library.importVisualMedia(request, task),
  )
})

ipcMain.handle('media:cancelJob', (_event, jobId: unknown) => {
  if (typeof jobId !== 'string' || !jobId) return false
  const controller = activeMediaJobs.get(jobId)
  if (!controller) return false
  controller.abort()
  return true
})

ipcMain.handle(
  'media:resolveProjectMedia',
  async (_event, dirPath: string | null, mediaList: SourceMedia[]): Promise<ResolveProjectMediaResult> => {
    const safeDir =
      typeof dirPath === 'string' && dirPath.trim() ? path.resolve(dirPath) : null
    return requireMediaLibrary().resolveProjectMedia(safeDir, Array.isArray(mediaList) ? mediaList : [])
  },
)

ipcMain.handle(
  'media:cacheStats',
  async (): Promise<MediaCacheStats> => requireMediaLibrary().cacheStats(),
)

ipcMain.handle(
  'media:clearCache',
  async (_event, targets: MediaCacheTarget[]): Promise<MediaCacheClearResult> =>
    requireMediaLibrary().clearCache(Array.isArray(targets) ? targets : []),
)

ipcMain.handle(
  'media:toolchainInfo',
  async (): Promise<MediaToolchainInfo> => {
    try {
      const paths = resolveMediaToolPaths()
      const versions = await getMediaToolVersions()
      const byName = new Map(versions.map((item) => [item.name, item.version]))
      const tools: NonNullable<MediaToolchainInfo['tools']> = []
      for (const name of ['ffmpeg', 'ffprobe'] as const) {
        const filePath = paths[name]
        const source =
          process.env[name === 'ffmpeg' ? 'MONDO_FFMPEG_PATH' : 'MONDO_FFPROBE_PATH'] &&
          path.resolve(process.env[name === 'ffmpeg' ? 'MONDO_FFMPEG_PATH' : 'MONDO_FFPROBE_PATH']!) === path.resolve(filePath)
            ? 'env'
            : filePath.toLowerCase().includes(`${path.sep}resources${path.sep}`) ||
                filePath.toLowerCase().includes(`${path.sep}media-tools${path.sep}`)
              ? 'resources'
              : 'node_modules'
        tools.push({
          name,
          version: byName.get(name) ?? '未知',
          path: filePath,
          source,
        })
      }
      return { ok: true, tools }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  },
)

ipcMain.handle(
  'media:setCacheLimit',
  async (_event, limitMb: number) => {
    const mb = Number.isFinite(limitMb) ? Math.max(32, Math.min(65536, Math.round(limitMb))) : 2048
    const library = requireMediaLibrary()
    library.setCacheLimitBytes(mb * 1024 * 1024)
    await library.pruneCache()
    return library.cacheStats()
  },
)

// ===== R2-A：MP4 导出作业 IPC =====

function exportBuffer(value: unknown): Buffer | null {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value))
  if (ArrayBuffer.isView(value)) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength)
  }
  return null
}

ipcMain.handle('dialog:saveVideo', async (_event, defaultName: string) => {
  const name =
    typeof defaultName === 'string' && defaultName.trim() ? defaultName.trim() : 'mondo.mp4'
  const result = await dialog.showSaveDialog({
    title: '导出 MP4 视频',
    defaultPath: name.toLowerCase().endsWith('.mp4') ? name : `${name}.mp4`,
    filters: [{ name: 'MP4 视频', extensions: ['mp4'] }],
  })
  if (result.canceled || !result.filePath) return null
  return result.filePath
})

ipcMain.handle(
  'video:exportStart',
  async (
    _event,
    jobId: string,
    plan: ExportFfmpegPlan,
    request: VideoExportStartRequest,
  ) => {
    try {
      const audioWav = request?.audioWav ? exportBuffer(request.audioWav) : null
      await videoExports.start(jobId, plan, {
        outputPath: request?.outputPath,
        audioWav,
      })
      return { ok: true as const }
    } catch (err) {
      return {
        ok: false as const,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  },
)

ipcMain.handle('video:exportFrame', async (_event, jobId: string, frame: unknown) => {
  try {
    const bytes = exportBuffer(frame)
    if (!bytes) throw new Error('帧数据格式无效')
    await videoExports.pushFrame(jobId, bytes)
    return { ok: true as const }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return {
      ok: false as const,
      error: message,
      ...(err && typeof err === 'object' && (err as { code?: string }).code === 'EXPORT_CANCELLED'
        ? { cancelled: true }
        : {}),
    }
  }
})

ipcMain.handle('video:exportFinish', async (_event, jobId: string) => {
  try {
    const result = await videoExports.finish(jobId)
    return { ok: true as const, outputPath: result.outputPath }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return {
      ok: false as const,
      error: message,
      ...(err && typeof err === 'object' && (err as { code?: string }).code === 'EXPORT_CANCELLED'
        ? { cancelled: true }
        : {}),
    }
  }
})

ipcMain.handle('video:exportCancel', async (_event, jobId: string) => {
  return videoExports.cancel(jobId)
})

ipcMain.handle(
  'media:generateThumbnail',
  async (
    event,
    media: SourceMedia,
    runtimePath: string,
    options: MediaThumbnailOptions = {},
  ) => {
    const opts = options ?? {}
    return runMediaJob(event.sender, opts.jobId, (task) =>
      requireMediaLibrary().generateThumbnail(media, runtimePath, {
        ...opts,
        signal: task.signal,
        onProgress: task.onProgress,
      }),
    )
  },
)

ipcMain.handle(
  'media:generateProxy',
  async (
    event,
    media: SourceMedia,
    runtimePath: string,
    options: MediaProxyOptions = {},
  ) => {
    const opts = options ?? {}
    return runMediaJob(event.sender, opts.jobId, (task) =>
      requireMediaLibrary().generateProxy(media, runtimePath, {
        ...opts,
        signal: task.signal,
        onProgress: task.onProgress,
      }),
    )
  },
)

ipcMain.handle(
  'media:extractEmbeddedAudio',
  async (
    event,
    media: SourceMedia,
    runtimePath: string,
    options: ExtractEmbeddedAudioOptions = {},
  ) => {
    const opts = options ?? {}
    return runMediaJob(event.sender, opts.jobId, (task) =>
      requireMediaLibrary().extractEmbeddedAudio(media, runtimePath, {
        ...opts,
        signal: task.signal,
        onProgress: task.onProgress,
      }),
    )
  },
)

ipcMain.handle(
  'media:adoptExtractedAudio',
  async (
    event,
    videoMedia: SourceMedia,
    extracted: Parameters<MediaLibraryService['adoptExtractedAudio']>[1],
    options: AdoptExtractedAudioOptions = {},
  ) => {
    const opts = options ?? {}
    return runMediaJob(event.sender, opts.jobId, (task) =>
      requireMediaLibrary().adoptExtractedAudio(videoMedia, extracted, {
        ...opts,
        signal: task.signal,
        onProgress: task.onProgress,
      }),
    )
  },
)

ipcMain.handle('dialog:pickOutputDirectory', async () => {
  const result = await dialog.showOpenDialog({
    title: '选择批量处理输出目录',
    properties: ['openDirectory', 'createDirectory'],
  })
  if (result.canceled || result.filePaths.length === 0) return null
  return result.filePaths[0]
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
  const dir = errorLogDir(app.getPath('userData'))
  await fs.mkdir(dir, { recursive: true })
  await shell.openPath(dir)
  return true
})

// 供帮助/关于与自动化核对当前错误日志文件位置；不触发创建文件。
ipcMain.handle('app:getErrorLogPath', async () => errorLogFilePath(app.getPath('userData')))

ipcMain.handle('app:getVersions', async () => {
  return {
    app: app.getVersion(),
    electron: process.versions.electron ?? 'unknown',
    node: process.versions.node ?? 'unknown',
    builtAt: new Date().toISOString(),
  }
})

// ===== 用户级状态 (~/.mondo/state.json) =====

ipcMain.handle('user:getState', async () => getUserState())

ipcMain.handle('user:getRecent', async () => {
  return (await getUserState()).recent
})

ipcMain.handle('user:addRecent', async (_event, projectPath: string) => {
  if (typeof projectPath !== 'string' || projectPath.length === 0) {
    return (await getUserState()).recent
  }
  const state = await addRecentProject(projectPath)
  lastRecent = state.recent
  buildAppMenu()
  return state.recent
})

ipcMain.handle('user:clearRecent', async () => {
  const state = await clearRecentProjects()
  lastRecent = state.recent
  buildAppMenu()
  return state.recent
})

ipcMain.handle('user:removeRecent', async (_event, projectPath: unknown) => {
  const safePath = typeof projectPath === 'string' ? projectPath : ''
  const state = await removeRecentProject(safePath)
  lastRecent = state.recent
  buildAppMenu()
  return state.recent
})

ipcMain.handle('user:setLastProject', async (_event, projectPath: unknown) => {
  await setLastProject(typeof projectPath === 'string' && projectPath.length > 0 ? projectPath : null)
  return true
})

ipcMain.handle('user:setSettings', async (_event, patch: unknown) => {
  const safePatch =
    patch && typeof patch === 'object' ? (patch as Parameters<typeof setUserSettings>[0]) : {}
  const before = midiInputEnabled
  const state = await setUserSettings(safePatch)
  midiInputEnabled = state.settings.midiInputEnabled !== false
  if (midiInputEnabled !== before) notifyMidiPermissionChanged(midiInputEnabled)
  if (
    safePatch &&
    typeof safePatch === 'object' &&
    'mediaCacheLimitMb' in (safePatch as Record<string, unknown>)
  ) {
    const mb =
      typeof state.settings.mediaCacheLimitMb === 'number'
        ? Math.max(32, Math.min(65536, Math.round(state.settings.mediaCacheLimitMb)))
        : 2048
    const library = mediaLibrary
    if (library) {
      library.setCacheLimitBytes(mb * 1024 * 1024)
      void library
        .pruneCache()
        .catch((err) => console.warn('[mondo] 按新上限清理媒体缓存失败:', err))
    }
  }
  return state
})

ipcMain.handle('midi:getPermission', async () => ({
  enabled: midiInputEnabled,
  sysexAllowed: false,
}))

ipcMain.handle('midi:setEnabled', async (_event, enabled: unknown) => {
  const before = midiInputEnabled
  const nextEnabled = Boolean(enabled)
  const state = await setUserSettings({ midiInputEnabled: nextEnabled })
  midiInputEnabled = state.settings.midiInputEnabled !== false
  if (midiInputEnabled !== before) notifyMidiPermissionChanged(midiInputEnabled)
  return state
})

ipcMain.handle('app:getMondoHome', async () => mondoHomeDir())

ipcMain.handle('shell:openMondoHome', async () => {
  await fs.mkdir(mondoHomeDir(), { recursive: true })
  await shell.openPath(mondoHomeDir())
  return true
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
  const currentProjectDir = getCurrentProjectDir()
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
  const currentProjectDir = getCurrentProjectDir()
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






