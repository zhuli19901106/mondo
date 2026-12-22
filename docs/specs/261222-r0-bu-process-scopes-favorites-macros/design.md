# R0-BU 设计

## 1. 作用域解析

在 `AudioProcessDialog` 中用 store 选择器读取 `project.clips`、`selectedClipIds`、`currentClipId`（打开时已记录 `clipId` 作为锚点）。定义纯解析函数（可导出供测试）：

```ts
export type ProcessScopeMode = 'current' | 'selected' | 'track'
export function resolveProcessTargetClipIds(
  mode: ProcessScopeMode,
  anchorClipId: string | null,
  clips: readonly { id: string; kind: string; trackId: string; startTime: number }[],
  selectedClipIds: readonly string[],
): string[]
```

- `current`：`[anchorClipId]`（若存在且为 audio）。
- `selected`：`selectedClipIds` 中仍存在且为 audio 的片段（去重、保持选择顺序）；空则回退锚点。
- `track`：锚点片段所在 `trackId` 的所有 audio 片段按 `startTime` 升序；空则回退锚点。
- 非音频/不存在一律过滤。

对话框持有 `scope: ProcessScopeMode = 'current'`；打开重置 current；切换作用域清空预览/状态/错误。`data-process-scope` select；`[data-process-target-summary]` 显示 `目标 N 个音频片段`。多片段时预览只针对首个目标片段（提示文案说明），应用针对全部目标。

## 2. 多片段 Store（`projectStore.applyClipsProcessChain`）

接口：
```ts
applyClipsProcessChain(
  clipIds: readonly string[],
  steps: readonly ProcessStep[],
  options?: {
    onProgress?: (p: ProcessChainProgress & { clipIndex: number; clipTotal: number }) => void
    shouldCancel?: () => boolean
  },
): Promise<{ ok: boolean; changed?: boolean; cancelled?: boolean; error?: string; duration?: number; processedCount?: number }>
```

实现步骤：
1. 去重并过滤存在的 audio clip；空 → 错误；steps 空/规范化失败 → 错误；链 isProcessChainNoOp → `{ok:true, changed:false, duration:first.duration, processedCount:0}`。
2. 对每个目标片段（index i）：
   - 校验 buffer/offset/length 后切片；`applyProcessChainAsync(channels, normalized, { onProgress: p => onProgress?.({...p, clipIndex: i, clipTotal: total}), shouldCancel })`。
   - 取消 → `{ok:false, cancelled:true, error:'已取消处理，未修改工程'}`（丢弃已生成的临时缓冲，不 setBuffer、不写 project）。
   - 异常 → `{ok:false, error}`。
   - 按输出声道数创建 AudioBuffer；保存 `{clip, key: process_chain_<clipId>_<i>_<ts>, out}` 到结果数组（暂不 setBuffer）。
3. 所有片段完成后：逐个 `engine.setBuffer(key, out, name)`；一次 `updateProject('applyClipProcessChain', p => clips.map(...))` 更新全部目标片段 `filePath/buffer/offset/duration`；返回 duration 为首片段/最后片段（用 `out.duration`）与 `processedCount`。
4. `applyClipProcessChain` 委托 `applyClipsProcessChain([clipId], steps, options)` 保持旧签名/结果兼容；`applyClipProcess` 继续委托单步链。

## 3. 收藏宏（内置模板扩展 + 对话框 chips）

`processChain.ts` `BUILTIN_PROCESS_TEMPLATES` 增至 8：
- 既有：cleanup / fadeNormalize / boostSafe / monoNormalize
- 新增：
  - `builtin:normalizeMinus1` 名称“峰值标准化 -1 dBFS”，步骤 `peakNormalize(targetPeakDb:-1)`
  - `builtin:normalizeMinus3` 名称“峰值标准化 -3 dBFS”，步骤 `peakNormalize(targetPeakDb:-3)`
  - `builtin:gainMinus6` 名称“增益 -6 dB”，步骤 `gain(gainDb:-6)`
  - `builtin:rmsMinus18` 名称“RMS 标准化 -18 dB”，步骤 `rmsNormalize(targetRmsDb:-18)`

对话框在模板行下新增 `data-process-macros` chips 容器：遍历 `templates`（内置 + 用户），按钮 `data-process-macro={id}`，文案 `★/☆ 名称`（内置 ★，用户 ★? 用 ★ 收藏宏/用户宏或 `★` for all favorite macros; simpler label `${tpl.builtin ? '★' : '☆'} ${tpl.name}`），点击等同 `selectTemplate(id)` 加载链草稿；当前选中模板加 `active` class。用户通过保存模板即加入收藏宏 chips，无需新 schema。

## 4. 对话框进度与通知

- progress 状态扩展 `{completed,total,processId, clipIndex, clipTotal}`；`busy && progress` 显示 `片段 {clipIndex+1}/{clipTotal} · 步骤 {completed}/{total} · {算法名}`（单片段时省略片段前缀保持 E2E-24/25 兼容语义）。
- 应用调用 `applyClipsProcessChain(targetClipIds, chainSteps, {onProgress, shouldCancel})`；成功通知 `已应用离线处理：<链名>`，详情 `处理 N 个片段 → <duration>s（可 Ctrl+Z 撤销）`。
- 取消/错误状态与 R0-BT 相同，保留草稿。

## 5. 测试

- `processChain.test.ts`：校验内置模板数量 >=8、新宏 id/步骤正确。
- 新增纯函数测试（放 `src/audio/__tests__/processScope.test.ts` 或组件测试）验证 `resolveProcessTargetClipIds` 三种模式过滤/顺序/回退；`processChain` 测试继续覆盖异步。
- E2E-26（`golden.e2e.mjs`）：
  - 导入 440Hz/1s/0.25 源 WAV → 点击片段中心（playhead 0.5）→ 命令面板 `Split at Playhead`（断言 2 个音频片段）→ 命令面板 `selectAll`（edit:selectAll）；
  - 基线 Bounce（时长 3.0s/440Hz/峰值 ~0.177）。
  - 打开 `processAudio`：默认作用域 current、目标 1；切 `selected` 目标 2；点击收藏宏 `builtin:gainMinus6`（步骤链 1 步 gainDb -6）应用 → Bounce 峰值比基线 ≈0.501（仅处理首片段则峰值≈基线，可检测）→ Ctrl+Z 单步恢复基线峰值。
  - 再开对话框切 `track` 目标 2；切 `selected` 目标 2；Esc 关闭不写工程，Bounce 仍基线。
  - E2E 总数 26 = 9 smoke + 16 golden + 1 perf。
