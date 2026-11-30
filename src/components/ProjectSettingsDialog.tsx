// Project Settings 弹窗 —— File > Project Settings...
// 含 sampleRate / tempo / timeSig / key / loopStart / loopEnd + project name

import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { TIME_SIGNATURES, KEY_ROOTS, type TimeSignature, type KeyRoot, type KeyMode } from '../audio/Clip'

export function ProjectSettingsDialog() {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [sampleRate, setSampleRate] = useState(44100)
  const [tempo, setTempo] = useState(120)
  const [timeSig, setTimeSig] = useState<TimeSignature>('4/4')
  const [keyRoot, setKeyRoot] = useState<KeyRoot>('C')
  const [keyMode, setKeyMode] = useState<KeyMode>('major')
  const [loopStart, setLoopStart] = useState('')
  const [loopEnd, setLoopEnd] = useState('')

  useEffect(() => {
    const onOpen = () => {
      const s = useProjectStore.getState()
      setName(s.project.name)
      setSampleRate(s.project.sampleRate)
      setTempo(s.project.tempo)
      setTimeSig(s.project.timeSignature)
      setKeyRoot(s.project.key.root)
      setKeyMode(s.project.key.mode)
      setLoopStart(s.loopStart?.toString() ?? '')
      setLoopEnd(s.loopEnd?.toString() ?? '')
      setOpen(true)
    }
    window.addEventListener('mondo:openProjectSettings', onOpen)
    return () => window.removeEventListener('mondo:openProjectSettings', onOpen)
  }, [])

  if (!open) return null

  const onCancel = () => setOpen(false)
  const onOk = () => {
    const s = useProjectStore.getState()
    s.setProjectName(name || '未命名')
    if (sampleRate !== s.project.sampleRate) {
      window.alert('sampleRate 修改需要新建工程（当前不支持热修改）')
    }
    // L8: tempo / 拍号 / 调号可热改
    if (Number.isFinite(tempo) && tempo !== s.project.tempo) s.setProjectTempo(tempo)
    if (timeSig !== s.project.timeSignature) s.setProjectTimeSignature(timeSig)
    const newKey = { root: keyRoot, mode: keyMode }
    if (newKey.root !== s.project.key.root || newKey.mode !== s.project.key.mode) {
      s.setProjectKey(newKey)
    }
    if (loopStart) s.setLoopStart(Number(loopStart))
    else s.setLoopStart(null)
    if (loopEnd) s.setLoopEnd(Number(loopEnd))
    else s.setLoopEnd(null)
    setOpen(false)
  }

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>工程设置</h3>
        <label>
          工程名称
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          采样率
          <input
            type="number"
            value={sampleRate}
            onChange={(e) => setSampleRate(Number(e.target.value))}
          />
        </label>
        <label>
          速度（BPM）
          <input
            type="number"
            min={20}
            max={300}
            value={tempo}
            onChange={(e) => setTempo(Number(e.target.value))}
          />
        </label>
        <label>
          拍号
          <select value={timeSig} onChange={(e) => setTimeSig(e.target.value as TimeSignature)}>
            {TIME_SIGNATURES.map((ts) => (
              <option key={ts} value={ts}>{ts}</option>
            ))}
          </select>
        </label>
        <label>
          调性
          <span style={{ display: 'inline-flex', gap: 4 }}>
            <select value={keyRoot} onChange={(e) => setKeyRoot(e.target.value as KeyRoot)}>
              {KEY_ROOTS.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
            <select value={keyMode} onChange={(e) => setKeyMode(e.target.value as KeyMode)}>
              <option value="major">大调</option>
              <option value="minor">小调</option>
            </select>
          </span>
        </label>
        <label>
          循环入点（秒，空=无）
          <input value={loopStart} onChange={(e) => setLoopStart(e.target.value)} />
        </label>
        <label>
          循环出点（秒，空=无）
          <input value={loopEnd} onChange={(e) => setLoopEnd(e.target.value)} />
        </label>
        <div className="modal-actions">
          <button onClick={onCancel}>取消</button>
          <button className="primary" onClick={onOk}>确定</button>
        </div>
      </div>
    </div>
  )
}