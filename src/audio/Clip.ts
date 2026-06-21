export interface AudioClip {
  id: string
  trackId: string
  name: string
  filePath: string
  startTime: number
  duration: number
  gain: number
  offset: number
  buffer?: AudioBuffer
}

export interface AudioTrack {
  id: string
  name: string
  color: string
  gain: number
  muted: boolean
  solo: boolean
}

export interface Project {
  name: string
  sampleRate: number
  tempo: number
  tracks: AudioTrack[]
  clips: AudioClip[]
}

export const TRACK_COLORS = [
  '#5db95d',
  '#5a8fd0',
  '#e8923c',
  '#b76ec0',
  '#4ec0c0',
  '#d65d6e',
  '#bdbd4a',
  '#7a86d6',
]

let idCounter = 0
export function genId(prefix = 'id'): string {
  idCounter += 1
  return `${prefix}_${Date.now().toString(36)}_${idCounter}`
}

export function createProject(): Project {
  return {
    name: 'Untitled',
    sampleRate: 44100,
    tempo: 120,
    tracks: [],
    clips: [],
  }
}

export function createTrack(index: number, name?: string): AudioTrack {
  return {
    id: genId('track'),
    name: name ?? `Track ${index + 1}`,
    color: TRACK_COLORS[index % TRACK_COLORS.length]!,
    gain: 1,
    muted: false,
    solo: false,
  }
}

export function createClip(trackId: string, name: string, filePath: string, duration: number, startTime = 0): AudioClip {
  return {
    id: genId('clip'),
    trackId,
    name,
    filePath,
    startTime,
    duration,
    gain: 1,
    offset: 0,
  }
}