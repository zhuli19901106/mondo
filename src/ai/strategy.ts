import { genId, type MidiNote } from '../audio/Clip'
import {
  MOTIF_PLAN_STEPS,
  buildMotifPlan,
  createTheoryLens,
  getChordSuffixCatalog,
  getModeCatalog,
  parseChordSymbol,
  type ChordSpec,
  type LensCandidate,
  type MotifPlan,
  type MotifPlanStepId,
  type TheoryLens,
} from '../audio/theory'

export interface StrategyResult {
  title: string
  summary: string
  rationale: string
  next: string
  lens: TheoryLens
  motif: MotifPlan
  harmonySymbols: string[]
  chords: ChordSpec[]
  warnings: string[]
}

export type StrategyErrorCode = 'no-config' | 'request' | 'parse'

export class StrategyError extends Error {
  code: StrategyErrorCode
  constructor(message: string, code: StrategyErrorCode) {
    super(message)
    this.name = 'StrategyError'
    this.code = code
  }
}

export interface StrategyInput {
  intent: string
  seedName: string
  seedDuration: number
  seedNotes: MidiNote[]
  currentLens: LensCandidate | null
  availableLenses: LensCandidate[]
  tempo: number
  timeSignature: string
  barSec: number
  maxMotifSteps: number
  maxChordCount: number
}

const STRATEGY_SYSTEM_PROMPT = `你是 Mondo DAW 的编曲搭档 / 策略设计师：负责把用户的一句话创作意图翻译成一份“可执行的小型编排策略”，而不是直接写完整首曲子。

Mondo 有一个确定性规则引擎。你的方案会由它执行并生成可试听的建议：
- lens：选择 tonic（0-11，0=C，1=C#/Db…）与 modeId（必须来自 modeCatalog）；你可以故意选择不同于当前读法的 lens。
- motifSteps：从 motifStepCatalog 的 id 中按顺序选 1 到 maxMotifSteps 个步骤；引擎会把种子依次变换并拼接成短句。
- harmony.symbols：给出 2 到 maxChordCount 个和弦符号；根音用 A-G 加可选 # 或 b；后缀必须来自 chordSuffixes（空字符串表示大三和弦）；不要使用斜杠和弦或列表外的扩展。
- 你的方案只是建议，用户会试听、接受或拒绝；不要声称已经修改工程。
- 写 rationale / next 时，提到步骤请用 motifStepCatalog 里的中文 label（如“扩大”“缩小”），不要写 original / sequence 等内部 id；不确定的和弦级数不要硬说，可描述听感与功能。

你要真正“用脑”：结合用户意图、种子轮廓和当前读法做有品味的取舍，敢于选一个与默认规则不同但合理的 lens/步骤/和弦，并说明为什么这样能让音乐更有意思。不要输出空泛夸奖。

直接输出一个合法 JSON 对象；不要输出思考过程、分析、Markdown 代码块或额外文字。

JSON schema：
{
  "title": "方案短标题（中文）",
  "summary": "一句话说明整体想法（中文）",
  "rationale": "2-3 句具体的编排理由（中文）：为什么选这个读法、动机步骤和和弦进行",
  "next": "一句下一步可以试什么（中文）",
  "lens": {"tonic": 0, "modeId": "major"},
  "motifSteps": ["original", "sequence", "inversion"],
  "harmony": {"symbols": ["Cmaj7", "Am7", "Dm7", "G7"]}
}`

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

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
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
    for (let i = cleaned.indexOf('{'); i >= 0; i = cleaned.indexOf('{', i + 1)) {
      const parsed = tryParseObjectAt(cleaned, i)
      if (parsed !== null) return parsed
    }
  }
  const snippet = cleaned.replace(/\s+/g, ' ').slice(0, 100)
  throw new StrategyError(
    snippet
      ? `AI 返回的策略不是可识别的 JSON（开头：${snippet}）`
      : 'AI 返回的策略不是可识别的 JSON',
    'parse',
  )
}

export function parseStrategy(text: string, input: StrategyInput): StrategyResult {
  const obj = asRecord(extractJson(text))
  if (!obj) throw new StrategyError('AI 返回了空策略', 'parse')
  const warnings: string[] = []

  let lens: TheoryLens | null = null
  const lensRec = asRecord(obj.lens)
  if (lensRec) {
    const tonic = Number(lensRec.tonic)
    const modeId = asString(lensRec.modeId)
    if (Number.isFinite(tonic) && modeId) {
      lens = createTheoryLens(tonic, modeId)
    }
  }
  if (!lens) {
    const lensId = asString(lensRec?.id ?? obj.lensId)
    if (lensId) {
      const found = input.availableLenses.find((l) => l.id === lensId)
      if (found) lens = found
    }
  }
  if (!lens) {
    lens = input.currentLens ?? input.availableLenses[0] ?? createTheoryLens(0, 'major')!
    warnings.push('AI 给出的读法无效，已回退到当前读法。')
  }

  const allowedSteps = new Set(MOTIF_PLAN_STEPS.map((s) => s.id))
  const rawSteps = Array.isArray(obj.motifSteps)
    ? obj.motifSteps
    : Array.isArray(asRecord(obj.motif)?.steps)
      ? (asRecord(obj.motif)!.steps as unknown[])
      : []
  const availableStepList = MOTIF_PLAN_STEPS.map((s) => s.id)
  let steps: MotifPlanStepId[] = []
  const invalidSteps: string[] = []
  for (const raw of rawSteps) {
    const step = asString(raw) as MotifPlanStepId
    if (allowedSteps.has(step)) steps.push(step)
    else if (asString(raw)) invalidSteps.push(asString(raw))
  }
  if (steps.length === 0) {
    steps = availableStepList.slice(0, Math.min(3, input.maxMotifSteps))
  }
  const maxSteps = Math.max(1, Math.min(8, Math.round(input.maxMotifSteps) || 1))
  if (steps.length > maxSteps) {
    warnings.push(`动机步骤超过 ${maxSteps} 步，已截断。`)
    steps = steps.slice(0, maxSteps)
  }
  if (invalidSteps.length > 0) {
    warnings.push(`已忽略不支持的动机步骤：${invalidSteps.join('、')}`)
  }
  if (steps.length === 0) {
    throw new StrategyError('策略里没有可用的动机步骤', 'parse')
  }

  const harmonyRec = asRecord(obj.harmony)
  const rawSymbols = Array.isArray(harmonyRec?.symbols)
    ? harmonyRec!.symbols
    : Array.isArray(obj.harmonySymbols)
      ? obj.harmonySymbols
      : Array.isArray(obj.chords)
        ? obj.chords
        : []
  const maxChords = Math.max(1, Math.min(12, Math.round(input.maxChordCount) || 4))
  const chords: ChordSpec[] = []
  const harmonySymbols: string[] = []
  const invalidChords: string[] = []
  for (const raw of rawSymbols) {
    const rawSym = asString(raw)
    if (!rawSym) continue
    const parsed = parseChordSymbol(rawSym)
    if (!parsed) {
      invalidChords.push(rawSym)
      continue
    }
    if (chords.length >= maxChords) continue
    chords.push(parsed)
    harmonySymbols.push(parsed.symbol)
  }
  if (invalidChords.length > 0) {
    warnings.push(`已忽略不支持的和弦符号：${invalidChords.join('、')}`)
  }
  if (chords.length === 0) {
    throw new StrategyError('策略里没有当前可解析的和弦符号（支持 C、Am7、Cmaj7、G7、F#dim 等）', 'parse')
  }

  const motif = buildMotifPlan(input.seedNotes, input.seedDuration, lens, steps)
  if (motif.notes.length === 0) {
    throw new StrategyError('策略没有生成可用的动机草稿', 'parse')
  }

  const title = asString(obj.title) || 'AI 编排方案'
  const summary = asString(obj.summary) || '按当前意图设计的一份小型编排策略。'
  const rationale = asString(obj.rationale) || 'AI 没有给出详细理由。'
  const next = asString(obj.next) || ''

  return {
    title,
    summary,
    rationale,
    next,
    lens,
    motif,
    harmonySymbols,
    chords,
    warnings,
  }
}

export async function askStrategy(input: StrategyInput): Promise<StrategyResult> {
  const intent = input.intent.trim()
  if (!intent) throw new StrategyError('请先写一句创作意图', 'parse')
  const config = await window.mondo.aiGetConfig()
  if (!config.baseUrl || !config.model) {
    throw new StrategyError('尚未配置模型接口地址和模型名称', 'no-config')
  }
  const payload = {
    intent,
    seed: {
      name: input.seedName,
      duration: round3(input.seedDuration),
      notes: compactNotes(input.seedNotes),
    },
    project: {
      tempo: input.tempo,
      timeSignature: input.timeSignature,
      barSec: round3(input.barSec),
    },
    currentLens: input.currentLens
      ? {
          id: input.currentLens.id,
          label: input.currentLens.label,
          tonic: input.currentLens.tonic,
          modeId: input.currentLens.modeId,
          fit: round3(input.currentLens.fit),
          explanation: input.currentLens.explanation,
        }
      : null,
    availableLenses: input.availableLenses.map((l) => ({
      id: l.id,
      label: l.label,
      tonic: l.tonic,
      modeId: l.modeId,
      fit: round3(l.fit),
    })),
    modeCatalog: getModeCatalog(),
    motifStepCatalog: MOTIF_PLAN_STEPS,
    maxMotifSteps: input.maxMotifSteps,
    chordRoots: ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'],
    chordSuffixes: getChordSuffixCatalog(),
    maxChordCount: input.maxChordCount,
  }

  const requestId = genId('strategy')
  const content = await new Promise<string>((resolve, reject) => {
    let settled = false
    let off: (() => void) | null = null
    const ok = (value: string) => {
      if (settled) return
      settled = true
      off?.()
      resolve(value)
    }
    const fail = (err: Error) => {
      if (settled) return
      settled = true
      off?.()
      reject(err)
    }
    off = window.mondo.onAiEvent((event) => {
      if (event.requestId !== requestId) return
      if (event.type === 'text') return
      if (event.type === 'done') {
        if (!event.content?.trim()) fail(new StrategyError('AI 返回了空策略', 'request'))
        else ok(event.content)
      } else if (event.type === 'error') {
        fail(new StrategyError(event.message || 'AI 请求失败', 'request'))
      }
    })
    void window.mondo
      .aiChat({
        requestId,
        messages: [
          { role: 'system', content: STRATEGY_SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(payload) },
        ],
        tools: [],
      })
      .then((accepted) => {
        if (!accepted) fail(new StrategyError('模型请求未被主进程接受', 'request'))
      })
      .catch((err: unknown) => {
        fail(new StrategyError(err instanceof Error ? err.message : String(err), 'request'))
      })
  })

  return parseStrategy(content, input)
}
