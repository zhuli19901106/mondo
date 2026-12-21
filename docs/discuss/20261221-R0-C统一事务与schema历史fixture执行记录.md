# R0-C 统一事务基础与 schema 历史 fixture 迁移测试执行记录（2026-12-21）

> 继续 R0 质量地基：落地 `TransactionService`（提案→预览→接受/拒绝→单次提交撤销 + 临时来源日志），迁移工程设置为真实入口，并补齐 v1–v10 全历史 schema fixture 迁移矩阵。

## 本切片完成

1. **TransactionService（R0.6 首切片）**
   - 新增 `src/state/transactionService.ts`：
     - `TransactionMeta { label, source: 'manual'|'process'|'agent'|'system', description?, details? }`
     - `proposeProject(meta, mutate)`：在深拷贝草稿上生成提案，**不修改当前工程**；保存 before/after、生成 `ProjectDiffSummary`（字段变化/轨道增删改/片段增删改/和弦/种子/组/总变更数）。
     - `acceptProject(id)`：校验提案仍 staged、当前工程引用仍等于生成时基线（过期返回 `stale` 并记录）；`totalChanges=0` 时作为 noop 接受不写撤销历史；否则调用 `projectStore.applyProjectTransaction` 单次 commit（可撤销）。
     - `rejectProject(id)`：只标记 rejected 并记录，不改变工程；重复处理返回 `already_resolved`。
     - 临时 Provenance 日志 `getLog()/subscribe()`：记录操作 label/source/description/details/status/时间/diff；不写工程 schema（持久化审计留后续 R7/R1 设计）。
     - 导出 `TransactionService` 类（测试独立实例）与 `transactionService` 应用单例；导出 `summarizeProjectDiff` 纯函数。
   - `src/state/projectStore.ts`：新增 `applyProjectTransaction(project, label)` action —— 经 `rehydrateProject` 恢复音频 buffer 引用，调用既有 `updateProject` 单次提交并同步节拍器/实时轨道。
   - `ProjectSettingsDialog` 真实入口迁移：`onOk` 将名称/速度(20–300 整数 clamp)/拍号(含节拍器 pattern 规范化)/调性合并为一次 `TransactionService` 提案+接受；循环区间仍走既有传输状态动作（非工程撤销事务）；sampleRate 保持原提示不变。
   - 新增 `src/state/__tests__/transactionService.test.ts` 5 项：预览不改工程与 diff 摘要；接受单次撤销/重做与拒绝零写入；过期 stale 与 noop 不增加历史；来源日志/监听通知/details；集合字段 diff。
2. **schema 全历史 fixture 迁移矩阵（R0.4 首切片）**
   - 新增 `src/project/__tests__/schemaHistory.test.ts`（11 项）：
     - v1–v10 每版显式最小 fixture（v1 无 kind/midiClips；v2 加 kind/midiClips；v3 groups；v4 effects/sends；v5 ui/snapping/favorites；v6 instrument；v7 timeSignature/key/metronome；v8 masterGain/fade；v9 track automation；v10 inputDeviceId）。
     - 断言每版可加载到当前 schema、新增字段默认值正确、旧字段不丢失、轨道/片段/MIDI/自动化/乐器/发送/设备等保留。
     - 迁移后再 `toPersisted` 回到 v10 再加载，往返字段一致。
3. **R0 E2E 扩展**
   - `tests/e2e/smoke.e2e.mjs` 新增第 6 项：通过命令面板打开工程设置 → 修改名称与速度 → 确定 → 标题与 BPM 更新 → `Ctrl+Z` 一次同时恢复名称与速度，验证真实 UI 走 TransactionService 单事务撤销。
   - E2E 总数 6 项；`tests/e2e/helpers/mondo-app.mjs` 保持隔离 `MONDO_HOME/MONDO_USER_DATA_DIR` 与强制退出。

## 验证结果（2026-12-21）

- `pnpm typecheck`：通过。
- `pnpm test`：**72 个测试文件 / 344 项通过**（新增 transactionService 5、schemaHistory 11）。
- `pnpm test:e2e`（生产构建）：**6 项真实 Electron smoke 全部通过**（约 22.4s）。
- `pnpm build`：通过（仅既有 Bounce 动态导入警告）。

## 未完成 / 下一阶段（R0-D）建议

- R0.4 余项：接入 `@vitest/coverage-v8` 覆盖率报告与阈值（当前依赖未安装，避免无网络引入失败）；实时/离线 golden WAV 测试框架（Electron Bounce/导入导出或 OfflineAudioContext 测试方案）；更多契约测试。
- R0.6 余项：逐步把处理型/批量型/AI 工具写路径迁移到 `TransactionService`（当前仅工程设置真实入口；AI 工具仍独立写 store/payload）；Preview UI 卡片/试听/对比；Provenance 持久化策略与审计视图。
- R0.7 余项：剩余弹窗 Esc/焦点/通知/错误边界统一（ChordAnalysis/Transcribe/Automation/score dialogs 等）。
- R0.5 余项：菜单/右键/工具栏完全读取 CommandSummary、补齐命令元数据、帮助页真实接入。
- R0.1/R0.2：逐项执行功能矩阵“部分/待审”命令，更新缺陷库/验收证据；真实硬件人工验收。
