// R2-A：导出 FFmpeg 参数纯函数与错误类型（主进程/渲染进程共享；不依赖音频/浏览器模块）
export class ExportPlanError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'ExportPlanError'
    this.code = code
  }
}

export type ExportFfmpegQuality =
  | { mode: 'crf'; crf: number }
  | { mode: 'bitrate'; bitrateKbps: number }

export interface ExportFfmpegPlan {
  format: 'mp4'
  timing: {
    frameCount: number
  }
  video: {
    width: number
    height: number
    fps: number
    preset: string
    quality: ExportFfmpegQuality
    pixelFormat: string
  }
  audio: {
    mode: 'aac' | 'none'
    bitrateKbps: number
    sampleRate: number
    channels: number
  }
  includeAudio: boolean
}

/**
 * 构建 FFmpeg rawvideo 帧管线导出参数：
 * stdin RGBA 帧（目标分辨率/fps）→ 可选离线渲染 PCM WAV → H.264/AAC MP4（faststart）。
 */
export function buildExportFfmpegArgs(
  plan: ExportFfmpegPlan,
  paths: { outputPath: string; audioWavPath?: string | null },
): string[] {
  if (!paths.outputPath || !paths.outputPath.trim()) {
    throw new ExportPlanError('INVALID_OUTPUT', '缺少导出输出路径')
  }
  const { video, audio, timing } = plan
  const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error']
  args.push(
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-s',
    `${video.width}x${video.height}`,
    '-r',
    String(video.fps),
    '-i',
    'pipe:0',
  )
  if (plan.includeAudio && audio.mode === 'aac') {
    if (!paths.audioWavPath || !paths.audioWavPath.trim()) {
      throw new ExportPlanError('MISSING_AUDIO_WAV', '导出计划包含音频，但缺少离线渲染 WAV 输入')
    }
    args.push('-i', paths.audioWavPath)
  }
  args.push('-map', '0:v:0')
  if (plan.includeAudio && audio.mode === 'aac') args.push('-map', '1:a:0')
  args.push('-c:v', 'libx264', '-preset', video.preset)
  if (video.quality.mode === 'crf') {
    args.push('-crf', String(video.quality.crf))
  } else {
    args.push('-b:v', `${video.quality.bitrateKbps}k`)
  }
  args.push('-pix_fmt', video.pixelFormat, '-r', String(video.fps))
  // 不使用 -frames:v：旧版 FFmpeg 与多输入 WAV 组合时会在提前停止音频；rawvideo 输入在发送
  // 精确 frameCount 帧后关闭 stdin 自然结束，音频 WAV 也按同一帧数精确采样对齐。
  if (plan.includeAudio && audio.mode === 'aac') {
    args.push(
      '-c:a',
      'aac',
      '-b:a',
      `${audio.bitrateKbps}k`,
      '-ar',
      String(audio.sampleRate),
      '-ac',
      String(audio.channels),
    )
  } else {
    args.push('-an')
  }
  args.push('-movflags', '+faststart', paths.outputPath)
  return args
}
