// 工程文件树：像 VS Code / 文件管理器一样展示当前工程目录。
// 只做文件管理；音频/MIDI 的业务导入仍走“媒体”页。

import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { requestConfirm } from '../state/confirmStore'
import type { ProjectTreeEntry } from '../api/mondoApi'

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function extLabel(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase()
  if (!ext || ext === name.toLowerCase()) return '·'
  if (['wav', 'mp3', 'flac', 'ogg', 'm4a'].includes(ext)) return '♪'
  if (['mid', 'midi'].includes(ext)) return '♬'
  if (['json', 'xml', 'txt', 'md'].includes(ext)) return '≡'
  if (['png', 'jpg', 'jpeg', 'webp', 'svg'].includes(ext)) return '▣'
  return ext.slice(0, 3)
}

function isMediaFile(name: string): boolean {
  return /\.(wav|mp3|flac|ogg|m4a|mid|midi|xml|json)$/i.test(name)
}

export function WorkspaceTree() {
  const projectPath = useProjectStore((s) => s.projectPath)
  const [entries, setEntries] = useState<ProjectTreeEntry[]>([])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; entry: ProjectTreeEntry } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const initialized = useRef(false)
  const renameInputRef = useRef<HTMLInputElement>(null)

  const refresh = async (silent = true) => {
    if (!projectPath) {
      setEntries([])
      return
    }
    if (typeof window.mondo.listProjectTree !== 'function') {
      setError('文件树需要重启 dev 后生效。')
      return
    }
    try {
      if (!silent) setBusy(true)
      const tree = await window.mondo.listProjectTree()
      setEntries(tree)
      setError('')
      if (!initialized.current) {
        initialized.current = true
        const topDirs = tree.filter((e) => e.kind === 'directory').map((e) => e.path)
        setExpanded(new Set(topDirs))
      }
    } catch (err) {
      setError(String(err))
    } finally {
      if (!silent) setBusy(false)
    }
  }

  useEffect(() => {
    initialized.current = false
    setEntries([])
    setExpanded(new Set())
    void refresh(false)
    if (!projectPath) return
    const timer = window.setInterval(() => void refresh(true), 1500)
    return () => window.clearInterval(timer)
  }, [projectPath])

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [menu])

  useEffect(() => {
    if (renaming) {
      requestAnimationFrame(() => {
        renameInputRef.current?.focus()
        renameInputRef.current?.select()
      })
    }
  }, [renaming])

  const beginRename = (entry: ProjectTreeEntry) => {
    setMenu(null)
    setRenaming(entry.path)
    setRenameValue(entry.name)
  }

  const commitRename = async () => {
    if (!renaming) return
    const name = renameValue.trim()
    setRenaming(null)
    if (!name) return
    const result = await window.mondo.renameProjectEntry(renaming, name)
    if (!result.ok) setError(result.error ?? '重命名失败')
    await refresh(false)
  }

  const copyEntry = async (entry: ProjectTreeEntry) => {
    setMenu(null)
    const result = await window.mondo.copyProjectEntry(entry.path)
    if (!result.ok) setError(result.error ?? '复制失败')
    await refresh(false)
  }

  const deleteEntry = async (entry: ProjectTreeEntry) => {
    setMenu(null)
    const ok = await requestConfirm({
      title: '删除文件',
      message: `删除“${entry.name}”？`,
      detail: '只删除工程目录里的文件，不影响工程数据。',
      confirmLabel: '删除',
      danger: true,
    })
    if (!ok) return
    const result = await window.mondo.deleteProjectEntry(entry.path)
    if (!result.ok) setError(result.error ?? '删除失败')
    await refresh(false)
  }

  const createFolder = async () => {
    const result = await window.mondo.createProjectFolder('新建文件夹')
    if (!result.ok) {
      setError(result.error ?? '新建文件夹失败')
      return
    }
    await refresh(false)
    if (result.path) {
      const entry = findEntry(entries, result.path)
      if (entry) beginRename(entry)
    }
  }

  const count = useMemo(() => {
    let files = 0
    let dirs = 0
    const walk = (items: ProjectTreeEntry[]) => {
      for (const item of items) {
        if (item.kind === 'directory') {
          dirs++
          walk(item.children ?? [])
        } else {
          files++
        }
      }
    }
    walk(entries)
    return { files, dirs }
  }, [entries])

  if (!projectPath) {
    return (
      <div className="workspace-tree empty">
        <div className="tree-empty-title">工程还没有保存到磁盘</div>
        <div className="tree-empty-sub">保存工程后，这里会显示 project.json、media、renders 等文件。</div>
      </div>
    )
  }

  return (
    <div className="workspace-tree" onClick={() => setMenu(null)}>
      <div className="tree-toolbar">
        <div className="tree-title" title={projectPath}>
          <span className="tree-title-name">{projectPath.split(/[\\/]/).pop()}</span>
          <span className="tree-title-meta">{count.files} 文件 · {count.dirs} 目录</span>
        </div>
        <div className="tree-actions">
          <button className="mini-btn" onClick={() => void refresh(false)} disabled={busy} title="刷新">
            ⟳
          </button>
          <button className="mini-btn" onClick={() => void createFolder()} title="新建文件夹">＋</button>
        </div>
      </div>

      {error ? <div className="tree-error">{error}</div> : null}

      <div className="tree-list">
        {entries.length === 0 ? (
          <div className="tree-empty-sub">目录为空</div>
        ) : (
          entries.map((entry) => (
            <TreeRow
              key={entry.path}
              entry={entry}
              depth={0}
              expanded={expanded}
              renaming={renaming}
              renameValue={renameValue}
              renameInputRef={renameInputRef}
              onRenameValue={setRenameValue}
              onCommitRename={() => void commitRename()}
              onCancelRename={() => setRenaming(null)}
              onToggle={(path) => {
                setExpanded((prev) => {
                  const next = new Set(prev)
                  if (next.has(path)) next.delete(path)
                  else next.add(path)
                  return next
                })
              }}
              onMenu={(e, item) => {
                e.preventDefault()
                e.stopPropagation()
                setMenu({ x: e.clientX, y: e.clientY, entry: item })
              }}
              onOpen={(item) => void window.mondo.openProjectEntry(item.path)}
            />
          ))
        )}
      </div>

      <div className="tree-footer">双击打开 · 右键重命名 / 复制 / 删除 · 每 1.5 秒自动刷新</div>

      {menu ? (
        <div
          className="tree-context-menu"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button onClick={() => { setMenu(null); void window.mondo.openProjectEntry(menu.entry.path) }}>
            打开
          </button>
          <button onClick={() => { setMenu(null); void window.mondo.revealProjectEntry(menu.entry.path) }}>
            在文件夹中显示
          </button>
          <button onClick={() => beginRename(menu.entry)}>重命名</button>
          <button onClick={() => void copyEntry(menu.entry)}>复制副本</button>
          <button onClick={() => void deleteEntry(menu.entry)} className="danger">
            删除
          </button>
        </div>
      ) : null}
    </div>
  )
}

function findEntry(items: ProjectTreeEntry[], path: string): ProjectTreeEntry | null {
  for (const item of items) {
    if (item.path === path) return item
    if (item.children) {
      const found = findEntry(item.children, path)
      if (found) return found
    }
  }
  return null
}

function TreeRow({
  entry,
  depth,
  expanded,
  renaming,
  renameValue,
  renameInputRef,
  onRenameValue,
  onCommitRename,
  onCancelRename,
  onToggle,
  onMenu,
  onOpen,
}: {
  entry: ProjectTreeEntry
  depth: number
  expanded: Set<string>
  renaming: string | null
  renameValue: string
  renameInputRef: React.RefObject<HTMLInputElement>
  onRenameValue: (value: string) => void
  onCommitRename: () => void
  onCancelRename: () => void
  onToggle: (path: string) => void
  onMenu: (e: React.MouseEvent, entry: ProjectTreeEntry) => void
  onOpen: (entry: ProjectTreeEntry) => void
}) {
  const isDir = entry.kind === 'directory'
  const isOpen = expanded.has(entry.path)
  const isRenaming = renaming === entry.path
  return (
    <>
      <div
        className={`tree-row ${isDir ? 'dir' : 'file'} ${isRenaming ? 'renaming' : ''}`}
        style={{ paddingLeft: 6 + depth * 14 }}
        onClick={() => {
          if (isRenaming) return
          if (isDir) onToggle(entry.path)
        }}
        onDoubleClick={() => {
          if (!isDir && !isRenaming) onOpen(entry)
        }}
        onContextMenu={(e) => onMenu(e, entry)}
        title={`${entry.relativePath}\n${isDir ? '右键管理' : '双击打开'}`}
      >
        <span className="tree-caret">{isDir ? (isOpen ? '▾' : '▸') : ''}</span>
        <span className={`tree-icon ${isDir ? 'dir' : isMediaFile(entry.name) ? 'media' : ''}`}>
          {isDir ? '▣' : extLabel(entry.name)}
        </span>
        {isRenaming ? (
          <input
            ref={renameInputRef}
            className="tree-rename-input"
            value={renameValue}
            onChange={(e) => onRenameValue(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                onCommitRename()
              } else if (e.key === 'Escape') {
                e.preventDefault()
                onCancelRename()
              }
            }}
            onBlur={onCommitRename}
          />
        ) : (
          <span className="tree-name">{entry.name}</span>
        )}
        {!isRenaming && (
          <span className="tree-meta">
            {isDir ? `${entry.children?.length ?? 0}` : formatSize(entry.size)}
          </span>
        )}
      </div>
      {isDir && isOpen && entry.children
        ? entry.children.map((child) => (
            <TreeRow
              key={child.path}
              entry={child}
              depth={depth + 1}
              expanded={expanded}
              renaming={renaming}
              renameValue={renameValue}
              renameInputRef={renameInputRef}
              onRenameValue={onRenameValue}
              onCommitRename={onCommitRename}
              onCancelRename={onCancelRename}
              onToggle={onToggle}
              onMenu={onMenu}
              onOpen={onOpen}
            />
          ))
        : null}
    </>
  )
}
