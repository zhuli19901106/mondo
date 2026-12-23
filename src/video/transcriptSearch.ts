// R2-D/G：本地字幕/转写搜索（不依赖服务/LLM；纯函数供 UI 搜索与测试）
import type { VisualClip } from './model'
import type { TranscriptDocument } from './transcriptModel'

export type SubtitleSearchScope = 'all' | 'subtitles' | 'transcripts'
export type SubtitleSearchField = 'subtitle' | 'translation' | 'transcript'

export interface SubtitleSearchHit {
  id: string
  source: 'subtitle' | 'transcript'
  field: SubtitleSearchField
  label: string
  clipId?: string
  documentId?: string
  segmentId?: string
  startSec: number
  endSec: number
  text: string
  /** 命中在 text 中的 UTF-16 下标与长度（用于高亮 <mark>） */
  matchStart: number
  matchLength: number
  snippetBefore: string
  snippetMatch: string
  snippetAfter: string
}

export interface SubtitleSearchResult {
  query: string
  hits: SubtitleSearchHit[]
  totalHits: number
  truncated: boolean
}

export interface SubtitleSearchOptions {
  scope?: SubtitleSearchScope
  caseSensitive?: boolean
  maxHits?: number
  /** 仅保留与 [fromSec, toSec] 有交集的时间命中（秒） */
  fromSec?: number
  toSec?: number
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function makeSnippet(
  text: string,
  index: number,
  length: number,
): { before: string; match: string; after: string } {
  const beforeStart = Math.max(0, index - 28)
  const afterEnd = Math.min(text.length, index + length + 28)
  return {
    before: `${beforeStart > 0 ? '…' : ''}${text.slice(beforeStart, index)}`,
    match: text.slice(index, index + length),
    after: `${text.slice(index + length, afterEnd)}${afterEnd < text.length ? '…' : ''}`,
  }
}

function findInText(
  text: string,
  query: string,
  caseSensitive: boolean,
): number {
  if (!query) return -1
  if (caseSensitive) return text.indexOf(query)
  return text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase())
}

export function searchSubtitlesAndTranscripts(
  project: {
    visualClips?: VisualClip[]
    transcripts?: TranscriptDocument[]
  },
  query: string,
  options: SubtitleSearchOptions = {},
): SubtitleSearchResult {
  const trimmed = query.trim()
  const scope = options.scope ?? 'all'
  const caseSensitive = options.caseSensitive === true
  const maxHits = Math.max(1, Math.min(500, Math.round(options.maxHits ?? 200)))
  if (!trimmed) return { query: trimmed, hits: [], totalHits: 0, truncated: false }
  const hits: SubtitleSearchHit[] = []
  let totalHits = 0
  const fromSec =
    typeof options.fromSec === 'number' && Number.isFinite(options.fromSec)
      ? Math.max(0, options.fromSec)
      : undefined
  const toSec =
    typeof options.toSec === 'number' && Number.isFinite(options.toSec)
      ? Math.max(0, options.toSec)
      : undefined
  const pushHit = (hit: SubtitleSearchHit) => {
    if (fromSec !== undefined && hit.endSec <= fromSec + 1e-9) return
    if (toSec !== undefined && hit.startSec >= toSec - 1e-9) return
    totalHits += 1
    if (hits.length < maxHits) hits.push(hit)
  }
  const visualClips = project.visualClips ?? []

  if (scope === 'all' || scope === 'subtitles') {
    const textClips = visualClips
      .filter((clip) => clip.kind === 'text')
      .sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id))
    for (const clip of textClips) {
      const fields: Array<{ field: SubtitleSearchField; text: string; suffix: string }> = [
        { field: 'subtitle', text: clip.text?.content ?? '', suffix: '' },
        { field: 'translation', text: clip.text?.translation ?? '', suffix: '（译文）' },
      ]
      for (const entry of fields) {
        if (!entry.text) continue
        const index = findInText(entry.text, trimmed, caseSensitive)
        if (index < 0) continue
        const length = trimmed.length
        const snippet = makeSnippet(entry.text, index, length)
        pushHit({
          id: `sub:${clip.id}:${entry.field}:${index}`,
          source: 'subtitle',
          field: entry.field,
          label: `${clip.name}${entry.suffix}`,
          clipId: clip.id,
          startSec: round3(clip.startTime),
          endSec: round3(clip.startTime + clip.duration),
          text: entry.text,
          matchStart: index,
          matchLength: length,
          snippetBefore: snippet.before,
          snippetMatch: snippet.match,
          snippetAfter: snippet.after,
        })
      }
    }
  }

  if (scope === 'all' || scope === 'transcripts') {
    for (const doc of project.transcripts ?? []) {
      const sourceClip = doc.sourceClipId
        ? visualClips.find((clip) => clip.id === doc.sourceClipId)
        : undefined
      const baseStart = (sourceClip?.startTime ?? 0) + (doc.startOffsetSec ?? 0)
      const docName = doc.sourceName || doc.mediaId || doc.id
      for (const segment of doc.segments ?? []) {
        const index = findInText(segment.text, trimmed, caseSensitive)
        if (index < 0) continue
        const length = trimmed.length
        const snippet = makeSnippet(segment.text, index, length)
        pushHit({
          id: `tr:${doc.id}:${segment.id}:${index}`,
          source: 'transcript',
          field: 'transcript',
          label: `转写 · ${docName}`,
          ...(sourceClip ? { clipId: sourceClip.id } : {}),
          documentId: doc.id,
          segmentId: segment.id,
          startSec: round3(baseStart + segment.startSec),
          endSec: round3(baseStart + segment.endSec),
          text: segment.text,
          matchStart: index,
          matchLength: length,
          snippetBefore: snippet.before,
          snippetMatch: snippet.match,
          snippetAfter: snippet.after,
        })
      }
    }
  }

  hits.sort((a, b) => a.startSec - b.startSec || a.id.localeCompare(b.id))
  return {
    query: trimmed,
    hits,
    totalHits,
    truncated: totalHits > hits.length,
  }
}
