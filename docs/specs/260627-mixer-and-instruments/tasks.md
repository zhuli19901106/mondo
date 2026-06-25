# L7 — Mixer 调音台 + 配器库 + Loop 库 — Tasks

> 日期：2026-06-25
> 前置：[requirements.md](./requirements.md) / [design.md](./design.md)

本文档是 L7 全部阶段的任务清单，按阶段 1~4 整合到下面。

---

## 阶段 1：SoundFont 加载器 + 音色绑定 任务清单

### 数据模型

- [ ] t1.1 [`src/audio/Clip.ts`](../../../src/audio/Clip.ts) 加 `InstrumentRef` 接口
- [ ] t1.2 [`src/audio/Clip.ts`](../../../src/audio/Clip.ts) `AudioTrack` 加 `instrument?: InstrumentRef` 字段
- [ ] t1.3 [`src/project/schema.ts`](../../../src/project/schema.ts) `PersistedInstrument` 接口
- [ ] t1.4 [`src/project/schema.ts`](../../../src/project/schema.ts) `PersistedTrack` 加 `instrument?: PersistedInstrument`
- [ ] t1.5 [`src/project/schema.ts`](../../../src/project/schema.ts) `PROJECT_SCHEMA_VERSION = 6`
- [ ] t1.6 [`src/project/schema.ts`](../../../src/project/schema.ts) `migrateV5ToV6(p)` 函数（前向兼容）
- [ ] t1.7 [`src/project/schema.ts`](../../../src/project/schema.ts) migration chain 接入 `migrateV5ToV6`

### SoundFont 加载器

- [ ] t2.1 [`src/audio/SoundFontLoader.ts`](../../../src/audio/SoundFontLoader.ts) 新文件：`SoundFont` / `PresetInfo` / `SampleInfo` 接口
- [ ] t2.2 [`src/audio/SoundFontLoader.ts`](../../../src/audio/SoundFontLoader.ts) `loadSf2(ctx, bytes)` 函数：RIFF header + phdr 解析
- [ ] t2.3 [`src/audio/SoundFontLoader.ts`](../../../src/audio/SoundFontLoader.ts) `SoundFont.findByProgram(program)` / `findPreset(bank, program)`
- [ ] t2.4 [`src/audio/SoundFontLoader.ts`](../../../src/audio/SoundFontLoader.ts) `SoundFontPlayer.triggerNote(ctx, dest, note, when)` 完整实现
- [ ] t2.5 [`src/audio/SoundFontLoader.ts`](../../../src/audio/SoundFontLoader.ts) v1 占位：`builtInInstruments` 常量列表

### AudioEngine 集成

- [ ] t3.1 [`src/audio/AudioEngine.ts`](../../../src/audio/AudioEngine.ts) `sfCache: Map<string, SoundFont>` 字段（缓存用户 SF2）
- [ ] t3.2 [`src/audio/AudioEngine.ts`](../../../src/audio/AudioEngine.ts) `loadInstrumentFile(sourcePath)` 方法
- [ ] t3.3 [`src/audio/AudioEngine.ts`](../../../src/audio/AudioEngine.ts) MIDI 调度时根据 `track.instrument` 切换触发路径

### Store 集成

- [ ] t4.1 [`src/state/projectStore.ts`](../../../src/state/projectStore.ts) `setInstrument(trackId, instrument)` action
- [ ] t4.2 [`src/state/projectStore.ts`](../../../src/state/projectStore.ts) 验证 `saveProject` 透传 `instrument` 字段
- [ ] t4.3 [`src/state/projectStore.ts`](../../../src/state/projectStore.ts) 验证 `loadProject` 还原 `instrument` 字段

### IPC + API

- [ ] t5.1 [`electron/main/index.ts`](../../../electron/main/index.ts) `ipcMain.handle('instruments:openSf2')`
- [ ] t5.2 [`electron/preload/index.ts`](../../../electron/preload/index.ts) 暴露 `openInstrumentFile`
- [ ] t5.3 [`src/api/mondoApi.ts`](../../../src/api/mondoApi.ts) 接口加 `openInstrumentFile`

### 命令注册

- [ ] t6.1 [`src/commands/ids.ts`](../../../src/commands/ids.ts) 加 `INSTRUMENTS_PICK` / `INSTRUMENTS_LOAD_SF2` / `MULTITRACK_SET_INSTRUMENT`
- [ ] t6.2 [`src/commands/registry.ts`](../../../src/commands/registry.ts) `registerInstrumentCommands()` 函数
- [ ] t6.3 [`src/commands/registry.ts`](../../../src/commands/registry.ts) `registerAllCommands()` 接入 `registerInstrumentCommands`

### UI

- [ ] t7.1 [`src/components/InstrumentPicker.tsx`](../../../src/components/InstrumentPicker.tsx) 新组件
- [ ] t7.2 [`src/components/InstrumentPicker.tsx`](../../../src/components/InstrumentPicker.tsx) 列出 builtin 4 个 + user loaded
- [ ] t7.3 [`src/components/InstrumentPicker.tsx`](../../../src/components/InstrumentPicker.tsx) 选中 → `setInstrument` action
- [ ] t7.4 [`src/components/InstrumentPicker.tsx`](../../../src/components/InstrumentPicker.tsx) ESC 关闭 + backdrop 关闭
- [ ] t7.5 [`src/components/TrackHeader.tsx`](../../../src/components/TrackHeader.tsx) MIDI Track 显示音色按钮 + dispatch CustomEvent
- [ ] t7.6 [`src/components/TrackHeader.tsx`](../../../src/components/TrackHeader.tsx) Audio Track 不显示音色按钮
- [ ] t7.7 [`src/App.tsx`](../../../src/App.tsx) 挂载 `InstrumentPickerHost`
- [ ] t7.8 [`src/components/InstrumentPicker.tsx`](../../../src/components/InstrumentPicker.tsx) "Load .sf2..." 按钮调用 `window.mondo.openInstrumentFile()`

### 持久化

- [ ] t8.1 [`src/project/schema.ts`](../../../src/project/schema.ts) `toPersisted` 透传 `instrument`
- [ ] t8.2 [`src/project/schema.ts`](../../../src/project/schema.ts) `fromPersisted` 返回 `instrument`

### 样式

- [ ] t9.1 [`src/styles/index.css`](../../../src/styles/index.css) `.instrument-btn` 样式
- [ ] t9.2 [`src/styles/index.css`](../../../src/styles/index.css) `.instrument-picker` 面板样式

### 阶段 1 验证

- [ ] t10.1 `pnpm typecheck` 通过
- [ ] t10.2 `pnpm build` 通过
- [ ] t10.3 验收清单加 L7.1 章节（30 项 AC）

---

## 阶段 2：EQ + Compressor 任务清单

### EQ 工厂

- [ ] t1.1 [`src/audio/effects/index.ts`](../../../src/audio/effects/index.ts) `eq` 工厂：3 个 BiquadFilter 串接（lowshelf / peaking / highshelf）
- [ ] t1.2 [`src/audio/effects/index.ts`](../../../src/audio/effects/index.ts) WeakMap 存 3 段 filter 引用供 update 用
- [ ] t1.3 [`src/audio/effects/index.ts`](../../../src/audio/effects/index.ts) `update()` 实现 EQ 参数同步

### Compressor 工厂

- [ ] t2.1 [`src/audio/effects/index.ts`](../../../src/audio/effects/index.ts) `compressor` 工厂：DynamicsCompressorNode + 默认参数
- [ ] t2.2 [`src/audio/effects/index.ts`](../../../src/audio/effects/index.ts) `update()` 实现 Compressor 参数同步

### 命令注册

- [ ] t3.1 [`src/commands/ids.ts`](../../../src/commands/ids.ts) 加 `EFFECTS_ADD_EQ` / `EFFECTS_ADD_COMPRESSOR`
- [ ] t3.2 [`src/commands/registry.ts`](../../../src/commands/registry.ts) `registerEffectsCommands()` 加 2 条

### Knob 组件

- [ ] t4.1 [`src/components/Knob.tsx`](../../../src/components/Knob.tsx) 新文件：通用旋钮组件
- [ ] t4.2 [`src/components/Knob.tsx`](../../../src/components/Knob.tsx) 支持 value/min/max/step/onChange/defaultValue
- [ ] t4.3 [`src/components/Knob.tsx`](../../../src/components/Knob.tsx) 拖动改变值（垂直拖动）
- [ ] t4.4 [`src/components/Knob.tsx`](../../../src/components/Knob.tsx) 双击重置默认
- [ ] t4.5 [`src/styles/index.css`](../../../src/styles/index.css) `.knob` 样式

### Effect Rack UI

- [ ] t5.1 [`src/components/EffectRack.tsx`](../../../src/components/EffectRack.tsx) 把 ParamInput 替换为 Knob
- [ ] t5.2 [`src/components/EffectRack.tsx`](../../../src/components/EffectRack.tsx) EQ 类型显示 7 个 Knob（lowFreq / lowGain / midFreq / midGain / midQ / highFreq / highGain）
- [ ] t5.3 [`src/components/EffectRack.tsx`](../../../src/components/EffectRack.tsx) Compressor 类型显示 5 个 Knob

### 阶段 2 验证

- [ ] t6.1 `pnpm typecheck` 通过
- [ ] t6.2 `pnpm build` 通过
- [ ] t6.3 验收清单加 L7.2 章节（22 项 AC）

---

## 阶段 3：Loop 库 任务清单

### 数据模型 + 内置库

- [ ] t1.1 [`src/audio/Loop.ts`](../../../src/audio/Loop.ts) 新文件：`Loop` 接口 + 类型
- [ ] t1.2 [`src/audio/Loop.ts`](../../../src/audio/Loop.ts) `BUILT_IN_LOOPS`：4 类各 4 个 = 16 个条目
- [ ] t1.3 [`src/audio/Loop.ts`](../../../src/audio/Loop.ts) `getBuiltinNotes(loopId): MidiNote[]`：runtime 生成每个内置 loop 的 notes

### IPC

- [ ] t2.1 [`electron/main/index.ts`](../../../electron/main/index.ts) `loops:importAudio` IPC
- [ ] t2.2 [`electron/main/index.ts`](../../../electron/main/index.ts) `loops:importMidi` IPC
- [ ] t2.3 [`electron/preload/index.ts`](../../../electron/preload/index.ts) 暴露 `importLoopAudio` / `importLoopMidi`
- [ ] t2.4 [`src/api/mondoApi.ts`](../../../src/api/mondoApi.ts) 接口加 `importLoopAudio` / `importLoopMidi`

### Store

- [ ] t3.1 [`src/state/projectStore.ts`](../../../src/state/projectStore.ts) `userLoops: Loop[]` 字段 + `addUserLoop(loop)` action

### 命令注册

- [ ] t4.1 [`src/commands/ids.ts`](../../../src/commands/ids.ts) 加 3 个 loop 命令
- [ ] t4.2 [`src/commands/registry.ts`](../../../src/commands/registry.ts) `registerLoopCommands()` 3 条命令

### UI

- [ ] t5.1 [`src/components/MediaBrowser.tsx`](../../../src/components/MediaBrowser.tsx) 加 "Loops" 标签
- [ ] t5.2 [`src/components/MediaBrowser.tsx`](../../../src/components/MediaBrowser.tsx) 列出 builtin + user
- [ ] t5.3 [`src/components/MediaBrowser.tsx`](../../../src/components/MediaBrowser.tsx) import 按钮
- [ ] t5.4 [`src/components/MediaBrowser.tsx`](../../../src/components/MediaBrowser.tsx) Loop 项 draggable
- [ ] t5.5 [`src/components/ArrangeView.tsx`](../../../src/components/ArrangeView.tsx) 处理 dragover / drop
- [ ] t5.6 [`src/components/ArrangeView.tsx`](../../../src/components/ArrangeView.tsx) drop 到空区域 → 新建 Track + Clip
- [ ] t5.7 [`src/components/ArrangeView.tsx`](../../../src/components/ArrangeView.tsx) drop 到 Track → 在该 Track 创建 Clip

### 样式

- [ ] t6.1 [`src/styles/index.css`](../../../src/styles/index.css) `.loops-panel` + `.loop-item` 样式

### 阶段 3 验证

- [ ] t7.1 `pnpm typecheck` 通过
- [ ] t7.2 `pnpm build` 通过
- [ ] t7.3 验收清单加 L7.3 章节（23 项 AC）

---

## 阶段 4：Mixer + Reverb Bus 任务清单

### 数据模型

- [ ] t1.1 [`src/state/projectStore.ts`](../../../src/state/projectStore.ts) `UiState` 加 `view: 'arrange' | 'detail' | 'mixer'`
- [ ] t1.2 [`src/state/projectStore.ts`](../../../src/state/projectStore.ts) `UiState` 加 `reverbBusEnabled / reverbBusLevel`
- [ ] t1.3 [`src/state/projectStore.ts`](../../../src/state/projectStore.ts) `setView` action
- [ ] t1.4 [`src/state/projectStore.ts`](../../../src/state/projectStore.ts) `setReverbBusEnabled` / `setReverbBusLevel` actions
- [ ] t1.5 [`src/state/projectStore.ts`](../../../src/state/projectStore.ts) `setTrackSend(trackId, amount)` action

### Reverb Bus 引擎

- [ ] t2.1 [`src/audio/AudioEngine.ts`](../../../src/audio/AudioEngine.ts) 字段：`reverbConvolver / reverbInput / reverbLevel / trackSendNodes`
- [ ] t2.2 [`src/audio/AudioEngine.ts`](../../../src/audio/AudioEngine.ts) `initReverbBus()` 合成 IR（指数衰减 1 秒）
- [ ] t2.3 [`src/audio/AudioEngine.ts`](../../../src/audio/AudioEngine.ts) `setTrackSend(trackId, amount)` 调整 send gain
- [ ] t2.4 [`src/audio/AudioEngine.ts`](../../../src/audio/AudioEngine.ts) `setReverbBusEnabled / Level`
- [ ] t2.5 [`src/audio/AudioEngine.ts`](../../../src/audio/AudioEngine.ts) effect chain 出口接 Send GainNode → Reverb Bus

### MixerView

- [ ] t3.1 [`src/views/MixerView.tsx`](../../../src/views/MixerView.tsx) 新文件：横向滚动布局
- [ ] t3.2 [`src/views/MixerView.tsx`](../../../src/views/MixerView.tsx) Master 列（特殊）
- [ ] t3.3 [`src/views/MixerView.tsx`](../../../src/views/MixerView.tsx) 每个 Track 列：Vol / Pan / M/S/R / Insert / Send
- [ ] t3.4 [`src/views/MixerView.tsx`](../../../src/views/MixerView.tsx) 用 Knob / 推子组件

### 视图切换

- [ ] t4.1 [`src/App.tsx`](../../../src/App.tsx) 顶层按 `ui.view` 渲染 Arrange / Detail / Mixer
- [ ] t4.2 [`src/components/TransportBar.tsx`](../../../src/components/TransportBar.tsx) 加视图切换按钮（Arrange / Detail / Mixer）
- [ ] t4.3 [`electron/main/index.ts`](../../../electron/main/index.ts) View 菜单加 View Mode 子菜单

### 命令注册

- [ ] t5.1 [`src/commands/ids.ts`](../../../src/commands/ids.ts) 加 `VIEW_SWITCH_*` + `REVERB_BUS_TOGGLE`
- [ ] t5.2 [`src/commands/registry.ts`](../../../src/commands/registry.ts) `registerViewSwitchCommands()` + `REVERB_BUS_TOGGLE`

### 持久化

- [ ] t6.1 [`src/project/schema.ts`](../../../src/project/schema.ts) `PersistedUi` 加 `view / reverbBusEnabled / reverbBusLevel`
- [ ] t6.2 [`src/project/schema.ts`](../../../src/project/schema.ts) `PersistedTrackSends` 接口 + `PersistedTrack.sends?`
- [ ] t6.3 [`src/project/schema.ts`](../../../src/project/schema.ts) `toPersisted` / `fromPersisted` 透传

### 样式

- [ ] t7.1 [`src/styles/index.css`](../../../src/styles/index.css) `.mixer-view` / `.mixer-channel` / `.mixer-fader` 样式

### 阶段 4 验证

- [ ] t8.1 `pnpm typecheck` 通过
- [ ] t8.2 `pnpm build` 通过
- [ ] t8.3 验收清单加 L7.4 章节（30 项 AC）

---

## 阶段 5（已合并到阶段 4） — E2E 端到端验证

- [ ] e1 E1 MIDI 选音色 → 播放（关联 L7.1 + L7.6.1）
- [ ] e2 E2 EQ 切频段（关联 L7.2 + L7.6.2）
- [ ] e3 E3 Compressor 压动态（关联 L7.2 + L7.6.3）
- [ ] e4 E4 Loop 拖入 Arrange（关联 L7.3 + L7.6.4）
- [ ] e5 E5 Mixer 视图三选一（关联 L7.4 + L7.6.5）
- [ ] e6 E6 Reverb Bus Send（关联 L7.4 + L7.6.6）
- [ ] e7 E7 Save + Open → 还原（关联 L7.4 + L7.6.7）
