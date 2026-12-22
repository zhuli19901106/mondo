# R1 工程设计

## 1. 现状（基于 R0 结束时）

- 运行时 `Project.clips` 的音频 clip 直接存 `filePath`（源路径或载入后的 mediaId）与可选 `AudioBuffer`；保存时 `projectStore.saveProject` 按 `filePath` 收集 buffer，生成/复用安全 `mediaId` 写入 `media/<mediaId>.wav`，`project.json` 写 `version:10`、`media`、clip `mediaId`。
- `fromPersisted` 将 clip `mediaId` 还原为 `filePath: pc.mediaId`，有 buffer 则挂到 clip；缺失媒体 clip 无 buffer，`loadProject` 仅 `notifyWarning('以下媒体文件缺失…')`，无重链入口。
- `PersistedProject`/`schema.ts` 已具备显式 `migrateProject` 链（v1→…→v10）与 `schemaHistory.test.ts` fixture。
- 自动保存/恢复目录尚无；最近工程已有主进程 `userStore.recent` 与 `file:openRecent`；`file:saveAs`/`file:revert` 命令已存在（需核对完整验收）。

## 2. 分阶段实施

### R1-A：缺失媒体清单与重链（不破 schema，先落地用户价值）
- 新增纯函数模块 `src/project/mediaModel.ts`：
  - `collectMediaRefs(clips)`：按 `mediaId`（加载后 clip.filePath 或保存映射）聚合同一媒体引用 clip ids、名称。
  - `findMissingMediaRefs(clips, hasBuffer)`：输出 `{ mediaId, name, clipIds }[]`（audio clip 无 buffer/engine buffer）。
  - `applyRelinkResult(clips, mediaId, buffer, meta?)`：返回更新后的 clips（清缺失状态/附着 buffer；时长按替换音频边界安全处理）。
- `projectStore`：
  - `missingMedia` 状态（或选择器）：`loadProject` 计算并保留；`newProject`/load 清除；重链成功移除条目；提供 `relinkMissingMedia(mediaId, replacementPath)`（调用 `window.mondo.readFileBytes` + `engine.loadWav(bytes, mediaId, name)` + 更新 clips/缺失清单；保存后写回 `media/<mediaId>.wav`）。错误返回可读 message。
  - `relinkAllMissingMedia`/dialog 支持逐项或全部。
- UI：`MissingMediaDialog`（`modal-backdrop` + `useEscapeKey`/`useModalFocus`；列出缺失条目：名称/引用片段数/“重新链接…”按钮；全部成功提示；无缺失不显示/不打开）。入口：打开工程 warning 通知带操作按钮或命令面板/菜单“重新链接缺失媒体…”（新增命令需同步审计计数与文档）。真实 IPC `window.mondo.openWav()` 复用现有对话框。
- E2E：新增缺失媒体 fixture（删除工程 `media/*.wav` 或写引用缺失 mediaId 的 project.json）→ 打开警告 → 重链入口 → 选择替换 WAV → 占位 clip 恢复 Bounce 指标 → 保存重开仍可发声；Esc/取消不写工程。

### R1-B：SourceMedia 模型与 schema v11（如需要）
- 将媒体元数据提升为显式 `SourceMedia`：`id/name/file/duration/sampleRate/channels/bitDepth?/checksum?`；clip 持久化只引用 `mediaId` + `offset/duration/startTime/gain/pan/...`，不持有路径语义。
- `schema.ts` 增加 `PROJECT_SCHEMA_VERSION = 11`、`migrateToV11`（从 v10 `media` 表补充元数据/默认 clip 引用），`schemaHistory.test.ts` 增 v11 fixture 与 v1–v10 升级链路；保持旧版加载兼容。
- 媒体共享/查重：导入相同内容提示复用或生成新 id 的确定策略；clips 保存/撤销/复制时保持 mediaId 引用稳定；Save As/重链/替换媒体行为明确。
- `mediaModel.ts` 扩展收集引用/清理未引用媒体（保存时可保留或按策略清理，需确认）。

### R1-C：自动保存与崩溃恢复
- 应用级恢复目录（主进程 `recovery/` IPC：write/read/clear/list）保存恢复快照（工程 JSON + 媒体引用/或引用现有媒体文件；优先轻量元数据+媒体复制策略需验证）；localStorage/主进程状态记录当前会话恢复标记/时间。
- 自动保存触发：脏工程编辑防抖/定时（偏好可配 interval/enabled，应用级 state.json）；不写目标工程目录（除非明确手动保存）。
- 启动恢复流程：检测未正常关闭的恢复快照 → 非阻塞提示/启动弹窗（恢复/丢弃）→ 恢复载入工程并标记未保存；正常退出/成功手动保存后清理；错误回退不崩溃。
- UI 首选项：自动保存开关/间隔；恢复弹窗（modal-backdrop/Esc/焦点合同）；最近工程列表完善（缺失标记/删除/清空）。
- E2E：编辑并等待自动保存 → 强制关闭进程 → 重启出现恢复提示 → 恢复后内容保留/媒体可播放；丢弃后原工程不变；正常关闭不弹恢复。

### R1-D：Save As / Revert / 最近工程完善 / 导出扩展
- Save As：`saveProject(newDirPath)` 写新目录并更新 projectPath/最近；原目录不被修改；冲突/失败可读错误。
- Revert：脏确认 → 重新 `loadProject(projectPath)`；撤销栈重置；Esc/取消保留当前编辑。
- 最近工程完整列表 UI（名称/路径/时间/缺失目录提示/打开/移除/清空），持久化在主进程 userStore。
- 导出范围：
  - `exportProjectAudio` 支持 scope: session/selection/selectedTrack(s)/clip(s)、格式 WAV/MP3；
  - 复用现有 `Bounce.bounceProject`/WAV/MP3 编码与主进程对话框；导出对话框预览范围/时长；产物用 `analyzeWav`/MP3 头校验；
  - MIDI SMF/MusicXML 复用现有导出命令并补验收/E2E；分轨导出命名规则与目录选择；错误处理不静默。
- 测试矩阵与文档同步（feature-matrix/acceptance/defects/E2E README/执行记录）。

## 3. 关键设计约束

- 所有新增弹窗必须 `modal-backdrop` + `useEscapeKey` + `useModalFocus`，确认走 `requestConfirm`，不引入 `window.alert/confirm`。
- 写操作保持单事务/可撤销或明确边界；恢复/重链/导入失败不得写坏 `project.json`；主进程落盘先媒体后 JSON 原子顺序不变。
- schema 变更必须带 v1–v10 fixture 回归与迁移测试；应用级偏好/最近/自动保存设置不写工程 schema。
- 复杂切片按 A→B→C→D 独立提交/验收；每阶段真实 Electron E2E 产物证据。
