// R0 TransactionService：统一的“提案 → 预览 → 接受/拒绝 → 单次提交撤销”基础设施。
// 目标：处理型 / 批量型 / 未来 Agent 型修改不直接拼 store 调用，而是先生成可预览的工程提案；
// 接受后经 projectStore.applyProjectTransaction 单次 commit（可撤销），并记录 Transient Provenance 日志。
// 说明：当前覆盖工程结构/字段（Project）；媒体缓冲新增与文件写入的完整事务随 R1/R5/R7 扩展。

import type { Project } from '../audio/Clip'
import { useProjectStore } from './projectStore'

export type TransactionSource = 'manual' | 'process' | 'agent' | 'system'
export type ProposalStatus = 'staged' | 'accepted' | 'rejected' | 'stale'

export interface TransactionMeta {
  label: string
  source: TransactionSource
  description?: string
  /** 结构化参数摘要（供审计/调试；不写入工程 schema） */
  details?: Record<string, unknown>
}

export interface ProjectDiffSummary {
  changedFields: string[]
  tracksAdded: string[]
  tracksRemoved: string[]
  tracksChanged: string[]
  clipsAdded: string[]
  clipsRemoved: string[]
  clipsChanged: string[]
  chordsChanged: boolean
  seedsChanged: boolean
  groupsChanged: boolean
  totalChanges: number
}

export interface ProjectProposal {
  id: string
  label: string
  source: TransactionSource
  description?: string
  details?: Record<string, unknown>
  createdAt: number
  resolvedAt?: number
  status: ProposalStatus
  /** 提案生成时的工程快照（无 AudioBuffer，可安全用于预览/比较） */
  before: Project
  /** 接受后要写入的工程（保留新对象的音频 buffer 引用；请勿在 UI 直接修改） */
  after: Project
  diff: ProjectDiffSummary
}

export interface TransactionRecord {
  id: string
  label: string
  source: TransactionSource
  description?: string
  details?: Record<string, unknown>
  status: Exclude<ProposalStatus, 'staged'>
  createdAt: number
  resolvedAt: number
  diff: ProjectDiffSummary
}

export const TRANSACTION_EXPORT_SCHEMA = 'mondo.transaction-history'
export const TRANSACTION_EXPORT_VERSION = 1
export const TRANSACTION_LOG_STORAGE_KEY = 'mondo.transactionLog.v1'
const TRANSACTION_LOG_STORAGE_VERSION = 1
const MAX_PERSISTED_TRANSACTIONS = 100

function isValidStoredTransaction(value: unknown): value is TransactionRecord {
  if (!value || typeof value !== 'object') return false
  const entry = value as Record<string, unknown>
  const source = entry.source
  const status = entry.status
  const diff = entry.diff
  return (
    typeof entry.id === 'string' &&
    typeof entry.label === 'string' &&
    (source === 'manual' || source === 'process' || source === 'agent' || source === 'system') &&
    (status === 'accepted' || status === 'rejected' || status === 'stale') &&
    typeof entry.createdAt === 'number' &&
    Number.isFinite(entry.createdAt) &&
    typeof entry.resolvedAt === 'number' &&
    Number.isFinite(entry.resolvedAt) &&
    (entry.description === undefined || typeof entry.description === 'string') &&
    (entry.details === undefined ||
      (typeof entry.details === 'object' && entry.details !== null)) &&
    !!diff &&
    typeof diff === 'object' &&
    Array.isArray((diff as ProjectDiffSummary).changedFields) &&
    typeof (diff as ProjectDiffSummary).totalChanges === 'number'
  )
}

export interface TransactionExportEntry {
  id: string
  label: string
  source: TransactionSource
  status: TransactionRecord['status']
  description: string | null
  details: Record<string, unknown> | null
  createdAt: string
  resolvedAt: string
  diff: ProjectDiffSummary
}

export interface TransactionExport {
  schema: string
  version: number
  exportedAt: string
  entries: TransactionExportEntry[]
}

export type ProposalResult =
  | { ok: true; noop?: boolean }
  | { ok: false; error: 'not_found' | 'already_resolved' | 'stale'; message: string }

export interface AtomicRunResult<T> {
  result: T
  diff: ProjectDiffSummary | null
  committed: boolean
}

const PROJECT_FIELDS = [
  'name',
  'sampleRate',
  'tempo',
  'masterGain',
  'timeSignature',
  'key',
  'metronomeEnabled',
  'metronomeMuted',
  'metronomePattern',
  'metronomeSound',
  'metronomeGain',
] as const

function stripBuffers(project: Project): Project {
  return {
    ...project,
    clips: project.clips.map((clip) =>
      clip.kind === 'audio' && clip.buffer ? { ...clip, buffer: undefined } : clip,
    ),
  }
}

function cloneDraft(project: Project): Project {
  return structuredClone(stripBuffers(project))
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** 计算 before/after 的可读结构差异摘要（用于预览与审计）。 */
export function summarizeProjectDiff(before: Project, after: Project): ProjectDiffSummary {
  const a = stripBuffers(before)
  const b = stripBuffers(after)
  const changedFields = PROJECT_FIELDS.filter(
    (field) => !sameJson(a[field], b[field]),
  )
  const beforeTracks = new Map(a.tracks.map((track) => [track.id, track]))
  const afterTracks = new Map(b.tracks.map((track) => [track.id, track]))
  const tracksAdded = [...afterTracks.keys()].filter((id) => !beforeTracks.has(id))
  const tracksRemoved = [...beforeTracks.keys()].filter((id) => !afterTracks.has(id))
  const tracksChanged = [...afterTracks.keys()].filter((id) => {
    const prev = beforeTracks.get(id)
    const next = afterTracks.get(id)
    return !!prev && !!next && !sameJson(prev, next)
  })
  const beforeClips = new Map(a.clips.map((clip) => [clip.id, clip]))
  const afterClips = new Map(b.clips.map((clip) => [clip.id, clip]))
  const clipsAdded = [...afterClips.keys()].filter((id) => !beforeClips.has(id))
  const clipsRemoved = [...beforeClips.keys()].filter((id) => !afterClips.has(id))
  const clipsChanged = [...afterClips.keys()].filter((id) => {
    const prev = beforeClips.get(id)
    const next = afterClips.get(id)
    return !!prev && !!next && !sameJson(prev, next)
  })
  const chordsChanged = !sameJson(a.chords ?? [], b.chords ?? [])
  const seedsChanged = !sameJson(a.seeds ?? [], b.seeds ?? [])
  const groupsChanged = !sameJson(a.groups ?? [], b.groups ?? [])
  const totalChanges =
    changedFields.length +
    tracksAdded.length +
    tracksRemoved.length +
    tracksChanged.length +
    clipsAdded.length +
    clipsRemoved.length +
    clipsChanged.length +
    (chordsChanged ? 1 : 0) +
    (seedsChanged ? 1 : 0) +
    (groupsChanged ? 1 : 0)
  return {
    changedFields: [...changedFields],
    tracksAdded,
    tracksRemoved,
    tracksChanged,
    clipsAdded,
    clipsRemoved,
    clipsChanged,
    chordsChanged,
    seedsChanged,
    groupsChanged,
    totalChanges,
  }
}

export class TransactionService {
  private proposals = new Map<string, ProjectProposal>()
  private baseRefs = new Map<string, Project>()
  private log: TransactionRecord[] = []
  private listeners = new Set<() => void>()
  private seq = 0

  constructor() {
    // R0-P：从应用级 localStorage 恢复最近事务日志；损坏/不可用存储不得影响启动。
    try {
      if (typeof localStorage === 'undefined') return
      const raw = localStorage.getItem(TRANSACTION_LOG_STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw) as { version?: unknown; entries?: unknown }
      if (
        !parsed ||
        parsed.version !== TRANSACTION_LOG_STORAGE_VERSION ||
        !Array.isArray(parsed.entries)
      ) {
        return
      }
      this.log = parsed.entries
        .filter(isValidStoredTransaction)
        .slice(-MAX_PERSISTED_TRANSACTIONS)
        .map((entry) => structuredClone(entry))
    } catch (err) {
      console.warn('[mondo] failed to restore transaction log', err)
    }
  }

  private persistLog(): void {
    try {
      if (typeof localStorage === 'undefined') return
      localStorage.setItem(
        TRANSACTION_LOG_STORAGE_KEY,
        JSON.stringify({
          version: TRANSACTION_LOG_STORAGE_VERSION,
          entries: this.log.slice(-MAX_PERSISTED_TRANSACTIONS),
        }),
      )
    } catch (err) {
      console.warn('[mondo] failed to persist transaction log', err)
    }
  }

  /**
   * 生成工程修改提案：只操作克隆草稿，不立即改动当前工程。
   * mutator 接收可修改的深拷贝草稿，必须返回新的工程对象。
   */
  proposeProject(
    meta: TransactionMeta,
    mutate: (draft: Project) => Project,
  ): ProjectProposal {
    const store = useProjectStore.getState()
    const baseProject = store.project
    const before = cloneDraft(baseProject)
    const draft = cloneDraft(baseProject)
    const mutated = mutate(draft)
    if (!mutated || typeof mutated !== 'object') {
      throw new Error('TransactionService.proposeProject: mutate 必须返回工程对象')
    }
    const after = mutated
    const id = `tx_${Date.now().toString(36)}_${(++this.seq).toString(36)}`
    const proposal: ProjectProposal = {
      id,
      label: meta.label.trim() || '未命名操作',
      source: meta.source,
      description: meta.description,
      details: meta.details,
      createdAt: Date.now(),
      status: 'staged',
      before,
      after,
      diff: summarizeProjectDiff(before, after),
    }
    this.proposals.set(id, proposal)
    this.baseRefs.set(id, baseProject)
    return proposal
  }

  getProposal(id: string): ProjectProposal | undefined {
    return this.proposals.get(id)
  }

  listStaged(): ProjectProposal[] {
    return [...this.proposals.values()].filter((proposal) => proposal.status === 'staged')
  }

  getLog(): readonly TransactionRecord[] {
    return this.log
  }

  /** R0-M：生成可导出的 Provenance JSON 快照（时间 ISO 化，缺省描述/参数显式为 null）。 */
  exportLog(now = Date.now()): TransactionExport {
    return {
      schema: TRANSACTION_EXPORT_SCHEMA,
      version: TRANSACTION_EXPORT_VERSION,
      exportedAt: new Date(now).toISOString(),
      entries: this.log.map((entry) => ({
        id: entry.id,
        label: entry.label,
        source: entry.source,
        status: entry.status,
        description: entry.description ?? null,
        details: entry.details ?? null,
        createdAt: new Date(entry.createdAt).toISOString(),
        resolvedAt: new Date(entry.resolvedAt).toISOString(),
        diff: structuredClone(entry.diff),
      })),
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        /* ignore */
      }
    }
  }

  private resolveRecord(proposal: ProjectProposal, status: TransactionRecord['status']): void {
    proposal.status = status
    proposal.resolvedAt = Date.now()
    this.log.push({
      id: proposal.id,
      label: proposal.label,
      source: proposal.source,
      description: proposal.description,
      details: proposal.details,
      status,
      createdAt: proposal.createdAt,
      resolvedAt: proposal.resolvedAt,
      diff: proposal.diff,
    })
    this.persistLog()
    this.notify()
  }

  /** 接受提案：校验基线未过期 → 单次提交到 store（可撤销）→ 记录来源日志。 */
  acceptProject(id: string): ProposalResult {
    const proposal = this.proposals.get(id)
    if (!proposal) return { ok: false, error: 'not_found', message: '提案不存在' }
    if (proposal.status !== 'staged') {
      return {
        ok: false,
        error: 'already_resolved',
        message: `提案已处理（${proposal.status}）`,
      }
    }
    const store = useProjectStore.getState()
    if (store.project !== this.baseRefs.get(id)) {
      this.resolveRecord(proposal, 'stale')
      return {
        ok: false,
        error: 'stale',
        message: '工程已在提案生成后发生变化，请重新生成提案',
      }
    }
    if (proposal.diff.totalChanges === 0) {
      this.resolveRecord(proposal, 'accepted')
      return { ok: true, noop: true }
    }
    store.applyProjectTransaction(proposal.after, proposal.label)
    this.resolveRecord(proposal, 'accepted')
    return { ok: true }
  }

  /**
   * R0-E：把一段直接调用 store 动作的异步/同步流程包成单个事务：
   * 期间多次 store 写入折叠为一次撤销步骤；抛错或 shouldCommit(result)===false 时
   * 由 store 回滚，不写历史；有工程变化时记录 accepted 的 Provenance 日志。
   */
  async runAtomic<T>(
    meta: TransactionMeta,
    run: () => T | Promise<T>,
    shouldCommit?: (result: T) => boolean,
  ): Promise<AtomicRunResult<T>> {
    const label = meta.label.trim() || '未命名操作'
    const before = cloneDraft(useProjectStore.getState().project)
    const createdAt = Date.now()
    const result = await useProjectStore
      .getState()
      .runProjectTransaction(label, run, shouldCommit)
    if (shouldCommit && !shouldCommit(result)) {
      return { result, diff: null, committed: false }
    }
    const after = cloneDraft(useProjectStore.getState().project)
    const diff = summarizeProjectDiff(before, after)
    if (diff.totalChanges === 0) {
      return { result, diff, committed: false }
    }
    const now = Date.now()
    this.log.push({
      id: `tx_${now.toString(36)}_${(++this.seq).toString(36)}`,
      label,
      source: meta.source,
      description: meta.description,
      details: meta.details,
      status: 'accepted',
      createdAt,
      resolvedAt: now,
      diff,
    })
    this.persistLog()
    this.notify()
    return { result, diff, committed: true }
  }

  /**
   * R0-Q：AI 写工具预览。在事务中试运行工具并捕获 before/after diff，随后回滚工程；
   * 不写撤销历史、不改变 dirty、不记录 Provenance，供用户接受/拒绝前展示。
   */
  async previewAtomic<T>(
    meta: TransactionMeta,
    run: () => T | Promise<T>,
  ): Promise<{ result: T; diff: ProjectDiffSummary }> {
    const label = meta.label.trim() || '未命名操作'
    const before = cloneDraft(useProjectStore.getState().project)
    const { result, after } = await useProjectStore
      .getState()
      .previewProjectTransaction(label, run)
    const diff = summarizeProjectDiff(before, cloneDraft(after))
    return { result, diff }
  }

  /** 拒绝提案：不改变工程，仅记录 rejected（幂等拒绝已拒绝返回 already_resolved）。 */
  rejectProject(id: string): ProposalResult {
    const proposal = this.proposals.get(id)
    if (!proposal) return { ok: false, error: 'not_found', message: '提案不存在' }
    if (proposal.status !== 'staged') {
      return {
        ok: false,
        error: 'already_resolved',
        message: `提案已处理（${proposal.status}）`,
      }
    }
    this.resolveRecord(proposal, 'rejected')
    return { ok: true }
  }
}

/** 应用级单例（UI/处理流程使用）；测试可创建独立 TransactionService 实例。 */
export const transactionService = new TransactionService()
