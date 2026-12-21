// Clip 系列弹窗：Rename / Color / Gain / Properties

import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { TrackColorSwatches } from './TrackHeader'
import { isAudioClip } from '../audio/Clip'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

export function ClipRenameDialog() {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  useEffect(() => {
    const onOpen = () => {
      const s = useProjectStore.getState()
      const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
      setName(c?.name ?? '')
      setOpen(true)
    }
    window.addEventListener('mondo:openClipRename', onOpen)
    return () => window.removeEventListener('mondo:openClipRename', onOpen)
  }, [])
  useEscapeKey(open, () => setOpen(false))
  useModalFocus(open)
  if (!open) return null
  const ok = () => {
    const id = useProjectStore.getState().currentClipId
    if (id) useProjectStore.getState().renameClip(id, name.trim() || '片段')
    setOpen(false)
  }
  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>重命名片段</h3>
        <label>名称<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div className="modal-actions">
          <button onClick={() => setOpen(false)}>取消</button>
          <button className="primary" onClick={ok}>确定</button>
        </div>
      </div>
    </div>
  )
}

export function ClipColorDialog() {
  const [open, setOpen] = useState(false)
  const [color, setColor] = useState<string>('#5a8fd0')
  useEffect(() => {
    const onOpen = () => {
      const s = useProjectStore.getState()
      const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
      setColor(c?.color ?? '#5a8fd0')
      setOpen(true)
    }
    window.addEventListener('mondo:openClipColor', onOpen)
    return () => window.removeEventListener('mondo:openClipColor', onOpen)
  }, [])
  useEscapeKey(open, () => setOpen(false))
  useModalFocus(open)
  if (!open) return null
  const ok = () => {
    const id = useProjectStore.getState().currentClipId
    if (id) useProjectStore.getState().setClipColor(id, color)
    setOpen(false)
  }
  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>片段颜色</h3>
        <TrackColorSwatches value={color} onPick={setColor} />
        <div className="modal-actions">
          <button onClick={() => setOpen(false)}>取消</button>
          <button className="primary" onClick={ok}>应用</button>
        </div>
      </div>
    </div>
  )
}

function linearToDb(lin: number): number {
  if (lin <= 0) return -Infinity
  return 20 * Math.log10(lin)
}
function dbToLinear(db: number): number {
  return Math.pow(10, db / 20)
}

export function ClipGainDialog() {
  const [open, setOpen] = useState(false)
  const [db, setDb] = useState('0.0')
  useEffect(() => {
    const onOpen = () => {
      const s = useProjectStore.getState()
      const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
      if (c && isAudioClip(c)) {
        setDb(linearToDb(c.gain).toFixed(1))
      }
      setOpen(true)
    }
    window.addEventListener('mondo:openClipGain', onOpen)
    return () => window.removeEventListener('mondo:openClipGain', onOpen)
  }, [])
  useEscapeKey(open, () => setOpen(false))
  useModalFocus(open)
  if (!open) return null
  const ok = () => {
    const id = useProjectStore.getState().currentClipId
    if (id) {
      const lin = Math.max(0, dbToLinear(Number(db) || 0))
      useProjectStore.getState().setClipGain(id, Math.min(2, lin))
    }
    setOpen(false)
  }
  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>片段增益</h3>
        <label>dB<input autoFocus type="number" step="0.1" value={db} onChange={(e) => setDb(e.target.value)} /></label>
        <div className="modal-actions">
          <button onClick={() => setOpen(false)}>取消</button>
          <button className="primary" onClick={ok}>确定</button>
        </div>
      </div>
    </div>
  )
}

export function ClipPropertiesDialog() {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [color, setColor] = useState('#5a8fd0')
  const [gainDb, setGainDb] = useState('0.0')
  useEffect(() => {
    const onOpen = () => {
      const s = useProjectStore.getState()
      const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
      if (!c) return
      setName(c.name)
      setColor(c.color ?? '#5a8fd0')
      if (isAudioClip(c)) setGainDb(linearToDb(c.gain).toFixed(1))
      else setGainDb('-')
      setOpen(true)
    }
    window.addEventListener('mondo:openClipProperties', onOpen)
    return () => window.removeEventListener('mondo:openClipProperties', onOpen)
  }, [])
  useEscapeKey(open, () => setOpen(false))
  useModalFocus(open)
  if (!open) return null
  const ok = () => {
    const id = useProjectStore.getState().currentClipId
    if (id) {
      useProjectStore.getState().renameClip(id, name.trim() || '片段')
      useProjectStore.getState().setClipColor(id, color)
      const c = useProjectStore.getState().project.clips.find((cl) => cl.id === id)
      if (c && isAudioClip(c) && gainDb !== '-') {
        const lin = Math.max(0, dbToLinear(Number(gainDb) || 0))
        useProjectStore.getState().setClipGain(id, Math.min(2, lin))
      }
    }
    setOpen(false)
  }
  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>片段属性</h3>
        <label>名称<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>颜色<TrackColorSwatches value={color} onPick={setColor} /></label>
        <label>增益（dB）<input type="number" step="0.1" value={gainDb} onChange={(e) => setGainDb(e.target.value)} /></label>
        <div className="modal-actions">
          <button onClick={() => setOpen(false)}>取消</button>
          <button className="primary" onClick={ok}>确定</button>
        </div>
      </div>
    </div>
  )
}

// ===== Track Rename / Color 弹窗 =====

export function TrackRenameDialog() {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  useEffect(() => {
    const onOpen = () => {
      const t = useProjectStore.getState().project.tracks[0]
      if (!t) return
      setName(t.name)
      setOpen(true)
    }
    window.addEventListener('mondo:openRenameTrack', onOpen)
    return () => window.removeEventListener('mondo:openRenameTrack', onOpen)
  }, [])
  useEscapeKey(open, () => setOpen(false))
  useModalFocus(open)
  if (!open) return null
  const ok = () => {
    const t = useProjectStore.getState().project.tracks[0]
    if (t) useProjectStore.getState().renameTrack(t.id, name.trim() || t.name)
    setOpen(false)
  }
  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>重命名轨道</h3>
        <label>名称<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        <div className="modal-actions">
          <button onClick={() => setOpen(false)}>取消</button>
          <button className="primary" onClick={ok}>确定</button>
        </div>
      </div>
    </div>
  )
}