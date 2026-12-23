import { useEffect, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import {
  applyTextStylePresetToClip,
  applyTextStyleToAllTextClips,
  applyTextTemplateToClip,
  replaceTextClipContents,
  setTextClipContent,
  setTextClipMeta,
  setTextClipStyle,
  type VisualEditResult,
} from '../../video/timelineOps'
import {
  serializeTextStyleTemplatePackage,
  parseTextStyleTemplatePackage,
  TEXT_ANIMATION_PRESETS,
  TEXT_STYLE_PRESETS,
  getTextStylePreset,
  normalizeTextAnimation,
  normalizeTextStyle,
  type TextAlign,
  type TextAnimationPreset,
  type TextStyle,
  type TextVerticalAlign,
} from '../../video/textModel'
import { exportSubtitleFile } from '../../video/subtitleActions'
import { isFontLikelyAvailable } from '../../video/fontAvailability'
import type { VisualClip } from '../../video/model'
import { FontLibraryDialog } from './FontLibraryDialog'

function NumberInput(props: {
  field: keyof TextStyle
  label: string
  value: number
  min: number
  max: number
  step: number
  locked: boolean
  onCommit: (value: number) => void
}) {
  const [text, setText] = useState(String(props.value))
  useEffect(() => {
    setText(String(props.value))
  }, [props.value])
  return (
    <label className="video-inspector-field">
      <span>{props.label}</span>
      <input
        type="number"
        data-text-style={props.field}
        min={props.min}
        max={props.max}
        step={props.step}
        disabled={props.locked}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          const parsed = Number(text)
          if (text.trim() === '' || !Number.isFinite(parsed)) {
            setText(String(props.value))
            return
          }
          props.onCommit(parsed)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            setText(String(props.value))
            event.currentTarget.blur()
          }
        }}
      />
    </label>
  )
}

function RangeInput(props: {
  field: keyof TextStyle
  label: string
  value: number
  min: number
  max: number
  step: number
  locked: boolean
  format?: (value: number) => string
  onCommit: (value: number) => void
}) {
  return (
    <label className="video-inspector-field wide">
      <span>
        {props.label} {props.format ? props.format(props.value) : props.value.toFixed(2)}
      </span>
      <input
        type="range"
        data-text-style={props.field}
        min={props.min}
        max={props.max}
        step={props.step}
        disabled={props.locked}
        value={props.value}
        onChange={(event) => props.onCommit(Number(event.target.value))}
      />
    </label>
  )
}

export function TextClipInspector(props: {
  clip: VisualClip
  projectName: string
  locked: boolean
  onReport: (result: VisualEditResult | null) => void
}) {
  const { clip, locked, onReport } = props
  const text = clip.text
  const style = normalizeTextStyle(text?.style)
  const animation = normalizeTextAnimation(text?.animation)
  const fontMissing = !isFontLikelyAvailable(style.fontFamily)
  const [message, setMessage] = useState<string | null>(null)
  const [findText, setFindText] = useState('')
  const [replaceText, setReplaceText] = useState('')
  const [replaceResult, setReplaceResult] = useState<string | null>(null)
  const [fontLibraryOpen, setFontLibraryOpen] = useState(false)
  useEffect(() => {
    setMessage(null)
    setFindText('')
    setReplaceText('')
    setReplaceResult(null)
  }, [clip.id])

  if (!text) {
    return <div className="pref-hint">文本片段缺少文本数据</div>
  }

  const run = (
    operation: Parameters<ReturnType<typeof useProjectStore.getState>['runVisualTimelineOp']>[0],
    coalesceKey?: string,
  ) => {
    const result = useProjectStore
      .getState()
      .runVisualTimelineOp(operation, coalesceKey ? { coalesceKey } : undefined)
    if (result.changed) onReport(result)
    else if (result.warning) setMessage(result.warning)
    return result
  }
  const updateContent = (content: string) =>
    run(
      (timeline) => setTextClipContent(timeline, clip.id, content),
      `text-content:${clip.id}`,
    )
  const updateStyle = (patch: Partial<TextStyle>, key: string) =>
    run(
      (timeline) => setTextClipStyle(timeline, clip.id, patch),
      `text-style:${clip.id}:${key}`,
    )
  const updateMeta = (
    patch: {
      translation?: string
      showTranslation?: boolean
      keywords?: string
      keywordColor?: string
      animation?: { preset?: TextAnimationPreset; durationSec?: number }
    },
    key: string,
  ) =>
    run(
      (timeline) => setTextClipMeta(timeline, clip.id, patch),
      `text-meta:${clip.id}:${key}`,
    )
  const applyPreset = (presetId: string) => {
    const preset = getTextStylePreset(presetId)
    if (!preset) return
    run((timeline) => applyTextStylePresetToClip(timeline, clip.id, presetId))
  }

  return (
    <>
    <fieldset className="video-inspector-section" disabled={locked} data-text-inspector>
      <legend>文本 / 字幕</legend>
      {message ? (
        <div className="video-inspector-error" data-text-inspector-message role="status">
          {message}
        </div>
      ) : null}
      <div className="video-inspector-grid">
        <label className="video-inspector-field">
          <span>关键词高亮（逗号分隔）</span>
          <input
            type="text"
            data-text-keywords
            disabled={locked}
            value={text.keywords ?? ''}
            onChange={(event) => updateMeta({ keywords: event.target.value }, 'keywords')}
          />
        </label>
        <label className="video-inspector-field">
          <span>关键词颜色</span>
          <input
            type="color"
            data-text-keyword-color
            disabled={locked}
            value={text.keywordColor ?? '#ffe45c'}
            onChange={(event) => updateMeta({ keywordColor: event.target.value }, 'keyword-color')}
          />
        </label>
      </div>
      <label className="video-inspector-field wide">
        <span>字幕文本（支持换行）</span>
        <textarea
          className="video-text-content"
          data-text-content
          rows={3}
          disabled={locked}
          value={text.content}
          onChange={(event) => updateContent(event.target.value)}
        />
      </label>
      {fontMissing ? (
        <div className="video-inspector-warning" data-text-font-warning>
          字体“{style.fontFamily.split(',')[0]?.trim()}”可能未安装，预览/导出将回退到系统字体
        </div>
      ) : null}
      <div className="video-inspector-grid">
        <label className="video-inspector-field">
          <span>入场动画</span>
          <select
            data-text-animation-preset
            disabled={locked}
            value={animation.preset}
            onChange={(event) =>
              updateMeta(
                { animation: { preset: event.target.value as TextAnimationPreset } },
                'animation-preset',
              )
            }
          >
            {TEXT_ANIMATION_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
        </label>
        <label className="video-inspector-field">
          <span>动画时长（秒）</span>
          <input
            type="number"
            data-text-animation-duration
            min={0.1}
            max={10}
            step={0.1}
            disabled={locked || animation.preset === 'none'}
            value={animation.durationSec}
            onChange={(event) =>
              updateMeta(
                { animation: { durationSec: Number(event.target.value) } },
                'animation-duration',
              )
            }
          />
        </label>
      </div>
      <label className="video-inspector-field wide">
        <span>手动双语译文（可选；不依赖翻译服务）</span>
        <textarea
          className="video-text-content"
          data-text-translation
          rows={2}
          disabled={locked}
          value={text.translation ?? ''}
          onChange={(event) => updateMeta({ translation: event.target.value }, 'translation')}
        />
      </label>
      <label className="video-inspector-check">
        <input
          type="checkbox"
          data-text-show-translation
          disabled={locked}
          checked={text.showTranslation === true}
          onChange={(event) =>
            updateMeta({ showTranslation: event.target.checked }, 'show-translation')
          }
        />
        <span>显示/导出双语译文（副行）</span>
      </label>
      <label className="video-inspector-field wide">
        <span>样式预设</span>
        <select
          data-text-style-preset
          disabled={locked}
          value="custom"
          onChange={(event) => {
            if (event.target.value === 'custom') return
            applyPreset(event.target.value)
            event.target.value = 'custom'
          }}
        >
          <option value="custom">自定义</option>
          {TEXT_STYLE_PRESETS.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {preset.label}
            </option>
          ))}
        </select>
      </label>
      <div className="video-inspector-grid">
        <label className="video-inspector-field">
          <span>字体</span>
          <input
            type="text"
            data-text-style="fontFamily"
            disabled={locked}
            value={style.fontFamily}
            onChange={(event) => updateStyle({ fontFamily: event.target.value }, 'fontFamily')}
          />
        </label>
        <NumberInput
          field="fontSize"
          label="字号"
          value={style.fontSize}
          min={6}
          max={400}
          step={1}
          locked={locked}
          onCommit={(value) => updateStyle({ fontSize: value }, 'fontSize')}
        />
        <label className="video-inspector-field">
          <span>字重</span>
          <select
            data-text-style="fontWeight"
            disabled={locked}
            value={style.fontWeight}
            onChange={(event) =>
              updateStyle({ fontWeight: event.target.value as 'normal' | 'bold' }, 'fontWeight')
            }
          >
            <option value="normal">常规</option>
            <option value="bold">粗体</option>
          </select>
        </label>
        <label className="video-inspector-check">
          <input
            type="checkbox"
            data-text-style="italic"
            disabled={locked}
            checked={style.italic}
            onChange={(event) => updateStyle({ italic: event.target.checked }, 'italic')}
          />
          <span>斜体</span>
        </label>
        <label className="video-inspector-field">
          <span>文字颜色</span>
          <input
            type="color"
            data-text-style="color"
            disabled={locked}
            value={style.color}
            onChange={(event) => updateStyle({ color: event.target.value }, 'color')}
          />
        </label>
        <label className="video-inspector-field">
          <span>背景颜色</span>
          <input
            type="color"
            data-text-style="backgroundColor"
            disabled={locked}
            value={style.backgroundColor}
            onChange={(event) => updateStyle({ backgroundColor: event.target.value }, 'backgroundColor')}
          />
        </label>
      </div>
      <RangeInput
        field="backgroundOpacity"
        label="背景不透明度"
        value={style.backgroundOpacity}
        min={0}
        max={1}
        step={0.01}
        locked={locked}
        format={(v) => `${Math.round(v * 100)}%`}
        onCommit={(value) => updateStyle({ backgroundOpacity: value }, 'backgroundOpacity')}
      />
      <div className="video-inspector-grid">
        <label className="video-inspector-field">
          <span>描边颜色</span>
          <input
            type="color"
            data-text-style="outlineColor"
            disabled={locked}
            value={style.outlineColor}
            onChange={(event) => updateStyle({ outlineColor: event.target.value }, 'outlineColor')}
          />
        </label>
        <label className="video-inspector-check">
          <input
            type="checkbox"
            data-text-style="shadow"
            disabled={locked}
            checked={style.shadow}
            onChange={(event) => updateStyle({ shadow: event.target.checked }, 'shadow')}
          />
          <span>阴影</span>
        </label>
        <label className="video-inspector-field">
          <span>阴影颜色</span>
          <input
            type="color"
            data-text-style="shadowColor"
            disabled={locked}
            value={style.shadowColor}
            onChange={(event) => updateStyle({ shadowColor: event.target.value }, 'shadowColor')}
          />
        </label>
      </div>
      <RangeInput
        field="outlineWidth"
        label="描边宽度"
        value={style.outlineWidth}
        min={0}
        max={16}
        step={0.5}
        locked={locked}
        format={(v) => `${v.toFixed(1)} px`}
        onCommit={(value) => updateStyle({ outlineWidth: value }, 'outlineWidth')}
      />
      <RangeInput
        field="shadowBlur"
        label="阴影模糊"
        value={style.shadowBlur}
        min={0}
        max={32}
        step={0.5}
        locked={locked}
        format={(v) => `${v.toFixed(1)} px`}
        onCommit={(value) => updateStyle({ shadowBlur: value }, 'shadowBlur')}
      />
      <div className="video-inspector-grid">
        <label className="video-inspector-field">
          <span>水平对齐</span>
          <select
            data-text-style="align"
            disabled={locked}
            value={style.align}
            onChange={(event) => updateStyle({ align: event.target.value as TextAlign }, 'align')}
          >
            <option value="left">左对齐</option>
            <option value="center">居中</option>
            <option value="right">右对齐</option>
          </select>
        </label>
        <label className="video-inspector-field">
          <span>垂直对齐</span>
          <select
            data-text-style="verticalAlign"
            disabled={locked}
            value={style.verticalAlign}
            onChange={(event) =>
              updateStyle(
                { verticalAlign: event.target.value as TextVerticalAlign },
                'verticalAlign',
              )
            }
          >
            <option value="top">顶部</option>
            <option value="middle">中部</option>
            <option value="bottom">底部</option>
          </select>
        </label>
        <RangeInput
          field="lineHeight"
          label="行距"
          value={style.lineHeight}
          min={0.8}
          max={3}
          step={0.05}
          locked={locked}
          onCommit={(value) => updateStyle({ lineHeight: value }, 'lineHeight')}
        />
        <RangeInput
          field="letterSpacing"
          label="字间距"
          value={style.letterSpacing}
          min={-2}
          max={20}
          step={0.5}
          locked={locked}
          format={(v) => `${v.toFixed(1)} px`}
          onCommit={(value) => updateStyle({ letterSpacing: value }, 'letterSpacing')}
        />
        <RangeInput
          field="padding"
          label="内边距"
          value={style.padding}
          min={0}
          max={80}
          step={1}
          locked={locked}
          format={(v) => `${Math.round(v)} px`}
          onCommit={(value) => updateStyle({ padding: value }, 'padding')}
        />
        <RangeInput
          field="boxWidth"
          label="文本框宽度"
          value={style.boxWidth}
          min={0.1}
          max={1}
          step={0.01}
          locked={locked}
          format={(v) => `${Math.round(v * 100)}%`}
          onCommit={(value) => updateStyle({ boxWidth: value }, 'boxWidth')}
        />
        <RangeInput
          field="safeMargin"
          label="安全区边距"
          value={style.safeMargin}
          min={0}
          max={0.25}
          step={0.005}
          locked={locked}
          format={(v) => `${Math.round(v * 100)}%`}
          onCommit={(value) => updateStyle({ safeMargin: value }, 'safeMargin')}
        />
      </div>
      <div className="video-inspector-grid" data-text-replace-row>
        <label className="video-inspector-field">
          <span>查找全部字幕</span>
          <input
            type="text"
            data-text-find
            disabled={locked}
            value={findText}
            onChange={(event) => setFindText(event.target.value)}
          />
        </label>
        <label className="video-inspector-field">
          <span>替换为</span>
          <input
            type="text"
            data-text-replace
            disabled={locked}
            value={replaceText}
            onChange={(event) => setReplaceText(event.target.value)}
          />
        </label>
        <button
          type="button"
          data-text-replace-all
          title="在全部未锁定文本/字幕片段中查找并替换（单事务可撤销）"
          disabled={locked || !findText}
          onClick={() => {
            const result = run((timeline) =>
              replaceTextClipContents(timeline, findText, replaceText, { caseSensitive: true }),
            )
            if (result.changed) {
              setReplaceResult(`已替换 ${result.affectedClipIds.length} 个文本片段`)
              setMessage(result.warning ?? null)
            } else {
              setReplaceResult(result.warning ?? '未找到匹配文本')
            }
          }}
        >
          全部替换
        </button>
      </div>
      {replaceResult ? (
        <div className="pref-hint" data-text-replace-result role="status">
          {replaceResult}
        </div>
      ) : null}
      <div className="video-inspector-buttons">
        <button
          type="button"
          data-text-apply-all
          disabled={locked}
          title="将当前文本样式批量应用到全部文本/字幕片段（单事务可撤销）"
          onClick={() => {
            const result = useProjectStore
              .getState()
              .runVisualTimelineOp((timeline) =>
                applyTextStyleToAllTextClips(timeline, clip.id),
              )
            if (result.changed) {
              onReport(result)
              setMessage(`已批量应用到 ${result.affectedClipIds.length} 个文本片段`)
            } else {
              setMessage(result.warning ?? '没有可应用样式的文本片段')
            }
          }}
        >
          批量应用到全部字幕
        </button>
        <button
          type="button"
          data-text-open-font-library
          title="打开本地字体库（登记本地字体文件并应用到当前字幕）"
          onClick={() => setFontLibraryOpen(true)}
        >
          本地字体库…
        </button>
        <button
          type="button"
          data-text-export-template
          title="将当前字幕样式/动画/关键词规则导出为本地样式模板包 JSON"
          onClick={async () => {
            const api = window.mondo
            if (!api?.saveJsonDialog || !api.writeFile) {
              setMessage('样式模板导出服务不可用')
              return
            }
            try {
              const picked = await api.saveJsonDialog(`${clip.name || 'subtitle'}-template.json`)
              if (!picked) return
              const target = picked.toLowerCase().endsWith('.json') ? picked : `${picked}.json`
              const content = serializeTextStyleTemplatePackage([
                {
                  name: clip.name || '字幕样式',
                  style,
                  animation,
                  keywords: text.keywords ?? '',
                  keywordColor: text.keywordColor ?? '#ffe45c',
                },
              ])
              const written = await api.writeFile(target, content)
              setMessage(written ? `已导出样式模板：${target}` : '导出样式模板失败')
            } catch (err) {
              setMessage(`导出样式模板失败：${err instanceof Error ? err.message : String(err)}`)
            }
          }}
        >
          导出样式模板
        </button>
        <button
          type="button"
          data-text-import-template
          title="导入本地字幕样式模板包 JSON 并应用到当前字幕（单事务可撤销）"
          onClick={async () => {
            const api = window.mondo
            if (!api?.openJsonDialog) {
              setMessage('样式模板导入服务不可用')
              return
            }
            try {
              const picked = await api.openJsonDialog()
              if (!picked) return
              const parsed = parseTextStyleTemplatePackage(picked.content)
              if (!parsed.ok || parsed.templates.length === 0) {
                setMessage(parsed.error ?? '样式模板包无效')
                return
              }
              const template = parsed.templates[0]!
              const result = run((timeline) => applyTextTemplateToClip(timeline, clip.id, template))
              if (result.changed) {
                setMessage(
                  `已应用样式模板：${template.name}${
                    parsed.templates.length > 1 ? `（仅首个，共 ${parsed.templates.length} 个）` : ''
                  }`,
                )
              }
            } catch (err) {
              setMessage(`导入样式模板失败：${err instanceof Error ? err.message : String(err)}`)
            }
          }}
        >
          导入样式模板
        </button>
        <button
          type="button"
          data-text-synthesize
          title="用 TTS 将当前字幕文本合成为配音（先试听再入轨）"
          disabled={locked}
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent('mondo:openSpeechWorkbench', {
                detail: { mode: 'tts', textClipId: clip.id },
              }),
            )
          }
        >
          生成配音…
        </button>
        <button
          type="button"
          data-text-export-srt
          title="将时间线中的文本/字幕片段导出为 SRT 文件"
          onClick={() => void exportSubtitleFile('srt')}
        >
          导出 SRT
        </button>
        <button
          type="button"
          data-text-export-vtt
          title="将时间线中的文本/字幕片段导出为 WebVTT 文件"
          onClick={() => void exportSubtitleFile('vtt')}
        >
          导出 VTT
        </button>
      </div>
      <div className="pref-hint">
        字幕导出按时间线文本片段排序；样式预设与批量应用均写入 schema v14 工程并支持撤销。
      </div>
    </fieldset>
    {fontLibraryOpen ? (
      <FontLibraryDialog onClose={() => setFontLibraryOpen(false)} />
    ) : null}
    </>
  )
}
