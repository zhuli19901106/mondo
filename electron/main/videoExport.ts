// R2-A：主进程 MP4 导出作业（FFmpeg rawvideo frame-pipe + 离线 WAV → H.264/AAC）
// 约束：帧顺序/背压通过逐帧 IPC 等待写入完成；临时 WAV/视频写入系统临时目录/目标目录隐藏临时文件；
// 成功校验后原子 rename 覆盖目标；失败/取消清理临时文件且不触碰已有目标；不改写工程状态。
import { spawn, type ChildProcessByStdio } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promises as fs, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import {
  buildExportFfmpegArgs,
  type ExportFfmpegPlan,
} from '../../src/video/exportContract'
import { probeMedia, resolveMediaToolPaths } from './mediaToolchain'

type ExportChild = ChildProcessByStdio<Writable, null, Readable>

export class VideoExportError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'VideoExportError'
    this.code = code
  }
}

export interface VideoExportStartOptions {
  outputPath: string
  /** 离线渲染的完整 WAV（PCM16/48k/stereo）；无音轨时省略 */
  audioWav?: Buffer | null
}

interface ExportJob {
  id: string
  plan: ExportFfmpegPlan
  outputPath: string
  tempOutput: string
  tempDir: string
  wavPath: string | null
  child: ExportChild
  closePromise: Promise<{ code: number | null; signal: NodeJS.Signals | null }>
  framesWritten: number
  bytesWritten: number
  cancelled: boolean
  failure: Error | null
  stderr: string
  cleaned: boolean
}

function abortMessage(): string {
  return '导出已取消'
}

function safeJobToken(id: string): string {
  const safe = String(id || '').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 48)
  return safe || randomUUID().slice(0, 8)
}

async function safeRemove(path: string): Promise<void> {
  try {
    await fs.rm(path, { recursive: true, force: true })
  } catch {
    // 清理临时产物失败不覆盖主错误
  }
}

function writeChunk(stream: NodeJS.WritableStream, chunk: Buffer): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if ((stream as unknown as { destroyed?: boolean }).destroyed) {
      reject(new VideoExportError('EXPORT_STREAM_CLOSED', 'FFmpeg 输入流已关闭'))
      return
    }
    let settled = false
    const finish = (err?: Error | null) => {
      if (settled) return
      settled = true
      stream.off('error', onError)
      if (err) reject(err)
      else resolve()
    }
    const onError = (err: Error) => finish(err)
    stream.once('error', onError)
    try {
      stream.write(chunk, (err?: Error | null) => finish(err ?? null))
    } catch (err) {
      finish(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

function stderrSummary(stderr: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length === 0) return ''
  return lines.slice(-4).join(' | ').slice(0, 600)
}

/** 启动时清理超过 24 小时的导出临时目录（崩溃残留）；不触碰目标文件与近期任务 */
export async function cleanupStaleExportDirs(maxAgeMs = 24 * 60 * 60 * 1000): Promise<number> {
  let removed = 0
  let entries: string[] = []
  try {
    entries = await fs.readdir(tmpdir())
  } catch {
    return 0
  }
  const now = Date.now()
  for (const name of entries) {
    if (!name.startsWith('mondo-export-')) continue
    const full = join(tmpdir(), name)
    try {
      const stat = await fs.stat(full)
      if (now - stat.mtimeMs >= maxAgeMs) {
        await fs.rm(full, { recursive: true, force: true })
        removed += 1
      }
    } catch {
      // 条目可能已被其他进程清理
    }
  }
  return removed
}

export class VideoExportManager {
  private readonly jobs = new Map<string, ExportJob>()

  private cleanupJobFiles(job: ExportJob): Promise<void> {
    if (job.cleaned) return Promise.resolve()
    job.cleaned = true
    return Promise.all([
      safeRemove(job.tempDir),
      safeRemove(job.tempOutput),
    ]).then(() => undefined)
  }

  private failJob(job: ExportJob, error: Error): void {
    if (!job.failure) job.failure = error
  }

  async start(
    id: string,
    plan: ExportFfmpegPlan,
    options: VideoExportStartOptions,
  ): Promise<void> {
    if (!id || typeof id !== 'string') {
      throw new VideoExportError('EXPORT_BAD_REQUEST', '缺少导出任务 ID')
    }
    if (this.jobs.has(id)) {
      throw new VideoExportError('EXPORT_JOB_DUPLICATE', '导出任务 ID 重复')
    }
    const outputPath = typeof options?.outputPath === 'string' ? options.outputPath.trim() : ''
    if (!outputPath) {
      throw new VideoExportError('EXPORT_BAD_OUTPUT', '缺少导出输出路径')
    }
    if (extname(outputPath).toLowerCase() !== '.mp4') {
      throw new VideoExportError('EXPORT_BAD_OUTPUT', '视频导出输出文件必须使用 .mp4 扩展名')
    }
    if (!plan || plan.format !== 'mp4' || !plan.timing || plan.timing.frameCount <= 0) {
      throw new VideoExportError('EXPORT_BAD_PLAN', '导出计划无效')
    }
    let tempDir: string | null = null
    let child: ExportChild | null = null
    let tempOutput: string | null = null
    try {
      const resolvedOutput = join(outputPath)
      await fs.mkdir(dirname(resolvedOutput), { recursive: true })
      tempDir = await fs.mkdtemp(join(tmpdir(), 'mondo-export-'))
      let wavPath: string | null = null
      if (plan.includeAudio && plan.audio.mode === 'aac') {
        if (!options.audioWav || options.audioWav.length <= 44) {
          throw new VideoExportError('EXPORT_MISSING_AUDIO', '导出计划包含音频，但缺少离线渲染 WAV')
        }
        wavPath = join(tempDir, 'audio.wav')
        await fs.writeFile(wavPath, options.audioWav)
      }
      const token = safeJobToken(id)
      tempOutput = join(
        dirname(resolvedOutput),
        `.${basename(resolvedOutput, extname(resolvedOutput))}.${token}.tmp.mp4`,
      )
      const { ffmpeg } = resolveMediaToolPaths()
      const args = buildExportFfmpegArgs(plan, {
        outputPath: tempOutput,
        audioWavPath: wavPath,
      })
      const spawned = spawn(ffmpeg, args, {
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'pipe'],
      }) as ExportChild
      child = spawned
      const job: ExportJob = {
        id,
        plan,
        outputPath: resolvedOutput,
        tempOutput,
        tempDir,
        wavPath,
        child: spawned,
        closePromise: Promise.resolve({ code: null, signal: null }),
        framesWritten: 0,
        bytesWritten: 0,
        cancelled: false,
        failure: null,
        stderr: '',
        cleaned: false,
      }
      job.closePromise = new Promise((resolve) => {
        let settled = false
        const done = (code: number | null, signal: NodeJS.Signals | null) => {
          if (settled) return
          settled = true
          resolve({ code, signal })
        }
        spawned.once('close', (code, signal) => done(code, signal))
        spawned.once('error', (err) => {
          job.failure = new VideoExportError('EXPORT_SPAWN_FAILED', `无法启动 FFmpeg：${err.message}`)
          done(null, null)
        })
        spawned.stdin.on('error', (err) => {
          if (!job.failure && !job.cancelled) {
            job.failure = new VideoExportError('EXPORT_STDIN_ERROR', `写入 FFmpeg 输入失败：${err.message}`)
          }
        })
        spawned.stderr.setEncoding('utf8')
        spawned.stderr.on('data', (chunk: string) => {
          job.stderr = (job.stderr + chunk).slice(-16 * 1024)
        })
      })
      this.jobs.set(id, job)
    } catch (err) {
      try {
        if (child) {
          try {
            child.kill('SIGKILL')
          } catch {
            /* ignore */
          }
        }
      } catch {
        /* ignore */
      }
      if (tempDir) await safeRemove(tempDir)
      if (tempOutput) await safeRemove(tempOutput)
      if (err instanceof VideoExportError) throw err
      throw new VideoExportError(
        'EXPORT_START_FAILED',
        `无法开始导出：${err instanceof Error ? err.message : String(err)}`,
      )
    }
  }

  async pushFrame(id: string, frame: Buffer): Promise<void> {
    const job = this.jobs.get(id)
    if (!job) throw new VideoExportError('EXPORT_JOB_MISSING', '导出任务不存在或已结束')
    if (job.cancelled) throw new VideoExportError('EXPORT_CANCELLED', abortMessage())
    if (job.failure) throw job.failure
    const expectedBytes = job.plan.video.width * job.plan.video.height * 4
    if (!frame || frame.length !== expectedBytes) {
      const error = new VideoExportError(
        'EXPORT_BAD_FRAME',
        `帧数据大小不正确：期望 ${expectedBytes} 字节，实际 ${frame?.length ?? 0} 字节`,
      )
      this.failJob(job, error)
      throw error
    }
    if (job.framesWritten >= job.plan.timing.frameCount) {
      throw new VideoExportError('EXPORT_TOO_MANY_FRAMES', '发送帧数超过导出计划')
    }
    try {
      await writeChunk(job.child.stdin, frame)
    } catch (err) {
      // 等待进程退出以拿到 stderr 可读摘要
      await Promise.race([
        job.closePromise,
        new Promise((resolve) => setTimeout(resolve, 800)),
      ])
      const detail = stderrSummary(job.stderr)
      const message = job.cancelled
        ? abortMessage()
        : `写入导出帧失败${detail ? `：${detail}` : `：${err instanceof Error ? err.message : String(err)}`}`
      const wrapped = new VideoExportError(job.cancelled ? 'EXPORT_CANCELLED' : 'EXPORT_FRAME_FAILED', message)
      this.failJob(job, wrapped)
      throw wrapped
    }
    job.framesWritten += 1
    job.bytesWritten += frame.length
  }

  async finish(id: string): Promise<{ outputPath: string }> {
    const job = this.jobs.get(id)
    if (!job) throw new VideoExportError('EXPORT_JOB_MISSING', '导出任务不存在或已结束')
    if (job.cancelled) {
      await this.cancel(id)
      throw new VideoExportError('EXPORT_CANCELLED', abortMessage())
    }
    if (job.failure) {
      await this.cancel(id)
      throw job.failure
    }
    if (job.framesWritten !== job.plan.timing.frameCount) {
      const error = new VideoExportError(
        'EXPORT_INCOMPLETE_FRAMES',
        `导出帧数不完整：已发送 ${job.framesWritten}/${job.plan.timing.frameCount}`,
      )
      await this.cancel(id)
      throw error
    }
    try {
      job.child.stdin.end()
    } catch {
      /* 进程可能已退出，由 close/error 报告 */
    }
    const closed = await job.closePromise
    if (job.failure) {
      await this.cleanupJobFiles(job)
      this.jobs.delete(id)
      throw job.failure
    }
    if (job.cancelled) {
      await this.cleanupJobFiles(job)
      this.jobs.delete(id)
      throw new VideoExportError('EXPORT_CANCELLED', abortMessage())
    }
    if (closed.code !== 0) {
      const detail = stderrSummary(job.stderr)
      const error = new VideoExportError(
        'EXPORT_FFMPEG_FAILED',
        `FFmpeg 导出失败（退出码 ${closed.code ?? closed.signal ?? '未知'}）${detail ? `：${detail}` : ''}`,
      )
      await this.cleanupJobFiles(job)
      this.jobs.delete(id)
      throw error
    }
    try {
      const stat = await fs.stat(job.tempOutput)
      if (!stat.isFile() || stat.size <= 0) {
        throw new VideoExportError('EXPORT_EMPTY_OUTPUT', 'FFmpeg 未生成可用的 MP4 文件')
      }
      // 校验产物可解析且尺寸与计划一致
      const probe = await probeMedia(job.tempOutput, { kindHint: 'video', timeoutMs: 30_000 })
      if (
        probe.kind !== 'video' ||
        !probe.video ||
        probe.video.width !== job.plan.video.width ||
        probe.video.height !== job.plan.video.height
      ) {
        throw new VideoExportError(
          'EXPORT_VERIFY_FAILED',
          `导出产物校验失败：期望 ${job.plan.video.width}×${job.plan.video.height}，实际 ${probe.video?.width ?? 0}×${probe.video?.height ?? 0}`,
        )
      }
      // 校验通过后才覆盖目标文件；失败/取消不会触碰原目标
      await fs.rm(job.outputPath, { force: true })
      await fs.rename(job.tempOutput, job.outputPath)
      await this.cleanupJobFiles(job)
      this.jobs.delete(id)
      return { outputPath: job.outputPath }
    } catch (err) {
      const error =
        err instanceof VideoExportError
          ? err
          : new VideoExportError(
              'EXPORT_FINISH_FAILED',
              `写入导出文件失败：${err instanceof Error ? err.message : String(err)}`,
            )
      await this.cleanupJobFiles(job)
      this.jobs.delete(id)
      throw error
    }
  }

  async cancel(id: string): Promise<boolean> {
    const job = this.jobs.get(id)
    if (!job) return false
    job.cancelled = true
    try {
      job.child.stdin.destroy()
    } catch {
      /* ignore */
    }
    try {
      if (job.child.exitCode === null && job.child.signalCode === null) {
        job.child.kill('SIGKILL')
      }
    } catch {
      /* ignore */
    }
    await Promise.race([
      job.closePromise,
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ])
    await this.cleanupJobFiles(job)
    this.jobs.delete(id)
    return true
  }

  /** 应用退出时强制取消并清理所有导出临时文件（不等待异步） */
  disposeAllSync(): void {
    for (const [id, job] of this.jobs) {
      job.cancelled = true
      try {
        job.child.stdin.destroy()
      } catch {
        /* ignore */
      }
      try {
        job.child.kill('SIGKILL')
      } catch {
        /* ignore */
      }
      try {
        rmSync(job.tempDir, { recursive: true, force: true })
      } catch {
        /* ignore */
      }
      try {
        rmSync(job.tempOutput, { force: true })
      } catch {
        /* ignore */
      }
      this.jobs.delete(id)
    }
  }
}
