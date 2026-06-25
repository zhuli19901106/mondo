# 需求文档

## 简介

把 L2 的「一次性 demo」升级为可保存 / 可加载 / 可撤销的工程级 DAW。

## 需求

### 需求 1 - 目录型工程格式

**用户故事：** 作为用户，我希望工程保存到一个目录里，包含 `project.json` + `media/*.wav`，方便 git 跟踪和迁移。

#### 验收标准

1. Save 按钮触发「选目录」对话框，确认后写入 `.mondo-project/project.json`。
2. 所有 `AudioBuffer` 解码成原始 PCM 字节，写入 `.mondo-project/media/<id>.wav`。
3. Load 选目录 → 读 `project.json` + `media/*.wav`，反序列化回内存。
4. `project.json` 是 UTF-8 JSON，缩进 2 空格。
5. 写入用「写 .tmp → rename」原子替换，进程崩溃不会留半成品。

### 需求 2 - 持久化模型 vs 内存模型分离

**用户故事：** 作为开发者，我希望内存里的 Project 不直接落盘，序列化层做映射。

#### 验收标准

1. `src/project/schema.ts` 定义 `PersistedProject / PersistedMedia / PersistedTrack / PersistedClip`，用 base64 字符串表示 wav。
2. `toPersisted(project, mediaEntries)` 把内存 Project + mediaEntry 映射成 `PersistedProject`。
3. `fromPersisted(persisted, mediaBuffers)` 把 `PersistedProject` + AudioBuffer 字典还原成内存 Project。
4. 任何字段缺失、类型不对都报错（不静默吞）。

### 需求 3 - Undo / Redo

**用户故事：** 作为用户，我希望按 Cmd+Z / Cmd+Shift+Z 能撤销 / 重做大部分操作。

#### 验收标准

1. 用「命令模式」：每个 mutator 接收旧值 + 新值，commit 推入 `past` 栈。
2. 历史栈最多 100 条（`UNDO_MAX_ENTRIES`）。
3. 同类操作 800ms 内（`UNDO_COALESCE_MS`）合并为一条。
4. Undo 时调用 AudioEngine 同步刷新活音节点。
5. 任何新操作清空 `future` 栈。

### 需求 4 - 实时增益 / 声相 / Mute / Solo

**用户故事：** 作为用户，我希望拖动推子时声音立刻变化，不用按 Stop 再 Play。

#### 验收标准

1. `AudioEngine.applyLiveTrackChanges(tracks)` 在推子 / Pan 拖动时调用。
2. 当前播放的 source 重新挂到新的 gain / panner 节点。
3. Mute 立即把 gain 设 0，Solo 把非 solo 的 track gain 设 0。

### 需求 5 - 自动保存 + 脏状态

**用户故事：** 作为用户，我希望每 30 秒自动保存一次，且窗口标题显示脏状态。

#### 验收标准

1. 每 30 秒（`AUTOSAVE_MS`）若脏就静默保存到当前目录。
2. 窗口标题 `mondo — <projectName>*` 加 `*` 表示脏。
3. `beforeunload` 事件 + 有脏数据 → 弹出原生确认框。

### 需求 6 - 标题栏 + Recent projects

**用户故事：** 作为用户，我希望有一个 TitleBar 显示工程名 + New / Open / Save / Save As / Recent Projects / Undo / Redo。

#### 验收标准

1. TitleBar 放在顶部，紧贴 TransportBar。
2. Recent Projects 列表在 localStorage 持久化，最多 10 条。
3. 每个菜单项都能从 TitleBar 或应用菜单触发。

### 需求 7 - 媒体浏览器：浏览文件夹

**用户故事：** 作为用户，我希望媒体浏览器能扫整个文件夹里的 wav，不用一个个选。

#### 验收标准

1. MediaBrowser 有「Browse Folder」按钮。
2. 选目录后列出所有 `.wav` 文件（filename + size + duration）。
3. 双击 / 拖到 track lane 都能新建 track + clip。

## 范围外

- 单文件波形编辑（落 L4）
- MIDI / 录音 / 导出（落 L5）
