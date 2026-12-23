// R0-BE 帮助文档中心使用指南：带稳定锚点与关联能力检索词，可跳转到统一能力目录筛选。

export interface HelpGuide {
  id: string
  anchor: string
  title: string
  summary: string
  steps: readonly string[]
  /** 点击“查找相关命令”时写入能力目录搜索框的检索词。 */
  query: string
}

export const HELP_GUIDES: readonly HelpGuide[] = [
  {
    id: 'quick-start',
    anchor: 'guide/quick-start',
    title: '快速上手',
    summary:
      '工程保存为目录（project.json + media/ + 可选 media/instruments/ SF2）；旧 schema 加载时自动迁移。',
    steps: [
      '文件 > 新建 创建空工程。',
      '文件 > 导入音频… / 导入 MIDI… 载入素材。',
      '把片段拖到编排区轨道；空格播放/暂停，Home 回到开头。',
      'Ctrl+Shift+M 离线 Bounce 导出 WAV；Ctrl+S 保存工程。',
    ],
    query: '导入',
  },
  {
    id: 'effects',
    anchor: 'guide/effects',
    title: '效果器与预设',
    summary:
      '17 类内置效果：增益、声像、反相、10 段 EQ、压缩、延迟、滤波、混响、失真、合唱、镶边、移相、限制器、颤音、多段动态、自动声像、噪声门（AudioWorklet）。',
    steps: [
      '点击轨道头 FX 打开效果器架，底部“+ 添加效果”选择类型。',
      '每张效果卡可选内置/用户预设；☆ 收藏；＋ 保存当前参数为自定义预设。',
      '标题栏“导出/导入”备份或合并预设库 JSON（mondo.effect-presets v1）。',
      '底部“复制到全部轨道”批量应用当前效果链（单次 Ctrl+Z 可撤销）。',
    ],
    query: '效果',
  },
  {
    id: 'audio-hardware',
    anchor: 'guide/audio-hardware',
    title: '音频硬件与延迟',
    summary: '默认引擎/录音/导出统一 48kHz；硬件偏好保存在应用用户设置中，不写入工程 schema。',
    steps: [
      '编辑 > 首选项 > 音频硬件：查看输入/输出设备与引擎诊断。',
      '选择默认输入/输出并持久化；禁用不需要的设备会过滤下拉并可随时重新启用。',
      '运行“诊断自检与声道测试”，播放左右声道 440/660Hz 测试音。',
      '设备热插拔自动刷新；不可用的已保存输出会标注“已保存设备（不可用）”。',
    ],
    query: '首选项',
  },
  {
    id: 'history',
    anchor: 'guide/history',
    title: '撤销与操作记录',
    summary: '所有编辑经事务服务提交，可单步撤销/重做并记录操作来源（manual/accepted/agent）。',
    steps: [
      'Ctrl+Z / Ctrl+Y 撤销与重做；Ctrl+R 重复上次命令。',
      '命令面板搜索 edit:transactionHistory 打开操作记录并导出 JSON。',
      'AI 写工具先试运行预览，接受后单事务执行并记录 agent Provenance。',
      '操作记录仅保存在应用级 localStorage（最近 100 条），不写入工程文件。',
    ],
    query: '操作记录',
  },
  {
    id: 'video-editing',
    anchor: 'guide/video-editing',
    title: '视频剪辑与 MP4 导出',
    summary:
      '离线传统剪辑：导入视频/图片、时间线手动剪辑、预览、提取内嵌音频到 DAW 与 MP4 导出；不依赖任何 AI 服务。',
    steps: [
      '在视图菜单选择“视频”，或运行命令 view:switchVideo；从媒体库导入视频/图片，也可拖入本地文件。',
      '“配色/文字”在时间线点击“+ 字幕轨”或“+ 文本”创建文本片段，在检查器编辑文本、字体/字号/字重/颜色/背景/描边/阴影/对齐/行距/安全区，以及样式预设与批量应用到全部字幕；SRT/VTT 可经“导入字幕”或 video:importSubtitle 导入，导出用 SRT/VTT 命令/按钮。',
      '把媒体加入视觉时间线后拖动/裁剪/分割/删除/波纹删除/复制粘贴/重复；支持吸附、缩放、Shift 多选与片段右键菜单。',
      '选中片段后在检查器调整变换/滤镜/调色/混合模式/变速/倒放/定格/转场/蒙版/色度键/关键帧/自动闪避；“提取音频”默认静音原视频并生成可在音频工作区继续编辑的 AudioClip（支持独立/复制/仅音频模式与速度倒放映射）。',
      '关键帧面板在播放头添加/删除属性关键帧并选择插值；节拍点可加入时间线吸附；响度显示 RMS/峰值/近似 LUFS（本地估算，非认证）。',
      '保存/另存后重开工程；媒体缺失时通过“重链缺失媒体”替换。导出用“导出视频 MP4”，取消/失败不会覆盖旧目标。',
      '首选项“视频”可设置默认导出、图片时长、代理开关/高度、受管或链接存储、缓存上限，以及新工程默认画布宽高/帧率。',
      '选中片段可打包为“复合片段”（检查器进入内部编辑）；调色工作区提供示波器（含 RGB Parade/矢量）与效果预设包；多蒙版/钢笔路径关键帧、多机位基础切换与批量导出在视频工作区头部入口；多序列支持独立视觉与音频/MIDI 轨并各自 Bounce/导出；本地模板包、本地字体资源库与本地字幕/转写搜索（含时间范围）离线可用。',
      '工程诊断（视频工作区“工程诊断…”）显示片段统计、Canvas2D 同源原因、代理覆盖与缓存；长素材（≥120s）或高分辨率视频可自动生成预览代理，导出仍用原媒体。',
    ],
    query: '视频',
  },
  {
    id: 'troubleshooting',
    anchor: 'guide/troubleshooting',
    title: '快捷键与故障排查',
    summary: '所有弹窗支持 Esc 关闭与焦点陷阱；错误以非阻塞通知提示并写入日志。',
    steps: [
      'Ctrl+Shift+P 打开命令面板，可搜索命令/禁用原因/快捷键。',
      'Ctrl+Shift+A 显示或隐藏 AI 助手。',
      '异常日志位于用户数据目录 logs/errors.log（帮助菜单可打开日志目录）。',
      'Esc 关闭当前弹窗或面板；确认弹窗默认焦点在取消按钮。',
    ],
    query: '快捷键',
  },
]
