import { useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'
import {
  searchSubtitlesAndTranscripts,
  type SubtitleSearchScope,
} from '../../video/transcriptSearch'

export function SubtitleSearchDialog({ onClose }: { onClose: () => void }) {
  const project = useProjectStore((s) => s.project)
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<SubtitleSearchScope>('all')
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [fromSec, setFromSec] = useState('')
  const [toSec, setToSec] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const modalRef = useRef<HTMLDivElement | null>(null)
  useEscapeKey(true, onClose)
  useModalFocus(true, modalRef)
  const result = useMemo(
    () =>
      searchSubtitlesAndTranscripts(project, query, {
        scope,
        caseSensitive,
        ...(fromSec.trim() !== '' && Number.isFinite(Number(fromSec))
          ? { fromSec: Number(fromSec) }
          : {}),
        ...(toSec.trim() !== '' && Number.isFinite(Number(toSec))
          ? { toSec: Number(toSec) }
          : {}),
      }),
    [project, query, scope, caseSensitive, fromSec, toSec],
  )
  const subtitleCount = project.visualClips.filter((clip) => clip.kind === 'text').length
  const transcriptCount = (project.transcripts ?? []).reduce(
    (sum, doc) => sum + doc.segments.length,
    0,
  )

  const locate = (hit: (typeof result.hits)[number]) => {
    const store = useProjectStore.getState()
    if (hit.clipId && project.visualClips.some((clip) => clip.id === hit.clipId)) {
      store.selectVisualClip(hit.clipId)
    }
    store.setCurrentTime(Math.max(0, hit.startSec))
    setMessage(`已定位到 ${hit.startSec.toFixed(2)}s`)
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={modalRef}
        className="modal subtitle-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="本地字幕/转写搜索"
        data-subtitle-search-dialog
        onClick={(event) => event.stopPropagation()}
      >
        <div className="speech-workbench-head">
          <h3>本地字幕 / 转写搜索</h3>
          <button type="button" data-subtitle-search-close title="关闭本地搜索" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="pref-hint">
          在当前工程的字幕片段（含译文）与本地转写文档中查找关键词；纯本地内存搜索，不上传数据。当前字幕{' '}
          {subtitleCount} 条 / 转写片段 {transcriptCount} 条。
        </div>
        <div className="speech-workbench-grid">
          <label className="pref-check">
            <span>关键词</span>
            <input
              type="search"
              data-subtitle-search-input
              placeholder="输入字幕/转写关键词…"
              value={query}
              autoFocus
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <label className="pref-check">
            <span>范围</span>
            <select
              data-subtitle-search-scope
              value={scope}
              onChange={(event) => setScope(event.target.value as SubtitleSearchScope)}
            >
              <option value="all">全部（字幕 + 转写）</option>
              <option value="subtitles">仅字幕/文本片段</option>
              <option value="transcripts">仅转写文档</option>
            </select>
          </label>
          <label className="video-inspector-check">
            <input
              type="checkbox"
              data-subtitle-search-case
              checked={caseSensitive}
              onChange={(event) => setCaseSensitive(event.target.checked)}
            />
            <span>区分大小写</span>
          </label>
          <label className="pref-check">
            <span>起始时间（秒，可选）</span>
            <input
              type="number"
              data-subtitle-search-from
              min={0}
              step={0.1}
              placeholder="不限"
              value={fromSec}
              onChange={(event) => setFromSec(event.target.value)}
            />
          </label>
          <label className="pref-check">
            <span>结束时间（秒，可选）</span>
            <input
              type="number"
              data-subtitle-search-to
              min={0}
              step={0.1}
              placeholder="不限"
              value={toSec}
              onChange={(event) => setToSec(event.target.value)}
            />
          </label>
        </div>
        {message ? (
          <div className="pref-hint" data-subtitle-search-message role="status">
            {message}
          </div>
        ) : null}
        <div className="pref-hint" data-subtitle-search-summary>
          {result.query
            ? `找到 ${result.totalHits} 处匹配${result.truncated ? `（仅显示前 ${result.hits.length} 条）` : ''}`
            : '输入关键词开始本地搜索'}
        </div>
        <div className="subtitle-search-results" data-subtitle-search-results>
          {result.hits.map((hit) => (
            <div className="subtitle-search-hit" data-subtitle-search-result key={hit.id}>
              <div className="subtitle-search-hit-head">
                <strong>{hit.label}</strong>
                <span className="pref-hint">
                  {hit.startSec.toFixed(2)}s – {hit.endSec.toFixed(2)}s ·{' '}
                  {hit.field === 'transcript'
                    ? '转写'
                    : hit.field === 'translation'
                      ? '译文'
                      : '字幕'}
                </span>
                <button
                  type="button"
                  data-subtitle-search-locate
                  title="选中对应字幕片段并把播放头定位到命中时间"
                  onClick={() => locate(hit)}
                >
                  定位
                </button>
              </div>
              <div className="subtitle-search-hit-text">
                {hit.snippetBefore}
                <mark>{hit.snippetMatch}</mark>
                {hit.snippetAfter}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
