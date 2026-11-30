# mondo

一个 **manual-first、AI-ready** 的音乐工作站（DAW）实践项目。

当前里程碑：**M1 — 手工可用**。

> 先让「导入 / 录音 / 编排 / MIDI / 混音 / 保存 / 导出」这条链路能独立完成一首歌；
> AI 与 Agent 是后续能力，不参与当前主流程。

## 当前状态

| 阶段 | 内容 | 状态 |
|---|---|---|
| L1-L8 | 早期 DAW 基础（音频 clip、多轨、持久化、PianoRoll、混音、乐器） | 历史完成，持续加固 |
| **M1** | **手工可用：传输 / 录音 / 编辑 / 混音 / 工程 / 导出** | **进行中** |
| M2+ | 音乐时间模型、引擎 v2、感知层、AI Patch 协议 | 规划中 |

M1 的具体范围、验收脚本与设计取舍见：

- [AI 原生重构规划](docs/discuss/20261128-AI原生重构规划.md)
- [功能验收清单](docs/specs/acceptance-checklist.md)

## 目录结构

```
mondo/
├── electron/                   # Electron 主进程 + 预加载脚本
├── src/
│   ├── audio/                  # 音频图、引擎、录音、导出、乐器
│   │   ├── graph.ts            # 共享音频图（实时 / 离线同构）
│   │   ├── AudioEngine.ts      # 传输 + 调度 + 实时后端
│   │   ├── Bounce.ts           # 离线渲染（与播放同图）
│   │   ├── transportMath.ts    # 循环 / 节拍器纯函数
│   │   └── __tests__/          # Vitest 单测
│   ├── project/                # 工程 schema / 迁移
│   ├── state/                  # Zustand store
│   ├── components/ views/      # UI
│   └── commands/               # 命令 / 快捷键
├── docs/
│   ├── discuss/                # 产品 / 架构讨论
│   └── specs/                  # 需求 / 设计 / 验收
└── package.json
```

## 启动

```bash
pnpm install
pnpm dev         # Electron + Vite HMR
pnpm build       # 生产构建到 out/
pnpm typecheck   # 主进程 + 渲染进程类型检查
pnpm test        # Vitest 单测
```

## M1 已落地的关键修复

- **效果链断链**：轨道音频现在真正经过 insert 链再回到 fader；重建效果链时不断开正在播放的音源。
- **播放与导出同图**：`graph.ts` 统一构建 master / track / insert / send，Bounce 不再另写一套。
- **Master 推子**：真实 master gain，进入持久化与 Mixer。
- **每轨电平表**：Mixer 使用轨道 analyser。
- **Clip 淡入淡出**：UI 把手 + 5ms 防爆音 + 持久化。
- **循环调度**：lookahead 调度循环区间，不再靠 `seek()` 整段重播。
- **播放中改 MIDI**：`updateMidiClip` 会停掉旧音符并按新 notes 重排。
- **录音链路**：arm 轨、播放头起点、预备拍、节拍器、与播放共用 AudioContext。
- **媒体 ID 稳定化**：保存时不再用绝对路径当文件名，避免 `media/D:\...` 这种非法路径。
- **撤销不吃音频**：撤销快照剥离 `AudioBuffer`，恢复时从 engine 缓存 rehydrate。
- **基础测试**：音频图、循环 / 节拍器、量化、schema 迁移。

## M1 验收脚本

1. 新建工程，导入一段鼓 loop（WAV / MP3）。
2. 新建 audio 轨，arm，开节拍器，从第 2 小节录一段人声，有 1 小节预备拍。
3. 新建 MIDI 轨，画贝斯和和弦，量化到 1/8，改力度，播放中改一个音符。
4. 给贝斯加 EQ + 压缩，给人声加 reverb send，调 Master。
5. 循环 4 小节，边界无爆音；solo / mute 正确。
6. 保存，关闭，重开，所有内容在。
7. Bounce 到 WAV，和播放对比，听感一致。
8. 撤销 20 步再重做 20 步，不崩。

## 已知边界（M1 不做）

- 一个工程内固定速度与拍号（tempo map / 拍号变化在 M2）。
- 不做自动化、总线分组、VST、时间拉伸、comping、punch。
- 不做外部 MIDI 输入、云协作。
- 不接 AI / LLM。
