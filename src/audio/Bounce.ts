// 把工程（或一段区间）用 OfflineAudioContext 渲染成 AudioBuffer。
// 然后调 encodeWavFromBuffer 得到 ArrayBuffer，可写盘 / 落 IPC。

import type { Project, AudioTrack, AnyClip } from './Clip'
import { isAudioClip } from './Clip'
import { getAudioEngine } from './AudioEngine'
import { getSynthEngine } from './SynthEngine'
import { encodeWavFromBuffer } from './wavEncoder'

export interface BounceOptions {
  startSec: number
  endSec: number
  sampleRate?: number
  channels?: number
  includeMidi?: boolean
}

export async function bounceProject(
  project: Project,
  options: BounceOptions,
): Promise<AudioBuffer> {
  const sampleRate = options.sampleRate ?? project.sampleRate ?? 48000
  const channels = options.channels ?? 2
  const lengthSamples = Math.max(1, Math.ceil((options.endSec - options.startSec) * sampleRate))

  const offline = new OfflineAudioContext({
    numberOfChannels: channels,
    length: lengthSamples,
    sampleRate,
  })
  const master = offline.createGain()
  master.gain.value = 1
  master.connect(offline.destination)

  // 构造 per-track gain/panner（与 live engine 同构）
  const trackNodes = new Map<string, { gain: GainNode; panner: StereoPannerNode }>()
  for (const track of project.tracks) {
    const g = offline.createGain()
    const p = offline.createStereoPanner()
    g.gain.value = computeTrackGain(track, project.tracks)
    p.pan.value = track.pan
    g.connect(p)
    p.connect(master)
    trackNodes.set(track.id, { gain: g, panner: p })
  }

  // 调度 audio clip
  const engine = getAudioEngine()
  for (const clip of project.clips) {
    if (!isAudioClip(clip)) continue
    const tn = trackNodes.get(clip.trackId)
    if (!tn) continue
    const buf = clip.buffer ?? engine.getBuffer(clip.filePath)
    if (!buf) continue
    const clipStart = clip.startTime
    const clipEnd = clipStart + clip.duration
    if (clipEnd <= options.startSec || clipStart >= options.endSec) continue

    const src = offline.createBufferSource()
    src.buffer = buf
    const cg = offline.createGain()
    cg.gain.value = clip.gain
    src.connect(cg)
    cg.connect(tn.gain)

    let when = Math.max(0, clipStart - options.startSec)
    let offsetInBuffer = clip.offset
    let playDuration = clip.duration
    if (options.startSec > clipStart) {
      offsetInBuffer = clip.offset + (options.startSec - clipStart)
      playDuration = clipEnd - options.startSec
    }
    if (options.endSec < clipEnd) {
      playDuration -= clipEnd - options.endSec
    }
    src.start(when, offsetInBuffer, Math.max(0, playDuration))
  }

  // 调度 midi clip（用 SynthEngine 的 triggerNote：注意它会创建 osc，
  // 但 offline 模式 osc 也能用 Web Audio 正常调度）
  if (options.includeMidi !== false) {
    const synth = getSynthEngine()
    for (const clip of project.clips) {
      if (clip.kind !== 'midi') continue
      const tn = trackNodes.get(clip.trackId)
      if (!tn) continue
      for (const note of clip.notes) {
        const absoluteStart = clip.startTime + note.startSec
        if (absoluteStart + note.durationSec <= options.startSec) continue
        if (absoluteStart >= options.endSec) continue
        const localStart = Math.max(0, absoluteStart - options.startSec)
        // 缩短：如果超出 endSec，按比例裁
        const endAbs = absoluteStart + note.durationSec
        const effectiveDur = Math.max(0.01, endAbs - Math.max(absoluteStart, options.startSec))
        const adjustedNote = { ...note, durationSec: effectiveDur }
        synth.triggerNote(offline, tn.gain, adjustedNote, localStart)
      }
    }
  }

  return offline.startRendering()
}

function computeTrackGain(track: AudioTrack, all: AudioTrack[]): number {
  const anySolo = all.some((t) => t.solo)
  const effective = anySolo ? track.solo : !track.muted
  return effective ? track.gain : 0
}

export async function bounceToWav(
  project: Project,
  options: BounceOptions,
): Promise<ArrayBuffer> {
  const buffer = await bounceProject(project, options)
  return encodeWavFromBuffer(buffer)
}
