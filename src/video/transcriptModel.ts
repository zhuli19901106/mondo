// R2-C：语音转写/字幕识别文档模型（可保存在工程内；独立于 AI 助手）
export interface TranscriptWord {
  text: string
  startSec: number
  endSec: number
  confidence?: number
  speaker?: string
}

export interface TranscriptSegment {
  id: string
  startSec: number
  endSec: number
  text: string
  words?: TranscriptWord[]
  confidence?: number
  speaker?: string
}

export interface TranscriptDocument {
  id: string
  /** 来源媒体 id；音频片段/视频片段对应的 SourceMedia */
  mediaId: string
  sourceClipId?: string
  sourceName?: string
  language?: string
  provider?: string
  model?: string
  createdAt: number
  /** 源时间相对片段基准的偏移（秒；接受时字幕按此偏移入时间线） */
  startOffsetSec?: number
  segments: TranscriptSegment[]
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function normalizeWord(raw: unknown): TranscriptWord | null {
  const r = asRecord(raw)
  const text = typeof r['text'] === 'string' ? r['text'].trim() : ''
  if (!text) return null
  const startSec = Math.max(0, round3(finiteOr(r['startSec'], 0)))
  const endSec = Math.max(startSec, round3(finiteOr(r['endSec'], startSec)))
  const word: TranscriptWord = { text, startSec, endSec }
  if (typeof r['confidence'] === 'number' && Number.isFinite(r['confidence'])) {
    word.confidence = Math.max(0, Math.min(1, r['confidence']))
  }
  if (typeof r['speaker'] === 'string' && r['speaker'].trim()) {
    word.speaker = r['speaker'].trim().slice(0, 80)
  }
  return word
}

export function normalizeTranscriptSegment(raw: unknown, index = 0): TranscriptSegment | null {
  const r = asRecord(raw)
  const text = typeof r['text'] === 'string' ? r['text'].replace(/\r\n?/g, '\n').trim() : ''
  if (!text) return null
  const startSec = Math.max(0, round3(finiteOr(r['startSec'], 0)))
  const endSec = Math.max(startSec + 0.001, round3(finiteOr(r['endSec'], startSec + 0.5)))
  const id =
    typeof r['id'] === 'string' && r['id'].trim()
      ? r['id'].trim().slice(0, 80)
      : `seg_${index + 1}_${Math.round(startSec * 1000)}`
  const wordsRaw = Array.isArray(r['words']) ? r['words'] : []
  const words = wordsRaw
    .map((item) => normalizeWord(item))
    .filter((item): item is TranscriptWord => Boolean(item))
  const segment: TranscriptSegment = {
    id,
    startSec,
    endSec,
    text: text.slice(0, 20000),
    ...(words.length > 0 ? { words } : {}),
  }
  if (typeof r['confidence'] === 'number' && Number.isFinite(r['confidence'])) {
    segment.confidence = Math.max(0, Math.min(1, r['confidence']))
  }
  if (typeof r['speaker'] === 'string' && r['speaker'].trim()) {
    segment.speaker = r['speaker'].trim().slice(0, 80)
  }
  return segment
}

export function normalizeTranscriptDocument(raw: unknown, index = 0): TranscriptDocument | null {
  const r = asRecord(raw)
  const mediaId = typeof r['mediaId'] === 'string' ? r['mediaId'].trim() : ''
  const segmentsRaw = Array.isArray(r['segments']) ? r['segments'] : []
  const segments = segmentsRaw
    .map((item, segIndex) => normalizeTranscriptSegment(item, segIndex))
    .filter((item): item is TranscriptSegment => Boolean(item))
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
  if (!mediaId || segments.length === 0) return null
  const createdAt = finiteOr(r['createdAt'], index + 1)
  const doc: TranscriptDocument = {
    id:
      typeof r['id'] === 'string' && r['id'].trim()
        ? r['id'].trim().slice(0, 80)
        : `tr_${index + 1}_${Math.round(createdAt)}`,
    mediaId: mediaId.slice(0, 120),
    createdAt,
    segments,
  }
  for (const key of ['sourceClipId', 'sourceName', 'language', 'provider', 'model'] as const) {
    if (typeof r[key] === 'string' && (r[key] as string).trim()) {
      doc[key] = (r[key] as string).trim().slice(0, 200)
    }
  }
  if (typeof r['startOffsetSec'] === 'number' && Number.isFinite(r['startOffsetSec'])) {
    doc.startOffsetSec = Math.max(0, round3(r['startOffsetSec']))
  }
  return doc
}

export function normalizeTranscriptDocuments(raw: unknown): TranscriptDocument[] {
  if (!Array.isArray(raw)) return []
  const docs: TranscriptDocument[] = []
  const seen = new Set<string>()
  raw.forEach((item, index) => {
    const doc = normalizeTranscriptDocument(item, index)
    if (!doc || seen.has(doc.id)) return
    seen.add(doc.id)
    docs.push(doc)
  })
  return docs
}
