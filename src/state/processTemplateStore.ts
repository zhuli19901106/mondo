// R0-BS：Process 模板应用级持久化（localStorage；不写入工程 schema）。

import { create } from 'zustand'
import {
  BUILTIN_PROCESS_TEMPLATES,
  normalizeProcessSteps,
  type ProcessChainTemplate,
  type ProcessStep,
} from '../audio/processChain'
import type { EffectParams } from '../audio/effects/registry'

export const PROCESS_TEMPLATES_STORAGE_KEY = 'mondo.processTemplates.v1'
export const PROCESS_TEMPLATES_VERSION = 1
export const PROCESS_TEMPLATE_LIBRARY_KIND = 'mondo.process-templates'
export const INVALID_PROCESS_TEMPLATE_LIBRARY_ERROR =
  '不是有效的处理模板库 JSON 文件（需要 mondo.process-templates v1）'
export const MAX_USER_PROCESS_TEMPLATES = 32
export const MAX_PROCESS_TEMPLATE_NAME_LENGTH = 32
export const MAX_PROCESS_CHAIN_STEPS = 16

export interface ProcessTemplateImportResult {
  ok: boolean
  error?: string
  added: number
  updated: number
  skipped: number
}

interface PersistedProcessTemplates {
  templates: ProcessChainTemplate[]
}

function sanitizeSteps(value: unknown): ProcessStep[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PROCESS_CHAIN_STEPS) {
    return null
  }
  const rawSteps: ProcessStep[] = []
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const record = item as { processId?: unknown; params?: unknown }
    if (typeof record.processId !== 'string') return null
    const params: EffectParams = {}
    if (record.params !== undefined) {
      if (!record.params || typeof record.params !== 'object' || Array.isArray(record.params)) {
        return null
      }
      for (const [key, val] of Object.entries(record.params as Record<string, unknown>)) {
        if (typeof val !== 'number' || !Number.isFinite(val)) return null
        params[key] = val
      }
    }
    rawSteps.push({ processId: record.processId, params })
  }
  try {
    return normalizeProcessSteps(rawSteps)
  } catch {
    return null
  }
}

function sanitizeUserTemplate(value: unknown): ProcessChainTemplate | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as { id?: unknown; name?: unknown; steps?: unknown }
  if (typeof record.id !== 'string' || !record.id.trim().startsWith('u_')) return null
  if (typeof record.name !== 'string') return null
  const name = record.name.trim().slice(0, MAX_PROCESS_TEMPLATE_NAME_LENGTH)
  if (!name) return null
  const steps = sanitizeSteps(record.steps)
  if (!steps) return null
  return {
    id: record.id.trim().slice(0, 80),
    name,
    builtin: false,
    steps,
  }
}

function sanitizeTemplateList(value: unknown): ProcessChainTemplate[] {
  if (!Array.isArray(value)) return []
  const templates: ProcessChainTemplate[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    const tpl = sanitizeUserTemplate(entry)
    if (!tpl || seen.has(tpl.id)) continue
    seen.add(tpl.id)
    templates.push(tpl)
  }
  return templates.slice(-MAX_USER_PROCESS_TEMPLATES)
}

/** 解析持久化 JSON（损坏或版本不符回退空库；逐项校验/去重/上限）。 */
export function parseStoredProcessTemplates(raw: string | null): PersistedProcessTemplates {
  if (!raw) return { templates: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    /* 损坏的 JSON 视为空模板库 */
    return { templates: [] }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { templates: [] }
  }
  const record = parsed as { version?: unknown; templates?: unknown }
  if (record.version !== PROCESS_TEMPLATES_VERSION) return { templates: [] }
  return { templates: sanitizeTemplateList(record.templates) }
}

/** 导出可分享/备份的处理模板库 JSON（仅用户模板；不包含内置模板）。 */
export function serializeProcessTemplateLibrary(
  userTemplates: readonly ProcessChainTemplate[],
): string {
  return JSON.stringify(
    {
      version: PROCESS_TEMPLATES_VERSION,
      kind: PROCESS_TEMPLATE_LIBRARY_KIND,
      templates: userTemplates.map((tpl) => ({
        id: tpl.id,
        name: tpl.name,
        steps: tpl.steps,
      })),
    },
    null,
    2,
  )
}

/** 解析导入的处理模板库 JSON；损坏/kind/version 不符返回 null。 */
export function parseProcessTemplateLibrary(raw: string): ProcessChainTemplate[] | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    /* 损坏 JSON 视为无效模板库文件 */
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const record = parsed as { version?: unknown; kind?: unknown; templates?: unknown }
  if (
    record.version !== PROCESS_TEMPLATES_VERSION ||
    record.kind !== PROCESS_TEMPLATE_LIBRARY_KIND
  ) {
    return null
  }
  return sanitizeTemplateList(record.templates)
}

/** 预览导入文件计数（不落盘、不改当前模板库）。 */
export function previewProcessTemplateLibrary(
  raw: string,
): { ok: true; templateCount: number; stepCount: number } | { ok: false; error: string } {
  const templates = parseProcessTemplateLibrary(raw)
  if (!templates) return { ok: false, error: INVALID_PROCESS_TEMPLATE_LIBRARY_ERROR }
  return {
    ok: true,
    templateCount: templates.length,
    stepCount: templates.reduce((sum, tpl) => sum + tpl.steps.length, 0),
  }
}

function loadState(): PersistedProcessTemplates {
  try {
    if (typeof localStorage === 'undefined') return { templates: [] }
    return parseStoredProcessTemplates(localStorage.getItem(PROCESS_TEMPLATES_STORAGE_KEY))
  } catch (err) {
    console.warn('[mondo] failed to restore process templates', err)
    return { templates: [] }
  }
}

function persistState(templates: ProcessChainTemplate[]): void {
  try {
    if (typeof localStorage === 'undefined') return
    const stored = templates.map((tpl) => ({
      id: tpl.id,
      name: tpl.name,
      steps: tpl.steps,
    }))
    localStorage.setItem(
      PROCESS_TEMPLATES_STORAGE_KEY,
      JSON.stringify({ version: PROCESS_TEMPLATES_VERSION, templates: stored }),
    )
  } catch (err) {
    console.warn('[mondo] failed to persist process templates', err)
  }
}

/** 内置模板在前，其后为用户模板（深拷贝避免 UI 意外修改）。 */
export function listProcessTemplates(
  userTemplates: readonly ProcessChainTemplate[],
): ProcessChainTemplate[] {
  return [...BUILTIN_PROCESS_TEMPLATES, ...userTemplates].map((tpl) => ({
    ...tpl,
    steps: tpl.steps.map((step) => ({ processId: step.processId, params: { ...step.params } })),
  }))
}

export interface ProcessTemplateState {
  userTemplates: ProcessChainTemplate[]
  saveUserTemplate: (name: string, steps: readonly ProcessStep[]) => ProcessChainTemplate | null
  removeUserTemplate: (id: string) => void
  exportLibraryJson: () => string
  importLibrary: (raw: string, mode?: 'merge' | 'replace') => ProcessTemplateImportResult
}

let templateSeq = 0
const initial = loadState()

export const useProcessTemplateStore = create<ProcessTemplateState>((set, get) => ({
  userTemplates: initial.templates,

  saveUserTemplate: (name, steps) => {
    const trimmed = name.trim().slice(0, MAX_PROCESS_TEMPLATE_NAME_LENGTH)
    if (!trimmed) return null
    if (!steps || steps.length === 0 || steps.length > MAX_PROCESS_CHAIN_STEPS) return null
    let normalized: ProcessStep[]
    try {
      normalized = normalizeProcessSteps(steps)
    } catch {
      return null
    }
    const current = get().userTemplates
    const existing = current.find((tpl) => tpl.name === trimmed)
    let next: ProcessChainTemplate[]
    let saved: ProcessChainTemplate
    if (existing) {
      saved = { ...existing, name: trimmed, steps: normalized }
      next = current.map((tpl) => (tpl.id === existing.id ? saved : tpl))
    } else {
      if (current.length >= MAX_USER_PROCESS_TEMPLATES) return null
      let id: string
      do {
        templateSeq += 1
        id = `u_${Date.now().toString(36)}_${templateSeq}`
      } while (current.some((tpl) => tpl.id === id))
      saved = { id, name: trimmed, builtin: false, steps: normalized }
      next = [...current, saved]
    }
    set({ userTemplates: next })
    persistState(next)
    return saved
  },

  removeUserTemplate: (id) => {
    if (!id.startsWith('u_')) return
    const current = get().userTemplates
    const next = current.filter((tpl) => tpl.id !== id)
    if (next.length === current.length) return
    set({ userTemplates: next })
    persistState(next)
  },

  exportLibraryJson: () => serializeProcessTemplateLibrary(get().userTemplates),

  importLibrary: (raw, mode = 'merge') => {
    const parsed = parseProcessTemplateLibrary(raw)
    if (!parsed) {
      return {
        ok: false,
        error: INVALID_PROCESS_TEMPLATE_LIBRARY_ERROR,
        added: 0,
        updated: 0,
        skipped: 0,
      }
    }
    if (mode === 'replace') {
      const templates = parsed.slice(-MAX_USER_PROCESS_TEMPLATES)
      set({ userTemplates: templates })
      persistState(templates)
      return {
        ok: true,
        added: templates.length,
        updated: 0,
        skipped: parsed.length - templates.length,
      }
    }
    let next = [...get().userTemplates]
    let added = 0
    let updated = 0
    let skipped = 0
    for (const incoming of parsed) {
      const byId = next.findIndex((tpl) => tpl.id === incoming.id)
      const byName = next.findIndex((tpl) => tpl.name === incoming.name)
      const index = byId >= 0 ? byId : byName
      if (index >= 0) {
        next = next.map((tpl, i) => (i === index ? { ...incoming, id: tpl.id } : tpl))
        updated += 1
      } else if (next.length < MAX_USER_PROCESS_TEMPLATES) {
        next.push({ ...incoming })
        added += 1
      } else {
        skipped += 1
      }
    }
    set({ userTemplates: next })
    persistState(next)
    return { ok: true, added, updated, skipped }
  },
}))
