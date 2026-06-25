# mondo

AI 驱动的音乐工作站 (DAW)。当前迭代：**Level 8** —— 在前 7 个 level 之上加入「拍号 / 调号 / 节拍器」+「PianoRoll（MIDI 编辑器）」。L7 已经覆盖 arrangement、mixing、instrumentation、equalization。

## 已完成的 Level 概览

| Level | 主题 | 验收 |
|-------|------|------|
| L1-L6 | 基础 DAW（加载 wav、播放、剪辑、混音、自动化） | ✅ |
| L7 | Arrangement + 混音 + 配器 + 均衡 | ✅ |
| **L8** | **拍号 / 调号 / 节拍器 / PianoRoll** | **[docs/specs/260625-pianoroll-and-tempo/](./docs/specs/260625-pianoroll-and-tempo/)** |

## 目录结构

```
mondo/
├── electron/                   # Electron 主进程 + 预加载脚本
│   ├── main/index.ts           # BrowserWindow + IPC handlers (dialog, fs)
│   └── preload/index.ts        # contextBridge 暴露安全 API
├── src/                        # Renderer 进程 (React + Web Audio)
│   ├── index.html
│   ├── main.tsx
│   ├── App.tsx                 # 顶层布局：TransportBar + Arrange + Detail
│   ├── views/
│   │   ├── ArrangeView.tsx     # 多轨时间轴（Canvas 渲染波形 + 轨道条 + 标尺）
│   │   └── DetailView.tsx      # 单 clip 详情（wavesurfer.js）
│   ├── audio/
│   │   ├── AudioEngine.ts      # 单例 AudioContext + 多轨调度器
│   │   ├── Clip.ts             # Clip / Track / Project 数据模型
│   │   └── PlaybackClock.ts    # 播放头时钟（基于 AudioContext.currentTime）
│   ├── components/
│   │   ├── TransportBar.tsx
│   │   ├── TrackLane.tsx
│   │   ├── TimelineRuler.tsx
│   │   └── Playhead.tsx
│   ├── state/
│   │   └── projectStore.ts     # Zustand store
│   └── styles/
│       └── index.css           # 暗色主题
├── electron.vite.config.ts
├── package.json
├── tsconfig.json / tsconfig.node.json / tsconfig.web.json
├── docs/discuss/               # 产品 / 架构讨论文档
└── README.md
```

## 启动

```bash
pnpm install
pnpm dev         # Electron + Vite HMR
pnpm build       # 生产构建到 out/
```

## Level 1 验收

1. 启动后弹出 Electron 窗口，无报错
2. 点击 Open WAV → 选择本地 wav → 自动加到 Arrange 多轨区
3. 选中 clip → Detail 视图显示可缩放展开
4. 点播放能听到声音，两个视图播放头同步移动
5. 在 Detail 视图点波形任意位置可跳转
6. 能加载多个 wav 到不同轨道同时播放
7. UI 整体暗色，参考 Cubase 风格

## Level 8 验收（最新）

详见 [docs/specs/260625-pianoroll-and-tempo/e2e-acceptance-checklist.md](./docs/specs/260625-pianoroll-and-tempo/e2e-acceptance-checklist.md) — 32 条端到端验收全绿。

主要新增能力：
- **节拍器**：M 键切换，按 tempo + 拍号自动出 1+重拍（4/4、3/4、6/8、7/8）
- **拍号 + 调号**：菜单 Transport → Time Signature / Key 子菜单 + TransportBar 下拉
- **PianoRoll**：双击 MIDI clip 进 DetailView，看到真正的钢琴卷帘编辑器
- **三工具**：Select（拖动 / 框选 / Shift/Ctrl 加减选） / Draw（点击创建） / Erase（点击删除）
- **多选 + 量化**：4 档（Bar / Beat / Half / Sixteenth），Q / Shift+Q 快捷键
- **Scale Highlight**：调外音灰红显示
- **力度调整**：选中后 status bar 出现 slider
- **复制粘贴 note**：Cmd/Ctrl+C / Cmd/Ctrl+V（+1 beat 偏移）
- **持久化 v7**：timeSignature / key / metronomeEnabled 全部保存，v6 自动迁移到 v7

详细路线规划见 `.cursor/plans/`。