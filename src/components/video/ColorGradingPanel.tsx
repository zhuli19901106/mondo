import { useMemo, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { notifyError, notifySuccess } from '../../state/notificationStore'
import {
  createDefaultColorGrading,
  evaluateCurve,
  normalizeColorGrading,
  parseCubeLut,
  withCurvePoint,
  type ColorCurveChannel,
  type ColorGrading,
  type ColorWheelValue,
} from '../../video/colorGrading'
import { setVisualClipColorGrading } from '../../video/timelineOps'
import type { VisualClip } from '../../video/model'

const WHEEL_KEYS: Array<{ key: 'shadows' | 'midtones' | 'highlights'; label: string }> = [
  { key: 'shadows', label: '阴影' },
  { key: 'midtones', label: '中间调' },
  { key: 'highlights', label: '高光' },
]

const CURVE_CHANNELS: Array<{ key: ColorCurveChannel; label: string }> = [
  { key: 'master', label: '亮度主曲线' },
  { key: 'red', label: 'R 曲线' },
  { key: 'green', label: 'G 曲线' },
  { key: 'blue', label: 'B 曲线' },
]

function curvePolyline(points: ColorGrading['curves']['master']): string {
  const samples: string[] = []
  for (let i = 0; i <= 24; i += 1) {
    const x = i / 24
    const y = evaluateCurve(points, x)
    samples.push(`${(x * 100).toFixed(1)},${(100 - y * 100).toFixed(1)}`)
  }
  return samples.join(' ')
}

export function ColorGradingPanel(props: {
  clip: VisualClip
  locked: boolean
  onReport?: (message: string | null) => void
}) {
  const { clip, locked } = props
  const luts = useProjectStore((s) => s.project.colorLuts ?? [])
  const [curveChannel, setCurveChannel] = useState<ColorCurveChannel>('master')
  const [message, setMessage] = useState<string | null>(null)
  const grading = useMemo(
    () => normalizeColorGrading(clip.colorGrading ?? createDefaultColorGrading()),
    [clip.colorGrading],
  )

  const apply = (next: ColorGrading) => {
    const result = useProjectStore
      .getState()
      .runVisualTimelineOp((timeline) => setVisualClipColorGrading(timeline, clip.id, next))
    if (result.changed) {
      setMessage(null)
      props.onReport?.(result.warning ?? null)
    } else if (result.warning && result.warning !== '调色参数未变化') {
      setMessage(result.warning)
    }
  }

  const updateWheel = (key: 'shadows' | 'midtones' | 'highlights', axis: keyof ColorWheelValue, value: number) => {
    apply(
      normalizeColorGrading({
        ...grading,
        wheels: {
          ...grading.wheels,
          [key]: { ...grading.wheels[key], [axis]: value },
        },
      }),
    )
  }

  const updateHsl = (axis: 'hue' | 'saturation' | 'lightness', value: number) => {
    apply(
      normalizeColorGrading({
        ...grading,
        hsl: { ...grading.hsl, [axis]: value },
      }),
    )
  }

  const importLut = async () => {
    if (locked) return
    try {
      const picked = await window.mondo.openLutDialog()
      if (!picked) return
      const parsed = parseCubeLut(picked.content, picked.fileName)
      if (!parsed.ok || !parsed.lut) {
        const error = parsed.error ?? '解析 LUT 失败'
        setMessage(error)
        notifyError('导入 LUT 失败', error)
        return
      }
      const saved = useProjectStore.getState().registerColorLut(parsed.lut)
      if (!saved) {
        const error = 'LUT 数据无效或超出限制'
        setMessage(error)
        notifyError('导入 LUT 失败', error)
        return
      }
      apply(normalizeColorGrading({ ...grading, lutId: saved.id, lutStrength: grading.lutStrength }))
      setMessage(`已导入 LUT：${saved.name}（Size ${saved.size}）`)
      notifySuccess('已导入 3D LUT', `${saved.name} · Size ${saved.size}`)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      setMessage(error)
      notifyError('导入 LUT 失败', error)
    }
  }

  const selectedCurve = grading.curves[curveChannel]
  const gradedPoints = [1, 2, 3].map((index) => selectedCurve[index] ?? { x: index / 4, y: index / 4 })

  return (
    <fieldset className="video-inspector-section" disabled={locked} data-color-grading-panel>
      <legend>完整调色（曲线 / 三向色轮 / HSL / LUT）</legend>
      {message ? (
        <div className="pref-hint" data-grading-message role="status">
          {message}
        </div>
      ) : null}

      <div className="grading-subhead">RGB / 亮度曲线</div>
      <label className="video-inspector-field wide">
        <span>曲线通道</span>
        <select
          data-grading-curve-channel
          value={curveChannel}
          onChange={(event) => setCurveChannel(event.target.value as ColorCurveChannel)}
        >
          {CURVE_CHANNELS.map((item) => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <svg className="grading-curve-svg" viewBox="0 0 100 100" data-grading-curve-svg>
        <line x1="0" y1="100" x2="100" y2="0" stroke="#555" strokeWidth="0.7" strokeDasharray="2 2" />
        <polyline
          points={curvePolyline(selectedCurve)}
          fill="none"
          stroke={curveChannel === 'red' ? '#ff6b6b' : curveChannel === 'green' ? '#6bd47a' : curveChannel === 'blue' ? '#6ba8ff' : '#e4e4e4'}
          strokeWidth="1.6"
        />
      </svg>
      <div className="video-inspector-grid">
        {gradedPoints.map((point, idx) => (
          <label className="video-inspector-field" key={idx}>
            <span>{`点 ${idx + 1}（x=${point.x.toFixed(2)}）`}</span>
            <input
              type="range"
              data-grading-curve-point={idx + 1}
              min={0}
              max={1}
              step={0.01}
              value={point.y}
              onChange={(event) =>
                apply(
                  withCurvePoint(
                    grading,
                    curveChannel,
                    selectedCurve.findIndex((item) => item.x >= point.x - 0.001),
                    Number(event.target.value),
                  ),
                )
              }
            />
          </label>
        ))}
      </div>

      <div className="grading-subhead">三向色轮（X 暖冷 / Y 绿-洋红 / 亮度）</div>
      {WHEEL_KEYS.map((wheel) => (
        <div className="grading-wheel-row" key={wheel.key} data-grading-wheel-group={wheel.key}>
          <strong>{wheel.label}</strong>
          {(['x', 'y', 'luminance'] as const).map((axis) => (
            <label key={axis} className="grading-slider">
              <span>{axis === 'luminance' ? '亮度' : axis.toUpperCase()}</span>
              <input
                type="range"
                data-grading-wheel={wheel.key}
                data-axis={axis}
                min={-1}
                max={1}
                step={0.01}
                value={grading.wheels[wheel.key][axis]}
                onChange={(event) =>
                  updateWheel(wheel.key, axis, Number(event.target.value))
                }
              />
              <small>{grading.wheels[wheel.key][axis].toFixed(2)}</small>
            </label>
          ))}
        </div>
      ))}

      <div className="grading-subhead">HSL</div>
      <div className="video-inspector-grid">
        <label className="video-inspector-field">
          <span>色相 {grading.hsl.hue.toFixed(0)}°</span>
          <input
            type="range"
            data-grading-hsl="hue"
            min={-180}
            max={180}
            step={1}
            value={grading.hsl.hue}
            onChange={(event) => updateHsl('hue', Number(event.target.value))}
          />
        </label>
        <label className="video-inspector-field">
          <span>饱和度 {Math.round(grading.hsl.saturation * 100)}%</span>
          <input
            type="range"
            data-grading-hsl="saturation"
            min={-1}
            max={1}
            step={0.01}
            value={grading.hsl.saturation}
            onChange={(event) => updateHsl('saturation', Number(event.target.value))}
          />
        </label>
        <label className="video-inspector-field">
          <span>明度 {Math.round(grading.hsl.lightness * 100)}%</span>
          <input
            type="range"
            data-grading-hsl="lightness"
            min={-1}
            max={1}
            step={0.01}
            value={grading.hsl.lightness}
            onChange={(event) => updateHsl('lightness', Number(event.target.value))}
          />
        </label>
      </div>

      <div className="grading-subhead">3D LUT（.cube）</div>
      <div className="video-inspector-grid">
        <label className="video-inspector-field">
          <span>当前片段 LUT</span>
          <select
            data-grading-lut
            value={grading.lutId ?? ''}
            onChange={(event) => {
              const id = event.target.value
              apply(
                normalizeColorGrading({
                  ...grading,
                  ...(id ? { lutId: id } : { lutId: undefined }),
                }),
              )
            }}
          >
            <option value="">无 LUT</option>
            {luts.map((lut) => (
              <option key={lut.id} value={lut.id}>
                {lut.name}（{lut.size}³）
              </option>
            ))}
          </select>
        </label>
        <label className="video-inspector-field">
          <span>LUT 强度 {Math.round(grading.lutStrength * 100)}%</span>
          <input
            type="range"
            data-grading-lut-strength
            min={0}
            max={1}
            step={0.01}
            value={grading.lutStrength}
            onChange={(event) =>
              apply(
                normalizeColorGrading({
                  ...grading,
                  lutStrength: Number(event.target.value),
                }),
              )
            }
          />
        </label>
      </div>
      <div className="video-inspector-buttons">
        <button
          type="button"
          data-grading-import-lut
          title="从本地导入 .cube 3D LUT（解析后保存到工程，可撤销）"
          onClick={() => void importLut()}
        >
          导入 .cube LUT…
        </button>
        <button
          type="button"
          data-grading-reset
          title="重置当前片段完整调色参数（曲线/色轮/HSL/LUT）"
          onClick={() => apply(createDefaultColorGrading())}
        >
          重置调色
        </button>
      </div>
    </fieldset>
  )
}
