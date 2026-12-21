// R0-AI / R0.5：AI 工具能力元数据单一来源（docsAnchor / manualPath / exposure / 预览策略）。
// MONDO_TOOLS 的执行定义在 tools.ts；本轮把能力元数据与预览策略从 toolCatalog/tools 两处重复
// 收敛到此注册表，toolCatalog、审计脚本、帮助能力目录与校验测试统一读取。

export type AiToolExposure = 'read' | 'write-preview' | 'transport' | 'history' | 'io'

export interface AiToolMeta {
  docsAnchor: string
  manualPath: string
  exposure: AiToolExposure
}

export const AI_TOOL_METADATA: Record<string, AiToolMeta> = {
  project_get_snapshot: {
    docsAnchor: 'help/ai-tools',
    manualPath: '只读：助手面板或命令面板查看当前工程摘要',
    exposure: 'read',
  },
  project_update: {
    docsAnchor: 'command:file:projectSettings',
    manualPath: '文件 > 工程设置…（名称/速度/拍号/调性）',
    exposure: 'write-preview',
  },
  audio_import: {
    docsAnchor: 'command:file:importAudio',
    manualPath: '文件 > 导入音频…（Ctrl+I）',
    exposure: 'write-preview',
  },
  musicxml_import: {
    docsAnchor: 'command:file:importMusicXml',
    manualPath: '文件 > 导入 MusicXML…',
    exposure: 'write-preview',
  },
  sampler_create: {
    docsAnchor: 'command:clip:createSampler',
    manualPath: '选中音频片段 > 片段 > 创建采样器',
    exposure: 'write-preview',
  },
  sampler_update: {
    docsAnchor: 'command:clip:createSampler',
    manualPath: '轨道头采样器按钮 > 采样乐器编辑器',
    exposure: 'write-preview',
  },
  transport_seek: {
    docsAnchor: 'help/ai-tools',
    manualPath: '时间标尺或播放头点击定位',
    exposure: 'transport',
  },
  transport_play: {
    docsAnchor: 'command:transport:playPause',
    manualPath: '传输栏播放/暂停（Space）',
    exposure: 'transport',
  },
  transport_pause: {
    docsAnchor: 'command:transport:playPause',
    manualPath: '传输栏暂停',
    exposure: 'transport',
  },
  transport_stop: {
    docsAnchor: 'command:transport:stop',
    manualPath: '传输栏停止',
    exposure: 'transport',
  },
  track_add: {
    docsAnchor: 'command:multitrack:addAudio',
    manualPath: '多轨 > 新增音频轨 / 新增 MIDI 轨',
    exposure: 'write-preview',
  },
  track_update: {
    docsAnchor: 'help/ai-tools',
    manualPath: '轨道头右键菜单（重命名/静音/独奏/颜色）',
    exposure: 'write-preview',
  },
  clip_update: {
    docsAnchor: 'command:clip:rename',
    manualPath: '片段右键 > 重命名 / 属性 / 增益 / 颜色',
    exposure: 'write-preview',
  },
  midi_create_clip: {
    docsAnchor: 'help/ai-tools',
    manualPath: '演奏台录制 Take 或导入 MIDI/MusicXML 创建 MIDI 片段',
    exposure: 'write-preview',
  },
  midi_get_notes: {
    docsAnchor: 'help/ai-tools',
    manualPath: '双击 MIDI 片段进入钢琴卷帘查看音符（只读）',
    exposure: 'read',
  },
  midi_set_notes: {
    docsAnchor: 'help/ai-tools',
    manualPath: '钢琴卷帘绘制/移动/删除音符或替换 MIDI 片段音符',
    exposure: 'write-preview',
  },
  clip_duplicate: {
    docsAnchor: 'command:edit:duplicate',
    manualPath: '编辑 > 创建副本（Ctrl+D）',
    exposure: 'write-preview',
  },
  clip_delete: {
    docsAnchor: 'command:edit:delete',
    manualPath: '编辑 > 删除（Delete）',
    exposure: 'write-preview',
  },
  track_delete: {
    docsAnchor: 'command:multitrack:delete',
    manualPath: '轨道头右键 > 删除轨道',
    exposure: 'write-preview',
  },
  style_adapt: {
    docsAnchor: 'help/ai-tools',
    manualPath: '编排工具栏 > 风格抽屉（风格改编）',
    exposure: 'write-preview',
  },
  project_save: {
    docsAnchor: 'command:file:save',
    manualPath: '文件 > 保存（Ctrl+S）',
    exposure: 'io',
  },
  render_midi_to_audio: {
    docsAnchor: 'command:clip:renderMidiToAudio',
    manualPath: '片段右键或命令面板 > 把 MIDI 片段转为音频',
    exposure: 'write-preview',
  },
  render_audio_preview: {
    docsAnchor: 'help/ai-tools',
    manualPath: '双击音频片段 > 编辑器波形预览/选区（只读）',
    exposure: 'read',
  },
  analyze_mix: {
    docsAnchor: 'command:effects:analyzeMix',
    manualPath: '效果 > 混音分析（只读）',
    exposure: 'read',
  },
  analyze_track: {
    docsAnchor: 'help/ai-tools',
    manualPath: '混音分析/轨道电平查看单轨指标（只读）',
    exposure: 'read',
  },
  score_coach_report: {
    docsAnchor: 'command:view:switchScore',
    manualPath: '视图 > 乐谱（教练/练习报告，只读）',
    exposure: 'read',
  },
  metronome_update: {
    docsAnchor: 'command:transport:toggleMetronome',
    manualPath: '传输栏节拍器开关/设置（M 按钮与齿轮）',
    exposure: 'write-preview',
  },
  undo: {
    docsAnchor: 'command:edit:undo',
    manualPath: '编辑 > 撤销（Ctrl+Z）',
    exposure: 'history',
  },
  redo: {
    docsAnchor: 'command:edit:redo',
    manualPath: '编辑 > 重做（Ctrl+Y）',
    exposure: 'history',
  },
}

export function getAiToolMetadata(name: string): AiToolMeta | null {
  return AI_TOOL_METADATA[name] ?? null
}

export function requireAiToolMetadata(name: string): AiToolMeta {
  const meta = AI_TOOL_METADATA[name]
  if (!meta) throw new Error(`AI tool metadata missing: ${name}`)
  return meta
}

/** 写工具（write-preview）必须先 dry-run 预览；其余工具即时执行。 */
export function aiToolRequiresPreview(name: string): boolean {
  return AI_TOOL_METADATA[name]?.exposure === 'write-preview'
}
