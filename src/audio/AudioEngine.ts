import { AudioClip, AudioTrack } from './Clip'

interface ActiveSource {
  source: AudioBufferSourceNode
  gain: GainNode
  clip: AudioClip
  track: AudioTrack
}

class AudioEngine {
  private ctx: AudioContext | null = null
  private masterGain: GainNode | null = null
  private active = new Map<string, ActiveSource>()

  private startCtxTime = 0
  private projectOffset = 0
  private playing = false
  private _hasEnded = false
  private endTimer: number | null = null

  get isPlaying(): boolean {
    return this.playing
  }

  get hasEnded(): boolean {
    return this._hasEnded
  }

  ensureContext(): AudioContext {
    if (this.ctx) return this.ctx
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    this.ctx = new Ctx({ latencyHint: 'interactive' })
    this.masterGain = this.ctx.createGain()
    this.masterGain.gain.value = 1
    this.masterGain.connect(this.ctx.destination)
    return this.ctx
  }

  async loadWav(arrayBuffer: ArrayBuffer): Promise<AudioBuffer> {
    const ctx = this.ensureContext()
    const copy = arrayBuffer.slice(0)
    return await ctx.decodeAudioData(copy)
  }

  async play(tracks: AudioTrack[], clips: AudioClip[], fromTime: number): Promise<void> {
    const ctx = this.ensureContext()
    if (ctx.state === 'suspended') await ctx.resume()

    this.stop()

    const trackMap = new Map(tracks.map((t) => [t.id, t]))
    const soloed = tracks.some((t) => t.solo)

    const startAt = ctx.currentTime + 0.08
    const visibleClips = clips.filter((c) => c.buffer && c.startTime + c.duration > fromTime)

    let maxEnd = 0

    for (const clip of visibleClips) {
      const track = trackMap.get(clip.trackId)
      if (!track || !clip.buffer) continue
      if (track.muted) continue
      if (soloed && !track.solo) continue

      const clipEnd = clip.startTime + clip.duration
      if (clipEnd > maxEnd) maxEnd = clipEnd

      const source = ctx.createBufferSource()
      source.buffer = clip.buffer

      const gain = ctx.createGain()
      gain.gain.value = track.gain * clip.gain

      source.connect(gain)
      gain.connect(this.masterGain!)

      const clipStartInProject = clip.startTime
      let when = startAt
      let offsetInBuffer = clip.offset
      let playDuration = clip.duration

      if (fromTime >= clipEnd) continue
      if (fromTime > clipStartInProject) {
        offsetInBuffer = clip.offset + (fromTime - clipStartInProject)
        playDuration = clipEnd - fromTime
      } else {
        when = startAt + (clipStartInProject - fromTime)
      }

      source.start(when, offsetInBuffer, playDuration)
      this.active.set(clip.id, { source, gain, clip, track })
    }

    this.startCtxTime = startAt
    this.projectOffset = fromTime
    this.playing = true
    this._hasEnded = false

    const totalProjectDuration = maxEnd - fromTime
    if (totalProjectDuration > 0) {
      this.endTimer = window.setTimeout(
        () => {
          this._hasEnded = true
        },
        Math.max(50, (totalProjectDuration + 0.1) * 1000),
      )
    } else {
      this._hasEnded = true
    }
  }

  stop(): void {
    if (this.endTimer !== null) {
      clearTimeout(this.endTimer)
      this.endTimer = null
    }
    for (const { source } of this.active.values()) {
      try { source.stop() } catch { /* already stopped */ }
      try { source.disconnect() } catch { /* */ }
    }
    this.active.clear()
    this.playing = false
  }

  async seek(tracks: AudioTrack[], clips: AudioClip[], toTime: number): Promise<void> {
    if (this.playing) {
      this.stop()
      await this.play(tracks, clips, toTime)
    } else {
      this.projectOffset = toTime
    }
  }

  getCurrentTime(): number {
    if (!this.ctx) return this.projectOffset
    if (!this.playing) return this.projectOffset
    const elapsed = this.ctx.currentTime - this.startCtxTime
    return Math.max(0, this.projectOffset + elapsed)
  }
}

let instance: AudioEngine | null = null
export function getAudioEngine(): AudioEngine {
  if (!instance) instance = new AudioEngine()
  return instance
}

declare global {
  interface Window {
    mondo: {
      openWav: () => Promise<{
        filePath: string
        fileName: string
        size: number
        fileUrl: string
      } | null>
      readFile: (filePath: string) => Promise<ArrayBuffer>
    }
  }
}