// R2-D/G：调色示波器纯函数（亮度直方图、列亮度波形、RGB Parade、矢量示波器点；不依赖 GPU/网络）
export interface ScopeMetrics {
  width: number
  height: number
  histogram: number[]
  waveform: Array<{ min: number; max: number; avg: number }>
  /** RGB Parade：按列平均的 R/G/B 通道值（0..1） */
  rgbParade: { red: number[]; green: number[]; blue: number[] }
  /** 矢量示波器（Cb/Cr 近似）占用格点：x/y 0..1，weight 0..1 */
  vectorscope: Array<{ x: number; y: number; weight: number }>
  averageLuma: number
}

export function computeScopeFromRgba(
  data: Uint8ClampedArray | number[],
  width: number,
  height: number,
  buckets = 64,
): ScopeMetrics {
  const safeBuckets = Math.max(8, Math.min(128, Math.round(buckets)))
  const histogram = new Array<number>(safeBuckets).fill(0)
  const columns = Math.max(8, Math.min(128, Math.round(width)))
  const mins = new Array<number>(columns).fill(1)
  const maxs = new Array<number>(columns).fill(0)
  const sums = new Array<number>(columns).fill(0)
  const counts = new Array<number>(columns).fill(0)
  const redSums = new Array<number>(columns).fill(0)
  const greenSums = new Array<number>(columns).fill(0)
  const blueSums = new Array<number>(columns).fill(0)
  const vectorGrid = 24
  const vectorBins = new Map<number, number>()
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  let lumaSum = 0
  let total = 0
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4
      if (i + 2 >= data.length) continue
      const r = (data[i] ?? 0) / 255
      const g = (data[i + 1] ?? 0) / 255
      const b = (data[i + 2] ?? 0) / 255
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      const bucket = Math.min(safeBuckets - 1, Math.max(0, Math.floor(luma * safeBuckets)))
      histogram[bucket] = (histogram[bucket] ?? 0) + 1
      const col = Math.min(columns - 1, Math.floor((x / w) * columns))
      mins[col] = Math.min(mins[col]!, luma)
      maxs[col] = Math.max(maxs[col]!, luma)
      sums[col] = (sums[col] ?? 0) + luma
      redSums[col] = (redSums[col] ?? 0) + r
      greenSums[col] = (greenSums[col] ?? 0) + g
      blueSums[col] = (blueSums[col] ?? 0) + b
      counts[col] = (counts[col] ?? 0) + 1
      lumaSum += luma
      total += 1
      // 矢量示波器：以亮度为中性轴的色度近似
      const cb = (b - luma) * 0.9 + 0.5
      const cr = (r - luma) * 0.9 + 0.5
      const ix = Math.max(0, Math.min(vectorGrid - 1, Math.floor(cb * vectorGrid)))
      const iy = Math.max(0, Math.min(vectorGrid - 1, Math.floor(cr * vectorGrid)))
      const key = iy * vectorGrid + ix
      vectorBins.set(key, (vectorBins.get(key) ?? 0) + 1)
    }
  }
  const waveform = mins.map((min, index) => {
    const count = counts[index] ?? 0
    if (count === 0) return { min: 0, max: 0, avg: 0 }
    return {
      min: Math.round(min * 1000) / 1000,
      max: Math.round((maxs[index] ?? 0) * 1000) / 1000,
      avg: Math.round(((sums[index] ?? 0) / count) * 1000) / 1000,
    }
  })
  const averageOf = (list: number[]): number[] =>
    list.map((sum, index) => {
      const count = counts[index] ?? 0
      return count > 0 ? Math.round((sum / count) * 1000) / 1000 : 0
    })
  let maxVector = 0
  for (const count of vectorBins.values()) maxVector = Math.max(maxVector, count)
  const vectorscope = Array.from(vectorBins.entries())
    .map(([key, count]) => {
      const ix = key % vectorGrid
      const iy = Math.floor(key / vectorGrid)
      return {
        x: Math.round(((ix + 0.5) / vectorGrid) * 1000) / 1000,
        y: Math.round(((iy + 0.5) / vectorGrid) * 1000) / 1000,
        weight: maxVector > 0 ? Math.round((count / maxVector) * 1000) / 1000 : 0,
      }
    })
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .slice(0, 200)
  return {
    width: w,
    height: h,
    histogram,
    waveform,
    rgbParade: {
      red: averageOf(redSums),
      green: averageOf(greenSums),
      blue: averageOf(blueSums),
    },
    vectorscope,
    averageLuma: total > 0 ? Math.round((lumaSum / total) * 1000) / 1000 : 0,
  }
}

export function scopeHistogramPolyline(histogram: readonly number[], width = 200, height = 70): string {
  const max = Math.max(1, ...histogram)
  return histogram
    .map((count, index) => {
      const x = histogram.length <= 1 ? 0 : (index / (histogram.length - 1)) * width
      const y = height - (count / max) * (height - 2) - 1
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

export function scopeWaveformPolyline(
  waveform: ReadonlyArray<{ min: number; max: number; avg: number }>,
  width = 200,
  height = 70,
): string {
  return waveform
    .map((entry, index) => {
      const x = waveform.length <= 1 ? 0 : (index / (waveform.length - 1)) * width
      const y = height - entry.avg * (height - 2) - 1
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}

export function scopeChannelPolyline(
  values: readonly number[],
  width = 200,
  height = 70,
): string {
  if (values.length === 0) return ''
  if (values.length === 1) {
    const y = height - values[0]! * (height - 2) - 1
    return `0.0,${y.toFixed(1)} ${width.toFixed(1)},${y.toFixed(1)}`
  }
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width
      const y = height - value * (height - 2) - 1
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')
}
