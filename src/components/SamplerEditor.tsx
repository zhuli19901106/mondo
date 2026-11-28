// 采样乐器编辑器：采样源、root note、键区、ADSR、滤波、试听。

import { useEffect, useMemo, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { isAudioClip, type SamplerSettings } from '../audio/Clip'

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

function noteName(pitch: number): string {
  return `${NOTE_NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`
}

function defaultSettings(s: Partial<SamplerSettings> & { sampleFile: string; sampleName: string }): SamplerSettings {
  return {
    sampleFile: s.sampleFile,
    sampleName: s.sampleName,
    rootNote: s.rootNote ?? 60,
    keyLow: s.keyLow ?? 24,
    keyHigh: s.keyHigh ?? 96,
    attack: s.attack ?? 0.005,
    decay: s.decay ?? 0.08,
    sustain: s.sustain ?? 0.8,
    release: s.release ?? 0.2,
    cutoff: s.cutoff ?? 12000,
    gain: s.gain ?? 0.9,
  }
}

export function SamplerEditor() {
  const [trackId, setTrackId] = useState<string | null>(null)
  const track = useProjectStore((s) => (trackId ? s.project.tracks.find((t) => t.id === trackId) : null))
  const audioClips = useProjectStore((s) => s.project.clips.filter(isAudioClip))
  const updateSampler = useProjectStore((s) => s.updateSampler)
  const [draft, setDraft] = useState<SamplerSettings | null>(null)

  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent).detail as { trackId?: string }
      const id = detail?.trackId
      if (!id) return
      const target = useProjectStore.getState().project.tracks.find((t) => t.id === id)
      if (!target?.sampler) return
      setTrackId(id)
      setDraft(defaultSettings(target.sampler))
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTrackId(null)
    }
    window.addEventListener('mondo:openSamplerEditor', onOpen as EventListener)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mondo:openSamplerEditor', onOpen as EventListener)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  const previewTrack = useMemo(() => {
    if (!track || !draft) return null
    return { ...track, sampler: draft }
  }, [track, draft])

  const sources = useMemo(() => {
    const map = new Map<string, { filePath: string; name: string }>()
    for (const clip of audioClips) {
      if (!map.has(clip.filePath)) map.set(clip.filePath, { filePath: clip.filePath, name: clip.name })
    }
    return Array.from(map.values())
  }, [audioClips])

  if (!trackId || !track || !draft || !previewTrack) return null

  const patch = (p: Partial<SamplerSettings>) => setDraft((d) => (d ? { ...d, ...p } : d))
  const preview = (pitch = draft.rootNote) => {
    getAudioEngine().previewSamplerNote(previewTrack, pitch, 0.55)
  }

  const apply = () => {
    updateSampler(trackId, draft)
    setTrackId(null)
  }

  return (
    <div className="modal-backdrop" onClick={() => setTrackId(null)}>
      <div className="modal sampler-editor" onClick={(e) => e.stopPropagation()}>
        <div className="sampler-head">
          <div>
            <h3>采样乐器</h3>
            <div className="sampler-sub">{draft.sampleName}</div>
          </div>
          <button className="mini-btn" onClick={() => setTrackId(null)} title="关闭">×</button>
        </div>

        <div className="sampler-body">
          <div className="sampler-left">
            <div className="sampler-section-title">采样源</div>
            <label className="sampler-field">
              <span>工程内音频片段</span>
              <select
                value={draft.sampleFile}
                onChange={(e) => {
                  const source = sources.find((s) => s.filePath === e.target.value)
                  if (!source) return
                  patch({
                    sampleFile: source.filePath,
                    sampleName: source.name,
                    sampleMediaId: source.filePath.startsWith('m') ? source.filePath : undefined,
                  })
                }}
              >
                {!sources.some((s) => s.filePath === draft.sampleFile) && (
                  <option value={draft.sampleFile}>{draft.sampleName}</option>
                )}
                {sources.map((s) => (
                  <option key={s.filePath} value={s.filePath}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="sampler-section-title">映射</div>
            <label className="sampler-field">
              <span>Root note</span>
              <div className="sampler-root-row">
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={draft.rootNote}
                  onChange={(e) => patch({ rootNote: Math.max(0, Math.min(127, Number(e.target.value))) })}
                />
                <strong>{noteName(draft.rootNote)}</strong>
                <button type="button" className="mini-btn" onClick={() => preview(draft.rootNote)}>▶ 试听</button>
              </div>
            </label>

            <div className="sampler-field-row">
              <label className="sampler-field">
                <span>最低键</span>
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={draft.keyLow}
                  onChange={(e) => patch({ keyLow: Math.max(0, Math.min(127, Number(e.target.value))) })}
                />
              </label>
              <label className="sampler-field">
                <span>最高键</span>
                <input
                  type="number"
                  min={0}
                  max={127}
                  value={draft.keyHigh}
                  onChange={(e) => patch({ keyHigh: Math.max(0, Math.min(127, Number(e.target.value))) })}
                />
              </label>
            </div>

            <div className="sampler-keyboard">
              {[60, 62, 64, 65, 67, 69, 71, 72].map((pitch) => (
                <button
                  key={pitch}
                  type="button"
                  className={`sampler-key ${pitch % 12 === 0 ? 'white c' : 'white'}`}
                  onClick={() => preview(pitch)}
                  title={`试听 ${noteName(pitch)}`}
                >
                  {noteName(pitch)}
                </button>
              ))}
            </div>

            <div className="sampler-section-title">包络 / 滤波</div>
            <SamplerSlider
              label="Attack"
              value={draft.attack}
              min={0}
              max={1}
              step={0.001}
              display={`${Math.round(draft.attack * 1000)} ms`}
              onChange={(v) => patch({ attack: v })}
            />
            <SamplerSlider
              label="Decay"
              value={draft.decay}
              min={0}
              max={1}
              step={0.001}
              display={`${Math.round(draft.decay * 1000)} ms`}
              onChange={(v) => patch({ decay: v })}
            />
            <SamplerSlider
              label="Sustain"
              value={draft.sustain}
              min={0}
              max={1}
              step={0.01}
              display={`${Math.round(draft.sustain * 100)}%`}
              onChange={(v) => patch({ sustain: v })}
            />
            <SamplerSlider
              label="Release"
              value={draft.release}
              min={0.01}
              max={2}
              step={0.01}
              display={`${Math.round(draft.release * 1000)} ms`}
              onChange={(v) => patch({ release: v })}
            />
            <SamplerSlider
              label="Cutoff"
              value={draft.cutoff}
              min={100}
              max={20000}
              step={10}
              display={`${Math.round(draft.cutoff)} Hz`}
              onChange={(v) => patch({ cutoff: v })}
            />
            <SamplerSlider
              label="Gain"
              value={draft.gain}
              min={0}
              max={1.5}
              step={0.01}
              display={`${Math.round(draft.gain * 100)}%`}
              onChange={(v) => patch({ gain: v })}
            />
          </div>
        </div>

        <div className="modal-actions">
          <button className="assistant-primary" onClick={apply}>应用</button>
          <button onClick={() => setTrackId(null)}>取消</button>
        </div>
      </div>
    </div>
  )
}

function SamplerSlider({
  label,
  value,
  min,
  max,
  step,
  display,
  onChange,
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  display: string
  onChange: (value: number) => void
}) {
  return (
    <label className="sampler-slider">
      <span>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <strong>{display}</strong>
    </label>
  )
}
