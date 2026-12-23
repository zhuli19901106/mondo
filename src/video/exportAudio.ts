// R2-A：离线时间线音频渲染（视频导出 WAV / 音频导出一致）
// 包含现有音频/MIDI/效果/总线 + 未静音视频片段的内嵌音频（经主进程提取缓存 → WebAudio 解码 → Bounce 同一图）
import type { Project } from '../audio/Clip'
import { bounceProject } from '../audio/Bounce'
import { getAudioEngine } from '../audio/AudioEngine'
import { encodeWavFromBuffer } from '../audio/wavEncoder'
import type { ExportPlan } from './exportPlan'
import type { SourceMedia } from './model'
import { collectVisualAudioClips } from './precomps'

export interface MediaRuntimeLike {
  runtimePath?: string
  url?: string
}

export type MediaRuntimeMap = Record<string, MediaRuntimeLike | undefined>

const embeddedAudioCache = new Map<string, { runtimePath: string; buffer: AudioBuffer | null }>()

function abortError(): Error {
  const err = new Error('操作已取消')
  err.name = 'AbortError'
  return err
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError()
}

export function clearEmbeddedAudioRenderCache(mediaId?: string): void {
  if (mediaId) embeddedAudioCache.delete(mediaId)
  else embeddedAudioCache.clear()
}

function normalizeGain(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(8, value)) : 1
}

function clipOverlaps(clip: { startTime: number; duration: number }, startSec: number, endSec: number): boolean {
  return clip.startTime < endSec && clip.startTime + clip.duration > startSec
}

async function loadEmbeddedAudio(
  media: SourceMedia,
  runtimePath: string,
  jobId: string,
  signal?: AbortSignal,
): Promise<AudioBuffer | null> {
  throwIfAborted(signal)
  const cached = embeddedAudioCache.get(media.id)
  if (cached && cached.runtimePath === runtimePath) return cached.buffer
  const api = typeof window !== 'undefined' ? window.mondo : null
  if (!api || typeof api.extractEmbeddedAudio !== 'function' || typeof api.readFile !== 'function') {
    throw new Error('媒体服务不可用')
  }
  const onAbort = () => {
    void api.cancelMediaJob(jobId)
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const extracted = await api.extractEmbeddedAudio(media, runtimePath, { jobId })
    throwIfAborted(signal)
    const bytes = await api.readFile(extracted.path)
    throwIfAborted(signal)
    const ctx = getAudioEngine().ensureContext()
    const buffer = await ctx.decodeAudioData(bytes.slice(0))
    embeddedAudioCache.set(media.id, { runtimePath, buffer })
    return buffer
  } catch (err) {
    if (signal?.aborted) throw abortError()
    const message = err instanceof Error ? err.message : String(err)
    if (/没有内嵌音频|MEDIA_NO_AUDIO/.test(message)) {
      embeddedAudioCache.set(media.id, { runtimePath, buffer: null })
      return null
    }
    throw new Error(`无法读取视频内嵌音频：${message}`)
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }
}

export interface ResolveEmbeddedAudioOptions {
  startSec?: number
  endSec?: number
  signal?: AbortSignal
  jobIdPrefix?: string
}

/** 为范围内未静音视频片段解析内嵌音频（主进程提取缓存 → decodeAudioData）；按 mediaId 去重 */
export async function resolveEmbeddedAudioForProject(
  project: Project,
  mediaRuntime: MediaRuntimeMap,
  options: ResolveEmbeddedAudioOptions = {},
): Promise<Record<string, AudioBuffer>> {
  const out: Record<string, AudioBuffer> = {}
  const startSec = options.startSec ?? 0
  const endSec = options.endSec ?? Number.POSITIVE_INFINITY
  const seen = new Set<string>()
  for (const clip of collectVisualAudioClips(project)) {
    if (clip.kind !== 'video') continue
    if (clip.audio?.muted === true) continue
    if (normalizeGain(clip.audio?.gain) <= 0) continue
    if (!clipOverlaps(clip, startSec, endSec)) continue
    const mediaId = clip.mediaId
    if (!mediaId || seen.has(mediaId)) continue
    seen.add(mediaId)
    const media = project.media?.[mediaId]
    if (!media || media.kind !== 'video') continue
    if (media.video?.hasAudio === false) continue
    const runtimePath = mediaRuntime[mediaId]?.runtimePath
    if (!runtimePath) {
      throw new Error(`视频内嵌音频无法读取：媒体运行时路径不可用（${clip.name}）`)
    }
    const jobId = `${options.jobIdPrefix ?? 'video-audio'}-${mediaId}-${Date.now().toString(36)}`
    const buffer = await loadEmbeddedAudio(media, runtimePath, jobId, options.signal)
    if (buffer) out[mediaId] = buffer
  }
  return out
}

function fitAudioBufferExact(
  source: AudioBuffer,
  length: number,
  sampleRate: number,
  channels = 2,
): AudioBuffer {
  const targetLength = Math.max(1, Math.round(length))
  if (
    source.numberOfChannels === channels &&
    source.length === targetLength &&
    Math.round(source.sampleRate) === Math.round(sampleRate)
  ) {
    return source
  }
  const ctx = new OfflineAudioContext({
    numberOfChannels: channels,
    length: 1,
    sampleRate,
  })
  const out = ctx.createBuffer(channels, targetLength, sampleRate)
  for (let ch = 0; ch < channels; ch += 1) {
    const srcCh = Math.min(source.numberOfChannels - 1, ch)
    const srcData = source.getChannelData(srcCh)
    const dstData = out.getChannelData(ch)
    const copyLen = Math.min(srcData.length, targetLength)
    if (copyLen > 0) dstData.set(srcData.subarray(0, copyLen), 0)
  }
  return out
}

export interface RenderExportAudioOptions {
  reverbEnabled?: boolean
  reverbLevel?: number
  signal?: AbortSignal
  jobId?: string
  onProgress?: (phase: string, ratio?: number) => void
}

export interface RenderedExportAudio {
  wav: ArrayBuffer
  sampleCount: number
  sampleRate: number
}

/** 按 ExportPlan 离线渲染精确采样数的 PCM16 WAV；计划无音轨返回 null */
export async function renderExportAudioWav(
  project: Project,
  plan: ExportPlan,
  mediaRuntime: MediaRuntimeMap,
  options: RenderExportAudioOptions = {},
): Promise<RenderedExportAudio | null> {
  if (!plan.includeAudio || plan.audio.mode !== 'aac') return null
  throwIfAborted(options.signal)
  options.onProgress?.('preparing-audio', 0)
  const startSec = plan.timing.startSec
  const endSec = startSec + plan.timing.frameCount / plan.video.fps
  const embeddedAudio = await resolveEmbeddedAudioForProject(project, mediaRuntime, {
    startSec,
    endSec,
    signal: options.signal,
    jobIdPrefix: options.jobId ? `${options.jobId}-audio` : 'export-audio',
  })
  throwIfAborted(options.signal)
  const sampleRate = plan.audio.sampleRate
  options.onProgress?.('rendering-audio', 0.5)
  const buffer = await bounceProject(project, {
    startSec,
    endSec,
    sampleRate,
    channels: 2,
    includeMidi: true,
    reverbEnabled: options.reverbEnabled ?? true,
    reverbLevel: options.reverbLevel ?? 0.5,
    embeddedAudio,
    includeVisualAudio: true,
  })
  throwIfAborted(options.signal)
  const fitted = fitAudioBufferExact(buffer, plan.timing.audioSampleCount, sampleRate, 2)
  const wav = encodeWavFromBuffer(fitted)
  options.onProgress?.('rendering-audio', 1)
  return {
    wav,
    sampleCount: fitted.length,
    sampleRate,
  }
}
