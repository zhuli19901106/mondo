# specs — 需求 / 设计 / 验收

本目录按 `YYMMDD-主题` 划分子目录，每个子目录包含三件套：

- `requirements.md` — 需求清单 + 用户故事 + 验收标准
- `design.md` — 架构 / API / 扩展点 / 交叉引用
- `tasks.md` — 实施计划（勾选状态）

## 索引

| 主题 | 目录 | 状态 |
|---|---|---|
| 基础架子（FastAPI + Vite） | [260621-project-bootstrap](260621-project-bootstrap/) | 历史（已被 L2 重构） |
| Electron 主体 + Arrange / Detail 双视图 | [260622-electron-arrange-detail](260622-electron-arrange-detail/) | 已完成 |
| 工程持久化 + Undo + 媒体浏览器 | [260623-persistence-undo-media](260623-persistence-undo-media/) | 已完成 |
| 单文件波形编辑器 | [260624-single-file-editor](260624-single-file-editor/) | 已完成 |
| MIDI + MusicXML + 录音 + 导出 | [260625-midi-mxml-record-export](260625-midi-mxml-record-export/) | 已完成 |
| PianoRoll + 拍号 / 调号 / 节拍器 | [260625-pianoroll-and-tempo](260625-pianoroll-and-tempo/) | 已完成 |
| Mixer + 乐器 | [260627-mixer-and-instruments](260627-mixer-and-instruments/) | 已完成 |
| 乐谱桥（Score / MusicXML / 抓谱草稿） | [261219-score-bridge](261219-score-bridge/) | A0/A1/A2/A3 完成；A4 收口（A4-2 已完成，A4-1/A4-3 评估暂缓默认接入）；A5-2 与 A5-1 首切片完成（见 score-coach）；真实样本待补测 |
| 乐谱桥 A4：音频智能分析 | [261220-score-analysis](261220-score-analysis/) | A4 收口：A4-2a/A4-2b 完成；A4-1/A4-3 评估完成暂缓默认接入 |
| 乐谱桥 A5：读谱/练习建议与谱面跟随 | [261220-score-coach](261220-score-coach/) | A5-2 读谱/练习建议提案完成；A5-1 音频跟随对齐首切片完成并自动验收收口（真实样本/长曲/跳段后补） |
| 演奏台与 MIDI 输入（Performance Deck） | [261219-performance-deck](261219-performance-deck/) | B0/B1/B2/B3 完成；B4-1 全部首切片（循环叠录/Punch/Step 输入/多 Take 保留）、B4-2 CC7/CC10 自动化首切片（schema v9）、B4-2b 曲线编辑/平滑/量化首切片、B4-2c 音频轨自动化手动编辑器首切片、B4-2d 自动化草稿撤销/重做与清除轨自动化首切片、B4-3 Clock/基础 MPE/控制器映射首切片与 B4-4 音源评估调研完成（B4 详见下方子 spec；真实硬件人工验收后补） |
| 演奏台 B4 进阶能力 | [261220-performance-deck-b4](261220-performance-deck-b4/) | B4-1 全部首切片、B4-2 CC7/CC10 自动化首切片（schema v9）、B4-2b 曲线编辑首切片、B4-2c 音频轨自动化手动编辑器首切片、B4-2d 草稿撤销重做与清除轨自动化首切片、B4-3 首切片与 B4-4 调研均完成；真实硬件人工验收与 B4-2/3/4 后续增强待后补 |
| 演奏台 B4-2b 自动化曲线编辑 | [261220-automation-curve](261220-automation-curve/) | B4-2b 曲线编辑/平滑/量化首切片完成（仅内存草稿，不改 schema v9/调度/依赖） |
| 演奏台 B4-2c 音频轨自动化编辑器 | [261220-track-automation](261220-track-automation/) | B4-2c 音频轨自动化手动编辑器首切片完成（轨道头 AUTO/任意轨道曲线编辑/音频轨接受，沿用 schema v9/调度/依赖） |
| 演奏台 B4-2d 自动化撤销重做与清除 | [261220-automation-history](261220-automation-history/) | B4-2d 自动化草稿撤销/重做与清除轨自动化首切片完成（草稿 30 步历史/拖动合并、clearTrackAutomation 单次提交清除、轨道模式清除按钮，沿用 schema v9/调度/依赖） |
| 系统内录（Stereo Mix / Windows 回环） | [261220-system-audio-loopback](261220-system-audio-loopback/) | 首切片完成（Recorder source:'system'、Windows loopback/Stereo Mix 回退、TransportBar 输入源、“内录”clip、AudioWorklet Blob 修复）；**已被音频轨输入设备取代全局伪下拉** |
| 音频轨输入设备（每轨 deviceId） | [261220-track-input-devices](261220-track-input-devices/) | 每轨独立输入设备下拉：真实 audioinput 设备（Realtek/USB/Stereo Mix，真实 deviceId）+ Windows WASAPI 回环虚拟输入；移除全局“麦克风/系统内录”伪模式；schema v10；实测真实回环录音非静音 |
| **M1 手工可用（当前）** | [../discuss/20261128-AI原生重构规划.md](../discuss/20261128-AI原生重构规划.md) | **进行中** |

> L1~L8 是 2026-06 期间的功能堆叠；2026-11 起转为 **M1 手工可用** 的收口阶段。
> 验收清单只记录「人工走过」的项，未勾选不代表功能不存在。

## 全局验收

跨 milestone 的功能点验收清单见 [acceptance-checklist.md](acceptance-checklist.md)。

## 命名约定

- 日期目录：`YYMMDD-<kebab-case-主题>`
- 主题命名用英文短语（如 `electron-arrange-detail`），文件内容用中文
- 单个目录里 3 个固定文件：requirements / design / tasks
