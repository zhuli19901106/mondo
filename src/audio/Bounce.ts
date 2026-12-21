// 把工程（或一段区间）用 OfflineAudioContext 渲染成 AudioBuffer。
// M1：与实时播放共用 graph.ts 的构建逻辑，包含效果链 / send / SF2 / 淡入淡出 / master。

import type { Project, AudioTrack, MidiClip, MidiNote } from './Clip'
import { DEFAULT_SAMPLE_RATE, isAudioClip, isMidiClip } from './Clip'
import { getAudioEngine } from './AudioEngine'
import { getSynthEngine, DEFAULT_SYNTH, type SynthParams } from './SynthEngine'
import { SoundFontPlayer, resolveBuiltInSynthParams } from './SoundFontLoader'
import { triggerSampleNote } from './Sampler'
import { triggerDrumNote } from './DrumSynth'
import {
  applyClipFade,
  buildMasterGraph,
  buildReverbGraph,
  buildTrackGraph,
  computeTrackGain,
} from './graph'
import { scheduleTrackAutomationOnParams } from './automation'
import { ensureNoiseGateWorklet } from './noiseGateWorklet'
import { encodeWavFromBuffer } from './wavEncoder'

export interface BounceOptions {
  startSec: number
  endSec: number
  sampleRate?: number
  channels?: number
  includeMidi?: boolean
  reverbEnabled?: boolean
  reverbLevel?: number
}

export async function bounceProject(
  project: Project,
  options: BounceOptions,
): Promise<AudioBuffer> {
  const sampleRate = options.sampleRate ?? project.sampleRate ?? DEFAULT_SAMPLE_RATE
  const channels = options.channels ?? 2
  const lengthSamples = Math.max(1, Math.ceil((options.endSec - options.startSec) * sampleRate))

  const offline = new OfflineAudioContext({
    numberOfChannels: channels,
    length: lengthSamples,
    sampleRate,
  })

  const needsGateWorklet = project.tracks.some((t) =>
    (t.effects ?? []).some((e) => e.enabled && e.type === 'noisegate'),
  )
  if (needsGateWorklet) await ensureNoiseGateWorklet(offline)

  const master = buildMasterGraph(offline, offline.destination, project.masterGain ?? 1)
  const reverb = buildReverbGraph(
    offline,
    master.gain,
    options.reverbLevel ?? 1,
    options.reverbEnabled ?? true,
  )

  // 轨道图（与实时播放同构）
  const trackGraphs = new Map<string, ReturnType<typeof buildTrackGraph>>()
  for (const track of project.tracks) {
    const graph = buildTrackGraph(offline, track, project.tracks, master.gain)
    trackGraphs.set(track.id, graph)
    const send = track.sends?.reverb ?? 0
    if (send > 0) {
      const sendGain = offline.createGain()
      sendGain.gain.value = send
      graph.analyser.connect(sendGain)
      sendGain.connect(reverb.input)
    }
  }

  const from = options.startSec
  const to = options.endSec

  // B4-2 轨道自动化：与实时 AudioEngine 共用同一映射/线性插值调度
  for (const track of project.tracks) {
    if (!track.automation || track.automation.length === 0) continue
    const graph = trackGraphs.get(track.id)
    if (!graph) continue
    scheduleTrackAutomationOnParams(
      graph.gain.gain,
      graph.panner.pan,
      track.automation,
      computeTrackGain(track, project.tracks),
      track.pan,
      from,
      to,
      0,
    )
  }

  // 音频 clip
  for (const clip of project.clips) {
    if (!isAudioClip(clip)) continue
    const graph = trackGraphs.get(clip.trackId)
    if (!graph) continue
    const buf = clip.buffer ?? getAudioEngine().getBuffer(clip.filePath)
    if (!buf) continue
    const clipEnd = clip.startTime + clip.duration
    if (clipEnd <= from || clip.startTime >= to) continue

    const playStart = Math.max(clip.startTime, from)
    const playEnd = Math.min(clipEnd, to)
    const duration = playEnd - playStart
    if (duration <= 0) continue
    const offset = clip.offset + (playStart - clip.startTime)
    if (offset >= buf.duration) continue
    const playDuration = Math.min(duration, buf.duration - offset)
    if (playDuration <= 0) continue

    const src = offline.createBufferSource()
    src.buffer = buf
    const clipGain = offline.createGain()
    applyClipFade(
      clipGain.gain,
      playStart - from,
      playDuration,
      clip.gain,
      playStart - clip.startTime,
      clip.duration,
      clip.fadeIn ?? 0,
      clip.fadeOut ?? 0,
    )
    src.connect(clipGain)
    clipGain.connect(graph.input)
    src.start(playStart - from, offset, playDuration)
  }

  // MIDI clip
  if (options.includeMidi !== false) {
    for (const clip of project.clips) {
      if (!isMidiClip(clip)) continue
      const track = project.tracks.find((t) => t.id === clip.trackId)
      const graph = trackGraphs.get(clip.trackId)
      if (!track || !graph) continue
      scheduleMidiClipOffline(offline, clip, track, graph.input, from, to)
    }
  }

  return offline.startRendering()
}

function scheduleMidiClipOffline(
  ctx: OfflineAudioContext,
  clip: MidiClip,
  track: AudioTrack,
  dest: AudioNode,
  from: number,
  to: number,
): void {
  const synth = getSynthEngine()
  let sfPlayer: SoundFontPlayer | null = null
  let builtinParams: SynthParams = DEFAULT_SYNTH
  const sampler = track.sampler
  const sampleBuffer = sampler
    ? getAudioEngine().getBuffer(sampler.sampleMediaId ?? sampler.sampleFile) ?? null
    : null
  if (track.instrument && !sampler) {
    if (track.instrument.source.startsWith('built-in:')) {
      const p = resolveBuiltInSynthParams(track.instrument.source)
      if (p) builtinParams = p
    } else {
      const sf = getAudioEngine().getInstrument(track.instrument.source)
      if (sf) sfPlayer = new SoundFontPlayer(sf)
    }
  }

  for (const note of clip.notes) {
    const absStart = clip.startTime + note.startSec
    const absEnd = absStart + note.durationSec
    const playStart = Math.max(absStart, from)
    const playEnd = Math.min(absEnd, to)
    if (playEnd <= playStart) continue
    const adjusted: MidiNote = { ...note, durationSec: playEnd - playStart }
    const when = playStart - from
    if (track.drumKit) {
      triggerDrumNote(ctx, dest, note, when)
    } else if (sampler && sampleBuffer) {
      triggerSampleNote(ctx, dest, sampleBuffer, sampler, {
        pitch: note.pitch,
        velocity: note.velocity,
        when,
        durationSec: playEnd - playStart,
      })
    } else if (sfPlayer) {
      sfPlayer.triggerNote(ctx, dest, adjusted, when, {
        program: track.instrument?.program ?? 0,
      })
    } else {
      synth.triggerNote(ctx, dest, adjusted, when, builtinParams)
    }
  }
}

export async function bounceToWav(
  project: Project,
  options: BounceOptions,
): Promise<ArrayBuffer> {
  const buffer = await bounceProject(project, options)
  return encodeWavFromBuffer(buffer)
}
