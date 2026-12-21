import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { ensurePlayheadVisible } from '../components/playheadScroll'
import { TimelineRuler } from '../components/TimelineRuler'
import { TrackLane } from '../components/TrackLane'
import { useRecordingPreviewStore } from '../state/recordingPreviewStore'
import { Playhead } from '../components/Playhead'
import { TrackHeader as TrackHeaderV2 } from '../components/TrackHeader'
import { MetronomeTrackHeader, MetronomeTrackLane } from '../components/MetronomeTrack'
import {
  CHORD_LANE_HEIGHT,
  ChordEditorHost,
  ChordTrackHeader,
  ChordTrackLane,
} from '../components/ChordTrack'
import { RiffDrawer } from '../components/RiffDrawer'
import { StyleDrawer } from '../components/StyleDrawer'
import { computeArrangeWheel } from './arrangeNavigation'
import { arrangeScrollStore } from './arrangeScrollStore'

export function ArrangeView() {
  const tracks = useProjectStore((s) => s.project.tracks)
  const clips = useProjectStore((s) => s.project.clips)
  const chords = useProjectStore((s) => s.project.chords)
  const currentTime = useProjectStore((s) => s.currentTime)
  const playStartMarker = useProjectStore((s) => s.playStartMarker)
  const selectClip = useProjectStore((s) => s.selectClip)
  const showTimeRuler = useProjectStore((s) => s.ui.showTimeRuler)
  const trackHeight = useProjectStore((s) => s.ui.trackHeight)
  const laneHeight = trackHeight === 'S' ? 40 : trackHeight === 'L' ? 120 : 72
  const loopStart = useProjectStore((s) => s.loopStart)
  const loopEnd = useProjectStore((s) => s.loopEnd)
  const setLoopStart = useProjectStore((s) => s.setLoopStart)
  const setLoopEnd = useProjectStore((s) => s.setLoopEnd)
  const clearLoop = useProjectStore((s) => s.clearLoop)

  const lanesRef = useRef<HTMLDivElement>(null)
  const arrangeRef = useRef<HTMLDivElement>(null)
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  const [marquee, setMarquee] = useState<{
    x1: number
    y1: number
    x2: number
    y2: number
  } | null>(null)
  const marqueeStart = useRef<{ x: number; y: number } | null>(null)
  const suppressClick = useRef(false)
  const wheelTrackHeightAccumRef = useRef(0)

  const recordingPreviewEnd = useRecordingPreviewStore((s) => {
    let end = 0
    for (const preview of Object.values(s.previews)) {
      end = Math.max(end, preview.startTime + preview.elapsedSec)
    }
    return end
  })
  const isRecording = useProjectStore((s) => s.isRecording)
  const recordingBlockSeq = useRecordingPreviewStore((s) => {
    let seq = 0
    for (const preview of Object.values(s.previews)) {
      if (preview.blockSeq > seq) seq = preview.blockSeq
    }
    return seq
  })

  const totalDuration = useMemo(() => {
    let max = 30
    for (const c of clips) {
      const end = c.startTime + c.duration
      if (end > max) max = end
    }
    for (const c of chords ?? []) {
      const end = c.startTime + c.duration
      if (end > max) max = end
    }
    if (recordingPreviewEnd > max) max = recordingPreviewEnd
    if (loopEnd !== null && loopEnd > max) max = loopEnd
    return max + 5
  }, [clips, chords, loopEnd, recordingPreviewEnd])

  // 缩放时不再让 ArrangeView 订阅 pxPerSecond 触发整树重渲染；
  // 仅 ZoomLayer / RulerSurface 两个叶子订阅；滚动位置由外部 store 通知局部订阅者。
  const lanesMinHeight = CHORD_LANE_HEIGHT + (tracks.length + 1) * laneHeight

  // 滚轮/触摸板（Audition 风格）：多轨区双指滑动平移，双指捏合缩放，左侧轨道面板上下滑动调轨高
  useEffect(() => {
    const root = arrangeRef.current
    const lanes = lanesRef.current
    if (!root || !lanes) return
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null
      if (target?.closest('.riff-drawer, .style-drawer, .modal-backdrop, .assistant-panel')) return
      // 轨道头输入设备下拉/输入框保留原生交互
      if (target?.closest('.track-list select, .track-list input, .track-list textarea')) return
      const state = useProjectStore.getState()
      const scrollState = arrangeScrollStore.getSnapshot()
      const zone: 'lanes' | 'trackList' = target?.closest('.track-list')
        ? 'trackList'
        : 'lanes'
      // R0-AD：只在真正需要时读取布局。横向平移不需要 lane 矩形或 scrollHeight；
      // 每次滚轮都 getBoundingClientRect/scrollHeight 会在上一帧样式更新后强制同步布局（~3.7ms/帧）。
      let rectLeft = 0
      let rectWidth = 0
      if (zone === 'lanes' && e.ctrlKey && Math.abs(e.deltaY) > 0.01) {
        const rect = lanes.getBoundingClientRect()
        rectLeft = rect.left
        rectWidth = rect.width
      }
      const needsMaxScrollTop =
        zone === 'lanes' && !e.ctrlKey && (e.deltaY !== 0 || e.shiftKey)
      const maxScrollTop = needsMaxScrollTop
        ? Math.max(0, lanes.scrollHeight - lanes.clientHeight)
        : 0
      const result = computeArrangeWheel({
        zone,
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        pxPerSecond: state.pxPerSecond,
        scrollLeft: scrollState.left,
        scrollTop: scrollState.top,
        maxScrollTop,
        clientX: e.clientX,
        rectLeft,
        rectWidth,
        trackHeight: state.ui.trackHeight,
        trackHeightAccum: wheelTrackHeightAccumRef.current,
      })
      wheelTrackHeightAccumRef.current = result.trackHeightAccum
      if (!result.preventDefault) return
      e.preventDefault()
      const action = result.action
      if (action.kind === 'trackHeight') {
        state.setTrackHeight(action.trackHeight)
      } else if (action.kind === 'zoom') {
        state.setZoom(action.pxPerSecond)
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            const el = lanesRef.current
            if (el) el.scrollLeft = action.scrollLeft
          })
        })
      } else if (action.kind === 'pan') {
        if (action.scrollLeft !== scrollState.left) lanes.scrollLeft = action.scrollLeft
        if (action.scrollTop !== scrollState.top) lanes.scrollTop = action.scrollTop
        arrangeScrollStore.set(action.scrollLeft, action.scrollTop)
      }
    }
    root.addEventListener('wheel', onWheel, { passive: false })
    return () => root.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    // 播放/定位推进播放头时立即跟随；录音期间延迟到每个录音块提交后再滚动
    // （Audition 风格：每录一块才刷新该块波形并跟进屏幕滚动）。
    if (isRecording) return
    const state = useProjectStore.getState()
    ensurePlayheadVisible(state.currentTime, state.pxPerSecond)
  }, [currentTime, isRecording])

  useEffect(() => {
    if (!isRecording || recordingBlockSeq === 0) return
    const state = useProjectStore.getState()
    ensurePlayheadVisible(state.currentTime, state.pxPerSecond)
  }, [isRecording, recordingBlockSeq])

  useEffect(() => {
    let timer = 0
    const unsubscribe = useProjectStore.subscribe((state, prev) => {
      if (state.pxPerSecond === prev.pxPerSecond) return
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const latest = useProjectStore.getState()
        ensurePlayheadVisible(latest.currentTime, latest.pxPerSecond)
      }, 90)
    })
    return () => {
      unsubscribe()
      window.clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    const syncScale = () => {
      arrangeScrollStore.setScale(useProjectStore.getState().pxPerSecond)
    }
    syncScale()
    return useProjectStore.subscribe((state, prev) => {
      if (state.pxPerSecond !== prev.pxPerSecond) syncScale()
    })
  }, [])

  useEffect(() => {
    const el = lanesRef.current
    if (!el) return
    const report = () => {
      arrangeScrollStore.set(el.scrollLeft, el.scrollTop)
      arrangeScrollStore.setViewport(el.clientWidth, el.clientHeight)
    }
    report()
    const ro = new ResizeObserver(report)
    ro.observe(el)
    return () => {
      ro.disconnect()
      arrangeScrollStore.reset()
    }
  }, [])

  const handleLanesScroll = () => {
    const el = lanesRef.current
    if (!el) return
    arrangeScrollStore.set(el.scrollLeft, el.scrollTop)
  }

  const handleLaneClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    if ((e.target as HTMLElement).closest('.clip-block')) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left + (lanesRef.current?.scrollLeft ?? 0)
    const state = useProjectStore.getState()
    const t = x / state.pxPerSecond
    state.setCurrentTime(Math.max(0, t))
    state.setPaused(false)
    state.clearPlayStartMarker()
    selectClip(null)
    void getAudioEngine().seek(state.project.tracks, state.project.clips, Math.max(0, t))
  }

  const handleLanePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('.clip-block')) return
    useProjectStore.getState().clearPlayStartMarker()
    const rect = e.currentTarget.getBoundingClientRect()
    marqueeStart.current = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    suppressClick.current = false
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handleLanesContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.clip-block')) return
    e.preventDefault()
    const tracks = useProjectStore.getState().project.tracks
    const rect = e.currentTarget.getBoundingClientRect()
    const y = e.clientY - rect.top + (lanesRef.current?.scrollTop ?? 0)
    const index = Math.floor((y - CHORD_LANE_HEIGHT - laneHeight) / laneHeight)
    const track = index >= 0 && index < tracks.length ? tracks[index] : undefined
    // 空轨区/空白区域右键也弹菜单，可直接新增音频轨 / MIDI 轨
    window.dispatchEvent(
      new CustomEvent('mondo:openTrackContextMenu', {
        detail: { trackId: track?.id ?? null, x: e.clientX, y: e.clientY },
      }),
    )
  }

  const handleLanePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = marqueeStart.current
    if (!start) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const moved = Math.abs(x - start.x) > 3 || Math.abs(y - start.y) > 3
    if (moved) setMarquee({ x1: start.x, y1: start.y, x2: x, y2: y })
  }

  const handleLanePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = marqueeStart.current
    marqueeStart.current = null
    if (!start) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* 清理/释放阶段忽略：资源可能已关闭或断开，避免中断后续清理 */
    }
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const moved = Math.abs(x - start.x) > 3 || Math.abs(y - start.y) > 3
    if (!moved) {
      setMarquee(null)
      return
    }
    const lanes = lanesRef.current
    const scrollX = lanes?.scrollLeft ?? 0
    const scrollY = lanes?.scrollTop ?? 0
    const state = useProjectStore.getState()
    const pxPerSecond = state.pxPerSecond
    const t1 = (Math.min(start.x, x) + scrollX) / pxPerSecond
    const t2 = (Math.max(start.x, x) + scrollX) / pxPerSecond
    const y1 = Math.min(start.y, y) + scrollY
    const y2 = Math.max(start.y, y) + scrollY
    const ids = state.project.clips
      .filter((clip) => {
        const idx = state.project.tracks.findIndex((t) => t.id === clip.trackId)
        if (idx < 0) return false
        const top = CHORD_LANE_HEIGHT + laneHeight + idx * laneHeight
        const bottom = top + laneHeight
        return (
          clip.startTime < t2 &&
          clip.startTime + clip.duration > t1 &&
          bottom > y1 &&
          top < y2
        )
      })
      .map((c) => c.id)
    state.selectClips(ids, 'replace')
    suppressClick.current = true
    window.setTimeout(() => {
      suppressClick.current = false
    }, 0)
    setMarquee(null)
  }

  const handleLanesMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left + (lanesRef.current?.scrollLeft ?? 0)
    setHoverTime(Math.max(0, x / useProjectStore.getState().pxPerSecond))
  }

  const handleRulerMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left + (lanesRef.current?.scrollLeft ?? 0)
    setHoverTime(Math.max(0, x / useProjectStore.getState().pxPerSecond))
  }

  const handleRulerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left + (lanesRef.current?.scrollLeft ?? 0)
    const state = useProjectStore.getState()
    const t = Math.max(0, x / state.pxPerSecond)
    state.setCurrentTime(t)
    state.setPaused(false)
    state.clearPlayStartMarker()
    void getAudioEngine().seek(state.project.tracks, state.project.clips, t)
  }

  const handleRulerDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const t = Math.max(0, x / useProjectStore.getState().pxPerSecond)
    if (loopStart === null || loopEnd !== null) {
      setLoopStart(t)
      setLoopEnd(null)
    } else {
      if (t > loopStart) setLoopEnd(t)
      else {
        setLoopStart(t)
        setLoopEnd(loopStart)
      }
    }
  }

  return (
    <div
      className="arrange-view"
      ref={arrangeRef}
      data-track-height={trackHeight}
      style={{ ['--row-height' as string]: `${laneHeight}px` } as React.CSSProperties}
    >
      {showTimeRuler && (
      <div className="timeline-ruler">
        <div className="ruler-header">
          {(loopStart !== null || loopEnd !== null) && (
            <button
              className="mini-btn ruler-loop-clear"
              title="清除循环（双击标尺设置循环）"
              onClick={clearLoop}
            >
              ×
            </button>
          )}
        </div>
        <RulerSurface
          totalDuration={totalDuration}
          hoverTime={hoverTime}
          playStartMarker={playStartMarker}
          loopStart={loopStart}
          loopEnd={loopEnd}
          onClick={handleRulerClick}
          onDoubleClick={handleRulerDoubleClick}
          onMouseMove={handleRulerMouseMove}
          onMouseLeave={() => setHoverTime(null)}
        />
      </div>
      )}

      <div className="tracks-area">
        <div
          className="track-list"
          onContextMenu={(e) => {
            if ((e.target as HTMLElement).closest('.track-header-v2')) return
            e.preventDefault()
            window.dispatchEvent(
              new CustomEvent('mondo:openTrackContextMenu', {
                detail: { trackId: null, x: e.clientX, y: e.clientY },
              }),
            )
          }}
        >
          <TrackHeaderStack>
            <ChordTrackHeader />
            <MetronomeTrackHeader />
            {tracks.map((track) => (
              <TrackHeaderV2 key={track.id} trackId={track.id} />
            ))}
          </TrackHeaderStack>
        </div>

        <div
          className="lanes"
          ref={lanesRef}
          onClick={handleLaneClick}
          onContextMenu={handleLanesContextMenu}
          onMouseMove={handleLanesMouseMove}
          onMouseLeave={() => setHoverTime(null)}
          onScroll={handleLanesScroll}
          onPointerDown={handleLanePointerDown}
          onPointerMove={handleLanePointerMove}
          onPointerUp={handleLanePointerUp}
        >
          <LanesZoomLayer
            totalDuration={totalDuration}
            minHeight={lanesMinHeight}
            arrangeRef={arrangeRef}
            hoverTime={hoverTime}
            playStartMarker={playStartMarker}
            currentTime={currentTime}
            loopStart={loopStart}
            loopEnd={loopEnd}
          >
            <MetronomeTrackLane laneHeight={laneHeight} />
            {tracks.map((track, index) => (
              <TrackLane
                key={track.id}
                trackId={track.id}
                laneTop={CHORD_LANE_HEIGHT + laneHeight + index * laneHeight}
              />
            ))}
          </LanesZoomLayer>
          {marquee && (
            <div
              className="marquee-box"
              style={{
                left: Math.min(marquee.x1, marquee.x2),
                top: Math.min(marquee.y1, marquee.y2),
                width: Math.abs(marquee.x2 - marquee.x1),
                height: Math.abs(marquee.y2 - marquee.y1),
              }}
            />
          )}
        </div>
      </div>
      <RiffDrawer />
      <StyleDrawer />
      <ChordEditorHost />
    </div>
  )
}

const getScrollTop = () => arrangeScrollStore.getSnapshot().top
const getScrollLeft = () => arrangeScrollStore.getSnapshot().left

// 滚动时只重渲染轨道头平移容器，子 TrackHeader 为 memo 且元素引用不变。
function TrackHeaderStack({ children }: { children: ReactNode }) {
  const scrollTop = useSyncExternalStore(arrangeScrollStore.subscribe, getScrollTop, getScrollTop)
  return (
    <div
      className="track-list-inner"
      style={{ transform: `translateY(-${scrollTop}px)` }}
    >
      {children}
    </div>
  )
}

interface RulerSurfaceProps {
  totalDuration: number
  hoverTime: number | null
  playStartMarker: number | null
  loopStart: number | null
  loopEnd: number | null
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void
  onDoubleClick: (e: React.MouseEvent<HTMLDivElement>) => void
  onMouseMove: (e: React.MouseEvent<HTMLDivElement>) => void
  onMouseLeave: () => void
}

// 缩放/滚动只重渲染标尺这一叶子层，不触发 ArrangeView 整树。
function RulerSurface({
  totalDuration,
  hoverTime,
  playStartMarker,
  loopStart,
  loopEnd,
  onClick,
  onDoubleClick,
  onMouseMove,
  onMouseLeave,
}: RulerSurfaceProps) {
  const pxPerSecond = useProjectStore((s) => s.pxPerSecond)
  const scrollLeft = useSyncExternalStore(
    arrangeScrollStore.subscribe,
    getScrollLeft,
    getScrollLeft,
  )
  const width = Math.max(totalDuration * pxPerSecond, 800)
  return (
    <div
      className="ruler-canvas-wrap"
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onMouseMove={onMouseMove}
      onMouseLeave={onMouseLeave}
    >
      <TimelineRuler
        totalDuration={totalDuration}
        pxPerSecond={pxPerSecond}
        width={width}
        scrollLeft={scrollLeft}
      />
      {hoverTime !== null && (
        <div
          className="hover-line ruler-hover"
          style={{ left: hoverTime * pxPerSecond - scrollLeft }}
        />
      )}
      {playStartMarker !== null && (
        <div
          className="play-start-marker ruler-start"
          style={{ left: playStartMarker * pxPerSecond - scrollLeft }}
        />
      )}
      {loopStart !== null && (
        <div className="loop-marker in" style={{ left: loopStart * pxPerSecond }} />
      )}
      {loopEnd !== null && (
        <div className="loop-marker out" style={{ left: loopEnd * pxPerSecond }} />
      )}
      {loopStart !== null && loopEnd !== null && (
        <div
          className="loop-region"
          style={{
            left: loopStart * pxPerSecond,
            width: (loopEnd - loopStart) * pxPerSecond,
          }}
        />
      )}
    </div>
  )
}

interface LanesZoomLayerProps {
  totalDuration: number
  minHeight: number
  arrangeRef: RefObject<HTMLDivElement>
  hoverTime: number | null
  playStartMarker: number | null
  currentTime: number
  loopStart: number | null
  loopEnd: number | null
  children: ReactNode
}

// 缩放只更新本层 CSS 变量/宽度并重渲染标尺覆盖层与 Playhead；
// children（24 条 TrackLane 等）保持父级传入的元素引用，React 跳过其子树重渲染。
function LanesZoomLayer({
  totalDuration,
  minHeight,
  arrangeRef,
  hoverTime,
  playStartMarker,
  currentTime,
  loopStart,
  loopEnd,
  children,
}: LanesZoomLayerProps) {
  const pxPerSecond = useProjectStore((s) => s.pxPerSecond)
  const width = Math.max(totalDuration * pxPerSecond, 800)
  useEffect(() => {
    arrangeRef.current?.setAttribute('data-arrange-px-per-second', String(pxPerSecond))
  }, [arrangeRef, pxPerSecond])
  return (
    <div
      className="lanes-inner"
      style={{
        width,
        minHeight,
      }}
    >
      <ChordTrackLane width={width} pxPerSecond={pxPerSecond} />
      {children}
      {hoverTime !== null && (
        <div className="hover-line lane-hover" style={{ left: hoverTime * pxPerSecond }} />
      )}
      {playStartMarker !== null && (
        <div className="play-start-marker" style={{ left: playStartMarker * pxPerSecond }} />
      )}
      <Playhead time={currentTime} pxPerSecond={pxPerSecond} />
      {loopStart !== null && loopEnd !== null && (
        <div
          className="loop-region lane-region"
          style={{
            left: loopStart * pxPerSecond,
            width: (loopEnd - loopStart) * pxPerSecond,
            top: 0,
            bottom: 0,
          }}
        />
      )}
    </div>
  )
}