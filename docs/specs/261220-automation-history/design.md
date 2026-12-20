# 设计文档：演奏台 B4-2d 自动化草稿撤销/重做与清除轨自动化首切片（automation-history）

> 日期：2026-12-20
> 状态：**已完成（2026-12-20）**
> 需求：[requirements.md](requirements.md)
> 执行记录：[B4-2d 自动化撤销重做与清除执行记录](../../discuss/20261220-演奏台B4-2d-自动化撤销重做与清除执行记录.md)

## 1. 架构与边界

- 草稿历史完全在 `AutomationDialog` 内部（`historyRef` + `lanesRef`），不进入工程 store 撤销栈；工程接受/清除仍由既有 `updateProject` 提交（50 步工程撤销）。
- 清除自动化新增独立 store action `clearTrackAutomation`，避免为“清除”伪造空 lanes 接受逻辑。

```text
AutomationDialog 草稿
  applyLanes(updater) → 比较 JSON 变化 → historyRef.past.push(cloneLanes(prev))（cap 30）→ clear future → setLanes
  拖动圆点：pointerDown 保存 start → pointerMove 直写 lanes/lanesRef → pointerUp 比较变化后入历史一次
  undo/redo 按钮 → 从 past/future 取 lanes 副本 → setLanes/更新 lanesRef

轨道模式清除
  data-auto-clear-track → onClear() → TrackAutomationHost
    → store.clearTrackAutomation({trackId})
        · 缺失/无 automation/0 点 → {ok:false,removedPoints:0} 不提交
        · 成功 → updateProject('clearTrackAutomation') 解构去除 automation 字段
    → 成功关闭 / 失败保留对话框并显示错误
```

## 2. Store `clearTrackAutomation`（`src/state/projectStore.ts`）

```ts
clearTrackAutomation: (input: { trackId: string }) => { ok: boolean; removedPoints: number }
```

- 查找任意轨道；不存在返回 `{ok:false,removedPoints:0}`；
- `normalizeTrackAutomation(target.automation)` 计算 `removedPoints`；为 0 返回失败不提交；
- `updateProject('clearTrackAutomation', p => ({...p, tracks: p.tracks.map(track => { if (track.id !== target.id) return track; const { automation: _removed, ...rest } = track; return rest }) }))`；
- 单次 commit 可撤销/重做；静态 gain/pan 与 clips/媒体不变；schema 保持 v9（序列化自然省略缺失字段）。

## 3. 草稿撤销/重做（`AutomationDialog.tsx`）

- 状态/引用：
  - `lanesRef` 镜像当前 lanes（`applyLanes`、拖动 pointerMove、undo/redo 同步更新）；
  - `historyRef = { past: TrackAutomationLane[][], future: TrackAutomationLane[][] }`，past 最多 30 条（`slice(-29)` 追加）；
  - `setHistoryTick` 触发按钮 disabled 状态刷新；`canUndo = past.length>0`、`canRedo = future.length>0`；
  - `dragStartRef`：拖动开始时保存 `cloneLanes(lanesRef.current)`；`dragPointRef` 保持既有拖动索引；
- `applyLanes(updater)`：用 `JSON.stringify` 判断相等；无变化返回 false 不写历史；有变化把 `cloneLanes(previous)` 追加到 past（保留最近 30）、清空 future、更新 `lanesRef`/`setLanes`/tick，返回 true；
- 接入操作：`updatePointCc`、`deletePoint`、`addCurvePoint`（含 `addMidpoint`）、`handleQuantize`（有变化才写提示）、`handleSmooth`；
- 拖动：`handleCurvePointerDown` 设置 `dragStartRef`；`handleCurvePointerMove` 仍用 `setLanes(prev => updateAutomationPoint(...))` 并把结果同步到 `lanesRef`（不写历史）；`handleCurvePointerUp/Cancel` 若 `dragStartRef` 与 `lanesRef.current` JSON 不同则把起始 lanes 推入 past（cap 30）并清空 future；随后清 drag 引用并写“已拖动调整…”提示；若仅点击未移动不写历史；
- 撤销：`past.pop()` → 当前 lanes 副本推入 future → 恢复副本到 lanesRef/lanes/setLanes → notice“已撤销草稿点编辑（不是工程撤销）” → tick；
- 重做：`future.pop()` → 当前 lanes 副本推入 past → 恢复 → notice“已重做草稿点编辑” → tick；
- UI：工具栏新增按钮 `data-auto-undo` “↶ 撤销草稿”（title 说明最多 30 步、不是工程撤销）与 `data-auto-redo` “↷ 重做”；`disabled={!canUndo/!canRedo}`；历史只作用 lanes 点数据，忽略 lane 状态不参与。

## 4. 清除轨自动化 UI（`AutomationDialog.tsx`、`TrackAutomationHost.tsx`）

- Props 新增 `onClear?: () => boolean`；
- 在 `modal-actions` 中仅当 `mode==='track' && onClear && draft.pointCount > 0` 渲染 `data-auto-clear-track` 按钮文案“清除轨自动化（原有 {draft.pointCount} 点，可撤销）”，title 说明不受当前草稿编辑影响且单次提交可撤销；
- 点击先清 error，再调用 `onClear()`；返回 false 时设置错误“未能清除轨道已有自动化（可能已被清除或轨道不存在）。”；
- `TrackAutomationHost` 传入 `onClear`：调 `useProjectStore.getState().clearTrackAutomation({trackId: track.id})`，`result.ok` 时 `setEditingTrackId(null)`，返回 `result.ok`。

## 5. 测试与模块清单

- `src/state/__tests__/automationState.test.ts` 3→4 项：新增 clear 测试（空缺/缺失失败不提交；accept 3 点后 clear `{ok:true,removedPoints:3}`、automation 省略、单次 commit、静态 gain/pan 不变、undo 恢复 2 lane、redo 再次清空）；
- `AutomationDialog.test.tsx` 3→4 项：既有测试补充 `data-auto-undo`/`data-auto-redo` 文案与初始 disabled 断言；新增轨道模式已有自动化 SSR（`data-auto-clear-track` 文案、撤销/重做禁用、摘要有效点1/原有1）；
- 全量 `pnpm test` **64 文件 / 306 项通过**、`pnpm typecheck`、`pnpm build` 通过；
- Electron：`tmp/walkthrough/test-performance-b4-automation-history.mjs`、`b4-automation-history-result.json`（`ok:true`）、截图 `watch-201-b4-2d-history-edited.png` / `watch-202-b4-2d-history-after-clear.png`；基准工程未触碰；
- 新：`docs/specs/261220-automation-history/*`、`docs/discuss/20261220-演奏台B4-2d-自动化撤销重做与清除执行记录.md`
- 改：`src/state/projectStore.ts`、`src/state/__tests__/automationState.test.ts`、`src/components/performance/AutomationDialog.tsx`、`src/components/performance/TrackAutomationHost.tsx`、`src/components/performance/__tests__/AutomationDialog.test.tsx`、文档回写。

## 6. 已知限制与风险

- 草稿历史仅存在于当前对话框实例，关闭/放弃即清空；最多 30 步；不包含整 lane 忽略状态；
- 清除自动化按钮一次性提交移除整轨 automation（覆盖该轨已有全部 lane），可经工程撤销恢复；不接受 0 点接受来清空；
- 仍无曲线水平缩放/平移、CC1/弯音/触后参数扩展；不改 schema v9/引擎/离线调度/依赖。
