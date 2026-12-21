# R0-M 操作记录 Provenance 导出 JSON 执行记录（2026-12-21）

> 继续 R0.6 Provenance 审计能力：为本次会话事务日志增加版本化 JSON 导出——主进程保存对话框 IPC、预加载桥、导出命令、操作记录弹窗按钮、单元测试与真实 Electron 文件内容验收。

## 本切片完成

1. **Provenance 导出快照格式（`src/state/transactionService.ts`）**
   - 新增导出版本常量：
     - `TRANSACTION_EXPORT_SCHEMA = 'mondo.transaction-history'`
     - `TRANSACTION_EXPORT_VERSION = 1`
   - 新增 `TransactionExportEntry` / `TransactionExport` 类型与 `TransactionService.exportLog(now = Date.now())`：
     - 输出 `{ schema, version, exportedAt, entries[] }`；
     - 每条 entry 包含 `id / label / source / status / description(null) / details(null) / createdAt(ISO) / resolvedAt(ISO) / diff`；
     - `diff` 使用 `structuredClone` 避免外部修改内部日志；缺失 description/details 显式为 `null` 便于稳定序列化；
     - 时间戳转为 ISO 字符串；默认仍只导出当前会话内存日志，不改变工程 schema。

2. **导出 IPC 与命令/UI 入口**
   - `electron/main/index.ts`：新增 `dialog:saveJson` IPC —— 保存对话框默认补 `.json` 后缀，过滤器 JSON / All Files，返回路径或取消 `null`。
   - `src/api/mondoApi.ts` 与 `electron/preload/index.ts`：`MondoApi.saveJsonDialog(defaultName)` 桥接。
   - 新增 `src/state/transactionExport.ts`：
     - `exportTransactionHistoryToFile()`：调用 `saveJsonDialog('mondo-transaction-history.json')`；取消直接返回 `null`；
     - 成功：`writeFile(target, JSON.stringify(transactionService.exportLog(), null, 2))`，`notifySuccess('已导出操作记录', target)`，返回目标路径；
     - 异常：`notifyError('导出操作记录失败', 错误信息)` 并返回 `null`。
   - 新命令 `edit:exportTransactionHistory`（`CMD.EDIT_EXPORT_TRANSACTION_HISTORY`，标签 `Export Transaction History...`→`导出操作记录…`，带描述/关键词/帮助锚点 `help/transaction-history`）。
   - `TransactionHistoryDialog` 头部新增“导出 JSON…”按钮（`data-tx-export`，无记录时禁用），点击经命令总线派发导出命令；样式新增 `.tx-history-head-actions`。
   - 能力清单重新生成：**156 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**；快捷键冲突仍仅既有 `Delete` 并已消歧。

3. **测试与真实 Electron E2E**
   - 新增 `src/state/__tests__/transactionExport.test.ts`（2 项）：
     - `exportLog` 输出 schema/version/固定 exportedAt、条目来源/状态/描述/参数、ISO 时间、diff 字段与 JSON 往返一致，且 diff 深拷贝；
     - `exportTransactionHistoryToFile`：取消不写文件；成功调用 `saveJsonDialog('mondo-transaction-history.json')` + `writeFile` 写入可解析 JSON 并产生成功通知；写文件抛错返回 `null` 并产生错误通知。
   - `TransactionHistoryDialog.test.tsx` SSR 补充断言导出按钮存在（`data-tx-export`、文案“导出 JSON…”）。
   - 真实 Electron smoke（工程设置事务用例）：
     - 打开操作记录后拦截保存对话框路径到临时 `transaction-history.json`，点击 `[data-tx-export]`，等待真实文件写出并 `JSON.parse`；
     - 断言 `schema='mondo.transaction-history'`、`version=1`、`exportedAt` 为 ISO、存在 `label='projectSettings'` 条目且 `source='manual'`、`status='accepted'`、描述含“修改工程设置”、`diff.changedFields=['name','tempo']`；
     - 导出后 Esc 关闭操作记录弹窗；空工程导出 warning toast 用例继续通过（关闭 warning 后只断言 warning 消失，保留本次导出的成功 toast 属正常行为）。

## 验证结果（2026-12-21）

- `pnpm typecheck`：通过。
- `pnpm test`：**84 个测试文件 / 375 项通过**（新增 transactionExport 2 项）。
- `pnpm test:coverage`：通过；Statements **44.62%**（19218/43070）、Branches **76.32%**（4526/5930）、Functions **56.97%**（943/1655）、Lines **44.62%**（19218/43070），满足 40/70/50/40 阈值。
- `pnpm test:e2e`（生产构建）：**11 项真实 Electron 测试全部通过**（7 项 smoke + 4 项 golden WAV）。
- `pnpm build`：通过（仅既有 Bounce 动态导入警告）。
- `pnpm audit:capabilities`：通过；**156 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量**；唯一快捷键重复 `Delete` 已由 `shortcutPriority` 消歧。

## 未完成 / 下一阶段建议

- R0.6：自动持久化/恢复策略（当前为会话内日志 + 手动 JSON 导出）；AI 工具独立 Preview 卡/拒绝 UI；处理/批量效果命令显式事务化。
- R0.4：golden 继续覆盖采样器/SF2、实时回放与离线一致性、更多效果器（EQ/压缩/增益/混响发送）。
- R0.5：帮助锚点真实渲染（R8）；剩余自定义控件禁用原因 tooltip。
- R0.7：人工视觉走查与空 catch/静默失败代码审计。
