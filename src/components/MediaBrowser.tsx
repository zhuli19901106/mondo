import { useEffect, useMemo, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { AudioClip, createClip, isAudioClip } from '../audio/Clip'
import { getAudioEngine } from '../audio/AudioEngine'
import { BUILT_IN_LOOPS } from '../audio/Loop'
import { commandBus } from '../commands/bus'
import { CMD } from '../commands/ids'

interface MediaItem {
  id: string
  name: string
  filePath: string
  duration: number
}

interface FolderEntry {
  name: string
  path: string
  size: number
  mtimeMs: number
  duration?: number
}

export function MediaBrowser() {
  const clips = useProjectStore((s) => s.project.clips)
  const tracks = useProjectStore((s) => s.project.tracks)
  const addTrackWithClip = useProjectStore((s) => s.addTrackWithClip)
  const attachBufferToClip = useProjectStore((s) => s.attachBufferToClip)
  const showMediaBrowser = useProjectStore((s) => s.ui.showMediaBrowser)
  if (!showMediaBrowser) return null
  const setCurrentTime = useProjectStore((s) => s.setCurrentTime)
  const userLoops = useProjectStore((s) => s.userLoops)
  const [folderPath, setFolderPath] = useState<string | null>(null)
  const [folderEntries, setFolderEntries] = useState<FolderEntry[]>([])
  const [loadingFolder, setLoadingFolder] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<'media' | 'loops'>('media')

  const mediaItems = useMemo(() => {
    const seen = new Map<string, MediaItem>()
    for (const c of clips) {
      if (!isAudioClip(c)) continue
      if (c.buffer && !seen.has(c.filePath)) {
        seen.set(c.filePath, {
          id: c.filePath,
          name: c.name,
          filePath: c.filePath,
          duration: c.buffer.duration,
        })
      }
    }
    return Array.from(seen.values())
  }, [clips])

  useEffect(() => {
    const lanes = document.querySelector('.lanes') as HTMLElement | null
    if (!lanes) return

    const onDragOver = (e: DragEvent) => {
      const types = e.dataTransfer?.types
      if (
        types?.includes('application/x-mondo-clip') ||
        types?.includes('application/x-mondo-loop')
      ) {
        e.preventDefault()
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      }
    }

    const onDrop = (e: DragEvent) => {
      // L7.3: Loop 拖入
      const loopRaw = e.dataTransfer?.getData('application/x-mondo-loop')
      if (loopRaw) {
        e.preventDefault()
        const { loopId, name } = JSON.parse(loopRaw) as { loopId: string; name: string }
        const state = useProjectStore.getState()
        const rect = lanes.getBoundingClientRect()
        const x = e.clientX - rect.left + lanes.scrollLeft
        const y = e.clientY - rect.top + lanes.scrollTop
        const startTime = Math.max(0, x / state.pxPerSecond)
        const trackIndex = Math.max(
          0,
          Math.min(state.project.tracks.length - 1, Math.floor(y / 60)),
        )
        const targetTrack = state.project.tracks[trackIndex]
        commandBus.dispatch(CMD.LOOPS_DROP_TO_ARRANGE, {
          source: 'button',
          payload: { loopId, targetTrackId: targetTrack?.id ?? null, startSec: startTime },
        })
        void name
        return
      }

      const raw = e.dataTransfer?.getData('application/x-mondo-clip')
      if (!raw) return
      e.preventDefault()
      const { filePath, name } = JSON.parse(raw) as { filePath: string; name: string }

      const state = useProjectStore.getState()
      const engine = getAudioEngine()
      const existing = state.project.clips.find(
        (c): c is AudioClip => isAudioClip(c) && c.filePath === filePath,
      )
      const buffer = existing?.buffer ?? engine.getBuffer(filePath)
      if (!buffer) return

      const rect = lanes.getBoundingClientRect()
      const x = e.clientX - rect.left + lanes.scrollLeft
      const y = e.clientY - rect.top + lanes.scrollTop
      const startTime = Math.max(0, x / state.pxPerSecond)
      const trackIndex = Math.max(
        0,
        Math.min(state.project.tracks.length - 1, Math.floor(y / 60)),
      )
      const targetTrack = state.project.tracks[trackIndex]
      if (!targetTrack) return

      const newClip: AudioClip = {
        ...createClip(targetTrack.id, name, filePath, buffer.duration, startTime),
        buffer,
      }
      useProjectStore.setState((s) => ({
        project: { ...s.project, clips: [...s.project.clips, newClip] },
      }))
      useProjectStore.getState().commit('addClip')
    }

    lanes.addEventListener('dragover', onDragOver)
    lanes.addEventListener('drop', onDrop)
    return () => {
      lanes.removeEventListener('dragover', onDragOver)
      lanes.removeEventListener('drop', onDrop)
    }
  }, [tracks.length])

  const handleDragStart = (e: React.DragEvent<HTMLDivElement>, item: MediaItem | FolderEntry) => {
    const filePath = 'filePath' in item ? item.filePath : item.path
    e.dataTransfer.setData(
      'application/x-mondo-clip',
      JSON.stringify({ filePath, name: item.name }),
    )
    e.dataTransfer.effectAllowed = 'copy'
  }

  const handleLoopDragStart = (e: React.DragEvent<HTMLDivElement>, loopSource: string, loopName: string) => {
    e.dataTransfer.setData(
      'application/x-mondo-loop',
      JSON.stringify({ loopId: loopSource, name: loopName }),
    )
    e.dataTransfer.effectAllowed = 'copy'
  }

  const handleAddToNewTrack = (item: MediaItem | FolderEntry) => {
    const filePath = 'filePath' in item ? item.filePath : item.path
    const state = useProjectStore.getState()
    const engine = getAudioEngine()
    const buffer =
      state.project.clips.find((c): c is AudioClip => isAudioClip(c) && c.filePath === filePath)
        ?.buffer ?? engine.getBuffer(filePath)
    if (!buffer) return
    const track = addTrackWithClip(item.name, filePath, buffer.duration)
    const newClip = useProjectStore
      .getState()
      .project.clips.find((c) => c.trackId === track.id)
    if (newClip && isAudioClip(newClip)) attachBufferToClip(newClip.id, buffer)
    setCurrentTime(0)
  }

  const onBrowseFolder = async () => {
    setError(null)
    // Use the OS file dialog to pick a directory; the IPC handler returns the path.
    const dir = await window.mondo.pickProjectDirectory('open')
    if (!dir) return
    setFolderPath(dir)
    setLoadingFolder(true)
    try {
      const entries = await window.mondo.listMedia(dir)
      setFolderEntries(entries)
    } catch (e) {
      setError(String(e))
    } finally {
      setLoadingFolder(false)
    }
  }

  const onLoadFromDisk = async (entry: FolderEntry) => {
    setError(null)
    const filePath = entry.path
    try {
      const buf = await window.mondo.readFile(filePath)
      const engine = getAudioEngine()
      const buffer = await engine.loadWav(buf, filePath, entry.name)
      setFolderEntries((prev) =>
        prev.map((e) => (e.path === filePath ? { ...e, duration: buffer.duration } : e)),
      )
    } catch (e) {
      setError(`Failed to load ${entry.name}: ${String(e)}`)
    }
  }

  return (
    <div className="media-browser">
      <div className="media-header">
        <div className="mb-tabs">
          <button
            className={`mb-tab ${tab === 'media' ? 'active' : ''}`}
            onClick={() => setTab('media')}
          >
            Media
          </button>
          <button
            className={`mb-tab ${tab === 'loops' ? 'active' : ''}`}
            onClick={() => setTab('loops')}
          >
            Loops
          </button>
        </div>
      </div>

      {tab === 'media' && (
      <>
      <div className="media-header">
        Media
        <button
          className="mini-btn"
          style={{ float: 'right', fontSize: 11 }}
          onClick={onBrowseFolder}
          title="Browse a folder for audio files"
        >
          + Folder
        </button>
      </div>

      {folderPath && (
        <div className="folder-section">
          <div className="folder-header" title={folderPath}>
            {folderPath.split(/[\\/]/).slice(-1)[0]}
          </div>
          {loadingFolder ? (
            <div className="empty small">Loading…</div>
          ) : folderEntries.length === 0 ? (
            <div className="empty small">No audio files found</div>
          ) : (
            <div className="media-list">
              {folderEntries.map((entry) => {
                const loaded = mediaItems.some((m) => m.filePath === entry.path)
                return (
                  <div
                    key={entry.path}
                    className="media-item folder"
                    draggable={loaded}
                    onDragStart={(e) => loaded && handleDragStart(e, entry)}
                    onDoubleClick={() => (loaded ? handleAddToNewTrack(entry) : void onLoadFromDisk(entry))}
                    title={
                      loaded
                        ? `${entry.name}\nDouble-click: add to new track\nDrag: drop onto a track lane`
                        : `${entry.name}\nDouble-click: load into project`
                    }
                  >
                    <div className="media-name">{entry.name}</div>
                    <div className="media-meta">
                      {entry.duration != null ? `${entry.duration.toFixed(2)}s` : loaded ? 'in project' : 'double-click to load'}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      {error && <div className="media-error">{error}</div>}

      <div className="folder-section">
        <div className="folder-header">In Project</div>
        {mediaItems.length === 0 ? (
          <div className="empty small">No clips loaded.</div>
        ) : (
          <div className="media-list">
            {mediaItems.map((item) => (
              <div
                key={item.id}
                className="media-item"
                draggable
                onDragStart={(e) => handleDragStart(e, item)}
                onDoubleClick={() => handleAddToNewTrack(item)}
                title={`${item.name}\nDouble-click: add to new track\nDrag: drop onto a track lane`}
              >
                <div className="media-name">{item.name}</div>
                <div className="media-meta">{item.duration.toFixed(2)}s</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="media-hint">
        {folderPath ? 'Double-click loads or adds' : 'Click "+ Folder" to browse disk'}
      </div>
      </>
      )}

      {tab === 'loops' && (
        <div className="loops-panel">
          <div className="loops-actions">
            <button className="mini-btn" onClick={() => commandBus.dispatch(CMD.LOOPS_IMPORT_AUDIO, { source: 'button' })}>
              + Import Audio
            </button>
            <button className="mini-btn" onClick={() => commandBus.dispatch(CMD.LOOPS_IMPORT_MIDI, { source: 'button' })}>
              + Import MIDI
            </button>
          </div>
          <div className="loops-section-title">Built-in (16)</div>
          <div className="loops-list">
            {BUILT_IN_LOOPS.map((loop) => (
              <div
                key={loop.id}
                className={`loop-item cat-${loop.category}`}
                draggable
                onDragStart={(e) => handleLoopDragStart(e, loop.source, loop.name)}
                title={`${loop.name} · ${loop.bars} bars · ${loop.bpm ?? '—'} BPM\nDrag onto Arrange`}
              >
                <div className="loop-name">{loop.name}</div>
                <div className="loop-meta">
                  {loop.bars} bars · {loop.bpm ?? '—'} BPM
                </div>
              </div>
            ))}
          </div>
          {userLoops.length > 0 && (
            <>
              <div className="loops-section-title">User ({userLoops.length})</div>
              <div className="loops-list">
                {userLoops.map((loop) => (
                  <div
                    key={loop.id}
                    className="loop-item cat-user"
                    draggable
                    onDragStart={(e) => handleLoopDragStart(e, loop.source, loop.name)}
                    title={`${loop.name} · ${loop.bars} bars\nDrag onto Arrange`}
                  >
                    <div className="loop-name">{loop.name}</div>
                    <div className="loop-meta">
                      {loop.bars} bars · {loop.kind}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="media-hint">Drag a loop onto a track lane</div>
        </div>
      )}
    </div>
  )
}
