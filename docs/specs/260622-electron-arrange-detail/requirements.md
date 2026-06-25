# 需求文档

## 简介

把 L1 的 web 前后端架子废弃，重建为 Electron + Vite + React + TypeScript 的桌面应用。核心是**两大视图**：

- **Arrange View（多轨时间线）**：横向、按时间滚动、多条 track、每条 track 上挂多个 clip
- **Detail View（单文件编辑）**：纵向、单个 clip 的高分辨率波形

外加传输控制（TransportBar）、媒体浏览器（MediaBrowser）、主电平表（LevelMeter）。

## 需求

### 需求 1 - Electron 主体 + IPC

**用户故事：** 作为开发者，我希望 Electron 桌面应用能跑起来，并通过安全的 IPC 访问文件系统。

#### 验收标准

1. `pnpm dev` 启动 Electron 窗口，Vite dev server 跑在 5173。
2. main 进程注册 `dialog:openWav` 和 `fs:readFile` 两个 handler。
3. preload 用 `contextBridge` 暴露最小 API（`openWav` / `readFile`），不暴露整个 `ipcRenderer`。
4. `contextIsolation: true`、`nodeIntegration: false`、`sandbox: false`（preload 需要 `fs`）。

### 需求 2 - Arrange View 多轨时间线

**用户故事：** 作为用户，我希望在 Arrange 视图里看到多条轨道、每条轨道上有 clip 块，能播放 / 拖动 / 缩放。

#### 验收标准

1. Track header 显示轨道名、音量推子、Mute / Solo、删除按钮。
2. Clip block 显示文件名 + 波形缩略图（Canvas 绘制，按 peaks-per-pixel 算）。
3. 标尺（Ruler）按 px/second 把秒数标出来。
4. 滚轮 / 滑块改变 zoom（px/second），时间标尺随之更新。
5. 播放头是一条红色竖线，rAF 同步。
6. 双击 clip 块 → 在该 local time 切分为两段。

### 需求 3 - Detail View 单文件波形

**用户故事：** 作为用户，我希望双击一个 clip 能在 Detail View 看到它的高分辨率波形。

#### 验收标准

1. 双击 Arrange 上的 clip → `currentClipId` 设置，Detail View 显示该 clip。
2. Detail View 渲染高分辨率波形（用 `wavesurfer.js`）。
3. 播放头在 Detail 视图与 Arrange 视图同步。
4. 点击波形 → 跳到该 timecode。

### 需求 4 - Web Audio 播放引擎

**用户故事：** 作为用户，我希望按 Play 听到所有 clip 同步播放。

#### 验收标准

1. AudioContext 在第一次用户交互时创建。
2. 每个 clip 用 `AudioBufferSourceNode` 调度，`start(when, offset, duration)` 精确控制。
3. 主电平表（AnalyserNode + Canvas）实时显示。
4. Stop / Pause 用 `AudioContext.suspend()` 实现暂停，Resume 后从暂停点继续。
5. Jump to End 把 playhead 设到最后一个 clip 的结尾。

### 需求 5 - 媒体浏览器

**用户故事：** 作为用户，我希望从本地文件系统选 wav 并加到项目里。

#### 验收标准

1. TransportBar 的「Open WAV」按钮弹原生文件选择对话框。
2. 选中的 wav 读取到 ArrayBuffer，调用 `audioContext.decodeAudioData` 解码。
3. 解码后的 AudioBuffer 挂到新建的 track + clip 上。
4. 媒体浏览器列出已加载 wav；双击新建 track + clip，拖到 lane 复制 clip。

### 需求 6 - 传输控制条

**用户故事：** 作为用户，我希望在 TransportBar 上有 Play / Pause / Stop / Rewind / Jump to End / Split 按钮。

#### 验收标准

1. 所有按钮工作正常。
2. Split 按钮在播放头处把当前选中 clip 拆成两段。

## 范围外

- 工程持久化（落 L3）
- 选区 / 波形编辑（落 L4）
- 撤销 / 重做（落 L3）
