import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { sequenceEndSec } from '../../video/exportPlan'
import { PreviewAudioController } from '../../video/previewAudio'
import {
  createPreviewRuntime,
  type PreviewRuntime,
  type PreviewRuntimeStatus,
} from '../../video/previewRuntime'
import type { PreviewBackend } from '../../video/previewRenderer'
import { projectNeedsCanvas2D } from '../../video/compositingPolicy'

function previewBackingSize(
  width: number,
  height: number,
): { width: number; height: number } {
  const logicalW = Math.max(16, Math.round(width || 1920))
  const logicalH = Math.max(16, Math.round(height || 1080))
  const scale = Math.min(1, 960 / logicalW)
  const backingW = Math.max(16, Math.round((logicalW * scale) / 2) * 2)
  const backingH = Math.max(16, Math.round((logicalH * scale) / 2) * 2)
  return { width: backingW, height: backingH }
}

/** 预览源映射：存在代理时优先代理 URL；预览音频仍读取原媒体 runtimePath */
function previewRuntimeUrls(
  mediaRuntime: Record<string, { url: string; proxyUrl?: string }>,
): Record<string, { url: string }> {
  const out: Record<string, { url: string }> = {}
  for (const [mediaId, entry] of Object.entries(mediaRuntime)) {
    out[mediaId] = { url: entry.proxyUrl || entry.url }
  }
  return out
}

export function PreviewCanvas() {
  const project = useProjectStore((s) => s.project)
  const mediaRuntime = useProjectStore((s) => s.visualMediaRuntime)
  const currentTime = useProjectStore((s) => s.currentTime)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const runtimeRef = useRef<PreviewRuntime | null>(null)
  const audioRef = useRef<PreviewAudioController | null>(null)
  const playTokenRef = useRef(0)
  const mutedRef = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [backend, setBackend] = useState<PreviewBackend | null>(null)
  const [status, setStatus] = useState<PreviewRuntimeStatus | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const backing = previewBackingSize(project.canvas.width, project.canvas.height)
  const duration = sequenceEndSec(project)
  const forceCanvas2D = projectNeedsCanvas2D(project)

  // 挂载/卸载/高级合成切换：创建音频控制器 + 预览运行时（释放时停止音频并卸载元素）
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const store = useProjectStore.getState()
    setPlaying(false)
    const audio = new PreviewAudioController()
    audio.setMuted(mutedRef.current)
    audioRef.current = audio
    const runtime = createPreviewRuntime(canvas, {
      project: store.project,
      mediaRuntime: previewRuntimeUrls(store.visualMediaRuntime),
      forceCanvas2D,
      clockOptions: {
        getAudioTimeSec: () => audioRef.current?.getTimelineTimeSec() ?? null,
      },
      onTime: (time) => useProjectStore.getState().setCurrentTime(time),
      onStateChange: (isPlaying) => {
        setPlaying(isPlaying)
        if (!isPlaying) audioRef.current?.stop()
      },
      onStatus: (nextStatus) => setStatus(nextStatus),
      onBackend: (nextBackend) => setBackend(nextBackend),
      onError: (message) => setNotice(message),
    })
    if (!runtime) {
      setBackend(null)
      setNotice('当前环境不支持预览渲染（WebGL2 / Canvas2D 均不可用）')
      return
    }
    runtimeRef.current = runtime
    setBackend(runtime.backend)
    const initialTime = useProjectStore.getState().currentTime
    if (initialTime > 0) runtime.seek(initialTime)
    runtime.refresh()
    return () => {
      playTokenRef.current += 1
      runtimeRef.current = null
      runtime.dispose()
      audioRef.current?.dispose()
      audioRef.current = null
    }
  }, [forceCanvas2D])

  useEffect(() => {
    runtimeRef.current?.setProject(project)
  }, [project])

  useEffect(() => {
    runtimeRef.current?.setMediaRuntime(previewRuntimeUrls(mediaRuntime))
  }, [mediaRuntime])

  useEffect(() => {
    mutedRef.current = muted
    audioRef.current?.setMuted(muted)
  }, [muted])

  const startAudioFor = async (from: number, token: number): Promise<void> => {
    const audio = audioRef.current
    if (!audio) return
    const store = useProjectStore.getState()
    try {
      await audio.start(store.project, store.visualMediaRuntime, from, {
        masterGain: store.project.masterGain,
        onError: (message) => {
          if (token === playTokenRef.current) setNotice(message)
        },
      })
    } catch (err) {
      if (token === playTokenRef.current) {
        setNotice(
          `视频内嵌音频预览不可用：${err instanceof Error ? err.message : String(err)}`,
        )
      }
    }
  }

  const restartPlaybackAt = async (time: number): Promise<void> => {
    const runtime = runtimeRef.current
    if (!runtime) return
    const token = ++playTokenRef.current
    const clamped = Math.max(0, Math.min(duration, time))
    if (runtime.isPlaying()) runtime.pause()
    runtime.seek(clamped)
    useProjectStore.getState().setCurrentTime(clamped)
    audioRef.current?.prime()
    await startAudioFor(clamped, token)
    if (token !== playTokenRef.current) return
    const current = runtimeRef.current
    if (!current) return
    current.play(clamped)
  }

  // 外部 seek（时间线点击/传输条）时同步预览运行时与音频；播放中由时钟主导，避免每帧循环
  useEffect(() => {
    const runtime = runtimeRef.current
    if (!runtime) return
    const diff = Math.abs(runtime.getTimeSec() - currentTime)
    if (runtime.isPlaying()) {
      if (diff > 0.08) void restartPlaybackAt(currentTime)
      return
    }
    if (diff > 0.0005) {
      runtime.seek(currentTime)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTime])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const next = previewBackingSize(project.canvas.width, project.canvas.height)
    if (canvas.width !== next.width || canvas.height !== next.height) {
      canvas.width = next.width
      canvas.height = next.height
      runtimeRef.current?.refresh()
    }
  }, [project.canvas.width, project.canvas.height])

  const seekTo = (time: number) => {
    const clamped = Math.max(0, Math.min(duration, time))
    const runtime = runtimeRef.current
    if (!runtime) return
    setNotice(null)
    if (runtime.isPlaying()) {
      void restartPlaybackAt(clamped)
      return
    }
    playTokenRef.current += 1
    audioRef.current?.stop()
    runtime.seek(clamped)
    useProjectStore.getState().setCurrentTime(clamped)
  }

  const togglePlay = async () => {
    const runtime = runtimeRef.current
    if (!runtime) return
    setNotice(null)
    if (runtime.isPlaying()) {
      playTokenRef.current += 1
      runtime.pause()
      return
    }
    const from = runtime.getTimeSec()
    const token = ++playTokenRef.current
    // 仍在用户手势同步阶段：先 prime AudioContext，再异步提取/解码
    audioRef.current?.prime()
    await startAudioFor(from, token)
    if (token !== playTokenRef.current) return
    runtimeRef.current?.play(from)
  }

  const step = (delta: number) => {
    const runtime = runtimeRef.current
    if (!runtime) return
    playTokenRef.current += 1
    audioRef.current?.stop()
    runtime.stepFrames(delta)
    useProjectStore.getState().setCurrentTime(runtime.getTimeSec())
  }

  const backendLabel =
    backend === 'webgl2'
      ? 'WebGL2 合成'
      : backend === 'canvas2d'
        ? 'CPU Canvas2D 兼容渲染（硬件合成不可用）'
        : '预览不可用'
  const proxyState = (() => {
    let videos = 0
    let proxied = 0
    for (const media of Object.values(project.media ?? {})) {
      if (media.kind !== 'video') continue
      videos += 1
      if (mediaRuntime[media.id]?.proxyUrl) proxied += 1
    }
    return { videos, proxied }
  })()

  return (
    <div className="video-preview" data-video-preview>
      <div className="video-preview-stage">
        <canvas
          key={forceCanvas2D ? 'preview-canvas-2d' : 'preview-canvas-webgl'}
          ref={canvasRef}
          className="video-preview-canvas"
          data-video-preview-canvas
          width={backing.width}
          height={backing.height}
          title="视频预览画布"
        />
      </div>
      <div className="video-preview-controls">
        <button
          type="button"
          data-video-preview-home
          title="回到开头"
          aria-label="回到开头"
          disabled={!runtimeRef.current}
          onClick={() => seekTo(0)}
        >
          ⏮
        </button>
        <button
          type="button"
          data-video-preview-prev
          title="上一帧"
          aria-label="上一帧"
          disabled={!runtimeRef.current}
          onClick={() => step(-1)}
        >
          ◀
        </button>
        <button
          type="button"
          data-video-play
          title={playing ? '暂停预览' : '播放预览'}
          aria-label={playing ? '暂停预览' : '播放预览'}
          disabled={!runtimeRef.current || duration <= 0}
          onClick={() => void togglePlay()}
        >
          {playing ? '暂停' : '播放'}
        </button>
        <button
          type="button"
          data-video-preview-next
          title="下一帧"
          aria-label="下一帧"
          disabled={!runtimeRef.current}
          onClick={() => step(1)}
        >
          ▶
        </button>
        <button
          type="button"
          data-video-preview-mute
          title={muted ? '取消静音预览音频' : '静音预览音频'}
          aria-label={muted ? '取消静音预览音频' : '静音预览音频'}
          aria-pressed={muted}
          className={muted ? 'active' : ''}
          onClick={() => setMuted((value) => !value)}
        >
          {muted ? '静音中' : '有声'}
        </button>
        <span className="video-preview-time" data-video-preview-time>
          {currentTime.toFixed(2)} / {duration.toFixed(2)}s
        </span>
      </div>
      <div className="video-preview-status" data-video-preview-status>
        {backendLabel}
        {status
          ? ` · 图层 ${status.layersDrawn}/${status.layersTotal}` +
            (status.missingLayers > 0 ? ` · 缺失媒体 ${status.missingLayers}` : '') +
            (status.unreadyLayers > 0 ? ` · 加载中 ${status.unreadyLayers}` : '')
          : ''}
        {proxyState.videos > 0 ? (
          <span data-video-preview-proxy-state>
            {' '}
            · 预览媒体：
            {proxyState.proxied > 0
              ? `${proxyState.proxied} 代理 / ${proxyState.videos - proxyState.proxied} 原片`
              : '原片'}
          </span>
        ) : null}
      </div>
      {notice ? (
        <div className="video-preview-error" data-video-preview-error role="status">
          {notice}
        </div>
      ) : null}
    </div>
  )
}
