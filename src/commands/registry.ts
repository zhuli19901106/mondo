// 命令注册表 —— 把所有命令一次性注册到 bus。
// 拆 file / edit / multitrack 三个 register 函数，方便按需扩展。

import { commandBus } from './bus'
import { CMD } from './ids'
import { useProjectStore } from '../state/projectStore'
import { getAudioEngine } from '../audio/AudioEngine'
import { encodeWavFromBuffer } from '../audio/wavEncoder'
import { sliceAudioBuffer } from '../audio/bufferOps'
import { parseMidi, toMidiNotes, dumpMidi, fromMidiNotes } from '../audio/smf'
import { parseMusicXml, buildMusicXml } from '../audio/musicXml'
import type { MidiNote } from '../audio/Clip'
import { createTrack } from '../audio/Clip'

// ---------- File ----------

export function registerFileCommands(): void {
  commandBus.register({
    id: CMD.FILE_NEW,
    label: 'New',
    shortcut: 'Ctrl+N',
    run: async () => {
      const state = useProjectStore.getState()
      if (state.isDirty) {
        const ok = window.confirm('当前工程有未保存的改动，确定新建吗？')
        if (!ok) return
      }
      useProjectStore.getState().newProject()
    },
  })

  commandBus.register({
    id: CMD.FILE_OPEN,
    label: 'Open...',
    shortcut: 'Ctrl+O',
    run: async () => {
      const dir = await window.mondo.pickProjectDirectory('open')
      if (!dir) return
      await useProjectStore.getState().loadProject(dir)
    },
  })

  commandBus.register({
    id: CMD.FILE_OPEN_RECENT,
    label: 'Open Recent',
    submenu: () => {
      const recents = useProjectStore.getState().recentProjects
      if (recents.length === 0) {
        return [{ id: '__empty__', label: '（无最近工程）', enabled: false }]
      }
      const items = recents.map((p) => ({
        id: `file:openPath|${p}`,
        label: p.split(/[\\/]/).pop() ?? p,
        enabled: true,
      }))
      items.push({ id: '__sep__', label: '---', enabled: false })
      items.push({ id: CMD.FILE_CLEAR_RECENT, label: '清空最近', enabled: true })
      return items
    },
    run: () => {
      // Open Recent 自身不可点；其子项走 FILE_OPEN_PATH / FILE_CLEAR_RECENT
    },
  })

  commandBus.register({
    id: CMD.FILE_OPEN_PATH,
    label: 'Open Path',
    run: async (ctx) => {
      const path = ctx.payload as string | undefined
      if (!path) return
      await useProjectStore.getState().loadProject(path)
    },
  })

  commandBus.register({
    id: CMD.FILE_CLEAR_RECENT,
    label: '清空最近',
    run: () => {
      useProjectStore.setState({ recentProjects: [] })
      try {
        localStorage.removeItem('mondo.recentProjects')
      } catch {
        // ignore
      }
    },
  })

  commandBus.register({
    id: CMD.FILE_CLOSE,
    label: 'Close',
    run: async () => {
      const state = useProjectStore.getState()
      if (state.isDirty) {
        const ok = window.confirm('当前工程有未保存的改动，确定关闭吗？')
        if (!ok) return
      }
      useProjectStore.getState().newProject()
    },
  })

  commandBus.register({
    id: CMD.FILE_SAVE,
    label: 'Save',
    shortcut: 'Ctrl+S',
    run: async () => {
      await useProjectStore.getState().saveProject()
    },
  })

  commandBus.register({
    id: CMD.FILE_SAVE_AS,
    label: 'Save As...',
    shortcut: 'Ctrl+Shift+S',
    run: async () => {
      await useProjectStore.getState().saveProject(undefined)
    },
  })

  commandBus.register({
    id: CMD.FILE_REVERT,
    label: 'Revert',
    enabled: () => useProjectStore.getState().projectPath !== null,
    run: async () => {
      const path = useProjectStore.getState().projectPath
      if (!path) return
      const ok = window.confirm('Revert 会丢失当前所有未保存改动，确定吗？')
      if (!ok) return
      await useProjectStore.getState().loadProject(path)
    },
  })

  commandBus.register({
    id: CMD.FILE_IMPORT_AUDIO,
    label: 'Import Audio File...',
    run: async () => {
      const meta = await window.mondo.openWav()
      if (!meta) return
      const buf = await window.mondo.readFile(meta.filePath)
      const engine = getAudioEngine()
      const audioBuf = await engine.loadWav(buf, meta.filePath, meta.fileName)
      const track = useProjectStore.getState().addTrackWithClip(meta.fileName, meta.filePath, audioBuf.duration)
      const clip = useProjectStore
        .getState()
        .project.clips.find((c) => c.trackId === track.id && c.name === meta.fileName)
      if (clip) useProjectStore.getState().attachBufferToClip(clip.id, audioBuf)
    },
  })

  commandBus.register({
    id: CMD.FILE_IMPORT_MIDI,
    label: 'Import MIDI...',
    run: async () => {
      const meta = await window.mondo.openMidiDialog()
      if (!meta) return
      const bytes = new Uint8Array(meta.bytes)
      const midi = parseMidi(bytes)
      const { notes, duration } = extractMidiClipData(midi)
      ensureMidiTrackAndImport(meta.fileName, notes, duration)
    },
  })

  commandBus.register({
    id: CMD.FILE_IMPORT_MUSICXML,
    label: 'Import MusicXML...',
    run: async () => {
      const meta = await window.mondo.openMusicXmlDialog()
      if (!meta) return
      const score = parseMusicXml(meta.content)
      const part = score.parts[0]
      if (!part) return
      const notes = part.notes
      const duration = computeDuration(notes)
      ensureMidiTrackAndImport(meta.fileName, notes, duration)
    },
  })

  commandBus.register({
    id: CMD.FILE_EXPORT_SELECTION_WAV,
    label: 'Export Selection as WAV...',
    enabled: () => {
      const s = useProjectStore.getState()
      if (!s.selection || !s.currentClipId) return false
      const clip = s.project.clips.find((c) => c.id === s.currentClipId)
      return !!clip && clip.kind === 'audio' && !!clip.buffer
    },
    run: async () => {
      const s = useProjectStore.getState()
      if (!s.selection || !s.currentClipId) return
      const clip = s.project.clips.find((c) => c.id === s.currentClipId)
      if (!clip || clip.kind !== 'audio' || !clip.buffer) return
      const sliced = sliceAudioBuffer(clip.buffer, s.selection.startLocal, s.selection.endLocal)
      const wav = encodeWavFromBuffer(sliced)
      const target = await window.mondo.saveWavDialog(clip.name + '_selection')
      if (!target) return
      await window.mondo.writeFile(target, wav)
    },
  })

  commandBus.register({
    id: CMD.FILE_BOUNCE_WAV,
    label: 'Bounce to WAV...',
    shortcut: 'Ctrl+Shift+M',
    enabled: () => !useProjectStore.getState().isBouncing,
    run: async () => {
      const s = useProjectStore.getState()
      let end = 0
      for (const c of s.project.clips) {
        const v = c.startTime + c.duration
        if (v > end) end = v
      }
      if (end === 0) {
        window.alert('当前工程为空，无可导出的音频')
        return
      }
      const target = await window.mondo.saveWavDialog(s.project.name || 'bounce')
      if (!target) return
      try {
        const wav = await s.bounceProjectToWav({ startSec: 0, endSec: end, sampleRate: 48000, channels: 2 })
        await window.mondo.writeFile(target, wav)
      } catch (e) {
        window.alert('Bounce 失败：' + (e instanceof Error ? e.message : String(e)))
      }
    },
  })

  commandBus.register({
    id: CMD.FILE_EXPORT_MIDI_SMF,
    label: 'Export MIDI as SMF...',
    enabled: () => hasMidiClip(),
    run: async () => {
      const s = useProjectStore.getState()
      const clip = s.project.clips.find((c) => c.kind === 'midi')
      if (!clip || clip.kind !== 'midi') return
      const target = await window.mondo.saveMidiDialog(clip.name)
      if (!target) return
      const midi = fromMidiNotes(clip.notes, 480, 500000, clip.name)
      const bytes = dumpMidi(midi)
      await window.mondo.writeFile(target, bytes.buffer as ArrayBuffer)
    },
  })

  commandBus.register({
    id: CMD.FILE_EXPORT_MUSICXML,
    label: 'Export as MusicXML...',
    enabled: () => hasMidiClip(),
    run: async () => {
      const s = useProjectStore.getState()
      const clip = s.project.clips.find((c) => c.kind === 'midi')
      if (!clip || clip.kind !== 'midi') return
      const target = await window.mondo.saveMusicXmlDialog(clip.name)
      if (!target) return
      const xml = buildMusicXml({ partName: clip.name, notes: clip.notes, tempoBpm: s.project.tempo })
      await window.mondo.writeFile(target, xml)
    },
  })

  commandBus.register({
    id: CMD.FILE_PROJECT_SETTINGS,
    label: 'Project Settings...',
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openProjectSettings'))
    },
  })

  commandBus.register({
    id: CMD.FILE_EXIT,
    label: 'Exit',
    run: () => {
      window.close()
    },
  })
}

// ---------- Edit (阶段 2) ----------

export function registerEditCommands(): void {
  commandBus.register({
    id: CMD.EDIT_UNDO,
    label: 'Undo',
    shortcut: 'Ctrl+Z',
    dynamicLabel: () => {
      const last = useProjectStore.getState()._lastLabel
      return last ? `Undo ${last}` : 'Undo'
    },
    enabled: () => useProjectStore.getState().canUndo(),
    run: () => {
      useProjectStore.getState().undo()
    },
  })

  commandBus.register({
    id: CMD.EDIT_REDO,
    label: 'Redo',
    shortcut: 'Ctrl+Shift+Z',
    enabled: () => useProjectStore.getState().canRedo(),
    run: () => {
      useProjectStore.getState().redo()
    },
  })

  commandBus.register({
    id: CMD.EDIT_CUT,
    label: 'Cut',
    shortcut: 'Ctrl+X',
    enabled: () => hasEditableSelection(),
    run: () => {
      const s = useProjectStore.getState()
      s.copySelection()
      s.deleteSelection()
    },
  })

  commandBus.register({
    id: CMD.EDIT_COPY,
    label: 'Copy',
    shortcut: 'Ctrl+C',
    enabled: () => hasEditableSelection(),
    run: () => {
      useProjectStore.getState().copySelection()
    },
  })

  commandBus.register({
    id: CMD.EDIT_PASTE,
    label: 'Paste',
    shortcut: 'Ctrl+V',
    enabled: () => useProjectStore.getState().clipboard !== null,
    run: () => {
      useProjectStore.getState().pasteAtPlayhead()
    },
  })

  commandBus.register({
    id: CMD.EDIT_DELETE,
    label: 'Delete',
    shortcut: 'Delete',
    enabled: () => hasEditableSelection(),
    run: () => {
      useProjectStore.getState().deleteSelection()
    },
  })

  commandBus.register({
    id: CMD.EDIT_DUPLICATE,
    label: 'Duplicate',
    shortcut: 'Ctrl+D',
    enabled: () => hasEditableSelection() || useProjectStore.getState().currentClipId !== null,
    run: () => {
      useProjectStore.getState().duplicateSelection()
    },
  })

  commandBus.register({
    id: CMD.EDIT_SELECT_ALL,
    label: 'Select All',
    shortcut: 'Ctrl+A',
    enabled: () => useProjectStore.getState().project.clips.length > 0,
    run: () => {
      const s = useProjectStore.getState()
      const first = s.project.clips[0]
      if (first) s.selectClip(first.id)
    },
  })

  commandBus.register({
    id: CMD.EDIT_DESELECT,
    label: 'Deselect',
    shortcut: 'Escape',
    enabled: () =>
      useProjectStore.getState().selection !== null ||
      useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      s.clearSelection()
      s.selectClip(null)
    },
  })

  commandBus.register({
    id: CMD.EDIT_PREFERENCES,
    label: 'Preferences...',
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openPreferences'))
    },
  })
}

function hasEditableSelection(): boolean {
  const s = useProjectStore.getState()
  if (!s.selection || !s.currentClipId) return false
  const clip = s.project.clips.find((c) => c.id === s.currentClipId)
  return !!clip && clip.kind === 'audio' && !!clip.buffer
}

// ---------- Multitrack (阶段 2) ----------

export function registerMultitrackCommands(): void {
  commandBus.register({
    id: CMD.MULTITRACK_ADD_AUDIO,
    label: 'Add Audio Track',
    run: () => {
      const state = useProjectStore.getState()
      const idx = state.project.tracks.length
      const track = createTrack(idx, 'audio', `Audio ${idx + 1}`)
      useProjectStore.setState((s) => ({
        project: { ...s.project, tracks: [...s.project.tracks, track] },
      }))
      useProjectStore.getState().commit('addEmptyAudioTrack')
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_ADD_MIDI,
    label: 'Add MIDI Track',
    run: () => {
      useProjectStore.getState().addMidiTrack()
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_DELETE,
    label: 'Delete Track',
    enabled: () => useProjectStore.getState().project.tracks.length > 1,
    run: () => {
      const s = useProjectStore.getState()
      const track = s.project.tracks[0]
      if (!track) return
      if (s.project.tracks.length <= 1) {
        window.alert('至少保留一条轨道')
        return
      }
      s.removeTrack(track.id)
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_RENAME,
    label: 'Rename Track...',
    enabled: () => useProjectStore.getState().project.tracks.length > 0,
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openRenameTrack'))
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_COLOR,
    label: 'Track Color...',
    enabled: () => useProjectStore.getState().project.tracks.length > 0,
    run: (ctx) => {
      const color = ctx.payload as string | undefined
      const s = useProjectStore.getState()
      const track = s.project.tracks[0]
      if (!track || !color) return
      s.setTrackColor(track.id, color)
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_MUTE_ALL,
    label: 'Mute All Tracks',
    enabled: () => useProjectStore.getState().project.tracks.some((t) => !t.muted),
    run: () => {
      useProjectStore.getState().bulkSetMuted(true)
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_UNMUTE_ALL,
    label: 'Unmute All',
    enabled: () => useProjectStore.getState().project.tracks.some((t) => t.muted),
    run: () => {
      useProjectStore.getState().bulkSetMuted(false)
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_UNSOLO_ALL,
    label: 'Unsolo All',
    enabled: () => useProjectStore.getState().project.tracks.some((t) => t.solo),
    run: () => {
      useProjectStore.getState().unsoloAll()
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_ARM,
    label: 'Arm for Recording',
    enabled: () => useProjectStore.getState().project.tracks.length > 0,
    run: () => {
      const s = useProjectStore.getState()
      const track = s.project.tracks[0]
      if (!track) return
      s.setTrackArmed(track.id, !(track.armed ?? false))
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_MIXER,
    label: 'Track Mixer...',
    enabled: () => false, // 占位
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openTrackMixer'))
    },
  })
}

export function registerAllCommands(): void {
  registerFileCommands()
  registerEditCommands()
  registerMultitrackCommands()
  registerClipCommands()
  registerEffectsCommands()
  registerViewCommands()
  registerWindowCommands()
  registerHelpCommands()
  registerInstrumentCommands()
  registerLoopCommands()
  registerViewSwitchCommands()
  registerTransportCommands()
  registerPianoRollCommands()
}

// ---------- helpers ----------

function extractMidiClipData(midi: ReturnType<typeof parseMidi>): { notes: MidiNote[]; duration: number } {
  const { notes } = toMidiNotes(midi)
  const dur = notes.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0)
  return { notes, duration: Math.max(dur, 1) }
}

function computeDuration(notes: MidiNote[]): number {
  return notes.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0) || 1
}

function ensureMidiTrackAndImport(name: string, notes: MidiNote[], duration: number): void {
  const s = useProjectStore.getState()
  let track = s.project.tracks.find((t) => t.kind === 'midi')
  if (!track) track = s.addMidiTrack()
  s.importMidiClip(track.id, name.replace(/\.[^.]+$/, ''), notes, duration)
}

function hasMidiClip(): boolean {
  return useProjectStore.getState().project.clips.some((c) => c.kind === 'midi')
}

// ---------- Clip (阶段 3) ----------

function hasCurrentClip(): boolean {
  return useProjectStore.getState().currentClipId !== null
}

function hasMultipleSelected(): boolean {
  const s = useProjectStore.getState()
  return s.selectedClipIds.length >= 2 || (s.currentClipId !== null && s.selectedClipIds.length >= 2)
}

function currentClipIsLocked(): boolean {
  const s = useProjectStore.getState()
  if (!s.currentClipId) return false
  const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
  return !!c?.locked
}

export function registerClipCommands(): void {
  commandBus.register({
    id: CMD.CLIP_RENAME,
    label: 'Rename Clip...',
    enabled: () => hasCurrentClip(),
    run: () => { window.dispatchEvent(new CustomEvent('mondo:openClipRename')) },
  })

  commandBus.register({
    id: CMD.CLIP_COLOR,
    label: 'Clip Color...',
    enabled: () => hasCurrentClip(),
    run: (ctx) => {
      const color = ctx.payload as string | undefined
      if (color) useProjectStore.getState().setClipColor(useProjectStore.getState().currentClipId!, color)
      else window.dispatchEvent(new CustomEvent('mondo:openClipColor'))
    },
  })

  commandBus.register({
    id: CMD.CLIP_GAIN,
    label: 'Clip Gain...',
    enabled: () => {
      const s = useProjectStore.getState()
      if (!s.currentClipId) return false
      const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
      return !!c && c.kind === 'audio'
    },
    run: () => { window.dispatchEvent(new CustomEvent('mondo:openClipGain')) },
  })

  commandBus.register({
    id: CMD.CLIP_PROPERTIES,
    label: 'Clip Properties...',
    enabled: () => hasCurrentClip(),
    run: () => { window.dispatchEvent(new CustomEvent('mondo:openClipProperties')) },
  })

  commandBus.register({
    id: CMD.CLIP_SPLIT_AT_PLAYHEAD,
    label: 'Split at Playhead',
    enabled: () => hasCurrentClip(),
    run: () => useProjectStore.getState().splitSelectedAtPlayhead(),
  })

  commandBus.register({
    id: CMD.CLIP_SPLIT_AT_SELECTION,
    label: 'Split at Selection Edges',
    enabled: () => useProjectStore.getState().selection !== null,
    run: () => useProjectStore.getState().splitSelection(),
  })

  commandBus.register({
    id: CMD.CLIP_GROUP,
    label: 'Group Clips',
    enabled: () => hasMultipleSelected(),
    run: () => {
      const id = useProjectStore.getState().groupSelectedClips()
      if (!id) window.alert('至少需要 2 个 clip 才能分组')
    },
  })

  commandBus.register({
    id: CMD.CLIP_UNGROUP,
    label: 'Ungroup Clips',
    enabled: () => {
      const s = useProjectStore.getState()
      const sel = s.selectedClipIds.length > 0 ? s.selectedClipIds : s.currentClipId ? [s.currentClipId] : []
      return (s.project.groups ?? []).some((g) => g.clipIds.some((id) => sel.includes(id)))
    },
    run: () => useProjectStore.getState().ungroupSelectedClips(),
  })

  commandBus.register({
    id: CMD.CLIP_LOCK,
    label: 'Lock Clip',
    enabled: () => hasCurrentClip() && !currentClipIsLocked(),
    run: () => useProjectStore.getState().toggleClipLock(useProjectStore.getState().currentClipId!),
  })

  commandBus.register({
    id: CMD.CLIP_UNLOCK,
    label: 'Unlock Clip',
    enabled: () => currentClipIsLocked(),
    run: () => useProjectStore.getState().toggleClipLock(useProjectStore.getState().currentClipId!),
  })

  commandBus.register({
    id: CMD.CLIP_SNAP_TO_ZERO,
    label: 'Snap to Zero Crossings',
    enabled: () => {
      const s = useProjectStore.getState()
      if (!s.currentClipId) return false
      const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
      return !!c && c.kind === 'audio' && !!c.buffer
    },
    run: () => useProjectStore.getState().snapClipToZeroCrossings(useProjectStore.getState().currentClipId!),
  })
}

// ---------- Effects (阶段 4) ----------

function getFirstTrackId(): string | null {
  return useProjectStore.getState().project.tracks[0]?.id ?? null
}

export function registerEffectsCommands(): void {
  commandBus.register({
    id: CMD.EFFECTS_ADD_GAIN,
    label: 'Add Gain',
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'gain')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_PAN,
    label: 'Add Pan',
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'pan')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_INVERT_PHASE,
    label: 'Add Invert Phase',
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'invertPhase')
    },
  })

  // L7.2 EQ + Compressor
  commandBus.register({
    id: CMD.EFFECTS_ADD_EQ,
    label: 'Add EQ',
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'eq')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_COMPRESSOR,
    label: 'Add Compressor',
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'compressor')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_BYPASS_ALL,
    label: 'Bypass All',
    enabled: () => {
      const t = useProjectStore.getState().project.tracks[0]
      return !!t && (t.effects?.length ?? 0) > 0
    },
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().bypassAllEffects(id)
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_REMOVE_ALL,
    label: 'Remove All',
    enabled: () => {
      const t = useProjectStore.getState().project.tracks[0]
      return !!t && (t.effects?.length ?? 0) > 0
    },
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().removeAllEffects(id)
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_TOGGLE_RACK,
    label: 'Toggle Effect Rack',
    run: () => useProjectStore.getState().toggleEffectRack(),
  })
}

// ---------- View (阶段 5) ----------

const ZOOM_MIN = 10
const ZOOM_MAX = 400

function computeProjectDuration(): number {
  const s = useProjectStore.getState()
  let end = 0
  for (const c of s.project.clips) {
    const v = c.startTime + c.duration
    if (v > end) end = v
  }
  return Math.max(end, 10)
}

function selectionTimeRange(): { start: number; end: number } | null {
  const s = useProjectStore.getState()
  const ids = s.selectedClipIds.length > 0 ? s.selectedClipIds : s.currentClipId ? [s.currentClipId] : []
  if (ids.length === 0) return null
  let lo = Infinity
  let hi = -Infinity
  for (const id of ids) {
    const c = s.project.clips.find((cl) => cl.id === id)
    if (!c) continue
    lo = Math.min(lo, c.startTime)
    hi = Math.max(hi, c.startTime + c.duration)
  }
  if (!isFinite(lo) || !isFinite(hi)) return null
  return { start: lo, end: hi }
}

export function registerViewCommands(): void {
  // ===== Zoom =====
  commandBus.register({
    id: CMD.VIEW_ZOOM_IN,
    label: 'Zoom In',
    shortcut: 'Ctrl+=',
    enabled: () => useProjectStore.getState().pxPerSecond < ZOOM_MAX,
    run: () => {
      const cur = useProjectStore.getState().pxPerSecond
      useProjectStore.getState().setZoom(Math.min(ZOOM_MAX, cur * 1.25))
    },
  })

  commandBus.register({
    id: CMD.VIEW_ZOOM_OUT,
    label: 'Zoom Out',
    shortcut: 'Ctrl+-',
    enabled: () => useProjectStore.getState().pxPerSecond > ZOOM_MIN,
    run: () => {
      const cur = useProjectStore.getState().pxPerSecond
      useProjectStore.getState().setZoom(Math.max(ZOOM_MIN, cur / 1.25))
    },
  })

  commandBus.register({
    id: CMD.VIEW_ZOOM_FIT,
    label: 'Zoom to Fit',
    shortcut: 'Ctrl+0',
    run: () => {
      const dur = computeProjectDuration()
      // 视区宽度按 px 计算需要 pxPerSecond：先取一个固定容器宽度近似
      const containerWidth = window.innerWidth - 240
      const target = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, containerWidth / dur))
      useProjectStore.getState().setZoom(target)
    },
  })

  commandBus.register({
    id: CMD.VIEW_ZOOM_SELECTION,
    label: 'Zoom to Selection',
    shortcut: 'Ctrl+Shift+0',
    enabled: () => selectionTimeRange() !== null,
    run: () => {
      const range = selectionTimeRange()
      if (!range) return
      const dur = Math.max(0.01, range.end - range.start)
      const containerWidth = window.innerWidth - 240
      const target = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, containerWidth / dur))
      useProjectStore.getState().setZoom(target)
    },
  })

  // ===== Snapping =====
  commandBus.register({
    id: CMD.VIEW_SNAP_GRID,
    label: 'Snap to Grid',
    shortcut: 'Shift+G',
    checked: () => useProjectStore.getState().snapping.grid,
    run: () => useProjectStore.getState().toggleSnapping('grid'),
  })

  commandBus.register({
    id: CMD.VIEW_SNAP_CLIP_EDGES,
    label: 'Snap to Clip Edges',
    shortcut: 'Shift+E',
    checked: () => useProjectStore.getState().snapping.clipEdges,
    run: () => useProjectStore.getState().toggleSnapping('clipEdges'),
  })

  commandBus.register({
    id: CMD.VIEW_SNAP_PLAYHEAD,
    label: 'Snap to Playhead',
    shortcut: 'Shift+P',
    checked: () => useProjectStore.getState().snapping.playhead,
    run: () => useProjectStore.getState().toggleSnapping('playhead'),
  })

  // ===== Show / Hide =====
  commandBus.register({
    id: CMD.VIEW_SHOW_TIME_RULER,
    label: 'Time Ruler',
    checked: () => useProjectStore.getState().ui.showTimeRuler,
    run: () => useProjectStore.getState().toggleUi('showTimeRuler'),
  })

  commandBus.register({
    id: CMD.VIEW_SHOW_MINI_MAP,
    label: 'Mini-map',
    checked: () => useProjectStore.getState().ui.showMiniMap,
    run: () => useProjectStore.getState().toggleUi('showMiniMap'),
  })

  commandBus.register({
    id: CMD.VIEW_SHOW_HEADER_DETAILS,
    label: 'Track Header Details',
    checked: () => useProjectStore.getState().ui.showHeaderDetails,
    run: () => useProjectStore.getState().toggleUi('showHeaderDetails'),
  })

  commandBus.register({
    id: CMD.VIEW_SHOW_MEDIA_BROWSER,
    label: 'Media Browser',
    checked: () => useProjectStore.getState().ui.showMediaBrowser,
    run: () => useProjectStore.getState().toggleUi('showMediaBrowser'),
  })

  commandBus.register({
    id: CMD.VIEW_SHOW_LEVEL_METERS,
    label: 'Level Meters',
    checked: () => useProjectStore.getState().ui.showLevelMeters,
    run: () => useProjectStore.getState().toggleUi('showLevelMeters'),
  })

  // ===== Track Height =====
  commandBus.register({
    id: CMD.VIEW_TRACK_HEIGHT_S,
    label: 'Small',
    checked: () => useProjectStore.getState().ui.trackHeight === 'S',
    run: () => useProjectStore.getState().setTrackHeight('S'),
  })

  commandBus.register({
    id: CMD.VIEW_TRACK_HEIGHT_M,
    label: 'Medium',
    checked: () => useProjectStore.getState().ui.trackHeight === 'M',
    run: () => useProjectStore.getState().setTrackHeight('M'),
  })

  commandBus.register({
    id: CMD.VIEW_TRACK_HEIGHT_L,
    label: 'Large',
    checked: () => useProjectStore.getState().ui.trackHeight === 'L',
    run: () => useProjectStore.getState().setTrackHeight('L'),
  })
}

// ---------- Window (阶段 6) ----------
export function registerWindowCommands(): void {
  commandBus.register({
    id: CMD.WINDOW_NEW,
    label: 'New Project Window',
    run: () => void window.mondo.newWindow(),
  })
  commandBus.register({
    id: CMD.WINDOW_CLOSE,
    label: 'Close Window',
    run: () => void window.mondo.closeWindow(),
  })
  commandBus.register({
    id: CMD.WINDOW_FULLSCREEN,
    label: 'Toggle Full Screen',
    run: () => {
      // 通过 shortcut 也能 F11 触发：这里走 window 操作；Electron 默认 role 也行
      // 不依赖 role 是因为我们在 native menu 已用 F11 accelerator
      const el = document.documentElement
      if (!document.fullscreenElement) void el.requestFullscreen()
      else void document.exitFullscreen()
    },
  })
  commandBus.register({
    id: CMD.WINDOW_DEVTOOLS,
    label: 'Toggle DevTools',
    run: () => void window.mondo.toggleDevTools(),
  })
}

// ---------- Help (阶段 6) ----------
export function registerHelpCommands(): void {
  commandBus.register({
    id: CMD.HELP_DOCUMENTATION,
    label: 'Documentation',
    run: () => useProjectStore.getState().openHelp('documentation'),
  })
  commandBus.register({
    id: CMD.HELP_SHORTCUTS,
    label: 'Shortcuts',
    run: () => useProjectStore.getState().openHelp('shortcuts'),
  })
  commandBus.register({
    id: CMD.HELP_ABOUT,
    label: 'About Mondo',
    run: () => useProjectStore.getState().openHelp('about'),
  })
  commandBus.register({
    id: CMD.HELP_OPEN_LOGS,
    label: 'Open Logs Folder',
    run: () => void window.mondo.openLogsFolder(),
  })
}

// ---------- Instruments (阶段 1) ----------
import type { CommandCtx } from './bus'
import type { InstrumentRef } from '../audio/Clip'

export function registerInstrumentCommands(): void {
  commandBus.register({
    id: CMD.MULTITRACK_SET_INSTRUMENT,
    label: 'Set Instrument',
    run: (ctx: CommandCtx) => {
      const p = ctx.payload as { trackId?: string; instrument?: InstrumentRef } | undefined
      if (!p?.trackId) return
      useProjectStore.getState().setInstrument(p.trackId, p.instrument)
    },
  })
}

// ---------- Loops (阶段 3) ----------
import type { Loop } from '../audio/Loop'

export function registerLoopCommands(): void {
  commandBus.register({
    id: CMD.LOOPS_IMPORT_AUDIO,
    label: 'Import Audio Loop',
    run: async () => {
      const picked = await window.mondo.importLoopAudio()
      if (!picked) return
      const loop: Loop = {
        id: `user-${picked.name}`,
        source: picked.path,
        kind: 'audio',
        name: picked.name,
        category: 'user',
        trackName: picked.name.replace(/\.[^.]+$/, ''),
        bars: 4,
      }
      useProjectStore.getState().addUserLoop(loop)
    },
  })

  commandBus.register({
    id: CMD.LOOPS_IMPORT_MIDI,
    label: 'Import MIDI Loop',
    run: async () => {
      const picked = await window.mondo.importLoopMidi()
      if (!picked) return
      const loop: Loop = {
        id: `user-${picked.name}`,
        source: picked.path,
        kind: 'midi',
        name: picked.name,
        category: 'user',
        trackName: picked.name.replace(/\.[^.]+$/, ''),
        bars: 4,
      }
      useProjectStore.getState().addUserLoop(loop)
    },
  })

  commandBus.register({
    id: CMD.LOOPS_DROP_TO_ARRANGE,
    label: 'Drop Loop to Arrange',
    run: (ctx: CommandCtx) => {
      const p = ctx.payload as { loopId?: string; targetTrackId?: string | null; startSec?: number } | undefined
      if (!p?.loopId) return
      useProjectStore.getState().addLoopToArrange(p.loopId, p.targetTrackId ?? null, p.startSec ?? 0)
    },
  })
}

// ---------- View Switch + Reverb Bus (阶段 4) ----------
export function registerViewSwitchCommands(): void {
  commandBus.register({
    id: CMD.VIEW_SWITCH_ARRANGE,
    label: 'View · Arrange',
    run: () => useProjectStore.getState().setView('arrange'),
  })
  commandBus.register({
    id: CMD.VIEW_SWITCH_DETAIL,
    label: 'View · Detail',
    run: () => useProjectStore.getState().setView('detail'),
  })
  commandBus.register({
    id: CMD.VIEW_SWITCH_MIXER,
    label: 'View · Mixer',
    run: () => useProjectStore.getState().setView('mixer'),
  })
  commandBus.register({
    id: CMD.REVERB_BUS_TOGGLE,
    label: 'Toggle Reverb Bus',
    run: () => {
      const enabled = useProjectStore.getState().ui.reverbBusEnabled
      useProjectStore.getState().setReverbBusEnabled(!enabled)
    },
  })
}

// ---------- Transport (L8.1) ----------

export function registerTransportCommands(): void {
  commandBus.register({
    id: CMD.TRANSPORT_SET_TEMPO,
    label: 'Set Tempo',
    run: (ctx) => {
      const bpm = ctx.payload as number
      if (typeof bpm !== 'number') return
      useProjectStore.getState().setProjectTempo(bpm)
    },
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_TIME_SIG_4_4,
    label: '4/4',
    checked: () => useProjectStore.getState().project.timeSignature === '4/4',
    run: () => useProjectStore.getState().setProjectTimeSignature('4/4'),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_TIME_SIG_3_4,
    label: '3/4',
    checked: () => useProjectStore.getState().project.timeSignature === '3/4',
    run: () => useProjectStore.getState().setProjectTimeSignature('3/4'),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_TIME_SIG_6_8,
    label: '6/8',
    checked: () => useProjectStore.getState().project.timeSignature === '6/8',
    run: () => useProjectStore.getState().setProjectTimeSignature('6/8'),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_TIME_SIG_7_8,
    label: '7/8',
    checked: () => useProjectStore.getState().project.timeSignature === '7/8',
    run: () => useProjectStore.getState().setProjectTimeSignature('7/8'),
  })

  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_C_MAJ,
    label: 'C Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'C' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'C', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_G_MAJ,
    label: 'G Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'G' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'G', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_D_MAJ,
    label: 'D Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'D' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'D', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_A_MAJ,
    label: 'A Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'A' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'A', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_E_MAJ,
    label: 'E Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'E' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'E', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_B_MAJ,
    label: 'B Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'B' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'B', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_FSHARP_MAJ,
    label: 'F# Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'F#' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'F#', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_A_MIN,
    label: 'A Minor',
    checked: () =>
      useProjectStore.getState().project.key.root === 'A' &&
      useProjectStore.getState().project.key.mode === 'minor',
    run: () => useProjectStore.getState().setProjectKey({ root: 'A', mode: 'minor' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_E_MIN,
    label: 'E Minor',
    checked: () =>
      useProjectStore.getState().project.key.root === 'E' &&
      useProjectStore.getState().project.key.mode === 'minor',
    run: () => useProjectStore.getState().setProjectKey({ root: 'E', mode: 'minor' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_B_MIN,
    label: 'B Minor',
    checked: () =>
      useProjectStore.getState().project.key.root === 'B' &&
      useProjectStore.getState().project.key.mode === 'minor',
    run: () => useProjectStore.getState().setProjectKey({ root: 'B', mode: 'minor' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_D_MIN,
    label: 'D Minor',
    checked: () =>
      useProjectStore.getState().project.key.root === 'D' &&
      useProjectStore.getState().project.key.mode === 'minor',
    run: () => useProjectStore.getState().setProjectKey({ root: 'D', mode: 'minor' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_G_MIN,
    label: 'G Minor',
    checked: () =>
      useProjectStore.getState().project.key.root === 'G' &&
      useProjectStore.getState().project.key.mode === 'minor',
    run: () => useProjectStore.getState().setProjectKey({ root: 'G', mode: 'minor' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_TOGGLE_METRONOME,
    label: 'Toggle Metronome',
    shortcut: 'M',
    checked: () => useProjectStore.getState().project.metronomeEnabled === true,
    run: () => {
      useProjectStore.getState().toggleMetronome()
    },
  })
}

// ---------- Piano Roll (L8.2 / L8.3) ----------
export function registerPianoRollCommands(): void {
  commandBus.register({
    id: CMD.PIANOROLL_TOOL_SELECT,
    label: 'Piano Roll · Select',
    checked: () => useProjectStore.getState().pianoRollTool === 'select',
    run: () => useProjectStore.getState().setPianoRollTool('select'),
  })
  commandBus.register({
    id: CMD.PIANOROLL_TOOL_DRAW,
    label: 'Piano Roll · Draw',
    checked: () => useProjectStore.getState().pianoRollTool === 'draw',
    run: () => useProjectStore.getState().setPianoRollTool('draw'),
  })
  commandBus.register({
    id: CMD.PIANOROLL_TOOL_ERASE,
    label: 'Piano Roll · Erase',
    checked: () => useProjectStore.getState().pianoRollTool === 'erase',
    run: () => useProjectStore.getState().setPianoRollTool('erase'),
  })
  commandBus.register({
    id: CMD.PIANOROLL_SELECT_ALL,
    label: 'Select All Notes',
    shortcut: 'CmdOrCtrl+A',
    enabled: () => useProjectStore.getState().currentClipId !== null,
    run: () => {
      const cid = useProjectStore.getState().currentClipId
      if (cid) useProjectStore.getState().selectAllNotes(cid)
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_DELETE,
    label: 'Delete Notes',
    shortcut: 'Delete',
    enabled: () => {
      const s = useProjectStore.getState()
      return (s.pianoRollSelection?.noteIds.length ?? 0) > 0 && s.currentClipId !== null
    },
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds
      if (!ids || ids.length === 0 || !s.currentClipId) return
      s.removeMidiNotes(s.currentClipId, ids)
      s.setPianoRollSelection({ noteIds: [], pitchMin: 0, pitchMax: 0 })
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_SCALE_HIGHLIGHT,
    label: 'Scale Highlight',
    shortcut: 'Shift+H',
    checked: () => useProjectStore.getState().scaleHighlightEnabled,
    run: () => useProjectStore.getState().toggleScaleHighlight(),
  })
  commandBus.register({
    id: CMD.PIANOROLL_QUANTIZE_BAR,
    label: 'Quantize · Bar',
    enabled: () => useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds ?? []
      if (s.currentClipId) s.quantizeMidiNotes(s.currentClipId, ids, 'bar')
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_QUANTIZE_BEAT,
    label: 'Quantize · Beat',
    shortcut: 'Q',
    enabled: () => useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds ?? []
      if (s.currentClipId) s.quantizeMidiNotes(s.currentClipId, ids, 'beat')
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_QUANTIZE_HALF,
    label: 'Quantize · 1/2',
    enabled: () => useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds ?? []
      if (s.currentClipId) s.quantizeMidiNotes(s.currentClipId, ids, 'half')
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_QUANTIZE_SIXTEENTH,
    label: 'Quantize · 1/16',
    shortcut: 'Shift+Q',
    enabled: () => useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds ?? []
      if (s.currentClipId) s.quantizeMidiNotes(s.currentClipId, ids, 'sixteenth')
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_COPY,
    label: 'Copy Notes',
    shortcut: 'CmdOrCtrl+C',
    enabled: () => {
      const s = useProjectStore.getState()
      return s.currentClipId !== null && (s.pianoRollSelection?.noteIds.length ?? 0) > 0
    },
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds ?? []
      if (s.currentClipId && ids.length > 0) s.copyMidiNotes(s.currentClipId, ids)
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_PASTE,
    label: 'Paste Notes',
    shortcut: 'CmdOrCtrl+V',
    enabled: () =>
      useProjectStore.getState().pianoRollClipboard !== null &&
      useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      if (s.currentClipId && s.pianoRollClipboard) {
        s.pasteMidiNotes(s.currentClipId)
      }
    },
  })
}