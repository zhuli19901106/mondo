import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'

export function TitleBar() {
  const project = useProjectStore((s) => s.project)
  const isDirty = useProjectStore((s) => s.isDirty)
  const projectPath = useProjectStore((s) => s.projectPath)
  const recentProjects = useProjectStore((s) => s.recentProjects)
  const saveProject = useProjectStore((s) => s.saveProject)
  const loadProject = useProjectStore((s) => s.loadProject)
  const newProject = useProjectStore((s) => s.newProject)
  const undo = useProjectStore((s) => s.undo)
  const redo = useProjectStore((s) => s.redo)
  const canUndo = useProjectStore((s) => s.canUndo())
  const canRedo = useProjectStore((s) => s.canRedo())
  const bounceProjectToWav = useProjectStore((s) => s.bounceProjectToWav)
  const isBouncing = useProjectStore((s) => s.isBouncing)
  const [showRecent, setShowRecent] = useState(false)

  const baseName = projectPath ? projectPath.split(/[\\/]/).pop() : 'Untitled'
  const display = `${baseName} — Mondo${isDirty ? ' — *' : ''}`
  useEffect(() => {
    void window.mondo.setTitle(display)
    document.title = display
  }, [display])

  useEffect(() => {
    useProjectStore.getState().loadRecentFromStorage()
  }, [])

  const onSave = async () => {
    await saveProject()
  }
  const onSaveAs = async () => {
    await saveProject(undefined) // forces picker
  }
  const onOpen = async () => {
    const dir = await window.mondo.pickProjectDirectory('open')
    if (!dir) return
    await loadProject(dir)
  }

  const onBounce = async () => {
    const state = useProjectStore.getState()
    let end = 0
    for (const c of state.project.clips) {
      const v = c.startTime + c.duration
      if (v > end) end = v
    }
    if (end === 0) return
    const target = await window.mondo.saveWavDialog(state.project.name || 'bounce')
    if (!target) return
    try {
      const wav = await bounceProjectToWav({ startSec: 0, endSec: end, sampleRate: 48000, channels: 2 })
      await window.mondo.writeFile(target, wav)
    } catch (e) {
      console.error('Bounce failed', e)
    }
  }

  useEffect(() => {
    const off = window.mondo.onMenuAction((action, _payload) => {
      if (action === 'file:new') newProject()
      else if (action === 'file:open') void onOpen()
      else if (action === 'file:save') void onSave()
      else if (action === 'file:saveAs') void onSaveAs()
      else if (action === 'edit:undo') undo()
      else if (action === 'edit:redo') redo()
    })
    return off
  }, [newProject, undo, redo])

  return (
    <div className="titlebar">
      <div className="titlebar-section">
        <button className="mini-btn" onClick={newProject} title="New (Ctrl+N)">
          New
        </button>
        <button className="mini-btn" onClick={onOpen} title="Open (Ctrl+O)">
          Open
        </button>
        <button className="mini-btn" onClick={onSave} title="Save (Ctrl+S)">
          Save
        </button>
        <button className="mini-btn" onClick={onSaveAs} title="Save As (Ctrl+Shift+S)">
          Save As
        </button>
        <button
          className="mini-btn"
          onClick={onBounce}
          disabled={isBouncing}
          title="Bounce to WAV"
        >
          {isBouncing ? 'Bouncing…' : 'Bounce'}
        </button>
        <div
          className="recent-wrap"
          onMouseLeave={() => setShowRecent(false)}
        >
          <button
            className="mini-btn"
            onClick={() => setShowRecent((v) => v && recentProjects.length > 0 ? false : true)}
            title="Recent projects"
          >
            Recent ▾
          </button>
          {showRecent && recentProjects.length > 0 && (
            <div className="recent-popup">
              {recentProjects.map((p) => (
                <div
                  key={p}
                  className="recent-item"
                  onClick={() => {
                    setShowRecent(false)
                    void loadProject(p)
                  }}
                  title={p}
                >
                  {p.split(/[\\/]/).pop()}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="titlebar-name">{display}</div>
      <div className="titlebar-section">
        <button
          className="mini-btn"
          disabled={!canUndo}
          onClick={undo}
          title="Undo (Ctrl+Z)"
        >
          ↶
        </button>
        <button
          className="mini-btn"
          disabled={!canRedo}
          onClick={redo}
          title="Redo (Ctrl+Shift+Z)"
        >
          ↷
        </button>
      </div>
    </div>
  )
}
