// Track Header v2 —— L6 重做：kind 徽章 + M/S/R + Gain dB (双击输入) + Pan 旋钮 + 右键菜单
// 替换原 ArrangeView 里的 inline TrackHeader

import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { TRACK_COLORS, isAudioClip } from '../audio/Clip'
import { LevelMeter } from './LevelMeter'
import { ValueKnob } from './ValueKnob'
import { audioInputDeviceLabel } from '../audio/audioInput'
import { useAudioInputDevices } from '../audio/useAudioInputDevices'
import { commandBus } from '../commands/bus'
import { CMD } from '../commands/ids'

// L6.5: 右键菜单 "Add to Favorites" 候选命令（View 菜单下的最常用项）
const FAVORITE_CANDIDATES = [
  'view:zoomIn',
  'view:zoomOut',
  'view:zoomFit',
  'view:zoomSelection',
  'view:snapGrid',
  'view:snapClipEdges',
  'view:snapPlayhead',
  'view:showTimeRuler',
  'view:showHeaderDetails',
] as const

const FAVORITE_LABELS: Record<string, string> = {
  'view:zoomIn': '放大',
  'view:zoomOut': '缩小',
  'view:zoomFit': '缩放到全曲',
  'view:zoomSelection': '缩放到选区',
  'view:snapGrid': '吸附到网格',
  'view:snapClipEdges': '吸附到片段边缘',
  'view:snapPlayhead': '吸附到播放头',
  'view:showTimeRuler': '显示时间标尺',
  'view:showHeaderDetails': '显示轨道头详情',
}

function linearToDb(linear: number): number {
  if (linear <= 0) return -Infinity
  return 20 * Math.log10(linear)
}
function panLabel(pan: number): string {
  if (Math.abs(pan) < 0.005) return 'C'
  if (pan < 0) return `L${Math.round(Math.abs(pan) * 100)}`
  return `R${Math.round(pan * 100)}`
}

export function TrackHeader({ trackId }: { trackId: string }) {
  const track = useProjectStore((s) => s.project.tracks.find((t) => t.id === trackId))
  const toggleMute = useProjectStore((s) => s.toggleMute)
  const toggleSolo = useProjectStore((s) => s.toggleSolo)
  const setTrackGain = useProjectStore((s) => s.setTrackGain)
  const setTrackPan = useProjectStore((s) => s.setTrackPan)
  const setTrackArmed = useProjectStore((s) => s.setTrackArmed)
  const setTrackInputDevice = useProjectStore((s) => s.setTrackInputDevice)
  const isRecording = useProjectStore((s) => s.isRecording)
  const inputDevices = useAudioInputDevices()
  const removeTrack = useProjectStore((s) => s.removeTrack)
  const renameTrack = useProjectStore((s) => s.renameTrack)
  const toggleClipLock = useProjectStore((s) => s.toggleClipLock)
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const showHeaderDetails = useProjectStore((s) => s.ui.showHeaderDetails)
  const trackHeight = useProjectStore((s) => s.ui.trackHeight)
  const currentTrackId = useProjectStore((s) => s.currentTrackId)
  const selectTrack = useProjectStore((s) => s.selectTrack)

  const [editingName, setEditingName] = useState(false)
  const [nameDraft, setNameDraft] = useState('')

  if (!track) return null

  const commitName = () => {
    if (nameDraft.trim()) renameTrack(trackId, nameDraft.trim())
    setEditingName(false)
  }

  const armed = track.armed ?? false
  const isRecTrack = isRecording && armed && track.kind === 'audio'
  const colorBar = track.color
  const currentClip = useProjectStore.getState().project.clips.find((c) => c.id === currentClipId)
  const showArm = track.kind === 'audio'
  const selectedInputId = track.inputDeviceId ?? ''
  const selectedInputAvailable =
    !selectedInputId || inputDevices.some((device) => device.deviceId === selectedInputId)

  return (
    <div
      className={`track-header-v2 height-${trackHeight.toLowerCase()} ${currentTrackId === trackId ? 'selected' : ''} ${isRecTrack ? 'recording' : ''}`}
      data-track-height={trackHeight}
      style={{ borderLeft: `4px solid ${colorBar}` }}
      onClick={() => selectTrack(trackId)}
      onContextMenu={(e) => {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('mondo:openTrackContextMenu', { detail: { trackId, x: e.clientX, y: e.clientY } }))
      }}
    >
      <div className="thv-row top">
        <span className={`kind-badge kind-${track.kind}`}>{track.kind === 'audio' ? 'A' : 'M'}</span>
        {editingName ? (
          <input
            className="name-input"
            autoFocus
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitName()
              else if (e.key === 'Escape') setEditingName(false)
            }}
          />
        ) : (
          <div
            className="name"
            onDoubleClick={() => {
              setNameDraft(track.name)
              setEditingName(true)
            }}
            title="双击重命名"
          >
            {track.name}
          </div>
        )}
        <button
          className={`mini-btn m ${track.muted ? 'active' : ''}`}
          title="静音"
          onClick={() => toggleMute(trackId)}
        >
          M
        </button>
        <button
          className={`mini-btn s ${track.solo ? 'active' : ''}`}
          title="独奏（有 Solo 时其他未 Solo 轨会静音）"
          onClick={() => toggleSolo(trackId)}
        >
          S
        </button>
        {showArm && (
          <button
            className={`mini-btn r ${armed ? 'active' : ''}`}
            title={isRecording ? '录音中不可更改预备状态' : '录音预备（R）'}
            disabled={isRecording}
            onClick={() => setTrackArmed(trackId, !armed)}
          >
            R
          </button>
        )}
        <button
          className="mini-btn x"
          title="删除轨道（Ctrl+Z 可撤销，不会删除磁盘媒体）"
          onClick={() => removeTrack(trackId)}
        >
          ×
        </button>
      </div>
      <div className="thv-row controls">
        {showArm ? (
          <select
            className="track-input-select"
            data-track-input-device={trackId}
            data-track-input-row={trackId}
            value={selectedInputId}
            disabled={isRecording}
            title={`录音输入设备：${audioInputDeviceLabel(track.inputDeviceId, inputDevices)}${
              track.inputDeviceId ? ` · deviceId: ${track.inputDeviceId}` : ' · deviceId: 系统默认'
            }`}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              e.stopPropagation()
              setTrackInputDevice(trackId, e.target.value || undefined)
            }}
          >
            <option value="">默认输入设备</option>
            {inputDevices.map((device) => (
              <option key={device.deviceId} value={device.deviceId} data-device-id={device.deviceId}>
                {device.label}
              </option>
            ))}
            {!selectedInputAvailable && (
              <option value={selectedInputId} data-device-id={selectedInputId}>
                已断开/不可用设备（{selectedInputId.slice(0, 8)}…）
              </option>
            )}
          </select>
        ) : track.kind === 'midi' ? (
          <button
            className={`instrument-btn ${track.sampler ? 'sampler' : ''}`}
            title={
              track.sampler
                ? `采样乐器：${track.sampler.sampleName}（点击编辑）`
                : track.drumKit
                  ? 'GM 鼓组（点击可切换音色）'
                  : track.instrument?.name ?? '未选择音色'
            }
            onClick={(e) => {
              e.stopPropagation()
              if (track.sampler) {
                window.dispatchEvent(
                  new CustomEvent('mondo:openSamplerEditor', { detail: { trackId } }),
                )
                return
              }
              window.dispatchEvent(
                new CustomEvent('mondo:openInstrumentPicker', {
                  detail: { trackId, x: e.clientX, y: e.clientY },
                }),
              )
            }}
          >
            {track.sampler ? '采样' : track.drumKit ? 'GM 鼓组' : track.instrument?.name ?? '选择音色'}
          </button>
        ) : null}
        <button
          className={`mini-btn auto-btn ${track.automation?.length ? 'active' : ''}`}
          title="轨道自动化（音量 / 声像；音频轨与 MIDI 轨均可编辑）"
          data-track-automation-open={trackId}
          onClick={(e) => {
            e.stopPropagation()
            useProjectStore.getState().selectTrack(trackId)
            window.dispatchEvent(
              new CustomEvent('mondo:openTrackAutomation', { detail: { trackId } }),
            )
          }}
        >
          AUTO
        </button>
        <button
          className="mini-btn fx-btn"
          title="轨道效果 / 插入"
          onClick={(e) => {
            e.stopPropagation()
            const s = useProjectStore.getState()
            s.selectTrack(trackId)
            if (!s.effectRackOpen) s.toggleEffectRack()
          }}
        >
          FX
        </button>
      </div>
      {showHeaderDetails && (
      <div className="thv-row bottom">
        <ValueKnob
          label="音量"
          value={track.gain}
          min={0}
          max={1.5}
          step={0.01}
          defaultValue={1}
          size={trackHeight === 'L' ? 20 : 16}
          format={(v) => `${linearToDb(Math.max(0.0001, v)).toFixed(1)} dB`}
          onChange={(v) => setTrackGain(trackId, v)}
        />
        <ValueKnob
          label="声像"
          value={track.pan}
          min={-1}
          max={1}
          step={0.01}
          defaultValue={0}
          size={trackHeight === 'L' ? 20 : 16}
          orientation="horizontal"
          format={panLabel}
          onChange={(v) => setTrackPan(trackId, v)}
        />
        {currentClip && (
          <button
            className={`mini-btn lock ${currentClip.locked ? 'active' : ''}`}
            title={currentClip.locked ? '解锁片段' : '锁定片段'}
            onClick={() => currentClipId && toggleClipLock(currentClipId)}
          >
            {currentClip.locked ? '🔒' : '🔓'}
          </button>
        )}
      </div>
      )}
      {showHeaderDetails && <LevelMeter trackId={trackId} />}
    </div>
  )
}

export function TrackColorSwatches({ value, onPick }: { value?: string; onPick: (c: string) => void }) {
  return (
    <div className="track-color-swatches">
      {TRACK_COLORS.map((c) => (
        <button
          key={c}
          className={`swatch ${value === c ? 'active' : ''}`}
          style={{ background: c }}
          onClick={() => onPick(c)}
          title={c}
        />
      ))}
      <input
        type="color"
        value={value ?? '#5a8fd0'}
        onChange={(e) => onPick(e.target.value)}
        title="自定义"
        className="custom-color"
      />
    </div>
  )
}

// 右键菜单：音频 / MIDI 片段菜单和轨道菜单。
// 被 ArrangeView / TrackLane / TrackHeader 通过 CustomEvent 触发。
type CtxDetail = {
  /** null = 多轨空白区域菜单（可直接新增音轨） */
  trackId: string | null
  clipId?: string | null
  x?: number
  y?: number
}

function CtxItem({
  label,
  shortcut,
  onClick,
  disabled,
}: {
  label: string
  shortcut?: string
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <button className="ctx-item" disabled={disabled} onClick={onClick}>
      <span>{label}</span>
      {shortcut && <span className="ctx-shortcut">{shortcut}</span>}
    </button>
  )
}

export function TrackContextMenu() {
  const [open, setOpen] = useState(false)
  const [trackId, setTrackId] = useState<string | null>(null)
  const [clipId, setClipId] = useState<string | null>(null)
  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<CtxDetail>).detail
      setTrackId(detail.trackId ?? null)
      setClipId(detail.clipId ?? null)
      setPos({ x: detail.x ?? 0, y: detail.y ?? 0 })
      setOpen(true)
    }
    const onDown = (e: MouseEvent) => {
      if (!ref.current) return
      if (!ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mondo:openTrackContextMenu', onOpen as EventListener)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mondo:openTrackContextMenu', onOpen as EventListener)
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  if (!open) return null
  const state = useProjectStore.getState()
  const track = trackId ? state.project.tracks.find((t) => t.id === trackId) : null
  const clip = trackId && clipId ? state.project.clips.find((c) => c.id === clipId) : null

  const close = () => setOpen(false)
  const run = (id: string) => {
    void commandBus.dispatch(id, { source: 'contextMenu' })
    close()
  }

  const left = Math.max(8, Math.min(pos.x, window.innerWidth - 300))

  if (!trackId) {
    const top = Math.max(8, Math.min(pos.y, window.innerHeight - 140))
    return (
      <div
        ref={ref}
        className="context-menu"
        data-ctx-area="multitrack"
        style={{ position: 'fixed', top, left, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}
      >
        <div className="ctx-header">多轨</div>
        <CtxItem label="新增音频轨" onClick={() => run(CMD.MULTITRACK_ADD_AUDIO)} />
        <CtxItem label="新增 MIDI 轨" onClick={() => run(CMD.MULTITRACK_ADD_MIDI)} />
      </div>
    )
  }
  if (!track) return null
  const estimatedHeight = clip ? 560 : 420
  const top = Math.max(8, Math.min(pos.y, window.innerHeight - estimatedHeight - 8))

  if (!clip) {
    return (
      <div
        ref={ref}
        className="context-menu"
        data-ctx-area="track"
        style={{ position: 'fixed', top, left, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}
      >
        <div className="ctx-header">{track.name}</div>
        <CtxItem label="新增音频轨" onClick={() => run(CMD.MULTITRACK_ADD_AUDIO)} />
        <CtxItem label="新增 MIDI 轨" onClick={() => run(CMD.MULTITRACK_ADD_MIDI)} />
        <div className="ctx-sep" />
        <CtxItem
          label="重命名轨道…"
          onClick={() => {
            window.dispatchEvent(new CustomEvent('mondo:openRenameTrack'))
            close()
          }}
        />
        <CtxItem
          label="复制轨道"
          onClick={() => {
            useProjectStore.getState().duplicateTrack(trackId)
            close()
          }}
        />
        <CtxItem
          label="删除轨道"
          onClick={() => {
            useProjectStore.getState().removeTrack(trackId)
            close()
          }}
        />
        <div className="ctx-sep" />
        <div className="ctx-submenu">
          <span className="ctx-submenu-label">轨道颜色</span>
          <div style={{ padding: '0 12px 8px' }}>
            <TrackColorSwatches
              value={track.color}
              onPick={(color) => {
                useProjectStore.getState().setTrackColor(trackId, color)
                close()
              }}
            />
          </div>
        </div>
        <div className="ctx-sep" />
        <div className="ctx-submenu">
          <span className="ctx-submenu-label">添加到收藏</span>
          <div className="ctx-submenu-items">
            {FAVORITE_CANDIDATES.filter((id) => !state.favorites.includes(id)).map((id) => (
              <button
                key={id}
                onClick={() => {
                  useProjectStore.getState().addFavorite(id)
                  close()
                }}
              >
                {FAVORITE_LABELS[id]}
              </button>
            ))}
          </div>
        </div>
      </div>
    )
  }

  const hasMultiple = state.selectedClipIds.length > 1
  const isLocked = !!clip.locked
  const canUngroup = (state.project.groups ?? []).some((g) => g.clipIds.includes(clip.id))

  return (
    <div
      ref={ref}
      className="context-menu"
      style={{ position: 'fixed', top, left, maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}
    >
      <div className="ctx-header">{clip.name}</div>
      <CtxItem
        label="编辑源文件"
        shortcut="双击"
        onClick={() => {
          const s = useProjectStore.getState()
          s.selectClip(clip.id)
          if (isAudioClip(clip)) s.setSelection(clip.id, 0, clip.duration)
          s.setView('detail')
          close()
        }}
      />
      <div className="ctx-sep" />
      <CtxItem label="剪切" shortcut="Ctrl+X" onClick={() => run(CMD.EDIT_CUT)} />
      <CtxItem label="复制" shortcut="Ctrl+C" onClick={() => run(CMD.EDIT_COPY)} />
      <CtxItem label="粘贴" shortcut="Ctrl+V" onClick={() => run(CMD.EDIT_PASTE)} />
      <CtxItem label="删除" shortcut="Delete" onClick={() => run(CMD.EDIT_DELETE)} />
      <div className="ctx-sep" />
      <CtxItem
        label="拆分（播放头）"
        shortcut="Ctrl+K"
        onClick={() => run(CMD.CLIP_SPLIT_AT_PLAYHEAD)}
      />
      <CtxItem
        label="拆分播放头下所有片段"
        shortcut="Ctrl+Alt+Shift+K"
        onClick={() => run(CMD.CLIP_SPLIT_ALL_AT_PLAYHEAD)}
      />
      {clip.kind === 'midi' && (
        <CtxItem
          label="转为音频片段（Bounce）"
          onClick={() => {
            void useProjectStore
              .getState()
              .renderMidiClipToAudio(clip.id)
              .catch((e: Error) => window.alert('渲染 MIDI 失败：' + e.message))
            close()
          }}
        />
      )}
      <div className="ctx-sep" />
      <CtxItem label="重命名片段…" onClick={() => run(CMD.CLIP_RENAME)} />
      {isAudioClip(clip) && (
        <CtxItem label="片段增益…" onClick={() => run(CMD.CLIP_GAIN)} />
      )}
      <CtxItem label="片段颜色…" onClick={() => run(CMD.CLIP_COLOR)} />
      <CtxItem
        label={isLocked ? '解锁时间' : '锁定时间'}
        onClick={() => {
          useProjectStore.getState().toggleClipLock(clip.id)
          close()
        }}
      />
      <div className="ctx-sep" />
      <CtxItem label="分组" disabled={!hasMultiple} onClick={() => run(CMD.CLIP_GROUP)} />
      <CtxItem label="取消分组" disabled={!canUngroup} onClick={() => run(CMD.CLIP_UNGROUP)} />
      <div className="ctx-sep" />
      <div className="ctx-submenu">
        <span className="ctx-submenu-label">轨道</span>
        <div className="ctx-submenu-items">
          <button
            onClick={() => {
              window.dispatchEvent(new CustomEvent('mondo:openRenameTrack'))
              close()
            }}
          >
            重命名轨道…
          </button>
          <button
            onClick={() => {
              useProjectStore.getState().duplicateTrack(clip.trackId)
              close()
            }}
          >
            复制轨道
          </button>
          <button
            onClick={() => {
              useProjectStore.getState().removeTrack(clip.trackId)
              close()
            }}
          >
            删除轨道
          </button>
          <button onClick={() => run(CMD.MULTITRACK_ADD_AUDIO)}>新增音频轨</button>
          <button onClick={() => run(CMD.MULTITRACK_ADD_MIDI)}>新增 MIDI 轨</button>
        </div>
      </div>
      <div className="ctx-sep" />
      <CtxItem label="片段属性…" onClick={() => run(CMD.CLIP_PROPERTIES)} />
    </div>
  )
}