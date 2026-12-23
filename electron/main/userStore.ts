// 用户级轻量状态：最近工程、上次工程、窗口位置、偏好。
// 存在 ~/.mondo/state.json（可用 MONDO_HOME 覆盖，便于测试）。
// 这里只放“不属于单个工程”的元信息；工程内容仍然在工程目录的 project.json。

import { promises as fs } from 'node:fs'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type {
  MondoSettings,
  MondoUserState,
  MondoWindowState,
  RecentProjectEntry,
} from '../../src/api/mondoApi'
import {
  normalizeAudioInputChannelMap,
  normalizeAudioLatencyMode,
} from '../../src/audio/audioHardwareOptions'
import {
  normalizeMediaCacheLimitMb,
  normalizeVideoCanvasFps,
  normalizeVideoCanvasHeight,
  normalizeVideoCanvasWidth,
  normalizeVideoExportCrf,
  normalizeVideoExportFps,
  normalizeVideoExportHeight,
  normalizeVideoImageDuration,
  normalizeVideoLongSourceThresholdSec,
  normalizeVideoProxyEnabled,
  normalizeVideoProxyHeight,
  normalizeVideoStoragePolicy,
  type VideoExportFps,
  type VideoExportHeight,
  type VideoProxyHeight,
  type VideoStoragePolicy,
} from '../../src/api/videoDefaults'
import {
  normalizeAutoRecoveryEnabled,
  normalizeAutoRecoveryIntervalMs,
  DEFAULT_AUTO_RECOVERY_INTERVAL_MS,
} from '../../src/project/recoveryOptions'

export const USER_STATE_VERSION = 1
export const RECENT_MAX = 12

const DEFAULT_SETTINGS: MondoSettings = {
  restoreLastProject: true,
  midiInputEnabled: true,
  audioOutputDeviceId: null,
  audioInputDeviceId: null,
  disabledAudioInputIds: [],
  disabledAudioOutputIds: [],
  audioLatencyMode: 'interactive',
  audioInputChannelMap: 'auto',
  autoRecoveryEnabled: true,
  autoRecoveryIntervalMs: DEFAULT_AUTO_RECOVERY_INTERVAL_MS,
  videoExportHeight: 1080,
  videoExportFps: 30,
  videoExportCrf: 18,
  videoImageDurationSec: 4,
  videoProxyEnabled: true,
  videoProxyHeight: 720,
  videoLongSourceThresholdSec: 120,
  videoStoragePolicy: 'managed',
  mediaCacheLimitMb: 2048,
  videoCanvasWidth: 1920,
  videoCanvasHeight: 1080,
  videoCanvasFps: 30,
}

export function mondoHomeDir(): string {
  return process.env['MONDO_HOME'] || join(homedir(), '.mondo')
}

export function userStateFile(): string {
  return join(mondoHomeDir(), 'state.json')
}

function defaultState(): MondoUserState {
  return {
    version: USER_STATE_VERSION,
    recent: [],
    lastProjectPath: null,
    lastOpenedAt: null,
    window: null,
    settings: { ...DEFAULT_SETTINGS },
  }
}

function cleanString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function cleanRecent(value: unknown): RecentProjectEntry[] {
  if (!Array.isArray(value)) return []
  const out: RecentProjectEntry[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const path = cleanString(record['path'])
    if (!path) continue
    const key = path.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      path,
      name: cleanString(record['name']) ?? basename(path),
      openedAt: typeof record['openedAt'] === 'number' ? record['openedAt'] : 0,
    })
    if (out.length >= RECENT_MAX) break
  }
  return out
}

function cleanWindow(value: unknown): MondoWindowState | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const width = typeof record['width'] === 'number' ? record['width'] : 0
  const height = typeof record['height'] === 'number' ? record['height'] : 0
  if (width < 400 || height < 300) return null
  const out: MondoWindowState = {
    width: Math.round(width),
    height: Math.round(height),
    maximized: record['maximized'] === true,
  }
  if (typeof record['x'] === 'number') out.x = Math.round(record['x'])
  if (typeof record['y'] === 'number') out.y = Math.round(record['y'])
  return out
}

function cleanOptionalDeviceId(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed.slice(0, 256) : null
}

function cleanDisabledDeviceIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim().slice(0, 256)
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
    if (out.length >= 64) break
  }
  return out
}

function cleanSettings(value: unknown): MondoSettings {
  const record = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  return {
    restoreLastProject:
      typeof record['restoreLastProject'] === 'boolean'
        ? record['restoreLastProject']
        : DEFAULT_SETTINGS.restoreLastProject,
    midiInputEnabled:
      typeof record['midiInputEnabled'] === 'boolean'
        ? record['midiInputEnabled']
        : DEFAULT_SETTINGS.midiInputEnabled,
    audioOutputDeviceId: cleanOptionalDeviceId(record['audioOutputDeviceId']),
    audioInputDeviceId: cleanOptionalDeviceId(record['audioInputDeviceId']),
    disabledAudioInputIds: cleanDisabledDeviceIds(record['disabledAudioInputIds']),
    disabledAudioOutputIds: cleanDisabledDeviceIds(record['disabledAudioOutputIds']),
    audioLatencyMode: normalizeAudioLatencyMode(record['audioLatencyMode']),
    audioInputChannelMap: normalizeAudioInputChannelMap(record['audioInputChannelMap']),
    autoRecoveryEnabled: normalizeAutoRecoveryEnabled(record['autoRecoveryEnabled']),
    autoRecoveryIntervalMs: normalizeAutoRecoveryIntervalMs(record['autoRecoveryIntervalMs']),
    videoExportHeight: normalizeVideoExportHeight(record['videoExportHeight']),
    videoExportFps: normalizeVideoExportFps(record['videoExportFps']),
    videoExportCrf: normalizeVideoExportCrf(record['videoExportCrf']),
    videoImageDurationSec: normalizeVideoImageDuration(record['videoImageDurationSec']),
    videoProxyEnabled: normalizeVideoProxyEnabled(record['videoProxyEnabled']),
    videoProxyHeight: normalizeVideoProxyHeight(record['videoProxyHeight']),
    videoLongSourceThresholdSec: normalizeVideoLongSourceThresholdSec(
      record['videoLongSourceThresholdSec'],
    ),
    videoStoragePolicy: normalizeVideoStoragePolicy(record['videoStoragePolicy']),
    mediaCacheLimitMb: normalizeMediaCacheLimitMb(record['mediaCacheLimitMb']),
    videoCanvasWidth: normalizeVideoCanvasWidth(record['videoCanvasWidth']),
    videoCanvasHeight: normalizeVideoCanvasHeight(record['videoCanvasHeight']),
    videoCanvasFps: normalizeVideoCanvasFps(record['videoCanvasFps']),
  }
}

function sanitize(raw: unknown): MondoUserState {
  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    version: USER_STATE_VERSION,
    recent: cleanRecent(record['recent']),
    lastProjectPath: cleanString(record['lastProjectPath']),
    lastOpenedAt: typeof record['lastOpenedAt'] === 'number' ? record['lastOpenedAt'] : null,
    window: cleanWindow(record['window']),
    settings: cleanSettings(record['settings']),
  }
}

let cache: MondoUserState | null = null
let loadPromise: Promise<MondoUserState> | null = null
let updateChain: Promise<unknown> = Promise.resolve()

async function readFromDisk(): Promise<MondoUserState> {
  try {
    const raw = await fs.readFile(userStateFile(), 'utf8')
    // 兼容 Windows 编辑器 / PowerShell 写入的 UTF-8 BOM
    const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
    return sanitize(JSON.parse(text))
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return defaultState()
    // 配置损坏时不要让应用起不来；备份后回退默认值。
    console.warn('[mondo] 读取 ~/.mondo/state.json 失败，使用默认状态:', err)
    try {
      await fs.rename(userStateFile(), `${userStateFile()}.bad-${Date.now()}`)
    } catch {
      // ignore
    }
    return defaultState()
  }
}

async function writeToDisk(state: MondoUserState): Promise<void> {
  const dir = mondoHomeDir()
  await fs.mkdir(dir, { recursive: true })
  const file = userStateFile()
  const tmp = `${file}.${process.pid}.tmp`
  await fs.writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  await fs.rename(tmp, file)
}

export async function getUserState(): Promise<MondoUserState> {
  if (cache) return cache
  if (!loadPromise) {
    loadPromise = readFromDisk().then((state) => {
      cache = state
      return state
    })
  }
  return loadPromise
}

/**
 * 串行化整个读-改-写过程，避免快速连续 addRecent / 窗口位置更新互相覆盖。
 * mutator 返回值会成为新状态。
 */
export function updateUserState(
  mutator: (state: MondoUserState) => MondoUserState | void,
): Promise<MondoUserState> {
  const run = async (): Promise<MondoUserState> => {
    const current = await getUserState()
    const next = mutator(structuredClone(current)) ?? current
    cache = next
    try {
      await writeToDisk(next)
    } catch (err) {
      console.error('[mondo] 写入 ~/.mondo/state.json 失败:', err)
    }
    return cache
  }
  const result = updateChain.then(run, run)
  updateChain = result.catch((err) => {
    console.warn('[mondo] 更新 ~/.mondo 状态写入队列失败:', err)
    return undefined
  })
  return result
}

export function recentName(dirPath: string): string {
  const name = basename(dirPath)
  return name || basename(dirname(dirPath)) || dirPath
}

export async function addRecentProject(
  dirPath: string,
  name?: string,
  openedAt = Date.now(),
): Promise<MondoUserState> {
  return updateUserState((state) => {
    const existing = state.recent.find((p) => p.path.toLowerCase() === dirPath.toLowerCase())
    const entry: RecentProjectEntry = {
      path: dirPath,
      name: name?.trim() || existing?.name || recentName(dirPath),
      openedAt,
    }
    const others = state.recent.filter((p) => p.path.toLowerCase() !== dirPath.toLowerCase())
    state.recent = [entry, ...others].slice(0, RECENT_MAX)
    return state
  })
}

export async function clearRecentProjects(): Promise<MondoUserState> {
  return updateUserState((state) => {
    state.recent = []
    return state
  })
}

export async function removeRecentProject(dirPath: string): Promise<MondoUserState> {
  return updateUserState((state) => {
    const key = dirPath.toLowerCase()
    state.recent = state.recent.filter((p) => p.path.toLowerCase() !== key)
    if (state.lastProjectPath && state.lastProjectPath.toLowerCase() === key) {
      state.lastProjectPath = null
    }
    return state
  })
}

export async function setLastProject(dirPath: string | null): Promise<MondoUserState> {
  return updateUserState((state) => {
    state.lastProjectPath = dirPath
    state.lastOpenedAt = dirPath ? Date.now() : null
    return state
  })
}

export async function setUserSettings(patch: Partial<MondoSettings>): Promise<MondoUserState> {
  return updateUserState((state) => {
    state.settings = cleanSettings({ ...state.settings, ...patch })
    return state
  })
}

export async function setWindowState(windowState: MondoWindowState | null): Promise<MondoUserState> {
  return updateUserState((state) => {
    state.window = cleanWindow(windowState)
    return state
  })
}

/**
 * 窗口关闭时进程马上要退出，异步写入可能来不及。
 * 这里用同步写保证窗口位置一定落盘。
 */
export function setWindowStateSync(windowState: MondoWindowState | null): void {
  const state = cache ?? defaultState()
  state.window = cleanWindow(windowState)
  cache = state
  try {
    const dir = mondoHomeDir()
    mkdirSync(dir, { recursive: true })
    const file = userStateFile()
    const tmp = `${file}.${process.pid}.sync.tmp`
    writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    renameSync(tmp, file)
  } catch (err) {
    console.error('[mondo] 同步写入窗口状态失败:', err)
  }
}

/** 仅测试使用：清掉模块级缓存。 */
export function _resetUserStoreForTests(): void {
  cache = null
  loadPromise = null
  updateChain = Promise.resolve()
}
