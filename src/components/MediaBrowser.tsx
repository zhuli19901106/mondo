import { useEffect, useMemo, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { AudioClip, createClip, isAudioClip } from '../audio/Clip'
import { getAudioEngine } from '../audio/AudioEngine'
import { BUILT_IN_LOOPS } from '../audio/Loop'
import { commandBus } from '../commands/bus'
import { CMD } from '../commands/ids'
import { WorkspaceTree } from './WorkspaceTree'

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
  const setCurrentTime = useProjectStore((s) => s.setCurrentTime)
  const userLoops = useProjectStore((s) => s.userLoops)
  const [folderPath, setFolderPath] = useState<string | null>(null)
  const [folderEntries, setFolderEntries] = useState<FolderEntry[]>([])
  const [loadingFolder, setLoadingFolder] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<'media' | 'loops' | 'files'>('media')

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
        const step = state.ui.trackHeight === 'S' ? 40 : state.ui.trackHeight === 'L' ? 120 : 72
        const trackIndex = Math.floor((y - step) / step)
        const targetTrack =
          trackIndex >= 0 && trackIndex < state.project.tracks.length
            ? state.project.tracks[trackIndex]
            : undefined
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
      const step = state.ui.trackHeight === 'S' ? 40 : state.ui.trackHeight === 'L' ? 120 : 72
      const trackIndex = Math.floor((y - step) / step)
      if (trackIndex < 0 || trackIndex >= state.project.tracks.length) return
      const targetTrack = state.project.tracks[trackIndex]
      if (!targetTrack || targetTrack.kind !== 'audio') return

      const newClip: AudioClip = {
        ...createClip(targetTrack.id, name, filePath, buffer.duration, startTime),
        buffer,
      }
      useProjectStore.setState((s) => ({
        project: { ...s.project, clips: [...s.project.clips, newClip] },
      }))
      // R1-B：拖入音频登记 SourceMedia（相同内容按 checksum 复用同一 mediaId）
      useProjectStore.getState().attachBufferToClip(newClip.id, buffer)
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
    const after = useProjectStore.getState()
    after.selectTrack(track.id)
    const index = after.project.tracks.findIndex((t) => t.id === track.id)
    const rowH = after.ui.trackHeight === 'S' ? 40 : after.ui.trackHeight === 'L' ? 120 : 72
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const lanes = document.querySelector('.lanes') as HTMLElement | null
        if (!lanes) return
        const top = Math.max(0, (index + 1) * rowH - lanes.clientHeight / 2 + rowH / 2)
        lanes.scrollTop = top
        lanes.scrollLeft = 0
      })
    })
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
      setError(`无法载入 ${entry.name}：${String(e)}`)
    }
  }

  if (!showMediaBrowser) return null

  return (
    <div className="media-browser">
      <div className="browser-title">浏览器</div>
      <div className="media-header">
        <div className="mb-tabs">
          <button
            className={`mb-tab ${tab === 'media' ? 'active' : ''}`}
            onClick={() => setTab('media')}
          >
            媒体
          </button>
          <button
            className={`mb-tab ${tab === 'files' ? 'active' : ''}`}
            onClick={() => setTab('files')}
          >
            文件
          </button>
          <button
            className={`mb-tab ${tab === 'loops' ? 'active' : ''}`}
            onClick={() => setTab('loops')}
          >
            循环素材
          </button>
        </div>
      </div>

      {tab === 'files' && <WorkspaceTree />}

      {tab === 'media' && (
        <>
          <div className="browser-actions">
            <button
              className="mini-btn"
              onClick={() => commandBus.dispatch(CMD.FILE_IMPORT_AUDIO, { source: 'button' })}
            >
              导入音频
            </button>
            <button className="mini-btn" onClick={onBrowseFolder} title="浏览磁盘上的音频文件夹">
              选择文件夹
            </button>
          </div>

          {folderPath && (
            <div className="folder-section">
              <div className="folder-header" title={folderPath}>
                {folderPath.split(/[\\/]/).slice(-1)[0]}
              </div>
              {loadingFolder ? (
                <div className="empty small">加载中…</div>
              ) : folderEntries.length === 0 ? (
                <div className="empty small">没有找到音频文件</div>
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
                        onDoubleClick={() =>
                          loaded ? handleAddToNewTrack(entry) : void onLoadFromDisk(entry)
                        }
                        title={
                          loaded
                            ? `${entry.name}\n双击：添加到新轨道\n拖动：放到轨道上`
                            : `${entry.name}\n双击：载入工程`
                        }
                      >
                        <div className="media-name">{entry.name}</div>
                        <div className="media-meta">
                          {entry.duration != null
                            ? `${entry.duration.toFixed(2)}s`
                            : loaded
                              ? '已在工程'
                              : '双击载入'}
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
            <div className="folder-header">工程内媒体</div>
            {mediaItems.length === 0 ? (
              <div className="empty small">还没有导入音频</div>
            ) : (
              <div className="media-list">
                {mediaItems.map((item) => (
                  <div
                    key={item.id}
                    className="media-item"
                    draggable
                    onDragStart={(e) => handleDragStart(e, item)}
                    onDoubleClick={() => handleAddToNewTrack(item)}
                    title={`${item.name}\n双击：添加到新轨道\n拖动：放到轨道上`}
                  >
                    <div className="media-name">{item.name}</div>
                    <div className="media-meta">{item.duration.toFixed(2)}s</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="media-hint">双击载入或新建轨道，拖动放到现有轨道</div>
        </>
      )}

      {tab === 'loops' && (
        <div className="loops-panel">
          <div className="loops-actions">
            <button
              className="mini-btn"
              onClick={() => commandBus.dispatch(CMD.LOOPS_IMPORT_AUDIO, { source: 'button' })}
            >
              + 导入音频
            </button>
            <button
              className="mini-btn"
              onClick={() => commandBus.dispatch(CMD.LOOPS_IMPORT_MIDI, { source: 'button' })}
            >
              + 导入 MIDI
            </button>
          </div>
          <div className="loops-section-title">内置循环（16）</div>
          <div className="loops-list">
            {BUILT_IN_LOOPS.map((loop) => (
              <div
                key={loop.id}
                className={`loop-item cat-${loop.category}`}
                draggable
                onDragStart={(e) => handleLoopDragStart(e, loop.source, loop.name)}
                title={`${loop.name} · ${loop.bars} 小节 · ${loop.bpm ?? '—'} BPM\n拖到编排区`}
              >
                <div className="loop-name">{loop.name}</div>
                <div className="loop-meta">
                  {loop.bars} 小节 · {loop.bpm ?? '—'} BPM
                </div>
              </div>
            ))}
          </div>
          {userLoops.length > 0 && (
            <>
              <div className="loops-section-title">我的循环（{userLoops.length}）</div>
              <div className="loops-list">
                {userLoops.map((loop) => (
                  <div
                    key={loop.id}
                    className="loop-item cat-user"
                    draggable
                    onDragStart={(e) => handleLoopDragStart(e, loop.source, loop.name)}
                    title={`${loop.name} · ${loop.bars} 小节\n拖到编排区`}
                  >
                    <div className="loop-name">{loop.name}</div>
                    <div className="loop-meta">
                      {loop.bars} 小节 · {loop.kind === 'audio' ? '音频' : 'MIDI'}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
          <div className="media-hint">把循环拖到轨道上</div>
        </div>
      )}
    </div>
  )
}
