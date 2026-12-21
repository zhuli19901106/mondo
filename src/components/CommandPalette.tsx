import { useEffect, useMemo, useRef, useState } from 'react'
import { commandBus, type CommandSummary } from '../commands/bus'
import { CMD } from '../commands/ids'
import { useProjectStore } from '../state/projectStore'

/** R0 命令面板：搜索/执行 CapabilityRegistry 全部命令，显示分类、快捷键与禁用原因。 */
export function CommandPalette() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const [tick, setTick] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)

  // 只有打开时才订阅变化，实时刷新命令启用状态
  useEffect(() => {
    if (!open) return
    const bump = () => setTick((t) => t + 1)
    const offBus = commandBus.subscribe(bump)
    const offStore = useProjectStore.subscribe(bump)
    return () => {
      offBus()
      offStore()
    }
  }, [open])

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<{ initialQuery?: string } | undefined>).detail
      previousFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      setQuery(detail?.initialQuery ?? '')
      setSelected(0)
      setOpen(true)
    }
    window.addEventListener('mondo:openCommandPalette', onOpen)
    return () => window.removeEventListener('mondo:openCommandPalette', onOpen)
  }, [])

  useEffect(() => {
    if (!open) return
    const id = window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 0)
    return () => window.clearTimeout(id)
  }, [open])

  const results = useMemo(() => {
    void tick
    return commandBus
      .search(query)
      .filter((item) => item.paletteVisible && item.id !== CMD.EDIT_COMMAND_PALETTE)
  }, [query, tick])

  useEffect(() => {
    setSelected((current) =>
      results.length === 0 ? 0 : Math.max(0, Math.min(current, results.length - 1)),
    )
  }, [results.length])

  useEffect(() => {
    if (!open) return
    const items = listRef.current?.querySelectorAll<HTMLElement>('.command-palette-item')
    items?.[selected]?.scrollIntoView({ block: 'nearest' })
  }, [selected, open, results])

  const close = () => {
    setOpen(false)
    const prev = previousFocus.current
    previousFocus.current = null
    window.setTimeout(() => {
      if (prev && document.contains(prev)) prev.focus()
    }, 0)
  }

  const choose = (item: CommandSummary | undefined) => {
    if (!item || !item.enabled) return
    close()
    void commandBus.dispatch(item.id, { source: 'commandPalette' })
  }

  if (!open) return null

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelected((s) => (results.length === 0 ? 0 : (s + 1) % results.length))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelected((s) =>
        results.length === 0 ? 0 : (s - 1 + results.length) % results.length,
      )
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(results[selected])
    }
  }

  return (
    <div
      className="command-palette-backdrop"
      data-command-palette
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
        onKeyDown={onKeyDown}
      >
        <div className="command-palette-head">
          <span className="command-palette-icon" aria-hidden="true">
            ⌘
          </span>
          <input
            ref={inputRef}
            className="command-palette-input"
            data-command-palette-input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelected(0)
            }}
            placeholder="搜索命令、功能、快捷键、分类…"
            aria-label="搜索命令"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-list"
            autoFocus
          />
          <span className="command-palette-count">{results.length} 项</span>
        </div>
        <div
          className="command-palette-list"
          id="command-palette-list"
          role="listbox"
          ref={listRef}
        >
          {results.length === 0 ? (
            <div className="command-palette-empty">没有匹配的命令</div>
          ) : (
            results.map((item, index) => (
              <div
                key={item.id}
                role="option"
                aria-selected={index === selected}
                data-command-id={item.id}
                data-command-enabled={item.enabled ? 'true' : 'false'}
                className={`command-palette-item ${index === selected ? 'selected' : ''} ${
                  item.enabled ? '' : 'disabled'
                }`}
                onMouseEnter={() => setSelected(index)}
                onMouseDown={(e) => {
                  e.preventDefault()
                  choose(item)
                }}
              >
                <span className="command-palette-cat">{item.categoryLabel}</span>
                <span className="command-palette-label-wrap">
                  <span className="command-palette-label">{item.displayLabel}</span>
                  {!item.enabled ? (
                    <span className="command-palette-reason">
                      {item.disabledReason ?? '当前上下文不可用'}
                    </span>
                  ) : null}
                </span>
                {item.shortcut ? (
                  <kbd className="command-palette-shortcut">{item.shortcut}</kbd>
                ) : null}
              </div>
            ))
          )}
        </div>
        <div className="command-palette-footer">
          <span>↑↓ 选择</span>
          <span>Enter 执行</span>
          <span>Esc 关闭</span>
          <span>命令来自 CapabilityRegistry</span>
        </div>
      </div>
    </div>
  )
}
