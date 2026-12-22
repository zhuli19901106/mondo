# R0-BT 设计

## 1. 异步步骤执行（`src/audio/processChain.ts`）

```ts
export interface ProcessChainProgress { completed: number; total: number; processId: string | null }
export interface ApplyProcessChainAsyncOptions {
  onProgress?: (progress: ProcessChainProgress) => void
  shouldCancel?: () => boolean
  yieldBetween?: () => Promise<void> // 测试注入；默认 setTimeout(0)
}
export type ApplyProcessChainAsyncResult =
  | { ok: true; channels: Float32Array[] }
  | { ok: false; cancelled: true; channels: null }

export async function applyProcessChainAsync(channels, steps, options): Promise<...>
```

- 先 `normalizeProcessSteps`（未知/非 Process 抛错），空链立即返回克隆。
- 初始 `onProgress({completed:0,total,processId:firstId})`；
- 每步循环：`await yieldBetween()` → `shouldCancel()` 为真立即返回 `{ok:false,cancelled:true,channels:null}`（不继续后续步骤）→ `effectRegistry.applyProcess` → `onProgress({completed:i+1,total,processId})`。
- 输入不修改；每次只保留当前输出；取消/异常无副作用（由 Store 控制提交）。

## 2. Store 集成（`projectStore.applyClipProcessChain`）

新增可选第三参数 `{onProgress?, shouldCancel?}`；编辑/切片/校验/noop 逻辑不变；调用 `applyProcessChainAsync`：
- 返回 cancelled → `{ok:false, cancelled:true, error:'已取消处理，未修改工程'}`，不创建 buffer/不 `updateProject`。
- 成功 → 按处理结果声道数创建 AudioBuffer/engine buffer、单次 `updateProject('applyClipProcessChain')`；单步 `applyClipProcess` 委托单步链不变。

## 3. 模板库 JSON（`src/state/processTemplateStore.ts`）

- `PROCESS_TEMPLATE_LIBRARY_KIND = 'mondo.process-templates'`，version 1。
- `serializeProcessTemplateLibrary(userTemplates)`：输出 `{version:1,kind,templates:[{id,name,steps}]}`（2 空格缩进）。
- `parseProcessTemplateLibrary(raw)`：JSON 解析失败/非对象/version/kind 不符返回 null；templates 复用 `sanitizeTemplateList`（用户 id `u_`、名称 trim/32、1..16 步骤、processId 必须为已注册 Process、参数有限数并规范化、去重/上限 32）。
- `previewProcessTemplateLibrary(raw)`：`{ok:true, templateCount, stepCount}` 或 `{ok:false, error: INVALID_PROCESS_TEMPLATE_LIBRARY_ERROR}`。
- Store 新方法：`exportLibraryJson()`；`importLibrary(raw, mode='merge'|'replace')` 返回 `{ok, error?, added, updated, skipped}`：
  - merge：按 id 优先、否则同名匹配更新（保留现有 id）；新模板追加直至上限 32；超出计入 skipped。
  - replace：`parsed.slice(-32)` 替换全部用户模板；`added` 为保留数量、`skipped` 为超出数量。
  - 变更后写入 localStorage `mondo.processTemplates.v1`（version 1）。

## 4. 对话框（`AudioProcessDialog.tsx`）

- 新状态：`progress {completed,total,processId}|null`、`cancelRequested`、`status`、`cancelRunRef`。
- 应用：`setBusy(true)` + 重置取消/进度 → `applyClipProcessChain(..., {onProgress: setProgress, shouldCancel: () => cancelRunRef.current})`；cancelled → `setStatus('已取消处理，未修改工程')` 保留草稿；失败 `data-process-error`；成功关闭并通知。
- UI：
  - `[data-process-progress]`（`data-process-progress-value="x/y"`、`<progress>`、当前算法名）。
  - 运行中显示 `[data-process-cancel-running]`（点击置取消标志，文案变“正在取消…”）；原 `[data-process-cancel]` 仍 busy 禁用防误关。
  - `[data-process-status]` 显示取消状态。
- 模板库按钮：`[data-process-template-export]`（`window.mondo.saveJsonDialog('mondo-process-templates.json')` + `writeFile` + 通知/错误）、`[data-process-template-import-merge]`、`[data-process-template-import-replace]`（`window.mondo.openJsonDialog()` → `previewProcessTemplateLibrary` → `requestConfirm` 展示文件名/模板数/步骤数/现有用户模板数与替换提示 → `importLibrary` → 通知；成功后清空预览并回 custom）。
- 所有异步操作保持 Esc/busy 约束与静默错误禁止（错误均有 `data-process-error` 或通知）。

## 5. 测试

- `processChain.test.ts`：新增异步测试（进度序列、链结果、第二步前取消返回 cancelled、空链、未知 id 拒绝）→ 5 项。
- `processTemplateStore.test.ts`：新增导出/预览/解析/无效输入/merge 更新/替换测试 → 5 项。
- E2E-25 扩展：保存模板后真实导出 JSON（`jsonReady` 解析断言 version/kind/templates）、删除模板后真实打开导出文件 merge 导入（ConfirmDialog 预览 `含 1 个模板、2 个步骤`/`保留现有 0 个用户模板`）并断言 localStorage/UI 选项恢复；E2E 总数保持 25。
