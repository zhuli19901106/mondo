# 需求文档

## 简介

把 L2 时代 `wavesurfer.js` 实现的 Detail View 整段重写为基于 Canvas 的自研编辑器，让选区、剪切、分割等编辑操作可控、可撤销、可拓展。

## 需求

### 需求 1 - 删除 wavesurfer.js，改用自研 Canvas

**用户故事：** 作为开发者，我希望 DetailView 不依赖 wavesurfer，所有绘制和交互在自研 Canvas 内完成。

#### 验收标准

1. 卸载 `wavesurfer.js`（package.json 移除）。
2. 删除 `src/audio/wavEncoder.ts`（该文件原本只为 wavesurfer 的 Blob 用）。
3. WAV 编码逻辑（`AudioBuffer → ArrayBuffer`）抽到独立工具供 L5 复用。

### 需求 2 - 高分辨率 Canvas 波形

**用户故事：** 作为用户，我希望 DetailView 的波形清晰、左右声道分开显示、有 dB 标尺。

#### 验收标准

1. 左右声道分别占半屏，中间有 1px 分隔线。
2. 0 dBFS 在上端，-inf 在中间分界线；上半显示 max，下半显示 min（绝对值）。
3. 横向 dB 网格 -6 / -12 / -24 / -48。
4. 缩放（pxPerSample）调整后能看清波形细节。

### 需求 3 - 顶部 MiniMap

**用户故事：** 作为用户，我希望顶部有一个小图显示整个 clip 全貌和当前视口，能拖动 / 缩放视口。

#### 验收标准

1. MiniMap 高度 60~80px，全长波形（mono 概览）。
2. 当前 viewport 用半透明矩形高亮。
3. 拖动矩形 → 主视图滚动跟随。
4. 拖矩形左右边 → 改变 viewport 起止时间。
5. 选区范围在 MiniMap 上也画一根细线 / 阴影。

### 需求 4 - 工具栏 + 工具切换

**用户故事：** 作为用户，我希望有 Select / Razor / Zoom 三种工具。

#### 验收标准

1. Select：在波形上拖 → 画时间选区。
2. Razor：在波形上点 → 在该位置切分 clip。
3. Zoom：在波形上拖 → 选区后自动 zoom in 选区；空白处点 → zoom out。
4. 快捷键：`S / R / Z` 切换工具，`Esc` 清空选区。

### 需求 5 - 时间选区 + 编辑动作

**用户故事：** 作为用户，我希望选完区后能做 Delete / Trim / Copy / Paste / Split / Zoom 操作。

#### 验收标准

1. Delete：删除选区，前后两段在原位置衔接。
2. Trim：保留选区，删除选区外。
3. Copy：把选区拷贝到内存剪贴板。
4. Paste：在播放头处插入剪贴板内容。
5. Split：在选区边界切两刀。
6. Zoom To Selection：viewport 收缩到选区。
7. 所有动作走 L3 undo 栈。

### 需求 6 - 播放选区预览

**用户故事：** 作为用户，我希望按 Space 或工具栏按钮能只播选区段，听听效果。

#### 验收标准

1. 有选区时 → Play 只播 `[sel.start, sel.end]`。
2. 无选区时 → Play 行为不变（从播放头开始）。
3. 播完后自动暂停。

### 需求 7 - 右侧 InfoPanel

**用户故事：** 作为用户，我希望右侧面板显示当前 clip 的元数据、选区时长、采样数。

#### 验收标准

1. 显示 clip.name / duration / sampleRate / numChannels。
2. 选区时显示 sel.start / sel.end / sel.duration（秒 + 采样数 + 小节:b:t 形式）。
3. 项目 BPM > 0 时换算 bar:beat:tick（480 ticks/beat）。

### 需求 8 - 选区可视化同步到 Arrange

**用户故事：** 作为用户，我希望在 Arrange 上能看到 Detail View 选中的那段（在该 clip 上画两条竖线 + 浅色 band）。

#### 验收标准

1. TrackLane 的 ClipBlock 上，根据 active clip 的 selection 画两条竖线 + 半透明色块。
2. 不在该 clip 上的选区不画。

### 需求 9 - 撤销 / 重做集成

**用户故事：** 作为开发者，我希望所有 L4 编辑动作都接入 L3 undo。

#### 验收标准

1. 每个动作最终调 `commit(label)`。
2. Undo 后 AudioEngine 重新调度活源（如果有播放的话）。
3. 同 label 800ms 内合并。

## 范围外

- 多选区 / 多 clip 同步编辑
- MIDI clip 预览（MIDI 走 L5）
- 录制（落 L5）
