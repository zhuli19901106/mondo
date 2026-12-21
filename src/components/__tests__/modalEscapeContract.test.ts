import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = join(process.cwd(), 'src')

function walk(dir: string): string[] {
  const entries: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue
      entries.push(...walk(full))
    } else if (full.endsWith('.tsx') || full.endsWith('.ts')) {
      entries.push(full)
    }
  }
  return entries
}

/**
 * R0.7 合同测试：任何实际渲染 `className="modal-backdrop"` 的组件都必须提供
 * Esc 关闭路径（useEscapeKey 钩子或显式 keydown Escape 监听），
 * 防止新增弹窗再次退回“只能点鼠标/背景关闭”。
 */
describe('modal Escape contract (R0.7)', () => {
  it('every modal-backdrop component handles Escape', () => {
    const offenders: Array<{ file: string; reason: string }> = []
    let modalFiles = 0

    for (const file of walk(ROOT)) {
      const source = readFileSync(file, 'utf8')
      if (!source.includes('className="modal-backdrop"')) continue
      modalFiles += 1
      const hasHook = /useEscapeKey\s*\(/.test(source)
      const hasKeyListener = /Escape/.test(source) && /keydown|onKeyDown/.test(source)
      if (!hasHook && !hasKeyListener) {
        offenders.push({ file: relative(process.cwd(), file), reason: 'no Escape handler' })
      }
    }

    expect(modalFiles).toBeGreaterThanOrEqual(16)
    expect(offenders).toEqual([])
  })

  it('every modal-backdrop component wires shared modal focus management', () => {
    const offenders: string[] = []
    for (const file of walk(ROOT)) {
      const source = readFileSync(file, 'utf8')
      if (!source.includes('className="modal-backdrop"')) continue
      if (!/useModalFocus\s*\(/.test(source)) {
        offenders.push(relative(process.cwd(), file))
      }
    }
    expect(offenders).toEqual([])
  })

  it('does not use blocking window.alert/window.confirm in UI source', () => {
    const offenders: string[] = []
    for (const file of walk(ROOT)) {
      const source = readFileSync(file, 'utf8')
      if (/window\.(?:alert|confirm)\s*\(/.test(source)) {
        offenders.push(relative(process.cwd(), file))
      }
    }
    expect(offenders).toEqual([])
  })
})
