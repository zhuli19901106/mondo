import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  buildMusicXmlFromScore,
  parseMusicXmlToScore,
} from '../musicXmlAdapter'
import { scoreToPerformance } from '../performanceAdapter'
import type { ScoreDocument } from '../model'
import { deserializeScoreDocument, serializeScoreDocument } from '../serialization'

const MAIN_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work><work-title>Roundtrip Suite</work-title></work>
  <identification><creator type="composer">Mondo Tester</creator></identification>
  <part-list>
    <score-part id="P1"><part-name>Piano</part-name></score-part>
    <score-part id="P2"><part-name>Cello</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <key><fifths>1</fifths><mode>major</mode></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staves>2</staves>
        <clef number="1"><sign>G</sign><line>2</line></clef>
        <clef number="2"><sign>F</sign><line>4</line></clef>
      </attributes>
      <direction placement="above">
        <direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>96</per-minute></metronome></direction-type>
        <sound tempo="96"/>
      </direction>
      <direction placement="below"><direction-type><dynamics><mp/></dynamics></direction-type></direction>
      <note>
        <pitch><step>G</step><octave>4</octave></pitch>
        <duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff>
        <notations><articulations><accent/></articulations></notations>
        <lyric number="1"><text>Hark</text></lyric>
      </note>
      <note>
        <chord/><pitch><step>B</step><octave>4</octave></pitch>
        <duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff>
      </note>
      <note><rest/><duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff></note>
      <note><rest/><duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff></note>
      <note>
        <pitch><step>D</step><octave>5</octave></pitch>
        <duration>4</duration><tie type="start"/><voice>1</voice><type>quarter</type><staff>1</staff>
        <notations><tied type="start"/></notations>
      </note>
      <backup><duration>16</duration></backup>
      <direction placement="below"><direction-type><dynamics><mf/></dynamics></direction-type><staff>2</staff></direction>
      <note>
        <pitch><step>G</step><alter>-1</alter><octave>2</octave></pitch>
        <duration>16</duration><voice>2</voice><type>whole</type><staff>2</staff>
      </note>
    </measure>
    <measure number="2">
      <direction placement="above"><sound tempo="112"/></direction>
      <direction placement="below"><direction-type><dynamics><f/></dynamics></direction-type><staff>1</staff></direction>
      <note>
        <pitch><step>D</step><octave>5</octave></pitch>
        <duration>4</duration><tie type="stop"/><voice>1</voice><type>quarter</type><staff>1</staff>
        <notations>
          <tied type="stop"/>
          <articulations><staccato/></articulations>
        </notations>
      </note>
      <note>
        <pitch><step>E</step><octave>5</octave></pitch>
        <duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff>
        <notations><articulations><tenuto/></articulations></notations>
      </note>
      <forward><duration>4</duration></forward>
      <note>
        <pitch><step>F</step><alter>1</alter><octave>5</octave></pitch>
        <duration>4</duration><voice>1</voice><type>quarter</type><staff>1</staff>
        <notations><slur type="start"/></notations>
      </note>
      <backup><duration>16</duration></backup>
      <note><rest/><duration>16</duration><voice>2</voice><type>whole</type><staff>2</staff></note>
    </measure>
  </part>
  <part id="P2">
    <measure number="1">
      <attributes>
        <divisions>2</divisions>
        <key><fifths>1</fifths><mode>major</mode></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>F</sign><line>4</line></clef>
      </attributes>
      <note><pitch><step>C</step><octave>3</octave></pitch><duration>4</duration><voice>1</voice><type>half</type></note>
      <note><pitch><step>G</step><octave>2</octave></pitch><duration>4</duration><voice>1</voice><type>half</type></note>
    </measure>
    <measure number="2">
      <note><rest/><duration>8</duration><voice>1</voice><type>whole</type></note>
    </measure>
  </part>
</score-partwise>`

const REPEAT_FIXTURE = `<?xml version="1.0"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Lead</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note>
    </measure>
    <measure number="2">
      <note><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note>
      <barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward" times="3"/></barline>
    </measure>
  </part>
</score-partwise>`

function allEvents(score: ScoreDocument) {
  const out: Array<{ partId: string; staff: number; voice: number; event: ScoreDocument['parts'][number]['staves'][number]['voices'][number]['events'][number] }> = []
  for (const part of score.parts) {
    part.staves.forEach((staff, staffIndex) => {
      for (const voice of staff.voices) {
        for (const event of voice.events) {
          out.push({ partId: part.id, staff: staffIndex, voice: event.voice, event })
        }
      }
    })
  }
  return out.sort(
    (a, b) =>
      a.partId.localeCompare(b.partId) ||
      a.staff - b.staff ||
      a.voice - b.voice ||
      a.event.tick - b.event.tick ||
      a.event.pitch - b.event.pitch ||
      a.event.durationTicks - b.event.durationTicks,
  )
}

function semanticSnapshot(score: ScoreDocument) {
  return {
    ppq: score.ppq,
    tempoMap: score.tempoMap,
    timeSigMap: score.timeSigMap,
    keySignatures: score.keySignatures,
    repeats: score.repeats ?? [],
    metadata: score.metadata,
    parts: score.parts.map((part) => ({
      id: part.id,
      name: part.name,
      clefs: part.staves.map((staff) => staff.clef),
      events: allEvents({ ...score, parts: [part] }).map(({ staff, event }) => ({
        staff,
        voice: event.voice,
        tick: event.tick,
        durationTicks: event.durationTicks,
        pitch: event.pitch,
        spelling: event.spelling,
        dynamic: event.dynamic,
        articulation: event.articulation,
        tie: event.tie,
        lyric: event.lyric,
        velocity: event.velocity,
      })),
    })),
  }
}

describe('MusicXML ⇄ ScoreDocument adapter', () => {
  it('parses metadata, multi-part names/order, divisions, tempo, time, key and clefs', () => {
    const score = parseMusicXmlToScore(MAIN_FIXTURE)
    expect(score.ppq).toBe(960)
    expect(score.metadata).toEqual({
      title: 'Roundtrip Suite',
      composer: 'Mondo Tester',
    })
    expect(score.tempoMap).toEqual([
      { tick: 0, bpm: 96 },
      { tick: 3840, bpm: 112 },
    ])
    expect(score.timeSigMap).toEqual([{ tick: 0, beats: 4, beatType: 4 }])
    expect(score.keySignatures).toEqual([{ tick: 0, fifths: 1, mode: 'major' }])
    expect(score.parts.map((part) => [part.id, part.name])).toEqual([
      ['P1', 'Piano'],
      ['P2', 'Cello'],
    ])
    expect(score.parts[0]!.staves.map((staff) => staff.clef)).toEqual(['treble', 'bass'])
    expect(score.parts[1]!.staves.map((staff) => staff.clef)).toEqual(['bass'])
    // P2 使用 divisions=2，但与 P1 的 divisions=4 归一化到同一 tick 网格
    const cello = score.parts[1]!.staves[0]!.voices[0]!.events
    expect(cello.map((e) => [e.pitch, e.tick, e.durationTicks])).toEqual([
      [48, 0, 1920],
      [43, 1920, 1920],
    ])
  })

  it('parses notes, rests, chord, tie, backup/forward, dynamics, articulation and lyric', () => {
    const score = parseMusicXmlToScore(MAIN_FIXTURE)
    const piano = score.parts[0]!
    const upper = piano.staves[0]!.voices[0]!.events
    expect(upper).toHaveLength(6)
    expect(upper.map((e) => [e.pitch, e.tick, e.durationTicks])).toEqual([
      [67, 0, 960],
      [71, 0, 960],
      [74, 2880, 960],
      [74, 3840, 960],
      [76, 4800, 960],
      [78, 6720, 960],
    ])
    expect(upper[0]).toMatchObject({
      dynamic: 'mp',
      articulation: 'accent',
      lyric: 'Hark',
      provenance: 'musicxml',
    })
    expect(upper[1]).toMatchObject({ dynamic: 'mp' })
    expect(upper[1]!.lyric).toBeUndefined()
    expect(upper[2]).toMatchObject({ dynamic: 'mp', tie: 'start' })
    expect(upper[2]!.spelling).toEqual({ step: 'D', alter: 0, octave: 5 })
    expect(upper[3]).toMatchObject({
      dynamic: 'f',
      tie: 'stop',
      articulation: 'staccato',
    })
    expect(upper[4]).toMatchObject({
      dynamic: 'f',
      articulation: 'tenuto',
    })
    expect(upper[5]).toMatchObject({
      dynamic: 'f',
      articulation: 'legato',
    })
    expect(upper[5]!.spelling).toEqual({ step: 'F', alter: 1, octave: 5 })

    const lower = piano.staves[1]!.voices[0]!.events
    expect(lower).toHaveLength(1)
    expect(lower[0]).toMatchObject({
      pitch: 42,
      tick: 0,
      durationTicks: 3840,
      dynamic: 'mf',
      staff: 1,
      voice: 1,
    })
    expect(lower[0]!.spelling).toEqual({ step: 'G', alter: -1, octave: 2 })
  })

  it('parses forward/backward repeats and roundtrips them through build', () => {
    const score = parseMusicXmlToScore(REPEAT_FIXTURE)
    expect(score.repeats).toEqual([{ startTick: 0, endTick: 7680, times: 3 }])
    expect(score.parts[0]!.staves[0]!.voices[0]!.events.map((e) => e.tick)).toEqual([0, 3840])

    const rebuilt = parseMusicXmlToScore(buildMusicXmlFromScore(score))
    expect(rebuilt.repeats).toEqual([{ startTick: 0, endTick: 7680, times: 3 }])
  })

  it('builds MusicXML containing key/clef/chord/tie/dynamics/articulation/lyric and preserves semantics', () => {
    const original = parseMusicXmlToScore(MAIN_FIXTURE)
    const xml = buildMusicXmlFromScore(original)
    expect(xml).toContain('score-partwise version="3.1"')
    expect(xml).toContain('<work-title>Roundtrip Suite</work-title>')
    expect(xml).toContain('<creator type="composer">Mondo Tester</creator>')
    expect(xml).toContain('<part-name>Piano</part-name>')
    expect(xml).toContain('<part-name>Cello</part-name>')
    expect(xml).toContain('<key><fifths>1</fifths><mode>major</mode></key>')
    expect(xml).toContain('<time><beats>4</beats><beat-type>4</beat-type></time>')
    expect(xml).toContain('<staves>2</staves>')
    expect(xml).toContain('<sign>G</sign>')
    expect(xml).toContain('<sign>F</sign>')
    expect(xml).toContain('<chord/>')
    expect(xml).toContain('<tie type="start"/>')
    expect(xml).toContain('<tie type="stop"/>')
    expect(xml).toContain('<dynamics><mp/></dynamics>')
    expect(xml).toContain('<dynamics><mf/></dynamics>')
    expect(xml).toContain('<dynamics><f/></dynamics>')
    expect(xml).toContain('<accent/>')
    expect(xml).toContain('<staccato/>')
    expect(xml).toContain('<tenuto/>')
    expect(xml).toContain('<slur type="start" number="1"/>')
    expect(xml).toContain('<lyric number="1"><text>Hark</text></lyric>')
    expect(xml).toContain('<backup>')
    expect(xml).toContain('<sound tempo="96"/>')
    expect(xml).toContain('<sound tempo="112"/>')

    const reparsed = parseMusicXmlToScore(xml)
    expect(semanticSnapshot(reparsed)).toEqual(semanticSnapshot(original))
  })

  it('emits forward/backup for mid-measure tempo changes and roundtrips tempo map', () => {
    const score = parseMusicXmlToScore(MAIN_FIXTURE)
    score.tempoMap = [
      { tick: 0, bpm: 96 },
      { tick: 1920, bpm: 80 },
      { tick: 3840, bpm: 112 },
    ]
    const xml = buildMusicXmlFromScore(score)
    expect(xml).toContain('<forward><duration>1920</duration></forward>')
    expect(xml).toContain('<backup><duration>1920</duration></backup>')
    expect(xml).toContain('<sound tempo="80"/>')
    const reparsed = parseMusicXmlToScore(xml)
    expect(reparsed.tempoMap).toEqual(score.tempoMap)
  })

  it('supports optional .musicxml serialization of repeats and rejects unsupported/invalid XML', () => {
    const score = parseMusicXmlToScore(REPEAT_FIXTURE)
    const persisted = deserializeScoreDocument(serializeScoreDocument(score))
    expect(persisted.repeats).toEqual([{ startTick: 0, endTick: 7680, times: 3 }])

    expect(() => parseMusicXmlToScore('')).toThrow(/XML 内容为空/)
    expect(() => parseMusicXmlToScore('<score-timewise/>')).toThrow(/score-timewise/)
    expect(() => parseMusicXmlToScore('<foo/>')).toThrow(/不支持的 MusicXML 根元素/)
    expect(() => parseMusicXmlToScore('<score-partwise><part')).toThrow(/MusicXML 解析失败/)
  })

  it('regresses the real Bach BWV 1.6 multi-part score (parse/build/parse + realization)', () => {
    const xml = readFileSync(
      new URL('./fixtures/bwv1.6.musicxml', import.meta.url),
      'utf8',
    )
    const score = parseMusicXmlToScore(xml)
    expect(score.parts.map((part) => part.name)).toEqual([
      'Horn 2',
      'Soprano',
      'Alto',
      'Tenor',
      'Bass',
    ])
    expect(score.tempoMap).toEqual([{ tick: 0, bpm: 76 }])
    expect(score.timeSigMap).toEqual([{ tick: 0, beats: 4, beatType: 4 }])
    expect(score.keySignatures).toEqual([{ tick: 0, fifths: -1, mode: 'major' }])
    expect(score.parts.map((part) => part.staves[0]!.clef)).toEqual([
      'treble',
      'treble',
      'treble',
      'treble',
      'bass',
    ])
    const eventCount = allEvents(score).length
    expect(eventCount).toBeGreaterThan(450)
    for (const part of score.parts) {
      const events = allEvents({ ...score, parts: [part] })
      expect(events.length).toBeGreaterThan(50)
      // 每个 part 均为 21 个 4/4 小节
      expect(score.timeSigMap.length).toBe(1)
    }
    const maxTick = Math.max(
      ...allEvents(score).map(({ event }) => event.tick + event.durationTicks),
    )
    // 弱起小节 1 拍 + 19 个 4/4 小节 + 末小节 3 拍
    expect(maxTick).toBe(76800)

    const realization = scoreToPerformance(score)
    expect(new Set(realization.notes.map((n) => n.partId)).size).toBe(5)
    // 7 对 tie start/stop 合并，音符数少于事件数
    expect(realization.notes.length).toBeLessThan(eventCount)
    expect(realization.durationSec).toBeGreaterThan(10)
    expect(realization.notes.every((n) => n.provenance === 'score' && n.pitch >= 0 && n.velocity === 96)).toBe(true)

    const rebuiltXml = buildMusicXmlFromScore(score)
    const reparsed = parseMusicXmlToScore(rebuiltXml)
    expect(reparsed.parts.map((p) => p.name)).toEqual(score.parts.map((p) => p.name))
    expect(reparsed.tempoMap).toEqual(score.tempoMap)
    expect(reparsed.timeSigMap).toEqual(score.timeSigMap)
    expect(reparsed.keySignatures).toEqual(score.keySignatures)
    expect(reparsed.parts.map((p) => p.staves.map((s) => s.clef))).toEqual(
      score.parts.map((p) => p.staves.map((s) => s.clef)),
    )
    const realizationKey = (
      notes: ReturnType<typeof scoreToPerformance>['notes'],
    ) =>
      notes
        .map((n) =>
          [
            n.partId,
            n.pitch,
            Math.round(n.startSec * 1e6),
            Math.round(n.durationSec * 1e6),
            n.velocity,
          ].join(':'),
        )
        .sort()
    expect(realizationKey(scoreToPerformance(reparsed).notes)).toEqual(
      realizationKey(realization.notes),
    )
  })
})
