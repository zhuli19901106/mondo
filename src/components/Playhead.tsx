interface Props {
  time: number
  pxPerSecond: number
}

export function Playhead({ time, pxPerSecond }: Props) {
  const x = time * pxPerSecond
  return <div className="playhead" style={{ transform: `translateX(${x}px)` }} />
}