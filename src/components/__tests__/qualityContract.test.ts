import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const SRC_ROOT = join(process.cwd(), 'src')
const ELECTRON_ROOT = join(process.cwd(), 'electron')

function walk(dir: string, exts: string[]): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue
      out.push(...walk(full, exts))
    } else if (
      exts.some((ext) => full.endsWith(ext)) &&
      !/\.test\.(ts|tsx)$/.test(full)
    ) {
      out.push(full)
    }
  }
  return out
}

const PRODUCT_FILES = () => [
  ...walk(SRC_ROOT, ['.ts', '.tsx']),
  ...walk(ELECTRON_ROOT, ['.ts', '.tsx']),
]

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split('\n').length
}

/**
 * R0.7 静默失败合同：
 * - 禁止空 catch（包括只有空块注释 `/* *\/` 的“看似有注释”写法）；
 * - 禁止 `.catch(() => undefined/null/false/true/0/'')` 或 `.catch(() => {})` 吞掉 Promise 拒绝。
 * 清理路径可以 catch，但必须有说明性注释或日志/状态反馈。
 */
describe('silent failure contract (R0.7)', () => {
  it('has no empty or empty-comment catch blocks in product source', () => {
    const offenders: string[] = []
    const emptyCatch = /catch\s*(?:\([^)]*\))?\s*\{\s*\}/g
    const emptyCommentCatch = /catch\s*(?:\([^)]*\))?\s*\{\s*\/\*\s*\*\/\s*\}/g
    for (const file of PRODUCT_FILES()) {
      const source = readFileSync(file, 'utf8')
      for (const re of [emptyCatch, emptyCommentCatch]) {
        re.lastIndex = 0
        let match: RegExpExecArray | null
        while ((match = re.exec(source))) {
          offenders.push(`${relative(process.cwd(), file)}:${lineOf(source, match.index)}`)
        }
      }
    }
    expect(offenders).toEqual([])
  })

  it('does not swallow promise rejections with bare arrow catch handlers', () => {
    const offenders: string[] = []
    const swallow =
      /\.catch\(\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)?\s*=>\s*(?:\{\s*\}|['"]['"]|undefined|null|false|true|0)\s*\)/g
    for (const file of PRODUCT_FILES()) {
      const source = readFileSync(file, 'utf8')
      for (const match of source.matchAll(swallow)) {
        offenders.push(
          `${relative(process.cwd(), file)}:${lineOf(source, match.index ?? 0)} ${match[0]}`,
        )
      }
    }
    expect(offenders).toEqual([])
  })
})

interface ButtonIssue {
  file: string
  line: number
  inner: string
}

function findOpeningEnd(source: string, start: number): number {
  let brace = 0
  let quote: string | null = null
  for (let i = start; i < source.length; i++) {
    const ch = source[i]
    if (quote) {
      if (ch === quote && source[i - 1] !== '\\') quote = null
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch
    } else if (ch === '{') {
      brace += 1
    } else if (ch === '}') {
      brace = Math.max(0, brace - 1)
    } else if (ch === '>' && brace === 0) {
      return i
    }
  }
  return -1
}

/**
 * R0.7 控件可访问性/提示合同：图标按钮（没有可见文字）必须带 title/aria-label/
 * aria-labelledby 或来自 CommandSummary 的 data-command-id，避免只剩无说明的符号。
 */
describe('icon button tooltip contract (R0.7)', () => {
  it('every icon-only button has title/aria-label or command metadata', () => {
    const uiRoots = ['components', 'views', 'performance', 'score'].map((dir) =>
      join(SRC_ROOT, dir),
    )
    const issues: ButtonIssue[] = []
    let scanned = 0
    for (const root of uiRoots) {
      for (const file of walk(root, ['.tsx'])) {
        const source = readFileSync(file, 'utf8')
        let cursor = 0
        while (true) {
          const start = source.indexOf('<button', cursor)
          if (start < 0) break
          const openEnd = findOpeningEnd(source, start + '<button'.length)
          if (openEnd < 0) break
          const close = source.indexOf('</button>', openEnd)
          if (close < 0) break
          cursor = close + '</button>'.length
          scanned += 1
          const attrs = source.slice(start + '<button'.length, openEnd)
          if (/title=|aria-label=|aria-labelledby=|data-command-id=/.test(attrs)) continue
          const inner = source.slice(openEnd + 1, close)
          const visible = inner
            .replace(/<[^>]*>/g, ' ')
            .replace(/\{[^{}]*\}/g, ' ')
            .replace(/&[a-z]+;/gi, ' ')
          if (/[A-Za-z\u4e00-\u9fff0-9]/.test(visible)) continue
          // 动态表达式可能提供文字内容（例如 {copied ? '已复制' : '复制'}）。
          if (/\{[^{}]*\}/.test(inner)) continue
          issues.push({
            file: relative(process.cwd(), file),
            line: lineOf(source, start),
            inner: inner.replace(/\s+/g, ' ').trim().slice(0, 60),
          })
        }
      }
    }
    expect(scanned).toBeGreaterThan(100)
    expect(issues).toEqual([])
  })
})
