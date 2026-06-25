# L6 菜单与轨道头重做 —— Requirements

> 日期：2026-06-24
> 父总览：[README.md](./README.md)
>
> 本文档是 L6 全部阶段的**需求**集合。阶段 1~6 的需求按章节整合到下面，保留每条原始需求点和编号。

---

## 阶段 1：菜单骨架 + File 菜单

### 1.1 双层菜单并存
- Electron **原生应用菜单**（`Menu.setApplicationMenu`）继续可用，命令通过 IPC `menu:action` 下发到 renderer。
- Renderer **自定义顶栏**（位于 TitleBar 下方独立一行）渲染 7+ 个下拉按钮，命令通过同一 `commandBus` 派发。
- 两层菜单项的 `id`（命令标识）、`label`、`shortcut`、`enable 状态` **完全一致**，由统一注册表驱动。

### 1.2 Command Bus
- 单一发布订阅中心 `commandBus`，命令以字符串 id 派发。
- 命令注册时声明 `id` / `label` / `shortcut?` / `enabled?` / `run(ctx)`。
- 任何执行点（菜单点击、快捷键、按钮）都通过 `commandBus.dispatch(id)` 触发。
- store 内**不允许**直接被菜单/快捷键调用 —— 全部走 commandBus。

### 1.3 全局快捷键（Win 全 Ctrl）
- 快捷键用单一注册表 `shortcuts.ts`，内部以 **Ctrl-only** 渲染（不区分 Cmd）。
- 命令绑定快捷键后，菜单项自动显示对应提示文本。
- 输入框 (`<input>` / `<textarea>`) 聚焦时，快捷键**不抢**。

### 1.4 菜单项 enable/disable 动态态
- 菜单渲染时调用 `commandBus.isEnabled(id)` 决定 disabled 状态。
- store 状态变化（`past.length`、`selection`、`clipboard`、`currentClipId`、`isBouncing` 等）通过 `useProjectStore.subscribe` 触发 `MenuBar` 重渲染。

### 1.5 File 菜单全功能
> 按 Audition File 菜单截图顺序对齐：
- **New**：清空当前工程（同 `newProject()`）。有 dirty 时弹原生确认（复用 `dialog`）。
- **Open...**：弹原生目录选择（同 `pickProjectDirectory('open')`）。
- **Open Recent**：保留最近 8 个工程路径（已存在的 `recentProjects` + localStorage）。子菜单，列出后点击加载，缺失则弹错提示。
- **Close**：等同 New，但只清空当前工程而不弹保存确认 → 实际上 New 也应该弹；此处 Close 复用 New 逻辑。
- **Save**：`saveProject()`。
- **Save As...**：强制弹目录选择。
- **Revert**：从磁盘重读当前 `projectPath`，覆盖内存工程（dirty 提示后）。
- **Import**：
  - Audio File... → 已有 `openWav` 流程。
  - MIDI File... → 弹原生 `.mid` 选择，`parseMidi` → `importMidiClip`（到第一个 MIDI track，没有则建）。
  - MusicXML... → 已有 `openMusicXmlDialog`，`parseMusicXml` → `importMidiClip`。
- **Export**：
  - Export Selection as WAV... → 仅对 DetailView 选区生效，无选区时菜单项 disabled。
  - Bounce to WAV... → 已有 TitleBar Bounce 逻辑搬过来。
  - Export MIDI as SMF... → 弹 `saveMusicXml` 复用通道（写 .mid）；当前 MIDI clip 的 notes → `dumpMidi`。
  - Export as MusicXML... → `buildMusicXml`。
- **Project Settings...**：弹窗，含 sampleRate、tempo、loopStart、loopEnd。
- **Exit**：调 `app.quit()`（Electron 主进程由 `role: 'quit'` 处理；renderer 不直接 quit）。

---

## 阶段 2：Edit 菜单 + Multitrack 菜单

### 2.1 Edit 菜单
- **Undo / Redo**：`undo()` / `redo()`；快捷键 Ctrl+Z / Ctrl+Shift+Z；菜单项 disabled 跟随 `canUndo/canRedo`。
- **Cut / Copy / Paste / Delete**：从 DetailView 提到全局。Cut = Copy + Delete；Copy 复用 `copySelection`；Paste 复用 `pasteAtPlayhead`；Delete 复用 `deleteSelection`。当前**未选中 clip / 选区为空**时 disabled。
- **Duplicate (Ctrl+D)**：在 ArrangeView 多选场景下复制选中的 clips 到末尾；DetailView 选区场景下复制选区为新 clip（行为同 Paste 后立刻偏移）。
- **Select All (Ctrl+A)**：ArrangeView 选中所有 clips；DetailView 当前 clip 的"全选"（语义：视情况，整段选中或不做）。
- **Deselect (Esc)**：清 ArrangeView 多选 + 清 DetailView 选区。
- **Preferences...**：占位弹窗（"暂未实现，下版本提供"）。

### 2.2 Multitrack 菜单
- **Add Audio Track**：新增空 audio track（不创建 clip）。没有 MIDI / audio 区分，全部走 createTrack + 不加 clip。
- **Add MIDI Track**：调 `addMidiTrack()`。
- **Delete Track**：删当前选中 track；若无选中则菜单项 disabled。
- **Rename Track...**：弹小输入框（替代双击）。已存在的 `renameTrack` 后端调用。
- **Track Color...**：弹颜色选择器（8 色 + 自定义 hex）。已存在的颜色但**无 setter**，需补 `setTrackColor(trackId, color)` store action。
- **Mute All Tracks** / **Unmute All**：批量。
- **Solo All** / **Unsolo All**：批量。
- **Arm for Recording**：per-track `armed: boolean` 字段（L5 已部分支持，本阶段补齐），用于后续章节"按 armed 自动开始录音"。
- **Track Mixer...**：占位（菜单挂载点，下阶段做真正的混音器面板）。

### 2.3 Solo 互斥修正
> Audition 中"任意 track solo → 其他 track 自动 unsolo"，而我们当前是"独立 toggle"。
- **改成"组内单选"**：所有 track 共享一个 solo 组，**同时只有一个 track 可 solo**。
- 取消 solo：调 Unsolo All。
- 切换到另一个 track solo：原 solo track 自动 unsolo。
- 业务影响：播放时，**任意 track solo → 只播 solo 那条**（已存在的逻辑继续工作）。
- 现有 L3.C.4 的"非 solo 的 track 静音"逻辑保留，因为组里只有一个 solo 时正好等价。

---

## 阶段 3：Clip 菜单 + Track Header 重做

### 3.1 Clip 菜单（对应 Audition 菜单截图）
- **Rename Clip...**：弹小输入框 → 改 `clip.name`。仅当选中 clip 时 enabled。
- **Clip Color...**：8 色 + 自定义 hex → 改 `clip.color`（新增字段）。无选时 disabled。
- **Clip Gain...**：弹 dB 输入（-24..+12）→ 转线性 gain 写 `clip.gain`。无选 / 非 audio disabled。
- **Split at Playhead**：在 `currentTime` 处批量切所有**经过播放头的可见** audio clip。本阶段**单选 + 切一个**；批量仅指"若有选中 clip 才切"——真正的多 clip 批量切留给后续小版本。
- **Split at Selection Edges**：基于 DetailView 的 time selection，在选区两端各切一刀（已存在的 `splitSelection`）。
- **Group / Ungroup Clips**：基础实现：选中 clip → Group 创建 `Group { id, clipIds[] }`；再点 Ungroup 拆掉。Group 仅做"概念标记"，渲染时把组内 clips 高亮显示同色边框；不影响移动 / 切分等基础操作。
- **Lock / Unlock Clip**：`clip.locked?: boolean`，锁定后 TrackLane 上的 clip **拒绝鼠标拖动 + resize**（保留 Razor 工具硬切）。无选 disabled。
- **Snap to Zero Crossings**：对当前选中 audio clip 边界做"半自动重对齐"。算法：找最近过零点（sign change）≤ 5ms 范围，自动 `moveClip` 微调。Undo 友好。
- **Clip Properties...**：弹窗显示当前选中 clip 的全部属性（只读 + name / color / gain 可改）——综合 Rename/Color/Gain 的入口。

### 3.2 Track Header 重做（对应 Audition 头部截图）
- **顶部信息区**：左缘竖条颜色（占满整个 header 高度）；右侧 Track Kind 徽章（A/M）+ 名称。
- **中段按钮组**：M / S / R 三联按钮（mute/solo/armed）—— R 仅对 audio track 可见且 connected。
- **推子区**：
  - **Gain**：双击 → 弹出数字输入（dB），回车确认；右侧实时显示 `0.0dB`。
  - **Pan**：水平滑块（-1..+1），中央 0 标识；右侧显示 `C` / `L50` / `R50`。
- **删除**：保留右上角 × 按钮。
- **右键菜单**：复用 Multitrack / Clip 命令。

### 3.3 多选（Clip 菜单 / Group 的基础）
- store 新增字段：`selectedClipIds: string[]`（多选） + `currentClipId: string | null`（主选 / DetailView 用）。
- 多选操作：ArrangeView 上 click 选中 + Ctrl/Shift 多选；详情请见 design 章节 §2.2。
- 现有 `selectClip(id)` 不破坏，改成单选语义（同时清空多选）。
- 现有 DetailView 仍只看 `currentClipId`。

### 3.4 Clip Gain（数据流）
- audio clip 新增字段：`gain: number`（默认 1）。
- AudioEngine.play 调度时，audio source → `clip.gain` 控制的 GainNode → track.gain → 输出。
- DetaiView 显示 waveform 时按 `clip.gain` 做视觉缩放（dB 标尺同步）。
- 现有 `clip.gain` 字段已存在（L1 就有）——本阶段把"菜单 + UI"接通。

---

## 阶段 4：Effects 占位架构

### 4.1 效果器数据模型
- `AudioTrack.effects: EffectInstance[]`，按插入顺序串接。
- `EffectInstance` 字段：
  - `id: string`
  - `type: 'gain' | 'pan' | 'invertPhase'`
  - `enabled: boolean`（true=生效，false=bypass）
  - `params: Record<string, number>`（按 type 不同）

### 4.2 三种占位效果

| type | params | 节点 |
|---|---|---|
| `gain` | `{ gain: number }` | `GainNode` |
| `pan` | `{ pan: number }` | `StereoPannerNode` |
| `invertPhase` | `{}` | `GainNode(gain=-1)` |

> 真要做复杂效果（EQ / Comp / Reverb 等）放在后续阶段。本阶段目标是**通路架构**。

### 4.3 AudioEngine 串接
- 每条 track 调度时：
  - 每个 clip 出来的 source 节点 → 第一个 effect → 第二个 → ... → track.gain → 立体声 pan → output.
  - Effect bypass（enabled=false）时跳过对应节点（构造时仍建节点但不连线 / 或保留节点 + 设置 0 gain）。
- 离线渲染 (Bounce) 走同一套路径。

### 4.4 效果器面板 UI
- 左侧/右侧抽屉 toggle（默认右侧）。
- 面板顶部：当前选中 track 的名称。
- 中段：列表展示 `track.effects`，每行：type 标签 / enabled toggle / Remove 按钮。
- 底部：+ Add Effect 下拉（gain / pan / invertPhase）→ 添加新 effect。

### 4.5 菜单挂载
- Effects 菜单项（替换现有占位）：
  - `EFFECTS_ADD_GAIN` / `EFFECTS_ADD_PAN` / `EFFECTS_ADD_INVERT_PHASE`
  - `EFFECTS_BYPASS_ALL` / `EFFECTS_REMOVE_ALL`
  - `EFFECTS_TOGGLE_RACK`（开关面板）

### 4.6 持久化
- `EffectInstance` 写进 `PersistedTrack.effects` 数组；schema v3 → v4 migration。

---

## 阶段 5：Favorites + View

### 5.1 Favorites 菜单（章节 7，对应总览第 6 个顶栏按钮）
- **存储结构**：`projectStore.favorites: string[]`（命令 id 列表）。空列表时渲染一组**默认占位项**（3~5 个），全部 disabled，文案 `(Empty) Add via right-click`。
- **渲染通路**：MenuBar 的 Favorites 分组遍历 `favorites`，按 id 查 `commandBus.getCommand(id)` 拿到 label / shortcut / enabled / run，渲染成菜单项。找不到的 id 自动隐藏并打 warning（数据迁移兼容）。
- **Add to Favorites 上下文**：在 TrackLane 右键菜单 / TrackHeader 右键菜单新增一项 `Add "<命令名>" to Favorites`，子菜单列出"可加入的命令"。本阶段**只对 View 菜单下的命令做右挂载**（Zoom In/Out/Fit 等最常用），其它命令留接口但本阶段不暴露。
- **Remove from Favorites**：Favorites 菜单项右挂载 `Remove from Favorites`，点一下从列表移除。
- **持久化**：`favorites` 写进 `PersistedProject`（schema v4 → v5 migration）。

### 5.2 View — Zoom（章节 8.1）
- **Zoom In**（`Ctrl+=` / `Ctrl++`）：ArrangeView 横向 pixelsPerSecond × 1.25。
- **Zoom Out**（`Ctrl+-`）：ArrangeView 横向 pixelsPerSecond ÷ 1.25。
- **Zoom to Fit**（`Ctrl+0`）：根据所有 clip 边界自适应（留 5% padding）。
- **Zoom to Selection**（`Ctrl+Shift+0`）：按 `selectedClipIds` 边界自适应；无选时 disabled。
- 数据：`viewport.pixelsPerSecond: number`（已在 store 内，本阶段菜单化 + 上下限 [10, 400]）。

### 5.3 View — Snapping（章节 8.2 子菜单）
- **Snap to Grid**（toggle，`Shift+G`）：按 `project.tempo` 计算 grid（默认 1/4 拍）做吸附。
- **Snap to Clip Edges**（toggle，`Shift+E`）：移动 clip 时跟其它 clip 端点对齐。
- **Snap to Playhead**（toggle，`Shift+P`）：移动 clip 时跟播放头对齐。
- 数据：`project.snapping: { grid: boolean; clipEdges: boolean; playhead: boolean }`（新增，schema v4 → v5 migration）。
- TrackLane 的 `onMouseMove` 拖拽时按这三开关做吸附；全部 false 时位置完全自由。

### 5.4 View — Show / Hide（章节 8.3）
- **Time Ruler**：ArrangeView 顶部的 `TimeRuler` 组件可见性。
- **Mini-map**：DetailView 顶部缩略图条可见性（即使没有缩略图也保留 toggle 接口）。
- **Track Header Details**：第二行（Gain / Pan / Level）折叠开关。关掉时 TrackHeader 只保留第一行（颜色 + Kind + 名称 + M/S/R）。
- **Media Browser**：左侧 Media 面板可见性。
- **Level Meters**：底部 TransportBar 的实时电平表可见性。
- 数据：`ui: { showTimeRuler, showMiniMap, showHeaderDetails, showMediaBrowser, showLevelMeters: boolean }`（**不持久化**，每次启动恢复默认 true）。

### 5.5 View — Track Height（章节 8.4 子菜单）
- **Small**（40px）/ **Medium**（72px）/ **Large**（120px），互斥单选。
- 数据：`ui.trackHeight: 'S' | 'M' | 'L'`（**持久化**到 `PersistedProject.ui`，schema v4 → v5 migration），默认 `'M'`。
- TrackLane 读取 `trackHeight` 决定每个 lane 的行高。

### 5.6 View 菜单接入
- 顶栏第 7 个按钮（按 Audition 顺序：File / Edit / Multitrack / Clip / Effects / Favorites / **View** / Window / Help）。
- 主进程 `Menu.buildFromTemplate` 同步接通；`MenuBar` 组件同步显示。
- enable 快照涵盖 View 命令 id（无选时 Zoom to Selection disabled；TrackHeight 项始终 enabled）。

---

## 阶段 6：Window + Help + 端到端贯通

### 6.1 Window 菜单（章节 9）
- **New Project Window**（`Ctrl+Shift+N`，注意与 File:New 冲突）：开第二个 `BrowserWindow`，加载同一份 renderer。每个新窗口**独立 project store**（不共享状态；切工程不影响其它窗口）。
- **Close Window**（`Ctrl+W`）：关闭当前 BrowserWindow；最后一个窗口被关时退出 App。
- **Toggle Full Screen**（`F11`）：当前窗口切换全屏。
- **Toggle DevTools**（`Ctrl+Shift+I`）：打开/关闭开发者工具（仅在 dev 构建可用；production 隐藏）。

### 6.2 Help 菜单（章节 10）
- **Documentation**：弹一个简单 Modal 显示 README + L1~L6 章节超链接（本地相对路径）。
- **Shortcuts**：弹一个 Modal 列出所有注册快捷键（从 `commandBus.getAllCommands()` 收集，渲染成表格）。
- **About Mondo**：弹 Modal 显示版本号 / 构建时间 / Electron 版本 / Node 版本。
- **Open Logs Folder**：调主进程 `shell.openPath(userData/logs)`；不存在则先建空目录。

### 6.3 Window / Help 命令接入
- 顶栏第 8、9 个按钮（按 Audition 顺序：File / Edit / Multitrack / Clip / Effects / Favorites / View / **Window** / **Help**）。
- 主进程 `Menu.buildFromTemplate` 同步接通；`MenuBar` 组件同步显示。
- enable 快照：Window 命令大多**始终 enabled**（除 Close Window 在最后窗口时 disabled）。

### 6.4 端到端贯通流（章节 12，5 条）
每条都跑一遍并截图（dev 环境）：
- **流 1** — 新建工程 → 录音 → Bounce → 关闭 → 重开 → 还原
- **流 2** — 导入 SMF → MIDI Track → 播放 → Bounce
- **流 3** — 导入 MusicXML → 编辑 → 导出 MusicXML 回环
- **流 4** — 多选 clip → 批量 Mute / Split → Undo / Redo
- **流 5** — 每个菜单项的快捷键都能用，且与按钮/菜单项**状态同步**

### 6.5 整体收尾
- 跑完整 typecheck / build / lint。
- 在 `docs/specs/acceptance-checklist.md` 收尾 L6.8 章节（端到端验证）。
- README 总览里把 12 章 todo 全部 [x]。
