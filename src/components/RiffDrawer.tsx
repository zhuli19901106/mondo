import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useProjectStore } from '../state/projectStore'
import {
  createTrack,
  genId,
  isMidiClip,
  LOW_NOTE_CONFIDENCE,
  type ChordEvent,
  type MidiClip,
  type MidiNote,
} from '../audio/Clip'
import {
  analyzeLenses,
  buildMotifProposals,
  chordVoicing,
  generateChordProposals,
  noteName,
  type ChordProposal,
  type MotifProposal,
} from '../audio/theory'
import { getAudioEngine } from '../audio/AudioEngine'
import {
  askCurator,
  CuratorError,
  type CuratorPick,
  type CuratorResult,
} from '../ai/curator'
import {
  askStrategy,
  StrategyError,
  type StrategyResult,
} from '../ai/strategy'
import { useAssistantStore } from '../state/assistantStore'
import { barDurationSec } from './ChordTrack'

const CAPTURE_PITCHES = Array.from({ length: 24 }, (_, i) => 60 + i)
const BLACK_PCS = new Set([1, 3, 6, 8, 10])
const KEYBOARD_MAP: Record<string, number> = {
  KeyA: 60,
  KeyW: 61,
  KeyS: 62,
  KeyE: 63,
  KeyD: 64,
  KeyF: 65,
  KeyT: 66,
  KeyG: 67,
  KeyY: 68,
  KeyH: 69,
  KeyU: 70,
  KeyJ: 71,
  KeyK: 72,
  KeyO: 73,
  KeyL: 74,
  KeyP: 75,
  Semicolon: 76,
  Quote: 77,
}

function isTextInput(target: EventTarget | null): boolean {
  if (!target) return false
  const el = target as HTMLElement
  if (!el.tagName) return false
  const tag = el.tagName.toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable
}

export function NoteStrip({ notes, duration }: { notes: MidiNote[]; duration: number }) {
  if (notes.length === 0) return null
  const pitches = notes.map((n) => n.pitch)
  const min = Math.min(...pitches) - 3
  const max = Math.max(...pitches) + 3
  const span = Math.max(6, max - min)
  const total = Math.max(0.25, duration)
  return (
    <div className="riff-note-strip" aria-hidden="true">
      {notes.map((n) => {
        const left = Math.max(0, Math.min(96, (n.startSec / total) * 100))
        const width = Math.max(2, Math.min(100 - left, (n.durationSec / total) * 100))
        const bottom = Math.max(2, Math.min(78, ((n.pitch - min) / span) * 76))
        const low =
          typeof n.confidence === 'number' && n.confidence < LOW_NOTE_CONFIDENCE
        return (
          <span
            key={n.id}
            className={`riff-note${low ? ' low-confidence' : ''}`}
            style={{ left: `${left}%`, width: `${width}%`, bottom: `${bottom}%` }}
          />
        )
      })}
    </div>
  )
}

function chordProposalNotes(proposal: ChordProposal, barSec: number): MidiNote[] {
  const notes: MidiNote[] = []
  proposal.chords.forEach((chord, i) => {
    const pitches = chordVoicing(chord, 3)
    pitches.forEach((pitch, j) => {
      notes.push({
        id: `chord_preview_${i}_${j}`,
        pitch,
        velocity: 86,
        startSec: i * barSec,
        durationSec: barSec * 0.85,
      })
    })
  })
  return notes
}

function pickFor(id: string, picks: CuratorPick[] | undefined): CuratorPick | undefined {
  return picks?.find((p) => p.id === id)
}

function sortByPicks<T extends { id: string }>(
  items: T[],
  picks: CuratorPick[] | undefined,
): T[] {
  if (!picks || picks.length === 0) return items
  const rank = new Map(picks.map((p) => [p.id, p.rank]))
  return [...items].sort(
    (a, b) => (rank.get(a.id) ?? Number.POSITIVE_INFINITY) - (rank.get(b.id) ?? Number.POSITIVE_INFINITY),
  )
}

export function RiffDrawer() {
  const open = useProjectStore((s) => s.ui.riffOpen)
  const tracks = useProjectStore((s) => s.project.tracks)
  const clips = useProjectStore((s) => s.project.clips)
  const seeds = useProjectStore((s) => s.project.seeds ?? [])
  const tempo = useProjectStore((s) => s.project.tempo)
  const timeSignature = useProjectStore((s) => s.project.timeSignature)
  const currentTime = useProjectStore((s) => s.currentTime)
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds)
  const currentTrackId = useProjectStore((s) => s.currentTrackId)
  const toggleUi = useProjectStore((s) => s.toggleUi)
  const addSeed = useProjectStore((s) => s.addSeed)
  const removeSeed = useProjectStore((s) => s.removeSeed)
  const acceptMidiProposal = useProjectStore((s) => s.acceptMidiProposal)
  const acceptChordProposal = useProjectStore((s) => s.acceptChordProposal)
  const acceptStrategyProposal = useProjectStore((s) => s.acceptStrategyProposal)
  const setAssistantOpen = useAssistantStore((s) => s.setOpen)
  const setAssistantView = useAssistantStore((s) => s.setView)

  const barSec = barDurationSec(tempo, timeSignature)
  const barIndex = Math.floor(Math.max(0, currentTime) / barSec)
  const barStart = barIndex * barSec

  const [activeSeedId, setActiveSeedId] = useState<string | null>(null)
  const [lensIds, setLensIds] = useState<string[]>([])
  const [targetTrackId, setTargetTrackId] = useState('')
  const [resolvedIds, setResolvedIds] = useState<Set<string>>(new Set())
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [curator, setCurator] = useState<{
    loading: boolean
    error: string | null
    needsConfig: boolean
    result: CuratorResult | null
  }>({ loading: false, error: null, needsConfig: false, result: null })
  const curatorTokenRef = useRef(0)
  const [intent, setIntent] = useState('')
  const [strategy, setStrategy] = useState<{
    loading: boolean
    error: string | null
    needsConfig: boolean
    result: StrategyResult | null
  }>({ loading: false, error: null, needsConfig: false, result: null })
  const strategyTokenRef = useRef(0)

  const [capturing, setCapturing] = useState(false)
  const [captureElapsed, setCaptureElapsed] = useState(0)
  const [, setCaptureVersion] = useState(0)
  const [captureError, setCaptureError] = useState<string | null>(null)
  const captureStartRef = useRef(0)
  const activePressesRef = useRef<Map<string, { pitch: number; start: number }>>(new Map())
  const capturedNotesRef = useRef<MidiNote[]>([])

  const midiTracks = useMemo(() => tracks.filter((t) => t.kind === 'midi'), [tracks])
  const activeSeed = seeds.find((s) => s.id === activeSeedId) ?? null

  useEffect(() => {
    if (activeSeedId && seeds.some((s) => s.id === activeSeedId)) return
    setActiveSeedId(seeds[0]?.id ?? null)
  }, [seeds, activeSeedId])

  useEffect(() => {
    if (targetTrackId && !midiTracks.some((t) => t.id === targetTrackId)) setTargetTrackId('')
  }, [midiTracks, targetTrackId])

  const lenses = useMemo(
    () => (activeSeed ? analyzeLenses(activeSeed.notes) : []),
    [activeSeed],
  )

  useEffect(() => {
    setLensIds(lenses.length > 0 ? [lenses[0]!.id] : [])
    setResolvedIds(new Set())
    setStatusMessage(null)
    curatorTokenRef.current += 1
    setCurator({ loading: false, error: null, needsConfig: false, result: null })
    strategyTokenRef.current += 1
    setStrategy({ loading: false, error: null, needsConfig: false, result: null })
  }, [activeSeedId])

  const lensKey = lensIds.join('|')
  useEffect(() => {
    setResolvedIds(new Set())
    curatorTokenRef.current += 1
    setCurator({ loading: false, error: null, needsConfig: false, result: null })
    strategyTokenRef.current += 1
    setStrategy({ loading: false, error: null, needsConfig: false, result: null })
  }, [lensKey])

  const primaryLens = lenses.find((l) => l.id === lensIds[0]) ?? null
  const effectiveLens = primaryLens ?? lenses[0] ?? null
  const lensIsOpen = lensIds.length === 0

  const motifProposals = useMemo(
    () =>
      activeSeed
        ? buildMotifProposals(activeSeed.notes, activeSeed.duration, effectiveLens)
        : [],
    [activeSeed, effectiveLens],
  )
  const chordProposals = useMemo(
    () => (activeSeed ? generateChordProposals(effectiveLens, 4) : []),
    [activeSeed, effectiveLens],
  )

  const previewTrack = useMemo(() => {
    const target = targetTrackId
      ? midiTracks.find((t) => t.id === targetTrackId)
      : undefined
    const selected = currentTrackId
      ? midiTracks.find((t) => t.id === currentTrackId)
      : undefined
    const fromSeed = activeSeed?.sourceClipId
      ? (() => {
          const clip = clips.find((c) => c.id === activeSeed.sourceClipId)
          const track = clip ? midiTracks.find((t) => t.id === clip.trackId) : undefined
          return track
        })()
      : undefined
    const chosen = target ?? selected ?? fromSeed ?? midiTracks[0]
    if (chosen) return chosen
    return {
      ...createTrack(0, 'midi', '草稿试听'),
      instrument: { source: 'built-in:triangle', program: 0, name: '三角形波' },
    }
  }, [activeSeed, clips, currentTrackId, midiTracks, targetTrackId])

  const previewNotes = (notes: MidiNote[]) => {
    if (notes.length === 0) return
    getAudioEngine().previewMidiNotes(previewTrack, notes)
  }

  const selectedMidiClip = useMemo<MidiClip | undefined>(() => {
    const fromSelection = clips.find(
      (c): c is MidiClip => isMidiClip(c) && selectedClipIds.includes(c.id),
    )
    if (fromSelection) return fromSelection
    const current = clips.find((c): c is MidiClip => c.id === currentClipId && isMidiClip(c))
    return current ?? undefined
  }, [clips, currentClipId, selectedClipIds])

  const seedFromClip = () => {
    if (!selectedMidiClip) return
    const seed = addSeed({
      name: selectedMidiClip.name,
      notes: selectedMidiClip.notes,
      duration: selectedMidiClip.duration,
      sourceClipId: selectedMidiClip.id,
    })
    setActiveSeedId(seed.id)
    setStatusMessage(`已从片段「${selectedMidiClip.name}」取种子`)
  }

  // ===== 采集 =====
  const pressKey = (keyId: string, pitch: number) => {
    if (!capturing || activePressesRef.current.has(keyId)) return
    const start = Math.max(0, (performance.now() - captureStartRef.current) / 1000)
    activePressesRef.current.set(keyId, { pitch, start })
    previewNotes([
      {
        id: `capture_preview_${pitch}`,
        pitch,
        velocity: 96,
        startSec: 0,
        durationSec: 0.35,
      },
    ])
    setCaptureVersion((v) => v + 1)
  }

  const releaseKey = (keyId: string) => {
    if (!capturing) return
    const press = activePressesRef.current.get(keyId)
    if (!press) return
    activePressesRef.current.delete(keyId)
    const end = Math.max(0, (performance.now() - captureStartRef.current) / 1000)
    capturedNotesRef.current.push({
      id: genId('note'),
      pitch: press.pitch,
      velocity: 96,
      startSec: press.start,
      durationSec: Math.max(0.08, end - press.start),
    })
    setCaptureVersion((v) => v + 1)
  }

  const startCapture = () => {
    if (capturing) return
    activePressesRef.current.clear()
    capturedNotesRef.current = []
    captureStartRef.current = performance.now()
    setCaptureElapsed(0)
    setCaptureError(null)
    setCapturing(true)
    setCaptureVersion((v) => v + 1)
  }

  const finishCapture = () => {
    const now = performance.now()
    for (const [, press] of activePressesRef.current) {
      const end = Math.max(0, (now - captureStartRef.current) / 1000)
      capturedNotesRef.current.push({
        id: genId('note'),
        pitch: press.pitch,
        velocity: 96,
        startSec: press.start,
        durationSec: Math.max(0.08, end - press.start),
      })
    }
    activePressesRef.current.clear()
    setCapturing(false)
    const notes = [...capturedNotesRef.current]
    capturedNotesRef.current = []
    setCaptureVersion((v) => v + 1)
    if (notes.length === 0) {
      setCaptureError('这段还没有音符；再点「采集草稿」重新开始。')
      return
    }
    notes.sort((a, b) => a.startSec - b.startSec || a.pitch - b.pitch)
    const first = Math.min(...notes.map((n) => n.startSec))
    const normalized = notes.map((n) => ({ ...n, startSec: Math.max(0, n.startSec - first) }))
    const maxEnd = normalized.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0)
    const seed = addSeed({
      name: `草稿 ${seeds.length + 1}`,
      notes: normalized,
      duration: maxEnd + 0.25,
    })
    setActiveSeedId(seed.id)
    setCaptureError(null)
    setStatusMessage(`已保存种子「${seed.name}」（${normalized.length} 个音）`)
  }

  const cancelCapture = () => {
    activePressesRef.current.clear()
    capturedNotesRef.current = []
    setCapturing(false)
    setCaptureVersion((v) => v + 1)
  }

  useEffect(() => {
    if (!open && capturing) {
      activePressesRef.current.clear()
      capturedNotesRef.current = []
      setCapturing(false)
      setCaptureVersion((v) => v + 1)
    }
  }, [open, capturing])

  useEffect(() => {
    if (!capturing) {
      setCaptureElapsed(0)
      return
    }
    const timer = window.setInterval(() => {
      setCaptureElapsed(Math.max(0, (performance.now() - captureStartRef.current) / 1000))
    }, 100)
    return () => window.clearInterval(timer)
  }, [capturing])

  useEffect(() => {
    if (!capturing || !open) return
    const onDown = (e: KeyboardEvent) => {
      if (isTextInput(e.target)) return
      const pitch = KEYBOARD_MAP[e.code]
      if (pitch === undefined) return
      e.preventDefault()
      if (e.repeat) return
      pressKey(`kb:${e.code}`, pitch)
    }
    const onUp = (e: KeyboardEvent) => {
      if (KEYBOARD_MAP[e.code] === undefined) return
      releaseKey(`kb:${e.code}`)
    }
    window.addEventListener('keydown', onDown)
    window.addEventListener('keyup', onUp)
    return () => {
      window.removeEventListener('keydown', onDown)
      window.removeEventListener('keyup', onUp)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capturing, open, previewTrack])

  if (!open) return null

  const closeDrawer = () => {
    if (capturing) cancelCapture()
    toggleUi('riffOpen')
  }

  const toggleLens = (id: string) => {
    setLensIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id)
      if (prev.length >= 3) return [...prev.slice(1), id]
      return [...prev, id]
    })
  }

  const resolve = (id: string) => {
    setResolvedIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
  }

  const acceptMotif = (proposal: MotifProposal) => {
    const clip = acceptMidiProposal({
      name: `草稿 · ${activeSeed?.name ?? 'Riff'} · ${proposal.name}`,
      notes: proposal.notes,
      duration: proposal.duration,
      startTime: barStart,
      trackId: targetTrackId || null,
    })
    resolve(proposal.id)
    setStatusMessage(
      `已接受「${proposal.name}」：片段「${clip.name}」已写入第 ${barIndex + 1} 小节${targetTrackId ? '' : '（新轨道）'}`,
    )
  }

  const acceptChords = (proposal: ChordProposal) => {
    const events: ChordEvent[] = proposal.chords.map((chord, i) => ({
      id: genId('chord'),
      startTime: barStart + i * barSec,
      duration: barSec,
      symbol: chord.symbol,
    }))
    acceptChordProposal(events, barStart, barStart + proposal.chords.length * barSec)
    resolve(proposal.id)
    setStatusMessage(
      `已接受「${proposal.name}」：${proposal.chords.length} 个和弦已写入和弦轨（第 ${barIndex + 1} 小节起）`,
    )
  }

  const reuseSuggestions = () => {
    setResolvedIds(new Set())
  }

  const runCurator = async () => {
    if (!activeSeed || curator.loading) return
    const token = ++curatorTokenRef.current
    setCurator({ loading: true, error: null, needsConfig: false, result: null })
    try {
      const result = await askCurator({
        seedName: activeSeed.name,
        seedDuration: activeSeed.duration,
        seedNotes: activeSeed.notes,
        lens: effectiveLens,
        lenses,
        motifProposals,
        chordProposals,
        tempo,
        timeSignature,
        barSec,
      })
      if (token !== curatorTokenRef.current) return
      setCurator({ loading: false, error: null, needsConfig: false, result })
      setResolvedIds((prev) => {
        const next = new Set(prev)
        next.delete('motif:ai-variant')
        return next
      })
    } catch (err) {
      if (token !== curatorTokenRef.current) return
      const needsConfig = err instanceof CuratorError && err.code === 'no-config'
      setCurator({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
        needsConfig,
        result: null,
      })
    }
  }

  const runStrategy = async () => {
    if (!activeSeed || !intent.trim() || strategy.loading) return
    const token = ++strategyTokenRef.current
    setStrategy({ loading: true, error: null, needsConfig: false, result: null })
    const maxMotifSteps = Math.max(
      1,
      Math.min(6, Math.floor((4 * barSec) / Math.max(0.5, activeSeed.duration))),
    )
    try {
      const result = await askStrategy({
        intent: intent.trim(),
        seedName: activeSeed.name,
        seedDuration: activeSeed.duration,
        seedNotes: activeSeed.notes,
        currentLens: effectiveLens,
        availableLenses: lenses,
        tempo,
        timeSignature,
        barSec,
        maxMotifSteps,
        maxChordCount: 8,
      })
      if (token !== strategyTokenRef.current) return
      setStrategy({ loading: false, error: null, needsConfig: false, result })
    } catch (err) {
      if (token !== strategyTokenRef.current) return
      const needsConfig = err instanceof StrategyError && err.code === 'no-config'
      setStrategy({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
        needsConfig,
        result: null,
      })
    }
  }

  const previewStrategy = (res: StrategyResult) => {
    const notes: MidiNote[] = res.motif.notes.map((n) => ({ ...n }))
    res.chords.forEach((chord, i) => {
      chordVoicing(chord, 3).forEach((pitch, j) => {
        notes.push({
          id: `strategy_preview_${i}_${j}`,
          pitch,
          velocity: 72,
          startSec: i * barSec,
          durationSec: barSec * 0.86,
        })
      })
    })
    previewNotes(notes)
  }

  const acceptStrategy = (res: StrategyResult) => {
    const chordEvents: ChordEvent[] = res.chords.map((chord, i) => ({
      id: genId('chord'),
      startTime: barStart + i * barSec,
      duration: barSec,
      symbol: chord.symbol,
    }))
    const clip = acceptStrategyProposal({
      name: `AI 方案 · ${res.title}`,
      notes: res.motif.notes,
      duration: res.motif.duration,
      startTime: barStart,
      trackId: targetTrackId || null,
      chords: chordEvents,
      chordRange:
        chordEvents.length > 0
          ? { start: barStart, end: barStart + chordEvents.length * barSec }
          : null,
    })
    setStrategy({ loading: false, error: null, needsConfig: false, result: null })
    setStatusMessage(
      `已应用 AI 方案「${res.title}」：片段「${clip.name}」与 ${chordEvents.length} 个和弦已写入第 ${barIndex + 1} 小节${targetTrackId ? '' : '（新轨道）'}`,
    )
  }

  const strategyResult = strategy.result
  const aiResult = curator.result
  const aiVariant = aiResult?.variant ?? null
  const allMotifs = aiVariant ? [aiVariant, ...motifProposals] : motifProposals
  const remainingMotifs = sortByPicks(
    allMotifs.filter((p) => !resolvedIds.has(p.id)),
    aiResult?.motifPicks,
  )
  const remainingChords = sortByPicks(
    chordProposals.filter((p) => !resolvedIds.has(p.id)),
    aiResult?.chordPicks,
  )
  const capturedPreview = [...capturedNotesRef.current]
  const capturedDuration = Math.max(
    1,
    capturedPreview.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0) + 0.25,
  )
  const pressedPitches = new Set(
    [...activePressesRef.current.values()].map((p) => p.pitch),
  )

  return (
    <aside
      className="riff-drawer"
      aria-label="草稿台"
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="riff-head">
        <div>
          <h3>草稿台</h3>
          <div className="riff-sub">Riff · 读法 · 建议</div>
        </div>
        <button type="button" className="mini-btn" onClick={closeDrawer} title="关闭草稿台">
          ×
        </button>
      </div>

      <div className="riff-body">
        <section className="riff-section">
          <div className="riff-section-head">
            <span>种子</span>
            <span className="riff-muted">{seeds.length} 张</span>
          </div>
          <div className="riff-action-row">
            <button type="button" className="mini-btn primary" onClick={startCapture} disabled={capturing}>
              ● 采集草稿
            </button>
            <button
              type="button"
              className="mini-btn"
              onClick={seedFromClip}
              disabled={!selectedMidiClip}
              title={
                selectedMidiClip
                  ? `把选中的 MIDI 片段「${selectedMidiClip.name}」原样取为种子`
                  : '先在编排里选中一个 MIDI 片段'
              }
            >
              从选中片段取种子
            </button>
          </div>

          {capturing && (
            <div className="riff-capture">
              <div className="riff-capture-bar">
                <span className="riff-capture-dot" />
                <span>采集 {captureElapsed.toFixed(1)}s</span>
                <span className="riff-muted">{capturedPreview.length} 个音</span>
                <span className="riff-spacer" />
                <button type="button" className="mini-btn primary" onClick={finishCapture}>
                  结束并存为种子
                </button>
                <button type="button" className="mini-btn" onClick={cancelCapture}>
                  取消
                </button>
              </div>
              <div className="riff-capture-hint">
                鼠标点按下方琴键，或电脑键盘：A W S E D F T G Y H U J K O L P ; &#39;
              </div>
              <div className="riff-keyboard">
                {CAPTURE_PITCHES.map((pitch) => {
                  const black = BLACK_PCS.has(pitch % 12)
                  const pressed = pressedPitches.has(pitch)
                  return (
                    <button
                      key={pitch}
                      type="button"
                      className={`riff-key ${black ? 'black' : 'white'} ${pressed ? 'pressed' : ''}`}
                      title={noteName(pitch)}
                      onPointerDown={(e: ReactPointerEvent<HTMLButtonElement>) => {
                        e.preventDefault()
                        try {
                          e.currentTarget.setPointerCapture(e.pointerId)
                        } catch {
                          /* ignore */
                        }
                        pressKey(`ptr:${e.pointerId}`, pitch)
                      }}
                      onPointerUp={(e) => releaseKey(`ptr:${e.pointerId}`)}
                      onPointerCancel={(e) => releaseKey(`ptr:${e.pointerId}`)}
                    >
                      {noteName(pitch)}
                    </button>
                  )
                })}
              </div>
              <NoteStrip notes={capturedPreview} duration={capturedDuration} />
              <div className="riff-capture-hint">
                采集不量化、不改音高；结束时会裁掉开头空白并保留原始时值和力度。
              </div>
            </div>
          )}

          {captureError && <div className="riff-capture-error">{captureError}</div>}

          <div className="riff-seed-list">
            {!capturing && seeds.length === 0 && (
              <div className="riff-empty">
                还没有种子。点「采集草稿」随手弹几个音，或选中一个 MIDI 片段后取种子。
              </div>
            )}
            {seeds.map((seed) => (
              <div
                key={seed.id}
                className={`riff-seed-card ${seed.id === activeSeedId ? 'active' : ''}`}
              >
                <button
                  type="button"
                  className="riff-seed-main"
                  onClick={() => setActiveSeedId(seed.id)}
                  title="选为当前种子"
                >
                  <span className="riff-seed-name">{seed.name}</span>
                  <span className="riff-seed-meta">
                    {seed.notes.length} 音 · {seed.duration.toFixed(2)}s
                    {seed.sourceClipId ? ' · 来自片段' : ' · 采集'}
                  </span>
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  title="试听种子"
                  onClick={(e) => {
                    e.stopPropagation()
                    previewNotes(seed.notes)
                  }}
                >
                  ▶
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  title="删除种子"
                  onClick={(e) => {
                    e.stopPropagation()
                    removeSeed(seed.id)
                    if (seed.id === activeSeedId) setActiveSeedId(null)
                  }}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        </section>

        {statusMessage && <div className="riff-status">{statusMessage}</div>}

        {!activeSeed && (
          <div className="riff-empty drawer-hint">
            选一张种子卡后，这里会出现读法、动机发展与和弦建议。
          </div>
        )}

        {activeSeed && (
          <>
            <section className="riff-section">
              <div className="riff-section-head">
                <span>怎么读这段？</span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setLensIds([])}
                  disabled={lensIsOpen}
                  title="不选定唯一调性，保留多种可能"
                >
                  保持暧昧
                </button>
              </div>
              <div className="riff-lens-list">
                {lenses.map((lens) => {
                  const order = lensIds.indexOf(lens.id)
                  const active = order >= 0
                  return (
                    <button
                      key={lens.id}
                      type="button"
                      className={`riff-lens-card ${active ? 'active' : ''}`}
                      onClick={() => toggleLens(lens.id)}
                      title={lens.explanation}
                    >
                      <span className="riff-lens-label">
                        {lens.label}
                        {active && (
                          <span className="riff-lens-badge">
                            {order === 0 ? '主读法' : `保留 ${order + 1}`}
                          </span>
                        )}
                      </span>
                      <span className="riff-lens-fit">{Math.round(lens.fit * 100)}% 贴合</span>
                      <span className="riff-lens-desc">{lens.explanation}</span>
                    </button>
                  )
                })}
                {lenses.length === 0 && <div className="riff-empty">这段种子没有可分析的音符。</div>}
              </div>
              {lensIsOpen && (
                <div className="riff-hint">
                  未选定读法：当前按最贴合的候选「{lenses[0]?.label ?? '自由'}」试算建议，音符不会被改写。
                </div>
              )}
              {lensIds.length > 1 && (
                <div className="riff-hint">
                  已并列保留 {lensIds.length} 种读法；建议使用主读法「{primaryLens?.label ?? ''}」。
                </div>
              )}
            </section>

            <section className="riff-section riff-drop-section">
              <div className="riff-drop-row">
                <span>建议落点</span>
                <strong>第 {barIndex + 1} 小节 · {barStart.toFixed(2)}s</strong>
              </div>
              <label className="riff-drop-row">
                <span>MIDI 目标轨</span>
                <select value={targetTrackId} onChange={(e) => setTargetTrackId(e.target.value)}>
                  <option value="">新建「Riff 草稿」轨</option>
                  {midiTracks.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="riff-hint">建议不会改动原种子；接受后才写入，Ctrl+Z 可撤销。</div>
            </section>

            <section className="riff-section riff-ai-section">
              <div className="riff-section-head">
                <span>AI 品评</span>
                <button
                  type="button"
                  className="mini-btn"
                  onClick={() => void runCurator()}
                  disabled={curator.loading}
                  title="让模型比较候选、说明取舍，并给一个自创变体和下一步建议；不会自动改写工程"
                >
                  {curator.loading ? 'AI 正在听…' : curator.result ? '✦ 再评一次' : '✦ 让 AI 品评'}
                </button>
              </div>
              {!curator.loading && !curator.result && !curator.error && (
                <div className="riff-hint">
                  规则引擎负责生成候选；AI 负责听感判断、排序、理由、一个自创变体与下一步建议。
                </div>
              )}
              {curator.loading && (
                <div className="riff-ai-card">AI 正在比较候选，并想一个自己的变体…</div>
              )}
              {curator.error && (
                <div className="riff-ai-error">
                  <span>{curator.error}</span>
                  {curator.needsConfig && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        setAssistantView('settings')
                        setAssistantOpen(true)
                      }}
                    >
                      打开模型设置
                    </button>
                  )}
                </div>
              )}
              {curator.result && (
                <div className="riff-ai-card">
                  <div className="riff-ai-read">{curator.result.read}</div>
                  {curator.result.next && (
                    <div className="riff-ai-next">
                      <strong>下一步</strong>
                      <span>{curator.result.next}</span>
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="riff-section riff-strategy-section">
              <div className="riff-section-head">
                <span>AI 编排策略</span>
                <span className="riff-muted">一句话 → 可执行方案</span>
              </div>
              <div className="riff-intent-row">
                <input
                  value={intent}
                  placeholder="例如：像德彪西一样悬着，后半段转极简律动"
                  onChange={(e) => setIntent(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void runStrategy()
                    }
                  }}
                  title="用一句话说明你想要的方向"
                />
                <button
                  type="button"
                  className="mini-btn primary"
                  onClick={() => void runStrategy()}
                  disabled={!intent.trim() || strategy.loading || !activeSeed}
                >
                  {strategy.loading ? 'AI 在构思…' : '✦ 设计方案'}
                </button>
              </div>
              {!strategy.loading && !strategyResult && !strategy.error && (
                <div className="riff-hint">
                  AI 决定读法、动机步骤与和弦；规则引擎执行成可试听草稿。接受前不会写入工程。
                </div>
              )}
              {strategy.loading && (
                <div className="riff-ai-card">AI 正在把意图翻译成读法、动机路线和和弦…</div>
              )}
              {strategy.error && (
                <div className="riff-ai-error">
                  <span>{strategy.error}</span>
                  {strategy.needsConfig && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        setAssistantView('settings')
                        setAssistantOpen(true)
                      }}
                    >
                      打开模型设置
                    </button>
                  )}
                </div>
              )}
              {strategyResult && (
                <div className="riff-ai-card riff-strategy-card">
                  <div className="riff-proposal-head">
                    <strong>✦ {strategyResult.title}</strong>
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() =>
                        setStrategy({ loading: false, error: null, needsConfig: false, result: null })
                      }
                    >
                      放弃
                    </button>
                  </div>
                  <div className="riff-strategy-summary">{strategyResult.summary}</div>
                  <div className="riff-strategy-tags">
                    <span>读法：{strategyResult.lens.label}</span>
                    <span>动机：{strategyResult.motif.labels.join(' → ')}</span>
                    <span>{strategyResult.chords.length} 个和弦</span>
                  </div>
                  <div className="riff-chord-row">
                    {strategyResult.chords.map((chord, i) => (
                      <span key={`${chord.symbol}_${i}`} className="riff-chord-chip">
                        {chord.symbol}
                      </span>
                    ))}
                  </div>
                  <NoteStrip
                    notes={strategyResult.motif.notes}
                    duration={strategyResult.motif.duration}
                  />
                  <div className="riff-strategy-rationale">{strategyResult.rationale}</div>
                  {strategyResult.warnings.length > 0 && (
                    <div className="riff-strategy-warning">
                      {strategyResult.warnings.join(' ')}
                    </div>
                  )}
                  <div className="riff-proposal-actions">
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => previewStrategy(strategyResult)}
                    >
                      ▶ 试听整案
                    </button>
                    <button
                      type="button"
                      className="mini-btn primary"
                      onClick={() => acceptStrategy(strategyResult)}
                    >
                      接受整案
                    </button>
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() =>
                        setStrategy({ loading: false, error: null, needsConfig: false, result: null })
                      }
                    >
                      放弃
                    </button>
                  </div>
                  {strategyResult.next && (
                    <div className="riff-ai-next">
                      <strong>下一步</strong>
                      <span>{strategyResult.next}</span>
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="riff-section">
              <div className="riff-section-head">
                <span>动机发展</span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={reuseSuggestions}
                  disabled={resolvedIds.size === 0}
                >
                  重新显示候选
                </button>
              </div>
              {remainingMotifs.length === 0 ? (
                <div className="riff-empty">本轮候选已处理完；可切换读法重新查看。</div>
              ) : (
                <div className="riff-proposal-list">
                  {remainingMotifs.map((proposal) => {
                    const pick = pickFor(proposal.id, aiResult?.motifPicks)
                    return (
                      <div
                        key={proposal.id}
                        className={`riff-proposal-card ${proposal.kind === 'ai' ? 'ai' : ''}`}
                      >
                        <div className="riff-proposal-head">
                          <strong>
                            {proposal.kind === 'ai' ? `✦ ${proposal.name}` : proposal.name}
                          </strong>
                          {pick ? (
                            <span className="riff-ai-tag">AI #{pick.rank} 首选</span>
                          ) : (
                            <span className="riff-muted">
                              {proposal.kind === 'ai' ? 'AI 自创' : activeSeed.name}
                            </span>
                          )}
                        </div>
                        <div className="riff-proposal-desc">{proposal.description}</div>
                        <NoteStrip notes={proposal.notes} duration={proposal.duration} />
                        {pick && <div className="riff-ai-reason">AI：{pick.reason}</div>}
                        <div className="riff-proposal-actions">
                          <button
                            type="button"
                            className="mini-btn"
                            onClick={() => previewNotes(proposal.notes)}
                          >
                            ▶ 试听
                          </button>
                          <button
                            type="button"
                            className="mini-btn primary"
                            onClick={() => acceptMotif(proposal)}
                          >
                            接受
                          </button>
                          <button
                            type="button"
                            className="mini-btn"
                            onClick={() => resolve(proposal.id)}
                          >
                            拒绝
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>

            <section className="riff-section">
              <div className="riff-section-head">
                <span>和弦建议</span>
                <span className="riff-muted">4 小节</span>
              </div>
              {remainingChords.length === 0 ? (
                <div className="riff-empty">本轮候选已处理完；可切换读法重新查看。</div>
              ) : (
                <div className="riff-proposal-list">
                  {remainingChords.map((proposal) => {
                    const pick = pickFor(proposal.id, aiResult?.chordPicks)
                    return (
                      <div key={proposal.id} className="riff-proposal-card">
                        <div className="riff-proposal-head">
                          <strong>{proposal.name}</strong>
                          {pick ? (
                            <span className="riff-ai-tag">AI #{pick.rank} 首选</span>
                          ) : (
                            <span className="riff-muted">和弦轨</span>
                          )}
                        </div>
                        <div className="riff-chord-row">
                          {proposal.chords.map((chord, i) => (
                            <span key={`${proposal.id}_${i}`} className="riff-chord-chip">
                              {chord.symbol}
                            </span>
                          ))}
                        </div>
                        <div className="riff-proposal-desc">{proposal.description}</div>
                        {pick && <div className="riff-ai-reason">AI：{pick.reason}</div>}
                        <div className="riff-proposal-actions">
                          <button
                            type="button"
                            className="mini-btn"
                            onClick={() => previewNotes(chordProposalNotes(proposal, barSec))}
                          >
                            ▶ 试听
                          </button>
                          <button
                            type="button"
                            className="mini-btn primary"
                            onClick={() => acceptChords(proposal)}
                          >
                            接受
                          </button>
                          <button
                            type="button"
                            className="mini-btn"
                            onClick={() => resolve(proposal.id)}
                          >
                            拒绝
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </aside>
  )
}
