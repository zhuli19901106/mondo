// R2-C1：字幕导入/导出共享动作（UI 与命令复用；SRT/VTT 离线）
import { notifyError, notifySuccess, notifyWarning } from '../state/notificationStore'
import { useProjectStore } from '../state/projectStore'
import { importSubtitleCues } from './timelineOps'
import {
  parseSubtitleContent,
  serializeSrt,
  serializeVtt,
  textClipsToSubtitleCues,
  type SubtitleFormat,
} from './subtitles'

export interface SubtitleImportResult {
  ok: boolean
  error?: string
  cueCount?: number
  warnings?: string[]
}

export function importSubtitleContent(fileName: string, content: string): SubtitleImportResult {
  const parsed = parseSubtitleContent(fileName, content)
  if (parsed.cues.length === 0) {
    const error = parsed.errors[0] ?? '文件中没有可导入的字幕条目'
    notifyError('导入字幕失败', error)
    return { ok: false, error, warnings: parsed.errors }
  }
  const store = useProjectStore.getState()
  const result = store.runVisualTimelineOp((timeline) =>
    importSubtitleCues(timeline, parsed.cues, {
      trackName: `字幕 · ${fileName.replace(/\.(srt|vtt)$/i, '')}`,
    }),
  )
  if (!result.changed) {
    const error = result.warning ?? '导入字幕失败'
    notifyWarning('无法导入字幕', error)
    return { ok: false, error, warnings: parsed.errors }
  }
  notifySuccess(
    `已导入 ${parsed.cues.length} 条字幕`,
    parsed.errors.length > 0
      ? `跳过 ${parsed.errors.length} 条无效条目：${parsed.errors[0]}`
      : fileName,
  )
  if (parsed.errors.length > 0) {
    notifyWarning('部分字幕条目已跳过', parsed.errors.slice(0, 4).join('\n'))
  }
  return { ok: true, cueCount: parsed.cues.length, warnings: parsed.errors }
}

export async function importSubtitleDialog(): Promise<SubtitleImportResult> {
  const api = typeof window !== 'undefined' ? window.mondo : null
  if (!api || typeof api.openSubtitleDialog !== 'function') {
    const error = '字幕文件对话框服务不可用'
    notifyError('导入字幕失败', error)
    return { ok: false, error }
  }
  try {
    const picked = await api.openSubtitleDialog()
    if (!picked) return { ok: false, error: '已取消导入字幕' }
    return importSubtitleContent(picked.fileName, picked.content)
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    notifyError('导入字幕失败', error)
    return { ok: false, error }
  }
}

export async function exportSubtitleFile(
  format: SubtitleFormat,
): Promise<{ ok: boolean; error?: string; path?: string }> {
  const state = useProjectStore.getState()
  const cues = textClipsToSubtitleCues(state.project.visualClips)
  if (cues.length === 0) {
    const error = '当前工程没有文本/字幕片段可导出'
    notifyWarning('无法导出字幕', error)
    return { ok: false, error }
  }
  const api = typeof window !== 'undefined' ? window.mondo : null
  if (
    !api ||
    typeof api.saveSubtitleDialog !== 'function' ||
    typeof api.writeFile !== 'function'
  ) {
    const error = '字幕导出服务不可用'
    notifyError('导出字幕失败', error)
    return { ok: false, error }
  }
  try {
    const picked = await api.saveSubtitleDialog(`${state.project.name || 'subtitles'}.${format}`, format)
    if (!picked) return { ok: false, error: '已取消导出字幕' }
    const target = picked.toLowerCase().endsWith(`.${format}`) ? picked : `${picked}.${format}`
    const content = format === 'vtt' ? serializeVtt(cues) : serializeSrt(cues)
    const written = await api.writeFile(target, content)
    if (!written) {
      const error = '写入字幕文件失败'
      notifyError('导出字幕失败', error)
      return { ok: false, error }
    }
    notifySuccess(`已导出 ${format.toUpperCase()} 字幕`, target)
    return { ok: true, path: target }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    notifyError('导出字幕失败', error)
    return { ok: false, error }
  }
}
