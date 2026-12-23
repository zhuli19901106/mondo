// R2-A：视频预览内嵌音频播放器（与离线 Bounce 相同的 visible clip muted/gain/fade 规则）
// 使用现有 AudioEngine AudioContext 调度未静音视频片段的嵌入音频；视频元素仍 muted 防双声；
// getTimelineTimeSec 提供给 PreviewClock 作为音频主时钟。静音/无音轨/失败时自动退回墙钟预览。
import type { AudioTrack, Project } from '../audio/Clip'
import { getAudioEngine } from '../audio/AudioEngine'
import { applyClipFade, computeTrackGain } from '../audio/graph'
import { scheduleTrackAutomationOnParams } from '../audio/automation'
import {
  prepareAudioPlayback,
  resolveAudioPlaybackWindow,
} from '../audio/playback'
import { averageSpeedOfClip } from './speedCurve'
import {
  resolveEmbeddedAudioForProject,
  type MediaRuntimeLike,
} from './exportAudio'
import {
  buildDuckingEnvelope,
  collectPrimaryIntervals,
  scheduleDuckingEnvelope,
} from './ducking'

export interface PreviewAudioStartOptions {
  onError?: (message: string) => void
  masterGain?: number
}

function finiteGain(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.min(8, value))
    : 1
}

export class PreviewAudioController {
  private ctx: AudioContext | null = null
  private outputGain: GainNode | null = null
  private activeNodes: AudioBufferSourceNode[] = []
  private activeAuxNodes: AudioNode[] = []
  private playbackStartCtxSec = 0
  private playbackStartTimeSec = 0
  private active = false
  private muted = false
  private masterGain = 1
  private disposed = false

  getTimelineTimeSec(): number | null {
    if (!this.active || !this.ctx || this.disposed) return null
    const latencyRaw =
      (this.ctx as AudioContext & { outputLatency?: number }).outputLatency ??
      this.ctx.baseLatency ??
      0
    const latency = Number.isFinite(latencyRaw) ? Math.max(0, latencyRaw) : 0
    const elapsed = this.ctx.currentTime - latency - this.playbackStartCtxSec
    return this.playbackStartTimeSec + Math.max(0, elapsed)
  }

  isActive(): boolean {
    return this.active
  }

  setMuted(muted: boolean): void {
    this.muted = muted
    if (this.outputGain && this.ctx) {
      this.outputGain.gain.setValueAtTime(
        muted ? 0 : this.masterGain,
        this.ctx.currentTime,
      )
    }
  }

  setMasterGain(gain: number): void {
    this.masterGain = Number.isFinite(gain) ? Math.max(0, Math.min(2, gain)) : 1
    if (this.outputGain && this.ctx) {
      this.outputGain.gain.setValueAtTime(
        this.muted ? 0 : this.masterGain,
        this.ctx.currentTime,
      )
    }
  }

  stop(): void {
    const ctx = this.ctx
    for (const node of this.activeNodes) {
      try {
        node.stop()
      } catch {
        /* 节点尚未开始或已结束时 stop 会抛错，忽略 */
      }
      try {
        node.disconnect()
      } catch {
        /* ignore */
      }
    }
    this.activeNodes = []
    for (const node of this.activeAuxNodes) {
      try {
        node.disconnect()
      } catch {
        /* ignore */
      }
    }
    this.activeAuxNodes = []
    this.active = false
    if (ctx && this.outputGain) {
      try {
        this.outputGain.gain.cancelScheduledValues(ctx.currentTime)
      } catch {
        /* ignore */
      }
    }
  }

  /** 在用户手势同步调用：尽早创建/恢复 AudioContext，避免异步提取/解码后丢失手势导致挂起 */
  prime(): void {
    if (this.disposed) return
    try {
      const ctx = getAudioEngine().ensureContext()
      this.ctx = ctx
      if (ctx.state === 'suspended') {
        void ctx.resume().catch((err) => {
          console.warn('[mondo] 预览音频上下文恢复失败:', err)
        })
      }
    } catch (err) {
      console.warn('[mondo] 预览音频上下文初始化失败:', err)
    }
  }

  /** 从时间线 fromTimeSec 开始调度所有未静音视频片段的内嵌音频；返回是否存在可播放音频 */
  async start(
    project: Project,
    mediaRuntime: Record<string, MediaRuntimeLike | undefined>,
    fromTimeSec: number,
    options: PreviewAudioStartOptions = {},
  ): Promise<boolean> {
    if (this.disposed) return false
    this.stop()
    const from = Math.max(0, Number.isFinite(fromTimeSec) ? fromTimeSec : 0)
    if (options.masterGain !== undefined) {
      this.masterGain = Math.max(0, Math.min(2, options.masterGain))
    }
    let embedded: Record<string, AudioBuffer>
    try {
      embedded = await resolveEmbeddedAudioForProject(project, mediaRuntime, {
        startSec: from,
        jobIdPrefix: 'preview-audio',
      })
    } catch (err) {
      options.onError?.(
        `视频内嵌音频预览不可用：${err instanceof Error ? err.message : String(err)}`,
      )
      return false
    }
    if (this.disposed) return false
    const ctx = getAudioEngine().ensureContext()
    this.ctx = ctx
    if (ctx.state !== 'running') {
      try {
        await Promise.race([
          ctx.resume(),
          new Promise<void>((resolve) => setTimeout(resolve, 400)),
        ])
      } catch (err) {
        options.onError?.(
          `无法启动预览音频：${err instanceof Error ? err.message : String(err)}`,
        )
        return false
      }
    }
    // 上下文仍未运行（如自动播放策略阻塞）时退回墙钟预览，避免音频时钟停走拖住画面
    if (ctx.state !== 'running') return false
    if (!this.outputGain) {
      const gain = ctx.createGain()
      gain.gain.value = this.muted ? 0 : this.masterGain
      gain.connect(ctx.destination)
      this.outputGain = gain
    } else {
      this.outputGain.gain.setValueAtTime(
        this.muted ? 0 : this.masterGain,
        ctx.currentTime,
      )
    }
    const outputGain = this.outputGain
    if (!outputGain) return false
    const startCtx = ctx.currentTime + 0.02
    const nodes: AudioBufferSourceNode[] = []
    const auxNodes: AudioNode[] = []
    let timelineEnd = from + 0.001
    for (const clip of project.clips ?? []) {
      timelineEnd = Math.max(timelineEnd, clip.startTime + clip.duration)
    }
    for (const clip of project.visualClips ?? []) {
      timelineEnd = Math.max(timelineEnd, clip.startTime + clip.duration)
    }
    const trackInputs = new Map<string, GainNode>()
    const ensureTrackInput = (track: AudioTrack): GainNode | null => {
      const existing = trackInputs.get(track.id)
      if (existing) return existing
      const baseGain = computeTrackGain(track, project.tracks)
      if (!(baseGain > 0)) return null
      const input = ctx.createGain()
      const gain = ctx.createGain()
      gain.gain.value = baseGain
      const panner = ctx.createStereoPanner()
      panner.pan.value = Math.max(-1, Math.min(1, track.pan))
      input.connect(gain)
      gain.connect(panner)
      panner.connect(outputGain)
      scheduleTrackAutomationOnParams(
        gain.gain,
        panner.pan,
        track.automation,
        baseGain,
        track.pan,
        from,
        timelineEnd,
        startCtx,
      )
      auxNodes.push(input, gain, panner)
      trackInputs.set(track.id, input)
      return input
    }
    // R2-B3：项目音频片段（含提取音频/变调变速/倒放/轨自动化/ducking）与导出 Bounce 同源混入预览
    for (const clip of project.clips ?? []) {
      if (clip.kind !== 'audio') continue
      const track = project.tracks.find((item) => item.id === clip.trackId && item.kind === 'audio')
      if (!track) continue
      const buf = clip.buffer ?? getAudioEngine().getBuffer(clip.filePath)
      if (!buf) continue
      const window = resolveAudioPlaybackWindow(clip, buf.duration, from)
      if (!window) continue
      const trackInput = ensureTrackInput(track)
      if (!trackInput) continue
      const duration = window.outputDurationSec
      if (duration <= 0) continue
      const when = startCtx + (window.playStartSec - from)
      const prepared = prepareAudioPlayback(ctx, buf, window, clip.preservePitch === true)
      const src = ctx.createBufferSource()
      src.buffer = prepared.buffer
      src.playbackRate.value = prepared.playbackRate
      const clipGain = ctx.createGain()
      applyClipFade(
        clipGain.gain,
        when,
        duration,
        finiteGain(clip.gain),
        window.playStartSec - clip.startTime,
        clip.duration,
        clip.fadeIn ?? 0,
        clip.fadeOut ?? 0,
      )
      src.connect(clipGain)
      clipGain.connect(trackInput)
      auxNodes.push(clipGain)
      src.start(
        when,
        prepared.bufferOffsetSec,
        prepared.bufferDurationSec,
      )
      nodes.push(src)
    }
    for (const clip of project.visualClips ?? []) {
      if (clip.kind !== 'video') continue
      if (clip.audio?.muted === true) continue
      if (clip.freezeFrame === true) continue
      const clipGain = finiteGain(clip.audio?.gain)
      if (clipGain <= 0) continue
      const buf = embedded[clip.mediaId]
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
      )
      if (!window) continue
      const duration = window.outputDurationSec
      if (duration <= 0) continue
      const when = startCtx + (window.playStartSec - from)
      const prepared = prepareAudioPlayback(ctx, buf, window, clip.preservePitch === true)
      const src = ctx.createBufferSource()
      src.buffer = prepared.buffer
      src.playbackRate.value = prepared.playbackRate
      const gainNode = ctx.createGain()
      applyClipFade(
        gainNode.gain,
        when,
        duration,
        clipGain,
        window.playStartSec - clip.startTime,
        clip.duration,
        clip.audio?.fadeIn ?? 0,
        clip.audio?.fadeOut ?? 0,
      )
      src.connect(gainNode)
      auxNodes.push(gainNode)
      if (clip.audioDucking?.enabled === true) {
        const duckGain = ctx.createGain()
        auxNodes.push(duckGain)
        const envelope = buildDuckingEnvelope(
          collectPrimaryIntervals(project, { excludeVisualClipId: clip.id }),
          {
            amountDb: clip.audioDucking.amountDb,
            attackSec: clip.audioDucking.attackSec,
            releaseSec: clip.audioDucking.releaseSec,
            rangeStartSec: window.playStartSec,
            rangeEndSec: window.playStartSec + duration,
          },
        )
        scheduleDuckingEnvelope(
          duckGain.gain,
          envelope,
          window.playStartSec,
          window.playStartSec + duration,
          (timelineSec) => startCtx + (timelineSec - from),
        )
        gainNode.connect(duckGain)
        duckGain.connect(outputGain)
      } else {
        gainNode.connect(outputGain)
      }
      src.start(
        when,
        prepared.bufferOffsetSec,
        prepared.bufferDurationSec,
      )
      nodes.push(src)
    }
    if (nodes.length === 0) {
      for (const node of auxNodes) {
        try {
          node.disconnect()
        } catch {
          /* ignore */
        }
      }
      return false
    }
    this.activeNodes = nodes
    this.activeAuxNodes = auxNodes
    this.playbackStartCtxSec = startCtx
    this.playbackStartTimeSec = from
    this.active = true
    return true
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.stop()
    if (this.outputGain) {
      try {
        this.outputGain.disconnect()
      } catch {
        /* ignore */
      }
      this.outputGain = null
    }
    this.ctx = null
  }
}
