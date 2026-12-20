// 演奏台 B4-2 CC/调制自动化：轨道自动化模型（volume/pan）纯函数与播放/离线共享调度。
// 首切片白名单：CC7 -> track volume 乘数（0..1），CC10 -> track pan（0..1 -> -1..1）。
// CC1 调制 / Pitch Bend / Aftertouch 首切片评估后安全忽略/计数，不写入工程。
// 轨道 automation 点使用工程时间线秒；实时 AudioEngine 与离线 Bounce 共用同一映射与线性插值调度。

import type {
  TrackAutomationLane,
  TrackAutomationParameter,
  TrackAutomationPoint,
} from './Clip'

export const TRACK_AUTOMATION_PARAMETERS: TrackAutomationParameter[] = ['volume', 'pan']
export const CC_VOLUME = 7
export const CC_PAN = 10

/** B4-2b 自动化草稿时间量化网格（off = 不量化） */
export type AutomationGrid = 'off' | '1/16' | '1/8' | '1/4'
export const AUTOMATION_GRID_OPTIONS: Array<{ value: AutomationGrid; label: string }> = [
  { value: 'off', label: '关闭' },
  { value: '1/16', label: '1/16' },
  { value: '1/8', label: '1/8' },
  { value: '1/4', label: '1/4' },
]

export interface MappedMidiAutomation {
  parameter: TrackAutomationParameter
  value: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

export function isTrackAutomationParameter(
  value: unknown,
): value is TrackAutomationParameter {
  return value === 'volume' || value === 'pan'
}

/** 指定自动化参数下，CC 0..127 -> 归一化 0..1（volume 线性；pan 中心 CC64=0.5 且整数往返可逆）。 */
export function mapMidiCcValueToAutomation(
  parameter: TrackAutomationParameter,
  ccValue: number,
): number {
  const cc = clamp(Math.round(Number.isFinite(ccValue) ? ccValue : 0), 0, 127)
  if (parameter === 'pan') {
    // 中心 CC64 精确映射 0.5 -> pan 0；两端 0/127 -> 0/1；
    // 左半段用 /128 使 CC0..64 往返整数可逆，右半段用 /126 使 CC64..127 往返可逆
    const value = cc <= 64 ? cc / 128 : 0.5 + (cc - 64) / 126
    return clamp(value, 0, 1)
  }
  return cc / 127
}

/** CC -> 归一化自动化值（仅 CC7 / CC10；其他返回 null，由上层安全忽略/计数）。 */
export function mapMidiCcToAutomation(
  controller: number,
  ccValue: number,
): MappedMidiAutomation | null {
  if (!Number.isFinite(controller) || !Number.isFinite(ccValue)) return null
  if (controller === CC_VOLUME) {
    return { parameter: 'volume', value: mapMidiCcValueToAutomation('volume', ccValue) }
  }
  if (controller === CC_PAN) {
    return { parameter: 'pan', value: mapMidiCcValueToAutomation('pan', ccValue) }
  }
  return null
}

/** 归一化自动化值 -> 可显示的 CC 数值（0..127）。 */
export function automationValueToMidiCc(
  parameter: TrackAutomationParameter,
  value: number,
): number {
  const v = clamp(Number.isFinite(value) ? value : 0, 0, 1)
  if (parameter === 'pan') {
    if (v <= 0.5) return clamp(Math.round(v * 128), 0, 127)
    return clamp(Math.round((v - 0.5) * 126 + 64), 0, 127)
  }
  return clamp(Math.round(v * 127), 0, 127)
}

/** 自动化量化网格 -> 秒（按工程 BPM）；off 返回 null；tempo clamp 20..300，非法回退 120。 */
export function automationGridSeconds(
  grid: AutomationGrid,
  tempo: number,
): number | null {
  if (grid === 'off') return null
  const bpm =
    Number.isFinite(tempo) && tempo > 0
      ? Math.max(20, Math.min(300, tempo))
      : 120
  const beat = 60 / bpm
  if (grid === '1/4') return beat
  if (grid === '1/8') return beat / 2
  return beat / 4
}

function normalizeAutomationPointList(
  points: TrackAutomationPoint[] | null | undefined,
): TrackAutomationPoint[] {
  if (!Array.isArray(points)) return []
  const list = points
    .filter(
      (point) =>
        point &&
        typeof point === 'object' &&
        Number.isFinite(point.timeSec) &&
        Number.isFinite(point.value),
    )
    .map((point) => ({
      timeSec: round3(Math.max(0, point.timeSec)),
      value: clamp(point.value, 0, 1),
    }))
    .sort((a, b) => a.timeSec - b.timeSec)
  const deduped: TrackAutomationPoint[] = []
  for (const point of list) {
    const last = deduped[deduped.length - 1]
    if (last && Math.abs(last.timeSec - point.timeSec) < 1e-6) {
      deduped[deduped.length - 1] = point
    } else {
      deduped.push(point)
    }
  }
  return deduped
}

/** 保持输入 lane 顺序（含空 lane），用于草稿点编辑；点列表按时间清洗/去重。 */
function cloneEditableLanes(
  lanes: TrackAutomationLane[] | null | undefined,
): TrackAutomationLane[] {
  if (!Array.isArray(lanes)) return []
  const order: TrackAutomationParameter[] = []
  const byParam = new Map<TrackAutomationParameter, TrackAutomationPoint[]>()
  for (const lane of lanes) {
    if (!lane || !isTrackAutomationParameter(lane.parameter)) continue
    if (!Array.isArray(lane.points)) continue
    if (!byParam.has(lane.parameter)) {
      byParam.set(lane.parameter, [])
      order.push(lane.parameter)
    }
    byParam.get(lane.parameter)!.push(...lane.points)
  }
  return order.map((parameter) => ({
    parameter,
    points: normalizeAutomationPointList(byParam.get(parameter)),
  }))
}

/** B4-2b 草稿编辑：向指定 lane 添加点（无 lane 则创建；同时间保留新点）。 */
export function addAutomationPoint(
  lanes: TrackAutomationLane[] | null | undefined,
  parameter: TrackAutomationParameter,
  point: TrackAutomationPoint,
): TrackAutomationLane[] {
  const next = cloneEditableLanes(lanes)
  if (!Number.isFinite(point?.timeSec) || !Number.isFinite(point?.value)) return next
  let lane = next.find((item) => item.parameter === parameter)
  if (!lane) {
    lane = { parameter, points: [] }
    next.push(lane)
  }
  lane.points = normalizeAutomationPointList([
    ...lane.points,
    {
      timeSec: round3(Math.max(0, point.timeSec)),
      value: clamp(point.value, 0, 1),
    },
  ])
  return next
}

/** B4-2b 草稿编辑：更新指定 lane 第 index 个点（时间/值），保持清洗/排序/去重。 */
export function updateAutomationPoint(
  lanes: TrackAutomationLane[] | null | undefined,
  parameter: TrackAutomationParameter,
  index: number,
  patch: Partial<TrackAutomationPoint>,
): TrackAutomationLane[] {
  const next = cloneEditableLanes(lanes)
  const lane = next.find((item) => item.parameter === parameter)
  if (!lane || index < 0 || index >= lane.points.length) return next
  const current = lane.points[index]!
  const timeSec =
    patch.timeSec !== undefined && Number.isFinite(patch.timeSec)
      ? round3(Math.max(0, patch.timeSec))
      : current.timeSec
  const value =
    patch.value !== undefined && Number.isFinite(patch.value)
      ? clamp(patch.value, 0, 1)
      : current.value
  lane.points = normalizeAutomationPointList(
    lane.points.map((point, pointIndex) =>
      pointIndex === index ? { timeSec, value } : point,
    ),
  )
  return next
}

/** B4-2b 草稿编辑：删除指定 lane 第 index 个点（lane 保留，可为空）。 */
export function deleteAutomationPoint(
  lanes: TrackAutomationLane[] | null | undefined,
  parameter: TrackAutomationParameter,
  index: number,
): TrackAutomationLane[] {
  const next = cloneEditableLanes(lanes)
  const lane = next.find((item) => item.parameter === parameter)
  if (!lane || index < 0 || index >= lane.points.length) return next
  lane.points = lane.points.filter((_, pointIndex) => pointIndex !== index)
  return next
}

/** B4-2b 草稿量化：所有点时间吸附到最近网格倍数，同格合并保留最后值；gridSec 无效返回原规范化副本。 */
export function quantizeAutomationLanes(
  lanes: TrackAutomationLane[] | null | undefined,
  gridSec: number | null | undefined,
): TrackAutomationLane[] {
  if (!Number.isFinite(gridSec) || (gridSec as number) <= 0) {
    return normalizeTrackAutomation(lanes)
  }
  const step = gridSec as number
  const quantized = cloneEditableLanes(lanes)
    .map((lane) => ({
      parameter: lane.parameter,
      points: normalizeAutomationPointList(
        lane.points.map((point) => ({
          timeSec: round3(Math.max(0, Math.round(point.timeSec / step) * step)),
          value: point.value,
        })),
      ),
    }))
    .filter((lane) => lane.points.length > 0)
  return normalizeTrackAutomation(quantized)
}

/** B4-2b 草稿平滑：对每 lane 内部点做邻点均值混合（首末点时间/值不变）；strength 0..1、passes 1..8。 */
export function smoothAutomationLanes(
  lanes: TrackAutomationLane[] | null | undefined,
  strength: number,
  passes = 1,
): TrackAutomationLane[] {
  const amount = clamp(Number.isFinite(strength) ? strength : 0.5, 0, 1)
  const passCount = Math.max(
    1,
    Math.min(8, Math.round(Number.isFinite(passes) ? passes : 1)),
  )
  const source = normalizeTrackAutomation(lanes)
  if (amount <= 0) return source
  return source.map((lane) => {
    if (lane.points.length < 3) return { ...lane, points: lane.points.map((p) => ({ ...p })) }
    const points = lane.points.map((p) => ({ ...p }))
    for (let pass = 0; pass < passCount; pass += 1) {
      const values = points.map((p) => p.value)
      for (let i = 1; i < points.length - 1; i += 1) {
        const neighborAvg = (values[i - 1]! + values[i + 1]!) / 2
        points[i]!.value = clamp(
          values[i]! * (1 - amount) + neighborAvg * amount,
          0,
          1,
        )
      }
    }
    return { parameter: lane.parameter, points }
  })
}

/** 清洗/排序自动化轨道：丢弃无效参数/点、clamp、同时间保留最后值、按 volume→pan 排序。 */
export function normalizeTrackAutomation(
  lanes: TrackAutomationLane[] | null | undefined,
): TrackAutomationLane[] {
  if (!Array.isArray(lanes)) return []
  const byParam = new Map<TrackAutomationParameter, TrackAutomationPoint[]>()
  for (const lane of lanes) {
    if (!lane || !isTrackAutomationParameter(lane.parameter)) continue
    if (!Array.isArray(lane.points)) continue
    let list = byParam.get(lane.parameter)
    if (!list) {
      list = []
      byParam.set(lane.parameter, list)
    }
    for (const point of lane.points) {
      if (!point || typeof point !== 'object') continue
      if (!Number.isFinite(point.timeSec) || !Number.isFinite(point.value)) continue
      list.push({
        timeSec: round3(Math.max(0, point.timeSec)),
        value: clamp(point.value, 0, 1),
      })
    }
  }
  const output: TrackAutomationLane[] = []
  for (const parameter of TRACK_AUTOMATION_PARAMETERS) {
    const raw = byParam.get(parameter)
    if (!raw || raw.length === 0) continue
    raw.sort((a, b) => a.timeSec - b.timeSec)
    const deduped: TrackAutomationPoint[] = []
    for (const point of raw) {
      const last = deduped[deduped.length - 1]
      if (last && Math.abs(last.timeSec - point.timeSec) < 1e-6) {
        deduped[deduped.length - 1] = point
      } else {
        deduped.push(point)
      }
    }
    if (deduped.length > 0) output.push({ parameter, points: deduped })
  }
  return output
}

/** 求某轨道自动化参数在指定工程时间点的归一化值（线性插值；区间外取首/末值；无 lane 返回 null）。 */
export function automationLaneValueAt(
  lane: TrackAutomationLane | null | undefined,
  timeSec: number,
): number | null {
  if (!lane || !Array.isArray(lane.points) || lane.points.length === 0) return null
  const points = lane.points
  if (!Number.isFinite(timeSec)) timeSec = 0
  if (timeSec <= points[0]!.timeSec) return clamp(points[0]!.value, 0, 1)
  const last = points[points.length - 1]!
  if (timeSec >= last.timeSec) return clamp(last.value, 0, 1)
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!
    const b = points[i]!
    if (timeSec <= b.timeSec) {
      const span = b.timeSec - a.timeSec
      if (!(span > 1e-9)) return clamp(b.value, 0, 1)
      const t = clamp((timeSec - a.timeSec) / span, 0, 1)
      return clamp(a.value + (b.value - a.value) * t, 0, 1)
    }
  }
  return clamp(last.value, 0, 1)
}

/** 返回某工程时间点的最终轨道 gain/pan（自动化乘数/覆盖；无 lane 保持静态值）。 */
export function evaluateTrackAutomationAt(
  lanes: TrackAutomationLane[] | null | undefined,
  timeSec: number,
  baseGain: number,
  basePan: number,
): { gain: number; pan: number } {
  const normalized = normalizeTrackAutomation(lanes)
  const volumeLane = normalized.find((lane) => lane.parameter === 'volume')
  const panLane = normalized.find((lane) => lane.parameter === 'pan')
  const volumeValue = volumeLane ? automationLaneValueAt(volumeLane, timeSec) : null
  const panValue = panLane ? automationLaneValueAt(panLane, timeSec) : null
  const safeBaseGain = Number.isFinite(baseGain) ? baseGain : 1
  const safeBasePan = Number.isFinite(basePan) ? clamp(basePan, -1, 1) : 0
  const gain = volumeValue === null ? safeBaseGain : safeBaseGain * clamp(volumeValue, 0, 1)
  const pan = panValue === null ? safeBasePan : clamp(panValue * 2 - 1, -1, 1)
  return { gain, pan }
}

/**
 * 把轨道自动化按窗口调度到 AudioParam（实时 AudioEngine 与离线 Bounce 共用）：
 * 在 ctxStart 设定窗口起点值，窗口内所有点线性 ramp，窗口末 set/ramp 到末端值。
 * 返回是否调度了至少一个 lane。
 */
export interface AutomationParamTarget {
  setValueAtTime(value: number, time: number): unknown
  linearRampToValueAtTime(value: number, time: number): unknown
}

export function scheduleTrackAutomationOnParams(
  gainParam: AutomationParamTarget,
  panParam: AutomationParamTarget,
  lanes: TrackAutomationLane[] | null | undefined,
  baseGain: number,
  basePan: number,
  from: number,
  to: number,
  ctxStart: number,
): boolean {
  if (!(to > from)) return false
  const normalized = normalizeTrackAutomation(lanes)
  if (normalized.length === 0) return false
  const safeBaseGain = Number.isFinite(baseGain) ? baseGain : 1
  const safeBasePan = Number.isFinite(basePan) ? clamp(basePan, -1, 1) : 0
  let scheduled = false
  const scheduleLane = (
    lane: TrackAutomationLane,
    map: (normalizedValue: number) => number,
  ) => {
    const startValue = automationLaneValueAt(lane, from)
    const endValue = automationLaneValueAt(lane, to)
    if (startValue === null || endValue === null) return
    const target = lane.parameter === 'volume' ? gainParam : panParam
    target.setValueAtTime(map(startValue), ctxStart)
    for (const point of lane.points) {
      if (point.timeSec <= from + 1e-6 || point.timeSec >= to - 1e-6) continue
      target.linearRampToValueAtTime(
        map(point.value),
        ctxStart + (point.timeSec - from),
      )
    }
    target.linearRampToValueAtTime(map(endValue), ctxStart + (to - from))
    scheduled = true
  }
  const volumeLane = normalized.find((lane) => lane.parameter === 'volume')
  if (volumeLane) {
    scheduleLane(volumeLane, (v) => safeBaseGain * clamp(v, 0, 1))
  }
  const panLane = normalized.find((lane) => lane.parameter === 'pan')
  if (panLane) {
    scheduleLane(panLane, (v) => clamp(v * 2 - 1, -1, 1))
  }
  // safeBasePan 目前仅用于无 automation 时的静态值；保留在签名中便于调用方与 evaluate 对齐
  void safeBasePan
  return scheduled
}
