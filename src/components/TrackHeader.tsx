// Track Header v2 —— L6 重做：kind 徽章 + M/S/R + Gain dB (双击输入) + Pan 旋钮 + 右键菜单
// 替换原 ArrangeView 里的 inline TrackHeader

import { memo, useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useProjectStore } from '../state/projectStore'
import { TRACK_COLORS, isAudioClip } from '../audio/Clip'
import { LevelMeter } from './LevelMeter'
import { ValueKnob } from './ValueKnob'
import { audioInputDeviceLabel } from '../audio/audioInput'
import { useAudioInputDevices } from '../audio/useAudioInputDevices'
import { useAudioHardwareStore } from '../state/audioHardwareStore'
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

function linearToDb(linear: number): number {
  if (linear <= 0) return -Infinity
  return 20 * Math.log10(linear)
}
function panLabel(pan: number): string {
  if (Math.abs(pan) < 0.005) return 'C'
  if (pan < 0) return `L${Math.round(Math.abs(pan) * 100)}`
  return `R${Math.round(pan * 100)}`
}

export const TrackHeader = memo(function TrackHeader({ trackId }: { trackId: string }) {
  // 合并 selector：24 条轨道头若各挂 16 个订阅，缩放等无关 store 更新仍会触发大量 getSnapshot 检查
  const {
    track,
    toggleMute,
    toggleSolo,
    setTrackGain,
    setTrackPan,
    setTrackArmed,
    setTrackInputDevice,
    isRecording,
    removeTrack,
    renameTrack,
    toggleClipLock,
    currentClipId,
    showHeaderDetails,
    trackHeight,
    currentTrackId,
    selectTrack,
  } = useProjectStore(
    useShallow((s) => ({
      track: s.project.tracks.find((t) => t.id === trackId),
      toggleMute: s.toggleMute,
      toggleSolo: s.toggleSolo,
      setTrackGain: s.setTrackGain,
      setTrackPan: s.setTrackPan,
      setTrackArmed: s.setTrackArmed,
      setTrackInputDevice: s.setTrackInputDevice,
      isRecording: s.isRecording,
      removeTrack: s.removeTrack,
      renameTrack: s.renameTrack,
      toggleClipLock: s.toggleClipLock,
      currentClipId: s.currentClipId,
      showHeaderDetails: s.ui.showHeaderDetails,
      trackHeight: s.ui.trackHeight,
      currentTrackId: s.currentTrackId,
      selectTrack: s.selectTrack,
    })),
  )
  const inputDevices = useAudioInputDevices()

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
  const disabledInputIds = useAudioHardwareStore((s) => s.disabledInputIds)
  const selectedInputDisabled =
    !!selectedInputId && disabledInputIds.includes(selectedInputId)
  const selectedInputAvailable =
    !selectedInputId ||
    (!selectedInputDisabled && inputDevices.some((device) => device.deviceId === selectedInputId))
  const enabledInputs = inputDevices.filter(
    (device) => !disabledInputIds.includes(device.deviceId),
  )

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
            title={
              isRecording
                ? '录音中不可更改预备状态'
                : armed
                  ? '取消录音预备（R）· 可同时预备多条音频轨'
                  : '录音预备（R）· 可同时预备多条音频轨'
            }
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
              selectedInputDisabled ? '（已禁用）' : ''
            }${
              track.inputDeviceId ? ` · deviceId: ${track.inputDeviceId}` : ' · deviceId: 系统默认'
            }`}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => {
              e.stopPropagation()
              setTrackInputDevice(trackId, e.target.value || undefined)
            }}
          >
            <option value="">默认输入设备</option>
            {enabledInputs.map((device) => (
              <option key={device.deviceId} value={device.deviceId} data-device-id={device.deviceId}>
                {device.label}
              </option>
            ))}
            {selectedInputDisabled && (
              <option value={selectedInputId} data-device-id={selectedInputId} data-disabled-device>
                已禁用设备：{audioInputDeviceLabel(track.inputDeviceId, inputDevices)}
              </option>
            )}
            {!selectedInputDisabled && !selectedInputAvailable && (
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
})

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

/** R0-F/K：右键菜单命令项从 CapabilityRegistry 读取展示名/快捷键/可用性与禁用原因 tooltip。 */
function CommandCtxItem({
  id,
  onRun,
  disabled,
  shortcutOverride,
}: {
  id: string
  onRun: () => void
  disabled?: boolean
  shortcutOverride?: string
}) {
  const summary = commandBus.describe(id)
  const isDisabled = disabled ?? (summary ? !summary.enabled : true)
  const tooltip = summary
    ? [
        summary.description,
        summary.disabledReason ? `不可用：${summary.disabledReason}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    : undefined
  const shortcut = shortcutOverride ?? summary?.shortcut
  return (
    <button
      className="ctx-item"
      data-ctx-command={id}
      disabled={isDisabled}
      title={tooltip}
      onClick={onRun}
    >
      <span>{summary?.displayLabel ?? id}</span>
      {shortcut && <span className="ctx-shortcut">{shortcut}</span>}
    </button>
  )
}

function commandLabel(id: string): string {
  return commandBus.describe(id)?.displayLabel ?? id
}

function commandDisabled(id: string): boolean {
  const summary = commandBus.describe(id)
  return summary ? !summary.enabled : true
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
      // 右键目标同步为当前选择，保证依赖 currentClipId/currentTrackId 的命令作用于正确对象。
      if (detail.clipId) {
        const s = useProjectStore.getState()
        if (s.currentClipId !== detail.clipId) s.selectClip(detail.clipId)
      } else if (detail.trackId) {
        const s = useProjectStore.getState()
        if (s.currentTrackId !== detail.trackId) s.selectTrack(detail.trackId)
      }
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
  const runPayload = (id: string, payload: unknown) => {
    void commandBus.dispatch(id, { source: 'contextMenu', payload })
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
        <CommandCtxItem id={CMD.MULTITRACK_ADD_AUDIO} onRun={() => run(CMD.MULTITRACK_ADD_AUDIO)} />
        <CommandCtxItem id={CMD.MULTITRACK_ADD_MIDI} onRun={() => run(CMD.MULTITRACK_ADD_MIDI)} />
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
        <CommandCtxItem id={CMD.MULTITRACK_ADD_AUDIO} onRun={() => run(CMD.MULTITRACK_ADD_AUDIO)} />
        <CommandCtxItem id={CMD.MULTITRACK_ADD_MIDI} onRun={() => run(CMD.MULTITRACK_ADD_MIDI)} />
        <div className="ctx-sep" />
        <CommandCtxItem
          id={CMD.MULTITRACK_RENAME}
          onRun={() => run(CMD.MULTITRACK_RENAME)}
        />
        <CommandCtxItem
          id={CMD.MULTITRACK_DUPLICATE}
          onRun={() => runPayload(CMD.MULTITRACK_DUPLICATE, { trackId })}
        />
        <CommandCtxItem
          id={CMD.MULTITRACK_DELETE}
          onRun={() => runPayload(CMD.MULTITRACK_DELETE, { trackId })}
        />
        <div className="ctx-sep" />
        <div className="ctx-submenu">
          <span className="ctx-submenu-label">{commandLabel(CMD.MULTITRACK_COLOR)}</span>
          <div style={{ padding: '0 12px 8px' }}>
            <TrackColorSwatches
              value={track.color}
              onPick={(color) => {
                runPayload(CMD.MULTITRACK_COLOR, { trackId, color })
              }}
            />
          </div>
        </div>
        <div className="ctx-sep" />
        <div className="ctx-submenu">
          <span className="ctx-submenu-label">添加到收藏</span>
          <div className="ctx-submenu-items">
            {FAVORITE_CANDIDATES.filter((id) => !state.favorites.includes(id)).map((id) => {
              const summary = commandBus.describe(id)
              return (
                <button
                  key={id}
                  title={summary?.description}
                  onClick={() => {
                    useProjectStore.getState().addFavorite(id)
                    close()
                  }}
                >
                  {summary?.displayLabel ?? id}
                </button>
              )
            })}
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
      <CommandCtxItem
        id={CMD.CLIP_EDIT_SOURCE}
        disabled={false}
        shortcutOverride="双击"
        onRun={() => runPayload(CMD.CLIP_EDIT_SOURCE, { clipId: clip.id })}
      />
      <div className="ctx-sep" />
      <CommandCtxItem id={CMD.EDIT_CUT} onRun={() => run(CMD.EDIT_CUT)} />
      <CommandCtxItem id={CMD.EDIT_COPY} onRun={() => run(CMD.EDIT_COPY)} />
      <CommandCtxItem id={CMD.EDIT_PASTE} onRun={() => run(CMD.EDIT_PASTE)} />
      <CommandCtxItem id={CMD.EDIT_DELETE} onRun={() => run(CMD.EDIT_DELETE)} />
      <div className="ctx-sep" />
      <CommandCtxItem
        id={CMD.CLIP_SPLIT_AT_PLAYHEAD}
        onRun={() => run(CMD.CLIP_SPLIT_AT_PLAYHEAD)}
      />
      <CommandCtxItem
        id={CMD.CLIP_SPLIT_ALL_AT_PLAYHEAD}
        onRun={() => run(CMD.CLIP_SPLIT_ALL_AT_PLAYHEAD)}
      />
      {clip.kind === 'midi' && (
        <CommandCtxItem
          id={CMD.CLIP_RENDER_MIDI_TO_AUDIO}
          disabled={false}
          onRun={() => runPayload(CMD.CLIP_RENDER_MIDI_TO_AUDIO, { clipId: clip.id })}
        />
      )}
      <div className="ctx-sep" />
      <CommandCtxItem id={CMD.CLIP_RENAME} onRun={() => run(CMD.CLIP_RENAME)} />
      {isAudioClip(clip) && (
        <>
          <CommandCtxItem id={CMD.CLIP_GAIN} onRun={() => run(CMD.CLIP_GAIN)} />
          <CommandCtxItem
            id={CMD.CLIP_TIME_STRETCH}
            onRun={() => run(CMD.CLIP_TIME_STRETCH)}
          />
          <CommandCtxItem
            id={CMD.CLIP_PROCESS_AUDIO}
            onRun={() => run(CMD.CLIP_PROCESS_AUDIO)}
          />
        </>
      )}
      <CommandCtxItem id={CMD.CLIP_COLOR} onRun={() => run(CMD.CLIP_COLOR)} />
      {isLocked ? (
        <CommandCtxItem
          id={CMD.CLIP_UNLOCK}
          disabled={false}
          onRun={() => runPayload(CMD.CLIP_UNLOCK, { clipId: clip.id })}
        />
      ) : (
        <CommandCtxItem
          id={CMD.CLIP_LOCK}
          disabled={false}
          onRun={() => runPayload(CMD.CLIP_LOCK, { clipId: clip.id })}
        />
      )}
      <div className="ctx-sep" />
      <CommandCtxItem
        id={CMD.CLIP_GROUP}
        disabled={!hasMultiple}
        onRun={() => run(CMD.CLIP_GROUP)}
      />
      <CommandCtxItem
        id={CMD.CLIP_UNGROUP}
        disabled={!canUngroup}
        onRun={() => run(CMD.CLIP_UNGROUP)}
      />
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
            {commandLabel(CMD.MULTITRACK_RENAME)}
          </button>
          <button
            onClick={() => runPayload(CMD.MULTITRACK_DUPLICATE, { trackId: clip.trackId })}
          >
            {commandLabel(CMD.MULTITRACK_DUPLICATE)}
          </button>
          <button
            disabled={commandDisabled(CMD.MULTITRACK_DELETE)}
            title={
              commandDisabled(CMD.MULTITRACK_DELETE)
                ? '至少保留一条轨道'
                : undefined
            }
            onClick={() => runPayload(CMD.MULTITRACK_DELETE, { trackId: clip.trackId })}
          >
            {commandLabel(CMD.MULTITRACK_DELETE)}
          </button>
          <button onClick={() => run(CMD.MULTITRACK_ADD_AUDIO)}>
            {commandLabel(CMD.MULTITRACK_ADD_AUDIO)}
          </button>
          <button onClick={() => run(CMD.MULTITRACK_ADD_MIDI)}>
            {commandLabel(CMD.MULTITRACK_ADD_MIDI)}
          </button>
        </div>
      </div>
      <div className="ctx-sep" />
      <CommandCtxItem id={CMD.CLIP_PROPERTIES} onRun={() => run(CMD.CLIP_PROPERTIES)} />
    </div>
  )
}