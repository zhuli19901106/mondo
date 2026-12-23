import { useEffect, useState } from 'react'
import { useProjectStore } from '../state/projectStore'
import { PreviewCanvas } from '../components/video/PreviewCanvas'
import { SpeechWorkbench } from '../components/video/SpeechWorkbench'
import { TranscriptWorkspace } from '../components/video/TranscriptWorkspace'
import { ColorGradingWorkspace } from '../components/video/ColorGradingWorkspace'
import { MulticamWorkspace } from '../components/video/MulticamWorkspace'
import { SubtitleSearchDialog } from '../components/video/SubtitleSearchDialog'
import { TemplateLibraryDialog } from '../components/video/TemplateLibraryDialog'
import { SequenceManagerDialog } from '../components/video/SequenceManagerDialog'
import { ProjectDiagnosticsDialog } from '../components/video/ProjectDiagnosticsDialog'
import { VisualAudioExtractionStatus } from '../components/video/VisualAudioExtractionStatus'
import { VisualInspector } from '../components/video/VisualInspector'
import { VisualMediaBin } from '../components/video/VisualMediaBin'
import { VisualTimeline } from '../components/video/VisualTimeline'

export function VideoWorkspace() {
  const setView = useProjectStore((s) => s.setView)
  const projectName = useProjectStore((s) => s.project.name)
  const canvas = useProjectStore((s) => s.project.canvas)
  const visualClips = useProjectStore((s) => s.project.visualClips)
  const visualTracks = useProjectStore((s) => s.project.visualTracks)
  const [speech, setSpeech] = useState<{
    mode: 'asr' | 'tts'
    textClipId?: string | null
  } | null>(null)
  const [proofreadOpen, setProofreadOpen] = useState(false)
  const [gradingOpen, setGradingOpen] = useState(false)
  const [multicamOpen, setMulticamOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  const [sequencesOpen, setSequencesOpen] = useState(false)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)

  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ mode?: 'asr' | 'tts'; textClipId?: string | null }>)
        .detail
      setSpeech({
        mode: detail?.mode === 'tts' ? 'tts' : 'asr',
        textClipId: detail?.textClipId ?? null,
      })
    }
    window.addEventListener('mondo:openSpeechWorkbench', onOpen)
    return () => window.removeEventListener('mondo:openSpeechWorkbench', onOpen)
  }, [])

  return (
    <div className="video-workspace" data-video-workspace>
      <div className="video-workspace-header">
        <span className="video-workspace-title" data-video-workspace-title>
          视频剪辑 · {projectName || '未命名'} · {visualTracks.length} 轨 / {visualClips.length} 片段
        </span>
        <span className="video-canvas-info" data-video-canvas-info title="当前工程画布分辨率与帧率">
          {canvas.width}×{canvas.height} · {canvas.frameRate}fps
        </span>
        <div className="video-workspace-actions">
          <button
            type="button"
            data-video-open-speech-asr
            title="从视频内嵌音频或音频片段识别字幕（ASR；结果先预览再接受）"
            onClick={() => setSpeech({ mode: 'asr' })}
          >
            识别字幕…
          </button>
          <button
            type="button"
            data-video-open-speech-tts
            title="将文本/字幕合成为配音（TTS；先试听再入轨）"
            onClick={() => setSpeech({ mode: 'tts' })}
          >
            文本配音…
          </button>
          <button
            type="button"
            data-video-open-proofread
            title="打开字幕/转写校对与本地规则 CutPlan 预览工作区（离线）"
            onClick={() => setProofreadOpen(true)}
          >
            字幕校对/CutPlan…
          </button>
          <button
            type="button"
            data-video-open-grading
            title="打开调色工作区/示波器与视频效果预设导入导出"
            onClick={() => setGradingOpen(true)}
          >
            调色工作区/示波器…
          </button>
          <button
            type="button"
            data-video-open-multicam
            title="打开多机位基础手动切换工作台"
            onClick={() => setMulticamOpen(true)}
          >
            多机位切换…
          </button>
          <button
            type="button"
            data-video-open-diagnostics
            title="打开工程性能/长素材/代理覆盖诊断（本地静态统计）"
            onClick={() => setDiagnosticsOpen(true)}
          >
            工程诊断…
          </button>
          <button
            type="button"
            data-video-open-sequences
            title="打开多序列/多视觉时间线管理（独立画布与视觉轨，可撤销切换）"
            onClick={() => setSequencesOpen(true)}
          >
            多序列…
          </button>
          <button
            type="button"
            data-video-open-templates
            title="打开本地模板库/模板包（字幕样式 + 视频效果预设离线导入导出）"
            onClick={() => setTemplatesOpen(true)}
          >
            本地模板包…
          </button>
          <button
            type="button"
            data-video-open-search
            title="打开本地字幕/转写搜索（离线，含译文与转写文档）"
            onClick={() => setSearchOpen(true)}
          >
            本地搜索…
          </button>
          <button
            type="button"
            data-video-open-batch-export
            title="打开批量导出对话框（多预设输出到同一目录）"
            onClick={() => window.dispatchEvent(new CustomEvent('mondo:openBatchExport'))}
          >
            批量导出…
          </button>
          <button
            type="button"
            data-video-export
            title="打开视频导出对话框（MP4）"
            onClick={() => window.dispatchEvent(new CustomEvent('mondo:openExportVideo'))}
          >
            导出 MP4…
          </button>
          <button
            type="button"
            data-video-back-audio
            title="返回音频编排工作区"
            onClick={() => setView('arrange')}
          >
            返回音频工作区
          </button>
        </div>
      </div>
      <VisualAudioExtractionStatus />
      <div className="video-workspace-top">
        <VisualMediaBin />
        <PreviewCanvas />
        <VisualInspector />
      </div>
      <VisualTimeline />
      {speech ? (
        <SpeechWorkbench
          initialMode={speech.mode}
          initialTextClipId={speech.textClipId}
          onClose={() => setSpeech(null)}
        />
      ) : null}
      {proofreadOpen ? <TranscriptWorkspace onClose={() => setProofreadOpen(false)} /> : null}
      {gradingOpen ? <ColorGradingWorkspace onClose={() => setGradingOpen(false)} /> : null}
      {multicamOpen ? <MulticamWorkspace onClose={() => setMulticamOpen(false)} /> : null}
      {searchOpen ? <SubtitleSearchDialog onClose={() => setSearchOpen(false)} /> : null}
      {templatesOpen ? <TemplateLibraryDialog onClose={() => setTemplatesOpen(false)} /> : null}
      {sequencesOpen ? <SequenceManagerDialog onClose={() => setSequencesOpen(false)} /> : null}
      {diagnosticsOpen ? <ProjectDiagnosticsDialog onClose={() => setDiagnosticsOpen(false)} /> : null}
    </div>
  )
}
