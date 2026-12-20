// MusicXML 3.1 score-partwise ↔ ScoreDocument 适配器（A2）。
// - parse: 保留 part/attributes(divisions/time/key/clef/staves)、notes/rests/chord/tie/backup/forward、
//   direction tempo/dynamics、articulation/lyric、简单反复 barline
// - build: 从 ScoreDocument 写出多 part MusicXML（关键符号字段与声部/和弦/连音/力度/奏法/歌词/反复）
// - .mxl：由 mxl.ts 解包/打包；parseMusicXmlData 自动识别 XML / MXL 字节
// 不修改工程 schema；旧 src/audio/musicXml.ts 作为兼容壳转调本适配器。

import { genId, type MidiNote } from '../audio/Clip'
import {
  createScoreDocument,
  createScoreEvent,
  createScorePart,
  createScoreStaff,
  createScoreVoice,
  normalizeScoreRepeats,
  type PitchSpelling,
  type PitchStep,
  type ScoreArticulation,
  type ScoreClef,
  type ScoreDocument,
  type ScoreDynamic,
  type ScoreEvent,
  type ScorePart,
  type ScoreRepeat,
  type ScoreStaff,
  type ScoreTie,
} from './model'
import {
  DEFAULT_PPQ,
  normalizeKeySigMap,
  normalizePpq,
  normalizeTempoMap,
  normalizeTimeSigMap,
  normalizeTimeSignature,
  ticksPerBar,
  timeSignatureAtTick,
  type KeySigPoint,
  type TempoPoint,
  type TimeSigPoint,
} from './time'
import { keySignatureAlters, spellPitch } from './spell'
import {
  childElement,
  childElements,
  childText,
  descendantElement,
  descendantElements,
  escapeXmlAttr,
  escapeXmlText,
  parseXmlDocument,
  type XmlElement,
} from './xml'
import { parseMxlBytes } from './mxl'

const STEP_TO_PC: Record<PitchStep, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
}

const DYNAMIC_TAGS: ReadonlySet<string> = new Set(['pp', 'p', 'mp', 'mf', 'f', 'ff'])
const MAX_MEASURES_GUARD = 10000

function parseNumberText(text: string | undefined): number | null {
  if (text === undefined) return null
  const trimmed = text.trim()
  if (!trimmed) return null
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : null
}

function parseClefElement(el: XmlElement | undefined): ScoreClef {
  if (!el) return 'treble'
  const sign = (childText(el, 'sign') ?? '').trim().toUpperCase()
  if (sign === 'F') return 'bass'
  if (sign === 'C') return 'alto'
  if (sign === 'PERCUSSION' || sign === 'PERC') return 'percussion'
  if (sign === 'G' || sign === 'TAB' || sign === '') return 'treble'
  return 'treble'
}

function parsePitchElement(
  pitchEl: XmlElement | undefined,
): { pitch: number; spelling: PitchSpelling } | null {
  if (!pitchEl) return null
  const stepRaw = (childText(pitchEl, 'step') ?? '').trim().toUpperCase()
  if (!(stepRaw in STEP_TO_PC)) return null
  const step = stepRaw as PitchStep
  const octaveRaw = parseNumberText(childText(pitchEl, 'octave'))
  if (octaveRaw === null) return null
  const octave = Math.max(-1, Math.min(9, Math.round(octaveRaw)))
  const alterRaw = parseNumberText(childText(pitchEl, 'alter')) ?? 0
  const alter = Math.max(-2, Math.min(2, Math.round(alterRaw)))
  const rawPitch = (octave + 1) * 12 + STEP_TO_PC[step] + alter
  const pitch = Math.max(0, Math.min(127, rawPitch))
  return { pitch, spelling: { step, alter, octave } }
}

function parseTieFromNote(noteEl: XmlElement): ScoreTie | undefined {
  const types = new Set<string>()
  for (const tieEl of childElements(noteEl, 'tie')) {
    const type = (tieEl.attrs['type'] ?? '').trim().toLowerCase()
    if (type) types.add(type)
  }
  for (const tiedEl of descendantElements(noteEl, 'tied')) {
    const type = (tiedEl.attrs['type'] ?? '').trim().toLowerCase()
    if (type) types.add(type)
  }
  if (types.has('stop') && types.has('start')) return 'continue'
  if (types.has('start')) return 'start'
  if (types.has('stop')) return 'stop'
  return undefined
}

function parseArticulationFromNote(noteEl: XmlElement): ScoreArticulation | undefined {
  const articulations = descendantElements(noteEl, 'articulations')
  let found: ScoreArticulation | undefined
  for (const articulationsEl of articulations) {
    for (const child of articulationsEl.children) {
      if (child.name === 'accent' || child.name === 'strong-accent') {
        found = 'accent'
        break
      }
      if (child.name === 'staccato' || child.name === 'staccatissimo') {
        if (!found) found = 'staccato'
      } else if (child.name === 'tenuto') {
        if (!found) found = 'tenuto'
      }
    }
    if (found === 'accent') break
  }
  if (found) return found
  for (const slurEl of descendantElements(noteEl, 'slur')) {
    if ((slurEl.attrs['type'] ?? '').toLowerCase() === 'start') return 'legato'
  }
  return undefined
}

function parseLyricFromNote(noteEl: XmlElement): string | undefined {
  for (const lyricEl of childElements(noteEl, 'lyric')) {
    const text = (childText(lyricEl, 'text') ?? lyricEl.text).trim()
    if (text) return text
  }
  return undefined
}

function parseDynamicFromDirection(directionEl: XmlElement): ScoreDynamic | null {
  for (const dynamicsEl of descendantElements(directionEl, 'dynamics')) {
    for (const child of dynamicsEl.children) {
      if (DYNAMIC_TAGS.has(child.name)) return child.name as ScoreDynamic
    }
  }
  return null
}

function parseTempoFromDirection(directionEl: XmlElement): number | null {
  const sounds = descendantElements(directionEl, 'sound')
  for (const sound of sounds) {
    const tempo = parseNumberText(sound.attrs['tempo'])
    if (tempo !== null && tempo > 0) return tempo
  }
  const perMinute = descendantElement(directionEl, 'per-minute')
  const value = parseNumberText(perMinute?.text)
  if (value !== null && value > 0) return value
  return null
}

function parseDirectionStaff(directionEl: XmlElement): number {
  const staffText = childText(directionEl, 'staff')
  const staffNum = parseNumberText(staffText)
  if (staffNum === null) return 0
  return Math.max(0, Math.round(staffNum) - 1)
}

export interface ParseMusicXmlOptions {
  ppq?: number
  title?: string
  composer?: string
}

interface PendingBackwardRepeat {
  times: number
}

/**
 * MusicXML score-partwise → ScoreDocument。
 * ppq 统一为输出 tick 分辨率（默认 960），原 divisions 仅用于时间换算。
 */
export function parseMusicXmlToScore(
  xml: string,
  options: ParseMusicXmlOptions = {},
): ScoreDocument {
  let root: XmlElement
  try {
    root = parseXmlDocument(xml)
  } catch (err) {
    throw new Error(
      `MusicXML 解析失败：${err instanceof Error ? err.message : String(err)}`,
    )
  }
  if (root.name === 'score-timewise') {
    throw new Error('仅支持 score-partwise 格式（score-timewise 暂不支持）')
  }
  if (root.name !== 'score-partwise') {
    throw new Error(`不支持的 MusicXML 根元素：${root.name}（需要 score-partwise）`)
  }

  const ppq = normalizePpq(options.ppq ?? DEFAULT_PPQ)
  const work = childElement(root, 'work')
  const metadataTitle =
    options.title ??
    (childText(work, 'work-title') ||
      childText(root, 'movement-title') ||
      undefined)
  let metadataComposer = options.composer
  const identification = childElement(root, 'identification')
  if (!metadataComposer && identification) {
    for (const creator of childElements(identification, 'creator')) {
      if ((creator.attrs['type'] ?? '').toLowerCase() === 'composer') {
        const name = creator.text.trim()
        if (name) {
          metadataComposer = name
          break
        }
      }
    }
  }

  const partMeta = new Map<string, string>()
  const partList = childElement(root, 'part-list')
  for (const scorePart of childElements(partList, 'score-part')) {
    const id = scorePart.attrs['id'] ?? ''
    if (!id) continue
    const name = (childText(scorePart, 'part-name') ?? id).trim() || id
    partMeta.set(id, name)
  }

  const tempoPoints: TempoPoint[] = []
  const timePoints: TimeSigPoint[] = []
  const keyPoints: KeySigPoint[] = []
  const repeats: ScoreRepeat[] = []
  const parts: ScorePart[] = []

  const recordTempo = (tick: number, bpm: number, priority: boolean) => {
    if (!Number.isFinite(bpm) || bpm <= 0) return
    const existing = tempoPoints.findIndex((point) => point.tick === tick)
    if (existing >= 0) {
      if (priority) tempoPoints[existing] = { tick, bpm }
    } else {
      tempoPoints.push({ tick, bpm })
    }
  }

  const partNodes = childElements(root, 'part')
  for (let partIndex = 0; partIndex < partNodes.length; partIndex += 1) {
    const partEl = partNodes[partIndex]!
    const partId = partEl.attrs['id'] ?? `P${partIndex + 1}`
    const partName = partMeta.get(partId) ?? partId
    const isFirstGlobalPart = partIndex === 0

    let divisions = 1
    let currentTimeSig = { beats: 4, beatType: 4 }
    let measureStartTick = 0
    let forwardRepeatStartTick: number | null = null
    let staffCount = 1
    const clefs = new Map<number, ScoreClef>()
    const dynamicByStaff = new Map<number, ScoreDynamic>()
    const events: ScoreEvent[] = []

    for (const measureEl of childElements(partEl, 'measure')) {
      let cursorUnits = 0
      let maxCursorUnits = 0
      let lastNoteStartUnits = 0
      let pendingBackwardRepeat: PendingBackwardRepeat | null = null

      for (const child of measureEl.children) {
        if (child.name === 'attributes') {
          const divisionsText = childText(child, 'divisions')
          const divisionsValue = parseNumberText(divisionsText)
          if (divisionsValue !== null) {
            divisions = Math.max(1, Math.round(divisionsValue))
          }

          if (isFirstGlobalPart) {
            for (const keyEl of childElements(child, 'key')) {
              const fifthsValue = parseNumberText(childText(keyEl, 'fifths'))
              if (fifthsValue === null) continue
              const fifths = Math.max(-7, Math.min(7, Math.round(fifthsValue)))
              const modeText = (childText(keyEl, 'mode') ?? '').trim().toLowerCase()
              const mode = modeText === 'minor' ? 'minor' : 'major'
              const existing = keyPoints.findIndex((point) => point.tick === measureStartTick)
              const point: KeySigPoint = { tick: measureStartTick, fifths, mode }
              if (existing >= 0) keyPoints[existing] = point
              else keyPoints.push(point)
              break
            }
          }

          const timeEl = childElement(child, 'time')
          if (timeEl) {
            const beatsValue = parseNumberText(childText(timeEl, 'beats'))
            const beatTypeValue = parseNumberText(childText(timeEl, 'beat-type'))
            if (beatsValue !== null && beatTypeValue !== null) {
              currentTimeSig = normalizeTimeSignature(
                beatsValue,
                beatTypeValue,
                currentTimeSig,
              )
              if (isFirstGlobalPart) {
                const existing = timePoints.findIndex((point) => point.tick === measureStartTick)
                const point: TimeSigPoint = {
                  tick: measureStartTick,
                  beats: currentTimeSig.beats,
                  beatType: currentTimeSig.beatType,
                }
                if (existing >= 0) timePoints[existing] = point
                else timePoints.push(point)
              }
            }
          }

          const stavesValue = parseNumberText(childText(child, 'staves'))
          if (stavesValue !== null) {
            staffCount = Math.max(staffCount, Math.max(1, Math.min(16, Math.round(stavesValue))))
          }
          for (const clefEl of childElements(child, 'clef')) {
            const numberValue = parseNumberText(clefEl.attrs['number'] ?? '1')
            const staffIdx =
              numberValue !== null && numberValue > 0 ? Math.round(numberValue) - 1 : 0
            const idx = Math.max(0, Math.min(15, staffIdx))
            clefs.set(idx, parseClefElement(clefEl))
            staffCount = Math.max(staffCount, idx + 1)
          }
          continue
        }

        if (child.name === 'direction') {
          const offsetUnits = parseNumberText(childText(child, 'offset')) ?? 0
          const directionTick =
            measureStartTick + Math.round(((cursorUnits + offsetUnits) * ppq) / divisions)
          const tempo = parseTempoFromDirection(child)
          if (tempo !== null) recordTempo(directionTick, tempo, isFirstGlobalPart)
          const dynamic = parseDynamicFromDirection(child)
          if (dynamic) {
            const staffIndex = parseDirectionStaff(child)
            dynamicByStaff.set(staffIndex, dynamic)
          }
          continue
        }

        if (child.name === 'sound') {
          const tempo = parseNumberText(child.attrs['tempo'])
          if (tempo !== null && tempo > 0) {
            const tick = measureStartTick + Math.round((cursorUnits * ppq) / divisions)
            recordTempo(tick, tempo, isFirstGlobalPart)
          }
          continue
        }

        if (child.name === 'barline') {
          if (!isFirstGlobalPart) continue
          for (const repeatEl of childElements(child, 'repeat')) {
            const direction = (repeatEl.attrs['direction'] ?? '').trim().toLowerCase()
            const timesValue = parseNumberText(repeatEl.attrs['times'])
            const times = Math.max(2, Math.min(64, Math.round(timesValue ?? 2)))
            if (direction === 'forward') {
              forwardRepeatStartTick = measureStartTick
            } else if (direction === 'backward') {
              pendingBackwardRepeat = { times }
            }
          }
          continue
        }

        if (child.name === 'backup') {
          const durationUnits = parseNumberText(childText(child, 'duration')) ?? 0
          cursorUnits = Math.max(0, cursorUnits - Math.max(0, durationUnits))
          continue
        }

        if (child.name === 'forward') {
          const durationUnits = parseNumberText(childText(child, 'duration')) ?? 0
          cursorUnits += Math.max(0, durationUnits)
          maxCursorUnits = Math.max(maxCursorUnits, cursorUnits)
          continue
        }

        if (child.name === 'note') {
          if (childElement(child, 'grace')) continue
          const durationUnits = parseNumberText(childText(child, 'duration'))
          if (durationUnits === null || durationUnits < 0) continue
          const isChord = childElement(child, 'chord') !== undefined
          const isRest = childElement(child, 'rest') !== undefined
          const voiceNum = parseNumberText(childText(child, 'voice')) ?? 1
          const voice = Math.max(0, Math.round(voiceNum) - 1)
          const staffNum = parseNumberText(childText(child, 'staff')) ?? 1
          const staff = Math.max(0, Math.min(15, Math.round(staffNum) - 1))
          staffCount = Math.max(staffCount, staff + 1)

          const onsetUnits = isChord ? lastNoteStartUnits : cursorUnits
          const tick =
            measureStartTick + Math.round((onsetUnits * ppq) / divisions)
          const durationTicks = Math.max(
            1,
            Math.round((durationUnits * ppq) / divisions),
          )
          if (!isChord) {
            lastNoteStartUnits = cursorUnits
            cursorUnits += durationUnits
            maxCursorUnits = Math.max(maxCursorUnits, cursorUnits)
          }
          if (isRest) continue
          const pitchInfo = parsePitchElement(childElement(child, 'pitch'))
          if (!pitchInfo) continue

          const velocityValue = parseNumberText(childText(child, 'velocity'))
          const tie = parseTieFromNote(child)
          const articulation = parseArticulationFromNote(child)
          const lyric = parseLyricFromNote(child)
          const dynamic = dynamicByStaff.get(staff)
          const event = createScoreEvent({
            tick,
            durationTicks,
            pitch: pitchInfo.pitch,
            voice,
            staff,
            velocity: velocityValue === null ? undefined : velocityValue,
            spelling: pitchInfo.spelling,
            articulation,
            dynamic,
            tie,
            lyric,
            provenance: 'musicxml',
          })
          events.push(event)
        }
      }

      const fallbackBarTicks = ticksPerBar(ppq, currentTimeSig)
      let measureTicks =
        maxCursorUnits > 0
          ? Math.round((maxCursorUnits * ppq) / divisions)
          : fallbackBarTicks
      if (!Number.isFinite(measureTicks) || measureTicks <= 0) {
        measureTicks = fallbackBarTicks
      }
      const measureEndTick = measureStartTick + measureTicks
      if (isFirstGlobalPart && pendingBackwardRepeat) {
        const start = forwardRepeatStartTick ?? 0
        if (measureEndTick > start) {
          repeats.push({
            startTick: start,
            endTick: measureEndTick,
            times: pendingBackwardRepeat.times,
          })
        }
        forwardRepeatStartTick = null
      }
      measureStartTick = measureEndTick
    }

    const staveCount = Math.max(1, staffCount)
    const staves: ScoreStaff[] = []
    for (let staffIndex = 0; staffIndex < staveCount; staffIndex += 1) {
      const staffEvents = events.filter((event) => event.staff === staffIndex)
      const voiceNumbers = Array.from(new Set(staffEvents.map((event) => event.voice))).sort(
        (a, b) => a - b,
      )
      if (voiceNumbers.length === 0) voiceNumbers.push(0)
      const voices = voiceNumbers.map((voiceNumber) => {
        const voiceEvents = staffEvents
          .filter((event) => event.voice === voiceNumber)
          .sort(
            (a, b) =>
              a.tick - b.tick ||
              a.pitch - b.pitch ||
              a.durationTicks - b.durationTicks,
          )
        return createScoreVoice(`${partId}_s${staffIndex + 1}_v${voiceNumber + 1}`, voiceEvents)
      })
      staves.push(
        createScoreStaff(clefs.get(staffIndex) ?? 'treble', {
          id: `${partId}_staff_${staffIndex + 1}`,
          voices,
        }),
      )
    }
    parts.push(
      createScorePart(partName, {
        id: partId,
        staves,
      }),
    )
  }

  const sortedTempo = tempoPoints.slice().sort((a, b) => a.tick - b.tick)
  const firstTempoBpm =
    sortedTempo.find((point) => point.tick === 0)?.bpm ??
    sortedTempo[0]?.bpm ??
    120
  const sortedTime = timePoints.slice().sort((a, b) => a.tick - b.tick)
  const firstTime = sortedTime[0] ?? { beats: 4, beatType: 4 }
  const sortedKey = keyPoints.slice().sort((a, b) => a.tick - b.tick)
  const firstKey = sortedKey[0] ?? { fifths: 0, mode: 'major' as const }

  const doc = createScoreDocument({
    id: genId('score'),
    ppq,
    tempoBpm: firstTempoBpm,
    timeSignature: '4/4',
    keyFifths: firstKey.fifths,
    keyMode: firstKey.mode === 'minor' ? 'minor' : 'major',
    title: metadataTitle,
    composer: metadataComposer,
    parts,
    repeats,
  })
  doc.tempoMap = normalizeTempoMap(sortedTempo, firstTempoBpm)
  doc.timeSigMap = normalizeTimeSigMap(sortedTime, {
    beats: firstTime.beats,
    beatType: firstTime.beatType,
  })
  doc.keySignatures = normalizeKeySigMap(sortedKey, {
    fifths: firstKey.fifths,
    mode: firstKey.mode === 'minor' ? 'minor' : 'major',
  })
  return doc
}

export interface BuildMusicXmlOptions {
  /** 输出 divisions（每四分音符 tick）；默认使用 score.ppq */
  divisions?: number
  title?: string
  composer?: string
  partName?: string
}

function clefToXml(clef: ScoreClef): { sign: string; line: number } {
  switch (clef) {
    case 'bass':
      return { sign: 'F', line: 4 }
    case 'alto':
      return { sign: 'C', line: 3 }
    case 'percussion':
      return { sign: 'percussion', line: 2 }
    case 'jianpu':
    case 'treble':
    default:
      return { sign: 'G', line: 2 }
  }
}

function durationToType(ticks: number, ppq: number): string {
  const ratio = ticks / Math.max(1, ppq)
  if (ratio >= 3.5) return 'whole'
  if (ratio >= 1.75) return 'half'
  if (ratio >= 0.875) return 'quarter'
  if (ratio >= 0.4375) return 'eighth'
  if (ratio >= 0.21875) return '16th'
  if (ratio >= 0.109375) return '32nd'
  return '64th'
}

function buildMeasureSpans(
  ppq: number,
  timeSigMap: TimeSigPoint[],
  maxTick: number,
): Array<{ startTick: number; endTick: number }> {
  const spans: Array<{ startTick: number; endTick: number }> = []
  const target = Math.max(1, Math.round(maxTick))
  let cursor = 0
  let guard = 0
  while (cursor < target || spans.length === 0) {
    const sig = timeSignatureAtTick(cursor, timeSigMap)
    let end = cursor + Math.max(1, ticksPerBar(ppq, sig))
    const nextChange = timeSigMap.find((point) => point.tick > cursor)
    if (nextChange && nextChange.tick < end) end = nextChange.tick
    if (end <= cursor) end = cursor + Math.max(1, ticksPerBar(ppq, sig))
    spans.push({ startTick: cursor, endTick: end })
    cursor = end
    guard += 1
    if (guard >= MAX_MEASURES_GUARD) break
  }
  return spans
}

interface SegmentEvent {
  tick: number
  durationTicks: number
  pitch: number
  voice: number
  staff: number
  spelling?: PitchSpelling
  dynamic?: ScoreDynamic
  articulation?: ScoreArticulation
  tie?: ScoreTie
  lyric?: string
  order: number
}

function splitEventIntoMeasures(
  event: ScoreEvent,
  staffIndex: number,
  spans: Array<{ startTick: number; endTick: number }>,
  scaleTick: (tick: number) => number,
  scaleDuration: (duration: number) => number,
  order: number,
): Array<{ measureIndex: number; segment: SegmentEvent }> {
  const out: Array<{ measureIndex: number; segment: SegmentEvent }> = []
  let remaining = scaleDuration(event.durationTicks)
  let startTick = Math.max(0, scaleTick(event.tick))
  if (remaining <= 0) return out
  let firstSegment = true
  let guard = 0
  while (remaining > 0 && guard < 256) {
    guard += 1
    let measureIndex = spans.findIndex(
      (span) => startTick >= span.startTick && startTick < span.endTick,
    )
    if (measureIndex < 0) {
      if (startTick >= spans[spans.length - 1]!.endTick) break
      measureIndex = spans.length - 1
    }
    const span = spans[measureIndex]!
    const room = Math.max(0, span.endTick - startTick)
    if (room <= 0) break
    const segDuration = Math.min(remaining, room)
    const crosses = remaining > segDuration
    let tie: ScoreTie | undefined = event.tie
    if (crosses) {
      if (firstSegment) {
        tie =
          event.tie === 'continue' || event.tie === 'stop'
            ? 'continue'
            : 'start'
      } else {
        tie = 'continue'
      }
    } else if (!firstSegment) {
      tie = 'stop'
    }
    out.push({
      measureIndex,
      segment: {
        // segment.tick 使用相对当前小节起点的 tick，便于按 measure 输出 rest/direction/backup
        tick: Math.max(0, startTick - span.startTick),
        durationTicks: segDuration,
        pitch: event.pitch,
        voice: event.voice,
        staff: staffIndex,
        spelling: event.spelling ? { ...event.spelling } : undefined,
        dynamic: event.dynamic,
        articulation: event.articulation,
        tie,
        lyric: event.lyric,
        order,
      },
    })
    startTick += segDuration
    remaining -= segDuration
    firstSegment = false
  }
  return out
}

function dynamicDirectionXml(
  dynamic: ScoreDynamic,
  staffIndex: number,
  stavesCount: number,
): string {
  const staffXml = stavesCount > 1 ? `<staff>${staffIndex + 1}</staff>` : ''
  return `      <direction placement="below"><direction-type><dynamics><${dynamic}/></dynamics></direction-type>${staffXml}</direction>`
}

function tempoDirectionXml(bpm: number): string {
  const bpmText = Number.isInteger(bpm) ? String(bpm) : bpm.toFixed(2).replace(/\.?0+$/, '')
  return `      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpmText}</per-minute></metronome></direction-type><sound tempo="${bpmText}"/></direction>`
}

function restXml(
  durationTicks: number,
  voiceNumber: number,
  staffIndex: number,
  stavesCount: number,
  ppq: number,
  measureRest = false,
): string {
  const staffXml = stavesCount > 1 ? `<staff>${staffIndex + 1}</staff>` : ''
  const typeXml = `<type>${measureRest && durationTicks > 0 ? 'measure' : durationToType(durationTicks, ppq)}</type>`
  return `      <note><rest/><duration>${durationTicks}</duration><voice>${voiceNumber + 1}</voice>${typeXml}${staffXml}</note>`
}

function noteXml(
  segment: SegmentEvent,
  chord: boolean,
  voiceNumber: number,
  stavesCount: number,
  keyFifths: number,
  ppq: number,
): string {
  const spelling =
    segment.spelling ?? spellPitch(segment.pitch, keyFifths)
  const alterXml = spelling.alter !== 0 ? `<alter>${spelling.alter}</alter>` : ''
  const chordXml = chord ? '<chord/>' : ''
  const staffXml = stavesCount > 1 ? `<staff>${segment.staff + 1}</staff>` : ''
  const typeXml = `<type>${durationToType(segment.durationTicks, ppq)}</type>`
  const accidental = (() => {
    const defaultAlter = keySignatureAlters(keyFifths)[spelling.step] ?? 0
    if (spelling.alter === defaultAlter) return ''
    if (spelling.alter === 1) return '<accidental>sharp</accidental>'
    if (spelling.alter === -1) return '<accidental>flat</accidental>'
    if (spelling.alter === 0) return '<accidental>natural</accidental>'
    if (spelling.alter === 2) return '<accidental>double-sharp</accidental>'
    if (spelling.alter === -2) return '<accidental>flat-flat</accidental>'
    return ''
  })()
  let tieXml = ''
  const notations: string[] = []
  if (segment.tie === 'start') {
    tieXml = '<tie type="start"/>'
    notations.push('<tied type="start"/>')
  } else if (segment.tie === 'stop') {
    tieXml = '<tie type="stop"/>'
    notations.push('<tied type="stop"/>')
  } else if (segment.tie === 'continue') {
    tieXml = '<tie type="stop"/><tie type="start"/>'
    notations.push('<tied type="stop"/><tied type="start"/>')
  }
  if (segment.articulation === 'legato') {
    notations.push('<slur type="start" number="1"/>')
  } else if (segment.articulation) {
    notations.push(
      `<articulations><${segment.articulation}/></articulations>`,
    )
  }
  const notationsXml = notations.length > 0 ? `<notations>${notations.join('')}</notations>` : ''
  const lyricXml = segment.lyric
    ? `<lyric number="1"><text>${escapeXmlText(segment.lyric)}</text></lyric>`
    : ''
  return `      <note>${chordXml}<pitch><step>${spelling.step}</step>${alterXml}<octave>${spelling.octave}</octave></pitch><duration>${segment.durationTicks}</duration>${tieXml}<voice>${voiceNumber + 1}</voice>${typeXml}${accidental}${staffXml}${notationsXml}${lyricXml}</note>`
}

/**
 * ScoreDocument → MusicXML 3.1 score-partwise 字符串。
 * 多 part / 多谱表 / 多声部（backup 重置） / 和弦（chord） / 跨小节音符自动拆分为 tie 链。
 */
export function buildMusicXmlFromScore(
  score: ScoreDocument,
  options: BuildMusicXmlOptions = {},
): string {
  const outPpq = normalizePpq(options.divisions ?? score.ppq)
  const scaleFactor = outPpq / normalizePpq(score.ppq)
  const scaleTick = (tick: number) => Math.round(tick * scaleFactor)
  const scaleDuration = (duration: number) => Math.max(1, Math.round(duration * scaleFactor))

  const tempoMap = normalizeTempoMap(
    score.tempoMap.map((point) => ({ tick: scaleTick(point.tick), bpm: point.bpm })),
    score.tempoMap[0]?.bpm ?? 120,
  )
  const timeSigMap = normalizeTimeSigMap(
    score.timeSigMap.map((point) => ({
      tick: scaleTick(point.tick),
      beats: point.beats,
      beatType: point.beatType,
    })),
    '4/4',
  )
  const keySignatures = normalizeKeySigMap(
    score.keySignatures.map((point) => ({
      tick: scaleTick(point.tick),
      fifths: point.fifths,
      mode: point.mode,
    })),
    { fifths: 0, mode: 'major' },
  )
  const repeats = normalizeScoreRepeats(
    score.repeats?.map((repeat) => ({
      startTick: scaleTick(repeat.startTick),
      endTick: scaleTick(repeat.endTick),
      times: repeat.times,
    })),
  )

  const sourceParts = score.parts.length > 0 ? score.parts : [
    createScorePart(options.partName ?? score.metadata?.title ?? 'Part 1', {
      id: 'P1',
      clef: 'treble',
    }),
  ]
  let maxTick = 0
  for (const repeat of repeats) maxTick = Math.max(maxTick, repeat.endTick)
  for (const part of sourceParts) {
    for (const staff of part.staves) {
      for (const voice of staff.voices) {
        for (const event of voice.events) {
          maxTick = Math.max(maxTick, scaleTick(event.tick + event.durationTicks))
        }
      }
    }
  }
  const measureSpans = buildMeasureSpans(outPpq, timeSigMap, maxTick)
  const measureLenByIndex = measureSpans.map((span) => Math.max(1, span.endTick - span.startTick))
  const repeatStarts = new Map<number, number>()
  const repeatEnds = new Map<number, number>()
  for (const repeat of repeats) {
    let startIndex = measureSpans.findIndex(
      (span) => Math.abs(span.startTick - repeat.startTick) <= 1,
    )
    if (startIndex < 0) {
      startIndex = measureSpans.findIndex(
        (span) => repeat.startTick >= span.startTick && repeat.startTick < span.endTick,
      )
    }
    if (startIndex < 0) startIndex = 0
    repeatStarts.set(startIndex, repeat.times)

    let endIndex = measureSpans.findIndex(
      (span) => Math.abs(span.endTick - repeat.endTick) <= 1,
    )
    if (endIndex < 0) {
      endIndex = measureSpans.findIndex(
        (span) => repeat.endTick > span.startTick && repeat.endTick <= span.endTick,
      )
    }
    if (endIndex < 0) endIndex = measureSpans.length - 1
    repeatEnds.set(endIndex, repeat.times)
  }

  const activeKeyAt = (tick: number): KeySigPoint => {
    let active: KeySigPoint = { tick: 0, fifths: 0, mode: 'major' }
    for (const point of keySignatures) {
      if (point.tick <= tick) active = point
      else break
    }
    return active
  }

  const partIds: string[] = []
  const usedPartIds = new Set<string>()
  sourceParts.forEach((part, index) => {
    let id = part.id && /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(part.id) ? part.id : `P${index + 1}`
    if (usedPartIds.has(id)) id = `P${index + 1}`
    while (usedPartIds.has(id)) id = `${id}_${index + 1}`
    usedPartIds.add(id)
    partIds.push(id)
  })

  const title = options.title ?? score.metadata?.title
  const composer = options.composer ?? score.metadata?.composer
  const workXml = title ? `  <work><work-title>${escapeXmlText(title)}</work-title></work>\n` : ''
  const identificationXml = composer
    ? `  <identification><creator type="composer">${escapeXmlText(composer)}</creator></identification>\n`
    : ''
  const partListXml = sourceParts
    .map(
      (part, index) =>
        `    <score-part id="${escapeXmlAttr(partIds[index]!)}"><part-name>${escapeXmlText(
          index === 0 && options.partName ? options.partName : part.name,
        )}</part-name></score-part>`,
    )
    .join('\n')

  const partsXml: string[] = []
  for (let partIndex = 0; partIndex < sourceParts.length; partIndex += 1) {
    const part = sourceParts[partIndex]!
    const staves = part.staves.length > 0 ? part.staves : [createScoreStaff('treble', { id: 'staff_1' })]
    const stavesCount = staves.length
    const measureStreams: Array<
      Array<{
        staffIndex: number
        voiceNumber: number
        groups: Array<{ tick: number; events: SegmentEvent[] }>
      }>
    > = measureSpans.map(() => [])
    let orderCounter = 0

    interface RawLaneEvent {
      staffIndex: number
      voiceNumber: number
      event: SegmentEvent
    }
    const measureRaw: Array<RawLaneEvent[]> = measureSpans.map(() => [])
    for (let staffIndex = 0; staffIndex < staves.length; staffIndex += 1) {
      const staff = staves[staffIndex]!
      for (const voice of staff.voices) {
        for (const event of voice.events) {
          const originalVoice = Number.isFinite(event.voice) ? Math.max(0, Math.round(event.voice)) : 0
          const pieces = splitEventIntoMeasures(
            { ...event, voice: originalVoice },
            staffIndex,
            measureSpans,
            scaleTick,
            scaleDuration,
            orderCounter++,
          )
          for (const piece of pieces) {
            measureRaw[piece.measureIndex]!.push({
              staffIndex,
              voiceNumber: originalVoice,
              event: piece.segment,
            })
          }
        }
      }
    }

    // 每个 measure：按 staff+voice 分组，并把重叠事件拆到额外 lane（MusicXML 多声部 backup）
    let maxVoiceUsed = 0
    for (const rawList of measureRaw) {
      for (const item of rawList) maxVoiceUsed = Math.max(maxVoiceUsed, item.voiceNumber)
    }
    let nextExtraVoice = maxVoiceUsed + 1
    for (let measureIndex = 0; measureIndex < measureSpans.length; measureIndex += 1) {
      const rawList = measureRaw[measureIndex]!
      const groupsByStream = new Map<string, RawLaneEvent[]>()
      for (const item of rawList) {
        const key = `${item.staffIndex}:${item.voiceNumber}`
        const arr = groupsByStream.get(key)
        if (arr) arr.push(item)
        else groupsByStream.set(key, [item])
      }
      const streamsOut: Array<{
        staffIndex: number
        voiceNumber: number
        groups: Array<{ tick: number; events: SegmentEvent[] }>
      }> = []
      const sortedKeys = Array.from(groupsByStream.keys()).sort((a, b) => {
        const [sa, va] = a.split(':').map(Number)
        const [sb, vb] = b.split(':').map(Number)
        return (sa ?? 0) - (sb ?? 0) || (va ?? 0) - (vb ?? 0)
      })
      for (const key of sortedKeys) {
        const items = groupsByStream.get(key)!
        const [staffNum, voiceNum] = key.split(':').map(Number)
        const staffIndex = staffNum ?? 0
        const originalVoice = voiceNum ?? 0
        const byTick = new Map<number, SegmentEvent[]>()
        for (const item of items) {
          const list = byTick.get(item.event.tick)
          if (list) list.push(item.event)
          else byTick.set(item.event.tick, [item.event])
        }
        const tickGroups = Array.from(byTick.entries())
          .map(([tick, events]) => ({
            tick,
            events: events.slice().sort((a, b) => b.durationTicks - a.durationTicks || a.pitch - b.pitch),
          }))
          .sort((a, b) => a.tick - b.tick)
        const lanes: Array<{
          endTick: number
          groups: Array<{ tick: number; events: SegmentEvent[] }>
        }> = []
        for (const group of tickGroups) {
          const groupEnd = group.tick + Math.max(...group.events.map((e) => e.durationTicks))
          let lane = lanes.find((candidate) => candidate.endTick <= group.tick)
          if (!lane) {
            lane = { endTick: 0, groups: [] }
            lanes.push(lane)
          }
          lane.groups.push(group)
          lane.endTick = Math.max(lane.endTick, groupEnd)
        }
        lanes.forEach((lane, laneIndex) => {
          const voiceNumber = laneIndex === 0 ? originalVoice : nextExtraVoice++
          streamsOut.push({
            staffIndex,
            voiceNumber,
            groups: lane.groups,
          })
        })
      }
      measureStreams[measureIndex] = streamsOut
    }

    const previousKey: { fifths: number; mode: 'major' | 'minor' } = {
      fifths: 0,
      mode: 'major',
    }
    let hasPreviousKey = false
    let previousTime = { beats: 4, beatType: 4 }
    let hasPreviousTime = false
    let lastTempoBpm: number | null = null
    const lastDynamicByStaff = new Map<number, ScoreDynamic>()
    const measuresXml: string[] = []

    for (let measureIndex = 0; measureIndex < measureSpans.length; measureIndex += 1) {
      const span = measureSpans[measureIndex]!
      const measureLen = measureLenByIndex[measureIndex]!
      const key = activeKeyAt(span.startTick)
      const keyMode = key.mode === 'minor' ? 'minor' : 'major'
      const time = timeSignatureAtTick(span.startTick, timeSigMap)
      const firstMeasure = measureIndex === 0
      const keyChanged =
        !hasPreviousKey || key.fifths !== previousKey.fifths || keyMode !== previousKey.mode
      const timeChanged =
        !hasPreviousTime || time.beats !== previousTime.beats || time.beatType !== previousTime.beatType

      const lines: string[] = []
      lines.push(`  <measure number="${measureIndex + 1}">`)

      if (firstMeasure || keyChanged || timeChanged) {
        const attributes: string[] = ['      <attributes>']
        if (firstMeasure) {
          attributes.push(`        <divisions>${outPpq}</divisions>`)
        }
        if (firstMeasure || keyChanged) {
          attributes.push(
            `        <key><fifths>${key.fifths}</fifths><mode>${keyMode}</mode></key>`,
          )
        }
        if (firstMeasure || timeChanged) {
          attributes.push(
            `        <time><beats>${time.beats}</beats><beat-type>${time.beatType}</beat-type></time>`,
          )
        }
        if (firstMeasure) {
          if (stavesCount > 1) {
            attributes.push(`        <staves>${stavesCount}</staves>`)
          }
          staves.forEach((staff, index) => {
            const clef = clefToXml(staff.clef)
            const numberAttr = stavesCount > 1 ? ` number="${index + 1}"` : ''
            attributes.push(
              `        <clef${numberAttr}><sign>${clef.sign}</sign><line>${clef.line}</line></clef>`,
            )
          })
        }
        attributes.push('      </attributes>')
        lines.push(...attributes)
      }

      if (repeatStarts.has(measureIndex)) {
        lines.push(
          `      <barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>`,
        )
      }

      // tempo directions 只写在第一个 part，避免外部制谱软件重复显示速度标记
      if (partIndex === 0) {
        const temposInMeasure = tempoMap.filter(
          (point) => point.tick >= span.startTick && point.tick < span.endTick,
        )
        if (firstMeasure && temposInMeasure.length === 0) {
          lines.push(tempoDirectionXml(tempoMap[0]?.bpm ?? 120))
          lastTempoBpm = tempoMap[0]?.bpm ?? 120
        }
        for (const tempoPoint of temposInMeasure) {
          if (lastTempoBpm !== null && tempoPoint.bpm === lastTempoBpm) continue
          const offset = tempoPoint.tick - span.startTick
          if (offset > 0) {
            lines.push(`      <forward><duration>${offset}</duration></forward>`)
            lines.push(tempoDirectionXml(tempoPoint.bpm))
            lines.push(`      <backup><duration>${offset}</duration></backup>`)
          } else {
            lines.push(tempoDirectionXml(tempoPoint.bpm))
          }
          lastTempoBpm = tempoPoint.bpm
        }
      }

      const streams = measureStreams[measureIndex]!
      if (streams.length === 0) {
        lines.push(restXml(measureLen, 0, 0, stavesCount, outPpq, true))
      } else {
        for (let streamIndex = 0; streamIndex < streams.length; streamIndex += 1) {
          const stream = streams[streamIndex]!
          if (streamIndex > 0) {
            lines.push(
              `      <backup><duration>${measureLen}</duration></backup>`,
            )
          }
          let cursor = 0
          for (const group of stream.groups) {
            if (group.tick > cursor) {
              const gap = group.tick - cursor
              lines.push(
                restXml(
                  gap,
                  stream.voiceNumber,
                  stream.staffIndex,
                  stavesCount,
                  outPpq,
                ),
              )
              cursor = group.tick
            }
            const primaryDynamic =
              group.events.find((event) => event.dynamic)?.dynamic
            if (primaryDynamic) {
              const previousDynamic = lastDynamicByStaff.get(stream.staffIndex)
              if (previousDynamic !== primaryDynamic) {
                lines.push(
                  dynamicDirectionXml(
                    primaryDynamic,
                    stream.staffIndex,
                    stavesCount,
                  ),
                )
                lastDynamicByStaff.set(stream.staffIndex, primaryDynamic)
              }
            }
            const firstDuration = group.events[0]!.durationTicks
            group.events.forEach((segment, chordIndex) => {
              lines.push(
                noteXml(
                  segment,
                  chordIndex > 0,
                  stream.voiceNumber,
                  stavesCount,
                  key.fifths,
                  outPpq,
                ),
              )
            })
            cursor = group.tick + firstDuration
          }
          if (cursor < measureLen) {
            lines.push(
              restXml(
                measureLen - cursor,
                stream.voiceNumber,
                stream.staffIndex,
                stavesCount,
                outPpq,
              ),
            )
          }
        }
      }

      if (repeatEnds.has(measureIndex)) {
        const times = repeatEnds.get(measureIndex)!
        lines.push(
          `      <barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward" times="${times}"/></barline>`,
        )
      }

      lines.push('  </measure>')
      measuresXml.push(lines.join('\n'))
      previousKey.fifths = key.fifths
      previousKey.mode = keyMode
      hasPreviousKey = true
      previousTime = { beats: time.beats, beatType: time.beatType }
      hasPreviousTime = true
    }

    partsXml.push(
      `  <part id="${escapeXmlAttr(partIds[partIndex]!)}">\n${measuresXml.join('\n')}\n  </part>`,
    )
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
${workXml}${identificationXml}  <part-list>
${partListXml}
  </part-list>
${partsXml.join('\n')}
</score-partwise>`
}

/**
 * 统一 MusicXML 输入：支持 XML 文本或 .mxl 字节（按 PK 头/文件名识别）。
 * 也用于旧导入流程与 AI 工具。
 */
export async function parseMusicXmlData(data: {
  content?: string
  bytes?: ArrayBuffer | Uint8Array
  fileName?: string
}): Promise<ScoreDocument> {
  const fileName = (data.fileName ?? '').toLowerCase()
  if (data.bytes) {
    const u8 = data.bytes instanceof Uint8Array ? data.bytes : new Uint8Array(data.bytes)
    if (u8.length >= 2 && u8[0] === 0x50 && u8[1] === 0x4b) {
      const xml = await parseMxlBytes(u8)
      return parseMusicXmlToScore(xml)
    }
    if (fileName.endsWith('.mxl')) {
      const xml = await parseMxlBytes(u8)
      return parseMusicXmlToScore(xml)
    }
    return parseMusicXmlToScore(new TextDecoder('utf-8').decode(u8).replace(/^\uFEFF/, ''))
  }
  if (typeof data.content === 'string') {
    if (fileName.endsWith('.mxl')) {
      throw new Error('.mxl 需要文件字节数据；请通过 openMusicXmlDialog / readFile 读取 bytes')
    }
    return parseMusicXmlToScore(data.content.replace(/^\uFEFF/, ''))
  }
  throw new Error('MusicXML 内容为空')
}

/** 兼容旧导入流程：把实现后的音符按 part 分组（供 commands/AI 工具建轨）。 */
export function groupRealizedNotesByPart(
  score: ScoreDocument,
  notes: MidiNote[],
): Array<{ partId: string; name: string; notes: MidiNote[] }> {
  const out: Array<{ partId: string; name: string; notes: MidiNote[] }> = []
  for (const part of score.parts) {
    const partNotes = notes
      .filter((note) => (note as MidiNote & { partId?: string }).partId === part.id)
      .map((note) => ({
        id: note.id,
        pitch: note.pitch,
        velocity: note.velocity,
        startSec: note.startSec,
        durationSec: note.durationSec,
      }))
    if (partNotes.length === 0) continue
    out.push({ partId: part.id, name: part.name, notes: partNotes })
  }
  return out
}
