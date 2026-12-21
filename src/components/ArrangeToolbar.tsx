import { commandBus } from '../commands/bus'
import { CMD } from '../commands/ids'
import { useProjectStore } from '../state/projectStore'
import { Icon } from './Icon'

export function ArrangeToolbar() {
  const snapping = useProjectStore((s) => s.snapping)
  const setSnapGridDivision = useProjectStore((s) => s.setSnapGridDivision)
  const toggleSnapping = useProjectStore((s) => s.toggleSnapping)
  const pxPerSecond = useProjectStore((s) => s.pxPerSecond)
  const setZoom = useProjectStore((s) => s.setZoom)
  const canUndo = useProjectStore((s) => s.past.length > 0)
  const canRedo = useProjectStore((s) => s.future.length > 0)
  const riffOpen = useProjectStore((s) => s.ui.riffOpen)
  const styleOpen = useProjectStore((s) => s.ui.styleOpen)
  const togglePanel = (panel: 'riff' | 'style') => {
    const s = useProjectStore.getState()
    const wasOpen = panel === 'riff' ? s.ui.riffOpen : s.ui.styleOpen
    useProjectStore.setState({
      ui: {
        ...s.ui,
        riffOpen: panel === 'riff' && !wasOpen,
        styleOpen: panel === 'style' && !wasOpen,
      },
    })
  }

  const run = (id: string) => commandBus.dispatch(id, { source: 'button' })

  // R0-F：按钮 tooltip 优先读取 CapabilityRegistry 的描述/快捷键；无显式元数据时保留原有中文提示。
  const tooltipFor = (id: string, fallback: string): string => {
    const summary = commandBus.describe(id)
    if (!summary || summary.description === summary.displayLabel) return fallback
    return summary.disabledReason
      ? `${summary.description}\n不可用：${summary.disabledReason}`
      : summary.description
  }

  return (
    <div className="arrange-toolbar">
      <div className="toolbar-group">
        <button
          className="toolbar-btn icon"
          data-command-id={CMD.EDIT_UNDO}
          onClick={() => run(CMD.EDIT_UNDO)}
          disabled={!canUndo}
          title={tooltipFor(CMD.EDIT_UNDO, '撤销（Ctrl+Z）')}
        >
          <Icon name="undo" />
        </button>
        <button
          className="toolbar-btn icon"
          data-command-id={CMD.EDIT_REDO}
          onClick={() => run(CMD.EDIT_REDO)}
          disabled={!canRedo}
          title={tooltipFor(CMD.EDIT_REDO, '重做（Ctrl+Y）')}
        >
          <Icon name="redo" />
        </button>
      </div>

      <span className="toolbar-sep" />

      <button
        className={`toolbar-btn ${riffOpen ? 'active' : ''}`}
        onClick={() => togglePanel('riff')}
        title="草稿台：采集随手弹的 Riff，查看读法与建议"
      >
        草稿
      </button>
      <button
        className={`toolbar-btn ${styleOpen ? 'active' : ''}`}
        onClick={() => togglePanel('style')}
        title="风格改编：主旋律不变，重编和声、伴奏与贝斯"
      >
        风格
      </button>

      <span className="toolbar-sep" />

      <div className="toolbar-group">
        <button
          className="toolbar-btn primary"
          data-command-id={CMD.FILE_IMPORT_AUDIO}
          onClick={() => run(CMD.FILE_IMPORT_AUDIO)}
          title={tooltipFor(CMD.FILE_IMPORT_AUDIO, '导入音频（Ctrl+I）')}
        >
          <Icon name="import" />
        </button>
        <button
          className="toolbar-btn"
          data-command-id={CMD.MULTITRACK_ADD_AUDIO}
          onClick={() => run(CMD.MULTITRACK_ADD_AUDIO)}
          title={tooltipFor(CMD.MULTITRACK_ADD_AUDIO, '新增音频轨')}
        >
          <Icon name="audio" />
        </button>
        <button
          className="toolbar-btn"
          data-command-id={CMD.MULTITRACK_ADD_MIDI}
          onClick={() => run(CMD.MULTITRACK_ADD_MIDI)}
          title={tooltipFor(CMD.MULTITRACK_ADD_MIDI, '新增 MIDI 轨')}
        >
          <Icon name="midi" />
        </button>
      </div>

      <span className="toolbar-sep" />

      <div className="toolbar-group">
        <button
          className="toolbar-btn"
          data-command-id={CMD.CLIP_SPLIT_AT_PLAYHEAD}
          onClick={() => run(CMD.CLIP_SPLIT_AT_PLAYHEAD)}
          title={tooltipFor(CMD.CLIP_SPLIT_AT_PLAYHEAD, '在播放头分割（Ctrl+K / Ctrl+B）')}
        >
          <Icon name="split" />
        </button>
        <button
          className="toolbar-btn"
          data-command-id={CMD.EDIT_DUPLICATE}
          onClick={() => run(CMD.EDIT_DUPLICATE)}
          title={tooltipFor(CMD.EDIT_DUPLICATE, '复制选中片段（Ctrl+D）')}
        >
          <Icon name="duplicate" />
        </button>
        <button
          className="toolbar-btn"
          data-command-id={CMD.EDIT_DELETE}
          onClick={() => run(CMD.EDIT_DELETE)}
          title={tooltipFor(CMD.EDIT_DELETE, '删除选中片段（Delete）')}
        >
          <Icon name="trash" />
        </button>
      </div>

      <span className="toolbar-sep" />

      <button
        className={`toolbar-btn ${snapping.enabled ? 'active' : ''}`}
        onClick={() => toggleSnapping('enabled')}
        title={`吸附：${snapping.enabled ? '开' : '关'}（点击切换）`}
      >
        <Icon name="magnet" />
      </button>

      <label className="toolbar-field" title="吸附网格：拖拽时对齐到小节 / 拍 / 细分">
        <span className="toolbar-field-label">网格</span>
        <select
          value={snapping.gridDivision}
          onChange={(e) => setSnapGridDivision(e.target.value as typeof snapping.gridDivision)}
        >
          <option value="bar">1 小节</option>
          <option value="beat">1 拍</option>
          <option value="half">1/2 拍</option>
          <option value="sixteenth">1/16 拍</option>
        </select>
      </label>

      <label className="toolbar-field grow" title="水平缩放">
        <Icon name="zoom" />
        <input
          type="range"
          min={20}
          max={800}
          step={10}
          value={pxPerSecond}
          onChange={(e) => setZoom(Number(e.target.value))}
        />
      </label>
    </div>
  )
}
