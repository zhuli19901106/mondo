// 共享的波形绘制工具。
// 给定 channel data、绘制范围（startSample/endSample）、画布尺寸，
// 算出每个像素的 min/max 峰值并画成柱状图。

export interface DrawWaveformOpts {
  ctx: CanvasRenderingContext2D
  channelData: Float32Array
  startSample: number
  endSample: number
  width: number
  height: number
  color: string
  bg?: string
  midline?: number // 中线 y 位置（默认 height/2）
  amplitude?: number // 0..1（默认 0.9）
}

export function drawMonoWaveform(o: DrawWaveformOpts): void {
  const { ctx, channelData, startSample, endSample, width, height, color, bg, midline, amplitude } = o
  const visible = endSample - startSample
  if (visible <= 0) return
  if (bg) {
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, width, height)
  }
  const mid = midline ?? height / 2
  const amp = (height / 2) * (amplitude ?? 0.9)
  const samplesPerPixel = Math.max(1, Math.floor(visible / width))
  ctx.fillStyle = color
  for (let x = 0; x < width; x++) {
    const s = startSample + x * samplesPerPixel
    const e = Math.min(endSample, s + samplesPerPixel)
    let min = 1
    let max = -1
    for (let i = s; i < e; i++) {
      const v = channelData[i] ?? 0
      if (v < min) min = v
      if (v > max) max = v
    }
    if (min > max) {
      min = 0
      max = 0
    }
    const y1 = mid - max * amp
    const y2 = mid - min * amp
    ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1))
  }
}

// 画 dB 网格（每 6 dB 一档，0 dB 在中线）
export function drawDbGrid(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: { midline?: number; amplitude?: number; color?: string } = {},
): void {
  const mid = options.midline ?? height / 2
  const amp = (height / 2) * (options.amplitude ?? 0.9)
  const color = options.color ?? 'rgba(255, 255, 255, 0.06)'
  ctx.strokeStyle = color
  ctx.fillStyle = 'rgba(255,255,255,0.4)'
  ctx.font = '10px monospace'
  ctx.textBaseline = 'middle'
  const dbValues = [0, -6, -12, -24, -48]
  for (const db of dbValues) {
    const fraction = db === 0 ? 1 : Math.pow(10, db / 20)
    const y = mid - fraction * amp
    if (y < 0 || y > height) continue
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(width, y)
    ctx.stroke()
    ctx.fillText(db === 0 ? '0 dB' : `${db} dB`, 4, y - 8)
  }
  // 中线 0 dB 用稍亮的颜色
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)'
  ctx.beginPath()
  ctx.moveTo(0, mid)
  ctx.lineTo(width, mid)
  ctx.stroke()
}
