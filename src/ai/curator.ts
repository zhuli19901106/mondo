import { genId, type MidiNote } from '../audio/Clip'
import type {
  ChordProposal,
  LensCandidate,
  MotifProposal,
} from '../audio/theory'

export interface CuratorPick {
  id: string
  rank: number
  reason: string
}

export interface CuratorResult {
  read: string
  next: string
  motifPicks: CuratorPick[]
  chordPicks: CuratorPick[]
  variant: MotifProposal | null
}

export type CuratorErrorCode = 'no-config' | 'request' | 'parse'

export class CuratorError extends Error {
  code: CuratorErrorCode
  constructor(message: string, code: CuratorErrorCode) {
    super(message)
    this.name = 'CuratorError'
    this.code = code
  }
}

export interface CuratorInput {
  seedName: string
  seedDuration: number
  seedNotes: MidiNote[]
  lens: LensCandidate | null
  lenses: LensCandidate[]
  motifProposals: MotifProposal[]
  chordProposals: ChordProposal[]
  tempo: number
  timeSignature: string
  barSec: number
}

const CURATOR_SYSTEM_PROMPT = `你是 Mondo DAW 的创作搭档：负责"品味、判断和惊喜"，不负责重复规则引擎的音高/时值计算。

Mondo 的规则引擎已经生成了确定的候选：调式读法、动机发展和和弦进行。你的工作不是复述这些规则，而是像一个有品味的编曲/制作人那样：
1. 用一两句具体的人话评价这个种子和当前读法（可以指出它的潜力、单调点或可走的反差方向）。
2. 给候选动机、候选和弦分别排序，选出你真正想先听/保留的 1–2 个，并说明具体的音乐理由（轮廓、张力、对比、空间、节奏、结构潜力等），避免空泛形容词。
3. 提出一个由你自创的动机变体（而不是从已有候选里挑），保留可辨认的种子特征，同时加入一个你认为有品位的小变化；以及一句"下一步可以试什么"的具体建议。
4. 不要自动替用户做决定；所有输出都是供试听、接受或拒绝的建议。

直接输出一个合法 JSON 对象；不要输出思考过程、分析、Markdown 代码块或额外文字。

JSON schema：
{
  "read": "对种子/读法的具体评价（中文，1-2 句）",
  "next": "下一步可以试什么（中文，一句话）",
  "motifPicks": [{"id": "候选 id", "rank": 1, "reason": "具体理由"}],
  "chordPicks": [{"id": "候选 id", "rank": 1, "reason": "具体理由"}],
  "variant": {
    "name": "变体的短名字",
    "idea": "为什么这样改（中文，一句）",
    "notes": [{"pitch": 60, "startSec": 0.0, "durationSec": 0.4, "velocity": 96}]
  }
}
要求：
- motifPicks / chordPicks 的 id 必须来自输入里的候选 id；各返回 1–2 个，rank 从 1 开始；reason 控制在 40 字内。
- variant.notes：pitch 为 0–127 的整数；startSec >= 0；durationSec 在 0.05–3 秒之间；velocity 1–127；音符数不超过种子音符数 + 2；总时长不超过输入里的 maxVariantDuration。尽量保留原种子的律动或轮廓，但不要只是原样重复。
- 用中文写 read / next / reason / idea。`

function round3(n: number): number {
  return Math.round(n * 1000) / 1000
}

function compactNotes(notes: MidiNote[]) {
  return notes
    .slice()
    .sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)
    .map((n) => ({
      pitch: n.pitch,
      startSec: round3(n.startSec),
      durationSec: round3(n.durationSec),
      velocity: n.velocity,
    }))
}

function tryParseObjectAt(text: string, start: number): unknown | null {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const ch = text[i]!
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1))
        } catch {
          return null
        }
      }
    }
  }
  return null
}

function extractJson(text: string): unknown {
  let cleaned = text.trim()
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(cleaned)
  if (fence) cleaned = fence[1]!.trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    // Some models prepend a short sentence; try each top-level object.
    for (let i = cleaned.indexOf('{'); i >= 0; i = cleaned.indexOf('{', i + 1)) {
      const parsed = tryParseObjectAt(cleaned, i)
      if (parsed !== null) return parsed
    }
  }
  const snippet = cleaned.replace(/\s+/g, ' ').slice(0, 100)
  throw new CuratorError(
    snippet
      ? `AI 返回的内容不是可识别的 JSON（开头：${snippet}）`
      : 'AI 返回的内容不是可识别的 JSON',
    'parse',
  )
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizePicks(
  raw: unknown,
  valid: Map<string, string>,
): CuratorPick[] {
  const rows = Array.isArray(raw) ? raw : []
  const out: CuratorPick[] = []
  const seen = new Set<string>()
  rows.forEach((entry, idx) => {
    const rec = asRecord(entry)
    if (!rec) return
    const candidateRaw = asString(rec.id ?? rec.candidateId ?? rec.candidate ?? rec.name)
    if (!candidateRaw) return
    let id = valid.has(candidateRaw) ? candidateRaw : ''
    if (!id) {
      for (const [candidateId, name] of valid.entries()) {
        if (name === candidateRaw || name.toLowerCase() === candidateRaw.toLowerCase()) {
          id = candidateId
          break
        }
      }
    }
    if (!id || seen.has(id)) return
    const rankRaw = Number(rec.rank)
    const reason = asString(rec.reason ?? rec.why ?? rec.comment ?? rec.note).slice(0, 260)
    if (!reason) return
    seen.add(id)
    out.push({
      id,
      rank: Number.isFinite(rankRaw) && rankRaw > 0 ? rankRaw : idx + 1,
      reason,
    })
  })
  return out.sort((a, b) => a.rank - b.rank)
}

function parseVariant(
  raw: unknown,
  input: CuratorInput,
  maxDuration: number,
): MotifProposal | null {
  const rec = asRecord(raw)
  if (!rec) return null
  const rawNotes = Array.isArray(rec.notes) ? rec.notes : []
  const maxCount = Math.min(32, Math.max(1, input.seedNotes.length + 2))
  const notes: MidiNote[] = []
  for (const entry of rawNotes.slice(0, maxCount)) {
    const nrec = asRecord(entry)
    if (!nrec) continue
    const pitch = Number(nrec.pitch)
    const start = Number(nrec.startSec ?? nrec.start)
    const duration = Number(nrec.durationSec ?? nrec.duration)
    if (!Number.isFinite(pitch) || !Number.isFinite(start) || !Number.isFinite(duration)) continue
    if (start < 0 || start >= maxDuration) continue
    const clampedDuration = Math.max(0.05, Math.min(3, duration, maxDuration - start))
    if (clampedDuration <= 0.04) continue
    const velocityRaw = Number(nrec.velocity)
    const velocity = Number.isFinite(velocityRaw) ? Math.max(1, Math.min(127, Math.round(velocityRaw))) : 96
    notes.push({
      id: genId('note'),
      pitch: Math.max(0, Math.min(127, Math.round(pitch))),
      velocity,
      startSec: round3(start),
      durationSec: round3(clampedDuration),
    })
  }
  if (notes.length === 0) return null
  notes.sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)
  const end = notes.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0)
  const declared = Number(rec.duration)
  const duration = Math.max(
    0.25,
    Math.min(maxDuration, Number.isFinite(declared) && declared > 0 ? declared : end + 0.1),
  )
  return {
    id: 'motif:ai-variant',
    kind: 'ai',
    name: asString(rec.name) || 'AI 变体',
    description: asString(rec.idea ?? rec.description ?? rec.why) || 'AI 自创的动机变体',
    notes,
    duration: Math.max(duration, end),
  }
}

export function parseCuratorResult(text: string, input: CuratorInput): CuratorResult {
  const obj = asRecord(extractJson(text))
  if (!obj) throw new CuratorError('AI 返回了空结果', 'parse')

  const validMotifs = new Map(input.motifProposals.map((p) => [p.id, p.name]))
  const validChords = new Map(input.chordProposals.map((p) => [p.id, p.name]))
  let rawMotifPicks = obj.motifPicks
  let rawChordPicks = obj.chordPicks
  if ((!Array.isArray(rawMotifPicks) || !Array.isArray(rawChordPicks)) && Array.isArray(obj.picks)) {
    const generic = obj.picks
    if (!Array.isArray(rawMotifPicks)) {
      rawMotifPicks = generic.filter((p) => {
        const id = asString(asRecord(p)?.id)
        return validMotifs.has(id)
      })
    }
    if (!Array.isArray(rawChordPicks)) {
      rawChordPicks = generic.filter((p) => {
        const id = asString(asRecord(p)?.id)
        return validChords.has(id)
      })
    }
  }
  const read = (asString(obj.read ?? obj.comment) || 'AI 没有给出总体评价。').slice(0, 500)
  const next = (asString(obj.next ?? obj.nextStep ?? obj.suggestion) || '').slice(0, 500)
  const maxVariantDuration = Math.min(
    60,
    Math.max(input.seedDuration * 2, input.barSec * 2, 1),
  )
  return {
    read,
    next,
    motifPicks: normalizePicks(rawMotifPicks, validMotifs),
    chordPicks: normalizePicks(rawChordPicks, validChords),
    variant: parseVariant(obj.variant, input, maxVariantDuration),
  }
}

export async function askCurator(input: CuratorInput): Promise<CuratorResult> {
  const config = await window.mondo.aiGetConfig()
  if (!config.baseUrl || !config.model) {
    throw new CuratorError('尚未配置模型接口地址和模型名称', 'no-config')
  }
  const maxVariantDuration = Math.min(
    60,
    Math.max(input.seedDuration * 2, input.barSec * 2, 1),
  )
  const payload = {
    seed: {
      name: input.seedName,
      duration: round3(input.seedDuration),
      notes: compactNotes(input.seedNotes),
    },
    lens: input.lens
      ? {
          id: input.lens.id,
          label: input.lens.label,
          fit: round3(input.lens.fit),
          explanation: input.lens.explanation,
          tonic: input.lens.tonic,
          pcs: input.lens.pcs,
        }
      : null,
    alternativeLenses: input.lenses.map((l) => ({
      id: l.id,
      label: l.label,
      fit: round3(l.fit),
    })),
    project: {
      tempo: input.tempo,
      timeSignature: input.timeSignature,
      barSec: round3(input.barSec),
    },
    maxVariantDuration: round3(maxVariantDuration),
    motifCandidates: input.motifProposals.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      pitches: p.notes
        .slice()
        .sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)
        .map((n) => n.pitch),
    })),
    chordCandidates: input.chordProposals.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      chords: p.chords.map((c) => c.symbol),
    })),
  }

  const requestId = genId('curator')
  const content = await new Promise<string>((resolve, reject) => {
    let settled = false
    let off: (() => void) | null = null
    const finishOk = (value: string) => {
      if (settled) return
      settled = true
      off?.()
      resolve(value)
    }
    const finishErr = (err: Error) => {
      if (settled) return
      settled = true
      off?.()
      reject(err)
    }
    off = window.mondo.onAiEvent((event) => {
      if (event.requestId !== requestId) return
      if (event.type === 'text') return
      if (event.type === 'done') {
        const text = event.content?.trim()
        if (!text) finishErr(new CuratorError('AI 返回了空内容', 'request'))
        else finishOk(event.content)
      } else if (event.type === 'error') {
        finishErr(new CuratorError(event.message || 'AI 请求失败', 'request'))
      }
    })
    void window.mondo
      .aiChat({
        requestId,
        messages: [
          { role: 'system', content: CURATOR_SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(payload) },
        ],
        tools: [],
      })
      .then((accepted) => {
        if (!accepted) finishErr(new CuratorError('模型请求未被主进程接受', 'request'))
      })
      .catch((err: unknown) => {
        finishErr(new CuratorError(err instanceof Error ? err.message : String(err), 'request'))
      })
  })

  return parseCuratorResult(content, input)
}
