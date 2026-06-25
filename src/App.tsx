import { useEffect, useRef } from 'react'
import { TransportBar } from './components/TransportBar'
import { ArrangeView } from './views/ArrangeView'
import { DetailView } from './views/DetailView'
import { MixerView } from './views/MixerView'
import { MediaBrowser } from './components/MediaBrowser'
import { TitleBar } from './components/TitleBar'
import { MenuBar } from './components/MenuBar'
import { ProjectSettingsDialog } from './components/ProjectSettingsDialog'
import { PreferencesDialog } from './components/PreferencesDialog'
import {
  ClipRenameDialog,
  ClipColorDialog,
  ClipGainDialog,
  ClipPropertiesDialog,
  TrackRenameDialog,
} from './components/ClipDialogs'
import { EffectRack } from './components/EffectRack'
import { TrackContextMenu } from './components/TrackHeader'
import { HelpDialogs } from './components/HelpDialogs'
import { InstrumentPickerHost } from './components/InstrumentPicker'
import { useProjectStore } from './state/projectStore'
import { getAudioEngine } from './audio/AudioEngine'
import { commandBus } from './commands/bus'
import { registerAllCommands } from './commands/registry'
import { installShortcuts } from './commands/shortcut'

const AUTOSAVE_MS = 60_000

export default function App() {
  const isPlaying = useProjectStore((s) => s.isPlaying)
  const setCurrentTime = useProjectStore((s) => s.setCurrentTime)
  const setPlaying = useProjectStore((s) => s.setPlaying)
  const loopStart = useProjectStore((s) => s.loopStart)
  const loopEnd = useProjectStore((s) => s.loopEnd)
  const saveProject = useProjectStore((s) => s.saveProject)
  const isDirty = useProjectStore((s) => s.isDirty)
  const projectPath = useProjectStore((s) => s.projectPath)
  const isDirtyRef = useRef(isDirty)
  const projectPathRef = useRef(projectPath)

  useEffect(() => {
    isDirtyRef.current = isDirty
  }, [isDirty])
  useEffect(() => {
    projectPathRef.current = projectPath
  }, [projectPath])

  useEffect(() => {
    let raf = 0
    const tick = () => {
      const engine = getAudioEngine()
      const state = useProjectStore.getState()
      if (engine.isPlaying) {
        const t = engine.getCurrentTime()
        state.setCurrentTime(t)
        if (loopStart !== null && loopEnd !== null && t >= loopEnd) {
          void engine.seek(state.project.tracks, state.project.clips, loopStart)
        } else if (engine.hasEnded) {
          engine.stop()
          setPlaying(false)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [setCurrentTime, setPlaying, loopStart, loopEnd])

  // Auto-save: 60s after any commit, if dirty + has path, save silently
  useEffect(() => {
    const id = window.setInterval(() => {
      if (isDirtyRef.current && projectPathRef.current) {
        void saveProject(projectPathRef.current)
      }
    }, AUTOSAVE_MS)
    return () => window.clearInterval(id)
  }, [saveProject])

  // beforeunload: warn if dirty
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (useProjectStore.getState().isDirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  // L6: 注册所有命令 + 启动快捷键监听
  useEffect(() => {
    registerAllCommands()
    installShortcuts()
    // 收到 main menu action 后 dispatch
    const off = window.mondo.onMenuAction((action, payload) => {
      void commandBus.dispatch(action, { source: 'menu', payload })
    })
    return off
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
      <TitleBar />
      <MenuBar />
      <ProjectSettingsDialog />
      <PreferencesDialog />
      <ClipRenameDialog />
      <ClipColorDialog />
      <ClipGainDialog />
      <ClipPropertiesDialog />
      <TrackRenameDialog />
      <EffectRack />
      <TrackContextMenu />
      <HelpDialogs />
      <InstrumentPickerHost />
      <TransportBar />
      <div className="main-area">
        <MediaBrowser />
        <div className="center-stack">
          <ViewSwitch />
        </div>
      </div>
    </div>
  )
}

function ViewSwitch() {
  const view = useProjectStore((s) => s.ui.view)
  if (view === 'mixer') return <MixerView />
  if (view === 'detail') return <DetailView />
  return (
    <>
      <ArrangeView />
      <DetailView />
    </>
  )
}
