// MusicXML 3.1 score-partwise 读写器（手写，零依赖）。
// 用浏览器内置 DOMParser / XMLSerializer 解析。
// 输出 / 输入：我们的 MidiNote 列表 + 简单 metadata。
//
// 受限范围：notes / divisions / tempo / time signature，不做 chord / beam / tie 还原。

import type { MidiNote as AppMidiNote } from './Clip'

export interface ParsedScore {
  parts: { id: string; name: string; notes: AppMidiNote[] }[]
  divisions: number
  tempoBpm: number
  timeSignature: { beats: number; beatType: number } | null
}

// ---------- 解析 ----------

export function parseMusicXml(xml: string): ParsedScore {
  const parser = new DOMParser()
  const doc = parser.parseFromString(xml, 'application/xml')
  const err = doc.querySelector('parsererror')
  if (err) throw new Error('MusicXML 解析失败: ' + err.textContent?.slice(0, 200))

  const scorePartwise = doc.querySelector('score-partwise')
  if (!scorePartwise) {
    // 兼容 score-timewise，但本版本不实现
    throw new Error('仅支持 score-partwise 格式')
  }

  // defaults
  let divisions = 1
  const partList = doc.querySelector('part-list')
  const partMeta = new Map<string, string>()
  if (partList) {
    for (const sp of Array.from(partList.querySelectorAll('score-part'))) {
      const id = sp.getAttribute('id') ?? ''
      const name = sp.querySelector('part-name')?.textContent ?? id
      partMeta.set(id, name)
    }
  }

  let tempoBpm = 120
  let timeSig: { beats: number; beatType: number } | null = null

  // 在所有 part 之外的第一个 measure（首拍）查找 tempo / time signature
  const firstPart = doc.querySelector('part')
  if (firstPart) {
    const firstMeasure = firstPart.querySelector('measure')
    if (firstMeasure) {
      const sound = firstMeasure.querySelector('sound[tempo]')
      if (sound) {
        const t = Number(sound.getAttribute('tempo'))
        if (Number.isFinite(t) && t > 0) tempoBpm = t
      }
      const divisionsEl = firstMeasure.querySelector('attributes > divisions')
      if (divisionsEl?.textContent) divisions = Math.max(1, Number(divisionsEl.textContent) | 0)

      const ts = firstMeasure.querySelector('attributes > time')
      if (ts) {
        const beats = Number(ts.querySelector('beats')?.textContent ?? 4)
        const beatType = Number(ts.querySelector('beat-type')?.textContent ?? 4)
        timeSig = { beats, beatType }
      }
    }
  }

  const secondsPerQuarter = 60 / tempoBpm
  const secondsPerDivision = secondsPerQuarter / divisions

  const parts: ParsedScore['parts'] = []
  for (const part of Array.from(doc.querySelectorAll('part'))) {
    const id = part.getAttribute('id') ?? ''
    const name = partMeta.get(id) ?? id
    const notes: AppMidiNote[] = []
    // 把每个 measure 内的 note 翻译成绝对 tick
    let measureTick = 0 // 当前小节开始 tick（divisions 单位）
    let idCounter = 0
    for (const measure of Array.from(part.querySelectorAll('measure'))) {
      let cursor = 0 // measure 内偏移（divisions 单位）
      for (const child of Array.from(measure.children)) {
        if (child.tagName === 'note') {
          const rest = child.querySelector('rest') !== null
          const duration = Number(child.querySelector('duration')?.textContent ?? 0)
          const pitchStep = child.querySelector('pitch > step')?.textContent
          const pitchOctave = Number(child.querySelector('pitch > octave')?.textContent ?? 0)
          const alter = Number(child.querySelector('pitch > alter')?.textContent ?? 0)
          if (!rest && pitchStep) {
            const pitch = stepToMidi(pitchStep, pitchOctave, alter)
            const velocity = 80
            notes.push({
              id: `n_${measureTick + cursor}_${pitch}_${idCounter++}`,
              pitch,
              velocity,
              startSec: (measureTick + cursor) * secondsPerDivision,
              durationSec: duration * secondsPerDivision,
            })
          }
          cursor += duration
        } else if (child.tagName === 'backup') {
          const duration = Number(child.querySelector('duration')?.textContent ?? 0)
          cursor -= duration
        } else if (child.tagName === 'forward') {
          const duration = Number(child.querySelector('duration')?.textContent ?? 0)
          cursor += duration
        }
      }
      // 假定每个 measure 占满 4 拍
      measureTick += divisions * (timeSig?.beats ?? 4)
    }
    parts.push({ id, name, notes })
  }

  return { parts, divisions, tempoBpm, timeSignature: timeSig }
}

function stepToMidi(step: string, octave: number, alter: number): number {
  const map: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }
  const base = map[step] ?? 0
  // MIDI note: C-1 = 0；C4 = 60
  return (octave + 1) * 12 + base + alter
}

// ---------- 写 ----------

export function buildMusicXml(input: {
  partName: string
  notes: AppMidiNote[]
  tempoBpm?: number
  divisions?: number
  beats?: number
  beatType?: number
}): string {
  const divisions = input.divisions ?? 480
  const tempoBpm = input.tempoBpm ?? 120
  const beats = input.beats ?? 4
  const beatType = input.beatType ?? 4

  const secondsPerDivision = 60 / tempoBpm / divisions

  // 按 1/4 拍 measure 切分
  const ticksPerMeasure = divisions * beats
  // 找最远 note 决定 measure 数
  const maxTick = input.notes.reduce(
    (acc, n) => Math.max(acc, Math.ceil((n.startSec + n.durationSec) / secondsPerDivision)),
    0,
  )
  const measureCount = Math.max(1, Math.ceil(maxTick / ticksPerMeasure))

  // 把 notes 索引：按 measure 分配
  const buckets: { cursor: number; notes: typeof input.notes }[] = []
  for (let i = 0; i < measureCount; i++) {
    buckets.push({ cursor: 0, notes: [] })
  }
  for (const n of input.notes) {
    const startTick = Math.round(n.startSec / secondsPerDivision)
    const measureIdx = Math.min(measureCount - 1, Math.floor(startTick / ticksPerMeasure))
    const inMeasure = startTick - measureIdx * ticksPerMeasure
    const dur = Math.max(1, Math.round(n.durationSec / secondsPerDivision))
    buckets[measureIdx]!.notes.push(n)
    // cursor 跟踪：单调递增
    buckets[measureIdx]!.cursor = Math.max(buckets[measureIdx]!.cursor, inMeasure + dur)
  }

  const measuresXml: string[] = []
  // 第一个 measure 带 attributes
  measuresXml.push(renderMeasure(0, divisions, beats, beatType, tempoBpm, buckets[0]!, secondsPerDivision, ticksPerMeasure, true))
  for (let i = 1; i < measureCount; i++) {
    measuresXml.push(renderMeasure(i, divisions, beats, beatType, tempoBpm, buckets[i]!, secondsPerDivision, ticksPerMeasure, false))
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <part-list>
    <score-part id="P1">
      <part-name>${escapeXml(input.partName)}</part-name>
    </score-part>
  </part-list>
  <part id="P1">
${measuresXml.join('\n')}
  </part>
</score-partwise>`
}

function renderMeasure(
  idx: number,
  divisions: number,
  beats: number,
  beatType: number,
  tempoBpm: number,
  bucket: { cursor: number; notes: { id: string; pitch: number; velocity: number; startSec: number; durationSec: number }[] },
  secondsPerDivision: number,
  ticksPerMeasure: number,
  withAttributes: boolean,
): string {
  const lines: string[] = []
  lines.push(`    <measure number="${idx + 1}">`)
  if (withAttributes) {
    lines.push('      <attributes>')
    lines.push(`        <divisions>${divisions}</divisions>`)
    lines.push(`        <key><fifths>0</fifths></key>`)
    lines.push(`        <time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>`)
    lines.push('        <clef><sign>G</sign><line>2</line></clef>')
    lines.push('      </attributes>')
    lines.push(`      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${tempoBpm}</per-minute></metronome></direction-type><sound tempo="${tempoBpm}"/></direction>`)
  }

  // 把 note 排序并按 startTick 在 measure 内输出
  const sorted = [...bucket.notes].sort((a, b) => a.startSec - b.startSec)
  let cursorTick = 0
  for (const n of sorted) {
    const startTick = Math.round(n.startSec / secondsPerDivision) - idx * ticksPerMeasure
    const dur = Math.max(1, Math.round(n.durationSec / secondsPerDivision))
    if (startTick > cursorTick) {
      lines.push(`      <forward><duration>${startTick - cursorTick}</duration></forward>`)
    }
    lines.push(`      <note><pitch><step>${midiToStep(n.pitch).step}</step>${midiToStep(n.pitch).alter ? `<alter>${midiToStep(n.pitch).alter}</alter>` : ''}<octave>${midiToStep(n.pitch).octave}</octave></pitch><duration>${dur}</duration><type>quarter</type><velocity>${n.velocity}</velocity></note>`)
    cursorTick = startTick + dur
  }
  // 收尾：把 measure 补满
  if (cursorTick < ticksPerMeasure) {
    lines.push(`      <note><rest/><duration>${ticksPerMeasure - cursorTick}</duration><type>measure</type></note>`)
  }
  lines.push('    </measure>')
  return lines.join('\n')
}

function midiToStep(midi: number): { step: string; octave: number; alter: number } {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
  const octave = Math.floor(midi / 12) - 1
  const pc = ((midi % 12) + 12) % 12
  const isSharp = pc !== 0 && pc !== 2 && pc !== 4 && pc !== 5 && pc !== 7 && pc !== 9 && pc !== 11
  if (!isSharp) {
    return { step: names[pc]!, octave, alter: 0 }
  }
  // 用 # 升号拼回去
  const map: Record<number, [string, number]> = {
    1: ['C', 1], 3: ['D', 1], 6: ['F', 1], 8: ['G', 1], 10: ['A', 1],
  }
  const [step, alter] = map[pc] ?? ['C', 0]
  return { step, octave, alter }
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}
