import { describe, expect, it } from 'vitest'
import { createMidiNote } from '../../audio/Clip'
import { scoreFromMidiNotes } from '../midiAdapter'
import { buildScoreLayout, layoutPointForTick, layoutTickAtPoint } from '../layout'
import { keySignatureLabel } from '../spell'
import { createScoreDocument, createScoreEvent, createScorePart, createScoreStaff, createScoreVoice } from '../model'

function twoBeatScore() {
  // 120 BPM / ppq 960 → 1 beat = 0.5s = 960 tick；两个音共 2 拍
  return scoreFromMidiNotes(
    [
      { ...createMidiNote(60, 0, 0.5, 100), confidence: 0.5 }, // C4, 0 tick, 960
      createMidiNote(64, 0.5, 0.5, 90), // E4, 960 tick
    ],
    {
      tempo: 120,
      timeSignature: '4/4',
      grid: 'off',
      ppq: 960,
      clef: 'treble',
      key: { root: 'C', mode: 'major' },
      partName: 'Lead',
    },
  )
}

describe('score layout', () => {
  it('builds bars with wrap systems, time sig and key info', () => {
    const doc = twoBeatScore()
    const layout = buildScoreLayout(doc, {
      view: 'staff',
      barsPerRow: 2,
      minDurationTicks: 2 * 3840,
    })
    expect(layout.barCount).toBe(2)
    expect(layout.bars).toHaveLength(2)
    expect(layout.systems).toBe(1)
    expect(layout.totalTicks).toBe(7680)
    expect(layout.bars[0]).toMatchObject({
      number: 1,
      startTick: 0,
      endTick: 3840,
      durationTicks: 3840,
      timeSig: { beats: 4, beatType: 4 },
      keyFifths: 0,
      system: 0,
      col: 0,
      x: 0,
    })
    expect(layout.bars[1]).toMatchObject({ number: 2, startTick: 3840, x: 220, system: 0 })

    const wrapped = buildScoreLayout(doc, {
      view: 'staff',
      barsPerRow: 1,
      minDurationTicks: 7680,
    })
    expect(wrapped.systems).toBe(2)
    expect(wrapped.bars[1]).toMatchObject({ system: 1, y: 140 })
    expect(wrapped.totalHeight).toBe(280)
  })

  it('positions staff notes by spelling and computes ledger lines', () => {
    const doc = twoBeatScore()
    const layout = buildScoreLayout(doc, { view: 'staff', barsPerRow: 2, minDurationTicks: 7680 })
    expect(layout.notes).toHaveLength(2)
    const bar = layout.bars[0]!
    const [c4, e4] = layout.notes
    expect(c4).toMatchObject({
      pitch: 60,
      tick: 0,
      x: bar.x + layout.barPaddingX,
      stemUp: true,
      isLowConfidence: true,
    })
    // C4 在五线谱下加一线：比底线 E4 低两个 diatonic step
    expect(c4!.y).toBe(bar.staffBottom + layout.lineGap)
    expect(c4!.ledgerLines).toContain(bar.staffBottom + layout.lineGap)
    // E4 在底线
    expect(e4!.y).toBe(bar.staffBottom)
    expect(e4!.ledgerLines).toEqual([])
    expect(e4!.stemUp).toBe(true)
    expect(c4!.flags).toBe(0)
    // 第二拍的 E4 位于 1/4 小节处
    expect(e4!.x).toBeCloseTo(bar.x + layout.barPaddingX + 0.25 * (bar.width - 2 * layout.barPaddingX), 5)
  })

  it('places accidentals according to key signature', () => {
    const make = (keyFifths: number, pitch: number) => {
      const staff = createScoreStaff('treble', {
        id: 'st',
        voices: [
          createScoreVoice('v', [
            createScoreEvent({
              id: 'e',
              tick: 0,
              durationTicks: 960,
              pitch,
              spelling: { step: 'F', alter: 1, octave: 4 },
              provenance: 'midi',
            }),
          ]),
        ],
      })
      const doc = createScoreDocument({
        id: 's',
        ppq: 960,
        tempoBpm: 120,
        timeSignature: '4/4',
        keyFifths,
        keyMode: 'major',
        parts: [createScorePart('P', { id: 'p', staves: [staff] })],
      })
      return buildScoreLayout(doc, { view: 'staff', barsPerRow: 4 })
    }
    // C 大调：F# 需临时升号
    expect(make(0, 66).notes[0]!.accidental).toBe('♯')
    // G 大调：F# 已在调号中，不重复显示
    expect(make(1, 66).notes[0]!.accidental).toBeNull()
  })

  it('computes fill/whole rests from event gaps', () => {
    const doc = twoBeatScore()
    const layout = buildScoreLayout(doc, { view: 'staff', barsPerRow: 2, minDurationTicks: 7680 })
    expect(layout.rests.length).toBeGreaterThanOrEqual(2)
    const bar0Rests = layout.rests.filter((r) => r.barIndex === 0)
    expect(bar0Rests).toHaveLength(1)
    expect(bar0Rests[0]).toMatchObject({ kind: 'half', wholeBar: false, durationTicks: 1920 })
    const bar1Rests = layout.rests.filter((r) => r.barIndex === 1)
    expect(bar1Rests).toHaveLength(1)
    expect(bar1Rests[0]).toMatchObject({ kind: 'whole', wholeBar: true, durationTicks: 3840 })
  })

  it('computes jianpu degrees, octave dots and 1=X key labels', () => {
    const doc = scoreFromMidiNotes(
      [
        createMidiNote(60, 0, 0.5), // C4 → 1
        createMidiNote(67, 0.5, 0.5), // G4 → 5
        createMidiNote(72, 1, 0.5), // C5 → 1 高八度
        createMidiNote(71, 1.5, 0.5), // B4 → 7
      ],
      {
        tempo: 120,
        timeSignature: '4/4',
        grid: 'off',
        ppq: 960,
        key: { root: 'C', mode: 'major' },
      },
    )
    const layout = buildScoreLayout(doc, { view: 'jianpu', barsPerRow: 4, minDurationTicks: 3840 })
    expect(layout.notes.map((n) => n.degree)).toEqual([1, 5, 1, 7])
    expect(layout.notes.map((n) => n.octaveDots)).toEqual([0, 0, 1, 0])
    expect(keySignatureLabel(0)).toBe('C')
    expect(keySignatureLabel(1)).toBe('G')
    expect(keySignatureLabel(-2)).toBe('Bb')
    expect(keySignatureLabel(6)).toBe('F#')
  })

  it('maps ticks to cursor coordinates and coordinates back to ticks', () => {
    const doc = twoBeatScore()
    const layout = buildScoreLayout(doc, { view: 'staff', barsPerRow: 2, minDurationTicks: 7680 })
    const p0 = layoutPointForTick(layout, 0)
    expect(p0).toMatchObject({ x: 0, y: 0, system: 0, barIndex: 0 })
    const pEnd = layoutPointForTick(layout, 3840)
    expect(pEnd).toMatchObject({ x: 220, y: 0, barIndex: 1 })
    const pLast = layoutPointForTick(layout, 7680)
    expect(pLast.x).toBe(440)
    expect(pLast.barIndex).toBe(1)

    const hit = layoutTickAtPoint(layout, 220, 10)
    expect(hit).toMatchObject({ tick: 3840, barIndex: 1, system: 0 })
    const hitMid = layoutTickAtPoint(layout, 110, 10)
    expect(hitMid.tick).toBe(1920)
    // 超出范围安全 clamp
    expect(layoutPointForTick(layout, -100).x).toBe(0)
    expect(layoutPointForTick(layout, 99999).x).toBe(440)
  })

  it('uses clef and handles empty score with one bar', () => {
    const staff = createScoreStaff('bass',{ id:'s', voices:[createScoreVoice('v')]})
    const doc = createScoreDocument({
      id: 'empty',
      ppq: 960,
      tempoBpm: 120,
      timeSignature: '3/4',
      keyFifths: 0,
      keyMode: 'major',
      parts: [createScorePart('Bass', { id: 'p', staves: [staff] })],
    })
    const layout = buildScoreLayout(doc, { view: 'staff' })
    expect(layout.barCount).toBe(1)
    expect(layout.bars[0]!.timeSig).toEqual({ beats: 3, beatType: 4 })
    expect(layout.bars[0]!.durationTicks).toBe(2880)
    expect(layout.notes).toHaveLength(0)
    expect(layout.rests).toHaveLength(1)
    expect(layout.rests[0]!.wholeBar).toBe(true)
    expect(layout.clef).toBe('bass')
  })
})
