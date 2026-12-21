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
