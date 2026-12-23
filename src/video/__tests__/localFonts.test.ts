import { describe, expect, it } from 'vitest'
import {
  addLocalFontEntry,
  activateLocalFont,
  deactivateLocalFont,
  inferFontFamilyFromFileName,
  isLocalFontActive,
  loadLocalFontEntries,
  LOCAL_FONTS_STORAGE_KEY,
  normalizeLocalFontEntries,
  removeLocalFontEntry,
  restoreLocalFontEntries,
  saveLocalFontEntries,
} from '../localFonts'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
  }
}

describe('R2-G3 local font resource library', () => {
  it('infers families, normalizes/dedupes registry entries and persists safely', () => {
    expect(inferFontFamilyFromFileName('C:\\Fonts\\my_custom-font.ttf')).toBe('My Custom Font')
    expect(inferFontFamilyFromFileName('arial.woff2')).toBe('Arial')
    expect(inferFontFamilyFromFileName('')).toBe('Local Font')
    const raw = [
      { filePath: 'C:/f/Arial.ttf', fileName: 'Arial.ttf', family: 'Arial', id: 'a' },
      { filePath: 'C:/f/Arial.ttf', fileName: 'Arial.ttf', family: 'Arial', id: 'dup' },
      { filePath: 'C:/f/blank.ttf' },
      null,
      { fileName: 'no-path.ttf' },
    ]
    const normalized = normalizeLocalFontEntries(raw)
    expect(normalized).toHaveLength(2)
    expect(normalized[0]).toMatchObject({ id: 'a', family: 'Arial' })
    expect(normalized[1]?.family).toBe('Blank')
    expect(normalizeLocalFontEntries('bad')).toEqual([])

    const storage = memoryStorage()
    saveLocalFontEntries(normalized, storage)
    expect(storage.getItem(LOCAL_FONTS_STORAGE_KEY)).toContain('Arial')
    expect(loadLocalFontEntries(storage)).toHaveLength(2)
    expect(loadLocalFontEntries(null)).toEqual([])
    const corrupt = { getItem: () => '{bad', setItem: () => undefined } as unknown as Pick<Storage, 'getItem'>
    expect(loadLocalFontEntries(corrupt)).toEqual([])
    const throwStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(() => saveLocalFontEntries(normalized, throwStorage)).not.toThrow()

    const added = addLocalFontEntry(normalized, {
      fileName: 'MyFont.otf',
      filePath: 'C:/f/MyFont.otf',
      now: 123,
    })
    expect(added.entry).toMatchObject({ family: 'MyFont', addedAt: 123 })
    expect(added.entries).toHaveLength(3)
    expect(addLocalFontEntry(added.entries, { fileName: 'MyFont.otf', filePath: 'C:/f/MyFont.otf' }).entry.id).toBe(
      added.entry.id,
    )
    expect(removeLocalFontEntry(added.entries, added.entry.id)).toHaveLength(2)
  })

  it('handles FontFace activation/restore without DOM safely', async () => {
    const entry = { id: 'f1', family: 'Test Font' }
    expect(isLocalFontActive('f1')).toBe(false)
    await expect(activateLocalFont(entry, new ArrayBuffer(8))).resolves.toBe(false)
    deactivateLocalFont('f1')
    expect(isLocalFontActive('f1')).toBe(false)
    await expect(restoreLocalFontEntries()).resolves.toBe(0)
    const api = { readFileBytes: async () => new ArrayBuffer(4) }
    await expect(restoreLocalFontEntries(api)).resolves.toBe(0)
  })
})
