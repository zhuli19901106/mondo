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
| **R2-A** | **传统视频剪辑底座：媒体库 / 视觉时间线 / WebGL2·Canvas2D 预览 / MP4 导出 / 保存恢复 / 视频→音频提取** | **自动验收通过（待人工体验/真实素材验收关闭）；含离线媒体服务、代理与 LRU 缓存、拖拽导入/滚轮平移、默认画布偏好、视频命令与帮助、GPLv3 全文随包** |
| **R2-B** | **传统剪辑工具箱 + 视频→音频桥：滤镜/调色/混合/变速/曲线变速/倒放/定格/转场/蒙版/色度键/关键帧/ducking/响度/节拍/导出预设（schema v13）** | **自动验收通过（待人工体验统一验收）；含保持音调 WSOLA、速度曲线 SVG 编辑、关键帧复制粘贴/多选拖拽** |
| **R2-C** | **文本/字幕 + 专用语音服务：字幕轨/样式/SRT·VTT/Canvas2D 同源渲染/动画/双语/关键词高亮/模板包/本地规则 CutPlan，独立语音服务（mock/OpenAI 兼容/腾讯云/阿里云百炼），ASR 校对接受、TTS 试听配音入轨（schema v14）** | **R2-C1–C5 自动验收通过；真实云 opt-in / 自动翻译 / 人工验收保持开放** |
| **R2-D** | **专业传统画面与调色：完整调色/RGB曲线/三向色轮/HSL/3D LUT/调整层、蒙版关键帧/多蒙版/钢笔路径关键帧、转场预设、源入点滑移、调色工作区/示波器（含 RGB Parade/矢量）、效果预置包、多机位基础手动、复合片段/预合成、字幕包装（schema v14）** | **自动验收通过（149 文件/677 单测、57/57 真实 Electron E2E、安装版 smoke）；运动跟踪/稳定评估暂缓、人工验收开放** |
| **传统增强 / R2-G 长素材·性能·发布加固** | **完整多序列（视觉+音频/MIDI 轨与片段独立切换/Bounce/持久化）、批量导出、本地模板包、本地字体资源库、本地字幕/转写搜索（含时间范围）、长素材阈值偏好/自动代理不放大、预览代理状态、长音频提取缓存清理、代理取消清理、工程性能诊断、Canvas2D 临时画布/复合片段画布池优化、视觉性能基线、`pnpm test:stress` 压力脚本、`pnpm verify:release`、安装版生命周期检查与发布说明** | **自动验收通过（149 文件/677 单测、57/57 真实 Electron E2E、stress 通过、安装生命周期检查通过）；R2-E +AI 助手与媒体生成未开工；真实 10 分钟+/4K 硬件矩阵与人工验收开放** |
| M2+ | 音乐时间模型、引擎 v2、感知层、AI Patch 协议 | 规划中 |

M1 的具体范围、验收脚本与设计取舍见：

- [AI 原生重构规划](docs/discuss/20261128-AI原生重构规划.md)
- [采样乐器与乐谱桥调研](docs/discuss/20261129-采样乐器与乐谱桥调研.md)
- [路线与现状回写（2026-12-18）](docs/discuss/20261218-路线现状回写.md)
- [Riff-Raff 创作工作流调研与灵感（2026-12-18）](docs/discuss/20261218-Riff-Raff创作工作流调研与灵感.md)
- [创作工作流架构规划（2026-12-18）](docs/discuss/20261218-创作工作流架构规划.md)
- [创作工作流第一阶段执行记录（2026-12-19）](docs/discuss/20261219-创作工作流第一阶段执行记录.md)
- [创作工作流 AI 分工与品评层（2026-12-19）](docs/discuss/20261219-创作工作流AI分工与品评层.md)
- [风格迁移与风格改编研发计划（2026-12-19）](docs/discuss/20261219-风格迁移与风格改编研发计划.md)
- [风格改编 MVP 冻结与验收清单（2026-12-19）](docs/discuss/20261219-风格改编MVP冻结与验收清单.md)
- [音频转 MIDI P0.5 阶段 MVP（2026-12-19）](docs/discuss/20261219-音频转MIDI-P0.5阶段MVP.md)
- [音频转 MIDI 质量收尾与应用图标（2026-12-19）](docs/discuss/20261219-音频转MIDI质量收尾与应用图标.md)
- [首次全流程 AI 作曲实操：Funk-Jazz 练习曲（2026-12-19）](docs/discuss/20261219-首次全流程AI作曲实操-FunkJazz练习曲.md)
- [乐谱桥与演奏台总体设计（2026-12-19）](docs/discuss/20261219-乐谱桥与演奏台总体设计.md)
- [乐谱桥 A0 执行记录：时间与 Score 模型（2026-12-19）](docs/discuss/20261219-乐谱桥A0执行记录.md)
- [乐谱桥 A1 执行记录：乐谱视图与播放光标（2026-12-19）](docs/discuss/20261219-乐谱桥A1执行记录.md)
- [乐谱桥 A2 执行记录：MusicXML 语义往返与反向演奏（2026-12-19）](docs/discuss/20261219-乐谱桥A2执行记录.md)
- [乐谱桥 A3 执行记录：正向抓谱草稿（2026-12-19）](docs/discuss/20261219-乐谱桥A3执行记录.md)
- [乐谱桥 A4 执行记录：音频智能分析首切片（速度/拍号估计，2026-12-20）](docs/discuss/20261220-乐谱桥A4音频分析执行记录.md)
- [乐谱桥 A4b 执行记录：音频和弦识别（2026-12-20）](docs/discuss/20261220-乐谱桥A4b和弦识别执行记录.md)
- [乐谱桥 A4 评估记录：Basic Pitch/多声部与 OMR 路线（2026-12-20）](docs/discuss/20261220-乐谱桥A4转写与OMR评估.md)
- [乐谱桥 A5 执行记录：读谱/练习建议提案（2026-12-20）](docs/discuss/20261220-乐谱桥A5读谱练习建议执行记录.md)
- [乐谱桥 A5-1 执行记录：音频跟随对齐首切片（2026-12-20）](docs/discuss/20261220-乐谱桥A5-1谱面跟随执行记录.md)
- [演奏台 B4-1 执行记录：循环叠录首切片（2026-12-20）](docs/discuss/20261220-演奏台B4-1循环叠录执行记录.md)
- [演奏台 B4-1b 执行记录：Punch 区间替换首切片（2026-12-20）](docs/discuss/20261220-演奏台B4-1b-Punch区间替换执行记录.md)
- [演奏台 B4-1b2 执行记录：Step 输入首切片（2026-12-20）](docs/discuss/20261220-演奏台B4-1b-Step输入执行记录.md)
- [演奏台 B4-1b3 执行记录：多 Take 保留/选择/丢弃首切片（2026-12-20）](docs/discuss/20261220-演奏台B4-1b3-多Take保留执行记录.md)
- [演奏台 B4-2 执行记录：CC/调制自动化首切片（CC7 音量 / CC10 声像，schema v9；2026-12-20）](docs/discuss/20261220-演奏台B4-2-CC自动化执行记录.md)
- [演奏台 B4-2b 执行记录：自动化曲线编辑与平滑/量化首切片（2026-12-20）](docs/discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md)
- [演奏台 B4-2c 执行记录：音频轨自动化手动编辑器首切片（2026-12-20）](docs/discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md)
- [演奏台 B4-2d 执行记录：自动化草稿撤销/重做与清除轨自动化首切片（2026-12-20）](docs/discuss/20261220-演奏台B4-2d-自动化撤销重做与清除执行记录.md)
- [系统内录执行记录：Stereo Mix / Windows 回环录音首切片（2026-12-20）](docs/discuss/20261220-系统内录-StereoMix回环录音执行记录.md)（已被下方“每轨输入设备”取代全局伪模式）
- [音频轨输入设备执行记录：每轨独立选择真实输入设备与 deviceId（2026-12-20）](docs/discuss/20261220-音频轨输入设备-每轨选择执行记录.md)
- [Mondo 产品设计总纲与下一轮大规划（2026-12-20）](docs/discuss/20261220-产品设计总纲与下一轮大规划.md)
- [产品规划包（上下文包/需求/设计契约/决策/完整 Audition 菜单映射）](docs/specs/261220-product-master-plan/README.md)
- [R2 传统音视频剪辑核心 + 专用媒体服务 +（+AI）助手总体规划（剪映/CapCut 调研 + 需求/技术设计/语音服务设计/研发计划）](docs/specs/261222-r2-ai-video-studio-master-plan/requirements.md)
- [R2 第 1 大块：传统视频剪辑底座（R2-0 + R2-A 详细需求/技术设计/工作包拆分）](docs/specs/261223-r2-block1-video-foundation/requirements.md)
- [R2 第 2 大块：传统剪辑工具箱 + 视频→音频桥（R2-B / schema v13 需求/设计/任务）](docs/specs/261223-r2-block2-editing-toolkit/requirements.md)
- [R2 第 3 大块：文本/字幕 + 专用 ASR/TTS 服务（R2-C / schema v14 需求/设计/任务）](docs/specs/261223-r2-block3-subtitles-speech/requirements.md)
- [R2 第 4 大块：专业传统画面/调色/高级剪辑（R2-D / schema v14 需求/设计/任务）](docs/specs/261223-r2-block4-pro-color-editing/requirements.md)
- [R2 第 5 大块：传统补全 + 多序列/批量/模板/搜索 + R2-G 首切片（需求/设计/任务）](docs/specs/261223-r2-block5-traditional-advanced-r2g/requirements.md)
- [发布说明 / 已知限制（0.1.0 传统音视频基线）](docs/RELEASE-NOTES.md)
- [发布检查单（自动门禁/安装版/已知开放项）](docs/RELEASE-CHECKLIST.md)
- [20261223 R2-0 可行性基准与 schema v12 冻结执行记录（含后续 B1-5/B1-6/B1-7/B1-8 实施）](docs/discuss/20261223-R2-0可行性基准与schema-v12冻结执行记录.md)
- [R0-A 质量地基首切片执行记录（2026-12-21）](docs/discuss/20261221-R0-A质量地基首切片执行记录.md)
- [R0-B 命令面板、快捷键冲突与弹窗基础执行记录（2026-12-21）](docs/discuss/20261221-R0-B命令面板与快捷键与弹窗基础执行记录.md)
- [R0-C 统一事务基础与 schema 历史 fixture 迁移测试执行记录（2026-12-21）](docs/discuss/20261221-R0-C统一事务与schema历史fixture执行记录.md)
- [R0-D 覆盖率门禁、golden WAV 框架与剩余弹窗 Esc 收尾执行记录（2026-12-21）](docs/discuss/20261221-R0-D覆盖率门禁与goldenWAV与弹窗Esc收尾执行记录.md)
- [R0-E 统一事务批处理、AI 工具事务与 MIDI golden WAV 执行记录（2026-12-21）](docs/discuss/20261221-R0-E统一事务批处理与MIDI-golden与AI工具事务执行记录.md)
- [R0-F 菜单 CommandSummary 统一、重复上次命令与操作记录审计视图执行记录（2026-12-21）](docs/discuss/20261221-R0-F菜单CommandSummary统一与重复上次命令与操作记录审计视图执行记录.md)
- [R0-G 统一通知中心与错误反馈 Toast 执行记录（2026-12-21）](docs/discuss/20261221-R0-G统一通知中心与错误反馈toast执行记录.md)
- [R0-H 轨道自动化 Golden WAV 执行记录（2026-12-21）](docs/discuss/20261221-R0-H轨道自动化goldenWAV执行记录.md)
- [R0-I 统一确认弹窗与焦点管理/归还执行记录（2026-12-21）](docs/discuss/20261221-R0-I统一确认弹窗与焦点管理与归还执行记录.md)
- [R0-J 全部弹窗焦点管理收口与 ErrorBoundary 测试执行记录（2026-12-21）](docs/discuss/20261221-R0-J全部弹窗焦点管理收口与ErrorBoundary测试执行记录.md)
- [R0-K 右键菜单命令收口与 payload 目标命令执行记录（2026-12-21）](docs/discuss/20261221-R0-K右键菜单命令收口与payload目标命令执行记录.md)
- [R0-L 效果链反相 Golden 与混响总线菜单入口执行记录（2026-12-21）](docs/discuss/20261221-R0-L效果链反相golden与混响总线菜单入口执行记录.md)
- [R0-M 操作记录 Provenance 导出 JSON 执行记录（2026-12-21）](docs/discuss/20261221-R0-M操作记录Provenance导出JSON执行记录.md)
- [R0-N MIDI 片段渲染音频 Golden 与单事务执行记录（2026-12-22）](docs/discuss/20261222-R0-N-MIDI片段渲染音频golden与单事务执行记录.md)
- [R0-O 选区导出 WAV Golden 与工程原子保存顺序执行记录（2026-12-22）](docs/discuss/20261222-R0-O-选区导出WAVgolden与工程原子保存顺序执行记录.md)
- [R0-P Provenance 日志持久化与跨重启恢复执行记录（2026-12-22）](docs/discuss/20261222-R0-P-Provenance日志持久化与跨重启恢复执行记录.md)
- [R0-Q AI 写工具预览卡与接受/拒绝流程执行记录（2026-12-22）](docs/discuss/20261222-R0-Q-AI写工具预览卡与接受拒绝流程执行记录.md)
- [R0-R 轨道头音量/声像控件 Golden 与 Bounce 指标执行记录（2026-12-22）](docs/discuss/20261222-R0-R-轨道头音量声像控件golden与Bounce指标执行记录.md)
- [R0-S 效果器架增益/EQ/压缩 Golden 执行记录（2026-12-22）](docs/discuss/20261222-R0-S-效果器架增益EQ压缩golden执行记录.md)
- [R0-T 性能基线：冷启动、大工程打开、交互延迟、Bounce 与内存执行记录（2026-12-22）](docs/discuss/20261222-R0-T-性能基线冷启动大工程Bounce与内存执行记录.md)
- [R0-U 采样器 Golden：源切换、Root note 映射、保存重载与采样器修复执行记录（2026-12-22）](docs/discuss/20261222-R0-U-采样器golden与源切换根音映射执行记录.md)
- [R0-V 静默失败收口与控件提示契约执行记录（2026-12-22）](docs/discuss/20261222-R0-V-静默失败收口与控件提示契约执行记录.md)
- [R0-W SF2 真实加载解析、Program 切换 Bounce Golden 与 E2E 落盘加固执行记录（2026-12-22）](docs/discuss/20261222-R0-W-SF2真实加载与Bounce-golden执行记录.md)
- [R0-X 采样器键区、缺失源反馈、实时换源与越界 Bounce 静音执行记录（2026-12-22）](docs/discuss/20261222-R0-X-采样器键区缺失源与实时换源收口执行记录.md)
- [R0-Y 大工程保存、交互帧/CPU 采样与异常退出日志执行记录（2026-12-22）](docs/discuss/20261222-R0-Y-大工程保存交互帧CPU与异常日志执行记录.md)
- [R0-Z BUG-020 大工程连续缩放/平移长帧优化执行记录（2026-12-22）](docs/discuss/20261222-R0-Z-BUG-020大工程缩放长帧优化执行记录.md)
- 质量审计：[功能总账](docs/audit/feature-matrix.md) · [缺陷库](docs/audit/defects.md) · [自动能力清单](docs/audit/command-inventory.md) · [验收清单](docs/specs/acceptance-checklist.md)
- [演奏台 B4-3 执行记录：外部 MIDI Clock 同步 / 基础 MPE / 外接控制器映射首切片（2026-12-20）](docs/discuss/20261220-演奏台B4-3-MIDI同步与MPE与控制器映射执行记录.md)
- [演奏台 B4-4 评估：采样层 / 简化物理建模音源（仅调研；2026-12-20）](docs/discuss/20261220-演奏台B4-4-音源评估.md)
- [演奏台 B0 执行记录：实时演奏底座与 Keys/Pads（2026-12-19）](docs/discuss/20261219-演奏台B0执行记录.md)
- [演奏台 B1 执行记录：Take 录制与写入 MIDI 片段（2026-12-19）](docs/discuss/20261219-演奏台B1执行记录.md)
- [演奏台 B2 执行记录：Web MIDI 外接输入（2026-12-19）](docs/discuss/20261219-演奏台B2执行记录.md)
- [演奏台 B3 执行记录：Strings 演奏面与统一预设（2026-12-19）](docs/discuss/20261219-演奏台B3执行记录.md)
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
│   ├── video/                  # 视觉时间线纯函数、求值/合成/预览时钟、导出计划/帧/音频、预览音频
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
pnpm build:installer:stage  # 编译并暂存运行时，执行源码守卫
pnpm build:installer        # 生成 Windows NSIS 安装包，输出 release/Mondo-Setup-<version>.exe
pnpm typecheck   # 主进程 + 渲染进程类型检查
pnpm test        # Vitest 单测
```

### Windows 安装包

- 参考 `trade-game` 的 electron-builder + NSIS 流程：`scripts/build-installer.cjs` 编译 `out/main`、`out/preload`、`out/renderer`，只把编译后的运行时和最小 `package.json` 放进 `app.asar`；`lamejs` 作为运行时资源放到 `resources/lamejs/`，应用图标放到 `resources/icon.png`。R2-A 起同时打包 FFmpeg/ffprobe 侧车二进制到 `resources/media-tools/win32-x64/` 并附带 `LICENSE-NOTICE.txt`（GPLv3 构建说明与替换方式）；也可通过 `MONDO_FFMPEG_PATH`/`MONDO_FFPROBE_PATH` 覆盖外部工具链。
- 产物：`release/Mondo-Setup-<version>.exe`（x64，未签名）与 `release/win-unpacked/`；详细验证见 [打包执行记录](docs/discuss/20261222-打包Windows-NSIS安装包执行记录.md)。
- 安装向导支持选择目录、桌面/开始菜单快捷方式；卸载不删除应用数据（`~/.mondo` 与 Electron `userData`）。当前不配置代码签名和在线自动更新；首次构建可设置 `ELECTRON_MIRROR` / `ELECTRON_BUILDER_BINARIES_MIRROR` 覆盖默认镜像。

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
