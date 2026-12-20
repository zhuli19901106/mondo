// 轻量 SVG 五线谱视图（A1）：消费纯函数 layout，不反向修改 Score 模型。

import type { MouseEvent } from 'react'
import {
  layoutPointForTick,
  layoutTickAtPoint,
  type ScoreLayout,
  type ScoreNoteLayout,
  type ScoreRestLayout,
} from '../../score/layout'
import type { ScoreClef } from '../../score/model'

export interface ScoreViewSharedProps {
  layout: ScoreLayout
  cursorTick: number | null
  loopBarIndexes?: ReadonlySet<number>
  selectedBarIndex?: number | null
  onSeekTick: (tick: number) => void
  onOpenClipFromNote?: () => void
}

function clefLabel(clef: ScoreClef): string {
  switch (clef) {
    case 'bass':
      return 'F'
    case 'alto':
      return 'C'
    case 'percussion':
      return '鼓'
    case 'jianpu':
      return '简'
    default:
      return 'G'
  }
}

function spellingName(note: ScoreNoteLayout): string {
  const { step, alter, octave } = note.spelling
  const acc = alter > 0 ? '#'.repeat(Math.min(2, alter)) : alter < 0 ? 'b'.repeat(Math.min(2, -alter)) : ''
  return `${step}${acc}${octave}`
}

function restShape(rest: ScoreRestLayout, barX: number, barWidth: number) {
  if (rest.wholeBar) {
    const cx = barX + barWidth / 2
    return (
      <rect
        x={cx - 5}
        y={rest.y - 2}
        width={10}
        height={4}
        rx={1}
        className="score-rest-shape"
      />
    )
  }
  const x = rest.x + Math.min(rest.width / 2, 8)
  const y = rest.y
  switch (rest.kind) {
    case 'whole':
      return (
        <rect
          x={x - 5}
          y={y - 2}
          width={10}
          height={4}
          rx={1}
          className="score-rest-shape"
        />
      )
    case 'half':
      return (
        <rect
          x={x - 5}
          y={y - 6}
          width={10}
          height={4}
          rx={1}
          className="score-rest-shape"
        />
      )
    case 'quarter':
      return (
        <path
          d={`M ${x - 2} ${y - 10} l 5 6 l -4 5 l 4 5 l -5 4`}
          className="score-rest-stroke"
        />
      )
    case 'eighth':
      return (
        <g>
          <line x1={x - 3} x2={x + 4} y1={y - 9} y2={y + 7} className="score-rest-stroke" />
          <circle cx={x - 1} cy={y - 7} r={1.8} className="score-rest-shape" />
        </g>
      )
    default:
      return (
        <g>
          <line x1={x - 4} x2={x + 3} y1={y - 9} y2={y + 7} className="score-rest-stroke" />
          <line x1={x} x2={x + 7} y1={y - 10} y2={y + 6} className="score-rest-stroke" />
          <circle cx={x - 2} cy={y - 7} r={1.8} className="score-rest-shape" />
        </g>
      )
  }
}

export function StaffView({
  layout,
  cursorTick,
  loopBarIndexes,
  onSeekTick,
  onOpenClipFromNote,
}: ScoreViewSharedProps) {
  const barByIndex = new Map(layout.bars.map((bar) => [bar.index, bar]))
  const notesByBar = new Map<number, ScoreNoteLayout[]>()
  for (const note of layout.notes) {
    const list = notesByBar.get(note.barIndex) ?? []
    list.push(note)
    notesByBar.set(note.barIndex, list)
  }
  const restsByBar = new Map<number, ScoreRestLayout[]>()
  for (const rest of layout.rests) {
    const list = restsByBar.get(rest.barIndex) ?? []
    list.push(rest)
    restsByBar.set(rest.barIndex, list)
  }
  const cursor = cursorTick !== null ? layoutPointForTick(layout, cursorTick) : null

  const handleClick = (e: MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const hit = layoutTickAtPoint(layout, e.clientX - rect.left, e.clientY - rect.top)
    onSeekTick(hit.tick)
  }

  return (
    <svg
      className="score-svg score-staff-svg"
      width={layout.totalWidth}
      height={layout.totalHeight}
      viewBox={`0 0 ${layout.totalWidth} ${layout.totalHeight}`}
      onClick={handleClick}
      role="img"
      aria-label={`五线谱 ${layout.partName}`}
      data-score-view="staff"
    >
      {layout.bars.map((bar) => {
        const prev = layout.bars[bar.index - 1]
        const systemStart = bar.col === 0
        const timeSigChanged =
          !prev ||
          prev.timeSig.beats !== bar.timeSig.beats ||
          prev.timeSig.beatType !== bar.timeSig.beatType
        const barNotes = notesByBar.get(bar.index) ?? []
        const barRests = restsByBar.get(bar.index) ?? []
        return (
          <g key={bar.index} data-bar-index={bar.index} data-bar-number={bar.number}>
            {loopBarIndexes?.has(bar.index) && (
              <rect
                x={bar.x + 1}
                y={bar.y + 1}
                width={bar.width - 2}
                height={bar.height - 2}
                className="score-loop-bar"
              />
            )}
            <text x={bar.x + 8} y={bar.y + 16} className="score-bar-number">
              {bar.number}
            </text>
            {(systemStart || timeSigChanged) && (
              <text x={bar.x + 28} y={bar.y + 16} className="score-clef-label">
                {systemStart ? `${clefLabel(layout.clef)} · ` : ''}
                {bar.timeSig.beats}/{bar.timeSig.beatType}
              </text>
            )}
            {[0, 1, 2, 3, 4].map((line) => {
              const y = bar.staffTop + line * layout.lineGap
              return (
                <line
                  key={line}
                  x1={bar.x}
                  x2={bar.x + bar.width}
                  y1={y}
                  y2={y}
                  className="score-staff-line"
                />
              )
            })}
            <line
              x1={bar.x + bar.width}
              x2={bar.x + bar.width}
              y1={bar.staffTop - 6}
              y2={bar.staffBottom + 6}
              className="score-bar-line"
            />
            {barRests.map((rest) => (
              <g key={rest.id} data-rest-id={rest.id}>
                {restShape(rest, bar.x, bar.width)}
              </g>
            ))}
            {barNotes.map((note) => {
              const barInfo = barByIndex.get(note.barIndex) ?? bar
              const whole = note.durationTicks >= barInfo.beatTicks * 4 - 1
              const hollow = note.durationTicks >= barInfo.beatTicks * 2 - 1
              const stemX = note.x + (note.stemUp ? 5.2 : -5.2)
              const stemEnd = note.stemUp ? note.y - 26 : note.y + 26
              const title = `${spellingName(note)}${
                note.isLowConfidence ? ' · 低置信转写' : ''
              }`
              return (
                <g
                  key={note.id}
                  data-note-id={note.id}
                  data-pitch={note.pitch}
                  data-low-confidence={note.isLowConfidence ? 'true' : undefined}
                  onClick={(e) => {
                    e.stopPropagation()
                    onSeekTick(note.tick)
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation()
                    onSeekTick(note.tick)
                    onOpenClipFromNote?.()
                  }}
                  style={{ cursor: 'pointer' }}
                >
                  <title>{title}</title>
                  {note.ledgerLines.map((ly, i) => (
                    <line
                      key={i}
                      x1={note.x - 9}
                      x2={note.x + 9}
                      y1={ly}
                      y2={ly}
                      className="score-ledger"
                    />
                  ))}
                  {note.accidental && (
                    <text
                      x={note.x - 15}
                      y={note.y + 3.5}
                      className="score-accidental"
                      data-accidental={note.accidental}
                    >
                      {note.accidental}
                    </text>
                  )}
                  <ellipse
                    cx={note.x}
                    cy={note.y}
                    rx={5.2}
                    ry={3.8}
                    transform={`rotate(-20 ${note.x} ${note.y})`}
                    className={`score-note-head${note.isLowConfidence ? ' low' : ''}${
                      hollow ? ' hollow' : ''
                    }`}
                  />
                  {!whole && (
                    <>
                      <line
                        x1={stemX}
                        x2={stemX}
                        y1={note.y}
                        y2={stemEnd}
                        className={`score-note-stem${note.isLowConfidence ? ' low' : ''}`}
                      />
                      {note.flags > 0 && (
                        <path
                          d={
                            note.stemUp
                              ? `M ${stemX} ${stemEnd} q 8 4 8 14`
                              : `M ${stemX} ${stemEnd} q 8 -4 8 -14`
                          }
                          className={`score-note-flag${note.isLowConfidence ? ' low' : ''}`}
                        />
                      )}
                      {note.flags > 1 && (
                        <path
                          d={
                            note.stemUp
                              ? `M ${stemX} ${stemEnd + 7} q 8 4 8 14`
                              : `M ${stemX} ${stemEnd - 7} q 8 -4 8 -14`
                          }
                          className={`score-note-flag${note.isLowConfidence ? ' low' : ''}`}
                        />
                      )}
                    </>
                  )}
                </g>
              )
            })}
          </g>
        )
      })}
      {cursor && (
        <g className="score-cursor" pointerEvents="none">
          <line
            x1={cursor.x}
            x2={cursor.x}
            y1={cursor.y + 2}
            y2={cursor.y + cursor.height - 2}
            className="score-playhead"
          />
          <polygon
            points={`${cursor.x - 4},${cursor.y + 2} ${cursor.x + 4},${cursor.y + 2} ${cursor.x},${cursor.y + 8}`}
            className="score-playhead-head"
          />
        </g>
      )}
    </svg>
  )
}
