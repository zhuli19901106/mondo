// 用户技能：~/.mondo/skills/<id>/SKILL.md
// 技能是“结构化上下文”，不是工具；加载后由助手注入系统提示。

import { ipcMain } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { SkillContent, SkillEntry } from '../../src/api/mondoApi'
import { mondoHomeDir } from './userStore'

interface ParsedSkill {
  meta: Record<string, string>
  body: string
}

function parseFrontmatter(raw: string): ParsedSkill {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw)
  if (!match) return { meta: {}, body: raw.trim() }
  const meta: Record<string, string> = {}
  let key = ''
  for (const line of match[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (kv) {
      key = kv[1]!
      meta[key] = kv[2]!.replace(/^>-?\s*$/, '').trim()
    } else if (key && line.trim()) {
      meta[key] = `${meta[key] ?? ''} ${line.trim()}`.trim()
    }
  }
  return { meta, body: raw.slice(match[0].length).trim() }
}

function skillsRoot(): string {
  return join(mondoHomeDir(), 'skills')
}

function validSkillId(id: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(id)
}

async function readSkillFile(id: string): Promise<{ entry: SkillEntry; content: string } | null> {
  if (!validSkillId(id)) return null
  const file = join(skillsRoot(), id, 'SKILL.md')
  try {
    const raw = await fs.readFile(file, 'utf8')
    const { meta, body } = parseFrontmatter(raw)
    const name = (meta.name || id).trim()
    const description = (meta.description || meta.summary || '').trim()
    return {
      entry: {
        id,
        name,
        description,
        ...(meta.summary ? { summary: meta.summary } : {}),
      },
      content: body,
    }
  } catch {
    return null
  }
}

export async function listSkills(): Promise<SkillEntry[]> {
  let dirs: import('node:fs').Dirent[] = []
  try {
    dirs = await fs.readdir(skillsRoot(), { withFileTypes: true })
  } catch {
    return []
  }
  const skills: SkillEntry[] = []
  for (const dir of dirs) {
    if (!dir.isDirectory() || dir.name.startsWith('.') || !validSkillId(dir.name)) continue
    const skill = await readSkillFile(dir.name)
    if (skill) skills.push(skill.entry)
  }
  skills.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  return skills
}

export async function readSkill(id: string): Promise<SkillContent | null> {
  const skill = await readSkillFile(id)
  if (!skill) return null
  return { ...skill.entry, content: skill.content }
}

export function registerSkillsIpc(): void {
  ipcMain.handle('skills:list', async () => listSkills())
  ipcMain.handle('skills:read', async (_event, id: string) => readSkill(id))
}
