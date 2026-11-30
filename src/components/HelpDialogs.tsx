// Help 弹窗 —— Help > Documentation / Shortcuts / About
// 共享一个 backdrop + modal shell；内容由 helpOpen 决定

import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'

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

function DocumentationContent() {
  return (
    <div className="help-doc">
      <p>
        <strong>Mondo</strong> 是一个基于 Electron + React 的个人音乐工作站（DAW）。
      </p>
      <h4>快速开始</h4>
      <ol>
        <li><em>文件 &gt; 新建</em> 开始一个新工程。</li>
        <li><em>文件 &gt; 导入音频…</em> 载入 WAV / MP3 / MIDI 文件。</li>
        <li>把片段拖到编排区的轨道上。</li>
        <li>按 <kbd>空格</kbd> 播放 / 暂停；<kbd>Home</kbd> 回到开头。</li>
      </ol>
      <h4>核心概念</h4>
      <ul>
        <li><strong>编排区</strong> — 多轨时间线，拖动片段、编辑分组。</li>
        <li><strong>编辑器</strong> — 单片段波形 / 钢琴卷帘编辑。</li>
        <li><strong>轨道头</strong> — 颜色、推子、声像、静音 / 独奏、录音预备。</li>
        <li><strong>效果器架</strong> — 每轨的插入效果链。</li>
        <li><strong>收藏</strong> — 把常用命令固定到菜单里。</li>
      </ul>
      <h4>工程存储</h4>
      <p>
        工程保存为一个目录，包含 <code>project.json</code> 和 <code>media/</code>。
        Schema 版本写在 JSON 里，旧工程会在加载时自动迁移。
      </p>
      <h4>获取帮助</h4>
      <p>
        出问题时，用 <em>帮助 &gt; 打开日志目录</em> 查看日志。
      </p>
    </div>
  )
}

function ShortcutsContent() {
  // 直接复用 commandBus.list() 拿全部命令，按前缀分组
  // 简化：硬编码核心快捷键 + 动态遍历 commandBus 补全
  const groups: { label: string; rows: { label: string; shortcut?: string }[] }[] = [
    {
      label: '传输',
      rows: [
        { label: '播放 / 暂停', shortcut: 'Space' },
        { label: '停止', shortcut: '—' },
        { label: '回到开头', shortcut: 'Home' },
      ],
    },
    {
      label: '文件',
      rows: [
        { label: '新建工程', shortcut: 'Ctrl+N' },
        { label: '打开工程…', shortcut: 'Ctrl+O' },
        { label: '保存工程', shortcut: 'Ctrl+S' },
        { label: '另存为…', shortcut: 'Ctrl+Shift+S' },
        { label: '导入音频…', shortcut: 'Ctrl+I' },
        { label: '导出整曲…', shortcut: 'Ctrl+E' },
      ],
    },
    {
      label: '编辑',
      rows: [
        { label: '撤销', shortcut: 'Ctrl+Z' },
        { label: '重做', shortcut: 'Ctrl+Shift+Z' },
        { label: '删除', shortcut: 'Del' },
        { label: '全选', shortcut: 'Ctrl+A' },
        { label: '取消选择', shortcut: 'Esc' },
      ],
    },
    {
      label: '多轨',
      rows: [
        { label: '新增音频轨', shortcut: 'Ctrl+T' },
        { label: '新增 MIDI 轨', shortcut: 'Ctrl+M' },
        { label: '显示 / 隐藏效果器架', shortcut: 'F9' },
      ],
    },
    {
      label: '视图',
      rows: [
        { label: '放大', shortcut: 'Ctrl+=' },
        { label: '缩小', shortcut: 'Ctrl+-' },
        { label: '缩放到全曲', shortcut: 'Ctrl+0' },
        { label: '缩放到选区', shortcut: 'Ctrl+Shift+0' },
        { label: '吸附到网格', shortcut: 'Shift+G' },
        { label: '吸附到片段边缘', shortcut: 'Shift+E' },
        { label: '吸附到播放头', shortcut: 'Shift+P' },
      ],
    },
    {
      label: '窗口',
      rows: [
        { label: '新建工程窗口', shortcut: 'Ctrl+Shift+N' },
        { label: '关闭窗口', shortcut: 'Ctrl+W' },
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
