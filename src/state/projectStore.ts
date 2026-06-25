import { create } from 'zustand'
import {
  AudioClip,
  AudioTrack,
  Project,
  AnyClip,
  MidiClip,
  MidiNote,
  TrackKind,
  isAudioClip,
  createProject,
  createTrack,
  createClip,
  createMidiClip,
  createMidiNote,
  quantizeNotes,
  type TimeSignature,
  type ProjectKey,
} from '../audio/Clip'
import { UNDO_COALESCE_MS, UNDO_MAX_ENTRIES } from './undo'
import { getAudioEngine } from '../audio/AudioEngine'
import type { PersistedProject, MediaBufferEntry } from '../project/schema'
import { toPersisted, fromPersisted } from '../project/schema'
import type { MediaBufferPayload } from '../api/mondoApi'
import { encodeWavFromBuffer } from '../audio/wavEncoder'
import { trackReactivityEnabled } from './reactivity'
import {
  sliceAudioBuffer,
  deleteRange,
  copyRange,
  pasteAtOffset,
  type ClipboardPayload,
} from '../audio/bufferOps'
import { genId } from '../audio/Clip'
import type { ClipGroup, EffectInstance } from '../audio/Clip'
import { TRACK_COLORS } from '../audio/Clip'
import { defaultParams, type EffectType } from '../audio/effects'
import { BUILT_IN_LOOPS, getBuiltinNotes, type Loop } from '../audio/Loop'

// ===== L6.5 View / Snapping / Favorites =====

export type TrackHeight = 'S' | 'M' | 'L'

export interface UiState {
  showTimeRuler: boolean
  showMiniMap: boolean
  showHeaderDetails: boolean
  showMediaBrowser: boolean
  showLevelMeters: boolean
  trackHeight: TrackHeight
  /** L7: 当前主视图 */
  view: 'arrange' | 'detail' | 'mixer'
  /** L7: Reverb Bus 总开关 */
  reverbBusEnabled: boolean
  /** L7: Reverb Bus 全局电平 */
  reverbBusLevel: number
}

export interface SnappingState {
  grid: boolean
  clipEdges: boolean
  playhead: boolean
}

export const DEFAULT_UI: UiState = {
  showTimeRuler: true,
  showMiniMap: true,
  showHeaderDetails: true,
  showMediaBrowser: true,
  showLevelMeters: true,
  trackHeight: 'M',
  view: 'arrange',
  reverbBusEnabled: true,
  reverbBusLevel: 0.5,
}

export const DEFAULT_SNAPPING: SnappingState = {
  grid: true,
  clipEdges: true,
  playhead: false,
}

export const TRACK_HEIGHT_PX: Record<TrackHeight, number> = {
  S: 40,
  M: 72,
  L: 120,
}

export const SNAP_THRESHOLD_PX = 6

interface ProjectState {
  project: Project
  currentClipId: string | null
  currentTime: number
  isPlaying: boolean
  isPaused: boolean
  pxPerSecond: number

  loopStart: number | null
  loopEnd: number | null

  // ===== L3 additions =====
  past: Project[]
  future: Project[]
  isDirty: boolean
  projectPath: string | null
  recentProjects: string[]
  _lastLabel: string | null
  _lastCommitAt: number

  // ===== L4 single-file editor =====
  selection: { clipId: string; startLocal: number; endLocal: number } | null
  editorTool: 'select' | 'razor' | 'zoom'
  viewport: { startLocal: number; endLocal: number } | null
  clipboard: ClipboardPayload | null

  // ===== L6 多选 =====
  selectedClipIds: string[]

  // ===== L6 Effect Rack =====
  effectRackOpen: boolean

  // ===== L6.5 View / Snapping / Favorites =====
  ui: UiState
  snapping: SnappingState
  favorites: string[]

  // ===== L6.6 Help dialogs =====
  helpOpen: 'documentation' | 'shortcuts' | 'about' | null

  // ===== L8 Piano Roll =====
  pianoRollViewport: { startLocal: number; endLocal: number } | null
  pianoRollSelection: { noteIds: string[]; pitchMin: number; pitchMax: number } | null
  pianoRollTool: 'select' | 'draw' | 'erase'
  scaleHighlightEnabled: boolean

  toggleUi: (key: keyof Omit<UiState, 'trackHeight' | 'view' | 'reverbBusEnabled' | 'reverbBusLevel'>) => void
  setView: (v: 'arrange' | 'detail' | 'mixer') => void
  setReverbBusEnabled: (enabled: boolean) => void
  setReverbBusLevel: (level: number) => void
  setTrackSend: (trackId: string, amount: number) => void
  setTrackHeight: (h: TrackHeight) => void
  toggleSnapping: (key: keyof SnappingState) => void
  addFavorite: (id: string) => void
  removeFavorite: (id: string) => void
  openHelp: (which: 'documentation' | 'shortcuts' | 'about') => void
  closeHelp: () => void

  // ===== L8 Transport / 节拍器 =====
  setProjectTempo: (bpm: number) => void
  setProjectTimeSignature: (ts: TimeSignature) => void
  setProjectKey: (k: ProjectKey) => void
  toggleMetronome: () => void

  // ===== L8 Piano Roll =====
  setPianoRollViewport: (start: number, end: number) => void
  setPianoRollTool: (t: 'select' | 'draw' | 'erase') => void
  setPianoRollSelection: (sel: { noteIds: string[]; pitchMin: number; pitchMax: number } | null) => void
  toggleScaleHighlight: () => void

  addMidiNote: (
    clipId: string,
    pitch: number,
    startSec: number,
    durationSec: number,
    velocity?: number,
  ) => string
  removeMidiNotes: (clipId: string, noteIds: string[]) => void
  moveMidiNotes: (
    clipId: string,
    noteIds: string[],
    deltaSec: number,
    deltaPitch: number,
  ) => void
  resizeMidiNotes: (
    clipId: string,
    noteIds: string[],
    newDuration: number,
    edge: 'left' | 'right',
  ) => void
  setMidiNoteVelocity: (clipId: string, noteIds: string[], velocity: number) => void
  selectAllNotes: (clipId: string) => void

  // ===== L8.3 多选 / 量化 / 复制粘贴 =====
  quantizeMidiNotes: (
    clipId: string,
    noteIds: string[],
    grid: 'bar' | 'beat' | 'half' | 'sixteenth',
  ) => void
  pianoRollClipboard: { notes: import('../audio/Clip').MidiNote[]; earliestStartSec: number } | null
  copyMidiNotes: (clipId: string, noteIds: string[]) => void
  pasteMidiNotes: (targetClipId: string) => void
  /** L7: 设置 MIDI Track 的音色（undefined = 清除） */
  setInstrument: (trackId: string, instrument: import('../audio/Clip').InstrumentRef | undefined) => void
  /** L7: 用户导入的 Loop 列表 */
  userLoops: import('../audio/Loop').Loop[]
  addUserLoop: (loop: import('../audio/Loop').Loop) => void
  /** L7: 把 Loop 拖入 Arrange；targetTrackId 为 null 时新建 Track */
  addLoopToArrange: (loopId: string, targetTrackId: string | null, startSec: number) => void

  // UI actions
  selectClip: (id: string | null) => void
  selectClips: (ids: string[], mode?: 'replace' | 'toggle' | 'add') => void
  setCurrentTime: (t: number) => void
  setPlaying: (playing: boolean) => void
  setPaused: (paused: boolean) => void
  setZoom: (px: number) => void
  setLoopStart: (t: number | null) => void
  setLoopEnd: (t: number | null) => void
  clearLoop: () => void

  // Project mutators
  addTrackWithClip: (
    fileName: string,
    filePath: string,
    duration: number,
  ) => AudioTrack
  removeTrack: (trackId: string) => void
  renameTrack: (trackId: string, name: string) => void
  toggleMute: (trackId: string) => void
  toggleSolo: (trackId: string) => void
  setTrackGain: (trackId: string, gain: number) => void
  setTrackPan: (trackId: string, pan: number) => void
  setTrackColor: (trackId: string, color: string) => void
  setTrackArmed: (trackId: string, armed: boolean) => void
  setTrackMute: (trackId: string, muted: boolean) => void
  setTrackSolo: (trackId: string, solo: boolean) => void
  bulkSetMuted: (muted: boolean) => void
  unsoloAll: () => void
  duplicateSelection: () => void
  setProjectName: (name: string) => void

  moveClip: (clipId: string, newStartTime: number, newTrackId?: string) => void
  renameClip: (clipId: string, name: string) => void
  setClipColor: (clipId: string, color: string) => void
  setClipGain: (clipId: string, gain: number) => void
  toggleClipLock: (clipId: string) => void
  groupSelectedClips: () => string | null
  ungroupSelectedClips: () => void
  snapClipToZeroCrossings: (clipId: string) => void
  splitSelectedAtPlayhead: () => void
  resizeClipLeft: (
    clipId: string,
    newOffset: number,
    newDuration: number,
    newStartTime: number,
  ) => void
  resizeClipRight: (clipId: string, newDuration: number) => void
  splitClipAt: (clipId: string, atTime: number) => void

  attachBufferToClip: (clipId: string, buffer: AudioBuffer) => void
  getClip: (clipId: string) => AnyClip | undefined
  getTrack: (trackId: string) => AudioTrack | undefined

  // Undo/redo
  commit: (label: string) => void
  undo: () => Project | null
  redo: () => Project | null
  canUndo: () => boolean
  canRedo: () => boolean
  markClean: () => void
  setProjectPath: (path: string | null) => void
  pushRecent: (path: string) => void
  loadRecentFromStorage: () => void

  // Persistence
  saveProject: (dirPath?: string) => Promise<{ ok: boolean; dirPath: string | null }>
  loadProject: (dirPath: string) => Promise<void>
  newProject: () => void

  // ===== L4 single-file editor actions =====
  setSelection: (clipId: string, startLocal: number, endLocal: number) => void
  clearSelection: () => void
  setEditorTool: (tool: 'select' | 'razor' | 'zoom') => void
  setViewport: (startLocal: number, endLocal: number) => void
  splitAtPlayhead: () => void
  splitSelection: () => void
  deleteSelection: () => void
  trimSelection: () => void
  copySelection: () => void
  pasteAtPlayhead: () => void
  zoomSelection: () => void
  zoomToFit: () => void

  // ===== L5 additions =====
  // MIDI
  addMidiTrack: (name?: string) => AudioTrack
  addMidiClip: (trackId: string, notes?: MidiNote[], duration?: number) => MidiClip
  setMidiClipNotes: (clipId: string, notes: MidiNote[]) => void
  setMidiClipDuration: (clipId: string, duration: number) => void
  // Import (SMF / MusicXML)
  importMidiClip: (trackId: string, name: string, notes: MidiNote[], duration: number) => MidiClip
  // Recording
  isRecording: boolean
  setRecording: (b: boolean) => void
  // Bounce
  isBouncing: boolean
  bounceProgress: number
  bounceProjectToWav: (opts: { startSec: number; endSec: number; sampleRate?: number; channels?: number }) => Promise<ArrayBuffer>
  // ===== L6 Effect Rack toggle =====
  toggleEffectRack: () => void

  // ===== L6 Effects =====
  addEffect: (trackId: string, type: EffectType) => string | null
  removeEffect: (trackId: string, effectId: string) => void
  setEffectEnabled: (trackId: string, effectId: string, enabled: boolean) => void
  setEffectParam: (trackId: string, effectId: string, key: string, value: number) => void
  bypassAllEffects: (trackId: string) => void
  removeAllEffects: (trackId: string) => void
}

const updateTrack = (
  tracks: AudioTrack[],
  trackId: string,
  patch: Partial<AudioTrack>,
): AudioTrack[] => tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t))

/** 在 ch 数组 samplePos 附近 5ms 内搜最近过零点；找不到返回 samplePos */
function nearestZeroCrossing(ch: Float32Array, samplePos: number): number {
  const range = Math.floor(0.005 * 44100) // 5ms @ 44.1k
  for (let d = 0; d <= range; d++) {
    for (const sign of [-1, 1]) {
      const p = samplePos + sign * d
      if (p < 1 || p >= ch.length) continue
      const a = ch[p - 1]!
      const b = ch[p]!
      if ((a <= 0 && b >= 0) || (a >= 0 && b <= 0)) return p
    }
  }
  return samplePos
}

const RECENT_KEY = 'mondo.recentProjects'
const RECENT_MAX = 8

export const useProjectStore = create<ProjectState>((set, get) => {
  const commit = (label: string) => {
    const now = Date.now()
    const state = get()
    const coalesce =
      state._lastLabel === label && now - state._lastCommitAt < UNDO_COALESCE_MS
    set({
      past: coalesce
        ? state.past
        : [...state.past.slice(-UNDO_MAX_ENTRIES + 1), structuredClone(state.project)],
      future: [],
      isDirty: true,
      _lastLabel: label,
      _lastCommitAt: now,
    })
  }

  // Helper to push commit + project update + (when playing) live engine update.
  const updateProject = (label: string, mutator: (project: Project) => Project) => {
    set((s) => ({ project: mutator(s.project) }))
    commit(label)
    if (trackReactivityEnabled()) {
      const tracks = get().project.tracks
      getAudioEngine().applyLiveTrackChanges(tracks)
    }
  }

  // L6: effect 列表结构变更（增删 / enabled 切换）走这个，
  // 不仅更新参数，还重建 effect chain
  const updateEffects = (label: string, mutator: (project: Project) => Project) => {
    set((s) => ({ project: mutator(s.project) }))
    commit(label)
    if (trackReactivityEnabled()) {
      const tracks = get().project.tracks
      getAudioEngine().rebuildAllEffects(tracks)
    }
  }

  return {
    project: createProject(),
    currentClipId: null,
    currentTime: 0,
    isPlaying: false,
    isPaused: false,
    pxPerSecond: 100,

    loopStart: null,
    loopEnd: null,

    past: [],
    future: [],
    isDirty: false,
    projectPath: null,
    recentProjects: [],
    _lastLabel: null,
    _lastCommitAt: 0,

    selection: null,
    editorTool: 'select',
    viewport: null,
    clipboard: null,

    selectedClipIds: [],
    effectRackOpen: false,

    ui: { ...DEFAULT_UI },
    snapping: { ...DEFAULT_SNAPPING },
    favorites: [],

    pianoRollViewport: null,
    pianoRollSelection: null,
    pianoRollTool: 'select',
    scaleHighlightEnabled: false,
    pianoRollClipboard: null,
    helpOpen: null,
    userLoops: [],

    selectClip: (id) => set({ currentClipId: id, selectedClipIds: id ? [id] : [] }),
    selectClips: (ids, mode = 'replace') =>
      set((s) => {
        if (mode === 'replace') return { selectedClipIds: ids, currentClipId: ids[0] ?? null }
        if (mode === 'add') {
          const merged = Array.from(new Set([...s.selectedClipIds, ...ids]))
          return { selectedClipIds: merged, currentClipId: merged[0] ?? s.currentClipId }
        }
        // toggle
        const cur = new Set(s.selectedClipIds)
        for (const id of ids) {
          if (cur.has(id)) cur.delete(id)
          else cur.add(id)
        }
        const arr = Array.from(cur)
        return { selectedClipIds: arr, currentClipId: arr[0] ?? null }
      }),
    setCurrentTime: (t) => set({ currentTime: Math.max(0, t) }),
    setPlaying: (playing) => set({ isPlaying: playing }),
    setPaused: (paused) => set({ isPaused: paused }),
    setZoom: (px) => set({ pxPerSecond: Math.max(20, Math.min(800, px)) }),
    setLoopStart: (t) => set({ loopStart: t }),
    setLoopEnd: (t) => set({ loopEnd: t }),
    clearLoop: () => set({ loopStart: null, loopEnd: null }),

    addTrackWithClip: (fileName, filePath, duration) => {
      const state = get()
      const trackIndex = state.project.tracks.length
      const track = createTrack(trackIndex, 'audio', fileName.replace(/\.[^.]+$/, ''))
      const clip = createClip(track.id, fileName, filePath, duration, 0)
      set({
        project: {
          ...state.project,
          tracks: [...state.project.tracks, track],
          clips: [...state.project.clips, clip],
        },
      })
      commit('addTrackWithClip')
      return track
    },

    removeTrack: (trackId) => {
      set((s) => ({
        project: {
          ...s.project,
          tracks: s.project.tracks.filter((t) => t.id !== trackId),
          clips: s.project.clips.filter((c) => c.trackId !== trackId),
        },
      }))
      commit('removeTrack')
    },

    renameTrack: (trackId, name) => {
      updateProject('renameTrack', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { name }),
      }))
    },

    toggleMute: (trackId) => {
      const state = get()
      const track = state.project.tracks.find((t) => t.id === trackId)
      if (!track) return
      updateProject('toggleMute', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { muted: !track.muted }),
      }))
    },

    toggleSolo: (trackId) => {
      const state = get()
      const track = state.project.tracks.find((t) => t.id === trackId)
      if (!track) return
      // L6 互斥单选：任意 track solo → 其他全部 unsolo
      const wasSolo = track.solo
      updateProject('toggleSolo', (p) => ({
        ...p,
        tracks: p.tracks.map((t) => {
          if (t.id === trackId) return { ...t, solo: !wasSolo }
          // 关闭旧的 solo
          return wasSolo ? t : { ...t, solo: false }
        }),
      }))
    },

    setTrackGain: (trackId, gain) => {
      // Coalesced: many onChange ticks during a slider drag collapse to one entry
      updateProject('setTrackGain', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { gain }),
      }))
    },

    setTrackPan: (trackId, pan) => {
      updateProject('setTrackPan', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { pan }),
      }))
    },

    setTrackColor: (trackId, color) => {
      updateProject('setTrackColor', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { color }),
      }))
    },

    setTrackArmed: (trackId, armed) => {
      updateProject('setTrackArmed', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { armed }),
      }))
    },

    setTrackMute: (trackId, muted) => {
      updateProject('setTrackMute', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { muted }),
      }))
    },

    setTrackSolo: (trackId, solo) => {
      updateProject('setTrackSolo', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { solo }),
      }))
    },

    bulkSetMuted: (muted) => {
      updateProject('bulkSetMuted', (p) => ({
        ...p,
        tracks: p.tracks.map((t) => ({ ...t, muted })),
      }))
    },

    unsoloAll: () => {
      updateProject('unsoloAll', (p) => ({
        ...p,
        tracks: p.tracks.map((t) => ({ ...t, solo: false })),
      }))
    },

    duplicateSelection: () => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!clip) return
      const newStartTime = clip.startTime + clip.duration + 0.1
      if (clip.kind === 'audio') {
        if (!clip.buffer) return
        const engine = getAudioEngine()
        const newId = genId('clip')
        engine.setBuffer(newId, clip.buffer, clip.name)
        const newClip: AudioClip = {
          ...createClip(clip.trackId, clip.name, newId, clip.buffer.duration, newStartTime),
          id: newId,
          buffer: clip.buffer,
        }
        set((s) => ({
          project: { ...s.project, clips: [...s.project.clips, newClip] },
        }))
      } else {
        // midi
        const notesDeep = clip.notes.map((n) => ({ ...n, id: genId('note') }))
        const newClip: MidiClip = {
          ...createMidiClip(clip.trackId, notesDeep, clip.duration, newStartTime, clip.name),
        }
        set((s) => ({
          project: { ...s.project, clips: [...s.project.clips, newClip] },
        }))
      }
      commit('duplicateSelection')
    },

    setProjectName: (name) => {
      updateProject('setProjectName', (p) => ({ ...p, name }))
    },

    // ===== L8 Transport =====
    setProjectTempo: (bpm) => {
      if (!Number.isFinite(bpm)) return
      const clamped = Math.max(20, Math.min(300, Math.round(bpm)))
      updateProject('setProjectTempo', (p) => ({ ...p, tempo: clamped }))
      // 同步 metronome bus gain（如有需要），但节拍器 v1 在下次 play 时生效
    },
    setProjectTimeSignature: (ts) => {
      if (!['4/4', '3/4', '6/8', '7/8'].includes(ts)) return
      updateProject('setProjectTimeSignature', (p) => ({ ...p, timeSignature: ts }))
    },
    setProjectKey: (k) => {
      if (!k || !k.root || !k.mode) return
      updateProject('setProjectKey', (p) => ({ ...p, key: { root: k.root, mode: k.mode } }))
    },
    toggleMetronome: () => {
      const next = !get().project.metronomeEnabled
      updateProject('toggleMetronome', (p) => ({ ...p, metronomeEnabled: next }))
      getAudioEngine().setMetronomeEnabled(next)
    },

    // ===== L8 Piano Roll =====
    setPianoRollViewport: (start, end) => {
      const a = Math.max(0, Math.min(start, end))
      const b = Math.max(start, end)
      set({ pianoRollViewport: { startLocal: a, endLocal: b } })
    },
    setPianoRollTool: (t) => set({ pianoRollTool: t }),
    setPianoRollSelection: (sel) => set({ pianoRollSelection: sel }),
    toggleScaleHighlight: () =>
      set((s) => ({ scaleHighlightEnabled: !s.scaleHighlightEnabled })),

    addMidiNote: (clipId, pitch, startSec, durationSec, velocity = 96) => {
      const np = Math.max(0, Math.min(127, Math.round(pitch)))
      const ns = Math.max(0, startSec)
      const nd = Math.max(0.02, durationSec)
      const nv = Math.max(1, Math.min(127, Math.round(velocity)))
      const newNote = createMidiNote(np, ns, nd, nv)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi'
              ? { ...c, notes: [...c.notes, newNote], duration: Math.max(c.duration, ns + nd) }
              : c,
          ),
        },
      }))
      commit('addMidiNote')
      // 不在 playing 时也调 updateMidiClip 是 no-op；播放中会重建调度
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (clip && clip.kind === 'midi') {
        getAudioEngine().updateMidiClip(clip.trackId, clipId, clip.notes, clip.duration)
      }
      return newNote.id
    },

    removeMidiNotes: (clipId, noteIds) => {
      if (noteIds.length === 0) return
      const idSet = new Set(noteIds)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi'
              ? { ...c, notes: c.notes.filter((n) => !idSet.has(n.id)) }
              : c,
          ),
        },
        pianoRollSelection:
          s.pianoRollSelection &&
          s.pianoRollSelection.noteIds.some((id) => idSet.has(id))
            ? {
                noteIds: s.pianoRollSelection.noteIds.filter((id) => !idSet.has(id)),
                pitchMin: 0,
                pitchMax: 0,
              }
            : s.pianoRollSelection,
      }))
      commit('removeMidiNotes')
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (clip && clip.kind === 'midi') {
        getAudioEngine().updateMidiClip(clip.trackId, clipId, clip.notes, clip.duration)
      }
    },

    moveMidiNotes: (clipId, noteIds, deltaSec, deltaPitch) => {
      if (noteIds.length === 0) return
      const idSet = new Set(noteIds)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) => {
            if (c.id !== clipId || c.kind !== 'midi') return c
            const updated = c.notes.map((n) =>
              idSet.has(n.id)
                ? {
                    ...n,
                    startSec: Math.max(0, n.startSec + deltaSec),
                    pitch: Math.max(0, Math.min(127, n.pitch + deltaPitch)),
                  }
                : n,
            )
            const maxEnd = updated.reduce(
              (m, n) => Math.max(m, n.startSec + n.durationSec),
              c.duration,
            )
            return { ...c, notes: updated, duration: Math.max(c.duration, maxEnd) }
          }),
        },
      }))
      commit('moveMidiNotes')
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (clip && clip.kind === 'midi') {
        getAudioEngine().updateMidiClip(clip.trackId, clipId, clip.notes, clip.duration)
      }
    },

    resizeMidiNotes: (clipId, noteIds, newDuration, edge) => {
      if (noteIds.length === 0) return
      const nd = Math.max(0.02, newDuration)
      const idSet = new Set(noteIds)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) => {
            if (c.id !== clipId || c.kind !== 'midi') return c
            const updated = c.notes.map((n) => {
              if (!idSet.has(n.id)) return n
              if (edge === 'right') {
                return { ...n, durationSec: nd }
              } else {
                // left edge: keep right edge fixed, adjust start + duration
                const rightEdge = n.startSec + n.durationSec
                const newStart = Math.max(0, rightEdge - nd)
                return { ...n, startSec: newStart, durationSec: rightEdge - newStart }
              }
            })
            const maxEnd = updated.reduce(
              (m, n) => Math.max(m, n.startSec + n.durationSec),
              c.duration,
            )
            return { ...c, notes: updated, duration: Math.max(c.duration, maxEnd) }
          }),
        },
      }))
      commit('resizeMidiNotes')
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (clip && clip.kind === 'midi') {
        getAudioEngine().updateMidiClip(clip.trackId, clipId, clip.notes, clip.duration)
      }
    },

    setMidiNoteVelocity: (clipId, noteIds, velocity) => {
      if (noteIds.length === 0) return
      const nv = Math.max(1, Math.min(127, Math.round(velocity)))
      const idSet = new Set(noteIds)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi'
              ? {
                  ...c,
                  notes: c.notes.map((n) => (idSet.has(n.id) ? { ...n, velocity: nv } : n)),
                }
              : c,
          ),
        },
      }))
      commit('setMidiNoteVelocity')
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (clip && clip.kind === 'midi') {
        getAudioEngine().updateMidiClip(clip.trackId, clipId, clip.notes, clip.duration)
      }
    },

    selectAllNotes: (clipId) => {
      const clip = get().project.clips.find((c) => c.id === clipId)
      if (!clip || clip.kind !== 'midi' || clip.notes.length === 0) {
        set({ pianoRollSelection: { noteIds: [], pitchMin: 0, pitchMax: 0 } })
        return
      }
      let pMin = 127
      let pMax = 0
      for (const n of clip.notes) {
        if (n.pitch < pMin) pMin = n.pitch
        if (n.pitch > pMax) pMax = n.pitch
      }
      set({
        pianoRollSelection: {
          noteIds: clip.notes.map((n) => n.id),
          pitchMin: pMin,
          pitchMax: pMax,
        },
      })
    },

    // ===== L8.3 =====
    quantizeMidiNotes: (clipId, noteIds, grid) => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (!clip || clip.kind !== 'midi' || clip.notes.length === 0) return
      const secPerBeat = 60 / state.project.tempo
      const idSet = noteIds.length > 0 ? new Set(noteIds) : null
      const updated = quantizeNotes(
        clip.notes,
        grid,
        secPerBeat,
        state.project.timeSignature,
      ).map((n) => {
        if (idSet && !idSet.has(n.id)) return n
        return n
      })
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi' ? { ...c, notes: updated } : c,
          ),
        },
      }))
      commit('quantizeMidiNotes')
      getAudioEngine().updateMidiClip(clip.trackId, clipId, updated, clip.duration)
    },

    copyMidiNotes: (clipId, noteIds) => {
      const clip = get().project.clips.find((c) => c.id === clipId)
      if (!clip || clip.kind !== 'midi') return
      const idSet = new Set(noteIds)
      const copied = clip.notes.filter((n) => idSet.has(n.id)).map((n) => ({ ...n }))
      if (copied.length === 0) return
      let earliest = Infinity
      for (const n of copied) {
        if (n.startSec < earliest) earliest = n.startSec
      }
      set({ pianoRollClipboard: { notes: copied, earliestStartSec: earliest } })
    },

    pasteMidiNotes: (targetClipId) => {
      const state = get()
      const cb = state.pianoRollClipboard
      if (!cb || cb.notes.length === 0) return
      const target = state.project.clips.find((c) => c.id === targetClipId)
      if (!target || target.kind !== 'midi') return
      const secPerBeat = 60 / state.project.tempo
      const offset = secPerBeat // +1 beat 偏移
      const newNotes: MidiNote[] = cb.notes.map((n) => {
        const newStart = n.startSec - cb.earliestStartSec + offset
        return createMidiNote(
          n.pitch,
          newStart,
          n.durationSec,
          n.velocity,
        )
      })
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) => {
            if (c.id !== targetClipId || c.kind !== 'midi') return c
            const merged = [...c.notes, ...newNotes]
            const maxEnd = merged.reduce(
              (m, n) => Math.max(m, n.startSec + n.durationSec),
              c.duration,
            )
            return { ...c, notes: merged, duration: Math.max(c.duration, maxEnd) }
          }),
        },
        pianoRollSelection: {
          noteIds: newNotes.map((n) => n.id),
          pitchMin: Math.min(...newNotes.map((n) => n.pitch)),
          pitchMax: Math.max(...newNotes.map((n) => n.pitch)),
        },
      }))
      commit('pasteMidiNotes')
    },

    moveClip: (clipId, newStartTime, newTrackId) => {
      // 若该 clip 属于某 group，整组一起平移（保留组内相对位置）
      const state = get()
      const group = (state.project.groups ?? []).find((g) => g.clipIds.includes(clipId))
      const targetTrackId = newTrackId
      if (!group) {
        updateProject('moveClip', (p) => ({
          ...p,
          clips: p.clips.map((c) =>
            c.id === clipId
              ? { ...c, startTime: Math.max(0, newStartTime), trackId: targetTrackId ?? c.trackId }
              : c,
          ),
        }))
        return
      }
      const main = state.project.clips.find((c) => c.id === clipId)
      if (!main) return
      const delta = newStartTime - main.startTime
      updateProject('moveGroup', (p) => ({
        ...p,
        clips: p.clips.map((c) =>
          group.clipIds.includes(c.id)
            ? { ...c, startTime: Math.max(0, c.startTime + delta), trackId: targetTrackId ?? c.trackId }
            : c,
        ),
      }))
    },

    renameClip: (clipId, name) => {
      updateProject('renameClip', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === clipId ? { ...c, name } : c)),
      }))
    },

    setClipColor: (clipId, color) => {
      updateProject('setClipColor', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === clipId ? { ...c, color } : c)),
      }))
    },

    setClipGain: (clipId, gain) => {
      updateProject('setClipGain', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === clipId ? { ...c, gain: Math.max(0, gain) } : c)),
      }))
    },

    toggleClipLock: (clipId) => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (!clip) return
      updateProject('toggleClipLock', (p) => ({
        ...p,
        clips: p.clips.map((c) => (c.id === clipId ? { ...c, locked: !clip.locked } : c)),
      }))
    },

    groupSelectedClips: () => {
      const state = get()
      const ids = state.selectedClipIds.length > 0 ? state.selectedClipIds : state.currentClipId ? [state.currentClipId] : []
      if (ids.length < 2) return null
      const group: ClipGroup = {
        id: genId('group'),
        name: `Group ${(state.project.groups?.length ?? 0) + 1}`,
        clipIds: [...ids],
      }
      updateProject('groupSelectedClips', (p) => ({
        ...p,
        groups: [...(p.groups ?? []), group],
      }))
      return group.id
    },

    ungroupSelectedClips: () => {
      const state = get()
      const sel = new Set(state.selectedClipIds.length > 0 ? state.selectedClipIds : state.currentClipId ? [state.currentClipId] : [])
      if (sel.size === 0) return
      updateProject('ungroupSelectedClips', (p) => ({
        ...p,
        groups: (p.groups ?? []).filter((g) => !g.clipIds.some((id) => sel.has(id))),
      }))
    },

    snapClipToZeroCrossings: (clipId) => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === clipId)
      if (!clip || !isAudioClip(clip) || !clip.buffer) return
      const buf = clip.buffer
      const sr = buf.sampleRate
      const ch = buf.getChannelData(0)
      // 在 offset 附近搜最近过零点
      const leftSample = nearestZeroCrossing(ch, Math.floor(clip.offset * sr))
      const rightSample = nearestZeroCrossing(ch, Math.floor((clip.offset + clip.duration) * sr))
      const newOffset = leftSample / sr
      const newDuration = Math.max(0.001, (rightSample - leftSample) / sr)
      const deltaStart = newOffset - clip.offset
      const newStartTime = Math.max(0, clip.startTime + deltaStart)
      updateProject('snapClipToZeroCrossings', (p) => ({
        ...p,
        clips: p.clips.map((c) =>
          c.id === clipId
            ? { ...c, offset: newOffset, duration: newDuration, startTime: newStartTime }
            : c,
        ),
      }))
    },

    splitSelectedAtPlayhead: () => {
      const state = get()
      const ids = state.selectedClipIds.length > 0 ? state.selectedClipIds : state.currentClipId ? [state.currentClipId] : []
      const t = state.currentTime
      for (const id of ids) {
        get().splitClipAt(id, t)
      }
    },

    resizeClipLeft: (clipId, newOffset, newDuration, newStartTime) => {
      updateProject('resizeClipLeft', (p) => ({
        ...p,
        clips: p.clips.map((c) =>
          c.id === clipId
            ? {
                ...c,
                offset: Math.max(0, newOffset),
                duration: Math.max(0.05, newDuration),
                startTime: Math.max(0, newStartTime),
              }
            : c,
        ),
      }))
    },

    resizeClipRight: (clipId, newDuration) => {
      updateProject('resizeClipRight', (p) => ({
        ...p,
        clips: p.clips.map((c) =>
          c.id === clipId ? { ...c, duration: Math.max(0.05, newDuration) } : c,
        ),
      }))
    },

    splitClipAt: (clipId, atTime) => {
      set((s) => {
        const clip = s.project.clips.find((c) => c.id === clipId)
        if (!clip || !isAudioClip(clip)) return s
        const clipEnd = clip.startTime + clip.duration
        if (atTime <= clip.startTime + 0.01 || atTime >= clipEnd - 0.01) return s
        const leftDuration = atTime - clip.startTime
        const newClip: AudioClip = {
          ...clip,
          id: `${clip.id}_b_${Date.now().toString(36)}`,
          startTime: atTime,
          duration: clipEnd - atTime,
          offset: clip.offset + leftDuration,
        }
        const updatedClip: AudioClip = { ...clip, duration: leftDuration }
        return {
          project: {
            ...s.project,
            clips: s.project.clips.flatMap((c) =>
              c.id === clipId ? [updatedClip, newClip] : [c],
            ),
          },
        }
      })
      commit('splitClipAt')
    },

    attachBufferToClip: (clipId, buffer) => {
      const state = get()
      const clips = state.project.clips.map((c) =>
        c.id === clipId ? { ...c, buffer, duration: buffer.duration } : c,
      )
      set({ project: { ...state.project, clips } })
    },

    getClip: (clipId) => get().project.clips.find((c) => c.id === clipId),
    getTrack: (trackId) => get().project.tracks.find((t) => t.id === trackId),

    // ===== Undo/redo =====
    commit,
    undo: () => {
      const state = get()
      if (state.past.length === 0) return null
      const previous = state.past[state.past.length - 1]!
      set({
        past: state.past.slice(0, -1),
        future: [...state.future, structuredClone(state.project)],
        project: previous,
        isDirty: true,
        _lastLabel: null,
      })
      return previous
    },
    redo: () => {
      const state = get()
      if (state.future.length === 0) return null
      const next = state.future[state.future.length - 1]!
      set({
        future: state.future.slice(0, -1),
        past: [...state.past, structuredClone(state.project)],
        project: next,
        isDirty: true,
        _lastLabel: null,
      })
      return next
    },
    canUndo: () => get().past.length > 0,
    canRedo: () => get().future.length > 0,
    markClean: () => set({ isDirty: false }),
    setProjectPath: (path) => set({ projectPath: path }),

    pushRecent: (path) => {
      const filtered = get().recentProjects.filter((p) => p !== path)
      const next = [path, ...filtered].slice(0, RECENT_MAX)
      set({ recentProjects: next })
      try {
        localStorage.setItem(RECENT_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
    },

    loadRecentFromStorage: () => {
      try {
        const raw = localStorage.getItem(RECENT_KEY)
        if (raw) {
          const arr = JSON.parse(raw)
          if (Array.isArray(arr)) {
            set({ recentProjects: arr.filter((s) => typeof s === 'string') })
          }
        }
      } catch {
        // ignore
      }
    },

    // ===== Persistence =====

    saveProject: async (dirPath?: string) => {
      const state = get()
      let target = dirPath ?? state.projectPath
      if (!target) {
        target = await window.mondo.pickProjectDirectory('save')
        if (!target) return { ok: false, dirPath: null }
      }
      // Collect media payloads from engine buffers
      const engine = getAudioEngine()
      const mediaMap: Record<string, MediaBufferEntry> = {}
      const seen = new Set<string>()
      // Clips in this project — collect unique filePath keys
      for (const clip of state.project.clips) {
        if (!isAudioClip(clip)) continue
        if (seen.has(clip.filePath)) continue
        const buf = engine.getBuffer(clip.filePath)
        if (!buf) continue
        seen.add(clip.filePath)
        // Re-encode the buffer to a wav ArrayBuffer
        const wav = encodeWavFromBuffer(buf)
        mediaMap[clip.filePath] = {
          mediaId: clip.filePath,
          name: clip.name,
          buffer: wav,
        }
      }
      const persisted: PersistedProject = toPersisted(state.project, mediaMap, {
        ui: { trackHeight: state.ui.trackHeight },
        snapping: { ...state.snapping },
        favorites: [...state.favorites],
      })
      const mediaBuffers: MediaBufferPayload[] = Object.values(mediaMap).map((m) => ({
        mediaId: m.mediaId,
        name: m.name,
        buffer: m.buffer,
      }))
      const result = await window.mondo.saveProject(target, JSON.stringify(persisted), mediaBuffers)
      if (result.ok) {
        set({
          isDirty: false,
          projectPath: result.dirPath,
        })
        get().pushRecent(result.dirPath)
      }
      return { ok: result.ok, dirPath: result.dirPath }
    },

    loadProject: async (dirPath: string) => {
      const result = await window.mondo.loadProject(dirPath)
      const engine = getAudioEngine()
      // Decode each media file's buffer
      const mediaBuffers: Record<string, AudioBuffer> = {}
      for (const m of result.mediaFiles) {
        const buf = await engine.loadWav(m.buffer, m.mediaId, m.name)
        mediaBuffers[m.mediaId] = buf
      }
      const loaded = fromPersisted(result.projectJson as PersistedProject, mediaBuffers)
      set({
        project: loaded.project,
        ui: {
          ...DEFAULT_UI,
          trackHeight: loaded.ui.trackHeight,
          view: loaded.ui.view ?? 'arrange',
          reverbBusEnabled: loaded.ui.reverbBusEnabled ?? true,
          reverbBusLevel: loaded.ui.reverbBusLevel ?? 0.5,
        },
        snapping: { ...DEFAULT_SNAPPING, ...loaded.snapping },
        favorites: loaded.favorites,
        helpOpen: null,
        userLoops: [],
        isDirty: false,
        projectPath: dirPath,
        past: [],
        future: [],
        _lastLabel: null,
        selection: null,
        viewport: null,
        clipboard: null,
        selectedClipIds: [],
      })
      // L7: 还原后同步 Reverb Bus 状态到 engine
      getAudioEngine().setReverbBusEnabled(loaded.ui.reverbBusEnabled ?? true)
      getAudioEngine().setReverbBusLevel(loaded.ui.reverbBusLevel ?? 0.5)
      // L8: 还原 Metronome 开关
      getAudioEngine().setMetronomeEnabled(loaded.project.metronomeEnabled === true)
      for (const t of loaded.project.tracks) {
        if (t.sends?.reverb !== undefined) {
          getAudioEngine().setTrackSend(t.id, t.sends.reverb)
        }
      }
      get().pushRecent(dirPath)
    },

    newProject: () => {
      set({
        project: createProject(),
        isDirty: false,
        projectPath: null,
        past: [],
        future: [],
        _lastLabel: null,
        currentTime: 0,
        loopStart: null,
        loopEnd: null,
        currentClipId: null,
        selection: null,
        viewport: null,
        clipboard: null,
        selectedClipIds: [],
        effectRackOpen: false,
        ui: { ...DEFAULT_UI },
        snapping: { ...DEFAULT_SNAPPING },
        favorites: [],
        helpOpen: null,
        userLoops: [],
      })
      getAudioEngine().stop()
    },

    // ===== L4 single-file editor actions =====

    setSelection: (clipId, startLocal, endLocal) => {
      const s = Math.max(0, Math.min(startLocal, endLocal))
      const e = Math.max(s, Math.max(startLocal, endLocal))
      set({ selection: { clipId, startLocal: s, endLocal: e } })
    },
    clearSelection: () => set({ selection: null }),
    setEditorTool: (tool) => set({ editorTool: tool }),
    setViewport: (startLocal, endLocal) => {
      const s = Math.max(0, startLocal)
      const e = Math.max(s + 0.001, endLocal)
      set({ viewport: { startLocal: s, endLocal: e } })
    },

    splitAtPlayhead: () => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!clip) return
      const local = state.currentTime - clip.startTime
      if (local <= 0.01 || local >= clip.duration - 0.01) return
      // 复用 store 已有的 splitClipAt，它对当前 clip 拆一次并 commit
      get().splitClipAt(clip.id, state.currentTime)
    },

    splitSelection: () => {
      const state = get()
      const sel = state.selection
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!sel || !clip) return
      const startLocal = sel.startLocal
      const endLocal = sel.endLocal
      if (endLocal > startLocal + 0.01) {
        // 先在 endLocal 切一刀（注意要先切 end，再切 start，否则 id 会变）
        const atEnd = clip.startTime + endLocal
        const atStart = clip.startTime + startLocal
        get().splitClipAt(clip.id, atEnd)
        get().splitClipAt(clip.id, atStart)
      } else {
        get().splitClipAt(clip.id, clip.startTime + startLocal)
      }
    },

    deleteSelection: () => {
      const state = get()
      const sel = state.selection
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!sel || !clip || !isAudioClip(clip) || !clip.buffer) return
      const startLocal = sel.startLocal
      const endLocal = sel.endLocal
      const fullCover = startLocal <= 0.001 && endLocal >= clip.duration - 0.001
      if (fullCover) {
        // 选区覆盖整段：直接删 clip
        set((s) => ({
          project: { ...s.project, clips: s.project.clips.filter((c) => c.id !== clip.id) },
        }))
        commit('deleteClip')
        set({ selection: null })
        return
      }
      const newBuffer = deleteRange(clip.buffer, startLocal, endLocal)
      const removed = endLocal - startLocal
      // 拆成两段：前段保留 offset、duration = startLocal；后段 offset += removed、duration -= removed
      const left = startLocal
      const right = clip.duration - endLocal
      set((s) => {
        const newClips = s.project.clips.filter((c) => c.id !== clip.id)
        const updated: AudioClip[] = []
        if (left > 0.001) {
          updated.push({
            ...clip,
            duration: left,
          })
        }
        if (right > 0.001) {
          updated.push({
            ...clip,
            id: `${clip.id}_r_${Date.now().toString(36)}`,
            startTime: clip.startTime + endLocal,
            offset: clip.offset + removed,
            duration: right,
            buffer: newBuffer, // 暂存，build 时再分
          })
        }
        // 上面只是占位，真实逻辑见下方 buildClips
        return s
      })
      // 上面那段写得太乱，下面用更直接的写法重做
      set((s) => {
        const newClips = s.project.clips.filter((c) => c.id !== clip.id)
        // 1) 把整段 buffer 重新算出来（删区间后的全长）
        // 2) 拆 buffer：前半 left / 后半 right
        const fullBuffer = newBuffer
        const leftBuffer = left > 0.001 ? sliceAudioBuffer(fullBuffer, 0, left) : null
        const rightBuffer = right > 0.001 ? sliceAudioBuffer(fullBuffer, left, left + right) : null
        if (leftBuffer) {
          newClips.push({ ...clip, duration: left, buffer: leftBuffer })
        }
        if (rightBuffer) {
          newClips.push({
            ...clip,
            id: `${clip.id}_r_${Date.now().toString(36)}`,
            startTime: clip.startTime + endLocal,
            offset: clip.offset + removed,
            duration: right,
            buffer: rightBuffer,
          })
        }
        return { project: { ...s.project, clips: newClips } }
      })
      commit('deleteSelection')
      set({ selection: null })
    },

    trimSelection: () => {
      const state = get()
      const sel = state.selection
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!sel || !clip || !isAudioClip(clip) || !clip.buffer) return
      const startLocal = sel.startLocal
      const endLocal = sel.endLocal
      const newBuffer = sliceAudioBuffer(clip.buffer, startLocal, endLocal)
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clip.id && isAudioClip(c)
              ? { ...c, buffer: newBuffer, duration: endLocal - startLocal, offset: c.offset + startLocal }
              : c,
          ),
        },
      }))
      commit('trimSelection')
      set({ selection: null })
    },

    copySelection: () => {
      const state = get()
      const sel = state.selection
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!sel || !clip || !isAudioClip(clip) || !clip.buffer) return
      const payload = copyRange(clip.buffer, sel.startLocal, sel.endLocal)
      set({ clipboard: { ...payload, name: clip.name } })
    },

    pasteAtPlayhead: () => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!clip || !isAudioClip(clip) || !state.clipboard) return
      const engine = getAudioEngine()
      const localPaste = state.currentTime - clip.startTime
      // 简化：paste 总是创建一个新 clip（独立于原 clip 的 buffer）
      const newId = genId('clip')
      const newBuffer = engine.ensureContext().createBuffer(
        state.clipboard.samples.length,
        state.clipboard.samples[0]?.length ?? 0,
        state.clipboard.sampleRate,
      )
      for (let c = 0; c < state.clipboard.samples.length; c++) {
        newBuffer.copyToChannel(state.clipboard.samples[c]!, c)
      }
      const newClip: AudioClip = {
        ...createClip(clip.trackId, state.clipboard.name, newId, newBuffer.duration, state.currentTime),
        id: newId,
        buffer: newBuffer,
      }
      set((s) => ({
        project: { ...s.project, clips: [...s.project.clips, newClip] },
      }))
      // 把新 buffer 也丢进 engine 的 buffer cache（key = newId）
      engine.setBuffer(newId, newBuffer, state.clipboard.name)
      commit('pasteAtPlayhead')
    },

    zoomSelection: () => {
      const state = get()
      const sel = state.selection
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!sel || !clip) return
      set({ viewport: { startLocal: sel.startLocal, endLocal: sel.endLocal } })
    },

    zoomToFit: () => {
      const state = get()
      const clip = state.project.clips.find((c) => c.id === state.currentClipId)
      if (!clip) return
      set({ viewport: { startLocal: 0, endLocal: clip.duration } })
    },

    // ===== L5 MIDI / recording / bounce =====

    addMidiTrack: (name) => {
      const state = get()
      const idx = state.project.tracks.length
      const track = createTrack(idx, 'midi', name ?? `MIDI ${idx + 1}`)
      set({
        project: { ...state.project, tracks: [...state.project.tracks, track] },
      })
      commit('addMidiTrack')
      return track
    },

    addMidiClip: (trackId, notes = [], duration = 4) => {
      const clip = createMidiClip(trackId, notes, duration, 0, 'MIDI Clip')
      set((s) => ({
        project: { ...s.project, clips: [...s.project.clips, clip] },
      }))
      commit('addMidiClip')
      return clip
    },

    setMidiClipNotes: (clipId, notes) => {
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi' ? { ...c, notes } : c,
          ),
        },
      }))
      commit('setMidiClipNotes')
    },

    setMidiClipDuration: (clipId, duration) => {
      set((s) => ({
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId && c.kind === 'midi' ? { ...c, duration } : c,
          ),
        },
      }))
      commit('setMidiClipDuration')
    },

    importMidiClip: (trackId, name, notes, duration) => {
      const clip = createMidiClip(trackId, notes, duration, 0, name)
      set((s) => ({
        project: { ...s.project, clips: [...s.project.clips, clip] },
      }))
      commit('importMidiClip')
      return clip
    },

    isRecording: false,
    setRecording: (b) => set({ isRecording: b }),

    isBouncing: false,
    bounceProgress: 0,
    bounceProjectToWav: async (opts) => {
      set({ isBouncing: true, bounceProgress: 0 })
      try {
        const { bounceToWav } = await import('../audio/Bounce')
        const wav = await bounceToWav(get().project, opts)
        set({ isBouncing: false, bounceProgress: 1 })
        return wav
      } catch (e) {
        set({ isBouncing: false, bounceProgress: 0 })
        throw e
      }
    },

    toggleEffectRack: () => set((s) => ({ effectRackOpen: !s.effectRackOpen })),

    // ===== L6.5 View / Snapping / Favorites actions =====

    toggleUi: (key) =>
      set((s) => ({ ui: { ...s.ui, [key]: !s.ui[key] } })),

    setTrackHeight: (h) =>
      set((s) => ({ ui: { ...s.ui, trackHeight: h } })),

    toggleSnapping: (key) =>
      set((s) => ({ snapping: { ...s.snapping, [key]: !s.snapping[key] } })),

    addFavorite: (id) =>
      set((s) =>
        s.favorites.includes(id) ? s : { favorites: [...s.favorites, id] },
      ),

    removeFavorite: (id) =>
      set((s) => ({ favorites: s.favorites.filter((f) => f !== id) })),

    openHelp: (which) => set({ helpOpen: which }),
    closeHelp: () => set({ helpOpen: null }),

    // ===== L7 =====
    setInstrument: (trackId, instrument) =>
      set((s) => ({
        project: {
          ...s.project,
          tracks: s.project.tracks.map((t) =>
            t.id === trackId ? { ...t, instrument } : t,
          ),
        },
        isDirty: true,
      })),

    addUserLoop: (loop) =>
      set((s) => ({ userLoops: [...s.userLoops, loop] })),

    /**
     * 把 Loop 拖入 Arrange：targetTrackId 为 null 时新建 Track，否则在该 Track 创建 Clip
     * startSec：drop 的工程时间（秒）
     */
    // ===== L7 View + Reverb Bus =====
    setView: (v) => set((s) => ({ ui: { ...s.ui, view: v } })),

    setReverbBusEnabled: (enabled) => {
      set((s) => ({ ui: { ...s.ui, reverbBusEnabled: enabled } }))
      getAudioEngine().setReverbBusEnabled(enabled)
    },

    setReverbBusLevel: (level) => {
      const clamped = Math.max(0, Math.min(1, level))
      set((s) => ({ ui: { ...s.ui, reverbBusLevel: clamped } }))
      getAudioEngine().setReverbBusLevel(clamped)
    },

    setTrackSend: (trackId, amount) => {
      const clamped = Math.max(0, Math.min(1, amount))
      set((s) => ({
        project: {
          ...s.project,
          tracks: s.project.tracks.map((t) =>
            t.id === trackId
              ? { ...t, sends: { ...(t.sends ?? {}), reverb: clamped } }
              : t,
          ),
        },
        isDirty: true,
      }))
      getAudioEngine().setTrackSend(trackId, clamped)
    },

    addLoopToArrange: (loopId, targetTrackId, startSec) => {
      const state = get()
      // 1. 找 Loop 信息（builtin 或 user）
      let loop: Loop | undefined
      let notes: MidiNote[] = []
      if (loopId.startsWith('builtin:')) {
        const id = loopId.slice('builtin:'.length)
        loop = BUILT_IN_LOOPS.find((l) => l.source === loopId)
        if (!loop) loop = BUILT_IN_LOOPS.find((l) => l.id === id)
        if (!loop) return
        notes = getBuiltinNotes(loop.id, state.project.tempo)
      } else {
        loop = state.userLoops.find((l) => l.source === loopId)
        if (!loop) return
        // v1：user loop 的 notes 暂不解析（外部 MIDI 解析放后续阶段），只建空 MidiClip
        notes = []
      }

      const secPerBeat = 60 / state.project.tempo
      const durationSec = (loop.bars ?? 1) * 4 * secPerBeat

      // 2. 决定 Track
      let trackId = targetTrackId
      if (!trackId) {
        const newTrack: AudioTrack = {
          id: genId('track'),
          kind: loop.kind === 'midi' ? 'midi' : 'audio',
          name: loop.trackName,
          color: TRACK_COLORS[state.project.tracks.length % TRACK_COLORS.length]!,
          gain: 1,
          pan: 0,
          muted: false,
          solo: false,
        }
        set((s) => ({
          project: { ...s.project, tracks: [...s.project.tracks, newTrack] },
        }))
        trackId = newTrack.id
      }

      // 3. 创建 Clip
      let newClip: AnyClip
      if (loop.kind === 'midi') {
        newClip = {
          kind: 'midi',
          id: genId('mclip'),
          trackId: trackId!,
          name: loop.name,
          startTime: startSec,
          duration: durationSec,
          notes,
        }
      } else {
        // user audio loop：filePath 暂用 source（无 buffer，留待后续阶段加载）
        newClip = {
          kind: 'audio',
          id: genId('clip'),
          trackId: trackId!,
          name: loop.name,
          filePath: loop.source,
          startTime: startSec,
          duration: durationSec,
          gain: 1,
          offset: 0,
        }
      }

      set((s) => ({
        project: { ...s.project, clips: [...s.project.clips, newClip] },
        isDirty: true,
      }))
    },

    addEffect: (trackId, type) => {
      const id = genId('fx')
      const inst: EffectInstance = {
        id,
        type,
        enabled: true,
        params: defaultParams(type),
      }
      updateEffects('addEffect', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, {
          effects: [...(p.tracks.find((t) => t.id === trackId)?.effects ?? []), inst],
        }),
      }))
      return id
    },

    removeEffect: (trackId, effectId) => {
      updateEffects('removeEffect', (p) => {
        const t = p.tracks.find((tr) => tr.id === trackId)
        if (!t) return p
        return {
          ...p,
          tracks: updateTrack(p.tracks, trackId, {
            effects: (t.effects ?? []).filter((e) => e.id !== effectId),
          }),
        }
      })
    },

    setEffectEnabled: (trackId, effectId, enabled) => {
      updateEffects('setEffectEnabled', (p) => {
        const t = p.tracks.find((tr) => tr.id === trackId)
        if (!t) return p
        return {
          ...p,
          tracks: updateTrack(p.tracks, trackId, {
            effects: (t.effects ?? []).map((e) => (e.id === effectId ? { ...e, enabled } : e)),
          }),
        }
      })
    },

    setEffectParam: (trackId, effectId, key, value) => {
      updateProject('setEffectParam', (p) => {
        const t = p.tracks.find((tr) => tr.id === trackId)
        if (!t) return p
        return {
          ...p,
          tracks: updateTrack(p.tracks, trackId, {
            effects: (t.effects ?? []).map((e) =>
              e.id === effectId ? { ...e, params: { ...e.params, [key]: value } } : e,
            ),
          }),
        }
      })
    },

    bypassAllEffects: (trackId) => {
      updateEffects('bypassAllEffects', (p) => {
        const t = p.tracks.find((tr) => tr.id === trackId)
        if (!t) return p
        const next = (t.effects ?? []).map((e) => ({ ...e, enabled: false }))
        return { ...p, tracks: updateTrack(p.tracks, trackId, { effects: next }) }
      })
    },

    removeAllEffects: (trackId) => {
      updateEffects('removeAllEffects', (p) => ({
        ...p,
        tracks: updateTrack(p.tracks, trackId, { effects: [] }),
      }))
    },
  }
})
