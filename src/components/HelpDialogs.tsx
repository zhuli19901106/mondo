// Help 弹窗 —— Help > Documentation / Shortcuts / About
// 共享一个 backdrop + modal shell；内容由 helpOpen 决定

import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { useModalFocus } from './useModalFocus'
import {
  buildShortcutCatalog,
  formatShortcut,
  searchShortcutCatalog,
  shortcutRowCount,
} from '../help/shortcutCatalog'
import {
  buildCapabilityCatalog,
  capabilityEntryCount,
  searchCapabilityCatalog,
} from '../help/capabilityCatalog'
import { HELP_GUIDES } from '../help/guideCatalog'

type Which = 'documentation' | 'shortcuts' | 'about'

const TITLES: Record<Which, string> = {
  documentation: '文档',
  shortcuts: '快捷键',
  about: '关于 Mondo',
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

  useModalFocus(Boolean(helpOpen))

  if (!helpOpen) return null

  return (
    <div className="modal-backdrop" onClick={closeHelp}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{TITLES[helpOpen]}</h3>
        {helpOpen === 'documentation' && <DocumentationContent />}
        {helpOpen === 'shortcuts' && <ShortcutsContent />}
        {helpOpen === 'about' && <AboutContent versions={versions} />}
        <div className="modal-actions">
          <button onClick={closeHelp}>关闭</button>
        </div>
      </div>
    </div>
  )
}

export function DocumentationContent() {
  // R0-AI：能力目录读取 commandBus（CapabilityRegistry）与 AI 工具注册表元数据，支持搜索/分类。
  const [catalog] = useState(() => buildCapabilityCatalog())
  const [query, setQuery] = useState('')
  const groups = searchCapabilityCatalog(catalog, query)
  const total = capabilityEntryCount(catalog)
  const shown = capabilityEntryCount(groups)
  return (
    <div className="help-doc">
      <p>
        <strong>Mondo</strong> 是一个基于 Electron + React 的个人音乐工作站（DAW）。
      </p>
      <section className="help-guides" data-help-guides>
        <h4>使用指南</h4>
        {HELP_GUIDES.map((guide) => (
          <article
            key={guide.id}
            id={guide.anchor}
            className="help-guide-card"
            data-help-guide={guide.id}
          >
            <h5>{guide.title}</h5>
            <p className="help-guide-summary">{guide.summary}</p>
            <ul>
              {guide.steps.map((step, index) => (
                <li key={index}>{step}</li>
              ))}
            </ul>
            <button
              type="button"
              className="help-guide-apply"
              data-help-guide-apply={guide.id}
              onClick={() => setQuery(guide.query)}
            >
              查找相关命令：{guide.query}
            </button>
          </article>
        ))}
      </section>
      <p>
        工程保存为一个目录，包含 <code>project.json</code>、<code>media/</code> 与可选的
        <code>media/instruments/</code>（SF2 音色）。旧 schema 工程加载时自动迁移。
      </p>
      <h4>能力目录（命令 + AI 工具）</h4>
      <div className="help-capability" data-help-capabilities>
        <div className="help-shortcuts-toolbar">
          <input
            type="search"
            className="help-shortcuts-search"
            data-help-capability-search
            placeholder="搜索命令、AI 工具、手动路径、关键词…"
            aria-label="搜索能力目录"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <span className="help-shortcuts-count">
            {shown === total ? `共 ${total} 项能力` : `匹配 ${shown} / ${total}`}
          </span>
        </div>
        <p className="help-shortcuts-note">
          来自统一能力注册表（commandBus）与 AI 工具元数据（toolRegistry）；AI 写工具需先试运行预览，
          手动入口见“手动路径”。
        </p>
        {groups.length === 0 && <div className="help-shortcuts-empty">没有匹配的能力</div>}
        {groups.map((group) => (
          <div
            key={group.category}
            className="capability-group"
            data-help-capability-category={group.category}
          >
            <h4>
              {group.categoryLabel}（{group.entries.length}）
            </h4>
            <table>
              <tbody>
                {group.entries.map((entry) => (
                  <tr
                    key={entry.id}
                    data-help-capability-id={entry.id}
                    data-capability-kind={entry.kind}
                    className={entry.enabled ? undefined : 'disabled'}
                  >
                    <td className="capability-id">
                      <code>{entry.id}</code>
                    </td>
                    <td className="capability-label">{entry.label}</td>
                    <td className="capability-desc">
                      {entry.description}
                      {entry.kind === 'ai-tool' && (
                        <>
                          {' '}
                          <span className="capability-badge">
                            {entry.requiresPreview ? '需预览' : '即时'}
                          </span>{' '}
                          <span className="capability-manual">手动：{entry.manualPath}</span>
                        </>
                      )}
                      {entry.kind === 'command' && !entry.enabled && entry.disabledReason && (
                        <span className="capability-disabled">（{entry.disabledReason}）</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </div>
  )
}

export function ShortcutsContent() {
  // R0-AA：统一从 CapabilityRegistry 生成快捷键表，支持按中英文/命令 id/关键词/快捷键搜索
  const [catalog] = useState(() => buildShortcutCatalog())
  const [query, setQuery] = useState('')
  const groups = searchShortcutCatalog(catalog, query)
  const total = shortcutRowCount(catalog)
  const shown = shortcutRowCount(groups)
  return (
    <div className="help-shortcuts" data-help-shortcuts>
      <div className="help-shortcuts-toolbar">
        <input
          type="search"
          className="help-shortcuts-search"
          data-help-shortcut-search
          placeholder="搜索命令、快捷键、关键词…"
          aria-label="搜索快捷键"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span className="help-shortcuts-count">
          {shown === total ? `共 ${total} 个快捷键` : `匹配 ${shown} / ${total}`}
        </span>
      </div>
      <p className="help-shortcuts-note">
        来自统一能力注册表（CapabilityRegistry）实时生成；禁用项显示原因。
      </p>
      {groups.length === 0 && <div className="help-shortcuts-empty">没有匹配的快捷键</div>}
      {groups.map((group) => (
        <div
          key={group.category}
          className="shortcut-group"
          data-help-shortcut-category={group.category}
        >
          <h4>
            {group.categoryLabel}（{group.rows.length}）
          </h4>
          <table>
            <tbody>
              {group.rows.map((row) => (
                <tr
                  key={row.id}
                  data-help-command-id={row.id}
                  className={row.enabled ? undefined : 'disabled'}
                >
                  <td>{row.displayLabel}</td>
                  <td className="shortcut-key">{formatShortcut(row)}</td>
                  <td className="shortcut-status">
                    {row.enabled ? '可用' : `不可用：${row.disabledReason ?? '当前上下文不可用'}`}
                  </td>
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
        <strong>Mondo</strong> — 一个个人音乐工作站。
      </p>
      <table>
        <tbody>
          <tr><td>应用版本</td><td>{versions?.app ?? '...'}</td></tr>
          <tr><td>Electron</td><td>{versions?.electron ?? '...'}</td></tr>
          <tr><td>Node.js</td><td>{versions?.node ?? '...'}</td></tr>
          <tr><td>构建时间</td><td>{versions?.builtAt ?? '...'}</td></tr>
        </tbody>
      </table>
      <p className="muted">基于 React、Zustand 与 Web Audio API。</p>
    </div>
  )
}
