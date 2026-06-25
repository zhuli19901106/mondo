# 技术设计

## 架构

```
mondo/
  electron/
    main/index.ts          # BrowserWindow + IPC handlers
    preload/index.ts       # contextBridge 暴露 mondo API
  src/
    audio/
      Clip.ts              # AudioClip / AudioTrack / Project 类型
      AudioEngine.ts       # AudioContext 调度
    state/
      projectStore.ts      # Zustand store
    components/
      TransportBar.tsx
      TimelineRuler.tsx
      Playhead.tsx
      TrackLane.tsx        # 渲染 clip + 波形 canvas
      LevelMeter.tsx
      MediaBrowser.tsx
    views/
      ArrangeView.tsx
      DetailView.tsx       # wavesurfer.js
    App.tsx                # rAF 主循环
    main.tsx
    index.html
    styles/index.css
  electron.vite.config.ts
  package.json
```

## 进程模型

- **main**（Node）：创建 BrowserWindow，持有所有 fs/dialog 权限
- **preload**（隔离上下文，桥接）：用 `contextBridge.exposeInMainWorld('mondo', api)` 暴露白名单方法
- **renderer**（React）：纯浏览器环境，所有原生操作走 IPC

## 关键模块

- `AudioEngine`：单例，管理 `AudioContext` / `masterGain` / `masterAnalyser` / `trackNodes` / `active` source map；提供 `play / stop / pause / resume / seek / getCurrentTime`
- `projectStore`：Zustand store，保存 `project` / `currentClipId` / `currentTime` / `isPlaying` / `loopStart` / `loopEnd` / `pxPerSecond`
- `ArrangeView`：CSS Grid 布局（标尺 + track-list + lanes）
- `TrackLane`：每个 clip 渲染一个 ClipBlock，Canvas 画波形，pointer events 处理拖拽 / resize
- `DetailView`：用 `wavesurfer.js` 渲染高分辨率波形

## Web Audio 图

```
clip.buffer → AudioBufferSourceNode → clipGain → trackGain → masterAnalyser → destination
```

## 交叉引用

- 后续 milestone 见 [260623-persistence-undo-media](260623-persistence-undo-media/) / [260624-single-file-editor](260624-single-file-editor/) / [260625-midi-mxml-record-export](260625-midi-mxml-record-export/)
- 弃用的 L1 web 前后端见 [260621-project-bootstrap](260621-project-bootstrap/)
