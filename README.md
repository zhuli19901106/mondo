# mondo

AI 驱动的音乐工作站 (DAW)。当前迭代：**Level 1** —— Electron + React + Web Audio 的最小可演示骨架，聚焦「能加载 wav、能播放、能同步双视图」。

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

详细路线规划见 `.cursor/plans/`。