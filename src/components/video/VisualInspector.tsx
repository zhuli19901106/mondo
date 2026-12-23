import { useEffect, useState } from 'react'
import { useProjectStore } from '../../state/projectStore'
import { useVisualAudioExtractionStore } from '../../state/visualAudioExtractionStore'
import { VisualAdvancedInspector } from './VisualAdvancedInspector'
import { ColorGradingPanel } from './ColorGradingPanel'
import { TextClipInspector } from './TextClipInspector'
import { PrecompEditorModal } from './PrecompEditorModal'
import { resetVisualClipTransform, setVisualClipAudio, setVisualClipTransform } from '../../video/timelineOps'
import { slipVisualClip } from '../../video/timelineOps'
import type { VisualClip } from '../../video/model'
import type { VisualEditResult } from '../../video/timelineOps'

function formatNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000)
}

function NumberField(props: {
  label: string
  field: string
  value: number
  step?: number
  min?: number
  max?: number
  onCommit: (value: number) => void
}) {
  const [text, setText] = useState(formatNumber(props.value))
  useEffect(() => {
    setText(formatNumber(props.value))
  }, [props.value])
  const revert = () => setText(formatNumber(props.value))
  return (
    <label className="video-inspector-field">
      <span>{props.label}</span>
      <input
        type="number"
        data-video-field={props.field}
        title={props.label}
        value={text}
        step={props.step ?? 1}
        min={props.min}
        max={props.max}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          const parsed = Number(text)
          if (text.trim() === '' || !Number.isFinite(parsed)) {
            revert()
            return
          }
          props.onCommit(parsed)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.currentTarget.blur()
          } else if (event.key === 'Escape') {
            revert()
            event.currentTarget.blur()
          }
        }}
      />
    </label>
  )
}

export function VisualInspector() {
  const project = useProjectStore((s) => s.project)
  const visualSelection = useProjectStore((s) => s.visualSelection)
  const mediaRuntime = useProjectStore((s) => s.visualMediaRuntime)
  const currentTime = useProjectStore((s) => s.currentTime)
  const clipId = visualSelection.currentClipId ?? visualSelection.clipIds[0] ?? null
  const clip = clipId ? project.visualClips.find((item) => item.id === clipId) ?? null : null
  const track = clip ? project.visualTracks.find((item) => item.id === clip.trackId) ?? null : null
  const media = clip ? project.media?.[clip.mediaId] ?? null : null
  const precomp =
    clip?.kind === 'compound' && clip.precompId
      ? (project.precomps ?? []).find((item) => item.id === clip.precompId) ?? null
      : null
  const runtime = clip ? mediaRuntime[clip.mediaId] : undefined
  const [message, setMessage] = useState<string | null>(null)
  const [precompEditorOpen, setPrecompEditorOpen] = useState<string | null>(null)
  const [extractMode, setExtractMode] = useState<'split-independent' | 'linked-copy' | 'audio-only'>(
    'split-independent',
  )
  const [targetTrackId, setTargetTrackId] = useState('')
  const extractBusy = useVisualAudioExtractionStore((s) => s.busy)
  const extractClipId = useVisualAudioExtractionStore((s) => s.clipId)
  const extractMessage = useVisualAudioExtractionStore((s) => s.message)
  const extractMessageKind = useVisualAudioExtractionStore((s) => s.messageKind)
  const startExtract = useVisualAudioExtractionStore((s) => s.start)
  const clearExtractMessage = useVisualAudioExtractionStore((s) => s.clearMessage)

  useEffect(() => {
    clearExtractMessage()
    setTargetTrackId('')
    setExtractMode('split-independent')
    setMessage(null)
  }, [clipId, clearExtractMessage])

  useEffect(() => {
    if (targetTrackId && !project.tracks.some((item) => item.id === targetTrackId && item.kind === 'audio')) {
      setTargetTrackId('')
    }
  }, [project.tracks, targetTrackId])

  if (!clip) {
    return (
      <aside className="video-inspector" data-video-inspector>
        <div className="video-panel-title">检查器</div>
        <div className="video-inspector-empty" data-video-inspector-empty>
          选择时间线中的视频或图片片段以调整画面参数。
        </div>
      </aside>
    )
  }

  const locked = clip.locked === true || track?.locked === true
  const linkedAudioClip = clip.linkedAudioClipId
    ? project.clips.find((item) => item.id === clip.linkedAudioClipId) ?? null
    : null

  const report = (result: VisualEditResult | null) => {
    if (!result) return
    if (result.changed) {
      setMessage(result.warning ?? null)
    } else if (result.warning && result.warning !== '画面参数未变化') {
      setMessage(result.warning)
    }
  }

  const updateTransform = (patch: Parameters<typeof setVisualClipTransform>[2], key: string) => {
    const store = useProjectStore.getState()
    report(
      store.runVisualTimelineOp((timeline) => setVisualClipTransform(timeline, clip.id, patch), {
        coalesceKey: `transform:${clip.id}:${key}`,
      }),
    )
  }

  const updateAudio = (patch: Parameters<typeof setVisualClipAudio>[2], key: string) => {
    const store = useProjectStore.getState()
    report(
      store.runVisualTimelineOp((timeline) => setVisualClipAudio(timeline, clip.id, patch), {
        coalesceKey: `audio:${clip.id}:${key}`,
      }),
    )
  }

  const handleExtract = async () => {
    if (!clip || extractBusy) return
    setMessage(null)
    await startExtract(clip.id, {
      mode: extractMode,
      targetTrackId: targetTrackId || null,
    })
  }

  const extractMessageForClip = extractClipId === clip.id ? extractMessage : null
  const audioTracks = project.tracks.filter((track) => track.kind === 'audio')
  const transform = clip.transform
  const info =
    clip.kind === 'compound'
      ? precomp
        ? `复合片段 · ${precomp.name} · ${precomp.clips.length} 个内部片段 · ${clip.duration.toFixed(2)}s`
        : '复合片段 · 预合成引用缺失'
      : clip.kind === 'adjustment'
      ? `调整层（作用于下方画面） · ${clip.duration.toFixed(2)}s`
      : clip.kind === 'text'
        ? `文本/字幕 · ${clip.duration.toFixed(2)}s`
        : media
        ? media.kind === 'video' && media.video
          ? `视频 · ${media.video.width}×${media.video.height} · ${media.duration.toFixed(2)}s`
          : media.kind === 'image' && media.image
            ? `图片 · ${media.image.width}×${media.image.height}`
            : media.kind
        : '媒体元数据缺失'

  return (
    <aside className="video-inspector" data-video-inspector data-inspected-clip-id={clip.id}>
      <div className="video-panel-title">
        检查器 ·{' '}
        {clip.kind === 'video'
          ? '视频'
          : clip.kind === 'text'
            ? '文本/字幕'
            : clip.kind === 'adjustment'
              ? '调整层'
              : clip.kind === 'compound'
                ? '复合片段'
                : '图片'}
      </div>
      <div className="video-inspector-clip-name" title={clip.name}>
        {clip.name}
      </div>
      <div className="video-inspector-info" data-video-inspector-info>
        {info}
        {clip.kind !== 'compound' && media?.storage === 'linked' ? ' · 链接媒体' : ''}
        {clip.kind !== 'compound' ? ' · 受管媒体' : ''}
      </div>
      {clip.kind === 'compound' ? (
        <div className="video-mask-combination">
          {precomp ? (
            <button
              type="button"
              data-video-open-precomp
              title="打开复合片段内部编辑器（内部片段/文本/变换可单事务撤销）"
              onClick={() => setPrecompEditorOpen(precomp.id)}
            >
              编辑复合片段…
            </button>
          ) : (
            <div className="video-inspector-warning" data-video-precomp-missing>
              复合片段引用的预合成缺失或存在循环引用；预览/导出将安全报错而不崩溃。
            </div>
          )}
        </div>
      ) : null}
      {clip.kind !== 'text' && clip.kind !== 'adjustment' && clip.kind !== 'compound' && !runtime?.url ? (
        <div className="video-inspector-warning" data-video-inspector-missing>
          媒体运行时路径不可用，预览可能显示占位；请重新导入或稍后从已保存工程加载。
        </div>
      ) : null}
      {locked ? (
        <div className="video-inspector-warning" data-video-inspector-locked>
          片段或所在轨道已锁定，画面与音频参数不可修改。
        </div>
      ) : null}
      {message ? (
        <div className="video-inspector-error" data-video-inspector-message role="status">
          {message}
        </div>
      ) : null}

      {clip.kind !== 'adjustment' && clip.kind !== 'text' ? (
        <>
      <fieldset className="video-inspector-section" disabled={locked}>
        <legend>位置 / 变换</legend>
        <div className="video-inspector-grid">
          <NumberField
            label="X（像素）"
            field="x"
            value={transform.x}
            onCommit={(value) => updateTransform({ x: value }, 'x')}
          />
          <NumberField
            label="Y（像素）"
            field="y"
            value={transform.y}
            onCommit={(value) => updateTransform({ y: value }, 'y')}
          />
          <NumberField
            label="缩放"
            field="scale"
            value={transform.scale}
            step={0.05}
            onCommit={(value) => updateTransform({ scale: value }, 'scale')}
          />
          <NumberField
            label="旋转（度）"
            field="rotation"
            value={transform.rotation}
            onCommit={(value) => updateTransform({ rotation: value }, 'rotation')}
          />
          <NumberField
            label="锚点 X"
            field="anchorX"
            value={transform.anchorX}
            step={0.01}
            min={0}
            max={1}
            onCommit={(value) => updateTransform({ anchorX: value }, 'anchorX')}
          />
          <NumberField
            label="锚点 Y"
            field="anchorY"
            value={transform.anchorY}
            step={0.01}
            min={0}
            max={1}
            onCommit={(value) => updateTransform({ anchorY: value }, 'anchorY')}
          />
          {clip.kind === 'video' ? (
            <NumberField
              label="源入点（秒）"
              field="source-in"
              value={clip.sourceIn}
              step={0.05}
              min={0}
              onCommit={(value) =>
                report(
                  useProjectStore.getState().runVisualTimelineOp((timeline, media) =>
                    slipVisualClip(timeline, clip.id, value, media),
                  ),
                )
              }
            />
          ) : null}
        </div>
        <label className="video-inspector-field wide">
          <span>不透明度 {Math.round(transform.opacity * 100)}%</span>
          <input
            type="range"
            data-video-opacity
            title="不透明度"
            min={0}
            max={1}
            step={0.01}
            value={transform.opacity}
            onChange={(event) =>
              updateTransform({ opacity: Number(event.target.value) }, 'opacity')
            }
          />
        </label>
      </fieldset>

      <fieldset className="video-inspector-section" disabled={locked}>
        <legend>裁剪（0–0.95 比例）</legend>
        <div className="video-inspector-grid">
          <NumberField
            label="左"
            field="crop-left"
            value={transform.crop.left}
            step={0.01}
            min={0}
            max={0.95}
            onCommit={(value) => updateTransform({ crop: { left: value } }, 'crop-left')}
          />
          <NumberField
            label="上"
            field="crop-top"
            value={transform.crop.top}
            step={0.01}
            min={0}
            max={0.95}
            onCommit={(value) => updateTransform({ crop: { top: value } }, 'crop-top')}
          />
          <NumberField
            label="右"
            field="crop-right"
            value={transform.crop.right}
            step={0.01}
            min={0}
            max={0.95}
            onCommit={(value) => updateTransform({ crop: { right: value } }, 'crop-right')}
          />
          <NumberField
            label="下"
            field="crop-bottom"
            value={transform.crop.bottom}
            step={0.01}
            min={0}
            max={0.95}
            onCommit={(value) => updateTransform({ crop: { bottom: value } }, 'crop-bottom')}
          />
        </div>
      </fieldset>

      <fieldset className="video-inspector-section" disabled={locked}>
        <legend>翻转 / 重置</legend>
        <div className="video-inspector-buttons">
          <button
            type="button"
            data-video-flip-x
            className={transform.flipX ? 'active' : ''}
            title="水平翻转画面"
            aria-pressed={transform.flipX}
            onClick={() => updateTransform({ flipX: !transform.flipX }, 'flipX')}
          >
            水平翻转
          </button>
          <button
            type="button"
            data-video-flip-y
            className={transform.flipY ? 'active' : ''}
            title="垂直翻转画面"
            aria-pressed={transform.flipY}
            onClick={() => updateTransform({ flipY: !transform.flipY }, 'flipY')}
          >
            垂直翻转
          </button>
          <button
            type="button"
            data-video-reset-transform
            title="重置所有画面变换/裁剪/翻转"
            onClick={() =>
              report(
                useProjectStore
                  .getState()
                  .runVisualTimelineOp((timeline) => resetVisualClipTransform(timeline, clip.id)),
              )
            }
          >
            重置画面
          </button>
        </div>
      </fieldset>
        </>
      ) : null}

      {clip.kind === 'video' ? (
        <fieldset className="video-inspector-section" disabled={locked}>
          <legend>内嵌音频</legend>
          <label className="video-inspector-check">
            <input
              type="checkbox"
              data-video-audio-muted
              checked={clip.audio?.muted === true}
              onChange={(event) => updateAudio({ muted: event.target.checked }, 'muted')}
            />
            <span>静音视频内嵌音频</span>
          </label>
          <label className="video-inspector-field wide">
            <span>内嵌音频增益 {Math.round((clip.audio?.gain ?? 1) * 100)}%</span>
            <input
              type="range"
              data-video-audio-gain
              title="视频内嵌音频增益"
              min={0}
              max={2}
              step={0.01}
              value={Math.min(2, clip.audio?.gain ?? 1)}
              onChange={(event) =>
                updateAudio({ gain: Number(event.target.value) }, 'gain')
              }
            />
          </label>
          <div className="video-inspector-extract">
            <label className="video-inspector-field wide">
              <span>目标音频轨</span>
              <select
                data-video-extract-target-track
                title="提取后的音频片段放入新建音频轨或已有音频轨"
                value={targetTrackId}
                disabled={extractBusy || !!linkedAudioClip}
                onChange={(event) => setTargetTrackId(event.target.value)}
              >
                <option value="">新建音频轨</option>
                {audioTracks.map((audioTrack) => (
                  <option key={audioTrack.id} value={audioTrack.id}>
                    {audioTrack.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="video-inspector-field wide">
              <span>提取模式</span>
              <select
                data-video-extract-mode
                title="split-independent：静音原视频；linked-copy：保留原声（可能双声）；audio-only：独立音频基础"
                value={extractMode}
                disabled={extractBusy || !!linkedAudioClip}
                onChange={(event) =>
                  setExtractMode(event.target.value as 'split-independent' | 'linked-copy' | 'audio-only')
                }
              >
                <option value="split-independent">独立并静音原视频</option>
                <option value="linked-copy">复制并保留原声（可能双声）</option>
                <option value="audio-only">仅音频独立（基础）</option>
              </select>
            </label>
            <div className="video-inspector-buttons">
              <button
                type="button"
                data-video-extract-audio
                title="提取该视频片段的内嵌音频到独立音频轨"
                disabled={extractBusy || !!linkedAudioClip}
                onClick={() => void handleExtract()}
              >
                {extractBusy && extractClipId === clip.id ? '提取中…' : '提取音频'}
              </button>
              {linkedAudioClip ? (
                <button
                  type="button"
                  data-video-goto-audio
                  title="切换到音频工作区编辑提取出的音频片段"
                  onClick={() => {
                    const store = useProjectStore.getState()
                    store.selectClip(linkedAudioClip.id)
                    store.setView('arrange')
                  }}
                >
                  到音频工作区编辑
                </button>
              ) : null}
            </div>
            {extractMessageForClip ? (
              <div
                className="video-inspector-extract-message"
                data-video-extract-message
                data-video-extract-message-kind={extractMessageKind ?? 'info'}
                role="status"
              >
                {extractMessageForClip}
              </div>
            ) : null}
          </div>
        </fieldset>
      ) : null}
      {clip.kind === 'text' ? (
        <TextClipInspector clip={clip} projectName={project.name} locked={locked} onReport={report} />
      ) : (
        <>
          <ColorGradingPanel
            clip={clip}
            locked={locked}
            onReport={(gradingMessage) => {
              if (gradingMessage) setMessage(gradingMessage)
            }}
          />
          {clip.kind !== 'adjustment' ? (
            <VisualAdvancedInspector
              clip={clip}
              project={project}
              currentTime={currentTime}
              locked={locked}
              onReport={report}
            />
          ) : null}
        </>
      )}
      {precompEditorOpen ? (
        <PrecompEditorModal precompId={precompEditorOpen} onClose={() => setPrecompEditorOpen(null)} />
      ) : null}
    </aside>
  )
}
