# R0-P Provenance 日志持久化与跨重启恢复执行记录（2026-12-22）

> 继续 R0.6 Provenance 收口：操作记录从“仅当前会话内存”升级为应用级持久化（localStorage，跨会话保留最近 100 条），损坏/异常存储容错，并通过真实 Electron 关闭重开验证恢复。

## 本切片完成

1. **应用级持久化与恢复（`src/state/transactionService.ts`）**
   - 新增常量：`TRANSACTION_LOG_STORAGE_KEY = 'mondo.transactionLog.v1'`、内部 `TRANSACTION_LOG_STORAGE_VERSION = 1`、`MAX_PERSISTED_TRANSACTIONS = 100`。
   - `TransactionService` 新增构造函数：
     - 启动时读取 localStorage；校验 `{ version, entries }` 结构，逐条校验 `isValidStoredTransaction`（id/label/source/status/createdAt/resolvedAt/diff 等必需字段），过滤非法条目，截取最近 100 条并深拷贝恢复；
     - 非 JSON、缺字段、版本不匹配、localStorage 不可用等异常不会抛出，仅 `console.warn('[mondo] failed to restore transaction log', err)`，保证启动不受损。
   - 新增 `persistLog()`：每次 `resolveRecord`（accept/reject/stale）或 `runAtomic` 写入 accepted 后，把 `log.slice(-100)` 同步写入 localStorage（`{ version: 1, entries }`）；写入异常仅 `console.warn('[mondo] failed to persist transaction log', err)`，不影响主流程。
   - 日志仍**不写入工程 schema / project.json**；仅保存到应用级用户数据目录（Electron userData 下的 localStorage），与工程文件解耦。

2. **文案与说明同步**
   - `TransactionHistoryDialog` 副标题由“本次会话事务与来源日志”改为“最近事务与来源日志（应用级保存，不写入工程文件）”，导出按钮 tooltip 同步为“把最近事务与来源日志导出为 JSON 文件”。
   - `edit:transactionHistory` 与 `edit:exportTransactionHistory` 命令描述更新为“最近事务…（跨会话保留最近 100 条）”。
   - SSR 测试断言更新为“最近事务与来源日志”。

3. **测试与真实 Electron 重启 E2E**
   - 新增 `src/state/__tests__/transactionLogPersistence.test.ts`（2 项）：
     - 使用内存 localStorage stub：`new TransactionService()` 经 `proposeProject + acceptProject` 后，localStorage 写入 `version=1` 与对应 label/source/status/details；新建第二个实例（模拟重启）后 `getLog()` 恢复条目、时间戳为数字、diff 字段正确、`exportLog()` 可继续导出；
     - 损坏 JSON 触发 `console.warn` 且不抛错、日志为空；`entries` 中混入非法条目会被过滤；105 条 + 1 条非法条目恢复后只剩最近 100 条（首条 `tx_5`、末条 `tx_104`）。
   - 真实 Electron smoke 新增独立用例（第 8 项 smoke，总第 14 项 E2E）：
     1. 启动应用 A → 命令面板打开工程设置 → 修改工程名称并确定（产生 manual/accepted 事务）；
     2. 等待 localStorage 落盘后关闭应用 A；
     3. 使用同一 `MONDO_HOME` / `MONDO_USER_DATA_DIR` 重新启动应用 B；
     4. 命令面板打开操作记录 → 断言恢复条目 `data-source="manual"`、`data-status="accepted"`、文本包含 `projectSettings` 与“修改工程设置”；
     5. Esc 关闭，前后两次会话 console/pageerror 均为空，最后清理临时环境。

## 验证结果（2026-12-22）

- `pnpm typecheck`：通过。
- `pnpm test`：**85 个测试文件 / 377 项通过**（新增 transactionLogPersistence 2 项）。
- `pnpm test:coverage`：通过；Statements **44.67%**（19277/43146）、Branches **76.36%**（4556/5966）、Functions **57.05%**（946/1658）、Lines **44.67%**（19277/43146），满足 40/70/50/40 阈值。
- `pnpm test:e2e`（生产构建）：**14 项真实 Electron 测试全部通过**（8 项 smoke + 6 项 golden WAV）。
- `pnpm build`：通过（仅既有 Bounce 动态导入警告）。
- 命令注册未变化（156 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量）。

## 未完成 / 下一阶段建议

- R0.6：AI 工具独立 Preview 卡/拒绝 UI；处理/批量效果命令显式事务化；Provenance 是否需要“清空/按项目过滤”的显式管理入口（当前最近 100 条自动滚动保留）。
- R0.4：golden 继续覆盖采样器/SF2、实时回放与离线一致性、更多效果器（EQ/压缩/增益/混响发送）。
- R0.5：帮助锚点真实渲染（R8）；剩余自定义控件禁用原因 tooltip。
- R0.7：人工视觉走查与空 catch/静默失败代码审计。
