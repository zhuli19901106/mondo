import type { CSSProperties } from 'react'

export type IconName =
  | 'undo'
  | 'redo'
  | 'import'
  | 'add'
  | 'audio'
  | 'midi'
  | 'select'
  | 'razor'
  | 'split'
  | 'scissors'
  | 'duplicate'
  | 'trash'
  | 'magnet'
  | 'zoom'
  | 'fit'
  | 'close'
  | 'trim'
  | 'paste'
  | 'zoomSel'
  | 'metronome'
  | 'history'

const PATHS: Record<IconName, string> = {
  undo: 'M9 14L4 9l5-5M4 9h10a5 5 0 0 1 0 10h-3',
  redo: 'M15 14l5-5-5-5M20 9H10a5 5 0 0 0 0 10h3',
  import: 'M12 3v10M8 9l4 4 4-4M4 17v3h16v-3',
  add: 'M12 5v14M5 12h14',
  audio: 'M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4',
  midi: 'M4 7h16v10H4zM8 7v5M12 7v5M16 7v5',
  select: 'M5 3l14 8-6 1.5L10 19z',
  razor: 'M6 4l12 16M18 4L6 20',
  split: 'M12 3v18M7 8l5-5 5 5M7 16l5 5 5-5',
  scissors: 'M6 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6 22a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 7l12 12M16 7L4 19',
  duplicate: 'M9 9h10v10H9zM5 15V5h10',
  trash: 'M4 7h16M9 7V4h6v3M7 7l1 14h8l1-14',
  magnet: 'M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4z',
  zoom: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  close: 'M6 6l12 12M18 6L6 18',
  trim: 'M4 6v12M8 6h12v12H8z',
  paste: 'M8 5h8v3H8zM6 7h2v2h8V7h2v14H6z',
  zoomSel: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5M8 11h6',
  metronome: 'M10 3h4l4 18H6L10 3zM12 7v9M10 16h4',
  history: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 8v4l3 2',
}

export function Icon({
  name,
  size = 14,
  style,
}: {
  name: IconName
  size?: number
  style?: CSSProperties
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  )
}
