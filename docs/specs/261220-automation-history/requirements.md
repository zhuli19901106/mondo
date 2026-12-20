# 需求文档：演奏台 B4-2d 自动化草稿撤销/重做与清除轨自动化首切片（automation-history）

> 日期：2026-12-20
> 状态：**已完成（2026-12-20）**
> 所属：演奏台 B4-2 自动化后续增强第三切片（自动化草稿点编辑撤销/重做 30 步；轨道模式单次提交清除已有自动化；沿用 schema v9，不改播放/导出调度）
> 前序：[B4 spec](../261220-performance-deck-b4/requirements.md)、[B4-2c 执行记录](../../discuss/20261220-演奏台B4-2c-音频轨自动化编辑器执行记录.md)
> 执行记录：[B4-2d 自动化撤销重做与清除执行记录](../../discuss/20261220-演奏台B4-2d-自动化撤销重做与清除执行记录.md)

## 简介

B4-2b/B4-2c 已有自动化曲线编辑/平滑/量化与任意轨道手动编辑器，但草稿内操作不可撤销（放弃草稿即全部丢失），且轨道模式无法清除已有自动化（接受要求至少 1 个有效点）。本切片补齐：

1. `AutomationDialog` 草稿点编辑撤销/重做（最多 30 步，拖拽圆点合并为一次历史记录）；
2. Store `clearTrackAutomation` 单次 commit 清除已有自动化（可撤销/重做）；
3. 轨道模式（`mode="track"` 且有已有自动化）显示“清除轨自动化（原有 N 点，可撤销）”按钮，单次提交清除后关闭编辑器。

## 验收标准

1. Store `clearTrackAutomation`（`src/state/projectStore.ts`）：
   - 输入 `{trackId}`，返回 `{ok, removedPoints}`；
   - 轨不存在或无 automation/0 点返回 `{ok:false,removedPoints:0}` 且不提交；
   - 成功单次 `updateProject('clearTrackAutomation')` 移除该轨 `automation`（真正省略字段），`removedPoints` 为清除前的规范化点数；可撤销/重做；不改静态 `track.gain`/`track.pan`、不删轨/媒体；schema 保持 v9；
2. 对话框草稿历史（`AutomationDialog.tsx`）：
   - 点编辑操作（曲线点击添加、＋点、CC 输入、删除点、拖动圆点、量化、平滑）进入草稿历史；每次最多保留 30 步；执行新操作清空 redo 栈；
   - 拖动圆点在 pointerDown 记录起始 lanes，pointerMove 仅实时更新不写历史，pointerUp/Cancel 若与起始不同则合并为一条历史记录；无变化不写历史；
   - 工具栏新增 `data-auto-undo`（“↶ 撤销草稿”）与 `data-auto-redo`（“↷ 重做”），空栈禁用；撤销/重做更新 `editNotice` 为“已撤销草稿点编辑（不是工程撤销）”/“已重做草稿点编辑”；历史仅作用于当前草稿 lanes，不影响整 lane 忽略状态与工程撤销历史；
   - 无变化操作（如 quantize/smooth 结果相同）不写历史也不改提示；
3. 清除轨自动化 UI（轨道模式）：
   - `AutomationDialogProps` 新增可选 `onClear?: () => boolean`；仅 `mode==='track' && onClear && draft.pointCount > 0` 显示 `data-auto-clear-track` 按钮“清除轨自动化（原有 N 点，可撤销）”；
   - 点击调用 `onClear`：`TrackAutomationHost` 调 `clearTrackAutomation({trackId})`，成功关闭编辑器并返回 true；失败保留对话框并显示中文错误；该清除不受当前草稿编辑影响；
   - 清除后轨道头 AUTO 高亮移除；重开编辑器显示有效点 0/原有 0 与两条空曲线，不显示清除按钮；
4. 自动测试：
   - `automationState.test.ts` 3→4 项：新增 `clearTrackAutomation` 测试（空缺/缺失不提交；接受 3 点后清除返回 `{ok:true,removedPoints:3}`、automation 省略、单次 commit、静态 gain/pan 不变、undo 恢复 2 lane/redo 再次清除）；
   - `AutomationDialog.test.tsx` 3→4 项：新增轨道模式已有自动化 SSR（显示 `data-auto-clear-track` 文案、撤销/重做按钮禁用、摘要原有 1）；既有测试补充 undo/redo 按钮初始禁用断言；
   - 全量测试、typecheck、build 通过；
5. Electron 实测：全新工程导入 WAV（音频轨 `a5-follow`）→ 轨道头 AUTO 打开编辑器（初始 0 点、撤销/重做禁用、无清除按钮）→ 添加 2 个音量点（撤销可用/重做禁用）→ 点击撤销草稿（音量 2→1 点、提示已撤销、重做可用）→ 点击重做（恢复 2 点、提示已重做）→ 添加 1 个声像点（接受文案 3 点）→ 接受（AUTO active）→ 重开（摘要有效点 3/原有 3、显示“清除轨自动化（原有 3 点，可撤销）”）→ 点击清除（对话框关闭、AUTO 高亮移除）→ 重开（有效点 0/原有 0、无清除按钮、空曲线）→ 放弃关闭 → 编排工具栏撤销（恢复清除）→ 重开（有效点 3/原有 3）；无 console error/warning、无对话框、基准工程未触碰；
6. 文档回写：独立 spec 三件套 + 执行记录 + B4/performance-deck 主 spec/总体设计/路线现状/README/specs 索引；不改 schema v9/引擎/离线调度/依赖。

## 范围外

- 不做工程级 undo 合并/跨 dialog 会话历史持久化；
- 不做曲线水平缩放/平移；
- 不扩展 CC1/弯音/触后参数；
- 不修改 schema v9/播放与离线调度、不新增依赖/Mixer 视图。
