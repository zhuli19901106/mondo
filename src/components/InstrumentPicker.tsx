// L7 InstrumentPicker —— MIDI Track 音色选择面板
// 列出内置 4 个 + 用户加载的 SF2 音色；选中后 setInstrument

import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { commandBus } from '../commands/bus'
import { CMD } from '../commands/ids'
import { BUILT_IN_INSTRUMENTS, loadSf2 } from '../audio/SoundFontLoader'
import { getAudioEngine } from '../audio/AudioEngine'
import type { InstrumentRef } from '../audio/Clip'
import { useModalFocus } from './useModalFocus'

interface PickerState {
  open: boolean
  trackId: string | null
  pos: { x: number; y: number }
}

interface UserInstrument {
  source: string
  name: string
  presets: { program: number; name: string }[]
}

export function InstrumentPickerHost() {
  const [state, setState] = useState<PickerState>({ open: false, trackId: null, pos: { x: 0, y: 0 } })
  const [userList, setUserList] = useState<UserInstrument[]>([])
  const [error, setError] = useState<string | null>(null)
  const currentTrack = useProjectStore((s) =>
    state.trackId ? s.project.tracks.find((t) => t.id === state.trackId) : null,
  )

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent).detail as { trackId: string; x?: number; y?: number }
      setState({ open: true, trackId: detail.trackId, pos: { x: detail.x ?? 0, y: detail.y ?? 0 } })
      setError(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setState((s) => ({ ...s, open: false }))
    }
    window.addEventListener('mondo:openInstrumentPicker', onOpen as EventListener)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mondo:openInstrumentPicker', onOpen as EventListener)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  // R0-AF：打开选择器时合并从工程重载的 SF2 音色库，便于重开后切换 preset。
  useEffect(() => {
    if (!state.open) return
    const loaded = getAudioEngine().listInstruments()
    if (loaded.length === 0) return
    setUserList((prev) => {
      const known = new Set(prev.map((u) => u.source))
      const additions: UserInstrument[] = []
      for (const { source, sf } of loaded) {
        if (known.has(source)) continue
        known.add(source)
        additions.push({
          source,
          name: source.startsWith('file:') ? source.slice(5) : source,
          presets: sf.presets.slice(0, 128).map((p) => ({ program: p.program, name: p.name })),
        })
      }
      return additions.length > 0 ? [...prev, ...additions] : prev
    })
  }, [state.open])

  useModalFocus(state.open && Boolean(state.trackId))

  if (!state.open || !state.trackId) return null

  const onPick = (instrument: InstrumentRef | undefined) => {
    commandBus.dispatch(CMD.MULTITRACK_SET_INSTRUMENT, {
      source: 'button',
      payload: { trackId: state.trackId, instrument },
    })
    setState((s) => ({ ...s, open: false }))
  }

  const onClear = () => {
    if (!state.trackId) return
    useProjectStore.getState().setInstrument(state.trackId, undefined)
    setState((s) => ({ ...s, open: false }))
  }

  const onLoadSf2 = async () => {
    try {
      const picked = await window.mondo.openInstrumentFile()
      if (!picked) return
      const bytes = await window.mondo.readInstrumentFile(picked.path)
      const ctx = getAudioEngine().ensureContext()
      const sf = await loadSf2(ctx, bytes)
      const sourceKey = `file:${picked.name}`
      getAudioEngine().setInstrument(sourceKey, sf, bytes)
      const entry: UserInstrument = {
        source: sourceKey,
        name: picked.name,
        presets: sf.presets.slice(0, 128).map((p) => ({ program: p.program, name: p.name })),
      }
      setUserList((prev) => {
        const filtered = prev.filter((u) => u.source !== sourceKey)
        return [...filtered, entry]
      })
      // 默认选第一个 preset
      const firstPreset = sf.presets[0]
      if (firstPreset) {
        onPick({ source: sourceKey, program: firstPreset.program, name: `${picked.name} - ${firstPreset.name}` })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="modal-backdrop" onClick={() => setState((s) => ({ ...s, open: false }))}>
      <div
        className="instrument-picker"
        style={{ position: 'fixed', top: state.pos.y, left: state.pos.x }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ctx-header">音色 · {currentTrack?.name ?? '—'}</div>
        {error && <div className="picker-error">{error}</div>}
        <div className="picker-section-title">内置音色</div>
        <div className="picker-list">
          {BUILT_IN_INSTRUMENTS.map((bi) => (
            <button
              key={bi.id}
              className="picker-item"
              onClick={() => onPick({ source: bi.source, program: bi.program, name: bi.name })}
            >
              {bi.name}
            </button>
          ))}
        </div>
        {userList.length > 0 && (
          <>
            <div className="picker-section-title">用户 SF2</div>
            <div className="picker-list">
              {userList.map((u) => (
                <div key={u.source} className="picker-user-group">
                  <div className="picker-user-name">{u.name}</div>
                  {u.presets.slice(0, 32).map((p) => (
                    <button
                      key={`${u.source}-${p.program}`}
                      className="picker-item picker-item-sub"
                      onClick={() => onPick({ source: u.source, program: p.program, name: `${u.name} - ${p.name}` })}
                    >
                      [{p.program}] {p.name}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </>
        )}
        <div className="picker-sep" />
        <button className="picker-load-btn" onClick={onLoadSf2}>
          载入 .sf2…
        </button>
        <button className="picker-item picker-clear" onClick={onClear}>
          （无 — 使用默认合成器）
        </button>
      </div>
    </div>
  )
}