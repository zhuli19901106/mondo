# 设计文档：演奏台 B4-2b 自动化曲线编辑与平滑/量化首切片（automation-curve）

> 日期：2026-12-20
> 状态：**已完成（2026-12-20）**
> 需求：[requirements.md](requirements.md)
> 执行记录：[B4-2b 自动化曲线编辑与平滑量化执行记录](../../discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md)

## 1. 架构与边界

本切片只扩展自动化**内存草稿**的编辑能力，不改变 `PerformanceAutomationTake`/`acceptTrackAutomation`/schema v9/实时与离线调度：

```text
AutomationDialog（草稿 state: lanes）
  ├─ 纯函数（src/audio/automation.ts）
  │    addAutomationPoint / updateAutomationPoint / deleteAutomationPoint
  │    automationGridSeconds / quantizeAutomationLanes / smoothAutomationLanes
  ├─ SVG 曲线视图（每 lane：网格 + 折线 + 圆点）
  │    点击背景→按比例换算 time/value→addAutomationPoint
  │    拖动圆点→限制相邻时间间隔→updateAutomationPoint
  │    ＋点按钮→curveWindow 时间中点添加
  ├─ 工具栏：量化网格/量化按钮、平滑强度/平滑按钮、editNotice
  └─ 既有有效 lanes → 试听（临时克隆） / 接受（单次 commit 撤销）
```

## 2. 纯函数设计（`src/audio/automation.ts`）

```ts
export type AutomationGrid = 'off' | '1/16' | '1/8' | '1/4'
export const AUTOMATION_GRID_OPTIONS: Array<{ value: AutomationGrid; label: string }>
export function automationGridSeconds(grid: AutomationGrid, tempo: number): number | null
export function addAutomationPoint(lanes, parameter, point): TrackAutomationLane[]
export function updateAutomationPoint(lanes, parameter, index, patch): TrackAutomationLane[]
export function deleteAutomationPoint(lanes, parameter, index): TrackAutomationLane[]
export function quantizeAutomationLanes(lanes, gridSec): TrackAutomationLane[]
export function smoothAutomationLanes(lanes, strength, passes?): TrackAutomationLane[]
```

- `automationGridSeconds`：off→null；`bpm = finite&&>0 ? clamp(tempo,20,300) : 120`；`beat=60/bpm`；1/4=beat、1/8=beat/2、1/16=beat/4；
- `normalizeAutomationPointList`：过滤非法、clamp time≥0/value 0..1、time round 到毫秒、按时间排序、同时间保留最后值；
- `cloneEditableLanes`：保留输入 lane 顺序（含空 lane），合并同参数 lane 的点列表，便于删除最后一点后 lane 卡片仍在；
- `addAutomationPoint`：无 lane 则追加新 lane；把新点追加进点列表后 normalize（同时间另一旧点保留新点）；非法点返回原编辑副本不新增；
- `updateAutomationPoint`：找到 lane/index；patch 中有效 timeSec/value 覆盖，否则保留当前值；normalize 后返回；无效 index 不改；
- `deleteAutomationPoint`：过滤指定 index，lane 保留空点数组；
- `quantizeAutomationLanes`：gridSec 非有限或 ≤0 返回 `normalizeTrackAutomation`；否则对每 lane 点 `timeSec = round3(max(0, round(t/gridSec)*gridSec))` 后 normalize 去重同格（保留最后）、丢弃空 lane，最终 `normalizeTrackAutomation` 固定 volume→pan；
- `smoothAutomationLanes`：`amount=clamp(finite?strength:0.5,0,1)`、`passCount=clamp(round(passes||1),1,8)`；先 `normalizeTrackAutomation`；对点数 ≥3 的 lane 逐遍复制值数组，内部点 `values[i]*(1-amount) + ((values[i-1]+values[i+1])/2)*amount` clamp 0..1，首末不动；不多遍原地污染输入。

## 3. 对话框曲线与工具（`AutomationDialog.tsx`）

- 常量：`CURVE_WIDTH=1000`、`CURVE_HEIGHT=120`、`CURVE_PAD_X=8`、`CURVE_PAD_Y=8`、`MIN_POINT_GAP_SEC=0.02`；
- 曲线窗口：`start=max(0,draft.startTime)`；`span=max(0.5, draft.durationSec||0.5, lastPointTime-start+0.05)`；`end=start+span`；`timeToX/valueToY` 映射到 viewBox；`preserveAspectRatio="none"` 便于像素比例直接换算；
- SVG：
  - `<rect className="automation-curve-bg">` 点击 → `clientX/Y` 相对 svg 矩形比例 → `time=start+xRatio*span`、`value=1-yRatio` → `addCurvePoint`；
  - 5 条水平 + 5 条垂直 `.automation-curve-grid` 线；
  - `.automation-curve-line` 折线从 `(start, firstValue)` 经所有点到 `(end, lastValue)` 表示区间外保持语义；
  - `.automation-curve-point` 圆点 `onPointerDown` stopPropagation/preventDefault/`svg.setPointerCapture` 记录 `dragPointRef={parameter,index}`；svg `onPointerMove` 计算原始 time/value，读取当前 lane 前后邻点时间限制 `[prev+0.02, next-0.02]`（无前/后则用曲线窗口起止），`setLanes(prev => updateAutomationPoint(...))`；`onPointerUp/onPointerCancel` 清 dragRef 并写 editNotice；
- 工具栏：
  - 量化网格 `select data-auto-quantize-grid` 默认 off；`gridSec=automationGridSeconds(quantizeGrid,draft.tempo)`；按钮 `data-auto-quantize` disabled `gridSec===null||!hasAnyPoints`；点击 `quantizeAutomationLanes` 并 notice；
  - 平滑强度 `select data-auto-smooth-strength` 默认 0.5（0.25/0.5/0.75）；按钮 `data-auto-smooth` disabled `totalPointCount<3`；点击 `smoothAutomationLanes(prev,smoothStrength,1)` 并 notice；
  - `data-auto-edit-notice` 显示操作反馈或默认“点击曲线添加点，拖动圆点调整时间/值；量化/平滑仅修改内存草稿”；
- lane 头新增 `data-auto-add-point`「＋点」：在曲线时间中点添加，值取当前最后一点值（空 lane 用 0.5）；点行 CC 输入改用 `mapMidiCcValueToAutomation(parameter, cc)` + `updateAutomationPoint`；删除改用 `deleteAutomationPoint`；
- 既有 `effectiveLanes` 过滤忽略/空 lane；接受仍传有效 lanes 给父级单次 commit；所有 state 仅内存，关闭/放弃不写工程；CSS 新增 `.automation-tools/.automation-edit-notice/.automation-add-point-btn/.automation-curve*`。

## 4. 测试与模块清单

- `src/audio/__tests__/automation.test.ts` 4→8 项：新增网格换算/ tempo clamp/回退；点增删改/同时间替换/非法忽略/空 lane 保留；量化吸附/同格合并/无效网格回退/输入不变；平滑端点/邻点均值/多遍/强度非法/2 点不变/输入不变；
- `AutomationDialog.test.tsx` 2 项 SSR 更新：检查 `data-auto-tools`、量化/平滑/强度/提示、2 条曲线/3 个圆点/2 条折线、`data-auto-add-point`；空状态无曲线且量化/平滑禁用；
- 全量 `pnpm test` **64 文件 / 302 项通过**、`pnpm typecheck`、`pnpm build` 通过；
- Electron：`tmp/walkthrough/test-performance-b4-automation-curve.mjs` + `b4-automation-curve-result.json`（`ok:true`）+ 截图 `watch-195/196/197`；基准工程未触碰；
- 新：`docs/specs/261220-automation-curve/*`、`docs/discuss/20261220-演奏台B4-2b-自动化曲线编辑与平滑量化执行记录.md`
- 改：`src/audio/automation.ts`、`src/audio/__tests__/automation.test.ts`、`src/components/performance/AutomationDialog.tsx`、`src/components/performance/__tests__/AutomationDialog.test.tsx`、`src/styles/index.css`、文档回写。

## 5. 已知限制与风险

- 仍仅演奏台 MIDI 轨自动化 UI；图形曲线只支持添加/拖动点，不支持缩放/平移/多选/撤销栈（放弃草稿整体丢弃），精确时间需求通过点列表/量化实现；
- 量化/平滑是草稿级不可逆操作（除非关闭放弃草稿或重新录制），但接受前绝不写工程；平滑首末点保持，少于 3 点不变；
- 不改变播放/离线调度与 schema v9，不新增依赖/持久化字段。
