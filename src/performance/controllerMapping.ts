// 演奏台 B4-3 外接控制器映射（首切片纯 TS）：
// 把任意 MIDI CC（可按通道过滤）映射到 B4-2 自动化白名单参数（volume / pan）。
// 默认 CC7 -> volume、CC10 -> pan（与 B4-2 完全兼容）；配置仅会话内存，不写工程/不隐藏持久化。

import {
  mapMidiCcValueToAutomation,
  TRACK_AUTOMATION_PARAMETERS,
} from '../audio/automation'
import type { TrackAutomationParameter } from '../audio/Clip'

export type ControllerMappingChannel = 'all' | number

export interface ControllerMapping {
  /** 稳定标识（当前 UI 使用 'volume' / 'pan'） */
  id: string
  /** MIDI CC 控制器号 0..127 */
  controller: number
  /** 'all' 或 0..15（0 = MIDI 通道 1） */
  channel: ControllerMappingChannel
  /** 白名单自动化参数 */
  parameter: TrackAutomationParameter
  enabled: boolean
}

export interface ResolvedControllerMapping {
  mapping: ControllerMapping
  parameter: TrackAutomationParameter
  /** 归一化自动化值 0..1 */
  value: number
}

export const DEFAULT_CONTROLLER_MAPPINGS: ControllerMapping[] = [
  { id: 'volume', controller: 7, channel: 'all', parameter: 'volume', enabled: true },
  { id: 'pan', controller: 10, channel: 'all', parameter: 'pan', enabled: true },
]

export const COMMON_CC_LABELS: Record<number, string> = {
  1: '调制轮',
  7: '音量',
  10: '声像',
  11: '表情',
  64: '延音',
  74: '音色/亮度',
}

export function defaultControllerMappings(): ControllerMapping[] {
  return DEFAULT_CONTROLLER_MAPPINGS.map((mapping) => ({ ...mapping }))
}

export function isControllerMappingParameter(
  value: unknown,
): value is TrackAutomationParameter {
  return (
    typeof value === 'string' &&
    (TRACK_AUTOMATION_PARAMETERS as string[]).includes(value)
  )
}

function normalizeChannel(value: unknown): ControllerMappingChannel {
  if (value === 'all') return 'all'
  if (typeof value === 'number' && Number.isFinite(value)) {
    const rounded = Math.round(value)
    if (rounded >= 0 && rounded <= 15) return rounded
  }
  return 'all'
}

/** 清洗映射列表：丢弃非法项、clamp CC 0..127、按 id 去重保留最后一项、保持输入顺序。 */
export function normalizeControllerMappings(
  raw: ControllerMapping[] | null | undefined,
): ControllerMapping[] {
  if (!Array.isArray(raw)) return []
  const out: ControllerMapping[] = []
  const indexById = new Map<string, number>()
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return
    if (!isControllerMappingParameter(item.parameter)) return
    if (!Number.isFinite(item.controller)) return
    const id =
      typeof item.id === 'string' && item.id.trim().length > 0
        ? item.id.trim()
        : `${item.parameter}-${index}`
    const normalized: ControllerMapping = {
      id,
      controller: Math.max(0, Math.min(127, Math.round(item.controller))),
      channel: normalizeChannel(item.channel),
      parameter: item.parameter,
      enabled: item.enabled !== false,
    }
    const existing = indexById.get(id)
    if (existing !== undefined) {
      out[existing] = normalized
    } else {
      indexById.set(id, out.length)
      out.push(normalized)
    }
  })
  return out
}

function channelMatches(mappingChannel: ControllerMappingChannel, channel?: number): boolean {
  if (mappingChannel === 'all') return true
  if (typeof channel !== 'number' || !Number.isFinite(channel)) return false
  return Math.round(channel) === mappingChannel
}

/** 解析一条 CC 事件：精确通道映射优先于 'all'，同级按列表顺序首个启用项生效。 */
export function resolveControllerMapping(
  mappings: ControllerMapping[] | null | undefined,
  controller: number,
  channel?: number,
): ControllerMapping | null {
  if (!Number.isFinite(controller)) return null
  const cc = Math.max(0, Math.min(127, Math.round(controller)))
  const normalized = normalizeControllerMappings(mappings).filter(
    (mapping) => mapping.enabled && mapping.controller === cc,
  )
  if (typeof channel === 'number' && Number.isFinite(channel)) {
    const rounded = Math.round(channel)
    const exact = normalized.find((mapping) => mapping.channel === rounded)
    if (exact) return exact
  }
  return normalized.find((mapping) => mapping.channel === 'all') ?? null
}

/** 解析 CC -> 归一化自动化事件载荷；未匹配/未启用返回 null（由调用方安全忽略计数）。 */
export function resolveControllerAutomation(
  mappings: ControllerMapping[] | null | undefined,
  controller: number,
  ccValue: number,
  channel?: number,
): ResolvedControllerMapping | null {
  if (!Number.isFinite(ccValue)) return null
  const mapping = resolveControllerMapping(mappings, controller, channel)
  if (!mapping) return null
  return {
    mapping,
    parameter: mapping.parameter,
    value: mapMidiCcValueToAutomation(mapping.parameter, ccValue),
  }
}

/** 返回存在重叠源（同 CC 且通道相同/任一为 all）的启用映射 id，用于 UI 冲突提示。 */
export function findControllerMappingConflicts(
  mappings: ControllerMapping[] | null | undefined,
): string[] {
  const normalized = normalizeControllerMappings(mappings).filter((m) => m.enabled)
  const conflicts = new Set<string>()
  for (let i = 0; i < normalized.length; i += 1) {
    for (let j = i + 1; j < normalized.length; j += 1) {
      const a = normalized[i]!
      const b = normalized[j]!
      if (a.controller !== b.controller) continue
      const overlap =
        a.channel === 'all' ||
        b.channel === 'all' ||
        a.channel === b.channel
      if (overlap) {
        conflicts.add(a.id)
        conflicts.add(b.id)
      }
    }
  }
  return Array.from(conflicts)
}
