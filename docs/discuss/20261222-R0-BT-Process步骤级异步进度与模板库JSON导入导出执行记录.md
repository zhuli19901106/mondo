# R0-BT Process 步骤级异步进度/取消与模板库 JSON 导入导出执行记录（2026-12-22）

> 承接 R0-BS 边界（Process 原为同步执行；模板仅在 localStorage）。本轮补齐：步骤级异步执行/进度/取消（不写工程）；Process 模板库 JSON 导出/合并导入/替换导入（`mondo.process-templates` v1，预览计数 + ConfirmDialog）；E2E-25 扩展真实导出/导入往返。无新增命令（复用 `clip:processAudio`）。

## 本阶段改动

1. **步骤级异步链（`src/audio/processChain.ts`）**
   - 类型 `ProcessChainProgress {completed,total,processId}`、`ApplyProcessChainAsyncOptions {onProgress?,shouldCancel?,yieldBetween?}`、`ApplyProcessChainAsyncResult`（ok 输出或 cancelled）。
   - `applyProcessChainAsync(channels, steps, options)`：先规范化全部步骤（未知/非 Process 抛出可读错误）；空链立即返回克隆；初始进度 `0/total`；每步前 `await yieldBetween()`（默认 `setTimeout(0)` 让出事件循环）→ `shouldCancel()` 为真即返回 `{ok:false,cancelled:true,channels:null}` → `effectRegistry.applyProcess` → 上报 `i+1/total`。输入不修改；取消时不产生输出。
   - `processChain.test.ts` 4→5 项：新增异步进度顺序/变换结果、第一步后取消、空链、未知 id 拒绝。

2. **Store 集成（`src/state/projectStore.ts`）**
   - `applyClipProcessChain(clipId, steps, options?)` 增加可选 `onProgress`/`shouldCancel`；改用 `applyProcessChainAsync`；取消返回 `{ok:false,cancelled:true,error:'已取消处理，未修改工程'}`，不创建 buffer、不写 `updateProject`、不产生撤销记录；成功后逻辑保持不变（按输出声道数创建缓冲、单次事务更新片段）。
   - 单步 `applyClipProcess` 仍委托单步链。

3. **模板库 JSON（`src/state/processTemplateStore.ts`）**
   - 新增 `PROCESS_TEMPLATE_LIBRARY_KIND='mondo.process-templates'`、`INVALID_PROCESS_TEMPLATE_LIBRARY_ERROR`、`ProcessTemplateImportResult`。
   - `serializeProcessTemplateLibrary(userTemplates)`：`{version:1,kind:'mondo.process-templates',templates:[{id,name,steps}]}`（仅用户模板）。
   - `parseProcessTemplateLibrary(raw)`：损坏 JSON/非对象/version/kind 不符返回 null；templates 复用统一清洗（`u_` id、名称 trim/截断 32、1..16 步骤、processId 已注册且参数规范化、去重/上限 32）。
   - `previewProcessTemplateLibrary(raw)`：`{ok:true,templateCount,stepCount}` 或 `{ok:false,error}`。
   - Store 新方法 `exportLibraryJson()`、`importLibrary(raw, mode='merge'|'replace')`：merge 按 id/同名更新并保留现有 id、新增至上限、超出 skipped；replace 替换全部用户模板；变更持久化 localStorage。
   - `processTemplateStore.test.ts` 4→5 项：导出格式/预览/解析容错/无效输入/merge 同 id 更新/replace 清空替换。

4. **对话框（`src/components/AudioProcessDialog.tsx`）**
   - 状态：`progress {completed,total,processId}|null`、`cancelRequested`、`status`、`cancelRunRef`。
   - 应用：`setBusy(true)` + 重置取消即 `setProgress(0/total)` → `applyClipProcessChain(..., {onProgress:setProgress, shouldCancel:()=>cancelRunRef.current})`；cancelled 时清进度、`[data-process-status]` 显示“已取消处理，未修改工程”并保留草稿；成功关闭并通知；失败 `[data-process-error]`。
   - UI：运行中显示 `[data-process-progress]`（`data-process-progress-value="x/y"`、`<progress>`、当前算法名）与 `[data-process-cancel-running]`（点击置取消标志并变“正在取消…”，步骤间取消）；原 `[data-process-cancel]` 在 busy 时仍禁用；提示文字说明步骤间取消。
   - 模板库按钮：`[data-process-template-export]`（`window.mondo.saveJsonDialog('mondo-process-templates.json')` + `writeFile` + 通知/可读错误）、`[data-process-template-import-merge]`、`[data-process-template-import-replace]`（`window.mondo.openJsonDialog()` → `previewProcessTemplateLibrary` → `requestConfirm` 展示文件名/模板数/步骤数/当前用户模板数与合并/替换说明 → `importLibrary` → 通知；成功后回 custom 并清预览）。
   - CSS：`.process-progress` 进度条宽度/高度。

5. **E2E-25 扩展（`tests/e2e/golden.e2e.mjs`）**
   - 保存模板后：真实保存对话框导出 `mondo-process-templates.json`，`jsonReady` 后断言 version 1/kind `mondo.process-templates`/1 模板/`我的两步链`/步骤参数与 localStorage 一致。
   - 删除模板后：真实打开导出文件合并导入 → ConfirmDialog 预览“合并导入处理模板库”“含 1 个模板、2 个步骤”“保留现有 0 个用户模板”→ 确认后 localStorage 恢复 1 模板、模板下拉列出恢复 id。
   - 其余既有流程保持（boostSafe 链、撤销、重载、删除、Esc、批量模板）；E2E 总数仍 25 项（9 smoke + 15 golden + 1 perf）。

## 验证结果（2026-12-22）

- `pnpm verify`：通过（`EXIT=0`）
  - `pnpm typecheck`：通过
  - `pnpm test`：**109 个测试文件 / 484 项通过**（`processChain.test.ts` 5 项、`processTemplateStore.test.ts` 5 项）
  - `pnpm test:coverage`：通过阈值 40/70/50/40；Statements **47.18%**（24516/51959）、Branches **77.42%**（5972/7713）、Functions **62.35%**（1234/1979）、Lines **47.18%**（24516/51959）
  - `pnpm build`：通过（仅既有 Bounce 动态导入警告）
  - `pnpm test:e2e`：真实生产 Electron **25 项全部通过**（9 smoke + 15 golden WAV + 1 性能基线）
- `pnpm audit:capabilities`：**172 命令 / 14 分类 / 29 AI 工具 / 0 未注册常量 / 运行期统一能力 201（172+29）**（无新命令）

## 仍未完成 / 边界

- 取消点为步骤边界，单步长时算法（如长片段 timeStretch）执行中不能中断（样本级分块取消待后续）。
- 模板库导入导出仅用户模板（内置模板不导出）；模板重命名/排序/拖拽、导入进度未做。
- Process 作用域仍为片段 clip + 批量 file；track/bus/master/session 未开放；schema 仍 v10，模板库仅应用级 localStorage。
- 真实听感/硬件验收（BUG-001/002/008）与 BUG-020 性能专项不在本轮范围。
