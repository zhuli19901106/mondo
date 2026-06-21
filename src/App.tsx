import { useEffect } from 'react'
import { TransportBar } from './components/TransportBar'
import { ArrangeView } from './views/ArrangeView'
import { DetailView } from './views/DetailView'
import { useProjectStore } from './state/projectStore'
import { getAudioEngine } from './audio/AudioEngine'

export default function App() {
  const isPlaying = useProjectStore((s) => s.isPlaying)
  const setCurrentTime = useProjectStore((s) => s.setCurrentTime)
  const setPlaying = useProjectStore((s) => s.setPlaying)

  useEffect(() => {
    let raf = 0
    const tick = () => {
      const engine = getAudioEngine()
      if (engine.isPlaying) {
        setCurrentTime(engine.getCurrentTime())
        if (engine.hasEnded) {
          engine.stop()
          setPlaying(false)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [setCurrentTime, setPlaying])

  return (
    <div className="app">
      <TransportBar />
      <ArrangeView />
      <DetailView />
    </div>
  )
}