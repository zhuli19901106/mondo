import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import {
  defaultMetronomePattern,
  metronomeBeatsPerBar,
  metronomeAccentColor,
  normalizeMetronomePattern,
  METRONOME_ACCENTS,
  METRONOME_SOUNDS,
  type MetronomeAccent,
  type MetronomeSoundId,
} from '../audio/Metronome'
import { useModalFocus } from './useModalFocus'

export function MetronomeDialog() {
  const [open, setOpen] = useState(false)
  const [pattern, setPattern] = useState<MetronomeAccent[]>([])
  const [sound, setSound] = useState<MetronomeSoundId>('beep')
  const [brush, setBrush] = useState<MetronomeAccent>('strong')
  const [timeSignature, setTimeSignature] = useState('4/4')

  const setMetronomePattern = useProjectStore((s) => s.setMetronomePattern)
  const setMetronomeSound = useProjectStore((s) => s.setMetronomeSound)

  useEffect(() => {
    const onOpen = () => {
      const project = useProjectStore.getState().project
      setTimeSignature(project.timeSignature)
      setPattern(normalizeMetronomePattern(project.metronomePattern, project.timeSignature))
      setSound(project.metronomeSound ?? 'beep')
      setBrush('strong')
      setOpen(true)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mondo:openMetronomePattern', onOpen)
    if (open) window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mondo:openMetronomePattern', onOpen)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  useModalFocus(open)

  if (!open) return null

  const beats = metronomeBeatsPerBar(timeSignature)
  const cells = Array.from({ length: beats }, (_, i) => pattern[i] ?? 'weak')

  const apply = () => {
    setMetronomePattern(cells)
    setMetronomeSound(sound)
    setOpen(false)
  }

  const previewSound = () => {
    const project = useProjectStore.getState().project
    getAudioEngine().previewMetronomeSound(
      sound,
      project.metronomeGain ?? 0.6,
      project.tempo,
      project.timeSignature,
      3,
    )
  }

  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal metronome-dialog" onClick={(e) => e.stopPropagation()}>
        <h3>节拍器重音模式</h3>
        <p className="metronome-dialog-hint">
          选择一种颜色，然后点击下面的拍号按钮来设置每一拍。拍号 <strong>{timeSignature}</strong> 共用{' '}
          {beats} 拍。
        </p>

        <div className="metronome-brush-row">
          {METRONOME_ACCENTS.map((accent) => (
            <button
              key={accent.id}
              className={`metronome-brush ${brush === accent.id ? 'active' : ''}`}
              onClick={() => setBrush(accent.id)}
              title={`用${accent.label}涂色`}
            >
              <span className="metronome-dot" style={{ background: accent.color }} />
              {accent.label}
            </button>
          ))}
        </div>

        <div className="metronome-beat-grid">
          {cells.map((accent, i) => (
            <button
              key={i}
              className="metronome-beat-btn"
              style={{
                background: metronomeAccentColor(accent),
                color: accent === 'none' ? '#cfd3da' : '#101318',
              }}
              title={`第 ${i + 1} 拍：${
                METRONOME_ACCENTS.find((a) => a.id === accent)?.label ?? accent
              }`}
              onClick={() =>
                setPattern((prev) => {
                  const next = [...prev]
                  next[i] = brush
                  return next
                })
              }
            >
              {i + 1}
            </button>
          ))}
        </div>

        <div className="metronome-dialog-row">
          <div className="metronome-sound-row">
            <label className="metronome-sound-field">
              声音类型
              <select
                value={sound}
                onChange={(e) => setSound(e.target.value as MetronomeSoundId)}
              >
                {METRONOME_SOUNDS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="mini-btn metronome-preview-btn"
              title="试听当前音色 3 秒"
              onClick={previewSound}
            >
              ▶
            </button>
          </div>
          <button
            className="metronome-reset"
            title="恢复当前拍号的默认重音"
            onClick={() => setPattern(defaultMetronomePattern(timeSignature))}
          >
            ↺ 恢复默认
          </button>
        </div>

        <div className="modal-actions">
          <button onClick={apply}>确定</button>
          <button onClick={() => setOpen(false)}>取消</button>
        </div>
      </div>
    </div>
  )
}
