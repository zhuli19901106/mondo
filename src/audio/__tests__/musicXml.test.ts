import { describe, expect, it } from 'vitest'
import { createMidiNote } from '../Clip'
import { buildMusicXml, parseMusicXml } from '../musicXml'

const SIMPLE_XML = `<?xml version="1.0"?>
<score-partwise version="3.1">
  <part-list>
    <score-part id="P1"><part-name>Lead</part-name></score-part>
    <score-part id="P2"><part-name>Bass</part-name></score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>2</divisions>
        <time><beats>3</beats><beat-type>4</beat-type></time>
      </attributes>
      <direction><direction-type><metronome><per-minute>100</per-minute></metronome></direction-type><sound tempo="100"/></direction>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><type>quarter</type><voice>1</voice></note>
      <note><chord/><pitch><step>E</step><octave>4</octave></pitch><duration>2</duration><type>quarter</type><voice>1</voice></note>
      <note><rest/><duration>4</duration><type>half</type><voice>1</voice></note>
    </measure>
  </part>
  <part id="P2">
    <measure number="1">
      <attributes><divisions>1</divisions><time><beats>3</beats><beat-type>4</beat-type></time><clef><sign>F</sign><line>4</line></clef></attributes>
      <note><pitch><step>C</step><octave>3</octave></pitch><duration>3</duration><type>half</type></note>
    </measure>
  </part>
</score-partwise>`

describe('legacy musicXml compatibility wrapper', () => {
  it('parses XML through ScoreDocument and keeps legacy result shape/default velocity', () => {
    const parsed = parseMusicXml(SIMPLE_XML)
    expect(parsed.parts.map((p) => [p.id, p.name])).toEqual([
      ['P1', 'Lead'],
      ['P2', 'Bass'],
    ])
    expect(parsed.divisions).toBe(960)
    expect(parsed.tempoBpm).toBe(100)
    expect(parsed.timeSignature).toEqual({ beats: 3, beatType: 4 })
    // 和弦 + 休止：Lead 只有两个音，默认力度 80
    expect(parsed.parts[0]!.notes).toHaveLength(2)
    expect(parsed.parts[0]!.notes.map((n) => n.pitch)).toEqual([60, 64])
    expect(parsed.parts[0]!.notes.every((n) => n.velocity === 80)).toBe(true)
    expect(parsed.parts[0]!.notes[0]!.startSec).toBeCloseTo(0, 6)
    expect(parsed.parts[0]!.notes[0]!.durationSec).toBeCloseTo(0.6, 6)
    expect(parsed.parts[1]!.notes).toHaveLength(1)
    expect(parsed.parts[1]!.notes[0]!.durationSec).toBeCloseTo(1.8, 6)
  })

  it('builds MusicXML from MidiNote[] that parses back with notes/time/tempo', () => {
    const notes = [
      createMidiNote(60, 0, 0.5, 96),
      createMidiNote(64, 0, 0.5, 90),
      createMidiNote(67, 0.5, 0.5, 88),
    ]
    const xml = buildMusicXml({
      partName: 'Piano',
      notes,
      tempoBpm: 120,
      divisions: 960,
      beats: 4,
      beatType: 4,
    })
    expect(xml).toContain('<score-partwise')
    expect(xml).toContain('<part-name>Piano</part-name>')
    expect(xml).toContain('<divisions>960</divisions>')
    expect(xml).toContain('<time><beats>4</beats><beat-type>4</beat-type></time>')
    const parsed = parseMusicXml(xml)
    expect(parsed.parts[0]!.name).toBe('Piano')
    expect(parsed.tempoBpm).toBe(120)
    expect(parsed.timeSignature).toEqual({ beats: 4, beatType: 4 })
    expect(parsed.parts[0]!.notes.map((n) => n.pitch).sort((a, b) => a - b)).toEqual([60, 64, 67])
  })
})
