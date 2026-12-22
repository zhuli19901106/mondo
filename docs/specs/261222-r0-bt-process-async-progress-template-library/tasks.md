# R0-BT 工作项清单

- [x] **BT-1** 设计文档（requirements/design/tasks）。
- [x] **BT-2** `applyProcessChainAsync` 步骤级进度/取消 + 单元测试（`processChain.test.ts` 4→5 项）。
- [x] **BT-3** `applyClipProcessChain` 接入异步选项与 cancelled 结果（不写工程）。
- [x] **BT-4** 模板库 JSON 序列化/解析/预览/merge+replace 导入 Store（`processTemplateStore.test.ts` 4→5 项）。
- [x] **BT-5** `AudioProcessDialog` 进度条/取消处理按钮/取消状态 + 模板库导出/合并导入/替换导入与 ConfirmDialog 预览。
- [x] **BT-6** E2E-25 扩展真实导出 JSON / 删除后合并导入恢复（E2E 仍 25 项）。
- [x] **BT-7** 验证：`pnpm verify` 全绿（109 文件/484 项；E2E 25 项）、覆盖率 47.18/77.42/62.35/47.18、审计 172/14/29/201。
- [x] **BT-8** 文档同步与执行记录。
- [ ] **BT-9** 提交（如用户要求）。

## 状态记录

- 2026-12-22：BT-1 ~ BT-8 全部完成并验证；改动未提交。
