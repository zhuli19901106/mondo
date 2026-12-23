// R2-C1：SRT/VTT 字幕解析与序列化纯函数（离线，不依赖 AI/网络）
export type SubtitleFormat = 'srt' | 'vtt'

export interface SubtitleCue {
  startSec: number
  endSec: number
  text: string
}

export interface ParsedSubtitle {
  format: SubtitleFormat
  cues: SubtitleCue[]
  errors: string[]
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000
}

function parseTimestamp(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.')
  if (!/^\d{1,3}(?::\d{1,2}){1,2}(?:\.\d{1,3})?$/.test(cleaned)) return null
  const parts = cleaned.split(':')
  let hours = 0
  let minutes = 0
  let seconds = 0
  if (parts.length === 3) {
    hours = Number(parts[0])
    minutes = Number(parts[1])
    seconds = Number(parts[2])
  } else if (parts.length === 2) {
    minutes = Number(parts[0])
    seconds = Number(parts[1])
  } else {
    return null
  }
  if (![hours, minutes, seconds].every((value) => Number.isFinite(value))) return null
  if (minutes >= 60 || seconds >= 60) return null
  return round3(hours * 3600 + minutes * 60 + seconds)
}

function splitBlocks(input: string): string[] {
  const normalized = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  return normalized
    .split(/\n{2,}/)
    .map((block) => block.replace(/^\n+|\n+$/g, ''))
    .filter((block) => block.trim().length > 0)
}

function parseTimingLine(line: string): { startSec: number; endSec: number } | string {
  const parts = line.split('-->')
  if (parts.length !== 2) return '时间轴缺少 -->'
  const start = parseTimestamp(parts[0] ?? '')
  if (start === null) return `起始时间无效：${(parts[0] ?? '').trim()}`
  const endPart = (parts[1] ?? '').trim().split(/\s+/)[0] ?? ''
  const end = parseTimestamp(endPart)
  if (end === null) return `结束时间无效：${endPart}`
  if (end <= start) return '结束时间必须大于开始时间'
  return { startSec: start, endSec: end }
}

function cleanCueText(lines: string[]): string {
  return lines
    .join('\n')
    .replace(/<[^>]+>/g, '')
    .trim()
}

export function parseSrt(content: string): ParsedSubtitle {
  const cues: SubtitleCue[] = []
  const errors: string[] = []
  const blocks = splitBlocks(content)
  blocks.forEach((block, blockIndex) => {
    const lines = block.split('\n')
    let cursor = 0
    if (lines[0] && /^\d+$/.test(lines[0].trim())) cursor = 1
    const timingLine = lines[cursor] ?? ''
    if (!timingLine.includes('-->')) {
      errors.push(`第 ${blockIndex + 1} 段缺少时间轴（-->）`)
      return
    }
    const timing = parseTimingLine(timingLine)
    if (typeof timing === 'string') {
      errors.push(`第 ${blockIndex + 1} 段：${timing}`)
      return
    }
    const text = cleanCueText(lines.slice(cursor + 1))
    if (!text) {
      errors.push(`第 ${blockIndex + 1} 段文本为空`)
      return
    }
    cues.push({ ...timing, text })
  })
  return { format: 'srt', cues, errors }
}

export function parseVtt(content: string): ParsedSubtitle {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const blocks = splitBlocks(normalized)
  if (!/^WEBVTT(?:[ \t].*)?$/m.test(blocks[0]?.split('\n')[0] ?? '')) {
    return {
      format: 'vtt',
      cues: [],
      errors: ['不是有效的 WebVTT 文件（缺少 WEBVTT 头）'],
    }
  }
  const cues: SubtitleCue[] = []
  const errors: string[] = []
  for (let blockIndex = 1; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex]!
    const lines = block.split('\n')
    const first = (lines[0] ?? '').trim()
    if (/^(NOTE|STYLE|REGION)(?:\s|$)/.test(first)) continue
    let cursor = 0
    if (!lines[0]?.includes('-->')) cursor = 1
    const timingLine = lines[cursor] ?? ''
    if (!timingLine.includes('-->')) {
      errors.push(`第 ${blockIndex + 1} 段缺少时间轴（-->）`)
      continue
    }
    const timing = parseTimingLine(timingLine)
    if (typeof timing === 'string') {
      errors.push(`第 ${blockIndex + 1} 段：${timing}`)
      continue
    }
    const text = cleanCueText(lines.slice(cursor + 1))
    if (!text) {
      errors.push(`第 ${blockIndex + 1} 段文本为空`)
      continue
    }
    cues.push({ ...timing, text })
  }
  return { format: 'vtt', cues, errors }
}

function pad(value: number, length = 2): string {
  return String(Math.max(0, Math.floor(value))).padStart(length, '0')
}

export function formatSrtTimestamp(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0)
  const ms = Math.round(safe * 1000)
  const hours = Math.floor(ms / 3_600_000)
  const minutes = Math.floor((ms % 3_600_000) / 60_000)
  const seconds = Math.floor((ms % 60_000) / 1000)
  const millis = ms % 1000
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`
}

export function formatVttTimestamp(sec: number): string {
  return formatSrtTimestamp(sec).replace(',', '.')
}

export function normalizeSubtitleCues(cues: readonly SubtitleCue[]): SubtitleCue[] {
  return cues
    .map((cue) => ({
      startSec: round3(Math.max(0, cue.startSec)),
      endSec: round3(Math.max(0, cue.endSec)),
      text: cue.text.replace(/\r\n?/g, '\n').trim(),
    }))
    .filter((cue) => cue.text.length > 0 && cue.endSec > cue.startSec)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
}

export function serializeSrt(cues: readonly SubtitleCue[]): string {
  const normalized = normalizeSubtitleCues(cues)
  return (
    normalized
      .map(
        (cue, index) =>
          `${index + 1}\n${formatSrtTimestamp(cue.startSec)} --> ${formatSrtTimestamp(cue.endSec)}\n${cue.text}`,
      )
      .join('\n\n') + (normalized.length > 0 ? '\n' : '')
  )
}

export function serializeVtt(cues: readonly SubtitleCue[]): string {
  const normalized = normalizeSubtitleCues(cues)
  const body = normalized
    .map((cue) => `${formatVttTimestamp(cue.startSec)} --> ${formatVttTimestamp(cue.endSec)}\n${cue.text}`)
    .join('\n\n')
  return body.length > 0 ? `WEBVTT\n\n${body}\n` : 'WEBVTT\n'
}

export function inferSubtitleFormat(fileName: string, content = ''): SubtitleFormat {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.vtt')) return 'vtt'
  if (lower.endsWith('.srt')) return 'srt'
  return /^\uFEFF?WEBVTT(?:\s|$)/.test(content) ? 'vtt' : 'srt'
}

export function parseSubtitleContent(fileName: string, content: string): ParsedSubtitle {
  const format = inferSubtitleFormat(fileName, content)
  return format === 'vtt' ? parseVtt(content) : parseSrt(content)
}

export interface SubtitleClipLike {
  kind: string
  startTime: number
  duration: number
  text?: { content: string; translation?: string; showTranslation?: boolean }
}

export function textClipsToSubtitleCues(clips: readonly SubtitleClipLike[]): SubtitleCue[] {
  return normalizeSubtitleCues(
    clips
      .filter((clip) => clip.kind === 'text' && clip.text)
      .map((clip) => {
        const content = clip.text!.content
        const translation = clip.text!.translation?.trim() ?? ''
        const text =
          clip.text!.showTranslation === true && translation
            ? `${content}\n${translation}`
            : content
        return {
          startSec: clip.startTime,
          endSec: clip.startTime + clip.duration,
          text,
        }
      }),
  )
}
