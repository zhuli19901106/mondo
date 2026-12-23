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
import {
  prepareAudioPlayback,
  resolveAudioPlaybackWindow,
} from './playback'
import { averageSpeedOfClip } from '../video/speedCurve'
import { collectVisualAudioClips } from '../video/precomps'
import { ensureNoiseGateWorklet } from './noiseGateWorklet'
import { encodeWavFromBuffer } from './wavEncoder'
import {
  buildDuckingEnvelope,
  collectPrimaryIntervals,
  scheduleDuckingEnvelope,
} from '../video/ducking'

export interface BounceOptions {
  startSec: number
  endSec: number
  sampleRate?: number
  channels?: number
  includeMidi?: boolean
  reverbEnabled?: boolean
  reverbLevel?: number
  /** R2-A：视频内嵌音频（mediaId → 已解码 AudioBuffer），由调用方按需提取缓存后传入 */
  embeddedAudio?: Record<string, AudioBuffer>
  /** R2-A：统一离线混音包含未静音视频片段的嵌入音频（默认 true） */
  includeVisualAudio?: boolean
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
    const window = resolveAudioPlaybackWindow(clip, buf.duration, from, to)
    if (!window) continue
    const playStart = window.playStartSec
    const duration = window.outputDurationSec
    if (duration <= 0) continue
    const prepared = prepareAudioPlayback(offline, buf, window, clip.preservePitch === true)

    const src = offline.createBufferSource()
    src.buffer = prepared.buffer
    src.playbackRate.value = prepared.playbackRate
    const clipGain = offline.createGain()
    applyClipFade(
      clipGain.gain,
      playStart - from,
      duration,
      clip.gain,
      playStart - clip.startTime,
      clip.duration,
      clip.fadeIn ?? 0,
      clip.fadeOut ?? 0,
    )
    src.connect(clipGain)
    clipGain.connect(graph.input)
    src.start(
      playStart - from,
      prepared.bufferOffsetSec,
      prepared.bufferDurationSec,
    )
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

  // R2-A：视频内嵌音频（按 visualClips 时间线；默认静音/提取后不双声，复制模式保留原声并按实际混音）
  if (options.includeVisualAudio !== false) {
    for (const clip of collectVisualAudioClips(project)) {
      if (clip.kind !== 'video') continue
      const settings = clip.audio
      if (settings?.muted === true) continue
      const media = project.media?.[clip.mediaId]
      if (media?.video?.hasAudio === false) continue
      if (clip.freezeFrame === true) continue
      const buf = options.embeddedAudio?.[clip.mediaId]
      if (!buf) continue
      const window = resolveAudioPlaybackWindow(
        {
          startTime: clip.startTime,
          duration: clip.duration,
          offset: Math.max(0, clip.sourceIn ?? 0),
          playbackRate: averageSpeedOfClip(clip),
          reverse: clip.reverse,
        },
        buf.duration,
        from,
        to,
      )
      if (!window) continue
      const playStart = window.playStartSec
      const duration = window.outputDurationSec
      if (duration <= 0) continue
      const prepared = prepareAudioPlayback(offline, buf, window, clip.preservePitch === true)
      const gainRaw = typeof settings?.gain === 'number' && Number.isFinite(settings.gain)
        ? Math.max(0, Math.min(8, settings.gain))
        : 1
      if (gainRaw <= 0) continue
      const src = offline.createBufferSource()
      src.buffer = prepared.buffer
      src.playbackRate.value = prepared.playbackRate
      const clipGain = offline.createGain()
      applyClipFade(
        clipGain.gain,
        playStart - from,
        duration,
        gainRaw,
        playStart - clip.startTime,
        clip.duration,
        settings?.fadeIn ?? 0,
        settings?.fadeOut ?? 0,
      )
      src.connect(clipGain)
      if (clip.audioDucking?.enabled === true) {
        const duckGain = offline.createGain()
        const envelope = buildDuckingEnvelope(
          collectPrimaryIntervals(project, { excludeVisualClipId: clip.id }),
          {
            amountDb: clip.audioDucking.amountDb,
            attackSec: clip.audioDucking.attackSec,
            releaseSec: clip.audioDucking.releaseSec,
            rangeStartSec: playStart,
            rangeEndSec: playStart + duration,
          },
        )
        scheduleDuckingEnvelope(
          duckGain.gain,
          envelope,
          playStart,
          playStart + duration,
          (timelineSec) => timelineSec - from,
        )
        clipGain.connect(duckGain)
        duckGain.connect(master.gain)
      } else {
        clipGain.connect(master.gain)
      }
      src.start(
        playStart - from,
        prepared.bufferOffsetSec,
        prepared.bufferDurationSec,
      )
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
