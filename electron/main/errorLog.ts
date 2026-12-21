// R0-Y / R0.8 异常退出与主进程错误记录：写入 <userData>/logs/errors.log（与“打开日志目录”一致）。
// 约定：JSON Lines，文件超过上限时在下次写入前清空重建，避免无限增长。
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const ERROR_LOG_DIR_NAME = 'logs'
export const ERROR_LOG_FILE_NAME = 'errors.log'
export const ERROR_LOG_MAX_BYTES = 512 * 1024

export interface ErrorLogRecord {
  at: string
  kind: string
  message: string
  stack?: string
  [key: string]: unknown
}

export function errorLogDir(baseDir: string): string {
  return join(baseDir, ERROR_LOG_DIR_NAME)
}

export function errorLogFilePath(baseDir: string): string {
  return join(errorLogDir(baseDir), ERROR_LOG_FILE_NAME)
}

export function formatErrorDetail(detail: unknown): { message: string; stack?: string } {
  if (detail instanceof Error) {
    return {
      message: detail.message || detail.name,
      ...(detail.stack ? { stack: detail.stack } : {}),
    }
  }
  if (typeof detail === 'string') return { message: detail }
  if (detail && typeof detail === 'object') {
    try {
      return { message: JSON.stringify(detail) }
    } catch {
      return { message: String(detail) }
    }
  }
  return { message: String(detail) }
}

/**
 * 追加一条错误记录。任何日志自身失败都不会抛出，避免二次崩溃；
 * 返回写入路径，失败时返回 null。
 */
export function appendErrorRecord(
  baseDir: string,
  kind: string,
  detail: unknown,
  extra?: Record<string, unknown>,
): string | null {
  const filePath = errorLogFilePath(baseDir)
  try {
    mkdirSync(errorLogDir(baseDir), { recursive: true })
    try {
      if (statSync(filePath).size > ERROR_LOG_MAX_BYTES) {
        writeFileSync(filePath, '', 'utf8')
      }
    } catch {
      // 文件尚不存在或 stat 失败时继续追加
    }
    const detailInfo = formatErrorDetail(detail)
    const record: ErrorLogRecord = {
      ...extra,
      at: new Date().toISOString(),
      kind,
      message: detailInfo.message,
      ...(detailInfo.stack ? { stack: detailInfo.stack } : {}),
    }
    appendFileSync(filePath, `${JSON.stringify(record)}\n`, 'utf8')
    return filePath
  } catch (logErr) {
    console.error('[mondo] 写入错误日志失败:', logErr)
    return null
  }
}
