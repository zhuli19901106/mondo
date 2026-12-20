import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { useProjectStore } from '../state/projectStore'
import { seekDetailClip } from '../audio/detailTransport'
import { MiniMap } from '../components/waveform/MiniMap'
import { Waveform } from '../components/waveform/Waveform'
import { isAudioClip, LOW_NOTE_CONFIDENCE } from '../audio/Clip'
import { PianoRoll } from '../components/PianoRoll'
import { commandBus } from '../commands/bus'
import { Icon } from '../components/Icon'
import { TranscribeDialog } from '../components/TranscribeDialog'
import { ChordAnalysisDialog } from '../components/ChordAnalysisDialog'

export function DetailView() {
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const clip = useProjectStore((s) => s.project.clips.find((c) => c.id === s.currentClipId))
  const track = useProjectStore((s) => s.project.tracks.find((t) => t.id === clip?.trackId))
  const currentTime = useProjectStore((s) => s.currentTime)
  const selection = useProjectStore((s) => s.selection)
  const viewport = useProjectStore((s) => s.viewport)
  const setSelection = useProjectStore((s) => s.setSelection)
  const clearSelection = useProjectStore((s) => s.clearSelection)
  const setViewport = useProjectStore((s) => s.setViewport)
  const setView = useProjectStore((s) => s.setView)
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
  const [transcribeRequest, setTranscribeRequest] = useState<{
    clipId: string
    range: { start: number; end: number } | null
  } | null>(null)
  const [chordRequest, setChordRequest] = useState<{
    clipId: string
    range: { start: number; end: number } | null
  } | null>(null)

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
      } else if (meta && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        splitAtPlayhead()
      } else if (meta && e.key.toLowerCase() === 'b') {
        e.preventDefault()
        splitSelection()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [clip, currentClipId, currentTime])

  if (!clip) {
    return (
      <div className="detail-view">
        <div className="detail-header">
          <div className="name">未选择片段</div>
        </div>
        <div className="detail-body">
          <div className="empty">在编排区双击一个片段，打开编辑器。</div>
        </div>
      </div>
    )
  }
  if (!isAudioClip(clip)) {
    // L8: MIDI clip → PianoRoll
    const sampler = track?.sampler
    const instrumentName = sampler
      ? `采样乐器 · ${sampler.sampleName}`
      : track?.instrument?.name ?? '未选择音色'
    const lowConfidenceCount = clip.notes.filter(
      (n) => n.confidence !== undefined && n.confidence < LOW_NOTE_CONFIDENCE,
    ).length
    const samplerInfo = sampler
      ? `root ${midiNoteName(sampler.rootNote)} · ${midiNoteName(sampler.keyLow)}–${midiNoteName(sampler.keyHigh)}`
      : ''
    return (
      <div className="detail-view">
        <div className="detail-header">
          <div className="name">{clip.name}</div>
          <div className="meta">
            {track?.name ?? '无轨道'} · MIDI 片段 · {clip.notes.length} 个音符 · {instrumentName}
            {samplerInfo ? ` · ${samplerInfo}` : ''}
            {lowConfidenceCount > 0 ? ` · 低置信 ${lowConfidenceCount}（黄色）` : ''}
          </div>
          <div className="spacer" />
          {sampler && track ? (
            <button
              className="mini-btn detail-sound-btn"
              title="打开采样乐器编辑器：采样源、root note、键区、ADSR、滤波"
              onClick={() =>
                window.dispatchEvent(
                  new CustomEvent('mondo:openSamplerEditor', { detail: { trackId: track.id } }),
                )
              }
            >
              采样乐器
            </button>
          ) : null}
          <button onClick={() => setView('arrange')} title="返回编排视图">✕</button>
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
          {track?.name ?? '无轨道'} · {clip.duration.toFixed(2)}s · {(clip.buffer?.numberOfChannels ?? 0)} 声道
        </div>
        <div className="spacer" />
        <button
          className="mini-btn detail-sound-btn"
          title="音频转 MIDI：识别单声部旋律并生成可编辑 MIDI 片段（有选区时可选只转写选区）"
          onClick={() =>
            setTranscribeRequest({
              clipId: clip.id,
              range:
                localSel && localSel.clipId === clip.id && localSel.endLocal - localSel.startLocal >= 0.05
                  ? { start: localSel.startLocal, end: localSel.endLocal }
                  : null,
            })
          }
        >
          转 MIDI
        </button>
        <button
          className="mini-btn detail-sound-btn"
          title="识别和弦：本地分析当前音频选区的和弦进行，预览/编辑后可写入和弦轨（单次提交，可撤销）"
          onClick={() =>
            setChordRequest({
              clipId: clip.id,
              range:
                localSel && localSel.clipId === clip.id && localSel.endLocal - localSel.startLocal >= 0.05
                  ? { start: localSel.startLocal, end: localSel.endLocal }
                  : null,
            })
          }
          data-detail-chord-analysis
        >
          识别和弦
        </button>
        <div className="toolbar">
          <ToolButton
            label={<Icon name="scissors" />}
            title="在播放头处切（Ctrl+K）"
            onClick={splitAtPlayhead}
          />
          <ToolButton
            label={<Icon name="split" />}
            title="在选区边缘切（Ctrl+B）"
            onClick={splitSelection}
          />
          <ToolButton label={<Icon name="trim" />} title="保留选区" onClick={trimSelection} />
          <ToolButton label={<Icon name="trash" />} title="删除选区（Delete）" onClick={deleteSelection} />
          <ToolButton label={<Icon name="duplicate" />} title="复制选区（Ctrl+C）" onClick={copySelection} />
          <ToolButton label={<Icon name="paste" />} title="在播放头处粘贴（Ctrl+V）" onClick={pasteAtPlayhead} />
          <span className="toolbar-sep" />
          <ToolButton label={<Icon name="zoomSel" />} title="缩放到选区" onClick={zoomSelection} />
          <ToolButton label={<Icon name="fit" />} title="缩放到全段" onClick={zoomToFit} />
        </div>
        <button onClick={() => setView('arrange')} title="返回编排视图">
          <Icon name="close" />
        </button>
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
              onSeek={(local) => seekDetailClip(local)}
              onSetSelection={(s, e) => setSelection(clip.id, s, e)}
              onClearSelection={clearSelection}
              onSetViewport={(s, e) => setViewport(s, e)}
            />
            <div className="ruler">
              <TimeRuler viewport={vp} />
            </div>
          </div>
          <InfoPanel
            clip={clip}
            trackName={track?.name ?? '无轨道'}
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
      {transcribeRequest && (
        <TranscribeDialog
          key={`${transcribeRequest.clipId}:${transcribeRequest.range?.start ?? 'full'}:${transcribeRequest.range?.end ?? 'full'}`}
          clipId={transcribeRequest.clipId}
          range={transcribeRequest.range}
          onClose={() => setTranscribeRequest(null)}
        />
      )}
      {chordRequest && (
        <ChordAnalysisDialog
          key={`${chordRequest.clipId}:${chordRequest.range?.start ?? 'full'}:${chordRequest.range?.end ?? 'full'}`}
          clipId={chordRequest.clipId}
          range={chordRequest.range}
          onClose={() => setChordRequest(null)}
        />
      )}
    </div>
  )
}

function ToolButton({
  label,
  title,
  active,
  onClick,
}: {
  label: ReactNode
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
        <span className="info-key">片段</span>
        <span className="info-val">{clip.name}</span>
      </div>
      <div className="info-row">
        <span className="info-key">轨道</span>
        <span className="info-val">{trackName}</span>
      </div>
      <div className="info-row">
        <span className="info-key">时长</span>
        <span className="info-val">{clip.duration.toFixed(3)}s</span>
      </div>
      <div className="info-row">
        <span className="info-key">采样率</span>
        <span className="info-val">{sr} Hz</span>
      </div>
      <div className="info-row">
        <span className="info-key">声道</span>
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

function midiNoteName(pitch: number): string {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
  const pc = ((pitch % 12) + 12) % 12
  return `${names[pc]}${Math.floor(pitch / 12) - 1}`
}
