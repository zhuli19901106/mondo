import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ERROR_LOG_MAX_BYTES,
  appendErrorRecord,
  errorLogFilePath,
  formatErrorDetail,
} from '../errorLog'

const tempDirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mondo-errorlog-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
})

describe('main error log (R0-Y)', () => {
  it('appends JSON Lines records with timestamp/kind/message/stack and extra fields', () => {
    const base = tempDir()
    const err = new Error('renderer crash probe')
    const path = appendErrorRecord(base, 'unhandledRejection', err, { phase: 'perf' })
    expect(path).toBe(errorLogFilePath(base))
    appendErrorRecord(base, 'render-child', 'plain detail')
    const lines = readFileSync(errorLogFilePath(base), 'utf8').trim().split('\n')
    expect(lines).toHaveLength(2)
    const first = JSON.parse(lines[0]!)
    expect(first.kind).toBe('unhandledRejection')
    expect(first.message).toBe('renderer crash probe')
    expect(first.phase).toBe('perf')
    expect(first.stack).toContain('renderer crash probe')
    expect(first.at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    const second = JSON.parse(lines[1]!)
    expect(second).toMatchObject({ kind: 'render-child', message: 'plain detail' })
    expect(formatErrorDetail({ code: 7 })).toEqual({ message: '{"code":7}' })
    expect(formatErrorDetail(42)).toEqual({ message: '42' })
  })

  it('rotates oversized log before appending and never throws on unwritable base', () => {
    const base = tempDir()
    const file = errorLogFilePath(base)
    mkdirSync(join(base, 'logs'), { recursive: true })
    writeFileSync(file, 'x'.repeat(ERROR_LOG_MAX_BYTES + 10), 'utf8')
    appendErrorRecord(base, 'after-rotate', 'fresh record')
    const lines = readFileSync(file, 'utf8').trim().split('\n')
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]!)).toMatchObject({
      kind: 'after-rotate',
      message: 'fresh record',
    })
    expect(JSON.parse(lines[0]!).at).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    // 把文件当目录的非法基路径：只返回 null，不抛出二次异常
    const blocker = join(base, 'not-a-dir')
    writeFileSync(blocker, 'x', 'utf8')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(appendErrorRecord(blocker, 'should-not-throw', 'x')).toBeNull()
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockRestore()
  })
})
