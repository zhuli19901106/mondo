# 需求文档：演奏台 B4-2b 自动化曲线编辑与平滑/量化首切片（automation-curve）

> 日期：2026-12-20
> 状态：**已完成（2026-12-20）**
> 所属：演奏台 B4-2 自动化后续增强第一切片（不新增 schema、不改播放/导出映射）
> 前序：[B4 spec](../261220-performance-deck-b4/requirements.md)、[B4-2 执行记录](../../discuss/20261220-演奏台B4-2-CC自动化执行记录.md)
> 执行记录：[B4-2b 自动化曲线编辑与平滑量化执行记录](../../discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md)

## 简介

B4-2 已让 CC7 音量 / CC10 声像自动化具备录制、点列表编辑、整 lane 忽略/恢复、试听与接受写入 schema v9。本切片面向“手动曲线编辑”体验：在自动化草稿对话框增加图形曲线、点击曲线添加点、拖动圆点调整时间/值、＋点按钮、按工程 BPM 的网格量化与邻点均值平滑；所有编辑仅作用于内存草稿，接受前不写工程。

## 用户故事

作为用户，我希望在确认自动化草稿前能直接看见音量/声像曲线，用鼠标点击添加点、拖动圆点调整形状，并能把草稿按 1/16、1/8、1/4 网格量化或平滑一次；这些操作只改变草稿，关闭/放弃不写工程，点击接受才以单次可撤销提交写入目标轨。

## 验收标准

1. 纯函数（`src/audio/automation.ts`）：
   - `AutomationGrid = 'off'|'1/16'|'1/8'|'1/4'` 与 `AUTOMATION_GRID_OPTIONS`（关闭/1/16/1/8/1/4）；
   - `automationGridSeconds(grid, tempo)`：off 返回 null；按工程 BPM 换算 1/4=beat、1/8=beat/2、1/16=beat/4；tempo clamp 20..300，非正/非法回退 120；
   - 草稿点编辑：`addAutomationPoint`（无 lane 创建、同时间保留新点、清洗/clamp/排序/去重，非法点不修改）、`updateAutomationPoint`（按 lane+index 更新 timeSec/value 并保持清洗/排序/去重；无效 index 不改）、`deleteAutomationPoint`（删除指定点，lane 保留可为空）；不修改输入对象；
   - `quantizeAutomationLanes(lanes, gridSec)`：所有点时间吸附到最近网格倍数（round 毫秒），同格合并保留最后值；无效/空 grid 返回原规范化副本；不修改输入；
   - `smoothAutomationLanes(lanes, strength, passes=1)`：对每 lane 内部点做一次或多次邻点均值混合（`v' = (1-s)*v + s*(prev+next)/2`，clamp 0..1），首末点时间/值保持不变；strength 0..1 clamp（非法默认 0.5），passes 1..8；少于 3 点 lane 不变；不修改输入；
2. 自动化对话框（`AutomationDialog.tsx`）：
   - 每个 lane 显示 SVG 曲线 `data-auto-curve[data-param][data-curve-start][data-curve-end]`，含背景 `rect`、5×5 网格线、折线 `data-auto-curve-line`（首末按自动化值保持语义延伸到曲线窗口两端）、点圆 `data-auto-curve-point[data-index][data-time][data-value]`；点行数据与圆点数据一致；
   - 点击曲线背景按鼠标位置添加点（时间=起点+横向比例×窗口跨度，值=1−纵向比例，clamp）；拖动圆点调整时间/值，拖动时时间限制在相邻点 ±0.02s 之间，松开提示已拖动；不触发添加点；
   - lane 头「＋点」`data-auto-add-point` 在曲线时间中点添加点；
   - 工具栏 `data-auto-tools`：量化网格下拉 `data-auto-quantize-grid`、量化按钮 `data-auto-quantize`（off 或无点禁用）、平滑强度下拉 `data-auto-smooth-strength`（25/50/75%，默认 50%）、平滑按钮 `data-auto-smooth`（总点数 <3 禁用）、编辑提示 `data-auto-edit-notice`（默认说明 + 操作反馈）；
   - 点列表 CC 输入/删除继续使用纯函数编辑 helpers；整 lane 忽略/恢复、试听（目标轨临时克隆）、接受有效 lanes、错误/空状态保持 B4-2 行为；所有新增操作只改内存草稿，不写工程；
3. 测试：
   - `automation.test.ts` 4→8 项（新增网格秒数、点增删改、量化合并/无效网格、平滑端点/多遍/强度/不修改输入）；
   - `AutomationDialog.test.tsx` SSR 断言曲线/圆点/折线/工具栏/按钮/禁用/提示；全量测试、typecheck、build 通过；
4. Electron 实测：全新工程导入 MusicXML → 演奏页选已有 MIDI 轨目标 → 录制 7 点（音量 4 + 声像 3）→ 打开对话框确认 2 条曲线各 4/3 点与数据同步 → 点击音量曲线添加第 5 点（值约 0.82）→ 拖动第 2 个圆点向下降值 → 平滑 75%（内部点值变化、首末不变）→ 量化 1/8（BPM120 → 0.25s，全部时间落网格、行与圆点同步）→ 声像＋点与删除点 → 接受写入 5 点且对话框关闭/无错误；无 console error/warning，基准工程未触碰；
5. 文档回写：新 spec 三件套 + 执行记录 + B4/performance-deck 主 spec/总体设计/路线现状/README/specs 索引；不新增 schema/依赖/持久化字段。

## 范围外

- 不新增音频轨自动化入口/UI（仍仅演奏台已有 MIDI 轨目标；后续另行评估）；
- 不实现曲线缩放/平移、撤销栈内曲线编辑、跨 lane 复制粘贴、自动化参数扩展（CC1/弯音/触后）；
- 不改变播放/离线 Bounce 映射与 schema v9；不改 Mixer 视图，不引入新依赖。
