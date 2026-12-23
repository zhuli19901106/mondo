import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  _resetUserStoreForTests,
  addRecentProject,
  clearRecentProjects,
  getUserState,
  RECENT_MAX,
  setLastProject,
  setUserSettings,
  setWindowState,
  userStateFile,
} from '../userStore'

let home = ''

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'mondo-user-'))
  process.env['MONDO_HOME'] = home
  _resetUserStoreForTests()
})

afterEach(async () => {
  delete process.env['MONDO_HOME']
  _resetUserStoreForTests()
  await rm(home, { recursive: true, force: true })
})

describe('userStore (~/.mondo/state.json)', () => {
  it('returns defaults when the state file does not exist', async () => {
    const state = await getUserState()
    expect(state.version).toBe(1)
    expect(state.recent).toEqual([])
    expect(state.lastProjectPath).toBeNull()
    expect(state.window).toBeNull()
    expect(state.settings.restoreLastProject).toBe(true)
    expect(state.settings.midiInputEnabled).toBe(true)
  })

  it('moves an existing project to the front instead of duplicating it', async () => {
    await addRecentProject('D:\\music\\Alpha')
    await addRecentProject('D:\\music\\Beta')
    await addRecentProject('d:\\music\\alpha')

    const state = await getUserState()
    expect(state.recent.map((p) => p.path)).toEqual(['d:\\music\\alpha', 'D:\\music\\Beta'])
    expect(state.recent[0]?.name).toBe('Alpha')
  })

  it('keeps the friendly project name when the same path is re-added', async () => {
    await addRecentProject('D:\\music\\folder', '我的工程')
    const state = await addRecentProject('D:\\music\\folder')
    expect(state.recent[0]?.name).toBe('我的工程')
  })

  it(`caps the recent list at ${RECENT_MAX} entries`, async () => {
    for (let i = 0; i < RECENT_MAX + 3; i++) {
      await addRecentProject(`D:\\music\\Project${i}`)
    }
    const state = await getUserState()
    expect(state.recent).toHaveLength(RECENT_MAX)
    expect(state.recent[0]?.name).toBe(`Project${RECENT_MAX + 2}`)
  })

  it('serializes concurrent recent updates', async () => {
    await Promise.all([
      addRecentProject('D:\\music\\A'),
      addRecentProject('D:\\music\\B'),
      addRecentProject('D:\\music\\C'),
    ])
    const state = await getUserState()
    expect(state.recent.map((p) => p.name).sort()).toEqual(['A', 'B', 'C'])
    expect(state.recent).toHaveLength(3)
  })

  it('persists last project, window state and settings and reloads them', async () => {
    await setLastProject('D:\\music\\Alpha')
    await setWindowState({ x: 10, y: 20, width: 1600, height: 900, maximized: false })
    await setUserSettings({ restoreLastProject: false, midiInputEnabled: false })

    const raw = JSON.parse(await readFile(userStateFile(), 'utf8'))
    expect(raw.lastProjectPath).toBe('D:\\music\\Alpha')
    expect(raw.window.width).toBe(1600)
    expect(raw.settings.restoreLastProject).toBe(false)
    expect(raw.settings.midiInputEnabled).toBe(false)

    _resetUserStoreForTests()
    const state = await getUserState()
    expect(state.lastProjectPath).toBe('D:\\music\\Alpha')
    expect(state.window).toMatchObject({ x: 10, y: 20, width: 1600, height: 900 })
    expect(state.settings.restoreLastProject).toBe(false)
    expect(state.settings.midiInputEnabled).toBe(false)
  })

  it('defaults midiInputEnabled to true for old state files without the field', async () => {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(
      userStateFile(),
      JSON.stringify({ version: 1, settings: { restoreLastProject: false } }),
      'utf8',
    )
    _resetUserStoreForTests()
    const state = await getUserState()
    expect(state.settings.restoreLastProject).toBe(false)
    expect(state.settings.midiInputEnabled).toBe(true)
    expect(state.settings.autoRecoveryEnabled).toBe(true)
    expect(state.settings.autoRecoveryIntervalMs).toBe(1200)
  })

  it('persists auto recovery settings and clamps invalid interval', async () => {
    await setUserSettings({ autoRecoveryEnabled: false, autoRecoveryIntervalMs: 50 })
    let state = await getUserState()
    expect(state.settings.autoRecoveryEnabled).toBe(false)
    expect(state.settings.autoRecoveryIntervalMs).toBe(500)
    await setUserSettings({ autoRecoveryEnabled: true, autoRecoveryIntervalMs: 99999 })
    _resetUserStoreForTests()
    state = await getUserState()
    expect(state.settings.autoRecoveryEnabled).toBe(true)
    expect(state.settings.autoRecoveryIntervalMs).toBe(10000)
    await setUserSettings({ autoRecoveryIntervalMs: 'bad' as unknown as number })
    state = await getUserState()
    expect(state.settings.autoRecoveryIntervalMs).toBe(1200)
  })

  it('persists audio hardware device preferences, sanitizes blanks and defaults old files', async () => {
    await setUserSettings({
      audioOutputDeviceId: '  spk-usb-1  ',
      audioInputDeviceId: 'mic-builtin',
      audioLatencyMode: 'playback',
      audioInputChannelMap: 'swap',
    })
    const raw = JSON.parse(await readFile(userStateFile(), 'utf8'))
    expect(raw.settings.audioOutputDeviceId).toBe('spk-usb-1')
    expect(raw.settings.audioInputDeviceId).toBe('mic-builtin')
    expect(raw.settings.audioLatencyMode).toBe('playback')
    expect(raw.settings.audioInputChannelMap).toBe('swap')
    _resetUserStoreForTests()
    let state = await getUserState()
    expect(state.settings.audioOutputDeviceId).toBe('spk-usb-1')
    expect(state.settings.audioInputDeviceId).toBe('mic-builtin')
    expect(state.settings.audioLatencyMode).toBe('playback')
    expect(state.settings.audioInputChannelMap).toBe('swap')

    // R0-BK：非法延迟模式/声道映射清洗回默认
    await setUserSettings({
      audioLatencyMode: 'turbo' as unknown as 'interactive',
      audioInputChannelMap: 'weird' as unknown as 'auto',
    })
    _resetUserStoreForTests()
    state = await getUserState()
    expect(state.settings.audioLatencyMode).toBe('interactive')
    expect(state.settings.audioInputChannelMap).toBe('auto')

    // 空字符串清洗为 null（恢复系统默认）
    await setUserSettings({ audioOutputDeviceId: '   ', audioInputDeviceId: null })
    _resetUserStoreForTests()
    state = await getUserState()
    expect(state.settings.audioOutputDeviceId).toBeNull()
    expect(state.settings.audioInputDeviceId).toBeNull()

    // 禁用设备列表清洗：去空/去重/非字符串忽略/最多 64 项
    await setUserSettings({
      disabledAudioInputIds: [' mic-a ', '', 'mic-a', 123 as unknown as string, 'loopback'],
      disabledAudioOutputIds: ['spk-1', 'spk-1'],
    })
    const rawDisabled = JSON.parse(await readFile(userStateFile(), 'utf8'))
    expect(rawDisabled.settings.disabledAudioInputIds).toEqual(['mic-a', 'loopback'])
    expect(rawDisabled.settings.disabledAudioOutputIds).toEqual(['spk-1'])
    _resetUserStoreForTests()
    state = await getUserState()
    expect(state.settings.disabledAudioInputIds).toEqual(['mic-a', 'loopback'])
    expect(state.settings.disabledAudioOutputIds).toEqual(['spk-1'])

    // 旧 state 文件无设备字段时默认 null / 空列表
    const { writeFile } = await import('node:fs/promises')
    await writeFile(
      userStateFile(),
      JSON.stringify({ version: 1, settings: { restoreLastProject: true } }),
      'utf8',
    )
    _resetUserStoreForTests()
    state = await getUserState()
    expect(state.settings.audioOutputDeviceId).toBeNull()
    expect(state.settings.audioInputDeviceId).toBeNull()
    expect(state.settings.disabledAudioInputIds).toEqual([])
    expect(state.settings.disabledAudioOutputIds).toEqual([])
    expect(state.settings.audioLatencyMode).toBe('interactive')
    expect(state.settings.audioInputChannelMap).toBe('auto')
    expect(state.settings.videoExportHeight).toBe(1080)
    expect(state.settings.videoExportFps).toBe(30)
    expect(state.settings.videoExportCrf).toBe(18)
    expect(state.settings.videoImageDurationSec).toBe(4)
    expect(state.settings.videoProxyEnabled).toBe(true)
    expect(state.settings.videoProxyHeight).toBe(720)
    expect(state.settings.videoLongSourceThresholdSec).toBe(120)
    expect(state.settings.videoStoragePolicy).toBe('managed')
    expect(state.settings.mediaCacheLimitMb).toBe(2048)
    expect(state.settings.videoCanvasWidth).toBe(1920)
    expect(state.settings.videoCanvasHeight).toBe(1080)
    expect(state.settings.videoCanvasFps).toBe(30)
  })

  it('persists video export/image defaults and normalizes invalid values', async () => {
    await setUserSettings({
      videoExportHeight: 720,
      videoExportFps: 60,
      videoExportCrf: 23,
      videoImageDurationSec: 2.5,
    })
    _resetUserStoreForTests()
    let state = await getUserState()
    expect(state.settings.videoExportHeight).toBe(720)
    expect(state.settings.videoExportFps).toBe(60)
    expect(state.settings.videoExportCrf).toBe(23)
    expect(state.settings.videoImageDurationSec).toBe(2.5)

    await setUserSettings({
      videoExportHeight: 999 as unknown as 1080,
      videoExportFps: 999 as unknown as 30,
      videoExportCrf: 999,
      videoImageDurationSec: 500,
    })
    _resetUserStoreForTests()
    state = await getUserState()
    expect(state.settings.videoExportHeight).toBe(1080)
    expect(state.settings.videoExportFps).toBe(30)
    expect(state.settings.videoExportCrf).toBe(51)
    expect(state.settings.videoImageDurationSec).toBe(60)

    await setUserSettings({
      videoProxyEnabled: false,
      videoProxyHeight: 540,
      videoLongSourceThresholdSec: 180,
      videoStoragePolicy: 'linked',
      mediaCacheLimitMb: 4096,
    })
    _resetUserStoreForTests()
    state = await getUserState()
    expect(state.settings.videoProxyEnabled).toBe(false)
    expect(state.settings.videoProxyHeight).toBe(540)
    expect(state.settings.videoLongSourceThresholdSec).toBe(180)
    expect(state.settings.videoStoragePolicy).toBe('linked')
    expect(state.settings.mediaCacheLimitMb).toBe(4096)
    await setUserSettings({
      videoProxyHeight: 1234 as unknown as 720,
      videoLongSourceThresholdSec: 99999,
      videoStoragePolicy: 'cloud' as unknown as 'managed',
      mediaCacheLimitMb: 1,
    })
    _resetUserStoreForTests()
    state = await getUserState()
    expect(state.settings.videoProxyHeight).toBe(720)
    expect(state.settings.videoLongSourceThresholdSec).toBe(3600)
    expect(state.settings.videoStoragePolicy).toBe('managed')
    expect(state.settings.mediaCacheLimitMb).toBe(32)
    await setUserSettings({ videoLongSourceThresholdSec: 1 })
    _resetUserStoreForTests()
    state = await getUserState()
    expect(state.settings.videoLongSourceThresholdSec).toBe(10)

    await setUserSettings({
      videoCanvasWidth: 1279,
      videoCanvasHeight: 719,
      videoCanvasFps: 60,
    })
    _resetUserStoreForTests()
    state = await getUserState()
    expect(state.settings.videoCanvasWidth).toBe(1280)
    expect(state.settings.videoCanvasHeight).toBe(720)
    expect(state.settings.videoCanvasFps).toBe(60)
    await setUserSettings({ videoCanvasWidth: 99999, videoCanvasHeight: 1, videoCanvasFps: 999 })
    _resetUserStoreForTests()
    state = await getUserState()
    expect(state.settings.videoCanvasWidth).toBe(7680)
    expect(state.settings.videoCanvasHeight).toBe(16)
    expect(state.settings.videoCanvasFps).toBe(240)
  })

  it('clears recents without touching the last project', async () => {
    await addRecentProject('D:\\music\\Alpha')
    await setLastProject('D:\\music\\Alpha')
    const state = await clearRecentProjects()
    expect(state.recent).toEqual([])
    expect(state.lastProjectPath).toBe('D:\\music\\Alpha')
  })

  it('ignores corrupt files and falls back to defaults', async () => {
    await addRecentProject('D:\\music\\Alpha')
    const { writeFile } = await import('node:fs/promises')
    await writeFile(userStateFile(), '{ not json', 'utf8')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    _resetUserStoreForTests()
    const state = await getUserState()
    warn.mockRestore()
    expect(state.recent).toEqual([])
    expect(state.settings.restoreLastProject).toBe(true)
    expect(state.settings.midiInputEnabled).toBe(true)
  })
})
