import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'
import { setTextClipStyle } from '../../video/timelineOps'
import {
  activateLocalFont,
  addLocalFontEntry,
  deactivateLocalFont,
  loadLocalFontEntries,
  removeLocalFontEntry,
  restoreLocalFontEntries,
  saveLocalFontEntries,
  type LocalFontEntry,
} from '../../video/localFonts'

export function FontLibraryDialog({
  onClose,
  onFontApplied,
}: {
  onClose: () => void
  onFontApplied?: (family: string) => void
}) {
  const project = useProjectStore((s) => s.project)
  const visualSelection = useProjectStore((s) => s.visualSelection)
  const [entries, setEntries] = useState<LocalFontEntry[]>(() => loadLocalFontEntries())
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const modalRef = useRef<HTMLDivElement | null>(null)
  useEscapeKey(true, onClose)
  useModalFocus(true, modalRef)

  useEffect(() => {
    const api = typeof window !== 'undefined' ? window.mondo : undefined
    void restoreLocalFontEntries(api).catch((err) => {
      console.warn('[mondo] 恢复本地字体失败:', err)
      return 0
    })
  }, [])

  const selectedClip = useMemo(() => {
    const id = visualSelection.currentClipId ?? visualSelection.clipIds[0] ?? null
    if (!id) return null
    return project.visualClips.find((clip) => clip.id === id && clip.kind === 'text') ?? null
  }, [project.visualClips, visualSelection])

  const updateEntries = (next: LocalFontEntry[]) => {
    setEntries(next)
    saveLocalFontEntries(next)
  }

  const addFont = async () => {
    const api = typeof window !== 'undefined' ? window.mondo : undefined
    if (!api?.openFontFile) {
      setMessage('字体文件选择服务不可用')
      return
    }
    setBusy(true)
    try {
      const picked = await api.openFontFile()
      if (!picked) return
      const added = addLocalFontEntry(entries, {
        fileName: picked.fileName,
        filePath: picked.filePath,
      })
      let active = false
      try {
        active = await activateLocalFont(added.entry, picked.bytes)
      } catch (err) {
        setMessage(
          `字体解析失败（未登记）：${err instanceof Error ? err.message : String(err)}`,
        )
        return
      }
      if (!active) {
        setMessage('当前环境不支持 FontFace 字体加载，未登记字体')
        return
      }
      updateEntries(added.entries)
      setMessage(`已登记并加载本地字体：${added.entry.family}`)
    } catch (err) {
      setMessage(`登记本地字体失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const applyFont = (entry: LocalFontEntry) => {
    if (!selectedClip) {
      setMessage('请先在时间线选择文本/字幕片段，再应用本地字体')
      return
    }
    const result = useProjectStore
      .getState()
      .runVisualTimelineOp((timeline) =>
        setTextClipStyle(timeline, selectedClip.id, {
          fontFamily: `"${entry.family}", sans-serif`,
        }),
      )
    if (result.changed) {
      setMessage(`已将本地字体应用到当前字幕：${entry.family}`)
      onFontApplied?.(entry.family)
    } else {
      setMessage(result.warning ?? '字体未变化')
    }
  }

  const removeFont = (entry: LocalFontEntry) => {
    deactivateLocalFont(entry.id)
    updateEntries(removeLocalFontEntry(entries, entry.id))
    setMessage(`已移除本地字体：${entry.family}`)
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={modalRef}
        className="modal font-library-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="本地字体库"
        data-font-library-dialog
        onClick={(event) => event.stopPropagation()}
      >
        <div className="speech-workbench-head">
          <h3>本地字体库 / 字体资源管理</h3>
          <button type="button" data-font-library-close title="关闭本地字体库" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="pref-hint">
          登记本地 `.ttf/.otf/.woff/.woff2` 字体文件并由 FontFace 加载；注册表保存在本地
          localStorage，应用启动时尝试按路径恢复。当前选中文本片段：
          {selectedClip ? selectedClip.name : '无（选择文本/字幕片段后可应用）'}
        </div>
        <div className="speech-workbench-actions">
          <button
            type="button"
            data-local-font-add
            disabled={busy}
            title="选择本地字体文件并登记到本地字体库（最大 20MB）"
            onClick={() => void addFont()}
          >
            {busy ? '登记中…' : '登记本地字体文件'}
          </button>
        </div>
        {message ? (
          <div className="pref-hint" data-font-library-status role="status">
            {message}
          </div>
        ) : null}
        <div className="template-library-layout" data-local-font-list>
          {entries.length === 0 ? (
            <div className="pref-hint">尚未登记本地字体。</div>
          ) : (
            entries.map((entry) => (
              <div className="template-library-row" data-local-font-item key={entry.id}>
                <span data-local-font-family>{entry.family}</span>
                <span className="pref-hint">{entry.fileName}</span>
                <button
                  type="button"
                  data-local-font-apply
                  disabled={!selectedClip}
                  title={
                    selectedClip
                      ? `将字体 ${entry.family} 应用到当前选中的文本/字幕片段（单事务可撤销）`
                      : '请先选择文本/字幕片段'
                  }
                  onClick={() => applyFont(entry)}
                >
                  应用到字幕
                </button>
                <button
                  type="button"
                  data-local-font-remove
                  title={`移除本地字体 ${entry.family}`}
                  onClick={() => removeFont(entry)}
                >
                  ×
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
