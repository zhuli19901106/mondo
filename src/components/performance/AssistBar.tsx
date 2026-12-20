// 和弦/音阶辅助条（B3）：高亮工程调性自然音阶、Latch 保持开关、7 级自然三和弦一键触发/保持。

import type { ProjectKey } from '../../audio/Clip'
import { noteName } from '../../audio/theory'
import type { DiatonicChordAssist } from '../../performance/assist'

export interface AssistBarProps {
  keySig: ProjectKey
  chords: DiatonicChordAssist[]
  scaleHighlight: boolean
  onToggleScaleHighlight: () => void
  latchOn: boolean
  onToggleLatch: () => void
  activeChordDegree: number | null
  onChordDown: (degree: number, pointerId: string) => void
  onChordUp: (degree: number, pointerId: string) => void
}

export function AssistBar({
  keySig,
  chords,
  scaleHighlight,
  onToggleScaleHighlight,
  latchOn,
  onToggleLatch,
  activeChordDegree,
  onChordDown,
  onChordUp,
}: AssistBarProps) {
  const modeLabel = keySig.mode === 'minor' ? '小调' : '大调'
  return (
    <div className="perf-assist-bar" data-perf-assist-bar>
      <span className="perf-assist-label">辅助</span>
      <button
        type="button"
        className={`score-btn ${scaleHighlight ? 'active' : ''}`}
        onClick={onToggleScaleHighlight}
        title="高亮当前工程调性的自然音阶（键盘与弦乐指板）"
        aria-pressed={scaleHighlight}
        data-perf-scale-toggle
      >
        音阶高亮
      </button>
      <span className="perf-assist-key" data-perf-scale-key>
        音阶：{keySig.root} {modeLabel}
      </span>
      <button
        type="button"
        className={`score-btn ${latchOn ? 'active' : ''}`}
        onClick={onToggleLatch}
        title="Latch 保持：按一下持续发声，再按一次关闭（演奏面音符与和弦条均生效）；关闭 Latch、切换目标/演奏面、全部停音会释放"
        aria-pressed={latchOn}
        data-perf-latch
      >
        Latch 保持
      </button>
      <span className="perf-assist-sep" />
      <div className="perf-chord-strip" role="group" aria-label="和弦辅助条">
        {chords.map((chord) => {
          const active = activeChordDegree === chord.degree
          return (
            <button
              key={chord.degree}
              type="button"
              className={`perf-chord-btn${active ? ' active' : ''}`}
              data-chord-degree={chord.degree}
              data-chord-symbol={chord.symbol}
              data-active={active ? 'true' : undefined}
              title={`${chord.roman} · ${chord.symbol}（${chord.pitches
                .map((pitch) => noteName(pitch))
                .join(' ')}）`}
              onPointerDown={(e) => {
                if (e.button !== 0 && e.pointerType === 'mouse') return
                e.preventDefault()
                try {
                  e.currentTarget.setPointerCapture(e.pointerId)
                } catch {
                  /* ignore */
                }
                onChordDown(chord.degree, String(e.pointerId))
              }}
              onPointerUp={(e) => onChordUp(chord.degree, String(e.pointerId))}
              onPointerCancel={(e) => onChordUp(chord.degree, String(e.pointerId))}
              onLostPointerCapture={(e) =>
                onChordUp(chord.degree, String(e.pointerId))
              }
            >
              <span className="perf-chord-roman">{chord.roman}</span>
              <span className="perf-chord-symbol">{chord.symbol}</span>
            </button>
          )
        })}
      </div>
      <span className="perf-assist-hint">
        按住和弦触发；Latch 开时点一下保持 / 再点关闭
      </span>
    </div>
  )
}
