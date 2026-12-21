// 乐谱工作区（A1）：MIDI clip → ScoreDocument → 五线谱/简谱 SVG + 播放光标/点击定位/小节循环。

import { useEffect, useMemo, useRef, useState } from 'react'
import { getAudioEngine } from '../../audio/AudioEngine'
import { isMidiClip } from '../../audio/Clip'
import { playScoreClip, seekScoreClip } from '../../audio/scoreTransport'
import { useProjectStore } from '../../state/projectStore'
import { buildScoreLayout, layoutPointForTick, type ScoreViewMode } from '../../score/layout'
import { scoreFromMidiClip, type ScoreQuantizeGrid } from '../../score/midiAdapter'
import { secToTick, tickToSec } from '../../score/time'
import {
  applyCoachViewPatch,
  buildCoachViewPatch,
  buildScoreCoachReport,
  type ScoreCoachSuggestion,
} from '../../score/coach'
import { mapAudioTimeToScore } from '../../score/scoreFollowing'
import { StaffView } from './StaffView'
import { JianpuView } from './JianpuView'
import { ScoreCoachPanel } from './ScoreCoachPanel'
import { ScoreFollowDialog, type ScoreFollowPreviewState } from './ScoreFollowDialog'

const BASE_BAR_WIDTH = 220

function formatLocalTime(sec: number): string {
  const t = Math.max(0, sec)
  const m = Math.floor(t / 60)
  const s = t - m * 60
  return `${m}:${s.toFixed(2).padStart(5, '0')}`
}

export function ScoreWorkspace() {
  const clips = useProjectStore((s) => s.project.clips)
  const tracks = useProjectStore((s) => s.project.tracks)
  const tempo = useProjectStore((s) => s.project.tempo)
  const timeSignature = useProjectStore((s) => s.project.timeSignature)
  const key = useProjectStore((s) => s.project.key)
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const currentTime = useProjectStore((s) => s.currentTime)
  const isPlaying = useProjectStore((s) => s.isPlaying)
  const loopStart = useProjectStore((s) => s.loopStart)
  const loopEnd = useProjectStore((s) => s.loopEnd)

  const [viewMode, setViewMode] = useState<ScoreViewMode>('staff')
  const [grid, setGrid] = useState<ScoreQuantizeGrid>('1/16')
  const [zoom, setZoom] = useState(1)
  const [viewWidth, setViewWidth] = useState(1000)
  const [error, setError] = useState<string | null>(null)
  const [coachOpen, setCoachOpen] = useState(false)
  const [coachAcceptedIds, setCoachAcceptedIds] = useState<string[]>([])
  const [coachRejectedIds, setCoachRejectedIds] = useState<string[]>([])
  const [coachPreviewId, setCoachPreviewId] = useState<string | null>(null)
  const [coachNotice, setCoachNotice] = useState<string | null>(null)
  const [followOpen, setFollowOpen] = useState(false)
  const [followPreview, setFollowPreview] = useState<ScoreFollowPreviewState | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const coachPreviewLoopRef = useRef<{ start: number | null; end: number | null } | null>(null)

  const midiClips = useMemo(() => clips.filter(isMidiClip), [clips])
  const activeClip = useMemo(
    () => midiClips.find((clip) => clip.id === currentClipId) ?? null,
    [midiClips, currentClipId],
  )
  const activeTrack = useMemo(
    () => (activeClip ? tracks.find((track) => track.id === activeClip.trackId) ?? null : null),
    [tracks, activeClip],
  )

  // 进入乐谱页但当前没有选中 MIDI 片段时，自动选择第一个 MIDI 片段
  useEffect(() => {
    if (activeClip) return
    if (midiClips.length === 0) return
    const first = midiClips[0]!
    const state = useProjectStore.getState()
    state.selectClip(first.id)
  }, [activeClip, midiClips])

  // 容器宽度 → barsPerRow
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      setViewWidth(Math.max(320, el.clientWidth))
    })
    ro.observe(el)
    setViewWidth(Math.max(320, el.clientWidth))
    return () => ro.disconnect()
  }, [])

  const baseScore = useMemo(() => {
    if (!activeClip) return null
    return scoreFromMidiClip(activeClip, {
      tempo,
      timeSignature,
      key,
      grid,
      partName: activeClip.name,
      title: activeClip.name,
      clef: activeTrack?.drumKit ? 'percussion' : undefined,
    })
  }, [activeClip, tempo, timeSignature, key, grid, activeTrack?.drumKit])

  // A5-2：本地确定性分析生成难度摘要与建议（视图/练习），不改工程数据
  const coachReport = useMemo(() => {
    if (!baseScore) return null
    return buildScoreCoachReport(baseScore, { tempo, currentKey: key })
  }, [baseScore, tempo, key])

  const visibleCoachReport = useMemo(() => {
    if (!coachReport) return null
    return {
      ...coachReport,
      suggestions: coachReport.suggestions.filter(
        (suggestion) => !coachRejectedIds.includes(suggestion.id),
      ),
    }
  }, [coachReport, coachRejectedIds])

  const coachPatch = useMemo(() => {
    if (!coachReport) return {}
    return buildCoachViewPatch(coachReport, coachAcceptedIds, coachPreviewId)
  }, [coachReport, coachAcceptedIds, coachPreviewId])

  // 乐谱显示对象：基础谱面 + 建议视图补丁（克隆，不写工程）
  const score = useMemo(() => {
    if (!baseScore) return null
    return applyCoachViewPatch(baseScore, coachPatch)
  }, [baseScore, coachPatch])

  // 切换片段或改变影响谱面/建议的参数时，重置建议状态与音频跟随预览
  useEffect(() => {
    setCoachAcceptedIds([])
    setCoachRejectedIds([])
    setCoachPreviewId(null)
    setCoachNotice(null)
    coachPreviewLoopRef.current = null
    setFollowPreview(null)
  }, [activeClip?.id, grid, tempo, key.root, key.mode])

  const minDurationTicks = useMemo(() => {
    if (!score || !activeClip) return 0
    return Math.max(0, secToTick(activeClip.duration, score.ppq, score.tempoMap))
  }, [score, activeClip])

  const barsPerRow = useMemo(() => {
    const barWidth = Math.round(BASE_BAR_WIDTH * zoom)
    return Math.max(1, Math.min(8, Math.floor(Math.max(1, viewWidth - 32) / Math.max(1, barWidth))))
  }, [viewWidth, zoom])

  const layout = useMemo(() => {
    if (!score) return null
    return buildScoreLayout(score, {
      view: viewMode,
      zoom,
      barsPerRow,
      minDurationTicks,
      staffIndex: 0,
    })
  }, [score, viewMode, zoom, barsPerRow, minDurationTicks])

  // 左右手/双谱表视图（A5-2）：仅在建议补丁生成第二谱表时排版
  const secondaryLayout = useMemo(() => {
    if (!score || (score.parts[0]?.staves.length ?? 0) < 2) return null
    return buildScoreLayout(score, {
      view: viewMode,
      zoom,
      barsPerRow,
      minDurationTicks,
      staffIndex: 1,
    })
  }, [score, viewMode, zoom, barsPerRow, minDurationTicks])

  const staffLayouts = useMemo(
    () => [layout, secondaryLayout].filter((item): item is NonNullable<typeof item> => item !== null),
    [layout, secondaryLayout],
  )

  const clipStart = activeClip?.startTime ?? 0
  const clipEnd = activeClip ? activeClip.startTime + activeClip.duration : 0
  const inClip =
    activeClip !== null &&
    currentTime >= clipStart - 0.02 &&
    currentTime <= clipEnd + 0.02
  const cursorTick =
    score && activeClip && inClip
      ? secToTick(
          Math.max(0, Math.min(activeClip.duration, currentTime - clipStart)),
          score.ppq,
          score.tempoMap,
        )
      : null

  // A5-1：音频跟随预览（仅谱面光标/位置提示，不改工程）
  const followMapped = useMemo(() => {
    if (!followPreview || !followPreview.result.success || !score) return null
    const { clipStartTime, clipOffsetSec, clipDuration, result } = followPreview
    if (
      currentTime < clipStartTime - 0.02 ||
      currentTime > clipStartTime + clipDuration + 0.03
    ) {
      return null
    }
    const audioSourceTime = clipOffsetSec + (currentTime - clipStartTime)
    const mapping = mapAudioTimeToScore(result, audioSourceTime)
    if (!mapping) return null
    return {
      scoreTimeSec: mapping.scoreTimeSec,
      confidence: mapping.confidence,
      scoreTick: secToTick(mapping.scoreTimeSec, score.ppq, score.tempoMap),
    }
  }, [followPreview, currentTime, score])
  const displayCursorTick = followMapped ? followMapped.scoreTick : cursorTick

  const activeBarIndex = useMemo(() => {
    if (!layout || displayCursorTick === null) return 0
    return layoutPointForTick(layout, displayCursorTick).barIndex
  }, [layout, displayCursorTick])

  const loopBarIndexes = useMemo(() => {
    if (!layout || !score || !activeClip || loopStart === null || loopEnd === null) return undefined
    const set = new Set<number>()
    for (const bar of layout.bars) {
      const barStart = clipStart + tickToSec(bar.startTick, layout.ppq, score.tempoMap)
      const barEnd = clipStart + tickToSec(bar.endTick, layout.ppq, score.tempoMap)
      if (barStart < loopEnd - 1e-4 && barEnd > loopStart + 1e-4) set.add(bar.index)
    }
    return set.size > 0 ? set : undefined
  }, [layout, score, activeClip, clipStart, loopStart, loopEnd])

  const cursorSystem = useMemo(() => {
    if (!layout || displayCursorTick === null) return null
    return layoutPointForTick(layout, displayCursorTick).system
  }, [layout, displayCursorTick])

  // 播放到新的一行时自动纵向滚动跟随
  useEffect(() => {
    if (cursorSystem === null || !layout || !scrollRef.current) return
    const el = scrollRef.current
    const top = cursorSystem * layout.rowHeight
    const pad = 18
    if (top < el.scrollTop + pad) {
      el.scrollTop = Math.max(0, top - pad)
    } else if (top + layout.rowHeight > el.scrollTop + el.clientHeight - pad) {
      el.scrollTop = Math.min(
        Math.max(0, el.scrollHeight - el.clientHeight),
        top + layout.rowHeight - el.clientHeight + pad,
      )
    }
  }, [cursorSystem, layout])

  const isLoopRange = (start: number, end: number): boolean =>
    loopStart !== null &&
    loopEnd !== null &&
    Math.abs(loopStart - start) < 0.02 &&
    Math.abs(loopEnd - end) < 0.02

  const handleSelectClip = (clipId: string) => {
    const state = useProjectStore.getState()
    const clip = state.project.clips.find((c) => c.id === clipId && c.kind === 'midi')
    if (!clip) return
    getAudioEngine().stop()
    state.setPlaying(false)
    state.setPaused(false)
    state.clearLoop()
    state.selectClip(clip.id)
    state.setCurrentTime(clip.startTime)
    state.clearPlayStartMarker()
    setFollowOpen(false)
    setError(null)
  }

  const handlePlayPause = async () => {
    const engine = getAudioEngine()
    const state = useProjectStore.getState()
    setError(null)
    if (engine.isPlaying) {
      await engine.pause()
      state.setPlaying(false)
      state.setPaused(true)
      return
    }
    try {
      await playScoreClip()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  /** 播放中调整循环/预览范围后重启乐谱播放；失败时把错误显示到面板，不静默吞掉。 */
  const resumeScorePlayback = (time: number) => {
    void playScoreClip(time).catch((err) => {
      setError(err instanceof Error ? err.message : String(err))
    })
  }

  const handleSeekTick = (tick: number) => {
    if (!activeClip || !score) return
    const local = tickToSec(tick, score.ppq, score.tempoMap)
    seekScoreClip(activeClip.startTime + local)
  }

  const toggleLoopBar = () => {
    if (!activeClip || !score || !layout) return
    const bar = layout.bars[activeBarIndex] ?? layout.bars[0]
    if (!bar) return
    const start = activeClip.startTime + tickToSec(bar.startTick, score.ppq, score.tempoMap)
    const end = activeClip.startTime + tickToSec(bar.endTick, score.ppq, score.tempoMap)
    const state = useProjectStore.getState()
    if (isLoopRange(start, end)) {
      state.clearLoop()
    } else {
      state.setLoopStart(start)
      state.setLoopEnd(end)
    }
    if (getAudioEngine().isPlaying) {
      resumeScorePlayback(state.currentTime)
    }
  }

  const toggleLoopClip = () => {
    if (!activeClip) return
    const start = activeClip.startTime
    const end = activeClip.startTime + activeClip.duration
    const state = useProjectStore.getState()
    if (isLoopRange(start, end)) {
      state.clearLoop()
    } else {
      state.setLoopStart(start)
      state.setLoopEnd(end)
    }
    if (getAudioEngine().isPlaying) {
      resumeScorePlayback(state.currentTime)
    }
  }

  const loopBarActive =
    layout && activeClip && score
      ? (() => {
          const bar = layout.bars[activeBarIndex]
          if (!bar) return false
          const start = activeClip.startTime + tickToSec(bar.startTick, score.ppq, score.tempoMap)
          const end = activeClip.startTime + tickToSec(bar.endTick, score.ppq, score.tempoMap)
          return isLoopRange(start, end)
        })()
      : false
  const loopClipActive =
    activeClip !== null && isLoopRange(activeClip.startTime, activeClip.startTime + activeClip.duration)

  const openPianoRoll = () => {
    if (!activeClip) return
    const state = useProjectStore.getState()
    state.selectClip(activeClip.id)
    state.setView('detail')
  }

  const loopInfo =
    loopStart !== null && loopEnd !== null && activeClip
      ? `${formatLocalTime(loopStart - clipStart)} – ${formatLocalTime(loopEnd - clipStart)}`
      : null

  const practiceLoopRangeFor = (suggestion: ScoreCoachSuggestion) => {
    if (!activeClip || !score || !suggestion.rangeTicks) return null
    const start =
      activeClip.startTime + tickToSec(suggestion.rangeTicks.startTick, score.ppq, score.tempoMap)
    const end =
      activeClip.startTime + tickToSec(suggestion.rangeTicks.endTick, score.ppq, score.tempoMap)
    if (!(end - start > 0.01)) return null
    return { start, end }
  }

  const loopMatchesPractice = (suggestion: ScoreCoachSuggestion): boolean => {
    const range = practiceLoopRangeFor(suggestion)
    if (!range || loopStart === null || loopEnd === null) return false
    return Math.abs(loopStart - range.start) < 0.02 && Math.abs(loopEnd - range.end) < 0.02
  }

  const restorePreviewLoop = () => {
    const previous = coachPreviewLoopRef.current
    coachPreviewLoopRef.current = null
    if (!previous) return
    const state = useProjectStore.getState()
    if (previous.start !== null && previous.end !== null) {
      state.setLoopStart(previous.start)
      state.setLoopEnd(previous.end)
    } else {
      state.clearLoop()
    }
    if (getAudioEngine().isPlaying) {
      resumeScorePlayback(state.currentTime)
    }
  }

  const applyPracticeLoop = (suggestion: ScoreCoachSuggestion, seekToStart: boolean) => {
    const range = practiceLoopRangeFor(suggestion)
    if (!range) return
    const state = useProjectStore.getState()
    state.setLoopStart(range.start)
    state.setLoopEnd(range.end)
    if (seekToStart) {
      seekScoreClip(range.start)
    } else if (getAudioEngine().isPlaying) {
      resumeScorePlayback(state.currentTime)
    }
  }

  const handlePreviewCoach = (suggestion: ScoreCoachSuggestion) => {
    if (coachPreviewId === suggestion.id) {
      if (suggestion.kind === 'practice') restorePreviewLoop()
      setCoachPreviewId(null)
      setCoachNotice('已取消预览')
      return
    }
    // 切换预览时先恢复上一条练习建议临时改动的循环
    if (coachPreviewId) {
      const previous = coachReport?.suggestions.find((item) => item.id === coachPreviewId)
      if (previous?.kind === 'practice') restorePreviewLoop()
    }
    if (suggestion.kind === 'practice') {
      const state = useProjectStore.getState()
      coachPreviewLoopRef.current = { start: state.loopStart, end: state.loopEnd }
      setCoachPreviewId(suggestion.id)
      applyPracticeLoop(suggestion, true)
      setCoachNotice(
        `预览：循环第 ${suggestion.barRange?.[0] ?? '?'} 小节，建议慢练 ${
          suggestion.suggestedTempo ?? tempo
        } BPM（不修改工程 BPM）`,
      )
      return
    }
    setCoachPreviewId(suggestion.id)
    setCoachNotice(`预览建议「${suggestion.title}」（仅乐谱视图，不写入工程）`)
  }

  const handleAcceptCoach = (suggestion: ScoreCoachSuggestion) => {
    if (suggestion.kind === 'practice') {
      const range = practiceLoopRangeFor(suggestion)
      if (!range) return
      // 接受练习建议即确认当前循环；丢弃之前预览保存的旧循环快照
      coachPreviewLoopRef.current = null
      applyPracticeLoop(suggestion, true)
      setCoachAcceptedIds((previous) =>
        previous.includes(suggestion.id) ? previous : [...previous, suggestion.id],
      )
      setCoachPreviewId(null)
      setCoachNotice(
        `已应用：循环第 ${suggestion.barRange?.[0] ?? '?'} 小节，建议慢练 ${
          suggestion.suggestedTempo ?? tempo
        } BPM（不修改工程 BPM）`,
      )
      return
    }
    setCoachAcceptedIds((previous) =>
      previous.includes(suggestion.id) ? previous : [...previous, suggestion.id],
    )
    if (coachPreviewId === suggestion.id) setCoachPreviewId(null)
    setCoachNotice(`已应用视图建议「${suggestion.title}」（仅乐谱视图，不写入工程）`)
  }

  const handleRejectCoach = (suggestion: ScoreCoachSuggestion) => {
    const wasAccepted = coachAcceptedIds.includes(suggestion.id)
    if (coachPreviewId === suggestion.id) {
      if (suggestion.kind === 'practice') restorePreviewLoop()
      setCoachPreviewId(null)
    }
    if (wasAccepted) {
      setCoachAcceptedIds((previous) => previous.filter((id) => id !== suggestion.id))
      if (suggestion.kind === 'practice' && loopMatchesPractice(suggestion)) {
        const state = useProjectStore.getState()
        state.clearLoop()
        if (getAudioEngine().isPlaying) {
          resumeScorePlayback(state.currentTime)
        }
      }
    }
    setCoachRejectedIds((previous) =>
      previous.includes(suggestion.id) ? previous : [...previous, suggestion.id],
    )
    setCoachNotice(`已拒绝并隐藏「${suggestion.title}」；可用“重置建议”恢复`)
  }

  const handleResetCoach = () => {
    if (coachPreviewId) {
      const preview = coachReport?.suggestions.find((item) => item.id === coachPreviewId)
      if (preview?.kind === 'practice') restorePreviewLoop()
    }
    const acceptedPractice = coachReport?.suggestions.find(
      (item) =>
        item.kind === 'practice' &&
        coachAcceptedIds.includes(item.id) &&
        loopMatchesPractice(item),
    )
    if (acceptedPractice && !coachPreviewId) {
      const state = useProjectStore.getState()
      state.clearLoop()
    }
    setCoachAcceptedIds([])
    setCoachRejectedIds([])
    setCoachPreviewId(null)
    setCoachNotice('已重置建议视图、已接受列表与练习循环')
  }

  return (
    <div
      className="score-workspace"
      data-score-workspace
      data-score-follow-active={followPreview ? 'true' : 'false'}
    >
      <div className="score-toolbar">
        <label className="score-field" title="选择要查看的 MIDI 片段">
          <span>片段</span>
          <select
            value={activeClip?.id ?? ''}
            onChange={(e) => handleSelectClip(e.target.value)}
            data-score-clip-select
          >
            {midiClips.length === 0 && <option value="">（无 MIDI 片段）</option>}
            {midiClips.map((clip) => {
              const track = tracks.find((t) => t.id === clip.trackId)
              return (
                <option key={clip.id} value={clip.id}>
                  {track ? `${track.name} · ` : ''}
                  {clip.name}
                </option>
              )
            })}
          </select>
        </label>

        <div className="score-mode-toggle" role="group" aria-label="谱面视图">
          <button
            type="button"
            className={viewMode === 'staff' ? 'active' : ''}
            onClick={() => setViewMode('staff')}
            data-score-mode="staff"
          >
            五线谱
          </button>
          <button
            type="button"
            className={viewMode === 'jianpu' ? 'active' : ''}
            onClick={() => setViewMode('jianpu')}
            data-score-mode="jianpu"
          >
            简谱
          </button>
        </div>

        <label className="score-field" title="谱面时间量化显示">
          <span>量化</span>
          <select
            value={grid}
            onChange={(e) => setGrid(e.target.value as ScoreQuantizeGrid)}
            data-score-grid-select
          >
            <option value="1/16">1/16</option>
            <option value="1/8">1/8</option>
            <option value="1/4">1/4</option>
            <option value="off">不量化</option>
          </select>
        </label>

        <label className="score-field score-zoom-field" title="谱面缩放">
          <span>缩放</span>
          <input
            type="range"
            min={0.6}
            max={2}
            step={0.1}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            data-score-zoom
          />
          <small>{zoom.toFixed(1)}×</small>
        </label>

        <span className="score-toolbar-sep" />

        <button
          type="button"
          className="score-btn primary"
          onClick={() => void handlePlayPause()}
          disabled={!activeClip}
          data-score-play
        >
          {isPlaying ? '⏸ 暂停' : '▶ 播放片段'}
        </button>
        <button
          type="button"
          className={`score-btn ${loopBarActive ? 'active' : ''}`}
          onClick={toggleLoopBar}
          disabled={!activeClip}
          title="循环当前小节（播放光标所在小节）"
          data-score-loop-bar
        >
          循环小节
        </button>
        <button
          type="button"
          className={`score-btn ${loopClipActive ? 'active' : ''}`}
          onClick={toggleLoopClip}
          disabled={!activeClip}
          title="循环当前谱面片段区间"
          data-score-loop-clip
        >
          循环整段
        </button>
        {(loopStart !== null || loopEnd !== null) && (
          <button
            type="button"
            className="score-btn"
            onClick={() => useProjectStore.getState().clearLoop()}
            data-score-loop-clear
          >
            清除循环
          </button>
        )}

        <div className="score-toolbar-spacer" />

        <button
          type="button"
          className={`score-btn${followPreview ? ' active' : ''}`}
          onClick={() => {
            setError(null)
            setFollowOpen(true)
          }}
          disabled={!activeClip}
          title="打开音频跟随对齐：选择工程音频片段，与当前乐谱做本地 chroma + DTW 对齐预览（不改工程）"
          data-score-follow-open
        >
          音频跟随
        </button>
        {followPreview && (
          <button
            type="button"
            className="score-btn"
            onClick={() => setFollowPreview(null)}
            title="清除音频跟随预览光标（不改工程）"
            data-score-follow-clear
          >
            清除跟随
          </button>
        )}
        <button
          type="button"
          className={`score-btn${coachOpen ? ' active' : ''}`}
          onClick={() => {
            setCoachNotice(null)
            setCoachOpen((open) => !open)
          }}
          disabled={!activeClip}
          title="打开练习与读谱建议（难度/调性拼写/声部谱号/慢练小节；提案式预览/接受/拒绝）"
          data-score-coach-toggle
        >
          练习建议
        </button>
        <button
          type="button"
          className="score-btn"
          onClick={openPianoRoll}
          disabled={!activeClip}
          title="打开当前片段的钢琴卷帘详情"
          data-score-open-pianoroll
        >
          钢琴卷帘
        </button>
      </div>

      <div className="score-meta">
        <strong>{activeClip?.name ?? '乐谱'}</strong>
        <span>
          {activeTrack?.name ?? '无轨道'} · {layout?.barCount ?? 0} 小节 ·{' '}
          {staffLayouts.reduce((sum, item) => sum + item.notes.length, 0)} 音符 · {tempo} BPM ·{' '}
          {timeSignature} · {key.root} {key.mode === 'major' ? '大调' : '小调'}
        </span>
        {loopInfo && <span className="score-loop-info">循环 {loopInfo}</span>}
        {activeTrack?.drumKit && <span className="score-badge">GM 鼓组（按音高显示）</span>}
        {coachPreviewId && (
          <span className="score-badge" data-score-coach-preview-badge>
            建议预览中
          </span>
        )}
        {coachAcceptedIds.length > 0 && (
          <span className="score-badge" data-score-coach-applied-badge>
            已应用 {coachAcceptedIds.length} 条建议
          </span>
        )}
        {followPreview && (
          <span
            className="score-badge score-follow-badge"
            data-score-follow-badge
            title="仅谱面光标跟随预览，不修改工程数据、音符或调性"
          >
            音频跟随：{followPreview.clipName} · 置信{' '}
            {Math.round((followPreview.result.averageConfidence ?? 0) * 100)}%
          </span>
        )}
        {error && <span className="score-error">{error}</span>}
      </div>

      {midiClips.length === 0 ? (
        <div className="score-empty">
          当前工程没有 MIDI 片段。先在编排视图新建 MIDI 轨或导入 MIDI / MusicXML 片段。
        </div>
      ) : !activeClip ? (
        <div className="score-empty">请选择一个 MIDI 片段查看乐谱。</div>
      ) : layout ? (
        <div className="score-main">
          <div className="score-scroll" ref={scrollRef}>
            <div
              className="score-page"
              data-testid="score-page"
              data-view={viewMode}
              data-bar-count={layout.barCount}
              data-note-count={staffLayouts.reduce((sum, item) => sum + item.notes.length, 0)}
              data-staff-count={staffLayouts.length}
            >
              {staffLayouts.map((staffLayout, index) =>
                viewMode === 'staff' ? (
                  <div
                    key={index}
                    className="score-staff-block"
                    data-staff-index={index}
                  >
                    <StaffView
                      layout={staffLayout}
                      cursorTick={displayCursorTick}
                      loopBarIndexes={loopBarIndexes}
                      selectedBarIndex={activeBarIndex}
                      onSeekTick={handleSeekTick}
                      onOpenClipFromNote={openPianoRoll}
                    />
                  </div>
                ) : (
                  <div
                    key={index}
                    className="score-staff-block"
                    data-staff-index={index}
                  >
                    <JianpuView
                      layout={staffLayout}
                      cursorTick={displayCursorTick}
                      loopBarIndexes={loopBarIndexes}
                      selectedBarIndex={activeBarIndex}
                      onSeekTick={handleSeekTick}
                      onOpenClipFromNote={openPianoRoll}
                    />
                  </div>
                ),
              )}
            </div>
          </div>
          {coachOpen && visibleCoachReport && (
            <ScoreCoachPanel
              report={visibleCoachReport}
              acceptedIds={coachAcceptedIds}
              previewedId={coachPreviewId}
              notice={coachNotice}
              onPreview={handlePreviewCoach}
              onAccept={handleAcceptCoach}
              onReject={handleRejectCoach}
              onReset={handleResetCoach}
              onClose={() => setCoachOpen(false)}
            />
          )}
        </div>
      ) : (
        <div className="score-empty">正在生成谱面…</div>
      )}

      <div className="score-status">
        <span>
          {layout
            ? `第 ${activeBarIndex + 1} 小节 / 共 ${layout.barCount} 小节`
            : '未加载谱面'}
        </span>
        <span>
          {loopBarIndexes ? `循环 ${loopBarIndexes.size} 小节` : '未循环'}
        </span>
        {followMapped && (
          <span
            className="score-follow-position"
            data-score-follow-position
            data-score-follow-score-time={followMapped.scoreTimeSec.toFixed(3)}
            data-score-follow-confidence={followMapped.confidence.toFixed(3)}
          >
            跟随 谱面 {formatLocalTime(followMapped.scoreTimeSec)}
          </span>
        )}
        <span className="score-status-hint">
          空格 播放/暂停 · 点击谱面定位 · 双击音符回到钢琴卷帘
        </span>
      </div>

      {followOpen && baseScore && activeClip && (
        <ScoreFollowDialog
          score={baseScore}
          scoreName={activeClip.name}
          onApply={(preview) => {
            setFollowPreview(preview)
            setFollowOpen(false)
            setError(null)
          }}
          onClose={() => setFollowOpen(false)}
        />
      )}
    </div>
  )
}
