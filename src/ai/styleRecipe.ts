import {
  STYLE_DEFS,
  type StyleChordSource,
  type StyleHarmonyMode,
  type StyleId,
} from '../audio/style'
import type { BackingRole } from '../audio/style'

export interface StyleRecipeBackingTrack {
  trackId: string
  name: string
  role: BackingRole
  noteCount: number
  clipCount: number
}

export interface StyleRecipeInput {
  intent: string
  sourceName: string
  sourceDuration: number
  sourceStart: number
  tempo: number
  timeSignature: string
  barSec: number
  projectCovers: boolean
  backingTracks: StyleRecipeBackingTrack[]
  current: {
    styleId: StyleId
    chordSource: StyleChordSource
    writeChords: boolean
    harmony: 'style' | StyleHarmonyMode
    compingDensity: number
    bassDensity: number
    drumDensity: number
  }
}

export interface StyleRecipeResult {
  title: string
  summary: string
  rationale: string
  next: string
  styleId: StyleId
  chordSource: StyleChordSource
  writeChords: boolean
  muteTrackIds: string[]
  harmony: 'style' | StyleHarmonyMode
  compingDensity: number
  bassDensity: number
  drumDensity: number
  warnings: string[]
}

export type StyleRecipeErrorCode = 'no-config' | 'request' | 'parse'

export class StyleRecipeError extends Error {
  code: StyleRecipeErrorCode
  constructor(message: string, code: StyleRecipeErrorCode) {
    super(message)
    this.name = 'StyleRecipeError'
    this.code = code
  }
}

const STYLE_RECIPE_SYSTEM_PROMPT = `你是 Mondo DAW 的风格改编导演。用户会给出源主旋律片段信息、可选的源曲其他 MIDI 声部、可用风格和一句需求。你要把这些信息综合成一份可执行的“风格配方”，而不是写音符、不是直接改工程。

你只能使用输入提供的确定性选项：
- styleId：必须是 STYLE_DEFS 里的 id（jazz / pop / bossa / funk）。
- chordSource：'auto' 表示从旋律自动配和声；'project' 表示使用工程和弦轨（只有 projectCovers=true 时才可选；否则必须选 'auto'）。
- writeChords：是否在应用时替换范围内的和弦轨。
- muteTrackIds：从 backingTracks 的 trackId 中选择需要在应用改编时静音的原伴奏/其他声部；只选你确信风格改编后应被替换的轨，不能编造 id；可以为空数组。
- harmony：'style' 跟随风格默认，'triads' 强制三和弦，'sevenths' 强制七和弦。
- compingDensity / bassDensity / drumDensity：0.3–1.0；需求“不要太满/留白/极简”就调低，“饱满/加厚”调高。
- title / summary / rationale / next：中文。rationale 要具体解释为什么选这个风格、和声、密度和哪些原伴奏静音；明确主旋律保持不变。

如果你认为用户要求与可用选项冲突，在 warnings 中简短说明，并在可选范围内给最接近的方案。不要输出空泛夸奖。

直接输出一个合法 JSON 对象；不要输出思考过程、分析、Markdown 代码块或额外文字。

JSON schema：
{
  "title": "方案短标题",
  "summary": "一句话整体想法",
  "rationale": "2-3 句具体理由",
  "next": "一句下一步可以试什么",
  "styleId": "bossa",
  "chordSource": "auto",
  "writeChords": true,
  "muteTrackIds": ["track_id"],
  "harmony": "style",
  "compingDensity": 0.75,
  "bassDensity": 0.85,
  "drumDensity": 0.8,
  "warnings": []
}`

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function clampDensity(value: unknown, fallback: number): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(0.3, Math.min(1, Math.round(n * 100) / 100))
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
  throw new StyleRecipeError(
    snippet ? `AI 返回的风格方案不是可识别的 JSON（开头：${snippet}）` : 'AI 返回的风格方案不是可识别的 JSON',
    'parse',
  )
}

export function parseStyleRecipe(text: string, input: StyleRecipeInput): StyleRecipeResult {
  const obj = asRecord(extractJson(text))
  if (!obj) throw new StyleRecipeError('AI 返回了空风格方案', 'parse')
  const warnings: string[] = []
  for (const w of Array.isArray(obj.warnings) ? obj.warnings : []) {
    const s = asString(w)
    if (s) warnings.push(s.slice(0, 240))
  }

  const styleIds = new Set(STYLE_DEFS.map((s) => s.id))
  const rawStyle = asString(obj.styleId)
  let styleId: StyleId
  if (styleIds.has(rawStyle as StyleId)) {
    styleId = rawStyle as StyleId
  } else {
    styleId = input.current.styleId
    warnings.push(`AI 选择了不支持的风格 ${rawStyle || '（空）'}，已回退到当前风格。`)
  }

  let chordSource: StyleChordSource = input.current.chordSource
  const rawChordSource = asString(obj.chordSource)
  if (rawChordSource === 'auto' || rawChordSource === 'project') {
    chordSource = rawChordSource
  }
  if (chordSource === 'project' && !input.projectCovers) {
    chordSource = 'auto'
    warnings.push('工程和弦轨未覆盖源片段范围，和声来源已改为自动配和声。')
  }

  const writeChords = typeof obj.writeChords === 'boolean' ? obj.writeChords : true

  const validBacking = new Map(input.backingTracks.map((t) => [t.trackId, t]))
  const muteTrackIds: string[] = []
  const rawMutes = Array.isArray(obj.muteTrackIds)
    ? obj.muteTrackIds
    : Array.isArray(obj.muteTracks)
      ? obj.muteTracks
      : []
  const unknownMutes: string[] = []
  for (const raw of rawMutes) {
    const id = asString(raw)
    if (!id) continue
    if (!validBacking.has(id)) {
      unknownMutes.push(id)
      continue
    }
    if (!muteTrackIds.includes(id)) muteTrackIds.push(id)
  }
  if (unknownMutes.length > 0) {
    warnings.push(`已忽略不存在于源声部列表的静音轨道：${unknownMutes.join('、')}`)
  }

  let harmony: 'style' | StyleHarmonyMode = 'style'
  const rawHarmony = asString(obj.harmony)
  if (rawHarmony === 'style' || rawHarmony === 'triads' || rawHarmony === 'sevenths') {
    harmony = rawHarmony
  }

  const compingDensity = clampDensity(obj.compingDensity, input.current.compingDensity)
  const bassDensity = clampDensity(obj.bassDensity, input.current.bassDensity)
  const drumDensity = clampDensity(obj.drumDensity, input.current.drumDensity)

  return {
    title: asString(obj.title) || 'AI 风格方案',
    summary: asString(obj.summary) || '一份基于当前源旋律的风格改编配方。',
    rationale: asString(obj.rationale) || 'AI 没有给出详细理由。',
    next: asString(obj.next) || '',
    styleId,
    chordSource,
    writeChords,
    muteTrackIds,
    harmony,
    compingDensity,
    bassDensity,
    drumDensity,
    warnings,
  }
}

export async function askStyleRecipe(input: StyleRecipeInput): Promise<StyleRecipeResult> {
  const intent = input.intent.trim()
  if (!intent) throw new StyleRecipeError('请先写一句风格需求', 'parse')
  const config = await window.mondo.aiGetConfig()
  if (!config.baseUrl || !config.model) {
    throw new StyleRecipeError('尚未配置模型接口地址和模型名称', 'no-config')
  }
  const payload = {
    intent,
    source: {
      name: input.sourceName,
      start: input.sourceStart,
      duration: input.sourceDuration,
      melodyLocked: true,
    },
    project: {
      tempo: input.tempo,
      timeSignature: input.timeSignature,
      barSec: input.barSec,
      chordTrackCoversSource: input.projectCovers,
    },
    styles: STYLE_DEFS.map((s) => ({
      id: s.id,
      name: s.name,
      subtitle: s.subtitle,
      description: s.description,
      defaultHarmony: s.harmony,
      comping: s.comping,
      bass: s.bass,
    })),
    backingTracks: input.backingTracks,
    current: input.current,
  }
  const requestId = `styleRecipe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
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
        if (!event.content?.trim()) fail(new StyleRecipeError('AI 返回了空风格方案', 'request'))
        else ok(event.content)
      } else if (event.type === 'error') {
        fail(new StyleRecipeError(event.message || 'AI 请求失败', 'request'))
      }
    })
    void window.mondo
      .aiChat({
        requestId,
        messages: [
          { role: 'system', content: STYLE_RECIPE_SYSTEM_PROMPT },
          { role: 'user', content: JSON.stringify(payload) },
        ],
        tools: [],
      })
      .then((accepted) => {
        if (!accepted) fail(new StyleRecipeError('模型请求未被主进程接受', 'request'))
      })
      .catch((err: unknown) => {
        fail(new StyleRecipeError(err instanceof Error ? err.message : String(err), 'request'))
      })
  })
  return parseStyleRecipe(content, input)
}
