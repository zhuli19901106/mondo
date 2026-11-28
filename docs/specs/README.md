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
| **M1 手工可用（当前）** | [../discuss/20261128-AI原生重构规划.md](../discuss/20261128-AI原生重构规划.md) | **进行中** |

> L1~L8 是 2026-06 期间的功能堆叠；2026-11 起转为 **M1 手工可用** 的收口阶段。
> 验收清单只记录「人工走过」的项，未勾选不代表功能不存在。

## 全局验收

跨 milestone 的功能点验收清单见 [acceptance-checklist.md](acceptance-checklist.md)。

## 命名约定

- 日期目录：`YYMMDD-<kebab-case-主题>`
- 主题命名用英文短语（如 `electron-arrange-detail`），文件内容用中文
- 单个目录里 3 个固定文件：requirements / design / tasks
