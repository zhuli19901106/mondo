// 轻量 SVG 简谱视图（A1）：首调数字 + 升降记号 + 八度点 + 减时线，消费同一 layout。

import type { MouseEvent } from 'react'
import {
  layoutPointForTick,
  layoutTickAtPoint,
  type ScoreLayout,
  type ScoreNoteLayout,
} from '../../score/layout'
import type { ScoreViewSharedProps } from './StaffView'
import { keySignatureLabel } from '../../score/spell'

function spellingName(note: ScoreNoteLayout): string {
  const { step, alter, octave } = note.spelling
  const acc = alter > 0 ? '#'.repeat(Math.min(2, alter)) : alter < 0 ? 'b'.repeat(Math.min(2, -alter)) : ''
  return `${step}${acc}${octave}`
}

export function JianpuView({
  layout,
  cursorTick,
  loopBarIndexes,
  onSeekTick,
  onOpenClipFromNote,
}: ScoreViewSharedProps) {
  const notesByBar = new Map<number, ScoreNoteLayout[]>()
  for (const note of layout.notes) {
    const list = notesByBar.get(note.barIndex) ?? []
    list.push(note)
    notesByBar.set(note.barIndex, list)
  }
  const restsByBar = new Map<number, typeof layout.rests>()
  for (const rest of layout.rests) {
    const list = restsByBar.get(rest.barIndex) ?? []
    list.push(rest)
    restsByBar.set(rest.barIndex, list)
  }
  const cursor = cursorTick !== null ? layoutPointForTick(layout, cursorTick) : null
  const rowTop = (system: number) => system * layout.rowHeight

  const handleClick = (e: MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const hit = layoutTickAtPoint(layout, e.clientX - rect.left, e.clientY - rect.top)
    onSeekTick(hit.tick)
  }

  return (
    <svg
      className="score-svg score-jianpu-svg"
      width={layout.totalWidth}
      height={layout.totalHeight}
      viewBox={`0 0 ${layout.totalWidth} ${layout.totalHeight}`}
      onClick={handleClick}
      role="img"
      aria-label={`简谱 ${layout.partName}`}
      data-score-view="jianpu"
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
            <line
              x1={bar.x}
              x2={bar.x}
              y1={rowTop(bar.system) + 22}
              y2={bar.y + bar.height - 14}
              className="score-bar-line"
            />
            <line
              x1={bar.x + bar.width}
              x2={bar.x + bar.width}
              y1={rowTop(bar.system) + 22}
              y2={bar.y + bar.height - 14}
              className="score-bar-line"
            />
            <text x={bar.x + 8} y={bar.y + 16} className="score-bar-number">
              {bar.number}
            </text>
            {(systemStart || timeSigChanged) && (
              <text x={bar.x + 28} y={bar.y + 16} className="score-clef-label">
                {bar.timeSig.beats}/{bar.timeSig.beatType} · 1=
                {keySignatureLabel(bar.keyFifths)}
              </text>
            )}
            {barRests.map((rest) => {
              const x = rest.wholeBar
                ? bar.x + bar.width / 2
                : rest.x + Math.min(rest.width / 2, 10)
              return (
                <g key={rest.id} data-rest-id={rest.id}>
                  <text x={x} y={rest.y + 4} textAnchor="middle" className="score-jianpu-rest">
                    0
                  </text>
                  {Array.from({ length: rest.underlines }).map((_, i) => (
                    <line
                      key={i}
                      x1={x - 7}
                      x2={x + 7}
                      y1={rest.y + 10 + i * 4}
                      y2={rest.y + 10 + i * 4}
                      className="score-jianpu-underline"
                    />
                  ))}
                </g>
              )
            })}
            {barNotes.map((note) => {
              const degreeText = note.degree !== null ? String(note.degree) : '?'
              const dotsAbove = Math.max(0, note.octaveDots)
              const dotsBelow = Math.max(0, -note.octaveDots)
              return (
                <g
                  key={note.id}
                  data-note-id={note.id}
                  data-pitch={note.pitch}
                  data-degree={note.degree ?? ''}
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
                  <title>{spellingName(note) + (note.isLowConfidence ? ' · 低置信转写' : '')}</title>
                  {note.accidental && (
                    <text
                      x={note.x + 9}
                      y={note.y - 7}
                      className="score-jianpu-accidental"
                      data-accidental={note.accidental}
                    >
                      {note.accidental}
                    </text>
                  )}
                  <text
                    x={note.x}
                    y={note.y + 5}
                    textAnchor="middle"
                    className={`score-jianpu-digit${note.isLowConfidence ? ' low' : ''}`}
                  >
                    {degreeText}
                  </text>
                  {Array.from({ length: dotsAbove }).map((_, i) => (
                    <circle
                      key={`up${i}`}
                      cx={note.x}
                      cy={note.y - 15 - i * 5}
                      r={1.8}
                      className={`score-jianpu-dot${note.isLowConfidence ? ' low' : ''}`}
                    />
                  ))}
                  {Array.from({ length: dotsBelow }).map((_, i) => (
                    <circle
                      key={`down${i}`}
                      cx={note.x}
                      cy={note.y + 15 + i * 5}
                      r={1.8}
                      className={`score-jianpu-dot${note.isLowConfidence ? ' low' : ''}`}
                    />
                  ))}
                  {Array.from({ length: note.underlines }).map((_, i) => (
                    <line
                      key={`line${i}`}
                      x1={note.x - 7}
                      x2={note.x + 7}
                      y1={note.y + 10 + i * 4}
                      y2={note.y + 10 + i * 4}
                      className={`score-jianpu-underline${note.isLowConfidence ? ' low' : ''}`}
                    />
                  ))}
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
