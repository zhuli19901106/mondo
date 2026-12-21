// 事务 diff 的中文摘要格式化（操作记录弹窗 / AI 工具预览卡共用）。
import type { ProjectDiffSummary } from './transactionService'

const FIELD_LABELS: Record<string, string> = {
  name: '名称',
  sampleRate: '采样率',
  tempo: '速度',
  masterGain: '主音量',
  timeSignature: '拍号',
  key: '调性',
  metronomeEnabled: '节拍器开关',
  metronomeMuted: '节拍器静音',
  metronomePattern: '节拍器模式',
  metronomeSound: '节拍器音色',
  metronomeGain: '节拍器音量',
}

export function formatProjectDiffSummary(diff: ProjectDiffSummary): string {
  const parts: string[] = []
  if (diff.changedFields.length > 0) {
    parts.push(`字段：${diff.changedFields.map((field) => FIELD_LABELS[field] ?? field).join('、')}`)
  }
  if (diff.tracksAdded.length > 0) parts.push(`轨道 +${diff.tracksAdded.length}`)
  if (diff.tracksRemoved.length > 0) parts.push(`轨道 -${diff.tracksRemoved.length}`)
  if (diff.tracksChanged.length > 0) parts.push(`轨道改动 ${diff.tracksChanged.length}`)
  if (diff.clipsAdded.length > 0) parts.push(`片段 +${diff.clipsAdded.length}`)
  if (diff.clipsRemoved.length > 0) parts.push(`片段 -${diff.clipsRemoved.length}`)
  if (diff.clipsChanged.length > 0) parts.push(`片段改动 ${diff.clipsChanged.length}`)
  if (diff.chordsChanged) parts.push('和弦轨有变化')
  if (diff.seedsChanged) parts.push('种子有变化')
  if (diff.groupsChanged) parts.push('分组有变化')
  return parts.length > 0 ? parts.join('；') : '无工程变化'
}
