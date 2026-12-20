# 架构契约与工程规范（规划包）

> 本文把总纲中的抽象落成后续实现必须遵守的契约。实现可渐进迁移，但新代码不得违背这些边界。

## 1. 五层架构

```
交互体验层  views / components / workspaces / panels / tools / menus / command palette
      │  只通过 CapabilityRegistry、store actions、事务接口交互
能力内核层  CapabilityRegistry / EffectRegistry / DeviceManager / TransactionService / SoundSourceResolver
      │  统一能力描述、参数校验、启用原因、预览/提交、设备与音源解析
文档数据层  ProjectDocument / EditorContext / UserConfig / WorkspaceState / HistoryTransaction
      │  单一事实源、schema 版本与迁移、无隐藏写入
音频时间层  AudioEngine(实时) = graph + 调度；Bounce/Batch(离线) 同图；Recorder；分析模块
      │  共享算法/参数/采样率/时间模型；实时与离线一致
Agent与帮助  Agent 工具适配（读注册表+快照+提案→事务）；Docs/Help 站点与上下文帮助（锚点来自注册表）
```

## 2. 数据模型契约

### 2.1 ProjectDocument（工程数据）
- `Project`：名称、采样率口径、速度/拍号/调号、主输出/总线设置、轨道列表、剪辑、标记、和弦/种子等（按 schema 版本显式字段）。
- `SourceMedia`：媒体 id、原始路径/工程内路径、名称、采样率/通道/位深、时长、波形缓存键、缺失状态；不直接等同于时间线 clip。
- `Clip`：`AudioClip` / `MidiClip`；引用 trackId、sourceMediaId 或内嵌 MIDI 数据、startTime/offset/duration、gain/fade、loop、关键帧/自动化、颜色/锁定等。
- `Track` / `Bus`：kind（audio/midi/bus）、名称/颜色、gain/pan、mute/solo/armed、输入/输出路由、sends、effects、automation、visibility 分组。
- `EffectInstance`：id、type/effectId、enabled、params、作用域显式由所属对象决定（clip/track/bus/master）。
- `AutomationLane` / `Envelope`：参数、时间点/曲线、作用对象（clip/track/effect/master）。
- `Marker`：时间、名称/颜色/类型（cue 等）、可选区间；CD 专用类型不做。
- **持久化只存业务/布局/偏好字段**；运行时会话状态（选区、播放头、当前工具、临时预览）不进工程 schema。

### 2.2 EditorContext（会话上下文，不持久化进工程）
- `timeSelection: {start, end} | null`
- `selectedClipIds: string[]`, `currentClipId?: string`
- `selectedTrackIds: string[]`, `currentTrackId?: string`
- `playheadSec`, `isPlaying/isRecording`, `loopRange`
- `activeTool: 'move'|'razor'|'slip'|'timeSelection'|'marquee'|...`
- `clipboardSlots: 5 slots`（带数据类型与来源元数据）
- `effectEditTarget: {scope:'clip'|'track'|'bus'|'master', id}`
- `viewContext`：当前编辑器、当前面板、当前波形/源/片段范围
- 命令必须声明需要哪些上下文；禁用时返回可读原因。

### 2.3 UserConfig（全局配置，存 `~/.mondo`）
- 包含：恢复上次工程、窗口状态、最近工程、MIDI 权限、AI 配置引用、快捷键、工作区/面板布局、时间显示默认、自动保存、音频硬件（DeviceManager 配置）、播放/录音默认、效果/缓存等。
- 设备配置唯一来源：
  - `inputs[]`: `{ deviceId, label, enabled, isDefault, channelCount, sampleRateCapabilities?, notes? }`
  - `outputs[]`: 同上 + 默认输出/时钟；声道映射（左/右来源）
  - `audio`: `{ sampleRate, latencyMode/bufferRequest, clockSource?, requested/actual diagnostics }`
  - 虚拟回环输入由 DeviceManager 注册为普通 input（例如 `windows-wasapi-loopback`），不再有“系统内录全局模式”。

### 2.4 HistoryTransaction / Provenance
- `{ id, label, source: 'manual'|'process'|'agent'|'system', timestamp, beforeSnapshot, afterSnapshot, affectedEntities, undoCoalesceKey?, provenance }`
- 合并规则按操作语义配置（例如拖动推子可短窗合并，不同轨/不同设备选择不可合并）；合并键含对象与值，不允许无差别按 label 合并。
- 失败/取消的事务不得改变工程；`Repeat Last Command` 有可重放参数描述（或明确不可重放）。

## 3. CapabilityRegistry 契约

每个能力描述（概念形态，具体 TS 类型实现时确定）：

```ts
interface CapabilityDescriptor {
  id: string // 全局唯一，如 'edit:cut' / 'effects:normalize' / 'multitrack:addAudio'
  group: string // 菜单/命令面板分类，与顶层菜单语义对齐
  label: string
  labelEn?: string
  keywords: string[]
  requires: Array<'project'|'audioClip'|'midiClip'|'track'|'timeSelection'|'marker'|'clipboard'|'deviceInput'>
  params?: ParamSchema // 参数声明（范围/单位/默认/枚举/文案）
  enabled(ctx: ContextSnapshot): { ok: boolean; reason?: string } // 禁用必须有原因
  run(ctx, params, tx: TransactionService): Promise<CapabilityResult> // 修改类内部可先生成 proposal
  preview?: boolean // 是否强制先预览/试听
  shortcut?: string | string[] // 冲突检测在注册表层处理
  undoLabel?: string
  realtimeOffline?: 'shared'|'liveOnly'|'offlineOnly'
  docsAnchor?: string // 帮助页面锚点
  agent?: { exposure: 'read'|'preview'|'confirm'|'disabled'; schema?: unknown }
  testId?: string
}
```

派生关系：
- **菜单栏 / 右键菜单 / 工具栏 / 快捷键 / 命令面板（Ctrl+K）/ 收藏 / Agent 工具 / 帮助命令索引 / E2E 定位** 全部读取同一注册表；禁止在 React 组件里再写一套重复执行逻辑。
- 菜单策略：一级高频；低频子菜单/上下文/命令面板；禁用展示原因；不展示不存在的假功能。
- 帮助覆盖测试：注册表 `id` 与命令参考文档锚点双向校验。

## 4. EffectRegistry 与音频处理契约

```ts
interface EffectDescriptor {
  id: string
  category: 'generate'|'amplitudeDynamics'|'delayEcho'|'diagnostics'|'filterEq'|'modulation'|'noiseReduction'|'reverb'|'special'|'stereoImage'|'timePitch'
  label: string
  kind: 'realtime' | 'process' // 实时效果 vs 一次性处理
  scopes: Array<'clip'|'track'|'bus'|'master'>
  params: ParamDescriptor[] // 范围/单位/对数/默认/格式化/曲线可视化
  liveRender?: (ctx: BaseAudioContext, nodeFactory, params) => EffectNodes
  offlineRender?: (ctx: OfflineAudioContext, buffer, params, range) => AudioBuffer // 与 live 共享算法映射
  presets: PresetDescriptor[]
  supportsPreview: boolean
  docsAnchor: string
  qualityNotes: string // 能力边界/非商业级说明
}
```

规则：
- 实时与离线参数映射共用纯函数；Bounce/Batch 与播放一致，golden WAV 断言验证。
- 效果链作用域清晰：Clip（非破坏/必要时触发渲染）/Track/Bus/Master；效果组界面当前编辑目标显式切换。
- 离线处理统一走 Preview/Apply/Cancel + 事务；收藏夹宏由 Process/效果链描述组成，可录制、编辑、导入导出。
- 算法必须有 fixture 测试（正弦/噪声/脉冲/人声样本）与客观指标（增益/频响/压缩曲线/噪声衰减/峰值/RMS/时长/音高）。
- VST/原生插件边界：不接入、不显示假插件列表，帮助中说明。

## 5. DeviceManager 与录音契约

- API 职责：枚举系统设备、合并启用配置、注册虚拟回环输入、验证当前可用性（断开/占用/权限）、变更通知、热插拔刷新、测试音/输入电平/回环自检。
- 轨道输入 UI 从 DeviceManager 取“已启用输入 + 默认/断开状态”；选择持久化为 `inputDeviceId`（缺省 = 默认输入设备），不因临时断开清空值。
- Recorder 输入 = {deviceId, channels, loopback?}；录音开始前走权限/回环请求，失败有明确文本。
- 录音交互：预备 R 状态明确（红色脉冲/录音轨红）；录音中红色片段实时增长、真实峰值波形、顶部 REC 计时/时码与播放头推进；停止后预览消失变成正式“录音”片段（单次 commit 可撤销）；多轨同时录音按每轨设备/轨道对齐。
- 采样率/延迟口径：UserConfig audio settings → AudioEngine 构造/处理；导出/Bounce 跟随工程/导出设置并校验；UI 显示实际值。

## 6. SoundSourceResolver 契约

- 输入 track/预设/演奏配置 → 输出 `{kind:'synth'|'sf2'|'sampler'|'drumKit', config, buffer?, soundFont?}`。
- 实时调度、Bounce、预览、演奏台统一调用；缺失采样/未加载 SF2/未知预设必须有可读错误或明确回退，不静默变声。
- 采样器持久化 sampleMediaId/filePath、rootNote/keyLow/keyHigh/ADSR/cutoff/gain；创建/换源/保存重载/渲染全链路测试。

## 7. 模块归属与依赖方向

- `src/audio/`：AudioEngine、Recorder、Bounce、DSP/效果算法、SoundSourceResolver/Instrument、Sampler、分析模块、传输数学；不得依赖 React/UI。
- `src/state/`：Zustand 工程/UI/助手 store、选择器、事务封装；只通过注册表/API 调用能力，不复制业务逻辑。
- `src/commands/`：CapabilityRegistry 实现、分组/快捷键/启停/派生菜单/命令面板/Agent 适配。
- `src/components/` 与 `src/views/`：展示与交互；所有长任务/处理/AI 修改通过事务服务；所有弹层 Portal/层级 token；右键/菜单不硬编码业务。
- `src/performance/`、`src/score/`：演奏台与乐谱语义/纯函数；与音源/演奏/乐谱桥共享契约。
- `electron/main` + `electron/preload`：窗口、IPC、文件/工程读写、设备/权限、日志、安全白名单；不暴露 ipcRenderer/Node 给渲染层（保持 contextIsolation）。
- `src/project/schema.ts`：schema 版本、迁移、持久化映射；所有 schema 变更需迁移测试。
- `docs/help/`：用户帮助源文档；`docs/specs/`：各里程碑 spec；`docs/discuss/`：设计/复盘/执行记录；`tests/e2e/`：真实 Electron E2E 与 fixture。
- `tmp/`：只作临时运行产物，不作为产品能力/验收证据；不得把脚本逻辑放进正式流程。

## 8. 测试与质量架构

1. **Unit/纯函数（Vitest）**：时间/调度/自动化/效果参数/音源映射/schema 迁移/手柄/手势/注册表启停等。
2. **Golden 音频测试**：固定输入 fixture（正弦、脉冲、噪声、语音/音乐短样本、工程 fixture），比较实时/离线输出 RMS/峰值/频谱/时长/LUFS 容差；需要真实 UI 的用 E2E。
3. **真实 Electron E2E（`tests/e2e/`，Playwright + CDP）**：
   - Fixture 启动 Electron（独立临时 userData 目录/临时工程/本地测试 WAV/SF2），不依赖 `tmp/` 散脚本。
   - 断言 DOM 可见状态（录音红轨/增长波形/自适应布局/禁用原因）、`project.json` schema 内容、导出 WAV 字节属性、截图、console/pageerror 为零。
   - 关键流程 smoke：新工程→导入/录音→编辑→保存重载→导出；多轨/效果/混音；采样器/SF2；乐谱/演奏台；Agent 提案事务。
4. **人工/硬件验收**：真实 Stereo Mix/USB 麦/MIDI 控制器/音频设备矩阵；每条验收记录环境、步骤、证据；不能用自动测试结果代替。
5. **覆盖率与门禁**：Vitest coverage 阈值；schema 历史 fixture 全通过；`pnpm verify` 统一入口；CI 可重复执行。
6. **帮助契约测试**：命令注册表 ↔ 帮助锚点覆盖；文档链接检查；示例/截图更新检查。

## 9. UI/交互契约（已沉淀的具体规则）

- **菜单**：一级点击展开后，悬停其他一级自动切换；鼠标离开菜单栏+面板关闭；外部点击/Esc 关闭；未展开时 hover 不打开。菜单项来自注册表，禁用显示原因。
- **多轨右键**：空白区域/左侧轨道面板空白处提供“新增音频轨 / 新增 MIDI 轨”；轨道右键/片段右键“轨道”子菜单也提供；不要求跑顶部工具栏。
- **触摸板/滚轮**：多轨区域双指滑动 = 平移（deltaX 左右、deltaY 上下、Shift+滚轮横向）；双指捏合（ctrl+wheel）= 以指针为锚缩放（有范围限制）；左侧轨道面板双指上下滑动 = 调整轨道高度（S/M/L，带阈值与边界）；输入框/下拉保持原生滚轮。
- **弹层**：popover/浮层 Portal 到 body 或统一浮层根，使用 z-index 层级 token；不被父级 overflow/transform 裁剪；声像用横向滑块（L100—C—R100），音量保持竖向；点击外部关闭，焦点可管理。
- **数值输入**：允许草稿清空；回车/失焦校验；非法/越界/空值回退上一有效值；Esc 取消；不边输入边强制 clamp。
- **轨道头自适应**：S/M/L 高度分级隐藏次要控件并完整收纳，无重叠溢出；轨道头输入设备下拉/按钮不挤压；录音轨整轨红色、红色脉冲 R、红色“录音中”增长片段与实时波形、顶部 REC 计时/时间/播放头推进；停止后预览消失变成正式片段。
- **错误/空状态/加载**：有明确原因与恢复入口；长任务进度+取消；所有模态支持 Esc/点击遮罩策略与焦点管理；控制台无 error/warning。

## 10. 帮助/文档架构

- `docs/help/` 用户文档树（见总纲 2.4）；静态站点构建 + 本地搜索索引；站点可离线打开；应用内帮助中心读取/搜索同一内容。
- 帮助锚点与能力 id 映射；命令参考可从注册表生成；错误文本/空状态可链接对应帮助。
- 帮助菜单：帮助文档（F1）、快捷键、学习教程/示例工程、上下文帮助、显示日志文件夹、提供反馈、关于（版本/Electron/Node/构建）、检查更新；不做账号/云。
- 维护：文档 CI 链接检查；每个版本更新版本说明与已知问题；截图/示例随功能改动更新。
