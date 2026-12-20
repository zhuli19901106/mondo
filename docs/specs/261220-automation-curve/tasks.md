# 实施计划：演奏台 B4-2b 自动化曲线编辑与平滑/量化首切片（automation-curve）

> 状态：**已完成（2026-12-20）**
> 约定：`[ ]` 待做；`[~]` 进行中；`[x]` 完成。每切片需 `pnpm typecheck`、`pnpm test`、`pnpm build`；涉及 UI 需 Electron 实测并回写执行记录。

## 阶段 B4-2b - 自动化曲线编辑与平滑/量化首切片（已完成 2026-12-20）

- [x] 纯函数 `src/audio/automation.ts`：`AutomationGrid`/`AUTOMATION_GRID_OPTIONS`/`automationGridSeconds`（off null、1/4·1/8·1/16、tempo clamp 20..300/非法 120）；`addAutomationPoint/updateAutomationPoint/deleteAutomationPoint`（保 lane 顺序/可空 lane、同时间保留最后、非法忽略、不改输入）；`quantizeAutomationLanes`（网格 round/同格合并最后/无效 grid 返回规范化副本/输入不变）；`smoothAutomationLanes`（内部点邻点均值、首末不变、strength 0..1 clamp/非法 0.5、passes 1..8、<3 点不变、输入不变）。
- [x] `AutomationDialog.tsx` SVG 曲线：每 lane `data-auto-curve[data-param][data-curve-start][data-curve-end]` + 背景 rect + 5×5 网格 + `data-auto-curve-line`（区间外保持延伸）+ `data-auto-curve-point[data-index][data-time][data-value]`；点击曲线背景添加点；圆点 pointer capture 拖动改时间/值并限制相邻点 ±0.02s；`data-auto-add-point`「＋点」中点添加；点行 CC 输入/删除接纯函数 helpers；`data-auto-edit-notice` 操作反馈。
- [x] 工具栏 `data-auto-tools`：量化网格 `data-auto-quantize-grid` + 按钮 `data-auto-quantize`（off/空禁用）；平滑强度 `data-auto-smooth-strength`（25/50/75%，默认 50%）+ 按钮 `data-auto-smooth`（总点数<3 禁用）；保留既有整 lane 忽略/恢复、试听、接受、空状态/错误；仅改内存草稿，不写工程；CSS `.automation-tools/.automation-edit-notice/.automation-add-point-btn/.automation-curve*`。
- [x] 自动测试：`src/audio/__tests__/automation.test.ts` 4→8 项（网格秒数 clamp/回退；点增删改/去重/空 lane/非法；量化合并/无效网格/输入不变；平滑端点/邻点均值/多遍/强度/2 点不变/输入不变）；`AutomationDialog.test.tsx` 2 项 SSR 更新（工具栏按钮/提示、2 曲线 3 圆点 2 折线、＋点、空状态禁用）；全量 `pnpm test` **64 文件 / 302 项通过**、`pnpm typecheck`、`pnpm build` 通过（仅既有 Bounce 动态导入警告）。
- [x] Electron 实测：全新工程导入 8 音符 MusicXML → 演奏页选已有 MIDI 轨目标 → 录制 7 点（音量 4 点 + 声像 3 点）→ 对话框 2 曲线各 4/3 点且行/圆点同步、初始量化禁用/平滑可用/提示 → 点击音量曲线添加第 5 点（约 42% 时间、值约 0.82，CC104）→ 拖动第 2 圆点向下降值（值约 0.36/CC46）→ 平滑 75%（内部值变化、首末不变、点数不变）→ 量化 1/8（BPM120→0.25s，全部时间落 0.25 倍数、行/圆点仍同步）→ 声像＋点与删除点（提示正确、圆点数量同步）→ 接受写入 5 点、对话框关闭、无错误/已写入通知匹配；无 console error/warning，基准工程未触碰；结果 `tmp/walkthrough/b4-automation-curve-result.json`（`ok:true`），截图 `watch-195..197`。
- [x] 文档回写：[B4-2b 自动化曲线编辑与平滑量化执行记录](../../discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md) + 本 spec + B4/performance-deck 主 spec/总体设计/路线现状/README/specs 索引；无新增 schema/依赖/持久化字段。

## 后续建议起点

1. 自动化后续增强：CC1/弯音/触后目标参数与音频轨自动化编辑器（需另行设计/若持久化显式 schema 迁移）；
2. 真实 USB MIDI/MPE/Clock 硬件人工验收与 A5-1 真实人声样本后补；
3. 音源质量后续（按 B4-4 评估前置条件另立 spec）。
