import { create } from 'zustand'
import { AudioClip, AudioTrack, Project, createProject, createTrack, createClip } from '../audio/Clip'

interface ProjectState {
  project: Project
  currentClipId: string | null
  currentTime: number
  isPlaying: boolean
  pxPerSecond: number

  selectClip: (id: string | null) => void
  setCurrentTime: (t: number) => void
  setPlaying: (playing: boolean) => void
  setZoom: (px: number) => void

  addTrackWithClip: (fileName: string, filePath: string, duration: number) => AudioTrack
  removeTrack: (trackId: string) => void
  attachBufferToClip: (clipId: string, buffer: AudioBuffer) => void
  getClip: (clipId: string) => AudioClip | undefined
  getTrack: (trackId: string) => AudioTrack | undefined
}

export const useProjectStore = create<ProjectState>((set, get) => ({
  project: createProject(),
  currentClipId: null,
  currentTime: 0,
  isPlaying: false,
  pxPerSecond: 100,

  selectClip: (id) => set({ currentClipId: id }),
  setCurrentTime: (t) => set({ currentTime: Math.max(0, t) }),
  setPlaying: (playing) => set({ isPlaying: playing }),
  setZoom: (px) => set({ pxPerSecond: Math.max(20, Math.min(800, px)) }),

  addTrackWithClip: (fileName, filePath, duration) => {
    const state = get()
    const trackIndex = state.project.tracks.length
    const track = createTrack(trackIndex, fileName.replace(/\.[^.]+$/, ''))
    const clip = createClip(track.id, fileName, filePath, duration, 0)
    set({
      project: {
        ...state.project,
        tracks: [...state.project.tracks, track],
        clips: [...state.project.clips, clip],
      },
    })
    return track
  },

  removeTrack: (trackId) => {
    const state = get()
    set({
      project: {
        ...state.project,
        tracks: state.project.tracks.filter((t) => t.id !== trackId),
        clips: state.project.clips.filter((c) => c.trackId !== trackId),
      },
    })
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
}))