# R0-E 统一事务批处理、AI 工具事务与 MIDI golden WAV 执行记录（2026-12-21）

> 继续 R0 质量地基：让多动作写入（AI 工具、导入命令）折叠成单个可撤销事务并记录来源日志；新增真实 Electron 导入 MIDI → 单步撤销/重做 → 离线 Bounce 内置合成器的 golden WAV 验收。

## 本切片完成

1. **store 事务批处理（R0.6）**
   - `src/state/projectStore.ts` 新增 action：
     ```ts
     runProjectTransaction<T>(label, fn, shouldCommit?: (result: T) => boolean): Promise<T>
     ```
     - 事务期间 `commit()` 只标记 dirty，不逐条写入 `past`；中间动作仍正常更新工程/UI。
     - 支持嵌套事务（并入最外层）；结束时对比事务前后快照，有变化才把 **事务前工程** 压入 `past`（单个撤销步骤），清空 `future`，并同步 `lastCommittedProject` 与节拍器配置。
     - `fn` 抛错时回滚工程到事务前快照并恢复原 `isDirty`，不写撤销历史。
     - `shouldCommit(result) === false` 时同样回滚（供 AI 工具返回 `{ ok: false }` 时撤销部分写入）。
     - 工程无变化时不写历史、不改 dirty；事务提交后 `_lastLabel=null`，避免与相邻 500ms 同名动作合并。
   - `src/state/transactionService.ts` 新增 `runAtomic<T>(meta, run, shouldCommit?)`：
     - 捕获事务前后工程，`summarizeProjectDiff` 计算字段/轨道/片段变化；
     - 有变化且提交成功时记录 `accepted` Provenance（label/source/description/details/createdAt/resolvedAt/diff）并通知监听者；
     - 返回 `{ result, diff, committed }`；无变化/被拒绝时不写日志。
   - 当前事务仍以工程结构/字段为单位；媒体文件新增与文件写入的事务化继续随 R1/R5 扩展。

2. **AI 工具与导入命令迁移（R0.6）**
   - `src/ai/tools.ts` `executeMondoTool`：
     - `undo`/`redo` 直接执行（自身操作历史，不包事务）；
     - 其余 27 个工具全部经 `transactionService.runAtomic({ label: 'AI 工具：<name>', source: 'agent', description: tool.description, details: { tool, args } }, () => tool.execute(args), result => result.ok !== false)` 执行；
     - 多动作工具（如 `midi_create_clip` 建轨+建片段+写音符+移动+重命名）现在合并为 **单次撤销步骤**，并自动记录 agent 来源日志；工具返回 `{ ok: false }` 时回滚事务内部分写入；只读工具（如 `project_get_snapshot`）不产生历史或日志。
   - `src/commands/registry.ts` 导入命令改为 `transactionService.runAtomic(source: 'manual')`：
     - `file:importAudio`：建轨+建片段（含 buffer attach）单事务；
     - `file:importMidi`：建 MIDI 轨+导入 MIDI 片段（原先是 `addMidiTrack`、`importMidiClip` 两个提交）单事务；
     - `file:importMusicXml`：全部声部循环建轨/片段合并为单事务。
   - 新增测试：
     - `src/state/__tests__/projectTransaction.test.ts`（5 项）：多动作折叠为单撤销/嵌套合并、抛错全回滚且不脏、`shouldCommit=false` 回滚、无变化不写历史、`TransactionService.runAtomic` 来源日志与 diff、拒绝时不记录。
     - `src/ai/__tests__/toolsTransaction.test.ts`（2 项）：`executeMondoTool('midi_create_clip')` 仅产生 1 条历史、一次 undo 同时移除 AI 轨与片段、Provenance 记录 `source:'agent'` 与工具参数/diff；只读工具不写历史/日志。

3. **MIDI golden WAV 真实 E2E（R0.3/R0.4）**
   - `tests/e2e/helpers/audio.mjs` 新增 `writeMidiToneFile`：生成最小单轨 SMF（format 1 / PPQ 480，含 trackName/tempo/4-4 拍号/一个长音/endOfTrack），用于真实导入与离线合成器验收。
   - `tests/e2e/golden.e2e.mjs` 新增第 2 项 golden（总第 8 项 E2E）：
     - 生成 MIDI A4（pitch 69，1 秒，120 BPM）源文件；记录源 `.mid` 字节。
     - 通过真实命令面板 `importMidi` 导入（主进程打开对话框拦截）；断言 1 个 MIDI 轨（`.instrument-btn`）与 1 个 `.midi-clip-block`。
     - `Ctrl+Z` 单次撤销后 MIDI 轨与片段同时消失；`Ctrl+Y` 重做恢复——验证导入命令单事务真实 UI 行为。
     - `Ctrl+Shift+M` 离线 Bounce 内置三角波合成器；用 `analyzeWav` + `assertWavGolden` 对照 `MIDI_A4_440_GOLDEN`：48k / 16-bit / 2ch / 3.0s±0.06 / 主频 440Hz±4 / peak≥0.05 / rms≥0.01。
     - 断言源 `.mid` 字节未改写、console/pageerror 为空。

## 验证结果（2026-12-21）

- `pnpm typecheck`：通过。
- `pnpm test`：**75 个测试文件 / 352 项通过**（新增 projectTransaction 5、toolsTransaction 2）。
- `pnpm test:coverage`：通过；Statements **43.92%**（18554/42236）、Branches **76.27%**（4395/5762）、Functions **55.82%**（896/1605）、Lines **43.92%**（18554/42236），满足 40/70/50/40 阈值。
- `pnpm test:e2e`（生产构建）：**8 项真实 Electron 测试全部通过**（6 项 smoke + 2 项 golden WAV：音频导入/Bounce、MIDI 导入/单步撤销重做/Bounce）。
- `pnpm build`：通过（仅既有 Bounce 动态导入警告）。

## 未完成 / 下一阶段建议

- R0.4/R0.6 余项：golden 继续覆盖自动化曲线、采样器/SF2、实时回放与离线一致性；将效果/处理批量命令也显式改为单事务；Preview UI 卡片/试听对比；Provenance 持久化/审计视图；Repeat Last Command。
- R0.5 余项：菜单/右键/工具栏完全读取 `CommandSummary`；补齐 description/keywords/agent 元数据；帮助锚点真实接入。
- R0.7 余项：焦点归还、统一通知/成功错误/toast、错误边界与禁用原因 tooltip 的一致性。
- R0.1/R0.2：按功能矩阵继续执行“部分/待审”命令并记录证据；真实硬件人工验收仍待设备可用。
