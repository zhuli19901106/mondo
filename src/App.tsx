import { useEffect, useRef, useState } from 'react'
import { TransportBar } from './components/TransportBar'
import { ArrangeView } from './views/ArrangeView'
import { DetailView } from './views/DetailView'
import { ScoreWorkspace } from './components/score/ScoreWorkspace'
import { PerformanceWorkspace } from './components/performance/PerformanceWorkspace'
import { VideoWorkspace } from './views/VideoWorkspace'
import { MediaBrowser } from './components/MediaBrowser'
import { MenuBar } from './components/MenuBar'
import { StatusBar } from './components/StatusBar'
import { ArrangeToolbar } from './components/ArrangeToolbar'
import { ProjectSettingsDialog } from './components/ProjectSettingsDialog'
import { PreferencesDialog } from './components/PreferencesDialog'
import { MetronomeDialog } from './components/MetronomeDialog'
import {
  ClipRenameDialog,
  ClipColorDialog,
  ClipGainDialog,
  ClipPropertiesDialog,
  TrackRenameDialog,
} from './components/ClipDialogs'
import { TimeStretchDialog } from './components/TimeStretchDialog'
import { AudioProcessDialog } from './components/AudioProcessDialog'
import { ExportAudioDialog } from './components/ExportAudioDialog'
import { ExportVideoDialog } from './components/ExportVideoDialog'
import { BatchExportDialog } from './components/BatchExportDialog'
import { MissingMediaDialog } from './components/MissingMediaDialog'
import { RecoveryDialog } from './components/RecoveryDialog'
import { BatchProcessDialog } from './components/BatchProcessDialog'
import { EffectRack } from './components/EffectRack'
import { TrackContextMenu } from './components/TrackHeader'
import { HelpDialogs } from './components/HelpDialogs'
import { InstrumentPickerHost } from './components/InstrumentPicker'
import { TrackAutomationHost } from './components/performance/TrackAutomationHost'
import { SamplerEditor } from './components/SamplerEditor'
import { MixAnalysisDialog } from './components/MixAnalysisDialog'
import { AssistantBall } from './components/AssistantBall'
import { AssistantPanel } from './components/AssistantPanel'
import { CommandPalette } from './components/CommandPalette'
import { TransactionHistoryDialog } from './components/TransactionHistoryDialog'
import { NotificationHost } from './components/NotificationHost'
import { ConfirmDialog } from './components/ConfirmDialog'
import { useProjectStore } from './state/projectStore'
import { initAssistant } from './state/assistantStore'
import { getAudioEngine } from './audio/AudioEngine'
import { restoreLocalFontEntries } from './video/localFonts'
import { commandBus } from './commands/bus'
import { registerAllCommands } from './commands/registry'
import { installShortcuts } from './commands/shortcut'
import { installPlayheadKeys } from './commands/playheadKeys'
import {
  DEFAULT_AUTO_RECOVERY_INTERVAL_MS,
  normalizeAutoRecoveryEnabled,
  normalizeAutoRecoveryIntervalMs,
} from './project/recoveryOptions'

const AUTOSAVE_MS = 60_000

export default function App() {
  const setCurrentTime = useProjectStore((s) => s.setCurrentTime)
  const setPlaying = useProjectStore((s) => s.setPlaying)
  const setPaused = useProjectStore((s) => s.setPaused)
  const saveProject = useProjectStore((s) => s.saveProject)
  const isDirty = useProjectStore((s) => s.isDirty)
  const projectPath = useProjectStore((s) => s.projectPath)
  const projectName = useProjectStore((s) => s.project.name)
  const isDirtyRef = useRef(isDirty)
  const projectPathRef = useRef(projectPath)
  const [recoveryPrefs, setRecoveryPrefs] = useState({
    enabled: true,
    intervalMs: DEFAULT_AUTO_RECOVERY_INTERVAL_MS,
  })

  useEffect(() => {
    isDirtyRef.current = isDirty
  }, [isDirty])
  useEffect(() => {
    projectPathRef.current = projectPath
  }, [projectPath])

  // 原生标题栏 + 主进程关闭确认用的 dirty 状态
  useEffect(() => {
    const base = projectPath ? projectPath.split(/[\\/]/).pop() : projectName || '未命名'
    const title = `${base} — Mondo${isDirty ? ' — *' : ''}`
    void window.mondo.setTitle(title)
    document.title = title
  }, [projectName, projectPath, isDirty])

  useEffect(() => {
    void window.mondo.setDirty(isDirty)
  }, [isDirty])

  useEffect(() => {
    void useProjectStore.getState().restoreSession()
  }, [])

  // R2-G3：启动时恢复本地字体库（FontFace 按登记路径重新加载；失败不阻断）
  useEffect(() => {
    const api = window.mondo
    if (!api?.readFileBytes) return
    void restoreLocalFontEntries(api).catch((err) =>
      console.warn('[mondo] 恢复本地字体失败:', err),
    )
  }, [])

  // R1-C：读取/监听自动恢复偏好（应用级 state.json；首选项修改时广播）
  useEffect(() => {
    let disposed = false
    void window.mondo
      .getUserState()
      .then((user) => {
        if (disposed) return
        setRecoveryPrefs({
          enabled: normalizeAutoRecoveryEnabled(user.settings.autoRecoveryEnabled),
          intervalMs: normalizeAutoRecoveryIntervalMs(user.settings.autoRecoveryIntervalMs),
        })
      })
      .catch((err) => {
        console.warn('[mondo] 读取自动恢复偏好失败:', err)
      })
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent).detail as
        | { enabled?: unknown; intervalMs?: unknown }
        | undefined
      setRecoveryPrefs({
        enabled: normalizeAutoRecoveryEnabled(detail?.enabled),
        intervalMs: normalizeAutoRecoveryIntervalMs(detail?.intervalMs),
      })
    }
    window.addEventListener('mondo:recoveryPrefsChanged', onChanged)
    return () => {
      disposed = true
      window.removeEventListener('mondo:recoveryPrefsChanged', onChanged)
    }
  }, [])

  useEffect(() => {
    let raf = 0
    const tick = () => {
      const engine = getAudioEngine()
      const state = useProjectStore.getState()
      if (engine.isPlaying) {
        const t = engine.getCurrentTime()
        state.setCurrentTime(t)
      }
      if (engine.hasEnded && state.isPlaying) {
        const t = engine.getCurrentTime()
        state.setCurrentTime(t)
        engine.stop()
        setPlaying(false)
        setPaused(false)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [setCurrentTime, setPlaying, setPaused])

  // Auto-save: 60s after any commit, if dirty + has path, save silently.
  // 播放中不做自动保存：编码 WAV + IPC 会占用主线程，容易造成音频卡顿。
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!isDirtyRef.current || !projectPathRef.current) return
      if (getAudioEngine().isPlaying) return
      void saveProject(projectPathRef.current)
    }, AUTOSAVE_MS)
    return () => window.clearInterval(id)
  }, [saveProject])

  // R1-C：崩溃恢复快照（脏工程变更后按偏好间隔防抖写入应用级恢复目录；不写目标工程目录）
  useEffect(() => {
    if (!recoveryPrefs.enabled) return
    let timer = 0
    let disposed = false
    const unsub = useProjectStore.subscribe((state, prev) => {
      if (state.recoveryInfo) return
      if (state.project === prev.project) return
      if (timer) window.clearTimeout(timer)
      const attempt = () => {
        if (disposed) return
        const current = useProjectStore.getState()
        if (!current.isDirty || current.recoveryInfo) return
        if (getAudioEngine().isPlaying) {
          timer = window.setTimeout(attempt, recoveryPrefs.intervalMs)
          return
        }
        void current.writeRecoverySnapshot()
      }
      timer = window.setTimeout(attempt, recoveryPrefs.intervalMs)
    })
    return () => {
      disposed = true
      if (timer) window.clearTimeout(timer)
      unsub()
    }
  }, [recoveryPrefs.enabled, recoveryPrefs.intervalMs])

  // L6: 注册所有命令 + 启动快捷键监听
  useEffect(() => {
    registerAllCommands()
    installShortcuts()
    const uninstallPlayheadKeys = installPlayheadKeys()
    const uninstallAssistant = initAssistant()
    // 收到 main menu action 后 dispatch
    const off = window.mondo.onMenuAction((action, payload) => {
      void commandBus.dispatch(action, { source: 'menu', payload })
    })
    return () => {
      uninstallPlayheadKeys()
      uninstallAssistant()
      off()
    }
  }, [])

  // L6.5: favorites 变更同步到主进程 menu（同时支持 addFav / removeFav）
  useEffect(() => {
    const unsub = useProjectStore.subscribe((s, prev) => {
      if (s.favorites !== prev.favorites) {
        void window.mondo.setMenuFavorites(s.favorites)
      }
    })
    // 启动时推一次
    void window.mondo.setMenuFavorites(useProjectStore.getState().favorites)
    return unsub
  }, [])

  // L6.5: 命令 enable / checked 状态同步给主进程 native menu
  useEffect(() => {
    const buildSnapshot = (): string => {
      const parts: string[] = []
      // enabled 状态
      for (const cmd of commandBus.list()) {
        const enabled = commandBus.isEnabled(cmd.id)
        const checked = commandBus.isChecked(cmd.id)
        // toggle 类命令没 checked 时不写 0 节省字节；只对非默认写
        if (!enabled) {
          parts.push(`${cmd.id}:0:${checked ? '1' : '0'}`)
        } else if (checked) {
          parts.push(`${cmd.id}:1:1`)
        }
      }
      return parts.join(';')
    }
    const push = () => void window.mondo.setMenuEnableSnapshot(buildSnapshot())
    // 启动 + 每次 commandBus / store 变更时推
    push()
    const unsubBus = commandBus.subscribe(push)
    const unsubStore = useProjectStore.subscribe(push)
    return () => {
      unsubBus()
      unsubStore()
    }
  }, [])

  return (
    <div className="app">
      <MenuBar />
      <TransportBar />
      <div className="workspace">
        <MediaBrowser />
        <main className="workspace-main">
          <ViewSwitch />
        </main>
      </div>
      <StatusBar />
      <ProjectSettingsDialog />
      <PreferencesDialog />
      <MetronomeDialog />
      <ClipRenameDialog />
      <ClipColorDialog />
      <ClipGainDialog />
      <ClipPropertiesDialog />
      <TimeStretchDialog />
      <AudioProcessDialog />
      <ExportAudioDialog />
      <ExportVideoDialog />
      <BatchExportDialog />
      <MissingMediaDialog />
      <RecoveryDialog />
      <BatchProcessDialog />
      <TrackRenameDialog />
      <EffectRack />
      <TrackContextMenu />
      <HelpDialogs />
      <InstrumentPickerHost />
      <TrackAutomationHost />
      <SamplerEditor />
      <MixAnalysisDialog />
      <AssistantBall />
      <AssistantPanel />
      <CommandPalette />
      <TransactionHistoryDialog />
      <ConfirmDialog />
      <NotificationHost />
    </div>
  )
}

function ViewSwitch() {
  const view = useProjectStore((s) => s.ui.view)

  if (view === 'performance') {
    return (
      <div className="view-container">
        <PerformanceWorkspace />
      </div>
    )
  }
  if (view === 'score') {
    return (
      <div className="view-container">
        <ScoreWorkspace />
      </div>
    )
  }
  if (view === 'detail') {
    return (
      <div className="view-container">
        <DetailView />
      </div>
    )
  }
  if (view === 'video') {
    return (
      <div className="view-container video-view-container">
        <VideoWorkspace />
      </div>
    )
  }
  return (
    <div className="view-container">
      <ArrangeToolbar />
      <ArrangeView />
    </div>
  )
}
