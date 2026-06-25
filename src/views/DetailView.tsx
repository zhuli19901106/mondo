import { useEffect, useMemo } from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { MiniMap } from '../components/waveform/MiniMap'
import { Waveform } from '../components/waveform/Waveform'
import { isAudioClip } from '../audio/Clip'
import { PianoRoll } from '../components/PianoRoll'
import { commandBus } from '../commands/bus'

export function DetailView() {
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const clip = useProjectStore((s) => s.project.clips.find((c) => c.id === s.currentClipId))
  const track = useProjectStore((s) => s.project.tracks.find((t) => t.id === clip?.trackId))
  const currentTime = useProjectStore((s) => s.currentTime)
  const selection = useProjectStore((s) => s.selection)
  const editorTool = useProjectStore((s) => s.editorTool)
  const viewport = useProjectStore((s) => s.viewport)
  const selectClip = useProjectStore((s) => s.selectClip)
  const setCurrentTime = useProjectStore((s) => s.setCurrentTime)
  const setSelection = useProjectStore((s) => s.setSelection)
  const clearSelection = useProjectStore((s) => s.clearSelection)
  const setEditorTool = useProjectStore((s) => s.setEditorTool)
  const setViewport = useProjectStore((s) => s.setViewport)
  const splitAtPlayhead = useProjectStore((s) => s.splitAtPlayhead)
  const splitSelection = useProjectStore((s) => s.splitSelection)
  const deleteSelection = useProjectStore((s) => s.deleteSelection)
  const trimSelection = useProjectStore((s) => s.trimSelection)
  const copySelection = useProjectStore((s) => s.copySelection)
  const pasteAtPlayhead = useProjectStore((s) => s.pasteAtPlayhead)
  const zoomToFit = useProjectStore((s) => s.zoomToFit)
  const zoomSelection = useProjectStore((s) => s.zoomSelection)
  const undo = useProjectStore((s) => s.undo)
  const redo = useProjectStore((s) => s.redo)
  const showMiniMap = useProjectStore((s) => s.ui.showMiniMap)

  // 切换 clip 时把 viewport 重置为整段
  useEffect(() => {
    if (!clip) return
    setViewport(0, clip.duration)
    clearSelection()
  }, [currentClipId])

  // 键盘快捷键
  useEffect(() => {
    if (!clip) return
    const onKey = (e: KeyboardEvent) => {
      // 焦点在输入控件时不抢
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const meta = e.ctrlKey || e.metaKey
      // L8: MIDI clip + 有 pianoRoll 选区时，Delete/Cmd+A 优先走 PianoRoll 命令
      const isMidi = clip.kind === 'midi'
      const selLen = useProjectStore.getState().pianoRollSelection?.noteIds.length ?? 0
      if (isMidi) {
        if (e.key === 'Delete' || e.key === 'Backspace') {
          if (selLen > 0) {
            e.preventDefault()
            void commandBus.dispatch('pianoRoll:delete', { source: 'shortcut' })
            return
          }
        } else if (meta && e.key.toLowerCase() === 'a') {
          e.preventDefault()
          void commandBus.dispatch('pianoRoll:selectAll', { source: 'shortcut' })
          return
        } else if (e.key === 'Escape') {
          useProjectStore.getState().setPianoRollSelection({ noteIds: [], pitchMin: 0, pitchMax: 0 })
          // 不 return —— 让外层也清 audio 选区
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        clearSelection()
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        deleteSelection()
      } else if (meta && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (meta && e.key.toLowerCase() === 'c') {
        e.preventDefault()
        copySelection()
      } else if (meta && e.key.toLowerCase() === 'x') {
        e.preventDefault()
        copySelection()
        deleteSelection()
      } else if (meta && e.key.toLowerCase() === 'v') {
        e.preventDefault()
        pasteAtPlayhead()
      } else if (e.key === 's' && !meta) {
        e.preventDefault()
        if (e.shiftKey) splitSelection()
        else splitAtPlayhead()
      } else if (e.key.toLowerCase() === 'v' && !meta) {
        setEditorTool('select')
      } else if (e.key.toLowerCase() === 'c' && !meta) {
        setEditorTool('razor')
      } else if (e.key.toLowerCase() === 'z' && !meta) {
        setEditorTool('zoom')
      } else if (e.key === 'Home') {
        e.preventDefault()
        setCurrentTime(clip.startTime)
      } else if (e.key === 'End') {
        e.preventDefault()
        setCurrentTime(clip.startTime + clip.duration)
      } else if (e.key === ' ') {
        e.preventDefault()
        const engine = getAudioEngine()
        const tracks = useProjectStore.getState().project.tracks
        const clips = useProjectStore.getState().project.clips
        if (engine.isPlaying) {
          engine.stop()
          useProjectStore.setState({ isPlaying: false })
        } else {
          const sel = useProjectStore.getState().selection
          if (sel && sel.clipId === clip.id) {
            const from = clip.startTime + sel.startLocal
            const to = clip.startTime + sel.endLocal
            void engine.playRange(tracks, clips, from, to)
            useProjectStore.setState({ isPlaying: true })
          } else {
            void engine.play(tracks, clips, currentTime)
            useProjectStore.setState({ isPlaying: true })
          }
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [clip, currentClipId, currentTime])

  if (!clip) {
    return (
      <div className="detail-view">
        <div className="detail-header">
          <div className="name">No clip selected</div>
        </div>
        <div className="detail-body">
          <div className="empty">在 Arrange 视图里双击一个 clip 打开编辑器。</div>
        </div>
      </div>
    )
  }
  if (!isAudioClip(clip)) {
    // L8: MIDI clip → PianoRoll
    const instrumentName = track?.instrument?.name ?? 'No instrument'
    return (
      <div className="detail-view">
        <div className="detail-header">
          <div className="name">{clip.name}</div>
          <div className="meta">
            {track?.name ?? 'No track'} · MIDI clip · {clip.notes.length} notes · {instrumentName}
          </div>
        </div>
        <div className="detail-body piano-roll-body-wrap">
          <PianoRoll clip={clip} track={track!} />
        </div>
      </div>
    )
  }

  const vp = viewport ?? { startLocal: 0, endLocal: clip.duration }
  const playheadLocal = currentTime - clip.startTime
  const localSel = selection && selection.clipId === clip.id ? selection : null

  return (
    <div className="detail-view">
      <div className="detail-header">
        <div className="name">{clip.name}</div>
        <div className="meta">
          {track?.name ?? 'No track'} · {clip.duration.toFixed(2)}s · {(clip.buffer?.numberOfChannels ?? 0)}ch
        </div>
        <div className="spacer" />
        <div className="toolbar">
          <ToolButton
            label="V"
            title="选择 (V)"
            active={editorTool === 'select'}
            onClick={() => setEditorTool('select')}
          />
          <ToolButton
            label="C"
            title="剃刀 (C)"
            active={editorTool === 'razor'}
            onClick={() => setEditorTool('razor')}
          />
          <ToolButton
            label="Z"
            title="缩放 (Z)"
            active={editorTool === 'zoom'}
            onClick={() => setEditorTool('zoom')}
          />
          <span className="toolbar-sep" />
          <ToolButton label="Split" title="在播放头处切 (S)" onClick={splitAtPlayhead} />
          <ToolButton label="SplitSel" title="在选区处切 (Shift+S)" onClick={splitSelection} />
          <ToolButton label="Trim" title="保留选区" onClick={trimSelection} />
          <ToolButton label="Delete" title="删除选区 (Del)" onClick={deleteSelection} />
          <ToolButton label="Copy" title="复制选区 (Ctrl+C)" onClick={copySelection} />
          <ToolButton label="Paste" title="在播放头处粘贴 (Ctrl+V)" onClick={pasteAtPlayhead} />
          <span className="toolbar-sep" />
          <ToolButton label="ZoomSel" title="缩放到选区" onClick={zoomSelection} />
          <ToolButton label="Fit" title="缩放到全段" onClick={zoomToFit} />
        </div>
        <button onClick={() => selectClip(null)}>Close</button>
      </div>

      <div className="detail-body">
        <div className="editor-row">
          <div className="editor-canvas">
            {showMiniMap && (
              <MiniMap
                clip={clip}
                viewport={vp}
                selection={localSel}
                playheadLocal={playheadLocal}
                onViewportChange={(s, e) => setViewport(s, e)}
              />
            )}
            <Waveform
              clip={clip}
              viewport={vp}
              selection={localSel}
              playheadLocal={playheadLocal}
              tool={editorTool}
              onSeek={(local) => setCurrentTime(clip.startTime + local)}
              onSetSelection={(s, e) => setSelection(clip.id, s, e)}
              onClearSelection={clearSelection}
              onSplitAt={(local) => useProjectStore.getState().splitClipAt(clip.id, clip.startTime + local)}
              onSetViewport={(s, e) => setViewport(s, e)}
            />
            <div className="ruler">
              <TimeRuler viewport={vp} />
            </div>
          </div>
          <InfoPanel
            clip={clip}
            trackName={track?.name ?? 'No track'}
            selection={localSel}
            playheadLocal={playheadLocal}
          />
        </div>
        <div className="editor-foot">
          <span>
            本地 {formatTimecode(playheadLocal)} / {formatTimecode(clip.duration)}
          </span>
          {localSel && (
            <span>
              选区 {formatTimecode(localSel.startLocal)} → {formatTimecode(localSel.endLocal)}（{(
                localSel.endLocal - localSel.startLocal
              ).toFixed(3)}s）
            </span>
          )}
        </div>
      </div>
    </div>
  )
}

function ToolButton({
  label,
  title,
  active,
  onClick,
}: {
  label: string
  title: string
  active?: boolean
  onClick: () => void
}) {
  return (
    <button
      className={`mini-btn tool ${active ? 'active' : ''}`}
      title={title}
      onClick={onClick}
    >
      {label}
    </button>
  )
}

function TimeRuler({ viewport }: { viewport: { startLocal: number; endLocal: number } }) {
  // 简单时间标尺：根据视区长度自动选刻度间隔
  const dur = viewport.endLocal - viewport.startLocal
  let step = 1
  if (dur < 1) step = 0.1
  else if (dur < 5) step = 0.5
  else if (dur < 20) step = 1
  else if (dur < 60) step = 5
  else step = 10
  const ticks: { t: number; major: boolean }[] = []
  const start = Math.ceil(viewport.startLocal / step) * step
  for (let t = start; t <= viewport.endLocal; t += step) {
    ticks.push({ t, major: Math.abs(t - Math.round(t)) < 0.0001 })
  }
  return (
    <div className="ruler-inner">
      {ticks.map((tk) => {
        const left = ((tk.t - viewport.startLocal) / dur) * 100
        return (
          <div
            key={tk.t}
            className={`ruler-tick ${tk.major ? 'major' : 'minor'}`}
            style={{ left: `${left}%` }}
          >
            {tk.major && <span className="ruler-label">{formatTimecode(tk.t)}</span>}
          </div>
        )
      })}
    </div>
  )
}

function InfoPanel({
  clip,
  trackName,
  selection,
  playheadLocal,
}: {
  clip: import('../audio/Clip').AudioClip
  trackName: string
  selection: { clipId: string; startLocal: number; endLocal: number } | null
  playheadLocal: number
}) {
  const sr = clip.buffer?.sampleRate ?? 0
  const ch = clip.buffer?.numberOfChannels ?? 0
  return (
    <div className="info-panel">
      <div className="info-row">
        <span className="info-key">Clip</span>
        <span className="info-val">{clip.name}</span>
      </div>
      <div className="info-row">
        <span className="info-key">Track</span>
        <span className="info-val">{trackName}</span>
      </div>
      <div className="info-row">
        <span className="info-key">时长</span>
        <span className="info-val">{clip.duration.toFixed(3)}s</span>
      </div>
      <div className="info-row">
        <span className="info-key">Sample Rate</span>
        <span className="info-val">{sr} Hz</span>
      </div>
      <div className="info-row">
        <span className="info-key">Channels</span>
        <span className="info-val">{ch}</span>
      </div>
      <div className="info-row">
        <span className="info-key">播放头</span>
        <span className="info-val">{formatTimecode(Math.max(0, playheadLocal))}</span>
      </div>
      {selection && (
        <>
          <div className="info-row">
            <span className="info-key">选区起</span>
            <span className="info-val">{formatTimecode(selection.startLocal)}</span>
          </div>
          <div className="info-row">
            <span className="info-key">选区止</span>
            <span className="info-val">{formatTimecode(selection.endLocal)}</span>
          </div>
          <div className="info-row">
            <span className="info-key">选区长度</span>
            <span className="info-val">
              {(selection.endLocal - selection.startLocal).toFixed(3)}s
            </span>
          </div>
        </>
      )}
    </div>
  )
}

function formatTimecode(t: number): string {
  if (!Number.isFinite(t) || t < 0) t = 0
  const m = Math.floor(t / 60)
  const s = t - m * 60
  return `${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`
}
