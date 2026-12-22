# R0-BU 工作项清单

- [x] **BU-1** 设计文档（requirements/design/tasks）。
- [x] **BU-2** 内置宏扩展（8 templates 含 normalizeMinus1/3、gainMinus6、rmsMinus18）+ processChain 测试。
- [x] **BU-3** 作用域解析纯函数 `resolveProcessTargetClipIds` + `processScope.test.ts` 2 项。
- [x] **BU-4** Store `applyClipsProcessChain` 多片段顺序异步/进度/取消/单事务更新 + `applyClipProcessChain` 委托。
- [x] **BU-5** `AudioProcessDialog` 作用域 select/目标摘要/多片段进度 + 收藏宏 chips + 应用多片段。
- [x] **BU-6** E2E-26 真实拆分/全选/多片段作用域/收藏宏/单步撤销/取消不写工程（E2E 26 项）。
- [x] **BU-7** 验证 `pnpm verify`（110 文件/486 项；E2E 26 项）、`pnpm test:coverage`（47.13/77.49/62.34/47.13）、`pnpm audit:capabilities`（172/14/29/201）。
- [x] **BU-8** 文档/执行记录同步。
- [ ] **BU-9** 提交（如用户要求）。

## 状态记录

- 2026-12-22：BU-1 ~ BU-8 全部完成并验证；改动未提交。
