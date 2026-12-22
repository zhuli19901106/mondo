// R1-D：音频导出范围/格式/时长/大小估算与分轨命名的纯函数模型。
// 不直接触碰 DOM 或 IPC，便于单测覆盖全部范围组合。

import type { AnyClip, Project } from '../audio/Clip'

export type AudioExportScope = 'session' | 'selection' | 'selectedTracks' | 'selectedClips'
export type AudioExportFormat = 'wav' | 'mp3'
export type WavBitDepth = 16 | 24
export type ExportSampleRate = 44100 | 48000
export type ExportMp3Bitrate = 128 | 192 | 320

export interface AudioExportPlanInput {
  project: Project
  scope?: AudioExportScope
  selection?: { clipId: string; startLocal: number; endLocal: number } | null
  selectedClipIds?: readonly string[]
  currentClipId?: string | null
  currentTrackId?: string | null
}

export interface AudioExportPlan {
  valid: boolean
  error?: string
  scope: AudioExportScope
  scopeLabel: string
  clipIds: string[]
  trackIds: string[]
  startSec: number
  endSec: number
  durationSec: number
  clipCount: number
  trackCount: number
  hasMidi: boolean
}

export interface AudioExportOptions {
  format: AudioExportFormat
  sampleRate: ExportSampleRate
  bitDepth: WavBitDepth
  mp3Bitrate: ExportMp3Bitrate
  channels: 1 | 2
}

export interface StemTrackInfo {
  id: string
  name: string
  ordinal: number
}

export interface ExportScopeMeta {
  value: AudioExportScope
  label: string
}

export const EXPORT_SCOPES: readonly ExportScopeMeta[] = [
  { value: 'session', label: '整个会话' },
  { value: 'selection', label: '时间选区' },
  { value: 'selectedTracks', label: '所选轨道' },
  { value: 'selectedClips', label: '所选片段' },
]

export const EXPORT_TAIL_SECONDS = 2
export const EXPORT_SAMPLE_RATES: readonly ExportSampleRate[] = [48000, 44100]
export const EXPORT_BIT_DEPTHS: readonly WavBitDepth[] = [16, 24]
export const EXPORT_MP3_BITRATES: readonly ExportMp3Bitrate[] = [128, 192, 320]

export const DEFAULT_AUDIO_EXPORT_OPTIONS: AudioExportOptions = {
  format: 'wav',
  sampleRate: 48000,
  bitDepth: 16,
  mp3Bitrate: 192,
  channels: 2,
}

const SCOPE_LABEL: Record<AudioExportScope, string> = {
  session: '整个会话',
  selection: '时间选区',
  selectedTracks: '所选轨道',
  selectedClips: '所选片段',
}

function invalidPlan(scope: AudioExportScope, error: string): AudioExportPlan {
  return {
    valid: false,
    error,
    scope,
    scopeLabel: SCOPE_LABEL[scope],
    clipIds: [],
    trackIds: [],
    startSec: 0,
    endSec: 0,
    durationSec: 0,
    clipCount: 0,
    trackCount: 0,
    hasMidi: false,
  }
}

function orderedTrackIds(project: Project, clipIds: readonly string[]): string[] {
  const clipTrackIds = new Set<string>()
  for (const clipId of clipIds) {
    const clip = project.clips.find((c) => c.id === clipId)
    if (clip) clipTrackIds.add(clip.trackId)
  }
  return project.tracks.filter((t) => clipTrackIds.has(t.id)).map((t) => t.id)
}

function makePlan(
  project: Project,
  scope: AudioExportScope,
  clips: AnyClip[],
  startSec: number,
  endSec: number,
): AudioExportPlan {
  const clipIds = clips.map((c) => c.id)
  const trackIds = orderedTrackIds(project, clipIds)
  const durationSec = Math.max(0, endSec - startSec)
  return {
    valid: clips.length > 0 && durationSec > 0,
    scope,
    scopeLabel: SCOPE_LABEL[scope],
    clipIds,
    trackIds,
    startSec,
    endSec,
    durationSec,
    clipCount: clips.length,
    trackCount: trackIds.length,
    hasMidi: clips.some((c) => c.kind === 'midi'),
  }
}

/** 解析当前工程/选择状态为确定的音频导出范围。 */
export function resolveAudioExportPlan(input: AudioExportPlanInput): AudioExportPlan {
  const { project } = input
  const scope = scopeOfInput(input)
  if (scope === 'selection') {
    const selection = input.selection
    if (!selection) return invalidPlan(scope, '当前没有时间选区，请先在音频编辑器中拖选波形')
    const clipId = selection.clipId || input.currentClipId
    const clip = project.clips.find((c) => c.id === clipId)
    if (!clip || clip.kind !== 'audio') {
      return invalidPlan(scope, '时间选区必须位于音频片段内')
    }
    const lo = Math.min(selection.startLocal, selection.endLocal)
    const hi = Math.max(selection.startLocal, selection.endLocal)
    const startLocal = Math.max(0, Math.min(clip.duration, lo))
    const endLocal = Math.max(0, Math.min(clip.duration, hi))
    if (!(endLocal - startLocal > 0.001)) {
      return invalidPlan(scope, '时间选区为空或超出片段范围')
    }
    const startSec = clip.startTime + startLocal
    const endSec = clip.startTime + endLocal
    const clips = project.clips.filter(
      (c) => c.startTime < endSec && c.startTime + c.duration > startSec,
    )
    const plan = makePlan(project, scope, clips, startSec, endSec)
    if (!plan.valid) return invalidPlan(scope, '时间选区内没有可导出的片段')
    return plan
  }

  if (scope === 'selectedClips') {
    const wanted = input.selectedClipIds?.length
      ? input.selectedClipIds
      : input.currentClipId
        ? [input.currentClipId]
        : []
    const clips = wanted
      .map((id) => project.clips.find((c) => c.id === id))
      .filter((c): c is AnyClip => Boolean(c))
    if (clips.length === 0) return invalidPlan(scope, '请先选择要导出的片段')
    let startSec = Number.POSITIVE_INFINITY
    let endSec = 0
    for (const c of clips) {
      startSec = Math.min(startSec, c.startTime)
      endSec = Math.max(endSec, c.startTime + c.duration)
    }
    return makePlan(project, scope, clips, startSec, endSec)
  }

  if (scope === 'selectedTracks') {
    const trackIds = new Set<string>()
    for (const id of input.selectedClipIds ?? []) {
      const clip = project.clips.find((c) => c.id === id)
      if (clip) trackIds.add(clip.trackId)
    }
    if (trackIds.size === 0 && input.currentTrackId) trackIds.add(input.currentTrackId)
    if (trackIds.size === 0) return invalidPlan(scope, '请先选择要导出的轨道或片段')
    const clips = project.clips.filter((c) => trackIds.has(c.trackId))
    if (clips.length === 0) return invalidPlan(scope, '所选轨道没有可导出的片段')
    let maxEnd = 0
    for (const c of clips) maxEnd = Math.max(maxEnd, c.startTime + c.duration)
    return makePlan(project, scope, clips, 0, maxEnd + EXPORT_TAIL_SECONDS)
  }

  // session
  if (project.clips.length === 0) return invalidPlan(scope, '当前工程为空，无可导出的音频')
  let maxEnd = 0
  for (const c of project.clips) maxEnd = Math.max(maxEnd, c.startTime + c.duration)
  return makePlan(project, scope, [...project.clips], 0, maxEnd + EXPORT_TAIL_SECONDS)
}

function scopeOfInput(input: AudioExportPlanInput): AudioExportScope {
  const raw = input.scope
  return raw && EXPORT_SCOPES.some((s) => s.value === raw) ? raw : 'session'
}

/** 显式提供 scope 的解析入口（UI/命令使用）。 */
export function resolveAudioExportPlanForScope(input: AudioExportPlanInput): AudioExportPlan {
  return resolveAudioExportPlan(input)
}

/** 从工程/计划构造只包含目标轨道与片段的渲染工程（保留轨道效果与静音/独奏语义）。 */
export function projectForAudioExport(
  project: Project,
  plan: AudioExportPlan,
  onlyTrackId?: string | null,
): Project {
  const trackSet = new Set(onlyTrackId ? [onlyTrackId] : plan.trackIds)
  const clipSet = new Set(plan.clipIds)
  const tracks = project.tracks.filter((t) => trackSet.has(t.id))
  const clips = project.clips.filter(
    (c) =>
      clipSet.has(c.id) &&
      trackSet.has(c.trackId) &&
      (!onlyTrackId || c.trackId === onlyTrackId),
  )
  const groups = (project.groups ?? [])
    .map((g) => ({ ...g, clipIds: g.clipIds.filter((id) => clipSet.has(id)) }))
    .filter((g) => g.clipIds.length > 0)
  return {
    ...project,
    tracks,
    clips,
    groups,
  }
}

export function getStemTracks(project: Project, plan: AudioExportPlan): StemTrackInfo[] {
  const clipTrackIds = new Set<string>()
  for (const id of plan.clipIds) {
    const clip = project.clips.find((c) => c.id === id)
    if (clip) clipTrackIds.add(clip.trackId)
  }
  const result: StemTrackInfo[] = []
  project.tracks.forEach((track, index) => {
    if (!clipTrackIds.has(track.id)) return
    if (plan.scope === 'selectedTracks' && !plan.trackIds.includes(track.id)) return
    result.push({ id: track.id, name: track.name, ordinal: index + 1 })
  })
  return result
}

export function scopeSupportsStems(scope: AudioExportScope): boolean {
  return scope === 'session' || scope === 'selectedTracks'
}

export function sanitizeExportName(raw: string, fallback = '未命名'): string {
  const cleaned = String(raw ?? '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
    .slice(0, 60)
  return cleaned || fallback
}

const SCOPE_FILE_SUFFIX: Record<AudioExportScope, string> = {
  session: 'mix',
  selection: 'selection',
  selectedTracks: 'tracks',
  selectedClips: 'clips',
}

export function buildSingleExportFileName(
  projectName: string,
  scope: AudioExportScope,
  format: AudioExportFormat,
): string {
  const base = sanitizeExportName(projectName)
  const ext = format === 'mp3' ? 'mp3' : 'wav'
  return `${base}_${SCOPE_FILE_SUFFIX[scope]}.${ext}`
}

export function buildStemExportFileName(
  projectName: string,
  ordinal: number,
  trackName: string,
  format: AudioExportFormat,
): string {
  const base = sanitizeExportName(projectName)
  const track = sanitizeExportName(trackName, '轨道')
  const ext = format === 'mp3' ? 'mp3' : 'wav'
  return `${base}_${String(Math.max(1, Math.round(ordinal))).padStart(2, '0')}_${track}.${ext}`
}

/** 仅拼接显示用路径；实际写入交给主进程 fs:writeFile。 */
export function joinOutputPath(dirPath: string, fileName: string): string {
  const sep = /^[A-Za-z]:\\/.test(dirPath) || dirPath.includes('\\') ? '\\' : '/'
  return `${dirPath.replace(/[\\/]+$/, '')}${sep}${fileName}`
}

export function normalizeExportFormat(value: unknown): AudioExportFormat {
  return value === 'mp3' ? 'mp3' : 'wav'
}

export function normalizeExportSampleRate(value: unknown): ExportSampleRate {
  return Number(value) === 44100 ? 44100 : 48000
}

export function normalizeExportBitDepth(value: unknown): WavBitDepth {
  return Number(value) === 24 ? 24 : 16
}

export function normalizeExportMp3Bitrate(value: unknown): ExportMp3Bitrate {
  const num = Number(value)
  return num === 128 || num === 320 ? num : 192
}

export function estimateAudioExportBytes(
  plan: AudioExportPlan,
  options: AudioExportOptions,
): number {
  if (!plan.valid) return 0
  if (options.format === 'mp3') {
    return Math.round((plan.durationSec * options.mp3Bitrate * 1000) / 8)
  }
  const bytesPerSample = options.bitDepth === 24 ? 3 : 2
  return 44 + Math.round(plan.durationSec * options.sampleRate * options.channels * bytesPerSample)
}

export function formatExportBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function formatExportDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  return `${safe.toFixed(2)} s`
}
