// 命令注册表 —— 把所有命令一次性注册到 bus。
// 拆 file / edit / multitrack 三个 register 函数，方便按需扩展。

import { commandBus } from './bus'
import { CMD } from './ids'
import { useProjectStore } from '../state/projectStore'
import { transactionService } from '../state/transactionService'
import { getAudioEngine } from '../audio/AudioEngine'
import { detailClipContext, playDetailClip, seekDetailClip } from '../audio/detailTransport'
import { playScoreClip, scoreClipContext, seekScoreClip } from '../audio/scoreTransport'
import { encodeWavFromBuffer } from '../audio/wavEncoder'
import { sliceAudioBuffer } from '../audio/bufferOps'
import { parseMidi, toMidiNotes, dumpMidi, fromMidiNotes } from '../audio/smf'
import {
  buildMusicXmlFromScore,
  groupRealizedNotesByPart,
  parseMusicXmlData,
} from '../score/musicXmlAdapter'
import { scoreFromMidiClip } from '../score/midiAdapter'
import { scoreToPerformance } from '../score/performanceAdapter'
import { buildMxlBytes } from '../score/mxl'
import type { MidiNote } from '../audio/Clip'
import { createTrack } from '../audio/Clip'
import { METRONOME_SOUNDS } from '../audio/Metronome'
import { useAssistantStore } from '../state/assistantStore'
import {
  formatErrorMessage,
  notifyError,
  notifySuccess,
  notifyWarning,
} from '../state/notificationStore'
import { requestConfirm } from '../state/confirmStore'
import { exportTransactionHistoryToFile } from '../state/transactionExport'
import { useVisualAudioExtractionStore } from '../state/visualAudioExtractionStore'
import { getVisualAudioExtractability } from '../video/audioExtractEligibility'
import {
  addSubtitleClip,
  addVisualTrack,
  deleteVisualClips,
  duplicateVisualClips,
  pasteVisualClips,
  removeVisualKeyframe,
  resetVisualClipTransform,
  setVisualClipAudioDucking,
  splitVisualClip,
  upsertVisualKeyframe,
} from '../video/timelineOps'
import { resolveVisualClipAtTime } from '../video/animation'
import { exportSubtitleFile, importSubtitleDialog } from '../video/subtitleActions'
import { clipFrameSpan, frameOf } from '../video/timebase'

function parentDir(projectPath: string): string {
  const sep = projectPath.includes('\\') ? '\\' : '/'
  const parts = projectPath.split(/[\\/]/).filter(Boolean)
  parts.pop()
  return parts.join(sep) || projectPath
}

// ---------- File ----------

export function registerFileCommands(): void {
  commandBus.register({
    id: CMD.FILE_NEW,
    label: 'New',
    shortcut: 'Ctrl+N',
    run: async () => {
      const state = useProjectStore.getState()
      if (state.isDirty) {
        const ok = await requestConfirm({
          title: '新建工程',
          message: '当前工程有未保存的改动，确定新建吗？',
          confirmLabel: '新建',
          danger: true,
        })
        if (!ok) return
      }
      await useProjectStore.getState().newProject()
    },
  })

  commandBus.register({
    id: CMD.FILE_OPEN,
    label: 'Open...',
    shortcut: 'Ctrl+O',
    run: async () => {
      const dir = await window.mondo.pickProjectDirectory('open')
      if (!dir) return
      await useProjectStore.getState().loadProject(dir)
    },
  })

  commandBus.register({
    id: CMD.FILE_OPEN_RECENT,
    label: 'Open Recent',
    submenu: () => {
      const recents = useProjectStore.getState().recentProjects
      if (recents.length === 0) {
        return [{ id: '__empty__', label: '（无最近工程）', enabled: false }]
      }
      const items = recents.map((project) => ({
        id: `file:openPath|${project.path}`,
        label: `${project.name}  —  ${parentDir(project.path)}`,
        enabled: true,
      }))
      items.push({ id: '__sep__', label: '---', enabled: false })
      items.push({ id: CMD.FILE_CLEAR_RECENT, label: '清空最近', enabled: true })
      return items
    },
    run: () => {
      // Open Recent 自身不可点；其子项走 FILE_OPEN_PATH / FILE_CLEAR_RECENT
    },
  })

  commandBus.register({
    id: CMD.FILE_OPEN_PATH,
    label: 'Open Path',
    hiddenInPalette: true,
    run: async (ctx) => {
      const path = ctx.payload as string | undefined
      if (!path) return
      await useProjectStore.getState().loadProject(path)
    },
  })

  commandBus.register({
    id: CMD.FILE_CLEAR_RECENT,
    label: '清空最近',
    run: async () => {
      await useProjectStore.getState().clearRecentProjects()
      try {
        localStorage.removeItem('mondo.recentProjects')
      } catch {
        // ignore
      }
    },
  })

  commandBus.register({
    id: CMD.FILE_CLOSE,
    label: 'Close',
    run: async () => {
      const state = useProjectStore.getState()
      if (state.isDirty) {
        const ok = await requestConfirm({
          title: '关闭工程',
          message: '当前工程有未保存的改动，确定关闭吗？',
          confirmLabel: '关闭',
          danger: true,
        })
        if (!ok) return
      }
      await useProjectStore.getState().newProject()
    },
  })

  commandBus.register({
    id: CMD.FILE_SAVE,
    label: 'Save',
    shortcut: 'Ctrl+S',
    run: async () => {
      try {
        const result = await useProjectStore.getState().saveProject()
        if (result.ok) notifySuccess('工程已保存', result.dirPath ?? undefined)
        else if (result.error) notifyError('保存工程失败', result.error)
      } catch (e) {
        notifyError('保存工程失败', formatErrorMessage(e))
      }
    },
  })

  commandBus.register({
    id: CMD.FILE_SAVE_AS,
    label: 'Save As...',
    shortcut: 'Ctrl+Shift+S',
    run: async () => {
      try {
        const dir = await window.mondo.pickProjectDirectory('save')
        if (!dir) return
        const current = useProjectStore.getState().projectPath
        const norm = (p: string) => p.replace(/[\\/]+$/, '').toLowerCase()
        if (!current || norm(dir) !== norm(current)) {
          const occupied = await window.mondo.projectHasProject(dir)
          if (occupied) {
            const ok = await requestConfirm({
              title: '覆盖已有工程',
              message: '目标目录已经包含 project.json，另存会覆盖其中的工程文件。',
              detail: dir,
              confirmLabel: '覆盖保存',
              danger: true,
            })
            if (!ok) return
          }
        }
        const result = await useProjectStore.getState().saveProject(dir)
        if (result.ok) notifySuccess('工程已另存为', result.dirPath ?? undefined)
        else if (result.error) notifyError('另存工程失败', result.error)
      } catch (e) {
        notifyError('另存工程失败', formatErrorMessage(e))
      }
    },
  })

  commandBus.register({
    id: CMD.FILE_REVERT,
    label: 'Revert',
    enabled: () => useProjectStore.getState().projectPath !== null,
    disabledReason: () => '当前工程尚未保存到磁盘',
    run: async () => {
      const state = useProjectStore.getState()
      const path = state.projectPath
      if (!path) return
      if (state.isDirty) {
        const ok = await requestConfirm({
          title: '恢复已保存版本',
          message: 'Revert 会丢失当前所有未保存改动，确定吗？',
          detail: `将重新载入：${path}`,
          confirmLabel: '恢复',
          danger: true,
        })
        if (!ok) return
      }
      const ok = await useProjectStore.getState().loadProject(path)
      if (ok) {
        await window.mondo.clearRecovery()
        notifySuccess('已恢复到磁盘上的保存版本', path)
      }
    },
  })

  commandBus.register({
    id: CMD.FILE_RELINK_MISSING_MEDIA,
    label: 'Relink Missing Media...',
    description: '列出当前工程缺失的音频/视频/图片媒体，并选择替换文件重新链接到引用片段',
    keywords: ['relink', 'missing', 'media', '重链', '缺失', '媒体', '音频', '视频', '图片'],
    enabled: () => useProjectStore.getState().missingMedia.length > 0,
    disabledReason: () => '当前工程没有缺失媒体',
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openMissingMedia'))
    },
  })

  commandBus.register({
    id: CMD.FILE_IMPORT_AUDIO,
    label: 'Import Audio File...',
    run: async () => {
      const meta = await window.mondo.openWav()
      if (!meta) return
      const buf = await window.mondo.readFile(meta.filePath)
      const engine = getAudioEngine()
      const audioBuf = await engine.loadWav(buf, meta.filePath, meta.fileName)
      const run = await transactionService.runAtomic(
        {
          label: '导入音频',
          source: 'manual',
          description: '从文件导入音频到新轨道',
          details: { fileName: meta.fileName, filePath: meta.filePath, duration: audioBuf.duration },
        },
        () => {
          const track = useProjectStore
            .getState()
            .addTrackWithClip(meta.fileName, meta.filePath, audioBuf.duration)
          const clip = useProjectStore
            .getState()
            .project.clips.find((c) => c.trackId === track.id && c.name === meta.fileName)
          return clip ? useProjectStore.getState().attachBufferToClip(clip.id, audioBuf) : null
        },
      )
      const attached = run.result
      notifySuccess(
        '已导入音频',
        attached?.reused
          ? `${meta.fileName} · 复用已有媒体 ${attached.mediaId}`
          : attached
            ? `${meta.fileName} · 媒体 ${attached.mediaId}`
            : meta.fileName,
      )
    },
  })

  commandBus.register({
    id: CMD.FILE_IMPORT_MIDI,
    label: 'Import MIDI...',
    run: async () => {
      const meta = await window.mondo.openMidiDialog()
      if (!meta) return
      const bytes = new Uint8Array(meta.bytes)
      const midi = parseMidi(bytes)
      const { notes, duration } = extractMidiClipData(midi)
      await transactionService.runAtomic(
        {
          label: '导入 MIDI',
          source: 'manual',
          description: '从 SMF 文件导入 MIDI 轨道与片段',
          details: { fileName: meta.fileName, noteCount: notes.length, duration },
        },
        () => {
          ensureMidiTrackAndImport(meta.fileName, notes, duration)
        },
      )
      notifySuccess('已导入 MIDI', `${meta.fileName} · ${notes.length} 个音符`)
    },
  })

  commandBus.register({
    id: CMD.FILE_IMPORT_MUSICXML,
    label: 'Import MusicXML...',
    run: async () => {
      try {
        const meta = await window.mondo.openMusicXmlDialog()
        if (!meta) return
        // 先形成 ScoreDocument（保留 part/attributes/ties/力度/奏法/反复），再按谱面语义实现为 MIDI 音符
        const score = await parseMusicXmlData({
          content: meta.content,
          bytes: meta.bytes,
          fileName: meta.fileName,
        })
        const realization = scoreToPerformance(score, { expandRepeats: true })
        const groups = groupRealizedNotesByPart(score, realization.notes)
        if (groups.length === 0) {
          notifyWarning('MusicXML 中没有可导入的音符', meta.fileName)
          return
        }
        await transactionService.runAtomic(
          {
            label: '导入 MusicXML',
            source: 'manual',
            description: '解析 MusicXML 并导入全部声部为 MIDI 轨与片段',
            details: {
              fileName: meta.fileName,
              partCount: groups.length,
              noteCount: groups.reduce((sum, part) => sum + part.notes.length, 0),
            },
          },
          () => {
            for (const part of groups) {
              const duration = Math.max(1, computeDuration(part.notes))
              ensureMidiTrackAndImport(meta.fileName, part.notes, duration, part.name)
            }
          },
        )
        notifySuccess('已导入 MusicXML', `${meta.fileName} · ${groups.length} 个声部`)
      } catch (e) {
        notifyError('导入 MusicXML 失败', formatErrorMessage(e))
      }
    },
  })

  commandBus.register({
    id: CMD.FILE_EXPORT_SELECTION_WAV,
    label: 'Export Selection as WAV...',
    enabled: () => {
      const s = useProjectStore.getState()
      if (!s.selection || !s.currentClipId) return false
      const clip = s.project.clips.find((c) => c.id === s.currentClipId)
      return !!clip && clip.kind === 'audio' && !!clip.buffer
    },
    run: async () => {
      const s = useProjectStore.getState()
      if (!s.selection || !s.currentClipId) return
      const clip = s.project.clips.find((c) => c.id === s.currentClipId)
      if (!clip || clip.kind !== 'audio' || !clip.buffer) return
      const sliced = sliceAudioBuffer(clip.buffer, s.selection.startLocal, s.selection.endLocal)
      const wav = encodeWavFromBuffer(sliced)
      const target = await window.mondo.saveWavDialog(clip.name + '_selection')
      if (!target) return
      await window.mondo.writeFile(target, wav)
      notifySuccess('已导出选区 WAV', target)
    },
  })

  commandBus.register({
    id: CMD.FILE_EXPORT_AUDIO,
    label: 'Export Audio...',
    description: '打开音频导出对话框：选择整个会话/时间选区/所选轨道/所选片段、WAV/MP3 与分轨',
    keywords: ['export', 'audio', 'wav', 'mp3', 'stems', '导出', '音频', '分轨', '选区'],
    enabled: () => useProjectStore.getState().project.clips.length > 0,
    disabledReason: () => '当前工程为空，无可导出的内容',
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openExportAudio'))
    },
  })

  commandBus.register({
    id: CMD.FILE_IMPORT_VIDEO,
    label: 'Import Video...',
    description: '切换到视频剪辑工作区并从本地导入视频（流式复制受管/链接、缩略图/可选代理）',
    keywords: ['import', 'video', 'mp4', '导入', '视频', '媒体'],
    docsAnchor: 'guide/video-editing',
    run: async () => {
      const store = useProjectStore.getState()
      if (store.ui.view !== 'video') store.setView('video')
      const { importVisualFilesToProject } = await import('../video/workspaceActions')
      await importVisualFilesToProject('video')
    },
  })

  commandBus.register({
    id: CMD.FILE_IMPORT_IMAGE,
    label: 'Import Image...',
    description: '切换到视频剪辑工作区并从本地导入图片（默认 4 秒片段时长，可在首选项调整）',
    keywords: ['import', 'image', 'picture', 'png', '导入', '图片', '媒体'],
    docsAnchor: 'guide/video-editing',
    run: async () => {
      const store = useProjectStore.getState()
      if (store.ui.view !== 'video') store.setView('video')
      const { importVisualFilesToProject } = await import('../video/workspaceActions')
      await importVisualFilesToProject('image')
    },
  })

  commandBus.register({
    id: CMD.FILE_EXPORT_VIDEO,
    label: 'Export Video MP4...',
    description: '打开视频导出对话框：整序列/从播放头范围、分辨率/帧率/CRF/码率/音频，离线渲染并编码为 MP4',
    keywords: ['export', 'video', 'mp4', 'h264', 'aac', '导出', '视频', '剪辑'],
    docsAnchor: 'guide/video-editing',
    enabled: () => {
      const project = useProjectStore.getState().project
      return project.visualClips.length > 0 || project.clips.length > 0
    },
    disabledReason: () => '当前工程为空，无可导出的内容',
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openExportVideo'))
    },
  })

  commandBus.register({
    id: CMD.FILE_BOUNCE_WAV,
    label: 'Bounce to WAV...',
    shortcut: 'Ctrl+Shift+M',
    enabled: () => !useProjectStore.getState().isBouncing,
    run: async () => {
      const s = useProjectStore.getState()
      let end = 0
      for (const c of s.project.clips) {
        const v = c.startTime + c.duration
        if (v > end) end = v
      }
      if (end === 0) {
        notifyWarning('当前工程为空，无可导出的音频')
        return
      }
      const target = await window.mondo.saveWavDialog(s.project.name || '未命名')
      if (!target) return
      try {
        const wav = await s.bounceProjectToWav({
          startSec: 0,
          endSec: end + 2,
          sampleRate: 48000,
          channels: 2,
        })
        await window.mondo.writeFile(target, wav)
        notifySuccess('已导出整曲 WAV', target)
      } catch (e) {
        notifyError('导出失败', formatErrorMessage(e))
      }
    },
  })

  commandBus.register({
    id: CMD.FILE_BOUNCE_MP3,
    label: 'Bounce to MP3...',
    enabled: () => !useProjectStore.getState().isBouncing,
    run: async () => {
      const s = useProjectStore.getState()
      let end = 0
      for (const c of s.project.clips) {
        const v = c.startTime + c.duration
        if (v > end) end = v
      }
      if (end === 0) {
        notifyWarning('当前工程为空，无可导出的音频')
        return
      }
      const target = await window.mondo.saveMp3Dialog(s.project.name || '未命名')
      if (!target) return
      try {
        const mp3 = await s.bounceProjectToMp3({
          startSec: 0,
          endSec: end + 2,
          sampleRate: 48000,
          channels: 2,
          bitrate: 192,
        })
        await window.mondo.writeFile(target, mp3)
        notifySuccess('已导出整曲 MP3', target)
      } catch (e) {
        notifyError('导出失败', formatErrorMessage(e))
      }
    },
  })

  commandBus.register({
    id: CMD.FILE_EXPORT_MIDI_SMF,
    label: 'Export MIDI as SMF...',
    enabled: () => hasMidiClip(),
    run: async () => {
      const s = useProjectStore.getState()
      const clip = s.project.clips.find((c) => c.kind === 'midi')
      if (!clip || clip.kind !== 'midi') return
      const target = await window.mondo.saveMidiDialog(clip.name)
      if (!target) return
      const midi = fromMidiNotes(clip.notes, 480, 500000, clip.name)
      const bytes = dumpMidi(midi)
      await window.mondo.writeFile(target, bytes.buffer as ArrayBuffer)
      notifySuccess('已导出 MIDI', target)
    },
  })

  commandBus.register({
    id: CMD.FILE_EXPORT_MUSICXML,
    label: 'Export as MusicXML...',
    enabled: () => hasMidiClip(),
    run: async () => {
      const s = useProjectStore.getState()
      const clip = s.project.clips.find((c) => c.kind === 'midi')
      if (!clip || clip.kind !== 'midi') return
      const target = await window.mondo.saveMusicXmlDialog(clip.name)
      if (!target) return
      try {
        const score = scoreFromMidiClip(clip, {
          tempo: s.project.tempo,
          timeSignature: s.project.timeSignature,
          key: s.project.key,
          grid: 'off',
          title: clip.name,
          partName: clip.name,
        })
        const xml = buildMusicXmlFromScore(score)
        if (target.toLowerCase().endsWith('.mxl')) {
          const bytes = await buildMxlBytes(xml, { compress: true })
          const arrayBuffer = bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ) as ArrayBuffer
          await window.mondo.writeFile(target, arrayBuffer)
        } else {
          await window.mondo.writeFile(target, xml)
        }
        notifySuccess('已导出 MusicXML', target)
      } catch (e) {
        notifyError('导出 MusicXML 失败', formatErrorMessage(e))
      }
    },
  })

  commandBus.register({
    id: CMD.FILE_PROJECT_SETTINGS,
    label: 'Project Settings...',
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openProjectSettings'))
    },
  })

  commandBus.register({
    id: CMD.FILE_EXIT,
    label: 'Exit',
    run: () => {
      window.close()
    },
  })
}

// ---------- Edit (阶段 2) ----------

export function registerEditCommands(): void {
  commandBus.register({
    id: CMD.EDIT_UNDO,
    label: 'Undo',
    shortcut: 'Ctrl+Z',
    dynamicLabel: () => {
      const last = useProjectStore.getState()._lastLabel
      return last ? `Undo ${last}` : 'Undo'
    },
    enabled: () => useProjectStore.getState().canUndo(),
    run: () => {
      useProjectStore.getState().undo()
    },
  })

  commandBus.register({
    id: CMD.EDIT_REDO,
    label: 'Redo',
    shortcut: 'Ctrl+Y',
    shortcutAlt: 'Ctrl+Shift+Z',
    enabled: () => useProjectStore.getState().canRedo(),
    run: () => {
      useProjectStore.getState().redo()
    },
  })

  commandBus.register({
    id: CMD.EDIT_REPEAT_LAST,
    label: 'Repeat Last Command',
    shortcut: 'Ctrl+R',
    dynamicLabel: () => {
      const last = commandBus.getLastRepeatable()
      return last ? `Repeat ${last.label}` : 'Repeat Last Command'
    },
    description: '重复执行上一次可重复的编辑/效果/缩放/新增轨道等命令',
    keywords: ['repeat', 'last', 'again', '重复', '上次', '再来一次'],
    enabled: () => {
      const last = commandBus.getLastRepeatable()
      return !!last && commandBus.isEnabled(last.id)
    },
    disabledReason: () => {
      const last = commandBus.getLastRepeatable()
      if (!last) return '还没有可重复的上次命令'
      return '上次命令在当前上下文不可用'
    },
    run: () => {
      void commandBus.repeatLast({ source: 'system' })
    },
  })

  commandBus.register({
    id: CMD.EDIT_TRANSACTION_HISTORY,
    label: 'Transaction History...',
    description: '查看最近事务与来源日志（跨会话保留最近 100 条；manual/process/agent，接受/拒绝/过期及 diff 摘要）',
    keywords: ['transaction', 'history', 'provenance', 'audit', '事务', '操作记录', '来源', '审计'],
    docsAnchor: 'help/transaction-history',
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openTransactionHistory'))
    },
  })

  commandBus.register({
    id: CMD.EDIT_EXPORT_TRANSACTION_HISTORY,
    label: 'Export Transaction History...',
    description: '把最近事务与来源日志（manual/process/agent/system）导出为 JSON 文件',
    keywords: ['export', 'transaction', 'history', 'provenance', 'audit', '导出', '操作记录', '审计'],
    docsAnchor: 'help/transaction-history',
    run: async () => {
      await exportTransactionHistoryToFile()
    },
  })

  commandBus.register({
    id: CMD.EDIT_CUT,
    label: 'Cut',
    shortcut: 'Ctrl+X',
    enabled: () => hasSelectedClips() || hasEditableSelection(),
    run: () => {
      const s = useProjectStore.getState()
      if (hasSelectedClips()) {
        s.copySelectedClips()
        s.deleteSelectedClips()
      } else {
        s.copySelection()
        s.deleteSelection()
      }
    },
  })

  commandBus.register({
    id: CMD.EDIT_COPY,
    label: 'Copy',
    shortcut: 'Ctrl+C',
    enabled: () => hasSelectedClips() || hasEditableSelection(),
    run: () => {
      const s = useProjectStore.getState()
      if (hasSelectedClips()) s.copySelectedClips()
      else s.copySelection()
    },
  })

  commandBus.register({
    id: CMD.EDIT_PASTE,
    label: 'Paste',
    shortcut: 'Ctrl+V',
    enabled: () =>
      useProjectStore.getState().clipClipboard !== null ||
      useProjectStore.getState().clipboard !== null,
    run: () => {
      const s = useProjectStore.getState()
      if (s.ui.view === 'detail' && s.clipboard) s.pasteAtPlayhead()
      else if (s.clipClipboard) s.pasteClipsAtPlayhead()
      else s.pasteAtPlayhead()
    },
  })

  commandBus.register({
    id: CMD.EDIT_DELETE,
    label: 'Delete',
    shortcut: 'Delete',
    enabled: () => hasSelectedClips() || hasEditableSelection(),
    run: () => {
      const s = useProjectStore.getState()
      if (hasSelectedClips()) s.deleteSelectedClips()
      else s.deleteSelection()
    },
  })

  commandBus.register({
    id: CMD.EDIT_DUPLICATE,
    label: 'Duplicate',
    shortcut: 'Ctrl+D',
    enabled: () => hasEditableSelection() || useProjectStore.getState().currentClipId !== null,
    run: () => {
      useProjectStore.getState().duplicateSelection()
    },
  })

  commandBus.register({
    id: CMD.EDIT_SELECT_ALL,
    label: 'Select All',
    shortcut: 'Ctrl+A',
    enabled: () => useProjectStore.getState().project.clips.length > 0,
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.project.clips.map((c) => c.id)
      s.selectClips(ids, 'replace')
    },
  })

  commandBus.register({
    id: CMD.EDIT_DESELECT,
    label: 'Deselect',
    shortcut: 'Escape',
    enabled: () =>
      useProjectStore.getState().selection !== null ||
      useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      s.clearSelection()
      s.selectClip(null)
    },
  })

  commandBus.register({
    id: CMD.EDIT_COMMAND_PALETTE,
    label: 'Command Palette...',
    shortcut: 'Ctrl+Shift+P',
    description: '搜索并执行 Mondo 全部命令（支持中文/英文/快捷键/分类）',
    keywords: ['command palette', '命令面板', '搜索命令', '快捷命令'],
    docsAnchor: 'help/command-palette',
    enabled: () => true,
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openCommandPalette'))
    },
  })

  commandBus.register({
    id: CMD.EDIT_PREFERENCES,
    label: 'Preferences...',
    description: '打开首选项（启动/存储/音频设备/MIDI/AI 等）',
    keywords: ['preferences', 'settings', '首选项', '设置'],
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openPreferences'))
    },
  })
}

function hasEditableSelection(): boolean {
  const s = useProjectStore.getState()
  if (!s.selection || !s.currentClipId) return false
  const clip = s.project.clips.find((c) => c.id === s.currentClipId)
  return !!clip && clip.kind === 'audio' && !!clip.buffer
}

function hasSelectedClips(): boolean {
  const s = useProjectStore.getState()
  if (s.ui.view === 'detail' && hasEditableSelection()) return false
  return s.selectedClipIds.length > 0 || !!s.currentClipId
}

// ---------- Multitrack (阶段 2) ----------

export function registerMultitrackCommands(): void {
  commandBus.register({
    id: CMD.MULTITRACK_ADD_AUDIO,
    label: 'Add Audio Track',
    description: '新增一条空音频轨（不导入占位素材）',
    keywords: ['add', 'audio', 'track', '音频轨', '新建'],
    repeatable: true,
    run: () => {
      const state = useProjectStore.getState()
      const idx = state.project.tracks.length
      const track = createTrack(idx, 'audio', `音频 ${idx + 1}`)
      useProjectStore.setState((s) => ({
        project: { ...s.project, tracks: [...s.project.tracks, track] },
      }))
      useProjectStore.getState().commit('addEmptyAudioTrack')
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_ADD_MIDI,
    label: 'Add MIDI Track',
    description: '新增一条空 MIDI 轨',
    keywords: ['add', 'midi', 'track', 'MIDI 轨', '新建'],
    repeatable: true,
    run: () => {
      useProjectStore.getState().addMidiTrack()
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_DELETE,
    label: 'Delete Track',
    description: '删除指定轨道（右键 payload.trackId）或首条轨道；至少保留一条轨道',
    keywords: ['delete', 'remove', 'track', '删除轨道'],
    enabled: () => useProjectStore.getState().project.tracks.length > 1,
    disabledReason: () => '至少保留一条轨道',
    run: (ctx) => {
      const s = useProjectStore.getState()
      const payload = ctx.payload as { trackId?: string } | undefined
      const track = payload?.trackId
        ? s.project.tracks.find((item) => item.id === payload.trackId)
        : s.project.tracks[0]
      if (!track) return
      if (s.project.tracks.length <= 1) {
        notifyWarning('至少保留一条轨道')
        return
      }
      s.removeTrack(track.id)
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_DUPLICATE,
    label: 'Duplicate Track',
    description: '复制指定轨道（右键 payload.trackId）或当前/首条轨道',
    keywords: ['duplicate', 'copy', 'track', '复制轨道'],
    enabled: () => useProjectStore.getState().project.tracks.length > 0,
    run: (ctx) => {
      const s = useProjectStore.getState()
      const payload = ctx.payload as { trackId?: string } | undefined
      const track =
        (payload?.trackId ? s.project.tracks.find((item) => item.id === payload.trackId) : undefined) ??
        (s.currentTrackId ? s.project.tracks.find((item) => item.id === s.currentTrackId) : undefined) ??
        s.project.tracks[0]
      if (!track) return
      s.duplicateTrack(track.id)
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_RENAME,
    label: 'Rename Track...',
    description: '重命名当前轨道',
    keywords: ['rename', 'track', '重命名轨道'],
    enabled: () => useProjectStore.getState().project.tracks.length > 0,
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openRenameTrack'))
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_COLOR,
    label: 'Track Color...',
    description: '给指定轨道（payload {trackId,color} 或 color 字符串作用于首条轨道）设置颜色',
    keywords: ['color', 'track', '轨道颜色'],
    enabled: () => useProjectStore.getState().project.tracks.length > 0,
    run: (ctx) => {
      const payload = ctx.payload as
        | string
        | { trackId?: string; color?: string }
        | undefined
      const color = typeof payload === 'string' ? payload : payload?.color
      const trackId = typeof payload === 'object' && payload ? payload.trackId : undefined
      const s = useProjectStore.getState()
      const track =
        (trackId ? s.project.tracks.find((item) => item.id === trackId) : undefined) ??
        s.project.tracks[0]
      if (!track || !color) return
      s.setTrackColor(track.id, color)
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_MUTE_ALL,
    label: 'Mute All Tracks',
    enabled: () => useProjectStore.getState().project.tracks.some((t) => !t.muted),
    run: () => {
      useProjectStore.getState().bulkSetMuted(true)
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_UNMUTE_ALL,
    label: 'Unmute All',
    enabled: () => useProjectStore.getState().project.tracks.some((t) => t.muted),
    run: () => {
      useProjectStore.getState().bulkSetMuted(false)
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_UNSOLO_ALL,
    label: 'Unsolo All',
    enabled: () => useProjectStore.getState().project.tracks.some((t) => t.solo),
    run: () => {
      useProjectStore.getState().unsoloAll()
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_ARM,
    label: 'Arm for Recording',
    enabled: () =>
      !useProjectStore.getState().isRecording &&
      useProjectStore.getState().project.tracks.some((t) => t.kind === 'audio'),
    run: () => {
      const s = useProjectStore.getState()
      const track =
        s.project.tracks.find((t) => t.id === s.currentTrackId && t.kind === 'audio') ??
        s.project.tracks.find((t) => t.kind === 'audio')
      if (!track) return
      s.setTrackArmed(track.id, !(track.armed ?? false))
    },
  })

  commandBus.register({
    id: CMD.MULTITRACK_METRONOME,
    label: '节拍器',
    submenu: () => {
      const project = useProjectStore.getState().project
      return [
        {
          id: CMD.TRANSPORT_TOGGLE_METRONOME,
          label: '启用节拍器',
          shortcut: 'Shift+M',
          checked: project.metronomeEnabled === true,
        },
        {
          id: CMD.TRANSPORT_TOGGLE_METRONOME_MUTE,
          label: '静音节拍器',
          shortcut: 'M',
          checked: project.metronomeMuted === true,
          enabled: project.metronomeEnabled === true,
        },
        {
          id: CMD.METRONOME_EDIT_PATTERN,
          label: '编辑模式…',
        },
        {
          id: 'metronome:changeSound',
          label: '更改声音类型',
          submenu: METRONOME_SOUNDS.map((sound) => ({
            id: `${CMD.METRONOME_SOUND_PREFIX}${sound.id}`,
            label: sound.label,
            checked: project.metronomeSound === sound.id,
          })),
        },
      ]
    },
    run: () => {
      // 子菜单容器，自身不执行
    },
  })

  commandBus.register({
    id: CMD.METRONOME_EDIT_PATTERN,
    label: '编辑节拍器模式…',
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openMetronomePattern'))
    },
  })

  for (const sound of METRONOME_SOUNDS) {
    commandBus.register({
      id: `${CMD.METRONOME_SOUND_PREFIX}${sound.id}`,
      label: sound.label,
      checked: () => useProjectStore.getState().project.metronomeSound === sound.id,
      run: () => {
        useProjectStore.getState().setMetronomeSound(sound.id)
      },
    })
  }
}

export function registerAllCommands(): void {
  registerFileCommands()
  registerEditCommands()
  registerMultitrackCommands()
  registerClipCommands()
  registerEffectsCommands()
  registerViewCommands()
  registerWindowCommands()
  registerHelpCommands()
  registerAssistantCommands()
  registerInstrumentCommands()
  registerLoopCommands()
  registerViewSwitchCommands()
  registerTransportCommands()
  registerPianoRollCommands()
}

// ---------- helpers ----------

function extractMidiClipData(midi: ReturnType<typeof parseMidi>): { notes: MidiNote[]; duration: number } {
  const { notes } = toMidiNotes(midi)
  const dur = notes.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0)
  return { notes, duration: Math.max(dur, 1) }
}

function computeDuration(notes: MidiNote[]): number {
  return notes.reduce((m, n) => Math.max(m, n.startSec + n.durationSec), 0) || 1
}

function ensureMidiTrackAndImport(
  name: string,
  notes: MidiNote[],
  duration: number,
  trackNameOverride?: string,
): void {
  const s = useProjectStore.getState()
  const trackName = trackNameOverride || name.replace(/\.[^.]+$/, '')
  // 每次导入都建一条新轨；否则连续导入多个分轨 MIDI 会全部叠在第一条 MIDI 轨上。
  const track = s.addMidiTrack(trackName)
  s.importMidiClip(track.id, trackName, notes, duration)
}

function hasMidiClip(): boolean {
  return useProjectStore.getState().project.clips.some((c) => c.kind === 'midi')
}

// ---------- Clip (阶段 3) ----------

function hasCurrentClip(): boolean {
  return useProjectStore.getState().currentClipId !== null
}

function hasMultipleSelected(): boolean {
  const s = useProjectStore.getState()
  return s.selectedClipIds.length >= 2 || (s.currentClipId !== null && s.selectedClipIds.length >= 2)
}

function currentClipIsLocked(): boolean {
  const s = useProjectStore.getState()
  if (!s.currentClipId) return false
  const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
  return !!c?.locked
}

export function registerClipCommands(): void {
  commandBus.register({
    id: CMD.CLIP_RENAME,
    label: 'Rename Clip...',
    description: '重命名当前选中片段',
    keywords: ['rename', 'clip', '重命名片段'],
    enabled: () => hasCurrentClip(),
    run: () => { window.dispatchEvent(new CustomEvent('mondo:openClipRename')) },
  })

  commandBus.register({
    id: CMD.CLIP_EDIT_SOURCE,
    label: 'Edit Source Clip',
    description: '在编辑器视图打开指定片段（右键 payload.clipId 或当前选中片段；音频片段同时选中整段）',
    keywords: ['edit', 'source', 'detail', '编辑源文件', '片段编辑'],
    enabled: () => hasCurrentClip(),
    run: (ctx) => {
      const payload = ctx.payload as { clipId?: string } | undefined
      const s = useProjectStore.getState()
      const clipId = payload?.clipId ?? s.currentClipId
      if (!clipId) return
      const clip = s.project.clips.find((item) => item.id === clipId)
      if (!clip) return
      s.selectClip(clip.id)
      if (clip.kind === 'audio') s.setSelection(clip.id, 0, clip.duration)
      s.setView('detail')
    },
  })

  commandBus.register({
    id: CMD.CLIP_COLOR,
    label: 'Clip Color...',
    enabled: () => hasCurrentClip(),
    run: (ctx) => {
      const color = ctx.payload as string | undefined
      if (color) useProjectStore.getState().setClipColor(useProjectStore.getState().currentClipId!, color)
      else window.dispatchEvent(new CustomEvent('mondo:openClipColor'))
    },
  })

  commandBus.register({
    id: CMD.FILE_BATCH_PROCESS,
    label: 'Batch Process Audio...',
    description: '批量处理多个音频文件（离线变速变调/峰值标准化；输出目录、队列进度、失败报告、取消剩余）',
    keywords: ['batch', 'process', 'audio', 'stretch', 'pitch', 'normalize', '批量', '处理', '变速', '变调'],
    enabled: () => true,
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openBatchProcess'))
    },
  })

  commandBus.register({
    id: CMD.CLIP_GAIN,
    label: 'Clip Gain...',
    enabled: () => {
      const s = useProjectStore.getState()
      if (!s.currentClipId) return false
      const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
      return !!c && c.kind === 'audio'
    },
    run: () => { window.dispatchEvent(new CustomEvent('mondo:openClipGain')) },
  })

  commandBus.register({
    id: CMD.CLIP_TIME_STRETCH,
    label: 'Time Stretch / Pitch Shift...',
    description: '离线变速变调当前音频片段（WSOLA 时间伸缩 + 重采样变调；单事务可撤销）',
    keywords: ['time', 'stretch', 'pitch', 'speed', '变速', '变调', '片段'],
    enabled: () => {
      const s = useProjectStore.getState()
      if (!s.currentClipId) return false
      const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
      return !!c && c.kind === 'audio'
    },
    run: () => { window.dispatchEvent(new CustomEvent('mondo:openTimeStretch')) },
  })

  commandBus.register({
    id: CMD.CLIP_PROCESS_AUDIO,
    label: 'Process Clip...',
    description:
      '按 EffectRegistry 离线处理当前音频片段（增益/峰值标准化/变速变调；可预览试听、单事务可撤销）',
    keywords: ['process', 'effect', 'registry', '处理', '片段', '离线', '标准化', '增益', '变速'],
    enabled: () => {
      const s = useProjectStore.getState()
      if (!s.currentClipId) return false
      const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
      return !!c && c.kind === 'audio'
    },
    run: () => { window.dispatchEvent(new CustomEvent('mondo:openAudioProcess')) },
  })

  commandBus.register({
    id: CMD.CLIP_PROPERTIES,
    label: 'Clip Properties...',
    enabled: () => hasCurrentClip(),
    run: () => { window.dispatchEvent(new CustomEvent('mondo:openClipProperties')) },
  })

  commandBus.register({
    id: CMD.CLIP_SPLIT_AT_PLAYHEAD,
    label: 'Split at Playhead',
    shortcut: 'Ctrl+K',
    shortcutAlt: 'Ctrl+B',
    description: '在播放头位置拆分当前选中片段',
    keywords: ['split', 'playhead', '拆分', '分割'],
    repeatable: true,
    enabled: () => hasCurrentClip(),
    run: () => useProjectStore.getState().splitSelectedAtPlayhead(),
  })

  commandBus.register({
    id: CMD.CLIP_SPLIT_ALL_AT_PLAYHEAD,
    label: '在播放头分割所有片段',
    shortcut: 'Ctrl+Alt+Shift+K',
    enabled: () => useProjectStore.getState().project.clips.length > 0,
    run: () => useProjectStore.getState().splitAllAtPlayhead(),
  })

  commandBus.register({
    id: CMD.CLIP_RENDER_MIDI_TO_AUDIO,
    label: '把 MIDI 片段转为音频',
    description: '把 MIDI 片段用当前音色/效果离线渲染为音频片段（右键 payload.clipId 或当前片段）',
    keywords: ['render', 'midi', 'audio', 'bounce', '渲染 MIDI'],
    enabled: () => {
      const s = useProjectStore.getState()
      if (!s.currentClipId || s.isBouncing) return false
      const clip = s.project.clips.find((c) => c.id === s.currentClipId)
      return !!clip && clip.kind === 'midi'
    },
    disabledReason: () => '需要当前选中 MIDI 片段',
    run: async (ctx) => {
      const payload = ctx.payload as { clipId?: string } | undefined
      const s = useProjectStore.getState()
      const id = payload?.clipId ?? s.currentClipId
      if (!id) return
      try {
        const outcome = await transactionService.runAtomic(
          {
            label: '渲染 MIDI 为音频',
            source: 'manual',
            description: '把 MIDI 片段离线渲染为音频片段并放到新建音频轨',
            details: { clipId: id },
          },
          () => s.renderMidiClipToAudio(id),
          (result) => result !== null,
        )
        if (outcome.result) {
          notifySuccess('已渲染 MIDI 为音频', '已创建音频轨与音频片段（可单步撤销）')
        }
      } catch (e) {
        notifyError('渲染 MIDI 失败', formatErrorMessage(e))
      }
    },
  })

  commandBus.register({
    id: CMD.CLIP_CREATE_SAMPLER,
    label: '从片段创建采样乐器…',
    enabled: () => {
      const s = useProjectStore.getState()
      if (!s.currentClipId) return false
      const clip = s.project.clips.find((c) => c.id === s.currentClipId)
      return !!clip && clip.kind === 'audio'
    },
    run: () => {
      const s = useProjectStore.getState()
      const id = s.currentClipId
      if (!id) return
      const clip = s.project.clips.find((c) => c.id === id)
      if (!clip || clip.kind !== 'audio') return
      const track = s.createSamplerTrack({ filePath: clip.filePath, name: clip.name })
      s.selectTrack(track.id)
      s.setCurrentTime(clip.startTime)
      window.dispatchEvent(
        new CustomEvent('mondo:openSamplerEditor', { detail: { trackId: track.id } }),
      )
    },
  })

  commandBus.register({
    id: CMD.CLIP_NUDGE_LEFT,
    label: '向左微移',
    shortcut: 'Alt+,',
    description: '把选中片段向左微移一个像素对应的时间',
    keywords: ['nudge', 'left', '微移'],
    repeatable: true,
    enabled: () => hasSelectedClips(),
    run: () => {
      const s = useProjectStore.getState()
      s.nudgeSelectedClips(-1 / s.pxPerSecond, 0)
    },
  })

  commandBus.register({
    id: CMD.CLIP_NUDGE_RIGHT,
    label: '向右微移',
    shortcut: 'Alt+.',
    description: '把选中片段向右微移一个像素对应的时间',
    keywords: ['nudge', 'right', '微移'],
    repeatable: true,
    enabled: () => hasSelectedClips(),
    run: () => {
      const s = useProjectStore.getState()
      s.nudgeSelectedClips(1 / s.pxPerSecond, 0)
    },
  })

  commandBus.register({
    id: CMD.CLIP_NUDGE_UP,
    label: '向上微移',
    shortcut: 'Alt+ArrowUp',
    description: '把选中片段向上微移到相邻轨道',
    keywords: ['nudge', 'up', '微移'],
    repeatable: true,
    enabled: () => hasSelectedClips(),
    run: () => {
      useProjectStore.getState().nudgeSelectedClips(0, -1)
    },
  })

  commandBus.register({
    id: CMD.CLIP_NUDGE_DOWN,
    label: '向下微移',
    shortcut: 'Alt+ArrowDown',
    description: '把选中片段向下微移到相邻轨道',
    keywords: ['nudge', 'down', '微移'],
    repeatable: true,
    enabled: () => hasSelectedClips(),
    run: () => {
      useProjectStore.getState().nudgeSelectedClips(0, 1)
    },
  })

  commandBus.register({
    id: CMD.CLIP_SPLIT_AT_SELECTION,
    label: 'Split at Selection Edges',
    enabled: () => useProjectStore.getState().selection !== null,
    run: () => useProjectStore.getState().splitSelection(),
  })

  commandBus.register({
    id: CMD.CLIP_GROUP,
    label: 'Group Clips',
    enabled: () => hasMultipleSelected(),
    run: () => {
      const id = useProjectStore.getState().groupSelectedClips()
      if (!id) notifyWarning('至少需要 2 个 clip 才能分组')
    },
  })

  commandBus.register({
    id: CMD.CLIP_UNGROUP,
    label: 'Ungroup Clips',
    enabled: () => {
      const s = useProjectStore.getState()
      const sel = s.selectedClipIds.length > 0 ? s.selectedClipIds : s.currentClipId ? [s.currentClipId] : []
      return (s.project.groups ?? []).some((g) => g.clipIds.some((id) => sel.includes(id)))
    },
    run: () => useProjectStore.getState().ungroupSelectedClips(),
  })

  commandBus.register({
    id: CMD.CLIP_LOCK,
    label: 'Lock Clip',
    description: '锁定指定片段（右键 payload.clipId 或当前片段），拒绝拖动/裁剪',
    keywords: ['lock', 'clip', '锁定片段'],
    enabled: () => hasCurrentClip() && !currentClipIsLocked(),
    disabledReason: () => '需要未锁定的当前选中片段',
    run: (ctx) => {
      const payload = ctx.payload as { clipId?: string } | undefined
      const s = useProjectStore.getState()
      const id = payload?.clipId ?? s.currentClipId
      if (id) s.toggleClipLock(id)
    },
  })

  commandBus.register({
    id: CMD.CLIP_UNLOCK,
    label: 'Unlock Clip',
    description: '解锁指定片段（右键 payload.clipId 或当前片段）',
    keywords: ['unlock', 'clip', '解锁片段'],
    enabled: () => currentClipIsLocked(),
    disabledReason: () => '需要已锁定的当前选中片段',
    run: (ctx) => {
      const payload = ctx.payload as { clipId?: string } | undefined
      const s = useProjectStore.getState()
      const id = payload?.clipId ?? s.currentClipId
      if (id) s.toggleClipLock(id)
    },
  })

  commandBus.register({
    id: CMD.CLIP_SNAP_TO_ZERO,
    label: 'Snap to Zero Crossings',
    enabled: () => {
      const s = useProjectStore.getState()
      if (!s.currentClipId) return false
      const c = s.project.clips.find((cl) => cl.id === s.currentClipId)
      return !!c && c.kind === 'audio' && !!c.buffer
    },
    run: () => useProjectStore.getState().snapClipToZeroCrossings(useProjectStore.getState().currentClipId!),
  })
}

// ---------- Effects (阶段 4) ----------

function getFirstTrackId(): string | null {
  return useProjectStore.getState().project.tracks[0]?.id ?? null
}

function getCurrentEffectTrackId(): string | null {
  const state = useProjectStore.getState()
  return state.currentTrackId ?? state.project.tracks[0]?.id ?? null
}

export function registerEffectsCommands(): void {
  commandBus.register({
    id: CMD.EFFECTS_ADD_GAIN,
    label: 'Add Gain',
    description: '给当前首条轨道添加增益效果',
    keywords: ['effect', 'gain', '效果', '增益'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'gain')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_PAN,
    label: 'Add Pan',
    description: '给当前首条轨道添加声像效果',
    keywords: ['effect', 'pan', '效果', '声像'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'pan')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_INVERT_PHASE,
    label: 'Add Invert Phase',
    description: '给当前首条轨道添加反相效果',
    keywords: ['effect', 'phase', 'invert', '效果', '反相'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'invertPhase')
    },
  })

  // L7.2 EQ + Compressor
  commandBus.register({
    id: CMD.EFFECTS_ADD_EQ,
    label: 'Add EQ',
    description: '给当前首条轨道添加均衡效果',
    keywords: ['effect', 'eq', '效果', '均衡'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'eq')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_COMPRESSOR,
    label: 'Add Compressor',
    description: '给当前首条轨道添加压缩效果',
    keywords: ['effect', 'compressor', '效果', '压缩'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'compressor')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_DELAY,
    label: 'Add Delay',
    description: '给当前首条轨道添加延迟效果（Delay / Echo）',
    keywords: ['effect', 'delay', 'echo', '效果', '延迟'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'delay')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_FILTER,
    label: 'Add Filter',
    description: '给当前首条轨道添加低通/高通滤波效果',
    keywords: ['effect', 'filter', 'lowpass', 'highpass', '效果', '滤波'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'filter')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_REVERB,
    label: 'Add Reverb',
    description: '给当前首条轨道添加混响效果（Reverb）',
    keywords: ['effect', 'reverb', '混响', '效果'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'reverb')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_DISTORTION,
    label: 'Add Distortion',
    description: '给当前首条轨道添加失真效果（Distortion）',
    keywords: ['effect', 'distortion', 'drive', '失真', '效果'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'distortion')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_CHORUS,
    label: 'Add Chorus',
    description: '给当前首条轨道添加合唱效果（Chorus）',
    keywords: ['effect', 'chorus', 'modulation', '合唱', '效果'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'chorus')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_FLANGER,
    label: 'Add Flanger',
    description: '给当前首条轨道添加镶边效果（Flanger）',
    keywords: ['effect', 'flanger', 'modulation', '镶边', '效果'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'flanger')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_PHASER,
    label: 'Add Phaser',
    description: '给当前首条轨道添加移相效果（Phaser）',
    keywords: ['effect', 'phaser', 'modulation', '移相', '效果'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'phaser')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_LIMITER,
    label: 'Add Limiter',
    description: '给当前首条轨道添加限制器效果（Limiter）',
    keywords: ['effect', 'limiter', 'ceiling', '限制器', '效果'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'limiter')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_TREMOLO,
    label: 'Add Tremolo',
    description: '给当前首条轨道添加颤音效果（Tremolo）',
    keywords: ['effect', 'tremolo', 'modulation', '颤音', '效果'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'tremolo')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_MULTIBAND,
    label: 'Add Multiband',
    description: '给当前首条轨道添加多段动态效果（Multiband）',
    keywords: ['effect', 'multiband', 'compressor', '多段', '动态', '效果'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'multiband')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_AUTOPAN,
    label: 'Add Auto-Pan',
    description: '给当前首条轨道添加自动声像效果（Auto-Pan）',
    keywords: ['effect', 'autopan', 'pan', 'modulation', '自动', '声像', '效果'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'autopan')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_ADD_NOISEGATE,
    label: 'Add Noise Gate',
    description: '给当前首条轨道添加噪声门效果（Noise Gate）',
    keywords: ['effect', 'noisegate', 'gate', 'noise', '噪声门', '降噪', '效果'],
    repeatable: true,
    enabled: () => getFirstTrackId() !== null,
    run: () => {
      const id = getFirstTrackId()
      if (id) useProjectStore.getState().addEffect(id, 'noisegate')
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_COPY_CHAIN_TO_ALL,
    label: 'Copy Effects to All Tracks',
    description: '将当前轨道效果链复制到其余全部轨道（单次事务可撤销）',
    keywords: ['effect', 'batch', 'copy', 'all tracks', '效果', '批处理', '复制', '全部轨道'],
    enabled: () => {
      const state = useProjectStore.getState()
      const id = getCurrentEffectTrackId()
      const track = id ? state.project.tracks.find((t) => t.id === id) : null
      return (
        !!track && (track.effects?.length ?? 0) > 0 && state.project.tracks.length > 1
      )
    },
    run: () => {
      const id = getCurrentEffectTrackId()
      if (!id) return
      const count = useProjectStore.getState().copyEffectsToAllTracks(id)
      if (count > 0) notifySuccess('已复制效果链', `已应用到其余 ${count} 条轨道`)
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_BYPASS_ALL,
    label: 'Bypass All',
    description: '旁路当前轨道的全部效果（可撤销）',
    keywords: ['effect', 'bypass', 'mute', '效果', '旁路'],
    enabled: () => {
      const state = useProjectStore.getState()
      const id = getCurrentEffectTrackId()
      const track = id ? state.project.tracks.find((t) => t.id === id) : null
      return !!track && (track.effects?.some((e) => e.enabled) ?? false)
    },
    run: () => {
      const id = getCurrentEffectTrackId()
      if (id) useProjectStore.getState().bypassAllEffects(id)
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_REMOVE_ALL,
    label: 'Remove All',
    description: '清空当前轨道的全部效果（可撤销）',
    keywords: ['effect', 'remove', 'clear', '效果', '清空'],
    enabled: () => {
      const state = useProjectStore.getState()
      const id = getCurrentEffectTrackId()
      const track = id ? state.project.tracks.find((t) => t.id === id) : null
      return !!track && (track.effects?.length ?? 0) > 0
    },
    run: () => {
      const id = getCurrentEffectTrackId()
      if (id) useProjectStore.getState().removeAllEffects(id)
    },
  })

  commandBus.register({
    id: CMD.EFFECTS_TOGGLE_RACK,
    label: 'Toggle Effect Rack',
    run: () => useProjectStore.getState().toggleEffectRack(),
  })

  commandBus.register({
    id: CMD.EFFECTS_ANALYZE_MIX,
    label: '分析混音…',
    run: () => {
      window.dispatchEvent(new CustomEvent('mondo:openMixAnalysis'))
    },
  })
}

// ---------- View (阶段 5) ----------

const ZOOM_MIN = 10
const ZOOM_MAX = 400

function computeProjectDuration(): number {
  const s = useProjectStore.getState()
  let end = 0
  for (const c of s.project.clips) {
    const v = c.startTime + c.duration
    if (v > end) end = v
  }
  return Math.max(end, 10)
}

function selectionTimeRange(): { start: number; end: number } | null {
  const s = useProjectStore.getState()
  const ids = s.selectedClipIds.length > 0 ? s.selectedClipIds : s.currentClipId ? [s.currentClipId] : []
  if (ids.length === 0) return null
  let lo = Infinity
  let hi = -Infinity
  for (const id of ids) {
    const c = s.project.clips.find((cl) => cl.id === id)
    if (!c) continue
    lo = Math.min(lo, c.startTime)
    hi = Math.max(hi, c.startTime + c.duration)
  }
  if (!isFinite(lo) || !isFinite(hi)) return null
  return { start: lo, end: hi }
}

export function registerViewCommands(): void {
  // ===== Zoom =====
  commandBus.register({
    id: CMD.VIEW_ZOOM_IN,
    label: 'Zoom In',
    shortcut: '=',
    shortcutAlt: 'Ctrl+=',
    description: '放大编排时间线',
    keywords: ['zoom', 'in', '放大'],
    repeatable: true,
    enabled: () => useProjectStore.getState().pxPerSecond < ZOOM_MAX,
    run: () => {
      const cur = useProjectStore.getState().pxPerSecond
      useProjectStore.getState().setZoom(Math.min(ZOOM_MAX, cur * 1.25))
    },
  })

  commandBus.register({
    id: CMD.VIEW_ZOOM_OUT,
    label: 'Zoom Out',
    shortcut: '-',
    shortcutAlt: 'Ctrl+-',
    description: '缩小编排时间线',
    keywords: ['zoom', 'out', '缩小'],
    repeatable: true,
    enabled: () => useProjectStore.getState().pxPerSecond > ZOOM_MIN,
    run: () => {
      const cur = useProjectStore.getState().pxPerSecond
      useProjectStore.getState().setZoom(Math.max(ZOOM_MIN, cur / 1.25))
    },
  })

  commandBus.register({
    id: CMD.VIEW_ZOOM_FIT,
    label: 'Zoom to Fit',
    shortcut: 'Ctrl+0',
    description: '缩放时间线以显示整个工程',
    keywords: ['zoom', 'fit', '全曲', '适应'],
    repeatable: true,
    run: () => {
      const dur = computeProjectDuration()
      // 视区宽度按 px 计算需要 pxPerSecond：先取一个固定容器宽度近似
      const containerWidth = window.innerWidth - 240
      const target = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, containerWidth / dur))
      useProjectStore.getState().setZoom(target)
    },
  })

  commandBus.register({
    id: CMD.VIEW_ZOOM_SELECTION,
    label: 'Zoom to Selection',
    shortcut: 'Ctrl+Shift+0',
    description: '缩放时间线以显示当前选区',
    keywords: ['zoom', 'selection', '选区', '放大'],
    repeatable: true,
    enabled: () => selectionTimeRange() !== null,
    run: () => {
      const range = selectionTimeRange()
      if (!range) return
      const dur = Math.max(0.01, range.end - range.start)
      const containerWidth = window.innerWidth - 240
      const target = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, containerWidth / dur))
      useProjectStore.getState().setZoom(target)
    },
  })

  // ===== Snapping =====
  commandBus.register({
    id: CMD.VIEW_SNAP_GRID,
    label: 'Snap to Grid',
    shortcut: 'Shift+G',
    checked: () => useProjectStore.getState().snapping.grid,
    run: () => useProjectStore.getState().toggleSnapping('grid'),
  })

  commandBus.register({
    id: CMD.VIEW_SNAP_CLIP_EDGES,
    label: 'Snap to Clip Edges',
    shortcut: 'Shift+E',
    checked: () => useProjectStore.getState().snapping.clipEdges,
    run: () => useProjectStore.getState().toggleSnapping('clipEdges'),
  })

  commandBus.register({
    id: CMD.VIEW_SNAP_PLAYHEAD,
    label: 'Snap to Playhead',
    shortcut: 'Shift+P',
    checked: () => useProjectStore.getState().snapping.playhead,
    run: () => useProjectStore.getState().toggleSnapping('playhead'),
  })

  // ===== Show / Hide =====
  commandBus.register({
    id: CMD.VIEW_SHOW_TIME_RULER,
    label: 'Time Ruler',
    checked: () => useProjectStore.getState().ui.showTimeRuler,
    run: () => useProjectStore.getState().toggleUi('showTimeRuler'),
  })

  commandBus.register({
    id: CMD.VIEW_SHOW_MINI_MAP,
    label: 'Mini-map',
    checked: () => useProjectStore.getState().ui.showMiniMap,
    run: () => useProjectStore.getState().toggleUi('showMiniMap'),
  })

  commandBus.register({
    id: CMD.VIEW_SHOW_HEADER_DETAILS,
    label: 'Track Header Details',
    checked: () => useProjectStore.getState().ui.showHeaderDetails,
    run: () => useProjectStore.getState().toggleUi('showHeaderDetails'),
  })

  commandBus.register({
    id: CMD.VIEW_SHOW_MEDIA_BROWSER,
    label: 'Media Browser',
    checked: () => useProjectStore.getState().ui.showMediaBrowser,
    run: () => useProjectStore.getState().toggleUi('showMediaBrowser'),
  })

  commandBus.register({
    id: CMD.VIEW_SHOW_LEVEL_METERS,
    label: 'Level Meters',
    checked: () => useProjectStore.getState().ui.showLevelMeters,
    run: () => useProjectStore.getState().toggleUi('showLevelMeters'),
  })

  // ===== Track Height =====
  commandBus.register({
    id: CMD.VIEW_TRACK_HEIGHT_S,
    label: 'Small',
    checked: () => useProjectStore.getState().ui.trackHeight === 'S',
    run: () => useProjectStore.getState().setTrackHeight('S'),
  })

  commandBus.register({
    id: CMD.VIEW_TRACK_HEIGHT_M,
    label: 'Medium',
    checked: () => useProjectStore.getState().ui.trackHeight === 'M',
    run: () => useProjectStore.getState().setTrackHeight('M'),
  })

  commandBus.register({
    id: CMD.VIEW_TRACK_HEIGHT_L,
    label: 'Large',
    checked: () => useProjectStore.getState().ui.trackHeight === 'L',
    run: () => useProjectStore.getState().setTrackHeight('L'),
  })
}

// ---------- Window (阶段 6) ----------
export function registerWindowCommands(): void {
  commandBus.register({
    id: CMD.WINDOW_NEW,
    label: 'New Project Window',
    run: () => void window.mondo.newWindow(),
  })
  commandBus.register({
    id: CMD.WINDOW_CLOSE,
    label: 'Close Window',
    run: () => void window.mondo.closeWindow(),
  })
  commandBus.register({
    id: CMD.WINDOW_FULLSCREEN,
    label: 'Toggle Full Screen',
    run: () => {
      // 通过 shortcut 也能 F11 触发：这里走 window 操作；Electron 默认 role 也行
      // 不依赖 role 是因为我们在 native menu 已用 F11 accelerator
      const el = document.documentElement
      if (!document.fullscreenElement) void el.requestFullscreen()
      else void document.exitFullscreen()
    },
  })
  commandBus.register({
    id: CMD.WINDOW_DEVTOOLS,
    label: 'Toggle DevTools',
    run: () => void window.mondo.toggleDevTools(),
  })
}

// ---------- Help (阶段 6) ----------
export function registerHelpCommands(): void {
  commandBus.register({
    id: CMD.HELP_DOCUMENTATION,
    label: 'Documentation',
    run: () => useProjectStore.getState().openHelp('documentation'),
  })
  commandBus.register({
    id: CMD.HELP_SHORTCUTS,
    label: 'Shortcuts',
    run: () => useProjectStore.getState().openHelp('shortcuts'),
  })
  commandBus.register({
    id: CMD.HELP_ABOUT,
    label: 'About Mondo',
    run: () => useProjectStore.getState().openHelp('about'),
  })
  commandBus.register({
    id: CMD.HELP_OPEN_LOGS,
    label: 'Open Logs Folder',
    run: () => void window.mondo.openLogsFolder(),
  })
  commandBus.register({
    id: CMD.HELP_OPEN_USER_DATA,
    label: 'Open Mondo Home Folder',
    run: () => void window.mondo.openMondoHome(),
  })
}

// ---------- AI Assistant ----------

export function registerAssistantCommands(): void {
  commandBus.register({
    id: CMD.ASSISTANT_TOGGLE,
    label: '打开 / 收起 AI 助手',
    shortcut: 'Ctrl+Shift+A',
    run: () => useAssistantStore.getState().toggle(),
  })
  commandBus.register({
    id: CMD.ASSISTANT_SETTINGS,
    label: '模型 API 设置…',
    run: () => {
      const store = useAssistantStore.getState()
      store.setOpen(true)
      store.setView('settings')
    },
  })
  commandBus.register({
    id: CMD.ASSISTANT_CLEAR,
    label: '清空助手对话',
    run: () => {
      void useAssistantStore.getState().clear()
    },
  })
}

// ---------- Instruments (阶段 1) ----------
import type { CommandCtx } from './bus'
import type { InstrumentRef } from '../audio/Clip'

export function registerInstrumentCommands(): void {
  commandBus.register({
    id: CMD.MULTITRACK_SET_INSTRUMENT,
    label: 'Set Instrument',
    run: (ctx: CommandCtx) => {
      const p = ctx.payload as { trackId?: string; instrument?: InstrumentRef } | undefined
      if (!p?.trackId) return
      useProjectStore.getState().setInstrument(p.trackId, p.instrument)
    },
  })
}

// ---------- Loops (阶段 3) ----------
import type { Loop } from '../audio/Loop'

export function registerLoopCommands(): void {
  commandBus.register({
    id: CMD.LOOPS_IMPORT_AUDIO,
    label: 'Import Audio Loop',
    run: async () => {
      const picked = await window.mondo.importLoopAudio()
      if (!picked) return
      const loop: Loop = {
        id: `user-${picked.name}`,
        source: picked.path,
        kind: 'audio',
        name: picked.name,
        category: 'user',
        trackName: picked.name.replace(/\.[^.]+$/, ''),
        bars: 4,
      }
      useProjectStore.getState().addUserLoop(loop)
    },
  })

  commandBus.register({
    id: CMD.LOOPS_IMPORT_MIDI,
    label: 'Import MIDI Loop',
    run: async () => {
      const picked = await window.mondo.importLoopMidi()
      if (!picked) return
      const loop: Loop = {
        id: `user-${picked.name}`,
        source: picked.path,
        kind: 'midi',
        name: picked.name,
        category: 'user',
        trackName: picked.name.replace(/\.[^.]+$/, ''),
        bars: 4,
      }
      useProjectStore.getState().addUserLoop(loop)
    },
  })

  commandBus.register({
    id: CMD.LOOPS_DROP_TO_ARRANGE,
    label: 'Drop Loop to Arrange',
    run: (ctx: CommandCtx) => {
      const p = ctx.payload as { loopId?: string; targetTrackId?: string | null; startSec?: number } | undefined
      if (!p?.loopId) return
      useProjectStore.getState().addLoopToArrange(p.loopId, p.targetTrackId ?? null, p.startSec ?? 0)
    },
  })
}

// ---------- View Switch + Reverb Bus (阶段 4) ----------
export function registerViewSwitchCommands(): void {
  commandBus.register({
    id: CMD.VIEW_SWITCH_ARRANGE,
    label: 'View · Arrange',
    run: () => useProjectStore.getState().setView('arrange'),
  })
  commandBus.register({
    id: CMD.VIEW_SWITCH_DETAIL,
    label: 'View · Detail',
    run: () => useProjectStore.getState().setView('detail'),
  })
  commandBus.register({
    id: CMD.VIEW_SWITCH_SCORE,
    label: 'View · Score',
    run: () => useProjectStore.getState().setView('score'),
  })
  commandBus.register({
    id: CMD.VIEW_SWITCH_PERFORMANCE,
    label: 'View · Performance',
    run: () => useProjectStore.getState().setView('performance'),
  })
  commandBus.register({
    id: CMD.VIEW_SWITCH_VIDEO,
    label: 'View · Video',
    description: '切换到视频剪辑工作区（视频/图片媒体库、预览画布、视觉时间线与检查器）',
    keywords: ['video', 'video editing', '视频', '剪辑'],
    docsAnchor: 'guide/video-editing',
    run: () => useProjectStore.getState().setView('video'),
  })
  commandBus.register({
    id: CMD.VIDEO_ADD_TRACK,
    label: 'Video · Add Video Track',
    description: '新增一条视频轨（可撤销）',
    keywords: ['video', 'track', '视频', '轨道', '新增'],
    docsAnchor: 'guide/video-editing',
    run: () => {
      const store = useProjectStore.getState()
      if (store.ui.view !== 'video') store.setView('video')
      const result = store.runVisualTimelineOp((timeline) => addVisualTrack(timeline))
      if (result.changed) notifySuccess('已新增视频轨')
      else if (result.warning) notifyWarning('无法新增视频轨', result.warning)
    },
  })
  commandBus.register({
    id: CMD.VIDEO_ADD_SUBTITLE_TRACK,
    label: 'Video · Add Subtitle Track',
    description: '新增字幕/文本轨（顶部图层；可撤销）',
    keywords: ['video', 'subtitle', 'text', '字幕', '文本', '轨道'],
    docsAnchor: 'guide/video-editing',
    run: () => {
      const store = useProjectStore.getState()
      if (store.ui.view !== 'video') store.setView('video')
      const result = store.runVisualTimelineOp((timeline) =>
        addVisualTrack(timeline, { kind: 'subtitle', index: 0 }),
      )
      if (result.changed) notifySuccess('已新增字幕轨')
      else if (result.warning) notifyWarning('无法新增字幕轨', result.warning)
    },
  })
  commandBus.register({
    id: CMD.VIDEO_ADD_TEXT_CLIP,
    label: 'Video · Add Text Clip at Playhead',
    description: '在播放头处添加文本/字幕片段（自动创建字幕轨；可撤销）',
    keywords: ['video', 'text', 'subtitle', '字幕', '文本', '片段'],
    docsAnchor: 'guide/video-editing',
    run: () => {
      const store = useProjectStore.getState()
      if (store.ui.view !== 'video') store.setView('video')
      const fps = store.project.canvas.frameRate || 30
      const result = store.runVisualTimelineOp(
        (timeline) =>
          addSubtitleClip(timeline, {
            startFrame: frameOf(store.currentTime, fps),
          }),
        { selectCreated: true },
      )
      if (result.changed) notifySuccess('已添加文本片段')
      else if (result.warning) notifyWarning('无法添加文本片段', result.warning)
    },
  })
  commandBus.register({
    id: CMD.VIDEO_IMPORT_SUBTITLE,
    label: 'Video · Import SRT/VTT Subtitle',
    description: '从本地 SRT/VTT 文件导入字幕为时间线文本片段（离线）',
    keywords: ['video', 'subtitle', 'srt', 'vtt', '字幕', '导入'],
    docsAnchor: 'guide/video-editing',
    run: async () => {
      await importSubtitleDialog()
    },
  })
  const hasTextClip = (): boolean => {
    const state = useProjectStore.getState()
    return state.project.visualClips.some((clip) => clip.kind === 'text')
  }
  commandBus.register({
    id: CMD.VIDEO_EXPORT_SUBTITLE_SRT,
    label: 'Video · Export Subtitles as SRT',
    description: '将时间线文本/字幕片段导出为 SRT 文件',
    keywords: ['video', 'subtitle', 'srt', '字幕', '导出'],
    docsAnchor: 'guide/video-editing',
    enabled: hasTextClip,
    disabledReason: () => '当前工程没有文本/字幕片段可导出',
    run: async () => {
      await exportSubtitleFile('srt')
    },
  })
  commandBus.register({
    id: CMD.VIDEO_EXPORT_SUBTITLE_VTT,
    label: 'Video · Export Subtitles as WebVTT',
    description: '将时间线文本/字幕片段导出为 WebVTT 文件',
    keywords: ['video', 'subtitle', 'vtt', '字幕', '导出'],
    docsAnchor: 'guide/video-editing',
    enabled: hasTextClip,
    disabledReason: () => '当前工程没有文本/字幕片段可导出',
    run: async () => {
      await exportSubtitleFile('vtt')
    },
  })
  commandBus.register({
    id: CMD.VIDEO_SPLIT_AT_PLAYHEAD,
    label: 'Video · Split at Playhead',
    description: '在播放头处分割选中的视频/图片片段',
    keywords: ['video', 'split', '视频', '分割', '拆分'],
    docsAnchor: 'guide/video-editing',
    enabled: () => useProjectStore.getState().visualSelection.clipIds.length > 0,
    disabledReason: () => '请先选择一个视觉片段',
    run: () => {
      const store = useProjectStore.getState()
      const clipId =
        store.visualSelection.currentClipId ?? store.visualSelection.clipIds[0] ?? null
      const clip = clipId
        ? store.project.visualClips.find((item) => item.id === clipId)
        : undefined
      if (!clip) {
        notifyWarning('无法分割：未找到选中片段')
        return
      }
      const fps = store.project.canvas.frameRate || 30
      const span = clipFrameSpan(clip, fps)
      const atFrame = frameOf(store.currentTime, fps)
      const result = store.runVisualTimelineOp((timeline) =>
        splitVisualClip(timeline, clip.id, atFrame),
      )
      if (!result.changed) {
        notifyWarning('无法分割片段', result.warning ?? '播放头不在片段内部')
      } else if (result.linkedAudioSplit) {
        notifyWarning('已分割视频片段', '关联的提取音频片段需在音频工作区手动处理')
      } else {
        notifySuccess('已分割视觉片段', clip.name)
      }
    },
  })
  commandBus.register({
    id: CMD.VIDEO_DELETE_SELECTED,
    label: 'Video · Delete Selected Clips',
    description: '删除选中的视觉片段（保留空位，可撤销）',
    keywords: ['video', 'delete', 'remove', '视频', '删除', '片段'],
    docsAnchor: 'guide/video-editing',
    enabled: () => useProjectStore.getState().visualSelection.clipIds.length > 0,
    disabledReason: () => '请先选择视觉片段',
    run: () => {
      const store = useProjectStore.getState()
      const ids = store.visualSelection.clipIds
      if (ids.length === 0) return
      const result = store.runVisualTimelineOp((timeline) =>
        deleteVisualClips(timeline, ids, 'delete'),
      )
      if (result.changed) notifySuccess(`已删除 ${ids.length} 个视觉片段`)
      else if (result.warning) notifyWarning('无法删除片段', result.warning)
    },
  })
  commandBus.register({
    id: CMD.VIDEO_RIPPLE_DELETE_SELECTED,
    label: 'Video · Ripple Delete Selected Clips',
    description: '波纹删除选中的视觉片段（同轨后续片段左移，可撤销）',
    keywords: ['video', 'ripple', 'delete', '视频', '波纹删除', '删除', '片段'],
    docsAnchor: 'guide/video-editing',
    enabled: () => useProjectStore.getState().visualSelection.clipIds.length > 0,
    disabledReason: () => '请先选择视觉片段',
    run: () => {
      const store = useProjectStore.getState()
      const ids = store.visualSelection.clipIds
      if (ids.length === 0) return
      const result = store.runVisualTimelineOp((timeline) =>
        deleteVisualClips(timeline, ids, 'ripple'),
      )
      if (result.changed) notifySuccess(`已波纹删除 ${ids.length} 个视觉片段`)
      else if (result.warning) notifyWarning('无法波纹删除片段', result.warning)
    },
  })
  commandBus.register({
    id: CMD.VIDEO_COPY_SELECTED,
    label: 'Video · Copy Selected Clips',
    description: '复制选中的视觉片段到视觉剪贴板',
    keywords: ['video', 'copy', 'clipboard', '视频', '复制', '片段'],
    docsAnchor: 'guide/video-editing',
    enabled: () => useProjectStore.getState().visualSelection.clipIds.length > 0,
    disabledReason: () => '请先选择视觉片段',
    run: () => {
      const copied = useProjectStore.getState().copyVisualSelection()
      if (copied.length > 0) notifySuccess(`已复制 ${copied.length} 个视觉片段`)
      else notifyWarning('没有可复制的视觉片段')
    },
  })
  commandBus.register({
    id: CMD.VIDEO_PASTE_AT_PLAYHEAD,
    label: 'Video · Paste Clips at Playhead',
    description: '将视觉剪贴板片段粘贴到当前播放头位置（可撤销）',
    keywords: ['video', 'paste', 'clipboard', 'playhead', '视频', '粘贴', '播放头', '片段'],
    docsAnchor: 'guide/video-editing',
    enabled: () => useProjectStore.getState().visualClipboard !== null,
    disabledReason: () => '视觉剪贴板没有片段，请先复制',
    run: () => {
      const store = useProjectStore.getState()
      const clipboard = store.visualClipboard
      if (!clipboard) return
      const fps = store.project.canvas.frameRate || 30
      const result = store.runVisualTimelineOp(
        (timeline) =>
          pasteVisualClips(timeline, clipboard, { atFrame: frameOf(store.currentTime, fps) }),
        { selectCreated: true },
      )
      if (result.changed) notifySuccess('已粘贴视觉片段到播放头')
      else if (result.warning) notifyWarning('无法粘贴视觉片段', result.warning)
    },
  })
  commandBus.register({
    id: CMD.VIDEO_DUPLICATE_SELECTED,
    label: 'Video · Duplicate Selected Clips',
    description: '复制选中的视觉片段（自动偏移到后续位置，可撤销）',
    keywords: ['video', 'duplicate', 'copy', '视频', '重复', '复制', '片段'],
    docsAnchor: 'guide/video-editing',
    enabled: () => useProjectStore.getState().visualSelection.clipIds.length > 0,
    disabledReason: () => '请先选择视觉片段',
    run: () => {
      const store = useProjectStore.getState()
      const ids = store.visualSelection.clipIds
      if (ids.length === 0) return
      const result = store.runVisualTimelineOp((timeline) => duplicateVisualClips(timeline, ids), {
        selectCreated: true,
      })
      if (result.changed) notifySuccess(`已重复 ${ids.length} 个视觉片段`)
      else if (result.warning) notifyWarning('无法重复视觉片段', result.warning)
    },
  })
  commandBus.register({
    id: CMD.VIDEO_RESET_TRANSFORM,
    label: 'Video · Reset Selected Clip Transform',
    description: '将选中视频/图片片段的位置/缩放/旋转/不透明度/裁剪/翻转恢复默认（可撤销）',
    keywords: ['video', 'reset', 'transform', '视频', '重置', '画面', '变换'],
    docsAnchor: 'guide/video-editing',
    enabled: () => {
      const state = useProjectStore.getState()
      const clipId = state.visualSelection.currentClipId ?? state.visualSelection.clipIds[0]
      const clip = clipId ? state.project.visualClips.find((item) => item.id === clipId) : undefined
      return Boolean(clip && clip.locked !== true)
    },
    disabledReason: () => '请先选择一个未锁定的视觉片段',
    run: () => {
      const store = useProjectStore.getState()
      const clipId =
        store.visualSelection.currentClipId ?? store.visualSelection.clipIds[0] ?? null
      if (!clipId) return
      const result = store.runVisualTimelineOp((timeline) =>
        resetVisualClipTransform(timeline, clipId),
      )
      if (result.changed) notifySuccess('已重置片段画面变换')
      else if (result.warning) notifyWarning('无法重置画面变换', result.warning)
    },
  })
  commandBus.register({
    id: CMD.VIDEO_EXTRACT_AUDIO,
    label: 'Video · Extract Embedded Audio',
    description: '将选中视频片段的内嵌音频提取到独立音频轨（默认静音原视频，可撤销）',
    keywords: ['video', 'audio', 'extract', '视频', '提取', '音频'],
    docsAnchor: 'guide/video-editing',
    enabled: () => {
      const state = useProjectStore.getState()
      const clipId = state.visualSelection.currentClipId ?? state.visualSelection.clipIds[0]
      const clip = clipId ? state.project.visualClips.find((item) => item.id === clipId) : null
      return (
        getVisualAudioExtractability(state.project, clip).ok &&
        !useVisualAudioExtractionStore.getState().busy
      )
    },
    disabledReason: () => {
      const state = useProjectStore.getState()
      const clipId = state.visualSelection.currentClipId ?? state.visualSelection.clipIds[0]
      const clip = clipId ? state.project.visualClips.find((item) => item.id === clipId) : null
      return (
        getVisualAudioExtractability(state.project, clip).reason ??
        (useVisualAudioExtractionStore.getState().busy ? '正在提取音频，请稍候' : '请先选择一个视频片段')
      )
    },
    run: async () => {
      const state = useProjectStore.getState()
      const clipId = state.visualSelection.currentClipId ?? state.visualSelection.clipIds[0]
      if (!clipId) return
      const result = await useVisualAudioExtractionStore.getState().start(clipId)
      if (!result.ok) {
        notifyWarning('无法提取音频', result.error ?? '未知错误')
      } else if (result.mutedOriginal) {
        notifySuccess('已提取音频到独立音频轨', '原视频已静音（可在检查器调整/撤销）')
      } else {
        notifyWarning('已复制音频到独立音频轨', '原视频声音保留，导出时可能双声')
      }
    },
  })
  commandBus.register({
    id: CMD.VIDEO_ADD_KEYFRAME,
    label: 'Video · Add Opacity Keyframe at Playhead',
    description: '在播放头位置为选中视觉片段添加不透明度关键帧（片段内局部时间，可撤销）',
    keywords: ['video', 'keyframe', 'animation', 'opacity', '视频', '关键帧', '动画'],
    docsAnchor: 'guide/video-editing',
    enabled: () => {
      const state = useProjectStore.getState()
      const clipId = state.visualSelection.currentClipId ?? state.visualSelection.clipIds[0]
      const clip = clipId ? state.project.visualClips.find((item) => item.id === clipId) : undefined
      const track = clip ? state.project.visualTracks.find((item) => item.id === clip.trackId) : undefined
      return Boolean(clip && clip.locked !== true && track?.locked !== true)
    },
    disabledReason: () => '请先选择一个未锁定的视觉片段',
    run: () => {
      const store = useProjectStore.getState()
      const clipId = store.visualSelection.currentClipId ?? store.visualSelection.clipIds[0] ?? null
      const clip = clipId ? store.project.visualClips.find((item) => item.id === clipId) : null
      if (!clip) return
      const localTime = Math.max(0, Math.min(clip.duration, store.currentTime - clip.startTime))
      const value = resolveVisualClipAtTime(clip, localTime).transform.opacity
      const result = store.runVisualTimelineOp((timeline) =>
        upsertVisualKeyframe(timeline, clip.id, {
          property: 'transform.opacity',
          timeSec: localTime,
          value,
          interpolation: 'linear',
        }),
      )
      if (result.changed) notifySuccess('已添加不透明度关键帧', `${localTime.toFixed(2)}s · ${value.toFixed(2)}`)
      else if (result.warning) notifyWarning('无法添加关键帧', result.warning)
    },
  })
  commandBus.register({
    id: CMD.VIDEO_REMOVE_KEYFRAME,
    label: 'Video · Remove Nearest Opacity Keyframe',
    description: '删除选中视觉片段在播放头附近最近的不透明度关键帧（可撤销）',
    keywords: ['video', 'keyframe', 'remove', '视频', '关键帧', '删除'],
    docsAnchor: 'guide/video-editing',
    enabled: () => {
      const state = useProjectStore.getState()
      const clipId = state.visualSelection.currentClipId ?? state.visualSelection.clipIds[0]
      const clip = clipId ? state.project.visualClips.find((item) => item.id === clipId) : undefined
      return Boolean(clip?.animations?.some((track) => track.keyframes.length > 0))
    },
    disabledReason: () => '选中片段没有可删除的关键帧',
    run: () => {
      const store = useProjectStore.getState()
      const clipId = store.visualSelection.currentClipId ?? store.visualSelection.clipIds[0] ?? null
      const clip = clipId ? store.project.visualClips.find((item) => item.id === clipId) : null
      if (!clip) return
      const localTime = Math.max(0, Math.min(clip.duration, store.currentTime - clip.startTime))
      let nearest: { property: string; timeSec: number; distance: number } | null = null
      for (const track of clip.animations ?? []) {
        for (const kf of track.keyframes) {
          const distance = Math.abs(kf.timeSec - localTime)
          if (!nearest || distance < nearest.distance) {
            nearest = { property: track.property, timeSec: kf.timeSec, distance }
          }
        }
      }
      if (!nearest) return
      const result = store.runVisualTimelineOp((timeline) =>
        removeVisualKeyframe(timeline, clip.id, {
          property: nearest!.property,
          timeSec: nearest!.timeSec,
        }),
      )
      if (result.changed) notifySuccess('已删除关键帧', `${nearest.property} @ ${nearest.timeSec.toFixed(2)}s`)
      else if (result.warning) notifyWarning('无法删除关键帧', result.warning)
    },
  })
  commandBus.register({
    id: CMD.VIDEO_TOGGLE_DUCKING,
    label: 'Video · Toggle Audio Ducking',
    description: '切换选中视频片段的自动闪避配置（可撤销）',
    keywords: ['video', 'ducking', 'audio', '视频', '闪避', '音频'],
    docsAnchor: 'guide/video-editing',
    enabled: () => {
      const state = useProjectStore.getState()
      const clipId = state.visualSelection.currentClipId ?? state.visualSelection.clipIds[0]
      const clip = clipId ? state.project.visualClips.find((item) => item.id === clipId) : undefined
      return Boolean(clip && clip.kind === 'video' && clip.locked !== true)
    },
    disabledReason: () => '请先选择一个未锁定的视频片段',
    run: () => {
      const store = useProjectStore.getState()
      const clipId = store.visualSelection.currentClipId ?? store.visualSelection.clipIds[0] ?? null
      const clip = clipId ? store.project.visualClips.find((item) => item.id === clipId) : null
      if (!clip) return
      const enable = clip.audioDucking?.enabled !== true
      const result = store.runVisualTimelineOp((timeline) =>
        setVisualClipAudioDucking(timeline, clip.id, { enabled: enable }),
      )
      if (result.changed) {
        notifySuccess(enable ? '已启用自动闪避（基础）' : '已停用自动闪避')
      } else if (result.warning) {
        notifyWarning('无法切换自动闪避', result.warning)
      }
    },
  })
  commandBus.register({
    id: CMD.VIDEO_APPLY_DUCKING,
    label: 'Video · Apply Ducking to Extracted Audio',
    description: '按未静音视频/MIDI 区间为选中视频的提取音频轨写入可撤销音量自动化',
    keywords: ['video', 'ducking', 'automation', '视频', '闪避', '提取音频'],
    docsAnchor: 'guide/video-editing',
    enabled: () => {
      const state = useProjectStore.getState()
      const clipId = state.visualSelection.currentClipId ?? state.visualSelection.clipIds[0]
      const clip = clipId ? state.project.visualClips.find((item) => item.id === clipId) : undefined
      return Boolean(
        clip?.linkedAudioClipId &&
          state.project.clips.some((item) => item.id === clip.linkedAudioClipId && item.kind === 'audio'),
      )
    },
    disabledReason: () => '请先选择一个已提取音频的视频片段',
    run: () => {
      const store = useProjectStore.getState()
      const clipId = store.visualSelection.currentClipId ?? store.visualSelection.clipIds[0] ?? null
      const clip = clipId ? store.project.visualClips.find((item) => item.id === clipId) : null
      if (!clip?.linkedAudioClipId) return
      const result = store.applyDuckingToAudioClip(clip.linkedAudioClipId)
      if (result.ok) notifySuccess('已应用自动闪避', `写入 ${result.points ?? 0} 个音量自动化点（可撤销）`)
      else notifyWarning('无法应用自动闪避', result.error ?? '未知错误')
    },
  })
  commandBus.register({
    id: CMD.VIDEO_ADD_BEAT_MARKER,
    label: 'Video · Add Beat Marker at Playhead',
    description: '在播放头添加手动节拍点（参与时间线吸附与保存，可撤销）',
    keywords: ['video', 'beat', 'marker', 'snap', '视频', '节拍', '吸附'],
    docsAnchor: 'guide/video-editing',
    enabled: () => {
      const state = useProjectStore.getState()
      const markers = state.project.beatMarkers ?? []
      return !markers.some((time) => Math.abs(time - state.currentTime) < 0.04)
    },
    disabledReason: () => '当前位置已有节拍点，请先移动播放头',
    run: () => {
      const store = useProjectStore.getState()
      const added = store.addBeatMarker(store.currentTime)
      if (added) notifySuccess('已添加节拍点', `${store.currentTime.toFixed(2)}s`)
    },
  })
  commandBus.register({
    id: CMD.VIDEO_TOGGLE_SNAP,
    label: 'Video · Toggle Timeline Snap',
    description: '切换视频时间线拖动/裁剪吸附',
    keywords: ['video', 'snap', '视频', '吸附'],
    docsAnchor: 'guide/video-editing',
    run: () => {
      useProjectStore.getState().setView('video')
      window.dispatchEvent(new CustomEvent('mondo:toggleVideoTimelineSnap'))
    },
  })
  commandBus.register({
    id: CMD.REVERB_BUS_TOGGLE,
    label: 'Toggle Reverb Bus',
    description: '开关全局混响总线（实时播放与离线 Bounce 共用）',
    keywords: ['reverb', 'bus', '混响', '总线'],
    checked: () => useProjectStore.getState().ui.reverbBusEnabled,
    run: () => {
      const enabled = useProjectStore.getState().ui.reverbBusEnabled
      useProjectStore.getState().setReverbBusEnabled(!enabled)
    },
  })
}

// ---------- Transport (L8.1) ----------

export function registerTransportCommands(): void {
  commandBus.register({
    id: CMD.TRANSPORT_PLAY_PAUSE,
    label: '播放 / 暂停',
    shortcut: 'Space',
    run: async () => {
      const s = useProjectStore.getState()
      const engine = getAudioEngine()
      if (s.ui.view === 'performance') return
      if (s.ui.view === 'detail') {
        if (engine.isPlaying) {
          engine.pause()
          s.setPlaying(false)
          s.setPaused(true)
        } else {
          await playDetailClip()
        }
        return
      }
      if (s.ui.view === 'score') {
        if (engine.isPlaying) {
          engine.pause()
          s.setPlaying(false)
          s.setPaused(true)
        } else {
          await playScoreClip()
        }
        return
      }
      if (engine.isPlaying) {
        engine.pause()
        s.setPlaying(false)
        s.setPaused(true)
        return
      }
      await engine.play(s.project.tracks, s.project.clips, s.currentTime, {
        tempoBpm: s.project.tempo,
        timeSig: s.project.timeSignature,
        loopStart: s.loopStart,
        loopEnd: s.loopEnd,
      })
      s.setPlaying(true)
      s.setPaused(false)
      s.setPlayStartMarker(s.currentTime)
    },
  })

  commandBus.register({
    id: CMD.TRANSPORT_STOP,
    label: '停止',
    run: () => {
      const s = useProjectStore.getState()
      const engine = getAudioEngine()
      const t = engine.getCurrentTime()
      engine.stop()
      s.setCurrentTime(t)
      s.setPlaying(false)
      s.setPaused(false)
    },
  })

  commandBus.register({
    id: CMD.TRANSPORT_GO_START,
    label: '回到开头',
    shortcut: 'Home',
    run: () => {
      const s = useProjectStore.getState()
      if (s.ui.view === 'detail') {
        const ctx = detailClipContext()
        if (ctx) {
          seekDetailClip(0)
          return
        }
      }
      if (s.ui.view === 'score') {
        const ctx = scoreClipContext()
        if (ctx) {
          seekScoreClip(ctx.clip.startTime)
          return
        }
      }
      s.setCurrentTime(0)
      s.setPaused(false)
      s.clearPlayStartMarker()
      void getAudioEngine().seek(s.project.tracks, s.project.clips, 0)
    },
  })

  commandBus.register({
    id: CMD.TRANSPORT_GO_END,
    label: '跳到结尾',
    shortcut: 'End',
    run: () => {
      const s = useProjectStore.getState()
      if (s.ui.view === 'detail') {
        const ctx = detailClipContext()
        if (ctx) {
          seekDetailClip(ctx.clip.duration)
          return
        }
      }
      if (s.ui.view === 'score') {
        const ctx = scoreClipContext()
        if (ctx) {
          seekScoreClip(ctx.clip.startTime + ctx.clip.duration)
          return
        }
      }
      let max = 0
      for (const c of s.project.clips) max = Math.max(max, c.startTime + c.duration)
      s.setCurrentTime(max)
      s.setPaused(false)
      s.clearPlayStartMarker()
      void getAudioEngine().seek(s.project.tracks, s.project.clips, max)
    },
  })

  commandBus.register({
    id: CMD.TRANSPORT_PREV_EDGE,
    label: '上一个片段边缘',
    shortcut: 'Ctrl+ArrowLeft',
    run: () => {
      const s = useProjectStore.getState()
      if (s.ui.view === 'detail') {
        const ctx = detailClipContext()
        if (ctx) {
          seekDetailClip(0)
          return
        }
      }
      if (s.ui.view === 'score') {
        const ctx = scoreClipContext()
        if (ctx) {
          seekScoreClip(ctx.clip.startTime)
          return
        }
      }
      const edges = new Set<number>([0, s.currentTime])
      for (const c of s.project.clips) {
        edges.add(c.startTime)
        edges.add(c.startTime + c.duration)
      }
      if (s.loopStart !== null) edges.add(s.loopStart)
      if (s.loopEnd !== null) edges.add(s.loopEnd)
      const sorted = Array.from(edges).sort((a, b) => a - b)
      const prev = [...sorted].reverse().find((t) => t < s.currentTime - 0.001) ?? 0
      s.setCurrentTime(prev)
      s.setPaused(false)
      s.clearPlayStartMarker()
      void getAudioEngine().seek(s.project.tracks, s.project.clips, prev)
    },
  })

  commandBus.register({
    id: CMD.TRANSPORT_NEXT_EDGE,
    label: '下一个片段边缘',
    shortcut: 'Ctrl+ArrowRight',
    run: () => {
      const s = useProjectStore.getState()
      if (s.ui.view === 'detail') {
        const ctx = detailClipContext()
        if (ctx) {
          seekDetailClip(ctx.clip.duration)
          return
        }
      }
      if (s.ui.view === 'score') {
        const ctx = scoreClipContext()
        if (ctx) {
          seekScoreClip(ctx.clip.startTime + ctx.clip.duration)
          return
        }
      }
      const edges = new Set<number>([])
      for (const c of s.project.clips) {
        edges.add(c.startTime)
        edges.add(c.startTime + c.duration)
      }
      if (s.loopStart !== null) edges.add(s.loopStart)
      if (s.loopEnd !== null) edges.add(s.loopEnd)
      const sorted = Array.from(edges).sort((a, b) => a - b)
      const next = sorted.find((t) => t > s.currentTime + 0.001)
      if (next === undefined) return
      s.setCurrentTime(next)
      s.setPaused(false)
      s.clearPlayStartMarker()
      void getAudioEngine().seek(s.project.tracks, s.project.clips, next)
    },
  })

  commandBus.register({
    id: CMD.TRANSPORT_SET_TEMPO,
    label: 'Set Tempo',
    run: (ctx) => {
      const bpm = ctx.payload as number
      if (typeof bpm !== 'number') return
      useProjectStore.getState().setProjectTempo(bpm)
    },
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_TIME_SIG_4_4,
    label: '4/4',
    checked: () => useProjectStore.getState().project.timeSignature === '4/4',
    run: () => useProjectStore.getState().setProjectTimeSignature('4/4'),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_TIME_SIG_3_4,
    label: '3/4',
    checked: () => useProjectStore.getState().project.timeSignature === '3/4',
    run: () => useProjectStore.getState().setProjectTimeSignature('3/4'),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_TIME_SIG_6_8,
    label: '6/8',
    checked: () => useProjectStore.getState().project.timeSignature === '6/8',
    run: () => useProjectStore.getState().setProjectTimeSignature('6/8'),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_TIME_SIG_7_8,
    label: '7/8',
    checked: () => useProjectStore.getState().project.timeSignature === '7/8',
    run: () => useProjectStore.getState().setProjectTimeSignature('7/8'),
  })

  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_C_MAJ,
    label: 'C Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'C' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'C', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_G_MAJ,
    label: 'G Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'G' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'G', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_D_MAJ,
    label: 'D Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'D' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'D', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_A_MAJ,
    label: 'A Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'A' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'A', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_E_MAJ,
    label: 'E Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'E' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'E', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_B_MAJ,
    label: 'B Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'B' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'B', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_FSHARP_MAJ,
    label: 'F# Major',
    checked: () =>
      useProjectStore.getState().project.key.root === 'F#' &&
      useProjectStore.getState().project.key.mode === 'major',
    run: () => useProjectStore.getState().setProjectKey({ root: 'F#', mode: 'major' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_A_MIN,
    label: 'A Minor',
    checked: () =>
      useProjectStore.getState().project.key.root === 'A' &&
      useProjectStore.getState().project.key.mode === 'minor',
    run: () => useProjectStore.getState().setProjectKey({ root: 'A', mode: 'minor' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_E_MIN,
    label: 'E Minor',
    checked: () =>
      useProjectStore.getState().project.key.root === 'E' &&
      useProjectStore.getState().project.key.mode === 'minor',
    run: () => useProjectStore.getState().setProjectKey({ root: 'E', mode: 'minor' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_B_MIN,
    label: 'B Minor',
    checked: () =>
      useProjectStore.getState().project.key.root === 'B' &&
      useProjectStore.getState().project.key.mode === 'minor',
    run: () => useProjectStore.getState().setProjectKey({ root: 'B', mode: 'minor' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_D_MIN,
    label: 'D Minor',
    checked: () =>
      useProjectStore.getState().project.key.root === 'D' &&
      useProjectStore.getState().project.key.mode === 'minor',
    run: () => useProjectStore.getState().setProjectKey({ root: 'D', mode: 'minor' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_SET_KEY_G_MIN,
    label: 'G Minor',
    checked: () =>
      useProjectStore.getState().project.key.root === 'G' &&
      useProjectStore.getState().project.key.mode === 'minor',
    run: () => useProjectStore.getState().setProjectKey({ root: 'G', mode: 'minor' }),
  })
  commandBus.register({
    id: CMD.TRANSPORT_TOGGLE_METRONOME,
    label: 'Toggle Metronome',
    shortcut: 'Shift+M',
    checked: () => useProjectStore.getState().project.metronomeEnabled === true,
    run: () => {
      useProjectStore.getState().toggleMetronome()
    },
  })

  commandBus.register({
    id: CMD.TRANSPORT_TOGGLE_METRONOME_MUTE,
    label: '静音节拍器',
    shortcut: 'M',
    enabled: () => useProjectStore.getState().project.metronomeEnabled === true,
    checked: () => useProjectStore.getState().project.metronomeMuted === true,
    run: () => {
      useProjectStore.getState().toggleMetronomeMute()
    },
  })
}

// ---------- Piano Roll (L8.2 / L8.3) ----------
export function registerPianoRollCommands(): void {
  commandBus.register({
    id: CMD.PIANOROLL_TOOL_SELECT,
    label: 'Piano Roll · Select',
    checked: () => useProjectStore.getState().pianoRollTool === 'select',
    run: () => useProjectStore.getState().setPianoRollTool('select'),
  })
  commandBus.register({
    id: CMD.PIANOROLL_TOOL_DRAW,
    label: 'Piano Roll · Draw',
    checked: () => useProjectStore.getState().pianoRollTool === 'draw',
    run: () => useProjectStore.getState().setPianoRollTool('draw'),
  })
  commandBus.register({
    id: CMD.PIANOROLL_TOOL_ERASE,
    label: 'Piano Roll · Erase',
    checked: () => useProjectStore.getState().pianoRollTool === 'erase',
    run: () => useProjectStore.getState().setPianoRollTool('erase'),
  })
  commandBus.register({
    id: CMD.PIANOROLL_SELECT_ALL,
    label: 'Select All Notes',
    shortcut: 'CmdOrCtrl+A',
    enabled: () => useProjectStore.getState().currentClipId !== null,
    run: () => {
      const cid = useProjectStore.getState().currentClipId
      if (cid) useProjectStore.getState().selectAllNotes(cid)
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_DELETE,
    label: 'Delete Notes',
    shortcut: 'Delete',
    shortcutPriority: 10,
    description: '删除钢琴卷帘中选中的音符（优先于普通片段删除）',
    keywords: ['delete notes', '删除音符'],
    enabled: () => {
      const s = useProjectStore.getState()
      return (s.pianoRollSelection?.noteIds.length ?? 0) > 0 && s.currentClipId !== null
    },
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds
      if (!ids || ids.length === 0 || !s.currentClipId) return
      s.removeMidiNotes(s.currentClipId, ids)
      s.setPianoRollSelection({ noteIds: [], pitchMin: 0, pitchMax: 0 })
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_SCALE_HIGHLIGHT,
    label: 'Scale Highlight',
    shortcut: 'Shift+H',
    checked: () => useProjectStore.getState().scaleHighlightEnabled,
    run: () => useProjectStore.getState().toggleScaleHighlight(),
  })
  commandBus.register({
    id: CMD.PIANOROLL_QUANTIZE_BAR,
    label: 'Quantize · Bar',
    enabled: () => useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds ?? []
      if (s.currentClipId) s.quantizeMidiNotes(s.currentClipId, ids, 'bar')
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_QUANTIZE_BEAT,
    label: 'Quantize · Beat',
    shortcut: 'Q',
    enabled: () => useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds ?? []
      if (s.currentClipId) s.quantizeMidiNotes(s.currentClipId, ids, 'beat')
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_QUANTIZE_HALF,
    label: 'Quantize · 1/2',
    enabled: () => useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds ?? []
      if (s.currentClipId) s.quantizeMidiNotes(s.currentClipId, ids, 'half')
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_QUANTIZE_SIXTEENTH,
    label: 'Quantize · 1/16',
    shortcut: 'Shift+Q',
    enabled: () => useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds ?? []
      if (s.currentClipId) s.quantizeMidiNotes(s.currentClipId, ids, 'sixteenth')
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_COPY,
    label: 'Copy Notes',
    shortcut: 'CmdOrCtrl+C',
    enabled: () => {
      const s = useProjectStore.getState()
      return s.currentClipId !== null && (s.pianoRollSelection?.noteIds.length ?? 0) > 0
    },
    run: () => {
      const s = useProjectStore.getState()
      const ids = s.pianoRollSelection?.noteIds ?? []
      if (s.currentClipId && ids.length > 0) s.copyMidiNotes(s.currentClipId, ids)
    },
  })
  commandBus.register({
    id: CMD.PIANOROLL_PASTE,
    label: 'Paste Notes',
    shortcut: 'CmdOrCtrl+V',
    enabled: () =>
      useProjectStore.getState().pianoRollClipboard !== null &&
      useProjectStore.getState().currentClipId !== null,
    run: () => {
      const s = useProjectStore.getState()
      if (s.currentClipId && s.pianoRollClipboard) {
        s.pasteMidiNotes(s.currentClipId)
      }
    },
  })
}