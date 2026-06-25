// Help 弹窗 —— Help > Documentation / Shortcuts / About
// 共享一个 backdrop + modal shell；内容由 helpOpen 决定

import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'

type Which = 'documentation' | 'shortcuts' | 'about'

const TITLES: Record<Which, string> = {
  documentation: 'Documentation',
  shortcuts: 'Keyboard Shortcuts',
  about: 'About Mondo',
}

export function HelpDialogs() {
  const helpOpen = useProjectStore((s) => s.helpOpen)
  const closeHelp = useProjectStore((s) => s.closeHelp)
  const [versions, setVersions] = useState<{ app: string; electron: string; node: string; builtAt: string } | null>(null)

  useEffect(() => {
    if (helpOpen === 'about' && !versions) {
      void window.mondo.getVersions().then((v) => setVersions(v))
    }
  }, [helpOpen, versions])

  // ESC 关闭
  useEffect(() => {
    if (!helpOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeHelp()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [helpOpen, closeHelp])

  if (!helpOpen) return null

  return (
    <div className="modal-backdrop" onClick={closeHelp}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{TITLES[helpOpen]}</h3>
        {helpOpen === 'documentation' && <DocumentationContent />}
        {helpOpen === 'shortcuts' && <ShortcutsContent />}
        {helpOpen === 'about' && <AboutContent versions={versions} />}
        <div className="modal-actions">
          <button onClick={closeHelp}>Close</button>
        </div>
      </div>
    </div>
  )
}

function DocumentationContent() {
  return (
    <div className="help-doc">
      <p>
        <strong>Mondo</strong> is a personal AI-driven Digital Audio Workstation built on Electron + React.
      </p>
      <h4>Quick Start</h4>
      <ol>
        <li><em>File &gt; New Project</em> to start a fresh session.</li>
        <li><em>File &gt; Import Audio...</em> to load WAV / MP3 / MIDI files.</li>
        <li>Drop clips onto tracks in the Arrange view.</li>
        <li>Press <kbd>Space</kbd> to play / pause; <kbd>Home</kbd> to return to the start.</li>
      </ol>
      <h4>Key Concepts</h4>
      <ul>
        <li><strong>Arrange View</strong> — multi-track timeline, drag clips, edit groups.</li>
        <li><strong>Detail View</strong> — single-clip waveform / piano-roll editor.</li>
        <li><strong>Track Header</strong> — color, fader, pan, mute/solo, record arm.</li>
        <li><strong>Effect Rack</strong> — per-track effect chain (bounce, etc.).</li>
        <li><strong>Favorites</strong> — pin common commands for quick access.</li>
      </ul>
      <h4>Project Storage</h4>
      <p>
        Projects are stored as a directory containing <code>project.json</code> and <code>media/</code>.
        Schema version is tracked in JSON; old projects are auto-migrated on load.
      </p>
      <h4>Get Help</h4>
      <p>
        Use <em>Help &gt; Open Logs Folder</em> to inspect logs when something goes wrong.
      </p>
    </div>
  )
}

function ShortcutsContent() {
  // 直接复用 commandBus.list() 拿全部命令，按前缀分组
  // 简化：硬编码核心快捷键 + 动态遍历 commandBus 补全
  const groups: { label: string; rows: { label: string; shortcut?: string }[] }[] = [
    {
      label: 'Transport',
      rows: [
        { label: 'Play / Pause', shortcut: 'Space' },
        { label: 'Stop', shortcut: '—' },
        { label: 'Return to Start', shortcut: 'Home' },
      ],
    },
    {
      label: 'File',
      rows: [
        { label: 'New Project', shortcut: 'Ctrl+N' },
        { label: 'Open Project...', shortcut: 'Ctrl+O' },
        { label: 'Save Project', shortcut: 'Ctrl+S' },
        { label: 'Save As...', shortcut: 'Ctrl+Shift+S' },
        { label: 'Import Audio...', shortcut: 'Ctrl+I' },
        { label: 'Export Bounce...', shortcut: 'Ctrl+E' },
      ],
    },
    {
      label: 'Edit',
      rows: [
        { label: 'Undo', shortcut: 'Ctrl+Z' },
        { label: 'Redo', shortcut: 'Ctrl+Shift+Z' },
        { label: 'Delete', shortcut: 'Del' },
        { label: 'Select All', shortcut: 'Ctrl+A' },
        { label: 'Deselect', shortcut: 'Esc' },
      ],
    },
    {
      label: 'Multitrack',
      rows: [
        { label: 'Add Audio Track', shortcut: 'Ctrl+T' },
        { label: 'Add MIDI Track', shortcut: 'Ctrl+M' },
        { label: 'Toggle Effect Rack', shortcut: 'F9' },
      ],
    },
    {
      label: 'View',
      rows: [
        { label: 'Zoom In', shortcut: 'Ctrl+=' },
        { label: 'Zoom Out', shortcut: 'Ctrl+-' },
        { label: 'Zoom to Fit', shortcut: 'Ctrl+0' },
        { label: 'Zoom to Selection', shortcut: 'Ctrl+Shift+0' },
        { label: 'Snap to Grid', shortcut: 'Shift+G' },
        { label: 'Snap to Clip Edges', shortcut: 'Shift+E' },
        { label: 'Snap to Playhead', shortcut: 'Shift+P' },
      ],
    },
    {
      label: 'Window',
      rows: [
        { label: 'New Project Window', shortcut: 'Ctrl+Shift+N' },
        { label: 'Close Window', shortcut: 'Ctrl+W' },
      ],
    },
  ]
  return (
    <div className="help-shortcuts">
      {groups.map((g) => (
        <div key={g.label} className="shortcut-group">
          <h4>{g.label}</h4>
          <table>
            <tbody>
              {g.rows.map((r) => (
                <tr key={r.label}>
                  <td>{r.label}</td>
                  <td className="shortcut-key">{r.shortcut ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}

function AboutContent({ versions }: { versions: { app: string; electron: string; node: string; builtAt: string } | null }) {
  return (
    <div className="help-about">
      <p>
        <strong>Mondo</strong> — a personal AI-driven DAW.
      </p>
      <table>
        <tbody>
          <tr><td>App version</td><td>{versions?.app ?? '...'}</td></tr>
          <tr><td>Electron</td><td>{versions?.electron ?? '...'}</td></tr>
          <tr><td>Node.js</td><td>{versions?.node ?? '...'}</td></tr>
          <tr><td>Build</td><td>{versions?.builtAt ?? '...'}</td></tr>
        </tbody>
      </table>
      <p className="muted">Built with React, Zustand, and Web Audio API.</p>
    </div>
  )
}
