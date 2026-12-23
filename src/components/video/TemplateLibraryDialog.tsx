import { useMemo, useRef, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { notifyError, notifySuccess } from '../../state/notificationStore'
import { useEscapeKey } from '../useEscapeKey'
import { useModalFocus } from '../useModalFocus'
import {
  addEffectPresetToLibrary,
  addSubtitleTemplateToLibrary,
  loadTemplateLibrary,
  mergeTemplateLibraries,
  parseLocalTemplatePack,
  saveTemplateLibrary,
  serializeLocalTemplatePack,
  type LocalTemplateLibrary,
} from '../../video/localTemplatePack'
import { applyTextTemplateToClip, applyVisualEffectPreset } from '../../video/timelineOps'
import type { TextStyleTemplate } from '../../video/textModel'
import type { VisualEffectPreset } from '../../video/visualPresetPackage'

export function TemplateLibraryDialog({ onClose }: { onClose: () => void }) {
  const project = useProjectStore((s) => s.project)
  const visualSelection = useProjectStore((s) => s.visualSelection)
  const [library, setLibrary] = useState<LocalTemplateLibrary>(() => loadTemplateLibrary())
  const [message, setMessage] = useState<string | null>(null)
  const modalRef = useRef<HTMLDivElement | null>(null)
  useEscapeKey(true, onClose)
  useModalFocus(true, modalRef)

  const clipId = visualSelection.currentClipId ?? visualSelection.clipIds[0] ?? null
  const clip = useMemo(
    () => (clipId ? project.visualClips.find((item) => item.id === clipId) ?? null : null),
    [project.visualClips, clipId],
  )
  const updateLibrary = (next: LocalTemplateLibrary) => {
    setLibrary(next)
    saveTemplateLibrary(next)
  }

  const captureSubtitle = () => {
    if (!clip || clip.kind !== 'text' || !clip.text) {
      setMessage('请先选择一个文本/字幕片段')
      return
    }
    const template: TextStyleTemplate = {
      name: clip.name || clip.text.content.slice(0, 24) || '字幕样式',
      style: clip.text.style,
      animation: clip.text.animation,
      keywords: clip.text.keywords ?? '',
      keywordColor: clip.text.keywordColor ?? '#ffe45c',
    }
    const next = addSubtitleTemplateToLibrary(library, template)
    if (next === library) {
      setMessage('该字幕样式模板已存在于本地库')
      return
    }
    updateLibrary(next)
    setMessage(`已保存字幕样式模板：${template.name}`)
  }

  const captureEffect = () => {
    if (!clip || clip.kind === 'text' || clip.kind === 'adjustment') {
      setMessage('请先选择一个视频/图片/复合片段')
      return
    }
    const hasEffect =
      clip.filters !== undefined ||
      clip.colorGrading !== undefined ||
      clip.transition !== undefined ||
      clip.mask !== undefined ||
      (clip.extraMasks?.length ?? 0) > 0
    if (!hasEffect) {
      setMessage('当前片段尚未设置滤镜/调色/转场/蒙版，无法保存效果预设')
      return
    }
    const preset: VisualEffectPreset = {
      name: `${clip.name || '视频'}效果`,
      ...(clip.filters ? { filters: clip.filters } : {}),
      ...(clip.colorGrading ? { colorGrading: clip.colorGrading } : {}),
      ...(clip.transition ? { transition: clip.transition } : {}),
      ...(clip.mask ? { mask: clip.mask } : {}),
      ...(clip.extraMasks ? { extraMasks: clip.extraMasks } : {}),
    }
    const next = addEffectPresetToLibrary(library, preset)
    if (next === library) {
      setMessage('该效果预设已存在于本地库')
      return
    }
    updateLibrary(next)
    setMessage(`已保存效果预设：${preset.name}`)
  }

  const applySubtitle = (template: TextStyleTemplate) => {
    if (!clip || clip.kind !== 'text') {
      setMessage('请先选择要应用字幕样式模板的文本/字幕片段')
      return
    }
    const result = useProjectStore
      .getState()
      .runVisualTimelineOp((timeline) => applyTextTemplateToClip(timeline, clip.id, template))
    setMessage(result.changed ? `已应用字幕模板：${template.name}` : result.warning ?? '模板未产生变化')
  }

  const applyEffect = (preset: VisualEffectPreset) => {
    if (!clip || clip.kind === 'text') {
      setMessage('请先选择要应用效果预设的视频/图片/复合片段')
      return
    }
    const result = useProjectStore
      .getState()
      .runVisualTimelineOp((timeline) => applyVisualEffectPreset(timeline, clip.id, preset))
    setMessage(result.changed ? `已应用效果预设：${preset.name}` : result.warning ?? '预设未产生变化')
  }

  const exportPack = async () => {
    const api = window.mondo
    if (!api?.saveJsonDialog || !api.writeFile) {
      setMessage('模板导出服务不可用')
      return
    }
    if (library.subtitleTemplates.length === 0 && library.effectPresets.length === 0) {
      setMessage('本地模板库为空，无法导出')
      return
    }
    try {
      const picked = await api.saveJsonDialog('mondo-local-templates.json')
      if (!picked) return
      const target = picked.toLowerCase().endsWith('.json') ? picked : `${picked}.json`
      const content = serializeLocalTemplatePack({
        name: 'Mondo 本地模板包',
        subtitleTemplates: library.subtitleTemplates,
        effectPresets: library.effectPresets,
      })
      const written = await api.writeFile(target, content)
      if (!written) {
        setMessage('导出本地模板包失败：写入文件失败')
        notifyError('导出本地模板包失败', '写入文件失败')
        return
      }
      setMessage(
        `已导出本地模板包：${target}（字幕 ${library.subtitleTemplates.length} / 效果 ${library.effectPresets.length}）`,
      )
      notifySuccess('已导出本地模板包', target)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      setMessage(error)
      notifyError('导出本地模板包失败', error)
    }
  }

  const importPack = async () => {
    const api = window.mondo
    if (!api?.openJsonDialog) {
      setMessage('模板导入服务不可用')
      return
    }
    try {
      const picked = await api.openJsonDialog()
      if (!picked) return
      const parsed = parseLocalTemplatePack(picked.content)
      if (!parsed.ok || !parsed.pack) {
        const error = parsed.error ?? '本地模板包无效'
        setMessage(error)
        notifyError('导入本地模板包失败', error)
        return
      }
      const merged = mergeTemplateLibraries(library, parsed.pack)
      updateLibrary(merged)
      const addedSubtitles = merged.subtitleTemplates.length - library.subtitleTemplates.length
      const addedEffects = merged.effectPresets.length - library.effectPresets.length
      const text = `已导入模板包：${parsed.pack.name}（新增字幕 ${addedSubtitles} / 效果 ${addedEffects}）`
      setMessage(text)
      notifySuccess('已导入本地模板包', text)
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      setMessage(error)
      notifyError('导入本地模板包失败', error)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        ref={modalRef}
        className="modal template-library-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="本地模板库"
        data-template-library-dialog
        onClick={(event) => event.stopPropagation()}
      >
        <div className="speech-workbench-head">
          <h3>本地模板库 / 模板包</h3>
          <button type="button" data-template-close title="关闭本地模板库" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="pref-hint">
          离线保存/复用字幕样式模板与视频效果预设（滤镜/调色/转场/蒙版）；模板库存于本地浏览器存储，可导出为单个 JSON
          模板包迁移。当前选中片段：{clip ? `${clip.name}（${clip.kind}）` : '无'}
        </div>
        <div className="speech-workbench-actions">
          <button
            type="button"
            data-template-capture-subtitle
            title="将当前选中文本/字幕片段的样式保存到本地模板库"
            onClick={captureSubtitle}
          >
            保存当前字幕样式
          </button>
          <button
            type="button"
            data-template-capture-effect
            title="将当前选中视频/图片/复合片段的滤镜/调色/转场/蒙版保存为效果预设"
            onClick={captureEffect}
          >
            保存当前片段效果
          </button>
          <button
            type="button"
            data-template-export
            title="导出本地模板库为 JSON 模板包"
            onClick={() => void exportPack()}
          >
            导出模板包
          </button>
          <button
            type="button"
            data-template-import
            title="导入本地模板包 JSON 并合并到模板库（不自动应用到片段）"
            onClick={() => void importPack()}
          >
            导入模板包
          </button>
        </div>
        {message ? (
          <div className="pref-hint" data-template-status role="status">
            {message}
          </div>
        ) : null}
        <div className="template-library-layout">
          <div data-template-subtitles>
            <div className="grading-subhead">字幕样式模板（{library.subtitleTemplates.length}）</div>
            {library.subtitleTemplates.length === 0 ? (
              <div className="pref-hint">暂无字幕样式模板。</div>
            ) : (
              library.subtitleTemplates.map((template, index) => (
                <div className="template-library-row" data-template-subtitle-item key={`${template.name}-${index}`}>
                  <span>{template.name}</span>
                  <span className="pref-hint">
                    {template.style.fontSize ? `${template.style.fontSize}px` : ''}{' '}
                    {template.style.color ?? ''}
                  </span>
                  <button
                    type="button"
                    data-template-apply-subtitle
                    title="将模板应用到当前选中的文本/字幕片段（单事务可撤销）"
                    onClick={() => applySubtitle(template)}
                  >
                    应用
                  </button>
                  <button
                    type="button"
                    data-template-remove-subtitle
                    title="从本地模板库移除该字幕样式模板"
                    onClick={() =>
                      updateLibrary({
                        ...library,
                        subtitleTemplates: library.subtitleTemplates.filter((_, i) => i !== index),
                      })
                    }
                  >
                    ×
                  </button>
                </div>
              ))
            )}
          </div>
          <div data-template-effects>
            <div className="grading-subhead">视频效果预设（{library.effectPresets.length}）</div>
            {library.effectPresets.length === 0 ? (
              <div className="pref-hint">暂无效果预设。</div>
            ) : (
              library.effectPresets.map((preset, index) => (
                <div className="template-library-row" data-template-effect-item key={`${preset.name}-${index}`}>
                  <span>{preset.name}</span>
                  <span className="pref-hint">
                    {[
                      preset.filters ? '滤镜' : '',
                      preset.colorGrading ? '调色' : '',
                      preset.transition ? '转场' : '',
                      preset.mask || preset.extraMasks ? '蒙版' : '',
                    ]
                      .filter(Boolean)
                      .join(' / ')}
                  </span>
                  <button
                    type="button"
                    data-template-apply-effect
                    title="将效果预设应用到当前选中的视频/图片/复合片段（单事务可撤销）"
                    onClick={() => applyEffect(preset)}
                  >
                    应用
                  </button>
                  <button
                    type="button"
                    data-template-remove-effect
                    title="从本地模板库移除该效果预设"
                    onClick={() =>
                      updateLibrary({
                        ...library,
                        effectPresets: library.effectPresets.filter((_, i) => i !== index),
                      })
                    }
                  >
                    ×
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
