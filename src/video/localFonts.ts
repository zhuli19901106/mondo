// R2-G3：本地字体资源管理（登记本地字体文件、FontFace 加载/移除、本地注册表持久化）
export interface LocalFontEntry {
  id: string
  family: string
  fileName: string
  filePath: string
  addedAt: number
}

export const LOCAL_FONTS_STORAGE_KEY = 'mondo.localFonts.v1'

const loadedFaces = new Map<string, FontFace>()

function cleanText(value: unknown, max = 200): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().slice(0, max)
  return trimmed || undefined
}

export function inferFontFamilyFromFileName(fileName: string): string {
  const base = (fileName.split(/[\\/]/).pop() ?? fileName).replace(/\.[^.]+$/, '')
  const words = base
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
  return (words.join(' ') || 'Local Font').slice(0, 80)
}

export function normalizeLocalFontEntries(raw: unknown): LocalFontEntry[] {
  if (!Array.isArray(raw)) return []
  const out: LocalFontEntry[] = []
  const seenIds = new Set<string>()
  const seenFamilyFile = new Set<string>()
  raw.forEach((item, index) => {
    if (out.length >= 64) return
    const rec = item && typeof item === 'object' ? (item as Record<string, unknown>) : {}
    const filePath = cleanText(rec.filePath, 1024)
    const fileName = cleanText(rec.fileName, 260) ?? (filePath ? filePath.split(/[\\/]/).pop() : undefined)
    if (!filePath || !fileName) return
    const family =
      cleanText(rec.family, 80) ?? inferFontFamilyFromFileName(fileName)
    const key = `${family.toLowerCase()}|${filePath.toLowerCase()}`
    if (seenFamilyFile.has(key)) return
    seenFamilyFile.add(key)
    let id = cleanText(rec.id, 120) ?? `font_${index + 1}_${Date.now().toString(36)}`
    let suffix = 2
    while (seenIds.has(id)) {
      id = `${id}_${suffix}`
      suffix += 1
    }
    seenIds.add(id)
    const addedAt =
      typeof rec.addedAt === 'number' && Number.isFinite(rec.addedAt) ? rec.addedAt : Date.now()
    out.push({ id, family, fileName, filePath, addedAt })
  })
  return out
}

export function loadLocalFontEntries(
  storage?: Pick<Storage, 'getItem'> | null,
): LocalFontEntry[] {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
  if (!store) return []
  try {
    const raw = store.getItem(LOCAL_FONTS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    const list = Array.isArray(parsed) ? parsed : (parsed as { fonts?: unknown })?.fonts
    return normalizeLocalFontEntries(list)
  } catch {
    return []
  }
}

export function saveLocalFontEntries(
  entries: readonly LocalFontEntry[],
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null)
  if (!store) return
  try {
    store.setItem(
      LOCAL_FONTS_STORAGE_KEY,
      JSON.stringify({ version: 1, fonts: normalizeLocalFontEntries(entries) }),
    )
  } catch {
    // 存储不可用时不阻断当前会话字体操作
  }
}

export function addLocalFontEntry(
  entries: readonly LocalFontEntry[],
  input: { fileName: string; filePath: string; family?: string; now?: number; id?: string },
): { entries: LocalFontEntry[]; entry: LocalFontEntry } {
  const current = normalizeLocalFontEntries(entries)
  const fileName = cleanText(input.fileName, 260) ?? input.filePath.split(/[\\/]/).pop() ?? 'font'
  const family = cleanText(input.family, 80) ?? inferFontFamilyFromFileName(fileName)
  const existing = current.find(
    (item) =>
      item.family.toLowerCase() === family.toLowerCase() &&
      item.filePath.toLowerCase() === input.filePath.toLowerCase(),
  )
  if (existing) return { entries: current, entry: existing }
  const now = input.now ?? Date.now()
  let id = cleanText(input.id, 120) ?? `font_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  while (current.some((item) => item.id === id)) {
    id = `${id}_${Math.random().toString(36).slice(2, 5)}`
  }
  const entry: LocalFontEntry = {
    id,
    family,
    fileName,
    filePath: input.filePath,
    addedAt: now,
  }
  return { entries: [...current, entry].slice(-64), entry }
}

export function removeLocalFontEntry(
  entries: readonly LocalFontEntry[],
  entryId: string,
): LocalFontEntry[] {
  return normalizeLocalFontEntries(entries).filter((item) => item.id !== entryId)
}

export function isLocalFontActive(entryId: string): boolean {
  return loadedFaces.has(entryId)
}

export async function activateLocalFont(
  entry: Pick<LocalFontEntry, 'id' | 'family'>,
  bytes: ArrayBuffer,
): Promise<boolean> {
  if (typeof FontFace === 'undefined') return false
  if (typeof document === 'undefined' || !document.fonts) return false
  const existing = loadedFaces.get(entry.id)
  if (existing) {
    try {
      document.fonts.delete(existing)
    } catch {
      // ignore
    }
    loadedFaces.delete(entry.id)
  }
  const face = new FontFace(entry.family, bytes)
  const loaded = await face.load()
  document.fonts.add(loaded)
  loadedFaces.set(entry.id, loaded)
  return true
}

export function deactivateLocalFont(entryId: string): void {
  const face = loadedFaces.get(entryId)
  if (face && typeof document !== 'undefined' && document.fonts) {
    try {
      document.fonts.delete(face)
    } catch {
      // ignore
    }
  }
  loadedFaces.delete(entryId)
}

export async function restoreLocalFontEntries(api?: {
  readFileBytes?: (filePath: string) => Promise<ArrayBuffer>
}): Promise<number> {
  const entries = loadLocalFontEntries()
  if (!api?.readFileBytes || entries.length === 0) return 0
  let restored = 0
  for (const entry of entries) {
    if (loadedFaces.has(entry.id)) continue
    try {
      const bytes = await api.readFileBytes(entry.filePath)
      if (await activateLocalFont(entry, bytes)) restored += 1
    } catch {
      // 字体文件移动/缺失时跳过，保留注册表条目供 UI 提示
    }
  }
  return restored
}
