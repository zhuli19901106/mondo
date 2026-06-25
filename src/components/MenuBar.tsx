// L6 顶栏菜单 —— 在 TitleBar 下方独立一行（接近 Audition）。
// 每个按钮点击展开下拉，下拉里只显示命令 label + 快捷键提示。
// 动态 enable/disable：subscribe useProjectStore + commandBus。

import { useEffect, useMemo, useRef, useState } from 'react'
import { commandBus } from '../commands/bus'
import { useProjectStore } from '../state/projectStore'

type MenuKind = 'prefix' | 'favorites' | 'view' | 'empty'

interface MenuDef {
  label: string
  kind: MenuKind
  prefixes: string[]
}

const MENUS: MenuDef[] = [
  { label: 'File', kind: 'prefix', prefixes: ['file:'] },
  { label: 'Edit', kind: 'prefix', prefixes: ['edit:'] },
  { label: 'Multitrack', kind: 'prefix', prefixes: ['multitrack:'] },
  { label: 'Clip', kind: 'prefix', prefixes: ['clip:'] },
  { label: 'Effects', kind: 'prefix', prefixes: ['effects:'] },
  { label: 'Favorites', kind: 'favorites', prefixes: [] },
  { label: 'View', kind: 'view', prefixes: ['view:'] },
  { label: 'Window', kind: 'empty', prefixes: [] },
  { label: 'Help', kind: 'empty', prefixes: [] },
]

export function MenuBar() {
  const [, setTick] = useState(0)
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  // 订阅 store + commandBus 触发重渲染
  useEffect(() => {
    const unsubStore = useProjectStore.subscribe(() => setTick((t) => t + 1))
    const unsubBus = commandBus.subscribe(() => setTick((t) => t + 1))
    return () => {
      unsubStore()
      unsubBus()
    }
  }, [])

  // outside-click 关闭
  useEffect(() => {
    if (!openMenu) return
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current) return
      if (!rootRef.current.contains(e.target as Node)) setOpenMenu(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [openMenu])

  return (
    <div ref={rootRef} className="menu-bar">
      {MENUS.map((m) => (
        <button
          key={m.label}
          className={`menu-bar-btn ${openMenu === m.label ? 'open' : ''}`}
          onClick={() => setOpenMenu((cur) => (cur === m.label ? null : m.label))}
        >
          {m.label}
        </button>
      ))}
      {openMenu && <MenuPanel def={MENUS.find((m) => m.label === openMenu)!} onClose={() => setOpenMenu(null)} />}
    </div>
  )
}

function MenuPanel({ def, onClose }: { def: MenuDef; onClose: () => void }) {
  const state = useProjectStore.getState()
  // 触发重渲染：subscribe 在父组件已加，这里只读
  void state.favorites
  void state.ui.trackHeight
  const items = useMemo(() => {
    if (def.kind === 'favorites') return buildFavoritesItems()
    if (def.kind === 'view') return buildViewItems()
    if (def.kind === 'empty') return []
    return buildMenuItems(def.prefixes)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, state.favorites, state.ui.trackHeight, state.snapping, state.ui])
  return (
    <div className="menu-panel" onMouseLeave={onClose}>
      {items.length === 0 && <div className="menu-item disabled">（待 L6.x 实现）</div>}
      {items.map((it, i) =>
        it.kind === 'separator' ? (
          <div key={`sep-${i}`} className="menu-sep" />
        ) : (
          <MenuItemRow key={it.id + i} item={it} onClose={onClose} />
        ),
      )}
    </div>
  )
}

type BuiltItem =
  | { kind: 'separator' }
  | {
      kind: 'item'
      id: string
      label: string
      shortcut?: string
      enabled: boolean
      hasSubmenu?: boolean
      submenuItems?: BuiltItem[]
      dynamicLabel?: string
      checked?: boolean
    }

function buildMenuItems(prefixes: string[]): BuiltItem[] {
  if (prefixes.length === 0) return []
  const cmds = commandBus.list()
    .filter((c) => prefixes.some((p) => c.id.startsWith(p)))
    // FILE_OPEN_RECENT 单独处理
    .sort((a, b) => a.id.localeCompare(b.id))

  const items: BuiltItem[] = []
  let lastGroupKey = ''
  for (const cmd of cmds) {
    // 用第一个 ':' 后面的动词分组
    const verb = cmd.id.split(':')[1] ?? cmd.id
    const groupKey = groupKeyFor(verb)
    if (lastGroupKey && groupKey !== lastGroupKey) {
      items.push({ kind: 'separator' })
    }
    lastGroupKey = groupKey

    if (cmd.submenu) {
      // Open Recent 这类：渲染为 disabled 子项提示
      const subs = cmd.submenu()
      items.push({
        kind: 'item',
        id: cmd.id,
        label: cmd.label,
        shortcut: cmd.shortcut,
        enabled: true,
        hasSubmenu: true,
        submenuItems: subs.map((s) => ({
          kind: 'item',
          id: s.id,
          label: s.label,
          enabled: s.enabled ?? true,
          shortcut: s.shortcut,
        })),
      })
      continue
    }

    items.push({
      kind: 'item',
      id: cmd.id,
      label: cmd.label,
      shortcut: cmd.shortcut,
      enabled: commandBus.isEnabled(cmd.id),
      dynamicLabel: cmd.dynamicLabel?.(),
      checked: commandBus.isChecked(cmd.id),
    })
  }
  return items
}

function buildFavoritesItems(): BuiltItem[] {
  const favorites = useProjectStore.getState().favorites
  if (favorites.length === 0) {
    return [
      { kind: 'item', id: '__empty__', label: '(Empty) Add via right-click', enabled: false },
    ]
  }
  return favorites.map((id) => {
    const cmd = commandBus.get(id)
    return {
      kind: 'item',
      id: `fav:${id}`,
      label: cmd ? commandBus.resolveLabel(id) : id,
      shortcut: cmd?.shortcut,
      enabled: commandBus.isEnabled(id),
      hasSubmenu: true,
      submenuItems: [
        { kind: 'item', id: `favRun:${id}`, label: 'Run', enabled: commandBus.isEnabled(id) },
        { kind: 'separator' },
        { kind: 'item', id: `favRemove:${id}`, label: 'Remove from Favorites', enabled: true },
      ],
    }
  })
}

function buildViewItems(): BuiltItem[] {
  const items: BuiltItem[] = []
  const push = (id: string, prefix = '') => {
    const cmd = commandBus.get(id)
    if (!cmd) return
    items.push({
      kind: 'item',
      id: prefix ? `${prefix}|${id}` : id,
      label: cmd.label,
      shortcut: cmd.shortcut,
      enabled: commandBus.isEnabled(id),
      checked: commandBus.isChecked(id),
    })
  }

  // Zoom
  items.push({ kind: 'item', id: 'view:zoomIn', label: 'Zoom In', shortcut: 'Ctrl+=', enabled: commandBus.isEnabled('view:zoomIn'), checked: false })
  items.push({ kind: 'item', id: 'view:zoomOut', label: 'Zoom Out', shortcut: 'Ctrl+-', enabled: commandBus.isEnabled('view:zoomOut'), checked: false })
  items.push({ kind: 'item', id: 'view:zoomFit', label: 'Zoom to Fit', shortcut: 'Ctrl+0', enabled: true, checked: false })
  items.push({ kind: 'item', id: 'view:zoomSelection', label: 'Zoom to Selection', shortcut: 'Ctrl+Shift+0', enabled: commandBus.isEnabled('view:zoomSelection'), checked: false })
  items.push({ kind: 'separator' })

  // Snapping 子菜单
  items.push({
    kind: 'item',
    id: 'view:snapping',
    label: 'Snapping',
    enabled: true,
    hasSubmenu: true,
    submenuItems: [
      { kind: 'item', id: 'view:snapGrid', label: 'Snap to Grid', shortcut: 'Shift+G', enabled: commandBus.isEnabled('view:snapGrid'), checked: commandBus.isChecked('view:snapGrid') },
      { kind: 'item', id: 'view:snapClipEdges', label: 'Snap to Clip Edges', shortcut: 'Shift+E', enabled: commandBus.isEnabled('view:snapClipEdges'), checked: commandBus.isChecked('view:snapClipEdges') },
      { kind: 'item', id: 'view:snapPlayhead', label: 'Snap to Playhead', shortcut: 'Shift+P', enabled: commandBus.isEnabled('view:snapPlayhead'), checked: commandBus.isChecked('view:snapPlayhead') },
    ],
  })
  items.push({ kind: 'separator' })

  // Show / Hide 子菜单
  items.push({
    kind: 'item',
    id: 'view:showHide',
    label: 'Show / Hide',
    enabled: true,
    hasSubmenu: true,
    submenuItems: [
      { kind: 'item', id: 'view:showTimeRuler', label: 'Time Ruler', enabled: true, checked: commandBus.isChecked('view:showTimeRuler') },
      { kind: 'item', id: 'view:showMiniMap', label: 'Mini-map', enabled: true, checked: commandBus.isChecked('view:showMiniMap') },
      { kind: 'item', id: 'view:showHeaderDetails', label: 'Track Header Details', enabled: true, checked: commandBus.isChecked('view:showHeaderDetails') },
      { kind: 'item', id: 'view:showMediaBrowser', label: 'Media Browser', enabled: true, checked: commandBus.isChecked('view:showMediaBrowser') },
      { kind: 'item', id: 'view:showLevelMeters', label: 'Level Meters', enabled: true, checked: commandBus.isChecked('view:showLevelMeters') },
    ],
  })

  // Track Height 子菜单
  items.push({
    kind: 'item',
    id: 'view:trackHeight',
    label: 'Track Height',
    enabled: true,
    hasSubmenu: true,
    submenuItems: [
      { kind: 'item', id: 'view:trackHeightS', label: 'Small', enabled: true, checked: commandBus.isChecked('view:trackHeightS') },
      { kind: 'item', id: 'view:trackHeightM', label: 'Medium', enabled: true, checked: commandBus.isChecked('view:trackHeightM') },
      { kind: 'item', id: 'view:trackHeightL', label: 'Large', enabled: true, checked: commandBus.isChecked('view:trackHeightL') },
    ],
  })

  void push
  return items
}

function groupKeyFor(verb: string): string {
  // 简单按动词前缀分组
  if (/^(new|open|openRecent|openPath|clearRecent|close|save|saveAs|revert|import|export|projectSettings|exit)/.test(verb)) return 'a'
  if (/^(undo|redo|cut|copy|paste|delete|duplicate|selectAll|deselect|preferences)/.test(verb)) return 'b'
  if (/^(add|delete|rename|color)/.test(verb)) return 'c'
  if (/^(mute|solo|arm|mixer)/.test(verb)) return 'd'
  if (/^(rename|color|gain|properties|split|group|ungroup|lock|unlock|snapToZero)/.test(verb)) return 'e'
  if (/^(addGain|addPan|addInvertPhase|bypassAll|removeAll|toggleRack)/.test(verb)) return 'f'
  if (/^(zoomIn|zoomOut|zoomFit|zoomSelection)/.test(verb)) return 'g'
  if (/^(snap)/.test(verb)) return 'h'
  if (/^(show)/.test(verb)) return 'i'
  if (/^(trackHeight)/.test(verb)) return 'j'
  return 'z'
}

function MenuItemRow({ item, onClose }: { item: Extract<BuiltItem, { kind: 'item' }>; onClose: () => void }) {
  const [showSub, setShowSub] = useState(false)

  if (item.hasSubmenu) {
    return (
      <div
        className={`menu-item has-submenu ${item.enabled ? '' : 'disabled'}`}
        onMouseEnter={() => setShowSub(true)}
        onClick={() => {
          if (item.enabled) {
            void commandBus.dispatch(item.id, { source: 'menu' })
            onClose()
          }
        }}
      >
        <span>{item.label}</span>
        <span className="menu-accel">▸</span>
        {showSub && item.submenuItems && (
          <div className="menu-subpanel" onMouseLeave={() => setShowSub(false)}>
            {item.submenuItems.map((s, i) =>
              s.kind === 'item' ? (
                <SubItemRow key={s.id + i} item={s} onSelect={onClose} />
              ) : (
                <div key={`sep-${i}`} className="menu-sep" />
              ),
            )}
          </div>
        )}
      </div>
    )
  }

  return (
    <div
      className={`menu-item ${item.enabled ? '' : 'disabled'}`}
      onClick={() => {
        if (!item.enabled) return
        dispatchItem(item, onClose)
      }}
    >
      <span className="menu-item-label">
        {item.checked && <span className="menu-check">✓</span>}
        {item.dynamicLabel ?? item.label}
      </span>
      {item.shortcut && <span className="menu-accel">{item.shortcut}</span>}
    </div>
  )
}

function dispatchItem(item: Extract<BuiltItem, { kind: 'item' }>, onClose: () => void) {
  if (item.id === '__sep__' || item.id === '__empty__') return
  // Open Recent 子项
  if (item.id.startsWith('file:openPath|')) {
    const path = item.id.slice('file:openPath|'.length)
    void commandBus.dispatch('file:openPath', { source: 'menu', payload: path })
    onClose()
    return
  }
  // Favorites dispatcher
  if (item.id.startsWith('favRun:')) {
    const real = item.id.slice('favRun:'.length)
    void commandBus.dispatch(real, { source: 'menu' })
    onClose()
    return
  }
  if (item.id.startsWith('favRemove:')) {
    const real = item.id.slice('favRemove:'.length)
    useProjectStore.getState().removeFavorite(real)
    onClose()
    return
  }
  void commandBus.dispatch(item.id, { source: 'menu' })
  onClose()
}

function SubItemRow({
  item,
  onSelect,
}: {
  item: Extract<BuiltItem, { kind: 'item' }>
  onSelect: () => void
}) {
  return (
    <div
      className={`menu-item ${item.enabled ? '' : 'disabled'}`}
      onClick={() => {
        if (!item.enabled) return
        if (item.id === '__sep__' || item.id === '__empty__') return
        dispatchItem(item, onSelect)
      }}
    >
      <span className="menu-item-label">
        {item.checked && <span className="menu-check">✓</span>}
        {item.label}
      </span>
      {item.shortcut && <span className="menu-accel">{item.shortcut}</span>}
    </div>
  )
}