import { create, StateCreator, StoreMutatorIdentifier } from 'zustand'
import type { Project } from '../audio/Clip'

// Lightweight command-pattern undo/redo for Zustand.
//
// `commit(label)` records the current `project` snapshot into `past`.
// Consecutive commits with the same label within `coalesceMs` collapse into a
// single entry (so a long drag of a clip is one undo, not 60).
// `undo()` / `redo()` swap the project with the head of the stack.
// History is bounded to `maxEntries`.
// Only the `project` substate is tracked; UI state (time, playhead, etc.) is
// intentionally excluded.
//
// Note: this module provides a reference implementation. The active project
// store in `projectStore.ts` inlines the same logic directly (so it can read
// and write `project` from the same store instance). The exported constants
// below are still used by the project store for coalescing windows and bounds.

export interface UndoableSlice {
  past: Project[]
  future: Project[]
  isDirty: boolean
  projectPath: string | null
  recentProjects: string[]
  _lastLabel: string | null
  _lastCommitAt: number
  project: Project
  commit: (label: string) => void
  undo: () => Project | null
  redo: () => Project | null
  canUndo: () => boolean
  canRedo: () => boolean
  markClean: () => void
  setProjectPath: (path: string | null) => void
  pushRecent: (path: string) => void
  loadRecentFromStorage: () => void
}

export const UNDO_MAX_ENTRIES = 100
export const UNDO_COALESCE_MS = 600

export const undoableStateCreator: StateCreator<UndoableSlice, [], []> = (set, get) => ({
  past: [],
  future: [],
  isDirty: false,
  projectPath: null,
  recentProjects: [],
  _lastLabel: null,
  _lastCommitAt: 0,
  project: undefined as unknown as Project,

  commit: (label) => {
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
  },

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
    const next = [path, ...filtered]
    set({ recentProjects: next })
    try {
      localStorage.setItem('mondo.recentProjects', JSON.stringify(next))
    } catch {
      // localStorage unavailable
    }
  },

  loadRecentFromStorage: () => {
    try {
      const raw = localStorage.getItem('mondo.recentProjects')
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
})

export { create }

type _Unused = StoreMutatorIdentifier // keep import live for future middleware composition
