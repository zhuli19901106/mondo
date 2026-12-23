import { useEffect, useRef, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { useNotificationStore } from '../state/notificationStore'
import { mediaDisplayName, type MediaRefSummary } from '../project/mediaModel'
import { useEscapeKey } from './useEscapeKey'
import { useModalFocus } from './useModalFocus'

// R1-A：缺失媒体清单与手动重链对话框。
export function MissingMediaDialog() {
  const [open, setOpen] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const modalRef = useRef<HTMLDivElement>(null)
  const missingMedia = useProjectStore((state) => state.missingMedia)

  useEffect(() => {
    const onOpen = () => {
      useProjectStore.getState().refreshMissingMedia()
      setError(null)
      setBusyId(null)
      setOpen(true)
    }
    window.addEventListener('mondo:openMissingMedia', onOpen)
    return () => window.removeEventListener('mondo:openMissingMedia', onOpen)
  }, [])

  useEscapeKey(open, () => {
    if (!busyId) setOpen(false)
  })
  useModalFocus(open, modalRef)

  if (!open) return null

  const relink = async (entry: MediaRefSummary) => {
    if (busyId) return
    const isVisual = entry.kind === 'video' || entry.kind === 'image'
    const meta = isVisual
      ? (await window.mondo.openVisualFiles(entry.kind as 'video' | 'image'))[0] ?? null
      : await window.mondo.openWav()
    if (!meta) return
    setBusyId(entry.mediaId)
    setError(null)
    const result = await useProjectStore
      .getState()
      .relinkMissingMedia(entry.mediaId, meta.filePath, meta.fileName)
    setBusyId(null)
    if (!result.ok) {
      setError(result.error ?? '重新链接失败')
      return
    }
    useNotificationStore.getState().notify({
      kind: 'success',
      message: `已重新链接媒体：${mediaDisplayName(entry)}`,
      detail: isVisual
        ? `${result.clipIds?.length ?? 0} 个视觉片段已恢复画面（保存工程时写回工程 media）`
        : `${result.clipIds?.length ?? 0} 个片段已恢复声音（保存工程写回媒体）`,
    })
  }

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!busyId) setOpen(false)
      }}
    >
      <div
        className="modal missing-media-modal"
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-label="重新链接缺失媒体"
        data-missing-media-dialog
        onClick={(e) => e.stopPropagation()}
      >
        <h3>重新链接缺失媒体</h3>
        {missingMedia.length === 0 ? (
          <p className="pref-hint" data-missing-media-empty>
            当前工程没有缺失媒体。
          </p>
        ) : (
          <>
            <p className="pref-hint">
              以下媒体文件缺失；选择替换文件后，所有引用片段将恢复画面/声音（音频保留片段位置与偏移，视觉保留画面变换）。
              {missingMedia.some((entry) => entry.kind === 'video' || entry.kind === 'image')
                ? ' 视觉媒体重链后请保存工程以写回工程 media 目录。'
                : ''}
            </p>
            <ul className="missing-media-list" data-missing-media-list>
              {missingMedia.map((entry) => (
                <li
                  key={entry.mediaId}
                  className="missing-media-row"
                  data-missing-media={entry.mediaId}
                >
                  <div>
                    <strong data-missing-media-name>{mediaDisplayName(entry)}</strong>
                    <span className="pref-hint" data-missing-media-kind={entry.kind ?? 'audio'}>
                      {' '}
                      {entry.mediaId} · {entry.clipIds.length} 个片段
                      {entry.kind === 'video'
                        ? ' · 视频'
                        : entry.kind === 'image'
                          ? ' · 图片'
                          : ' · 音频'}
                    </span>
                  </div>
                  <button
                    data-missing-media-relink={entry.mediaId}
                    disabled={Boolean(busyId)}
                    onClick={() => void relink(entry)}
                  >
                    {busyId === entry.mediaId ? '载入中…' : '重新链接…'}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {error && (
          <p className="modal-error" role="alert" data-missing-media-error>
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button
            data-missing-media-close
            disabled={Boolean(busyId)}
            onClick={() => setOpen(false)}
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}
