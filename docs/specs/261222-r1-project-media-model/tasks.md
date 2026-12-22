# R1 工作项清单

> 按 A→B→C→D 分波推进；每波独立验证/文档同步/可提交。

## R1-A 缺失媒体清单与重链
- [x] **R1-A1** `mediaModel.ts` 纯函数（collectMediaRefs/findMissingMediaRefs/applyRelinkResult）+ `mediaModel.test.ts` 3 项。
- [x] **R1-A2** `projectStore` 缺失媒体状态 + `relinkMissingMedia`/refresh/保存行为 + 类型校验。
- [x] **R1-A3** `MissingMediaDialog` + `file:relinkMissingMedia` 命令/File 菜单入口（命令审计 173/202）。
- [x] **R1-A4** 缺失媒体真实 E2E-27（警告→Esc→重链替换 440Hz→Bounce→保存写回→重开无缺失可发声）。
- [x] **R1-A5** 验证与文档同步（111 文件/489 项；E2E 27；覆盖率 47.07/77.52/62.33/47.07）。

## R1-B SourceMedia 与 schema v11
- [x] **R1-B1** `SourceMedia` 类型/运行时 `Project.media` 媒体表/持久化元数据（id/name/file/duration/sampleRate/channels/bitDepth/checksum）+ 共享引用；`mediaModel` checksum/WAV 元数据解析/条目构造/ID 分配；导入/录制/渲染/粘贴/裁剪登记媒体。
- [x] **R1-B2** `PROJECT_SCHEMA_VERSION=11` + `migrateV10ToV11`（旧 media 表补全元数据/ID）+ `fromPersisted` 还原 `Project.media` + `toPersisted` 输出 v11；v1–v11 fixture 迁移矩阵与 v11 往返（`schemaHistory.test.ts` 12 项）；全部 E2E 保存断言升级 11。
- [x] **R1-B3** 内容 checksum 查重（相同内容复用已有 mediaId + 通知“复用已有媒体”）；未引用媒体识别 `collectUnreferencedSourceMedia`/`pruneUnreferencedMedia`；保存时 `project.json` 仅保留被引用媒体（不删除磁盘旧文件，缺失媒体占位元数据保留）+ 单测/E2E。
- [x] **R1-B4** `AudioEngine.clearBuffers` 防止旧会话缓存掩盖缺失媒体；E2E-35（v11 元数据/查重复用/撤销重做 mediaId 稳定/未引用清理与旧文件保留）+ 文档同步（114 文件/504 项；E2E 35；覆盖率 46.79/77.64/62.73/46.79；audit 174/203）。

## R1-C 自动保存 / 崩溃恢复 / 最近工程
- [x] **R1-C1** 主进程恢复目录 IPC（`userData/recovery` 写/读信息/读快照/清空、原子 snapshot、正常退出清理、异常退出保留）+ E2E-28。
- [x] **R1-C2** 自动保存：App 脏工程变更按应用级偏好防抖恢复快照（播放中延后；成功保存/恢复/丢弃清快照）；`state.json` 自动恢复开关/间隔（500..10000/默认 1200）+ 首选项启动页控件 + `mondo:recoveryPrefsChanged` 实时生效 + E2E-29。
- [x] **R1-C3** `RecoveryDialog` 恢复/丢弃/Esc/useModalFocus；恢复置未保存脏工程并清快照；首选项存储页最近工程完整列表（名称/路径/时间/缺失目录检测/打开/移除/清空）+ `user:removeRecent`/`project:dirExists` IPC。
- [x] **R1-C4** E2E-28 异常退出→重启提示→恢复→Bounce；E2E-29 偏好开关/间隔/最近移除；E2E-30 Esc/丢弃按钮清快照与重载不误弹；E2E-31 正常退出清理快照与重启不误弹。
- [x] **R1-C5** 验证与文档同步（112 文件/491 项；E2E 31；覆盖率 46.61/77.54/62.15/46.61）。

## R1-D 导出扩展 / Save As / Revert
- [x] **R1-D1** Save As 写新目录不改原目录/更新 projectPath+recent/冲突覆盖确认/失败可读错误；Revert 脏确认、Esc 取消保留、确认重新载入并重置撤销栈+清恢复快照 + E2E-32。
- [x] **R1-D2** 导出范围模型 `exportScope.ts`（session/selection/selectedTracks/selectedClips + 时长/大小估算/命名/分轨）+ `renderAudioExport` + `ExportAudioDialog`（预览/格式/采样率/16-24bit/MP3码率/分轨目录选择/错误）+ E2E-33/34。
- [x] **R1-D3** 新命令 `file:exportAudio`（菜单/命令面板/i18n）；MIDI SMF/MusicXML 导出 E2E 产物可解析补齐（E2E-34）。
- [x] **R1-D4** E2E 产物指标（24bit/44.1k WAV、MP3 头、选区/片段/所选轨、分轨 WAV/MP3）与文档同步（114 文件/498 项；E2E 34；覆盖率 46.58/77.70/62.5/46.58；audit 174/203）。

## 状态记录

- 2026-12-22：R1 设计文档建立。
- 2026-12-22：R1-A 完成并验证（缺失媒体清单/重链对话框/命令 + E2E-27）。
- 2026-12-22：R1-C 首切片完成（恢复目录 IPC + 防抖恢复快照 + RecoveryDialog 恢复/丢弃 + E2E-28）。
- 2026-12-22：R1-C 收尾完成（自动恢复偏好开关/间隔写入 state.json + 首选项启动页 + 最近工程完整列表/移除/打开/缺失检测 + E2E-29；E2E-30 覆盖首次启动不误弹、Esc/丢弃按钮清快照与重载不误弹；E2E-31 覆盖正常退出 before-quit 清快照与重启不误弹）；R1-C 全部完成。
- 2026-12-22：R1-D 完成（Save As 原目录不变/冲突确认 + Revert 脏确认/Esc 保留/撤销重置 + `exportScope` 纯函数 + `wavEncoder` 24-bit + 新命令 `file:exportAudio` + `ExportAudioDialog` 预览/范围/格式/采样率/分轨 + E2E-32/33/34）；R1-A/C/D 完成。
- 2026-12-22：R1-B 完成（SourceMedia 运行时/持久化元数据 + schema v11 迁移与 v11 fixture + checksum 查重复用 + 未引用媒体清理策略 + 导入/录制/渲染/裁剪媒体登记 + `AudioEngine.clearBuffers` 缺失媒体检测修复 + E2E-35）；R1-A/B/C/D 全部完成。
