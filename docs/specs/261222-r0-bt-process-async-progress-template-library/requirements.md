# R0-BT / R5.1c Process 步骤级异步进度/取消与模板库 JSON 导入导出需求

> 承接 R0-BS（Process 多步链/模板）边界：Process 原为同步执行无可取消进度；模板仅在应用级 localStorage，缺少 JSON 导出/导入备份与跨环境分享。本切片补齐这两个框架能力，不新增命令（复用 `clip:processAudio`）。

## 目标

1. **步骤级异步执行与取消**
   - 多步链在步骤边界让出事件循环并上报进度（当前步骤/已完成/总数）；每步开始前检查取消标志。
   - 取消发生在步骤之间时：不写工程、不更新片段媒体、不产生撤销记录；对话框显示取消结果并保留草稿。
   - 单步链/E2E-24/25 既有行为保持兼容（`applyClipProcessChain` 仍返回 `{ok, duration, changed}`，取消新增 `cancelled:true`）。
2. **模板库 JSON 导出/导入**
   - 用户模板库可导出为 `mondo.process-templates` v1 JSON（含 version/kind/templates，仅用户模板，不含内置）。
   - 导入支持合并（按 id/同名更新，上限 32，超出 skipped）与替换（清空当前用户模板后替换）；文件损坏/kind/version 不符返回可读错误；导入前计数预览（模板数/步骤数）并经 ConfirmDialog 确认。
   - 文件对话框复用既有主进程 `dialog:saveJson` / `dialog:openJson`；不写工程 schema（仍 v10）。
3. **验证**
   - 单测：`applyProcessChainAsync` 进度顺序/取消/空链/错误；模板库序列化/解析/预览/合并/替换/无效输入。
   - E2E-25 扩展：真实保存对话框导出模板 JSON → 删除用户模板 → 真实打开对话框合并导入（ConfirmDialog 预览计数）→ localStorage 与 UI 选项恢复。

## 非目标

- 不做样本级分块取消（长时单步算法执行期间无法中断）；取消点位于步骤之间。
- 不实现模板导入导出进度、模板重命名/排序/拖拽、内置模板编辑。
- 不新增 Process 作用域（仍片段 clip + 批量 file），不改 schema，不引入外部依赖。
