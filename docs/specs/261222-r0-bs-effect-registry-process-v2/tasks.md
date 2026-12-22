# R0-BS / R5.1b 工作项清单

> 按顺序推进；每完成一项运行相关单测/typecheck，全部完成后运行 `pnpm verify`、覆盖率、审计并同步文档。

- [x] **BS-1 设计文档与验收条目**：建立本目录 requirements/design/tasks，登记 feature-matrix/acceptance 的 R0-BS 工作项。
- [x] **BS-2 Registry 扩展**：新增 5 个 Process 定义（`process:dcOffset`/`process:fade`/`process:reverse`/`process:channelConvert`/`process:rmsNormalize`）与纯函数、noop 规则、格式化；更新 `effectRegistry.test.ts`（6→8 项）。
- [x] **BS-3 Process 链内核**：新增 `src/audio/processChain.ts`（规范化/链执行/时长估算/内置模板/校验）+ `processChain.test.ts` 4 项。
- [x] **BS-4 模板 Store**：新增 `src/state/processTemplateStore.ts`（localStorage `mondo.processTemplates.v1` 版本化/清洗/上限/损坏容错）+ `processTemplateStore.test.ts` 4 项。
- [x] **BS-5 Store 链入口**：`projectStore.applyClipProcessChain`（单事务更新片段、支持声道数变化、可撤销；`applyClipProcess` 委托单步链）+ 类型校验。
- [x] **BS-6 AudioProcessDialog 多步链/模板**：多步 UI（增删/上下移）、模板加载/保存/删除（ConfirmDialog）、链预览/应用/预计时长、保持 E2E-24 选择器兼容；新增 E2E-25。
- [x] **BS-7 EffectRack 消费 Registry 元数据**：所有效果面板滑块 label/min/max/step/display 改由 `ParamSlider` + registry helpers 提供；Filter 模式选项读取 registry；移除本地重复格式化实现；E2E-16 全量验证通过。
- [x] **BS-8 BatchProcessDialog 模板**：支持内置/用户 Process 模板队列处理（默认 custom 兼容 E2E-23；模板模式支持声道数变化）；E2E-25 覆盖模板批量输出。
- [x] **BS-9 验证与文档**：`pnpm verify` 全绿（109 文件/482 项；E2E 25 项）、`pnpm test:coverage`（47.18/77.37/62.25/47.18）、`pnpm audit:capabilities`（172/14/29/201）、执行记录与 feature-matrix/defects/epics/acceptance-checklist/E2E README 同步。
- [ ] **BS-10 提交（如用户要求）**：整理 commit message。

## 状态记录

- 2026-12-22：BS-1 ~ BS-9 全部完成并验证；待用户决定是否提交。
