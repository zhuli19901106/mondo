import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { bounceProject } from '../audio/Bounce'
import { analyzeAudioBuffer, type AudioMetrics } from '../audio/analysis'
import { useModalFocus } from './useModalFocus'

export function MixAnalysisDialog() {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [metrics, setMetrics] = useState<AudioMetrics | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const onOpen = () => {
      setOpen(true)
      void run()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mondo:openMixAnalysis', onOpen)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mondo:openMixAnalysis', onOpen)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  useModalFocus(open)

  if (!open) return null

  async function run() {
    setBusy(true)
    setError('')
    setMetrics(null)
    try {
      const s = useProjectStore.getState()
      let end = 0
      for (const c of s.project.clips) end = Math.max(end, c.startTime + c.duration)
      if (end <= 0) throw new Error('当前工程为空')
      const buffer = await bounceProject(s.project, {
        startSec: 0,
        endSec: end + 1.5,
        sampleRate: 48000,
        channels: 2,
        includeMidi: true,
        reverbEnabled: s.ui.reverbBusEnabled,
        reverbLevel: s.ui.reverbBusLevel,
      })
      setMetrics(analyzeAudioBuffer(buffer))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const rows: Array<[string, string]> = metrics
    ? [
        ['峰值', `${metrics.peakDb.toFixed(2)} dB`],
        ['RMS', `${metrics.rmsDb.toFixed(2)} dB`],
        ['峰均比', `${metrics.crestDb.toFixed(2)} dB`],
        ['立体声相关', metrics.stereoCorrelation.toFixed(3)],
        ['DC 偏移', metrics.dcOffset.toFixed(5)],
        ['削波样本', metrics.clippedSamples.toLocaleString('zh-CN')],
        ['时长', `${metrics.duration.toFixed(2)} s`],
      ]
    : []

  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)}>
      <div className="modal mix-analysis-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="sampler-head">
          <div>
            <h3>分析混音</h3>
            <div className="sampler-sub">离线渲染当前工程，只读指标，不修改工程</div>
          </div>
          <button className="mini-btn" onClick={() => setOpen(false)} title="关闭">×</button>
        </div>
        {busy && <div className="assistant-hint">正在离线渲染并计算…</div>}
        {error && <div className="assistant-error">{error}</div>}
        {metrics && (
          <>
            <div className="mix-analysis-grid">
              {rows.map(([label, value]) => (
                <div className="mix-analysis-item" key={label}>
                  <span>{label}</span>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            <div className="sampler-hint">
              峰值超过 0 dB 或削波样本不为 0 时，先降最可能贡献峰值的轨道或 master。
            </div>
          </>
        )}
        <div className="modal-actions">
          <button onClick={() => void run()} disabled={busy}>重新分析</button>
          <button onClick={() => setOpen(false)}>关闭</button>
        </div>
      </div>
    </div>
  )
}
