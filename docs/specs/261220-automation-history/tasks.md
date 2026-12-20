# 实施计划：演奏台 B4-2d 自动化草稿撤销/重做与清除轨自动化首切片（automation-history）

> 状态：**已完成（2026-12-20）**
> 约定：`[ ]` 待做；`[~]` 进行中；`[x]` 完成。每切片需 `pnpm typecheck`、`pnpm test`、`pnpm build`；涉及 UI 需 Electron 实测并回写执行记录。

## 阶段 B4-2d - 草稿撤销/重做与清除轨自动化首切片（已完成 2026-12-20）

- [x] Store `clearTrackAutomation({trackId}) => {ok,removedPoints}`：缺失/无自动化/0 点失败不提交；成功单次 `updateProject('clearTrackAutomation')` 解构移除 automation、可撤销/重做、静态 gain/pan 不变；schema 保持 v9。
- [x] `AutomationDialog` 草稿历史：`lanesRef`/`historyRef`（past 最多 30 步、future）、`applyLanes` JSON 变化检测；点击加点/＋点/CC 编辑/删除/量化/平滑入历史；拖动圆点 pointerDown 保存起始、pointerMove 实时更新不写历史、pointerUp/Cancel 合并为一条历史；无变化不写历史。
- [x] 工具栏 `data-auto-undo`「↶ 撤销草稿」/`data-auto-redo`「↷ 重做」空栈禁用；提示“已撤销草稿点编辑（不是工程撤销）”/“已重做草稿点编辑”；历史仅作用草稿 lanes，不影响忽略状态与工程撤销。
- [x] 清除轨自动化 UI：`onClear?` prop；轨道模式且有已有自动化时显示 `data-auto-clear-track`“清除轨自动化（原有 N 点，可撤销）”；`TrackAutomationHost` 调 store 成功关闭/失败保留报错；清除后 AUTO 高亮移除、重开显示 0/原有 0 且无清除按钮。
- [x] 自动测试：`automationState.test.ts` 3→4 项（clear 空缺/缺失不提交、成功清 3 点/单次 commit/静态值不变/undo·redo）；`AutomationDialog.test.tsx` 3→4 项（clear 轨道 SSR + undo/redo 初始禁用）；全量 `pnpm test` **64 文件 / 306 项通过**、`pnpm typecheck`、`pnpm build` 通过（仅既有 Bounce 动态导入警告）。
- [x] Electron 实测：全新工程导入 WAV（音频轨 `a5-follow`）→ AUTO 编辑器初始 0 点/撤销·重做禁用/无清除 → 添加 2 个音量点（撤销可用/重做禁用）→ 撤销草稿（2→1、提示已撤销、重做可用）→ 重做（恢复 2、提示已重做）→ 添加声像点（接受 3 点）→ 接受（AUTO active）→ 重开（有效点 3/原有 3、清除按钮“原有 3 点”）→ 清除（关闭、AUTO 高亮移除）→ 重开（有效点 0/原有 0、无清除按钮、空曲线）→ 放弃 → 编排工具栏撤销清除 → 重开恢复有效点 3/原有 3；无 console error/warning、无对话框、基准工程未触碰；结果 `tmp/walkthrough/b4-automation-history-result.json`（`ok:true`），截图 `watch-201..202`。
- [x] 文档回写：[B4-2d 自动化撤销重做与清除执行记录](../../discuss/20261220-演奏台B4-2d-自动化撤销重做与清除执行记录.md) + 本 spec + B4/performance-deck 主 spec/总体设计/路线现状/README/specs 索引；不改 schema v9/引擎/离线调度/依赖。

## 后续建议起点

1. 自动化后续：曲线水平缩放/平移、CC1/弯音/触后目标参数扩展；
2. 真实 USB MIDI/MPE/Clock 硬件人工验收与 A5-1 真实人声样本后补；
3. 音源质量后续（按 B4-4 评估前置条件另立 spec）。
