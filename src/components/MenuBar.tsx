// L6 顶栏菜单 —— 在 TitleBar 下方独立一行（接近 Audition）。
// 每个按钮点击展开下拉，下拉里只显示命令 label + 快捷键提示。
// 动态 enable/disable：subscribe useProjectStore + commandBus。

import { useEffect, useMemo, useRef, useState } from 'react'
import { commandBus } from '../commands/bus'
import type { CommandSummary, SubmenuItem } from '../commands/bus'
import { useProjectStore } from '../state/projectStore'
import { zh } from '../i18n/zh'

type MenuKind = 'prefix' | 'favorites' | 'view' | 'empty'

interface MenuDef {
  label: string
  kind: MenuKind
  prefixes: string[]
}

const MENUS: MenuDef[] = [
  { label: '文件', kind: 'prefix', prefixes: ['file:'] },
  { label: '编辑', kind: 'prefix', prefixes: ['edit:'] },
  { label: '多轨', kind: 'prefix', prefixes: ['multitrack:'] },
  { label: '片段', kind: 'prefix', prefixes: ['clip:', 'video:'] },
  { label: '效果', kind: 'prefix', prefixes: ['effects:', 'reverbBus:'] },
  { label: '收藏', kind: 'favorites', prefixes: [] },
  { label: '视图', kind: 'view', prefixes: ['view:'] },
  { label: '助手', kind: 'prefix', prefixes: ['assistant:'] },
  { label: '窗口', kind: 'prefix', prefixes: ['window:'] },
  { label: '帮助', kind: 'prefix', prefixes: ['help:'] },
]

export function MenuBar() {
  const [, setTick] = useState(0)
  const [openMenu, setOpenMenu] = useState<string | null>(null)
  const openMenuRef = useRef<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  const applyOpenMenu = (next: string | null) => {
    openMenuRef.current = next
    setOpenMenu(next)
  }
  const closeMenu = () => applyOpenMenu(null)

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
      if (!rootRef.current.contains(e.target as Node)) {
        openMenuRef.current = null
        setOpenMenu(null)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        openMenuRef.current = null
        setOpenMenu(null)
      }
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [openMenu])

  return (
    <div
      ref={rootRef}
      className="menu-bar"
      onMouseLeave={() => {
        openMenuRef.current = null
        setOpenMenu(null)
      }}
    >
      {MENUS.map((m) => (
        <div className="menu-bar-item" key={m.label}>
          <button
            className={`menu-bar-btn ${openMenu === m.label ? 'open' : ''}`}
            onMouseEnter={() => {
              // 已有菜单展开时，鼠标移到其他顶级菜单直接切换，无需再点一次
              if (openMenuRef.current !== null && openMenuRef.current !== m.label) {
                applyOpenMenu(m.label)
              }
            }}
            onClick={() => applyOpenMenu(openMenuRef.current === m.label ? null : m.label)}
          >
            {m.label}
          </button>
          {openMenu === m.label && (
            <MenuPanel
              def={MENUS.find((def) => def.label === m.label)!}
              onClose={closeMenu}
            />
          )}
        </div>
      ))}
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
    <div className="menu-panel">
      {items.length === 0 && <div className="menu-item disabled">（暂无）</div>}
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
      title?: string
    }

function summaryTooltip(summary: CommandSummary): string {
  const lines = [summary.description]
  if (summary.disabledReason) lines.push(`不可用：${summary.disabledReason}`)
  if (summary.shortcut) lines.push(`快捷键：${summary.shortcut}`)
  return lines.filter(Boolean).join('\n')
}

function buildSubItems(items: SubmenuItem[]): BuiltItem[] {
  return items.map((s) => {
    if (s.id === '__sep__') return { kind: 'separator' as const }
    const summary = commandBus.describe(s.id)
    return {
      kind: 'item' as const,
      id: s.id,
      label: summary?.displayLabel ?? zh(s.label),
      enabled: summary ? summary.enabled : (s.enabled ?? true),
      shortcut: summary?.shortcut ?? s.shortcut,
      checked: summary ? summary.checked : s.checked,
      title: summary ? summaryTooltip(summary) : undefined,
      hasSubmenu: !!s.submenu,
      submenuItems: s.submenu ? buildSubItems(s.submenu) : undefined,
    }
  })
}

function buildMenuItems(prefixes: string[]): BuiltItem[] {
  if (prefixes.length === 0) return []
  const entries = commandBus
    .list()
    .filter((c) => prefixes.some((p) => c.id.startsWith(p)))
    .map((cmd) => ({ cmd, summary: commandBus.describe(cmd.id) }))
    .filter((entry): entry is { cmd: ReturnType<typeof commandBus.list>[number]; summary: CommandSummary } =>
      entry.summary !== null,
    )
    // FILE_OPEN_RECENT 单独处理
    .sort((a, b) => {
      const d = orderOf(a.cmd.id) - orderOf(b.cmd.id)
      if (d !== 0) return d
      return a.summary.displayLabel.localeCompare(b.summary.displayLabel, 'zh-CN')
    })

  const items: BuiltItem[] = []
  let lastGroupKey = ''
  for (const { cmd, summary } of entries) {
    // 用第一个 ':' 后面的动词分组
    const verb = cmd.id.split(':')[1] ?? cmd.id
    const groupKey =
      cmd.id === 'reverbBus:toggle'
        ? 'fx-manage'
        : cmd.id.startsWith('video:')
          ? 'video'
          : groupKeyFor(verb)
    if (lastGroupKey && groupKey !== lastGroupKey) {
      items.push({ kind: 'separator' })
    }
    lastGroupKey = groupKey

    if (cmd.submenu) {
      // Open Recent / 节拍器这类：渲染为子菜单
      const subs = cmd.submenu()
      items.push({
        kind: 'item',
        id: cmd.id,
        label: summary.displayLabel,
        shortcut: summary.shortcut,
        enabled: summary.enabled,
        hasSubmenu: true,
        submenuItems: buildSubItems(subs),
        title: summaryTooltip(summary),
      })
      continue
    }

    items.push({
      kind: 'item',
      id: cmd.id,
      label: summary.displayLabel,
      shortcut: summary.shortcut,
      enabled: summary.enabled,
      checked: summary.checked,
      title: summaryTooltip(summary),
    })
  }
  return items
}

function buildFavoritesItems(): BuiltItem[] {
  const favorites = useProjectStore.getState().favorites
  if (favorites.length === 0) {
    return [
      { kind: 'item', id: '__empty__', label: '（空）在右键菜单中添加', enabled: false },
    ]
  }
  return favorites.map((id) => {
    const summary = commandBus.describe(id)
    const label = summary?.displayLabel ?? zh(commandBus.resolveLabel(id))
    return {
      kind: 'item',
      id: `fav:${id}`,
      label,
      shortcut: summary?.shortcut,
      enabled: summary?.enabled ?? false,
      title: summary ? summaryTooltip(summary) : undefined,
      hasSubmenu: true,
      submenuItems: [
        { kind: 'item', id: `favRun:${id}`, label: '运行', enabled: summary?.enabled ?? false },
        { kind: 'separator' },
        { kind: 'item', id: `favRemove:${id}`, label: '从收藏中移除', enabled: true },
      ],
    }
  })
}

function summaryItem(id: string, titleOverride?: string): Extract<BuiltItem, { kind: 'item' }> | null {
  const summary = commandBus.describe(id)
  if (!summary) return null
  return {
    kind: 'item',
    id,
    label: summary.displayLabel,
    shortcut: summary.shortcut,
    enabled: summary.enabled,
    checked: summary.checked,
    title: titleOverride ?? summaryTooltip(summary),
  }
}

function summarySubmenu(
  id: string,
  label: string,
  title: string,
  childIds: string[],
): Extract<BuiltItem, { kind: 'item' }> {
  const children = childIds
    .map((childId) => summaryItem(childId))
    .filter((item): item is Extract<BuiltItem, { kind: 'item' }> => item !== null)
  return {
    kind: 'item',
    id,
    label,
    enabled: true,
    hasSubmenu: true,
    submenuItems: children,
    title,
  }
}

function buildViewItems(): BuiltItem[] {
  const items: BuiltItem[] = []
  const push = (id: string) => {
    const item = summaryItem(id)
    if (item) items.push(item)
  }

  push('view:zoomIn')
  push('view:zoomOut')
  push('view:zoomFit')
  push('view:zoomSelection')
  items.push({ kind: 'separator' })

  items.push(
    summarySubmenu('view:snapping', '吸附', '选择吸附目标（来自 CapabilityRegistry）', [
      'view:snapGrid',
      'view:snapClipEdges',
      'view:snapPlayhead',
    ]),
  )
  items.push({ kind: 'separator' })

  items.push(
    summarySubmenu(
      'view:showHide',
      '显示 / 隐藏',
      '切换时间标尺、缩略图、轨道头详情、媒体浏览器与电平表',
      [
        'view:showTimeRuler',
        'view:showMiniMap',
        'view:showHeaderDetails',
        'view:showMediaBrowser',
        'view:showLevelMeters',
      ],
    ),
  )
  items.push({ kind: 'separator' })

  items.push(
    summarySubmenu('view:trackHeight', '轨道高度', '调整轨道头 S / M / L 高度', [
      'view:trackHeightS',
      'view:trackHeightM',
      'view:trackHeightL',
    ]),
  )
  items.push({ kind: 'separator' })

  push('view:switchArrange')
  push('view:switchDetail')
  push('view:switchScore')
  push('view:switchPerformance')
  push('view:switchVideo')
  return items
}

function orderOf(id: string): number {
  if (id === 'reverbBus:toggle') return 785
  const verb = id.split(':')[1] ?? ''
  const order: Record<string, number> = {
    // 文件
    new: 10,
    open: 20,
    openRecent: 30,
    openPath: 31,
    clearRecent: 32,
    save: 40,
    saveAs: 50,
    revert: 60,
    relinkMissingMedia: 65,
    importAudio: 70,
    importVideo: 68,
    importImage: 69,
    importMidi: 71,
    importMusicXml: 72,
    exportAudio: 79,
    exportVideo: 82,
    exportSelectionWav: 80,
    exportMidiSmf: 81,
    exportMusicXml: 82,
    bounceWav: 83,
    bounceMp3: 84,
    projectSettings: 90,
    close: 100,
    exit: 110,
    // 编辑
    undo: 210,
    redo: 220,
    repeatLast: 225,
    transactionHistory: 228,
    cut: 230,
    copy: 240,
    paste: 250,
    delete: 260,
    duplicate: 270,
    selectAll: 280,
    deselect: 290,
    commandPalette: 295,
    preferences: 300,
    // 多轨
    addAudio: 410,
    addMidi: 420,
    duplicateTrack: 435,
    rename: 440,
    color: 450,
    muteAll: 460,
    unmuteAll: 470,
    unsoloAll: 480,
    arm: 490,
    metronome: 495,
    // 片段
    editSource: 525,
    gain: 530,
    properties: 540,
    splitAtPlayhead: 550,
    splitAtSelection: 560,
    group: 570,
    ungroup: 580,
    lock: 590,
    unlock: 600,
    snapToZero: 610,
    renderMidiToAudio: 620,
    // 效果
    addGain: 710,
    addPan: 720,
    addInvertPhase: 730,
    addEq: 740,
    addEQ: 740,
    addCompressor: 750,
    toggleRack: 760,
    bypassAll: 770,
    removeAll: 780,
    // 视图
    zoomIn: 810,
    zoomOut: 820,
    zoomFit: 830,
    zoomSelection: 840,
    snapGrid: 850,
    snapClipEdges: 860,
    snapPlayhead: 870,
    showTimeRuler: 880,
    showMiniMap: 890,
    showHeaderDetails: 900,
    showMediaBrowser: 910,
    showLevelMeters: 920,
    trackHeightS: 930,
    trackHeightM: 931,
    trackHeightL: 932,
    switchArrange: 940,
    switchVideo: 943,
    switchScore: 945,
    switchPerformance: 947,
    switchDetail: 950,
    switchReverb: 955,
    // 助手
    toggle: 1010,
    settings: 1020,
    clear: 1030,
  }
  if (id.startsWith('video:')) {
    const videoOrder: Record<string, number> = {
      addTrack: 650,
      splitAtPlayhead: 660,
      deleteSelected: 665,
      rippleDeleteSelected: 666,
      copySelected: 667,
      pasteAtPlayhead: 668,
      duplicateSelected: 669,
      resetTransform: 670,
      extractAudio: 675,
      toggleSnap: 680,
    }
    return videoOrder[id.slice('video:'.length)] ?? 690
  }
  if (id.startsWith('view:')) return order[id.slice(5)] ?? 500
  if (id.startsWith('assistant:')) return order[id.slice('assistant:'.length)] ?? 1000
  return order[verb] ?? 500
}

function groupKeyFor(verb: string): string {
  if (/^(new|open|openRecent|openPath|clearRecent|close|exit)$/.test(verb)) return 'file-open'
  if (/^(save|saveAs|revert)$/.test(verb)) return 'file-save'
  if (/^import/.test(verb)) return 'file-import'
  if (/^(export|bounce)/.test(verb)) return 'file-export'
  if (/^(projectSettings|preferences|commandPalette)$/.test(verb)) return 'settings'
  if (/^(undo|redo|repeatLast|transactionHistory)$/.test(verb)) return 'edit-history'
  if (/^(cut|copy|paste|delete|duplicate|selectAll|deselect)$/.test(verb)) return 'edit-basic'
  if (/^(add|delete|duplicateTrack|rename|color)$/.test(verb)) return 'track-basic'
  if (/^(muteAll|unmuteAll|unsoloAll|arm|mixer)$/.test(verb)) return 'track-mix'
  if (/^(editSource|rename|color|gain|properties)$/.test(verb)) return 'clip-edit'
  if (/^(split|group|ungroup|lock|unlock|snapToZero)/.test(verb)) return 'clip-structure'
  if (/^(addGain|addPan|addInvertPhase|addEQ|addEq|addCompressor)$/.test(verb)) return 'fx-add'
  if (/^(bypassAll|removeAll|toggleRack)$/.test(verb)) return 'fx-manage'
  if (/^(zoomIn|zoomOut|zoomFit|zoomSelection)$/.test(verb)) return 'view-zoom'
  if (/^(snap)/.test(verb)) return 'view-snap'
  if (/^(show)/.test(verb)) return 'view-show'
  if (/^(trackHeight)/.test(verb)) return 'view-height'
  if (/^(switch)/.test(verb)) return 'view-switch'
  return 'other'
}

function MenuItemRow({ item, onClose }: { item: Extract<BuiltItem, { kind: 'item' }>; onClose: () => void }) {
  const [showSub, setShowSub] = useState(false)

  if (item.hasSubmenu) {
    return (
      <div
        className={`menu-item has-submenu ${item.enabled ? '' : 'disabled'}`}
        data-menu-id={item.id}
        title={item.title}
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
      data-menu-id={item.id}
      title={item.title}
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
  const [showSub, setShowSub] = useState(false)
  return (
    <div
      className={`menu-item ${item.enabled ? '' : 'disabled'} ${item.hasSubmenu ? 'has-submenu' : ''}`}
      data-menu-id={item.id}
      title={item.title}
      onMouseEnter={() => {
        if (item.hasSubmenu) setShowSub(true)
      }}
      onMouseLeave={() => setShowSub(false)}
      onClick={() => {
        if (!item.enabled) return
        if (item.hasSubmenu) {
          setShowSub(true)
          return
        }
        if (item.id === '__sep__' || item.id === '__empty__') return
        dispatchItem(item, onSelect)
      }}
    >
      <span className="menu-item-label">
        {item.checked && <span className="menu-check">✓</span>}
        {item.label}
      </span>
      {item.shortcut && <span className="menu-accel">{item.shortcut}</span>}
      {item.hasSubmenu && <span className="menu-accel">▸</span>}
      {showSub && item.submenuItems && (
        <div className="menu-subpanel" onMouseLeave={() => setShowSub(false)}>
          {item.submenuItems.map((s, i) =>
            s.kind === 'item' ? (
              <SubItemRow key={s.id + i} item={s} onSelect={onSelect} />
            ) : (
              <div key={`sep-${i}`} className="menu-sep" />
            ),
          )}
        </div>
      )}
    </div>
  )
}