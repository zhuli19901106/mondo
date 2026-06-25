# L6 菜单与轨道头重做 —— Tasks

> 日期：2026-06-24
> 父总览：[README.md](./README.md)
>
> 本文档是 L6 全部阶段的**任务清单**集合。阶段 1~6 的任务按章节整合到下面，每条用 `pN.x`（N=阶段号）保留原始编号。

---

## 阶段 1：菜单骨架 + File 菜单

### 3.1 commandBus 模块
- [ ] p1.1 新建 `src/commands/bus.ts`，实现 CommandBus 单例（模块级 export）
- [ ] p1.2 新建 `src/commands/ids.ts`，声明所有命令 id 常量（如 `FILE_NEW`、`FILE_OPEN` ...）
- [ ] p1.3 新建 `src/commands/registry.ts`，导出 `registerAllCommands(bus)` 函数
- [ ] p1.4 新建 `src/commands/shortcut.ts`，实现全局键盘监听（仅 `<body>`，不抢输入框）

### 3.2 MenuBar 组件
- [ ] p1.5 新建 `src/components/MenuBar.tsx`，8 个下拉按钮 + outside-click 关闭
- [ ] p1.6 `App.tsx` 在 TitleBar 下方插入 `<MenuBar />`
- [ ] p1.7 MenuBar 通过 `useProjectStore.subscribe` 触发命令 enable 状态刷新

### 3.3 File 菜单命令注册
- [ ] p1.8 `FILE_NEW` / `FILE_OPEN` / `FILE_OPEN_RECENT`（动态子项）
- [ ] p1.9 `FILE_CLOSE` / `FILE_SAVE` / `FILE_SAVE_AS` / `FILE_REVERT`
- [ ] p1.10 `FILE_IMPORT_AUDIO` / `FILE_IMPORT_MIDI` / `FILE_IMPORT_MUSICXML`
- [ ] p1.11 `FILE_EXPORT_SELECTION_WAV` / `FILE_BOUNCE_WAV` / `FILE_EXPORT_MIDI_SMF` / `FILE_EXPORT_MUSICXML`
- [ ] p1.12 `FILE_PROJECT_SETTINGS` / `FILE_EXIT`

### 3.4 Electron 主进程菜单重写
- [ ] p1.13 重写 `electron/main/index.ts::buildAppMenu`，按 registry 生成完整菜单结构
- [ ] p1.14 menu click 直接 `mainWindow.webContents.send('menu:action', id)`；renderer 收到后调 `commandBus.dispatch(id, { source: 'menu' })`
- [ ] p1.15 菜单 enable/disable 由 renderer 周期推送快照到 main（每 200ms 节流）；main rebuild 受影响项

### 3.5 Project Settings 弹窗
- [ ] p1.16 新建 `src/components/ProjectSettingsDialog.tsx`：sampleRate（数字）、tempo（数字）、loopStart/End（数字）
- [ ] p1.17 弹窗 onChange 实时更新 `useProjectStore`，但只在 OK 时 `commit('projectSettings')`

### 3.6 快捷键注册
- [ ] p1.18 注册 Ctrl+N / Ctrl+O / Ctrl+S / Ctrl+Shift+S / Ctrl+Z / Ctrl+Shift+Z / Ctrl+Shift+M (Bounce)
- [ ] p1.19 与现有 DetailView 内部快捷键**不冲突**（以菜单注册的为优先，DetailView 检测到 Ctrl 时不抢）

### 3.7 Recent Projects 子菜单
- [ ] p1.20 File > Open Recent 子菜单：列 `recentProjects`，点击 dispatch `FILE_OPEN_PATH` + 路径参数
- [ ] p1.21 子菜单底部"Clear Recent"项

### 3.8 Revert 实现
- [ ] p1.22 命令 `FILE_REVERT`：dirty 提示 → `loadProject(projectPath)`
- [ ] p1.23 没有 `projectPath` 时菜单项 disabled

### 3.9 Import Audio 复用
- [ ] p1.24 `FILE_IMPORT_AUDIO` 抽离自 `TransportBar.handleOpen`，新建 `src/commands/handlers/importAudio.ts`

### 3.10 MIDI / MusicXML Import
- [ ] p1.25 `FILE_IMPORT_MIDI`：弹原生 `.mid` 选择 → `parseMidi` → `toMidiNotes` → 找/建 MIDI track → `importMidiClip`
- [ ] p1.26 `FILE_IMPORT_MUSICXML`：用现有 `openMusicXmlDialog` → `parseMusicXml` → 第一个 part → 找/建 MIDI track → `importMidiClip`
- [ ] p1.27 缺 MIDI track 时自动 `addMidiTrack()`

### 3.11 Export MIDI SMF / MusicXML
- [ ] p1.28 `FILE_EXPORT_MIDI_SMF`：弹 `saveWavDialog` 改 filter 为 `.mid` → 取当前 MIDI track 第一个 midi clip → `fromMidiNotes` → `dumpMidi` → `writeFile`
- [ ] p1.29 `FILE_EXPORT_MUSICXML`：`saveMusicXmlDialog` → `buildMusicXml` → `writeFile`
- [ ] p1.30 没有 MIDI clip 时菜单项 disabled

### 3.12 Export Selection as WAV
- [ ] p1.31 `FILE_EXPORT_SELECTION_WAV`：基于 DetailView 选区 (`state.selection`)，sliceAudioBuffer → encode → `saveWavDialog` → `writeFile`
- [ ] p1.32 没有选区 / 当前 clip 非 audio 时菜单项 disabled

### 3.13 验证
- [ ] p1.33 `pnpm typecheck` 通过
- [ ] p1.34 `pnpm build` 通过
- [ ] p1.35 `pnpm lint` 通过
- [ ] p1.36 dev 启动菜单栏出现 8 个按钮，File 下拉内容完整
- [ ] p1.37 File 全部命令在 UI + 快捷键均能 dispatch
- [ ] p1.38 Recent 子菜单点击加载成功

---

## 阶段 2：Edit 菜单 + Multitrack 菜单

### 3.1 Store 增量
- [ ] p2.1 `AudioTrack.armed?: boolean` 字段加进 `Clip.ts`
- [ ] p2.2 `setTrackColor(trackId, color)` action
- [ ] p2.3 `setTrackArmed(trackId, armed)` action
- [ ] p2.4 `bulkSetMuted(muted)` action
- [ ] p2.5 `unsoloAll()` action（替代 Solo All 的"全选"）
- [ ] p2.6 `duplicateSelection()` action（单选场景）
- [ ] p2.7 `setProjectName(name)` action（ProjectSettingsDialog 也需要）

### 3.2 Solo 互斥修正
- [ ] p2.8 重写 `toggleSolo` 实现"单选互斥"
- [ ] p2.9 验证 L3.C.4 行为不变（任意 track solo → 只播 solo）

### 3.3 Edit 菜单命令注册
- [ ] p2.10 `EDIT_UNDO` / `EDIT_REDO`
- [ ] p2.11 `EDIT_CUT` / `EDIT_COPY` / `EDIT_PASTE` / `EDIT_DELETE`
- [ ] p2.12 `EDIT_DUPLICATE`
- [ ] p2.13 `EDIT_SELECT_ALL` / `EDIT_DESELECT`
- [ ] p2.14 `EDIT_PREFERENCES`（占位）

### 3.4 Multitrack 菜单命令注册
- [ ] p2.15 `MULTITRACK_ADD_AUDIO` / `MULTITRACK_ADD_MIDI`
- [ ] p2.16 `MULTITRACK_DELETE`（基于 currentTrackId）
- [ ] p2.17 `MULTITRACK_RENAME`
- [ ] p2.18 `MULTITRACK_COLOR`
- [ ] p2.19 `MULTITRACK_MUTE_ALL` / `MULTITRACK_UNMUTE_ALL`
- [ ] p2.20 `MULTITRACK_SOLO_ALL` → disabled（互斥）
- [ ] p2.21 `MULTITRACK_UNSOLO_ALL`
- [ ] p2.22 `MULTITRACK_ARM`
- [ ] p2.23 `MULTITRACK_MIXER`（占位）

### 3.5 Track Color 选择器
- [ ] p2.24 `src/components/TrackColorPicker.tsx`：portal + 8 色色块 + `<input type="color">`
- [ ] p2.25 点色块 → dispatch `MULTITRACK_COLOR` + 参数

### 3.6 Rename Track 输入框
- [ ] p2.26 `src/components/TrackRenameDialog.tsx`：单 input，Enter 提交
- [ ] p2.27 点 OK → dispatch `MULTITRACK_RENAME` + 新名字

### 3.7 Preferences 弹窗（占位）
- [ ] p2.28 `src/components/PreferencesDialog.tsx`：写"Not implemented yet"

### 3.8 快捷键补充
- [ ] p2.29 Ctrl+X / Ctrl+C / Ctrl+V / Ctrl+D / Ctrl+A / Esc / Del
- [ ] p2.30 与 DetailView 内部快捷键协调（DetaiView 的 s/r/z 等工具快捷键保留无 Ctrl 即可避免冲突）

### 3.9 菜单挂载
- [ ] p2.31 MenuBar 的 Edit 下拉接通（不再显示占位）
- [ ] p2.32 MenuBar 的 Multitrack 下拉接通

### 3.10 Track Header 衔接（L6.3 预热）
- [ ] p2.33 双击 track name 区域 → 弹 `TrackRenameDialog`（替代原 inline 编辑）
- [ ] p2.34 inline 编辑逻辑保留作为 fallback（避免破坏现有 UX）

### 3.11 验证
- [ ] p2.35 `pnpm typecheck` 通过
- [ ] p2.36 `pnpm build` 通过
- [ ] p2.37 `pnpm lint` 通过
- [ ] p2.38 Edit 菜单全部命令工作
- [ ] p2.39 Multitrack 菜单全部命令工作
- [ ] p2.40 Solo 互斥：任意 track solo → 其他 track 自动 unsolo

---

## 阶段 3：Clip 菜单 + Track Header 重做

### 3.1 Clip 数据模型
- [ ] p3.1 `AnyClip` 加 `color?: string` / `locked?: boolean`
- [ ] p3.2 `Project.groups: Group[]` 新字段 + `Group` 接口
- [ ] p3.3 schema.ts 同步（v3 + v2 → v3 migration）
- [ ] p3.4 `PROJECT_SCHEMA_VERSION = 3`

### 3.2 Store 多选 + 字段
- [ ] p3.5 `selectedClipIds: string[]` + `selectClips(ids, mode)` action
- [ ] p3.6 `renameClip(clipId, name)` action
- [ ] p3.7 `setClipColor(clipId, color)` action
- [ ] p3.8 `setClipGain(clipId, gain)` action
- [ ] p3.9 `toggleClipLock(clipId)` action
- [ ] p3.10 `groupSelectedClips()` / `ungroupSelectedClips()` action
- [ ] p3.11 `snapClipToZeroCrossings(clipId)` action
- [ ] p3.12 `splitSelectedAtPlayhead()` action

### 3.3 多选交互
- [ ] p3.13 TrackLane 单击 / Ctrl+Click / Shift+Click 接线
- [ ] p3.14 ArrangeView 空白点击清空

### 3.4 Clip 菜单命令
- [ ] p3.15 `CLIP_RENAME` / `CLIP_COLOR` / `CLIP_GAIN` / `CLIP_PROPERTIES`
- [ ] p3.16 `CLIP_SPLIT_AT_PLAYHEAD` / `CLIP_SPLIT_AT_SELECTION`
- [ ] p3.17 `CLIP_GROUP` / `CLIP_UNGROUP`
- [ ] p3.18 `CLIP_LOCK` / `CLIP_UNLOCK` / `CLIP_SNAP_TO_ZERO`
- [ ] p3.19 registry 注册（enabled 跟随 `currentClipId` / 多选 / selection）

### 3.5 Track Header 重做
- [ ] p3.20 TrackHeader 布局拆为三段：info / buttons / fader
- [ ] p3.21 Gain dB 双击输入弹 `<input>`
- [ ] p3.22 Pan 文字标识 (C / L100 / R100)
- [ ] p3.23 R 按钮仅 audio track 显示
- [ ] p3.24 右键菜单复用 Multitrack / Clip 命令
- [ ] p3.25 CSS：`.track-header-v2` 风格

### 3.6 弹窗
- [ ] p3.26 `ClipRenameDialog` / `ClipColorPicker` / `ClipGainDialog` / `ClipPropertiesDialog`
- [ ] p3.27 弹窗通过 CustomEvent `mondo:openClipXxx` 触发

### 3.7 Group 渲染
- [ ] p3.28 TrackLane clip-block 加 `data-group-id` 属性
- [ ] p3.29 TrackLane 检测 group 后画同色边框

### 3.8 Locked 行为
- [ ] p3.30 TrackLane 拖动前查 `clip.locked`，锁定则 return
- [ ] p3.31 resize / 双击切分也走同一闸门

### 3.9 主进程菜单
- [ ] p3.32 `electron/main/index.ts` Clip 段接通
- [ ] p3.33 菜单 enable 快照涵盖 Clip id

### 3.10 验证
- [ ] p3.34 `pnpm typecheck` 通过
- [ ] p3.35 `pnpm build` 通过
- [ ] p3.36 dev 启动主窗口不白屏
- [ ] p3.37 多选 → Group → 移动组不破
- [ ] p3.38 Snap to Zero 对正弦波明显生效

---

## 阶段 4：Effects 占位架构

### 3.1 数据模型
- [ ] p4.1 `src/audio/effects/types.ts` 定义 `EffectType` / `EffectInstance` / `EffectParams`
- [ ] p4.2 `AudioTrack.effects?: EffectInstance[]`
- [ ] p4.3 schema v4：PersistedTrack.effects + `PROJECT_SCHEMA_VERSION = 4`
- [ ] p4.4 `migrateV3ToV4` 给老工程补 `effects: []`

### 3.2 Effect 节点工厂
- [ ] p4.5 `src/audio/effects/factory.ts` 注册 gain / pan / invertPhase 三种
- [ ] p4.6 `buildEffectChain(ctx, instances): { input: AudioNode, output: AudioNode }` 串接 helper

### 3.3 AudioEngine 串接
- [ ] p4.7 `AudioEngine.applyLiveTrackChanges`：重建每条 track 的 effect chain 缓存
- [ ] p4.8 `AudioEngine.play`：调度 audio clip / MIDI 时 source → effect input；最终接 track.gain
- [ ] p4.9 Bounce.ts 同步走 effect chain
- [ ] p4.10 Bypass 走 `gain=1` shortcut（不重建节点）

### 3.4 Store actions
- [ ] p4.11 `addEffect(trackId, type)` action
- [ ] p4.12 `removeEffect(trackId, effectId)` action
- [ ] p4.13 `setEffectEnabled(trackId, effectId, enabled)` action
- [ ] p4.14 `setEffectParam(trackId, effectId, key, value)` action
- [ ] p4.15 `bypassAllEffects(trackId)` / `removeAllEffects(trackId)` action

### 3.5 命令注册
- [ ] p4.16 `EFFECTS_ADD_GAIN` / `EFFECTS_ADD_PAN` / `EFFECTS_ADD_INVERT_PHASE`
- [ ] p4.17 `EFFECTS_BYPASS_ALL` / `EFFECTS_REMOVE_ALL`
- [ ] p4.18 `EFFECTS_TOGGLE_RACK`
- [ ] p4.19 registry 接入 + enable 跟随 store

### 3.6 Effect Rack UI
- [ ] p4.20 `src/components/EffectRack.tsx`：抽屉面板
- [ ] p4.21 列表渲染 effect 项（type / enabled toggle / Remove）
- [ ] p4.22 编辑参数（gain 数值、pan 滑块）
- [ ] p4.23 顶部 + Add Effect 下拉

### 3.7 全局开关
- [ ] p4.24 store `effectRackOpen: boolean` + `toggleEffectRack()` action
- [ ] p4.25 EFFECTS_TOGGLE_RACK 命令接 store

### 3.8 主进程菜单
- [ ] p4.26 `electron/main/index.ts` Effects 段接通
- [ ] p4.27 enable 快照覆盖 Effects id

### 3.9 验证
- [ ] p4.28 `pnpm typecheck` 通过
- [ ] p4.29 `pnpm build` 通过
- [ ] p4.30 dev 启动主窗口不白屏
- [ ] p4.31 Add Gain Effect → 听得到声音变化
- [ ] p4.32 Bypass → 节点旁路，恢复原音
- [ ] p4.33 Remove → 节点消失

---

## 阶段 5：Favorites + View

### 3.1 数据模型
- [ ] p5.1 `useProjectStore.ui: { showTimeRuler, showMiniMap, showHeaderDetails, showMediaBrowser, showLevelMeters, trackHeight }`
- [ ] p5.2 `useProjectStore.snapping: { grid, clipEdges, playhead }`
- [ ] p5.3 `useProjectStore.favorites: string[]`
- [ ] p5.4 新增 toggle / set action：`toggleUi`, `setTrackHeight`, `toggleSnapping`, `addFavorite`, `removeFavorite`

### 3.2 命令 ID 注册
- [ ] p5.5 `src/commands/ids.ts` 加 View 段（15 个）
- [ ] p5.6 不为 Favorites 单列 id（Favorites 是 dispatcher，复用 View id）

### 3.3 注册表
- [ ] p5.7 `src/commands/registry.ts` 加 `registerViewCommands`：Zoom ×4 / Snapping ×3 / Show-Hide ×5 / TrackHeight ×3
- [ ] p5.8 enable 评估函数接 store（Zoom to Selection → 无选 disabled；Snapping / Show-Hide / TrackHeight 始终 enabled）
- [ ] p5.9 菜单 dispatcher：`addToFavorites(id)` / `removeFromFavorites(id)` 不走 registry，直接挂在右键子菜单上

### 3.4 渲染层
- [ ] p5.10 `MenuBar.tsx` Favorites 段：遍历 favorites → 渲染菜单项
- [ ] p5.11 `MenuBar.tsx` View 段：分组渲染（Zoom / Snapping 子菜单 / Show-Hide 子菜单 / TrackHeight 子菜单）
- [ ] p5.12 `MenuBar.tsx` 动态菜单项"checked" 标记（toggle 类命令）

### 3.5 主进程菜单
- [ ] p5.13 `electron/main/index.ts` buildAppMenu 加 View + Favorites 段
- [ ] p5.14 View 段的 Snapping / Show-Hide / TrackHeight 子菜单结构
- [ ] p5.15 enable 快照覆盖 View id + favorites 解析

### 3.6 Snapping 接入 TrackLane
- [ ] p5.16 `TrackLane.tsx` 拖拽时按 `snapping` + `tempo` + `pixelsPerSecond` 计算吸附
- [ ] p5.17 吸附阈值常量（6 px）
- [ ] p5.18 拖动时显示吸附提示线（可选；先不显示）

### 3.7 UI 显隐
- [ ] p5.19 `ArrangeView.tsx` / `DetailView.tsx` 读 `ui` 决定组件挂载
- [ ] p5.20 `TrackHeaderV2.tsx` 第二行按 `showHeaderDetails` 折叠
- [ ] p5.21 `MediaBrowser.tsx` 按 `showMediaBrowser` 显隐
- [ ] p5.22 `TransportBar.tsx` 电平表按 `showLevelMeters` 显隐

### 3.8 Track Height
- [ ] p5.23 `TrackLane.tsx` 行高按 `ui.trackHeight` 计算（40 / 72 / 120 px）
- [ ] p5.24 CSS 类 `.lane--s` / `.lane--m` / `.lane--l`

### 3.9 Favorites 上下文
- [ ] p5.25 `TrackLane.tsx` 右键菜单加 "Add to Favorites" 子菜单（候选：View 命令）
- [ ] p5.26 `TrackHeaderV2.tsx` 右键菜单加同上
- [ ] p5.27 Favorites 菜单项右挂载 `Remove from Favorites`

### 3.10 持久化
- [ ] p5.28 `src/project/schema.ts` 加 `PersistedProject.ui / .snapping / .favorites` 字段
- [ ] p5.29 `PROJECT_SCHEMA_VERSION = 5`
- [ ] p5.30 `migrateV4ToV5` migration 函数
- [ ] p5.31 `toPersisted` / `fromPersisted` 同步

### 3.11 验证
- [ ] p5.32 `pnpm typecheck` 通过
- [ ] p5.33 `pnpm build` 通过
- [ ] p5.34 dev 启动 → 顶栏 7 个菜单全显示
- [ ] p5.35 Zoom In / Out / Fit 视觉可见
- [ ] p5.36 Snap to Grid 关闭时拖拽 clip 不吸附
- [ ] p5.37 Show/Hide Time Ruler 立即生效
- [ ] p5.38 Track Height S/M/L 行高可见切换，刷新后保留
- [ ] p5.39 右键 → Add to Favorites → Favorites 菜单出现该命令
- [ ] p5.40 重启工程 → favorites 仍存在

---

## 阶段 6：Window + Help + 端到端贯通

### 3.1 Window 数据流
- [ ] p6.1 `src/api/mondoApi.ts` 加 `newWindow()` / `closeWindow()` / `openLogsFolder()` 签名
- [ ] p6.2 `electron/preload/index.ts` 暴露上述 3 个 IPC
- [ ] p6.3 `electron/main/index.ts` 加 3 个 `ipcMain.handle`

### 3.2 Window 命令注册
- [ ] p6.4 `src/commands/ids.ts` 加 Window 段（4 个）
- [ ] p6.5 `src/commands/registry.ts` 加 `registerWindowCommands`：WINDOW_NEW / WINDOW_CLOSE / WINDOW_FULLSCREEN / WINDOW_DEVTOOLS
- [ ] p6.6 WINDOW_DEVTOOLS 仅 dev 环境注册

### 3.3 Window 菜单渲染
- [ ] p6.7 `MenuBar.tsx` Window 段：4 项（始终 enabled；Close Window 在最后窗口时 disabled —— 走 enable 快照）
- [ ] p6.8 `electron/main/index.ts` buildAppMenu 加 Window 段

### 3.4 Help Modal
- [ ] p6.9 `src/components/DocumentationModal.tsx`：显示 README.md 渲染 + L1~L6 章节锚点
- [ ] p6.10 `src/components/ShortcutsModal.tsx`：表格列 `Command / Category / Shortcut`
- [ ] p6.11 `src/components/AboutModal.tsx`：版本 / Electron / Node / 构建时间
- [ ] p6.12 三 Modal 通过 CustomEvent `mondo:openHelpXxx` 触发
- [ ] p6.13 `src/App.tsx` 挂载 Modal 监听

### 3.5 Help 命令注册
- [ ] p6.14 `src/commands/ids.ts` 加 Help 段（4 个）
- [ ] p6.15 `src/commands/registry.ts` 加 `registerHelpCommands`：HELP_DOCUMENTATION / HELP_SHORTCUTS / HELP_ABOUT / HELP_OPEN_LOGS
- [ ] p6.16 HELP_OPEN_LOGS 调 IPC `openLogsFolder()`

### 3.6 Help 菜单渲染
- [ ] p6.17 `MenuBar.tsx` Help 段：4 项（始终 enabled）
- [ ] p6.18 `electron/main/index.ts` buildAppMenu 加 Help 段

### 3.7 端到端流 1 — 新建→录音→Bounce→关闭→重开→还原
- [ ] p6.19 File → New（确认无保存提示跳过后清空）
- [ ] p6.20 TransportBar ● Rec 录 5 秒
- [ ] p6.21 File → Bounce to WAV → 选路径 → 保存
- [ ] p6.22 File → Save As → 工程落到磁盘
- [ ] p6.23 File → Close → 确认
- [ ] p6.24 File → Open → 重开刚才工程 → 录音 clip + audio buffer 还原

### 3.8 端到端流 2 — 导入 SMF→MIDI Track→播放→Bounce
- [ ] p6.25 Multitrack → Add MIDI Track
- [ ] p6.26 File → Import → MIDI File → 选 .mid
- [ ] p6.27 选中刚导入的 MIDI clip → Space 播放 → 听到合成器发声
- [ ] p6.28 File → Bounce to WAV → 验证 bounce 出 WAV 含合成器音

### 3.9 端到端流 3 — 导入 MusicXML→编辑→导出回环
- [ ] p6.29 File → Import → MusicXML → 选 .musicxml
- [ ] p6.30 DetailView 打开 → 改一个音符 pitch
- [ ] p6.31 File → Export → Export as MusicXML → 选路径
- [ ] p6.32 用 diff 或肉眼比对导出与原文件（音符修改落地，其它音符不变）

### 3.10 端到端流 4 — 多选 clip→批量 Mute/Split→Undo/Redo
- [ ] p6.33 ArrangeView 上 Ctrl+Click 多选 3 个 clip
- [ ] p6.34 Clip → Split at Playhead → 3 个 clip 全部切
- [ ] p6.35 多选另一组 2 个 clip → Clip → Properties → 静音（gain=0）
- [ ] p6.36 Edit → Undo → 还原 mute
- [ ] p6.37 Edit → Undo → 还原 split
- [ ] p6.38 Edit → Redo → 重做 split
- [ ] p6.39 Edit → Redo → 重做 mute

### 3.11 端到端流 5 — 菜单项快捷键与按钮状态同步
- [ ] p6.40 `Ctrl+S` 触发 Save（菜单高亮 + File:Save 项 enabled 同步）
- [ ] p6.41 `Ctrl+Z` / `Ctrl+Shift+Z` 触发 Undo/Redo
- [ ] p6.42 `Ctrl+A` 在 ArrangeView 选中所有 clip
- [ ] p6.43 `Esc` 清选
- [ ] p6.44 `Space` 切换播放
- [ ] p6.45 `Ctrl+=` / `Ctrl+-` / `Ctrl+0` 触发 Zoom
- [ ] p6.46 `Ctrl+Shift+I`（dev only）开/关 DevTools
- [ ] p6.47 每个菜单项的 enabled 状态与按钮/快捷键同步（无 undo 栈时 Undo disabled 等）

### 3.12 整体收尾
- [ ] p6.48 `pnpm typecheck` 通过
- [ ] p6.49 `pnpm build` 通过
- [ ] p6.50 `pnpm lint` 通过
- [ ] p6.51 dev 启动 → 9 个顶栏菜单全部可点
- [ ] p6.52 5 条端到端流全部跑通 + 截图存档
- [ ] p6.53 README 总览章节 12 全部 [x]
- [ ] p6.54 `docs/specs/acceptance-checklist.md` 加 L6.8 章节
