import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import {
  createTrack,
  genId,
  isMidiClip,
  type ChordEvent,
  type MidiClip,
} from '../audio/Clip'
import {
  buildStyleAdaptation,
  collectTrackRangeNotes,
  detectSourceBackingTracks,
  getStyleDefs,
  hasFullProjectChordCoverage,
  styleBarSeconds,
  type StyleAdaptation,
  type StyleChordSource,
  type StyleId,
} from '../audio/style'
import {
  askStyleRecipe,
  StyleRecipeError,
  type StyleRecipeResult,
} from '../ai/styleRecipe'
import { useAssistantStore } from '../state/assistantStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { NoteStrip } from './RiffDrawer'

export function StyleDrawer() {
  const open = useProjectStore((s) => s.ui.styleOpen)
  const clips = useProjectStore((s) => s.project.clips)
  const tracks = useProjectStore((s) => s.project.tracks)
  const projectChords = useProjectStore((s) => s.project.chords ?? [])
  const tempo = useProjectStore((s) => s.project.tempo)
  const timeSignature = useProjectStore((s) => s.project.timeSignature)
  const currentClipId = useProjectStore((s) => s.currentClipId)
  const selectedClipIds = useProjectStore((s) => s.selectedClipIds)
  const toggleUi = useProjectStore((s) => s.toggleUi)
  const acceptStyleAdaptation = useProjectStore((s) => s.acceptStyleAdaptation)
  const setAssistantOpen = useAssistantStore((s) => s.setOpen)
  const setAssistantView = useAssistantStore((s) => s.setView)

  const styles = useMemo(() => getStyleDefs(), [])
  const midiClips = useMemo(() => clips.filter(isMidiClip), [clips])

  const [sourceClipId, setSourceClipId] = useState('')
  const [styleId, setStyleId] = useState<StyleId>('jazz')
  const [chordSource, setChordSource] = useState<StyleChordSource>('auto')
  const [writeChords, setWriteChords] = useState(true)
  const [harmonyMode, setHarmonyMode] = useState<'style' | 'triads' | 'sevenths'>('style')
  const [compingDensity, setCompingDensity] = useState(1)
  const [bassDensity, setBassDensity] = useState(1)
  const [drumDensity, setDrumDensity] = useState(1)
  const [result, setResult] = useState<StyleAdaptation | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mutedTrackIds, setMutedTrackIds] = useState<string[]>([])
  const [aiIntent, setAiIntent] = useState('')
  const [aiRecipe, setAiRecipe] = useState<{
    loading: boolean
    error: string | null
    needsConfig: boolean
    result: StyleRecipeResult | null
  }>({ loading: false, error: null, needsConfig: false, result: null })
  const recipeTokenRef = useRef(0)

  const sourceClip: MidiClip | undefined =
    midiClips.find((c) => c.id === sourceClipId) ?? undefined

  useEffect(() => {
    if (midiClips.length === 0) {
      if (sourceClipId) setSourceClipId('')
      return
    }
    if (sourceClipId && midiClips.some((c) => c.id === sourceClipId)) return
    const selected =
      midiClips.find((c) => selectedClipIds.includes(c.id)) ??
      midiClips.find((c) => c.id === currentClipId) ??
      midiClips.find(
        (c) => c.notes.length >= 2 && !/drum|bass|chord|鼓|贝斯|和弦/i.test(c.name),
      ) ??
      midiClips[0]
    setSourceClipId(selected?.id ?? '')
  }, [midiClips, currentClipId, selectedClipIds, sourceClipId])

  const projectCovers = useMemo(
    () =>
      sourceClip
        ? hasFullProjectChordCoverage(
            projectChords,
            sourceClip.startTime,
            sourceClip.duration,
            tempo,
            timeSignature,
          )
        : false,
    [sourceClip, projectChords, tempo, timeSignature],
  )

  useEffect(() => {
    if (chordSource === 'project' && !projectCovers) setChordSource('auto')
  }, [chordSource, projectCovers])

  useEffect(() => {
    setResult(null)
    setError(null)
    setStatusMessage(null)
    setMutedTrackIds([])
    recipeTokenRef.current += 1
    setAiRecipe({ loading: false, error: null, needsConfig: false, result: null })
  }, [sourceClipId])

  const backingTracks = useMemo(
    () => (sourceClip ? detectSourceBackingTracks(sourceClip, tracks, clips) : []),
    [sourceClip, tracks, clips],
  )

  if (!open) return null

  const resetBuild = () => {
    setResult(null)
    setError(null)
    setStatusMessage(null)
  }

  const build = () => {
    if (!sourceClip) return
    setError(null)
    setStatusMessage(null)
    try {
      const adaptation = buildStyleAdaptation({
        sourceName: sourceClip.name,
        sourceClipId: sourceClip.id,
        startTime: sourceClip.startTime,
        notes: sourceClip.notes,
        duration: sourceClip.duration,
        tempo,
        timeSignature,
        projectChords,
        chordSource,
        styleId,
        recipe: {
          harmony: harmonyMode === 'style' ? undefined : harmonyMode,
          compingDensity,
          bassDensity,
          drumDensity,
        },
      })
      setResult(adaptation)
    } catch (err) {
      setResult(null)
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const runAiRecipe = async () => {
    if (!sourceClip || !aiIntent.trim() || aiRecipe.loading) return
    const token = ++recipeTokenRef.current
    setAiRecipe({ loading: true, error: null, needsConfig: false, result: null })
    try {
      const recipe = await askStyleRecipe({
        intent: aiIntent.trim(),
        sourceName: sourceClip.name,
        sourceDuration: sourceClip.duration,
        sourceStart: sourceClip.startTime,
        tempo,
        timeSignature,
        barSec: styleBarSeconds(tempo, timeSignature),
        projectCovers,
        backingTracks,
        current: {
          styleId,
          chordSource,
          writeChords,
          harmony: harmonyMode,
          compingDensity,
          bassDensity,
          drumDensity,
        },
      })
      if (token !== recipeTokenRef.current) return
      setAiRecipe({ loading: false, error: null, needsConfig: false, result: recipe })
      setStyleId(recipe.styleId)
      setChordSource(recipe.chordSource)
      setWriteChords(recipe.writeChords)
      setMutedTrackIds(recipe.muteTrackIds)
      setHarmonyMode(recipe.harmony)
      setCompingDensity(recipe.compingDensity)
      setBassDensity(recipe.bassDensity)
      setDrumDensity(recipe.drumDensity)
      setError(null)
      setStatusMessage(null)
      try {
        const adaptation = buildStyleAdaptation({
          sourceName: sourceClip.name,
          sourceClipId: sourceClip.id,
          startTime: sourceClip.startTime,
          notes: sourceClip.notes,
          duration: sourceClip.duration,
          tempo,
          timeSignature,
          projectChords,
          chordSource: recipe.chordSource,
          styleId: recipe.styleId,
          recipe: {
            harmony: recipe.harmony === 'style' ? undefined : recipe.harmony,
            compingDensity: recipe.compingDensity,
            bassDensity: recipe.bassDensity,
            drumDensity: recipe.drumDensity,
          },
        })
        setResult(adaptation)
      } catch (err) {
        setResult(null)
        setError(err instanceof Error ? err.message : String(err))
      }
    } catch (err) {
      if (token !== recipeTokenRef.current) return
      const needsConfig = err instanceof StyleRecipeError && err.code === 'no-config'
      setAiRecipe({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
        needsConfig,
        result: null,
      })
    }
  }

  const preview = () => {
    if (!sourceClip || !result) return
    const engine = getAudioEngine()
    const sourceTrack = tracks.find((t) => t.id === sourceClip.trackId)
    if (sourceTrack) engine.previewMidiNotes(sourceTrack, sourceClip.notes)
    for (const layer of result.layers) {
      const pseudo = {
        ...createTrack(0, 'midi', layer.name),
        instrument: layer.instrument,
        drumKit: layer.drumKit,
      }
      engine.previewMidiNotes(pseudo, layer.notes)
    }
  }

  const previewOriginal = () => {
    if (!sourceClip) return
    const engine = getAudioEngine()
    for (const track of tracks) {
      if (track.kind !== 'midi') continue
      const notes = collectTrackRangeNotes(
        track.id,
        clips,
        sourceClip.startTime,
        sourceClip.duration,
      )
      if (notes.length > 0) engine.previewMidiNotes(track, notes)
    }
  }

  const accept = () => {
    if (!sourceClip || !result) return
    const chordEvents: ChordEvent[] = result.chords.map((chord) => ({
      id: genId('chord'),
      startTime: sourceClip.startTime + chord.startSec,
      duration: chord.durationSec,
      symbol: chord.symbol,
    }))
    const layers = result.layers.map((layer) => ({
      name: `风格·${result.style.name} · ${layer.name}`,
      notes: layer.notes,
      instrument: layer.instrument,
      drumKit: layer.drumKit,
    }))
    const out = acceptStyleAdaptation({
      styleName: result.style.name,
      sourceClipId: sourceClip.id,
      startTime: sourceClip.startTime,
      duration: result.durationSec,
      chords: chordEvents,
      chordRange: chordEvents.length
        ? {
            start: sourceClip.startTime,
            end: sourceClip.startTime + result.bars * result.barSec,
          }
        : null,
      replaceChords: writeChords,
      muteTrackIds: mutedTrackIds,
      layers,
    })
    setResult(null)
    setError(null)
    setStatusMessage(
      `已写入「${result.style.name}」：${out.trackIds.length} 条新轨道` +
        (writeChords ? ` + ${chordEvents.length} 个和弦` : '') +
        (mutedTrackIds.length > 0 ? `；已静音 ${mutedTrackIds.length} 条原伴奏轨` : '') +
        `；原曲保持不变，可一次撤销。`,
    )
  }

  return (
    <aside
      className="riff-drawer style-drawer"
      aria-label="风格改编"
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="riff-head">
        <div>
          <h3>风格改编</h3>
          <div className="riff-sub">主旋律不变 · 重编和声 / 伴奏 / 贝斯</div>
        </div>
        <button
          type="button"
          className="mini-btn"
          onClick={() => toggleUi('styleOpen')}
          title="关闭风格改编"
        >
          ×
        </button>
      </div>

      <div className="riff-body">
        <section className="riff-section">
          <div className="riff-section-head">
            <span>源主旋律片段</span>
            <span className="riff-muted">{midiClips.length} 个 MIDI 片段</span>
          </div>
          {midiClips.length === 0 ? (
            <div className="riff-empty">
              工程里还没有 MIDI 片段。先创建或导入一个主旋律片段，再做风格改编。
            </div>
          ) : (
            <>
              <select
                className="style-source-select"
                value={sourceClipId}
                onChange={(e) => setSourceClipId(e.target.value)}
                title="选择作为主旋律的 MIDI 片段"
              >
                {midiClips.map((clip) => (
                  <option key={clip.id} value={clip.id}>
                    {clip.name} · {clip.notes.length} 音 · {clip.duration.toFixed(2)}s
                  </option>
                ))}
              </select>
              {sourceClip && (
                <div className="riff-hint">
                  起点 {sourceClip.startTime.toFixed(2)}s；原片段保留不动。
                </div>
              )}
            </>
          )}
        </section>

        <section className="riff-section riff-ai-section">
          <div className="riff-section-head">
            <span>AI 风格方案</span>
            <span className="riff-muted">一句话 → 风格配方</span>
          </div>
          <div className="riff-intent-row">
            <input
              value={aiIntent}
              placeholder="如：Bossa Nova，但伴奏少一点，把原鼓静音"
              onChange={(e) => setAiIntent(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void runAiRecipe()
                }
              }}
              title="用一句话说明想要的风格改编方向"
            />
            <button
              type="button"
              className="mini-btn primary"
              onClick={() => void runAiRecipe()}
              disabled={!aiIntent.trim() || aiRecipe.loading || !sourceClip}
            >
              {aiRecipe.loading ? 'AI 在想…' : '✦ 配风格'}
            </button>
          </div>
          {!aiRecipe.loading && !aiRecipe.result && !aiRecipe.error && (
            <div className="riff-hint">
              AI 负责选择风格、和声/密度、和弦来源和要静音的原声部；规则引擎执行，主旋律保持锁定。
            </div>
          )}
          {aiRecipe.loading && (
            <div className="riff-ai-card">AI 正在读源曲声部并设计风格配方…</div>
          )}
          {aiRecipe.error && (
            <div className="riff-ai-error">
              <span>{aiRecipe.error}</span>
              {aiRecipe.needsConfig && (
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
          {aiRecipe.result && (
            <div className="riff-ai-card">
              <div className="riff-proposal-head">
                <strong>✦ {aiRecipe.result.title}</strong>
                <span className="riff-ai-tag">L3 风格配方</span>
              </div>
              <div className="riff-ai-read">{aiRecipe.result.summary}</div>
              <div className="riff-strategy-rationale">{aiRecipe.result.rationale}</div>
              {aiRecipe.result.warnings.length > 0 && (
                <div className="riff-strategy-warning">
                  {aiRecipe.result.warnings.join(' ')}
                </div>
              )}
              {aiRecipe.result.next && (
                <div className="riff-ai-next">
                  <strong>下一步</strong>
                  <span>{aiRecipe.result.next}</span>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="riff-section">
          <div className="riff-section-head">
            <span>目标风格</span>
          </div>
          <div className="style-card-list">
            {styles.map((style) => (
              <button
                key={style.id}
                type="button"
                className={`style-card ${styleId === style.id ? 'active' : ''}`}
                onClick={() => {
                  if (styleId !== style.id) {
                    setStyleId(style.id)
                    resetBuild()
                  }
                }}
              >
                <span className="style-card-name">
                  {style.name}
                  {styleId === style.id && <span className="riff-lens-badge">已选</span>}
                </span>
                <span className="style-card-sub">{style.subtitle}</span>
                <span className="style-card-desc">{style.description}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="riff-section">
          <div className="riff-section-head">
            <span>风格配方</span>
            <span className="riff-muted">可手动微调</span>
          </div>
          <label className="style-slider-row">
            <span>和声复杂度</span>
            <select
              value={harmonyMode}
              onChange={(e) => {
                setHarmonyMode(e.target.value as 'style' | 'triads' | 'sevenths')
                resetBuild()
              }}
            >
              <option value="style">跟随风格</option>
              <option value="triads">三和弦</option>
              <option value="sevenths">七和弦</option>
            </select>
          </label>
          <label className="style-slider-row">
            <span>伴奏密度</span>
            <input
              type="range"
              min={0.3}
              max={1}
              step={0.05}
              value={compingDensity}
              onChange={(e) => {
                setCompingDensity(Number(e.target.value))
                resetBuild()
              }}
            />
            <strong>{Math.round(compingDensity * 100)}%</strong>
          </label>
          <label className="style-slider-row">
            <span>贝斯密度</span>
            <input
              type="range"
              min={0.3}
              max={1}
              step={0.05}
              value={bassDensity}
              onChange={(e) => {
                setBassDensity(Number(e.target.value))
                resetBuild()
              }}
            />
            <strong>{Math.round(bassDensity * 100)}%</strong>
          </label>
          <label className="style-slider-row">
            <span>鼓密度</span>
            <input
              type="range"
              min={0.3}
              max={1}
              step={0.05}
              value={drumDensity}
              onChange={(e) => {
                setDrumDensity(Number(e.target.value))
                resetBuild()
              }}
            />
            <strong>{Math.round(drumDensity * 100)}%</strong>
          </label>
        </section>

        <section className="riff-section">
          <div className="riff-section-head">
            <span>和声来源</span>
          </div>
          <div className="style-option-list">
            <label className="style-option">
              <input
                type="radio"
                name="style-chord-source"
                checked={chordSource === 'auto'}
                onChange={() => {
                  setChordSource('auto')
                  resetBuild()
                }}
              />
              <span>自动从旋律配和声</span>
            </label>
            <label className={`style-option ${projectCovers ? '' : 'disabled'}`}>
              <input
                type="radio"
                name="style-chord-source"
                checked={chordSource === 'project'}
                disabled={!projectCovers}
                onChange={() => {
                  setChordSource('project')
                  resetBuild()
                }}
              />
              <span>
                使用工程和弦轨
                <span className="riff-muted">
                  {projectCovers ? '（按目标风格重配扩展）' : '（未覆盖当前片段范围）'}
                </span>
              </span>
            </label>
          </div>
          <label className="style-option">
            <input
              type="checkbox"
              checked={writeChords}
              onChange={(e) => setWriteChords(e.target.checked)}
            />
            <span>接受时同时替换范围内的和弦轨</span>
          </label>
        </section>

        <section className="riff-section">
          <div className="riff-section-head">
            <span>原伴奏 / 其他 MIDI 声部</span>
            <span className="riff-muted">{backingTracks.length} 条</span>
          </div>
          {backingTracks.length === 0 ? (
            <div className="riff-hint">当前时间范围内没有其他 MIDI 轨道。</div>
          ) : (
            <>
              <div className="style-option-list">
                {backingTracks.map((track) => (
                  <label key={track.trackId} className="style-option">
                    <input
                      type="checkbox"
                      checked={mutedTrackIds.includes(track.trackId)}
                      onChange={(e) =>
                        setMutedTrackIds((prev) =>
                          e.target.checked
                            ? [...new Set([...prev, track.trackId])]
                            : prev.filter((id) => id !== track.trackId),
                        )
                      }
                    />
                    <span>
                      {track.name}
                      <span className="riff-muted">
                        {' '}
                        · {track.role} · {track.noteCount} 音
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="riff-hint">
                勾选的轨道会在接受改编时与新建轨道同一撤销步骤静音；
                用 A 原曲 / B 改编 可先试听对比。
              </div>
            </>
          )}
        </section>

        <section className="riff-section style-invariant">
          <div className="riff-section-head">
            <span>保持不变</span>
            <span className="riff-muted">主旋律锁定</span>
          </div>
          <div className="riff-hint">
            主旋律的音高、时值、力度全部保留；只新建和声伴奏与贝斯轨，不覆盖原曲片段。
          </div>
        </section>

        <div className="riff-action-row">
          <button
            type="button"
            className="mini-btn primary"
            onClick={build}
            disabled={!sourceClip}
            title="分析旋律、生成风格和声与伴奏方案"
          >
            分析并生成改编方案
          </button>
        </div>

        {error && <div className="riff-ai-error">{error}</div>}
        {statusMessage && <div className="riff-status">{statusMessage}</div>}

        {result && sourceClip && (
          <div className="riff-ai-card style-result-card">
            <div className="riff-proposal-head">
              <strong>
                ✦ {result.style.name} · {sourceClip.name}
              </strong>
              <span className="riff-ai-tag">主旋律锁定</span>
            </div>
            <div className="riff-strategy-tags">
              <span>读法：{result.lens.label}</span>
              <span>{result.bars} 小节</span>
              <span>
                和声：{result.chordSource === 'project' ? '工程和弦轨' : '自动配和声'}
              </span>
              <span>
                {result.recipe.harmony === 'sevenths' ? '七和弦' : '三和弦'}
              </span>
              <span>
                伴奏 {Math.round(result.recipe.compingDensity * 100)}% · 贝斯{' '}
                {Math.round(result.recipe.bassDensity * 100)}% · 鼓{' '}
                {Math.round(result.recipe.drumDensity * 100)}%
              </span>
            </div>
            <div className="style-result-label">主旋律（原样保留）</div>
            <NoteStrip notes={result.melodyNotes} duration={result.durationSec} />

            <div className="style-result-label">
              和声 · {result.chords.length} 个和弦
            </div>
            <div className="riff-chord-row">
              {result.chords.map((chord, i) => (
                <span key={`${chord.symbol}_${i}`} className="riff-chord-chip">
                  {chord.symbol}
                </span>
              ))}
            </div>

            {result.layers.map((layer) => (
              <div key={layer.role} className="style-layer-card">
                <div className="riff-proposal-head">
                  <strong>{layer.name}</strong>
                  <span className="riff-muted">{layer.notes.length} 个音</span>
                </div>
                <NoteStrip notes={layer.notes} duration={result.durationSec} />
              </div>
            ))}

            {result.warnings.length > 0 && (
              <div className="riff-strategy-warning">{result.warnings.join(' ')}</div>
            )}

            <div className="riff-proposal-actions style-ab-actions">
              <button type="button" className="mini-btn" onClick={previewOriginal}>
                A 原曲
              </button>
              <button type="button" className="mini-btn" onClick={preview}>
                B 改编
              </button>
              <button type="button" className="mini-btn primary" onClick={accept}>
                接受改编
              </button>
              <button
                type="button"
                className="mini-btn"
                onClick={() => setResult(null)}
              >
                放弃
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  )
}
