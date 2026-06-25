# specs — 需求 / 设计 / 验收

本目录按 `YYMMDD-主题` 划分子目录，每个子目录包含三件套：

- `requirements.md` — 需求清单 + 用户故事 + 验收标准
- `design.md` — 架构 / API / 扩展点 / 交叉引用
- `tasks.md` — 实施计划（勾选状态）

## 索引

| 主题 | 目录 | 状态 |
|---|---|---|
| 基础架子（FastAPI + Vite） | [260621-project-bootstrap](260621-project-bootstrap/) | 已完成（未精验收） |
| Electron 主体 + Arrange / Detail 双视图 | [260622-electron-arrange-detail](260622-electron-arrange-detail/) | 已完成（未精验收） |
| 工程持久化 + Undo + 媒体浏览器 | [260623-persistence-undo-media](260623-persistence-undo-media/) | 已完成（未精验收） |
| 单文件波形编辑器 | [260624-single-file-editor](260624-single-file-editor/) | 已完成（未精验收） |
| MIDI + MusicXML + 录音 + 导出 | [260625-midi-mxml-record-export](260625-midi-mxml-record-export/) | 计划中（未开工） |

> L1~L4 都在 2026-06-22~24 之间集中完成，所以日期落在 260621~260624 区间。具体对话日期以 24 号为基准向前推。如需追溯，参考 [agent-transcripts](../../../../Users/zhuli/.cursor/projects/d-code-mondo/agent-transcripts/) 对话记录。

## 全局验收

跨 milestone 的功能点验收清单见 [acceptance-checklist.md](acceptance-checklist.md)。

## 命名约定

- 日期目录：`YYMMDD-<kebab-case-主题>`
- 主题命名用英文短语（如 `electron-arrange-detail`），文件内容用中文
- 单个目录里 3 个固定文件：requirements / design / tasks
