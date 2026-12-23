// R2-A：视频片段提取音频资格判定（检查器/右键菜单/命令复用；纯函数）
import type { Project } from '../audio/Clip'
import type { VisualClip } from './model'

export interface VisualAudioExtractability {
  ok: boolean
  reason: string | null
}

export function getVisualAudioExtractability(
  project: Project,
  clip: VisualClip | null | undefined,
): VisualAudioExtractability {
  if (!clip) return { ok: false, reason: '请选择时间线中的视频片段' }
  if (clip.kind !== 'video') return { ok: false, reason: '只有视频片段可以提取音频' }
  const track = project.visualTracks.find((item) => item.id === clip.trackId)
  if (clip.locked === true || track?.locked === true) {
    return { ok: false, reason: '片段或所在轨道已锁定' }
  }
  const media = project.media?.[clip.mediaId]
  if (!media || media.kind !== 'video') {
    return { ok: false, reason: '视频片段缺少关联的媒体元数据' }
  }
  if (media.video?.hasAudio === false) {
    return { ok: false, reason: '该视频没有内嵌音频' }
  }
  if (
    clip.linkedAudioClipId &&
    project.clips.some((item) => item.id === clip.linkedAudioClipId)
  ) {
    return { ok: false, reason: '该视频片段已提取音频，可在音频工作区编辑' }
  }
  return { ok: true, reason: null }
}
